"""Workspace boundaries, migrations and snapshots without model/publish calls."""
import asyncio
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from lumi.brand_workspace import BrandWorkspace, request_brand
from lumi.brand_studio import BrandStore
from lumi.reference_store import ReferenceStore


@pytest.fixture
def workspace(tmp_path):
    outputs = tmp_path/'outputs'; outputs.mkdir()
    store = BrandStore(tmp_path/'brands', ReferenceStore(tmp_path/'references'), outputs)
    a = store.save_brand({'name':'阿韦家','description':'品牌 A 的事实','voice':'温和'})
    b = store.save_brand({'name':'品牌 B','description':'品牌 B 的事实'})
    return BrandWorkspace(store), a, b


@pytest.fixture
def api(workspace, monkeypatch):
    from web import app as web
    w,a,b=workspace
    monkeypatch.setattr(web,'BRAND_STORE',w.store)
    monkeypatch.setattr(web,'BRAND_WORKSPACE',w)
    monkeypatch.setattr(web,'OUTPUTS_DIR',w.store.outputs)
    monkeypatch.setattr(web,'SCHEDULE_FILE',w.store.outputs/'_schedule.json')
    monkeypatch.setattr(web,'IDEAS_FILE',w.store.outputs/'_ideas.json')
    monkeypatch.setattr(web,'REFERENCE_STORE',w.store.references)
    with TestClient(web.app,base_url='http://127.0.0.1:7870',client=('127.0.0.1',51234),headers={'Origin':'http://127.0.0.1:7870'}) as client:
        assert client.get('/api/brand-workspace').status_code==200
        yield client,w,a,b


def test_migration_preserves_paths_and_owners_and_is_idempotent(workspace):
    w,a,b=workspace;root=w.store.outputs
    legacy=root/'历史作品';legacy.mkdir();(legacy/'正文.md').write_text('原文')
    owned=root/'其他品牌作品';owned.mkdir();(owned/'.lumi.json').write_text(json.dumps({'brandId':b['id']}))
    schedule=root/'_schedule.json';schedule.write_text(json.dumps([{'id':'old'},{'id':'owned','brandId':b['id']}]))
    w.migrate();w.migrate()
    assert w.default_brand()==a['id']
    assert w.output_owner('历史作品/正文.md')==a['id']
    assert w.output_owner('其他品牌作品')==b['id']
    assert (legacy/'正文.md').read_text()=='原文'
    assert json.loads(schedule.read_text())[1]['brandId']==b['id']
    backup=w.store.root/'migration-v1-backup'
    assert 'brandId' not in json.loads((backup/'_schedule.json').read_text())[0]


def test_migration_failure_can_retry_without_overwriting_backup(workspace):
    w,a,b=workspace
    path=w.store.outputs/'_ideas.json';path.write_text('invalid')
    with pytest.raises(ValueError):w.migrate()
    with w.store.db() as db:assert not db.execute("SELECT 1 FROM workspace_meta WHERE key='migration.v1'").fetchone()
    path.write_text('[{"id":"repaired"}]');w.migrate()
    assert json.loads(path.read_text())[0]['brandId']==a['id']


def test_snapshot_is_stable_and_session_cannot_be_rebound(workspace):
    w,a,b=workspace
    snap=w.session('session',a['id'],snapshot=True)
    w.store.save_brand({**a,'description':'修改后的事实'},a['id'])
    assert w.session('session',snapshot=True)['brandSnapshot']==snap['brandSnapshot']
    assert 'products' not in snap['brandSnapshot'] and 'assets' not in snap['brandSnapshot']
    with pytest.raises(HTTPException):w.session('session',b['id'])
    assert w.session('session')['brandId']==a['id']


def test_fresh_database_default_creation_does_not_deadlock(tmp_path):
    store=BrandStore(tmp_path/'brands',ReferenceStore(tmp_path/'refs'),tmp_path/'outputs')
    w=BrandWorkspace(store)
    assert w.session('first',snapshot=True)['brandSnapshot']['name']=='阿韦家'


def test_archive_protection_and_restore(workspace):
    w,a,b=workspace
    with pytest.raises(HTTPException):w.archive(a['id'],a['version'],True)
    w.begin_task('task',b['id'])
    with pytest.raises(HTTPException):w.archive(b['id'],b['version'],True)
    w.task('task',b['id'],'done')
    archived=w.archive(b['id'],b['version'],True)
    with pytest.raises(HTTPException):w.session('new',b['id'],write=True)
    assert w.session('read',b['id'])['brandId']==b['id']
    with pytest.raises(HTTPException):w.archive(b['id'],b['version'],False)
    restored=w.archive(b['id'],archived['version'],False)
    assert not restored['archived']


def test_schedule_and_ideas_boundaries(api):
    c,w,a,b=api
    for endpoint,payload in [('/api/schedule',{'title':'A 日历','date':'2026-10-06'}),('/api/ideas',{'title':'A 灵感'})]:
        record=c.post(endpoint,params={'brandId':a['id']},json=payload).json()
        assert record['brandId']==a['id']
        assert c.get(endpoint,params={'brandId':b['id']}).json()==[]
        assert c.put(endpoint+'/'+record['id'],params={'brandId':b['id']},json=payload).status_code==403
        assert c.delete(endpoint+'/'+record['id'],params={'brandId':b['id']}).status_code==403
        assert c.put(endpoint+'/'+record['id'],params={'brandId':a['id']},json={**payload,'brandId':b['id']}).status_code==409
        assert c.get(endpoint).json()[0]['id']==record['id']


def test_outputs_media_import_and_delete_boundaries(api):
    c,w,a,b=api
    for brand in (a,b):
        project=w.store.outputs/(brand['id']+'-作品');project.mkdir()
        (project/'note.md').write_text('作品正文')
        (project/'image.png').write_bytes(b'fixture')
    project=b['id']+'-作品'
    assert len(c.get('/api/outputs',params={'brandId':a['id']}).json())==1
    for endpoint in ('/api/output/','/api/media/'):
        assert c.get(endpoint+project+'/note.md',params={'brandId':a['id']}).status_code==403
        assert c.get(endpoint+project+'/note.md',params={'brandId':b['id']}).status_code==200
    assert c.get('/api/publish/import-preview',params={'project':project,'brandId':a['id']}).status_code==403
    assert c.delete('/api/output/'+project,params={'brandId':a['id']}).status_code==403
    assert (w.store.outputs/project).exists()
    assert c.delete('/api/output/'+project,params={'brandId':b['id']}).status_code==200


def test_chat_binding_upload_and_archived_write_checks(api):
    c,w,a,b=api
    first=c.post('/api/brand-workspace/sessions/chat/start',params={'brandId':b['id']}).json()
    assert first['brandSnapshot']['name']=='品牌 B'
    assert c.get('/api/chat/last/chat',params={'brandId':a['id']}).status_code==403
    assert c.post('/api/upload',params={'brandId':a['id']},data={'sessionId':'chat'},files={'files':('x.txt',b'text','text/plain')}).status_code==403
    response=c.post('/api/upload',params={'brandId':b['id']},data={'sessionId':'chat'},files={'files':('x.txt',b'text','text/plain')})
    assert response.status_code==200
    path=response.json()['files'][0]['path']
    assert c.get('/api/media/'+path,params={'brandId':a['id']}).status_code==403
    assert c.get('/api/media/'+path,params={'brandId':b['id']}).status_code==200
    w.archive(b['id'],b['version'],True)
    assert c.post('/api/brand-workspace/sessions/chat/start',params={'brandId':b['id']}).status_code==409
    assert c.post('/api/ideas',params={'brandId':b['id']},json={'title':'blocked'}).status_code==409
    assert c.delete('/api/session/chat',params={'brandId':b['id']}).status_code==409


def test_request_scope_is_not_process_global(api):
    c,w,a,b=api
    def create(pair):
        brand,index=pair
        return c.post('/api/ideas',params={'brandId':brand['id']},json={'title':str(index)}).status_code
    with ThreadPoolExecutor(max_workers=4) as pool:
        assert all(code==200 for code in pool.map(create,[(brand,i) for i in range(8) for brand in (a,b)]))
    for brand in (a,b):
        rows=c.get('/api/ideas',params={'brandId':brand['id']}).json()
        assert len(rows)==8 and all(row['brandId']==brand['id'] for row in rows)
    assert request_brand.get() is None


def test_publish_rejects_foreign_media_without_running_publisher(api,monkeypatch):
    c,w,a,b=api
    project=w.store.outputs/(b['id']+'-作品');project.mkdir();(project/'x.png').write_bytes(b'x')
    from web import app as web
    monkeypatch.setattr(web.subprocess,'run',lambda *args,**kwargs:pytest.fail('publisher called'))
    assert c.post('/api/publish/xiaohongshu',params={'brandId':a['id']},json={'title':'title','media':[project.name+'/x.png']}).status_code==403
    assert c.post('/api/publish/xiaohongshu/qr',params={'brandId':a['id']},json={'title':'title','media':[project.name+'/x.png']}).status_code==403


def test_calendar_cli_preserves_other_brand_records(api,monkeypatch):
    c,w,a,b=api
    import importlib.util
    import sys
    directory=Path(__file__).resolve().parents[1]/'skills'/'shared'/'scripts'
    monkeypatch.syspath_prepend(str(directory))
    monkeypatch.setenv('LUMI_BRAND_DIR',str(w.store.root))
    spec=importlib.util.spec_from_file_location('workspace_calendar_test',directory/'calendar_ops.py')
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    path=w.store.outputs/'_schedule.json'
    module.main(['--data',str(path),'--brand-id',a['id'],'add-event','--title','A','--date','2026-10-06'])
    module.main(['--data',str(path),'--brand-id',b['id'],'add-event','--title','B','--date','2026-10-06'])
    data=json.loads(path.read_text())
    assert {it['brandId'] for it in data}=={a['id'],b['id']}
    assert len(data)==2


def test_background_publish_keeps_starting_brand_after_scope_switch(api,monkeypatch):
    c,w,a,b=api
    from web import app as web
    from types import SimpleNamespace
    directory=w.store.outputs/'_publish';directory.mkdir()
    monkeypatch.setattr(web,'PUBLISH_DIR',directory)
    monkeypatch.setattr(web,'_publish_env',lambda:{})
    monkeypatch.setattr(web,'_platform_command',lambda platform,cmd:cmd)
    monkeypatch.setattr(web.subprocess,'run',lambda *args,**kwargs:SimpleNamespace(returncode=0,stdout='fixture',stderr=''))
    w.begin_task('publish-douyin',a['id'])
    token=request_brand.set(b['id'])
    try:
        web._run_publish_bg('douyin',['synthetic-fixture'],'A 发布','正文',{'name':'抖音'},directory/'douyin.json',directory/'douyin.code',a['id'])
    finally:
        request_brand.reset(token)
    assert c.get('/api/schedule',params={'brandId':b['id']}).json()==[]
    result=c.get('/api/schedule',params={'brandId':a['id']}).json()
    assert result[0]['brandId']==a['id'] and result[0]['title']=='A 发布'
    assert c.get('/api/publish/douyin/status',params={'brandId':b['id']}).status_code==403


def test_turn_id_ownership_cannot_be_overwritten(workspace):
    w,a,b=workspace
    w.task('turn',a['id'],'queued')
    with pytest.raises(HTTPException):w.task('turn',b['id'],'queued')
    with w.store.db() as db:assert db.execute('SELECT brand FROM workspace_tasks WHERE id=?',('turn',)).fetchone()[0]==a['id']


def test_rejected_publish_does_not_clear_another_brands_sms_code(api):
    c,w,a,b=api
    from web import app as web
    code=w.store.outputs/'code.txt';code.write_text('123456')
    w.begin_task('publish-douyin',a['id'])
    token=request_brand.set(b['id'])
    try:
        with pytest.raises(HTTPException):
            web._start_async_publish('douyin',['fixture'],'title','body',{'name':'抖音'},w.store.outputs/'status.json',code)
    finally:
        request_brand.reset(token)
    assert code.read_text()=='123456'


def test_legacy_creation_details_and_cancellation_are_scoped(workspace):
    w,a,b=workspace
    with w.store.db() as db:
        db.execute('INSERT INTO creations VALUES(?,?,?)',('creation-b','local',json.dumps({'id':'creation-b','brand':b})))
        db.execute('INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?)',('job-b','local','creation-b','copy','queued','{}','',0))
    token=request_brand.set(a['id'])
    try:
        with pytest.raises(HTTPException):w.store.get('creation-b')
        with pytest.raises(HTTPException):w.store.cancel('job-b')
    finally:
        request_brand.reset(token)
    with w.store.db() as db:assert db.execute('SELECT state FROM jobs WHERE id=?',('job-b',)).fetchone()[0]=='queued'


def test_manifest_and_output_path_scripts_use_explicit_brand(workspace):
    import os
    import subprocess
    import sys
    w,a,b=workspace;w.default_brand()
    scripts=Path(__file__).resolve().parents[1]/'skills'/'shared'/'scripts'
    env={**os.environ,'LUMI_ROOT':str(w.store.outputs.parent),'LUMI_BRAND_DIR':str(w.store.root)}
    result=subprocess.run([sys.executable,str(scripts/'manifest.py'),'--brand-id',b['id'],'meta','--topic','测试主题','--title','品牌作品'],env=env,capture_output=True,text=True)
    assert result.returncode==0,result.stderr
    manifest=w.store.outputs/(b['id']+'-测试主题')/'.lumi.json'
    assert json.loads(manifest.read_text())['brandId']==b['id']
    assert w.output_owner(manifest.parent.name)==b['id']
    foreign=subprocess.run([sys.executable,str(scripts/'manifest.py'),'--brand-id',a['id'],'meta','--data',str(manifest),'--title','错误覆盖'],env=env,capture_output=True,text=True)
    assert foreign.returncode!=0
    assert json.loads(manifest.read_text())['title']=='品牌作品'
    path=subprocess.run([sys.executable,str(scripts/'output_paths.py'),str(manifest),'--brand-id',b['id']],env=env,capture_output=True,text=True)
    assert path.returncode==0,path.stderr
    w.archive(b['id'],b['version'],True)
    archived=subprocess.run([sys.executable,str(scripts/'manifest.py'),'--brand-id',b['id'],'meta','--topic','测试主题','--title','归档后修改'],env=env,capture_output=True,text=True)
    assert archived.returncode!=0
    assert json.loads(manifest.read_text())['title']=='品牌作品'


def test_markdown_extension_is_readable_with_brand_access(api):
    client, workspace, brand_a, brand_b = api
    project = workspace.store.outputs / (brand_a['id'] + '-文稿')
    project.mkdir()
    (project / 'report.markdown').write_text('# 文稿标题\n\n| 日期 | 内容 |\n', encoding='utf-8')
    path = project.name + '/report.markdown'
    response = client.get('/api/output/' + path, params={'brandId': brand_a['id']})
    assert response.status_code == 200
    assert response.json()['isBinary'] is False
    assert response.json()['content'].startswith('# 文稿标题')
    assert client.get('/api/output/' + path, params={'brandId': brand_b['id']}).status_code == 403

import json
import shutil
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from PIL import Image

from lumi.brand_studio import BrandStore, brand_routes
from lumi.brand_workspace import BrandWorkspace, request_brand
from lumi.material_migration import migrate
from lumi.reference_store import ReferenceStore


@pytest.fixture
def materials(tmp_path):
    store = BrandStore(tmp_path/'data/brands', ReferenceStore(tmp_path/'data/references'), tmp_path/'outputs')
    brand = store.save_brand({'name':'品牌 A','description':'旧事实'})
    source = tmp_path/'original.jpg'
    Image.new('RGB', (80,60), 'red').save(source)
    brand = store.add_asset(brand['id'], source, '商品.jpg', 'product')
    ref = store.references.save({'title':'参考','body':'原正文','sourceUrl':'https://example.com'})
    ref_source = store.references.root/'media/ref.jpg'
    ref_source.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, ref_source)
    mid = store.references.add_media(ref['id'], ref_source, 'image/jpeg', '参考.jpg')
    return store, brand, ref, mid, source


def test_hundred_sessions_reference_one_original_and_pin_versions(materials):
    store, brand, ref, mid, source = materials
    asset = brand['assets'][0]
    before = store.media_store.stats()
    payload = {'brandId':brand['id'],'referenceIds':[ref['id']],'assetIds':[asset['id']]}
    for i in range(100):
        result = store.import_chat({**payload,'sessionId':f'chat-{i}'}, lambda _: '')
        assert store.material_manifest(f'chat-{i}', result['manifestId'])['data']['品牌']['assets'][0]['objectId'] == asset['objectId']
    after = store.media_store.stats()
    assert after['objects'] == before['objects'] == 1
    assert after['originalBytes'] == before['originalBytes'] == source.stat().st_size
    assert not (store.root/'chats').exists()
    store.save_brand({**brand,'description':'新事实'}, brand['id'])
    store.references.save({'title':'参考','body':'修改后'}, ref['id'])
    store.references.trash(ref['id'], True)
    snapshot = store.material_manifest('chat-0')['data']
    assert snapshot['品牌']['description'] == '旧事实'
    assert snapshot['参考资料'][0]['body'] == '原正文'
    assert Path(snapshot['参考资料'][0]['media'][0]['localPath']).read_bytes() == source.read_bytes()


def test_default_no_brand_images_and_explicit_selection(materials):
    store, brand, ref, mid, source = materials
    result = store.import_chat({'brandId':brand['id'],'referenceIds':[ref['id']],
                                'sessionId':'plain','referenceMediaIds':[]}, lambda _: '')
    data = store.material_manifest('plain')['data']
    assert data['品牌']['assets'] == [] and data['参考资料'][0]['media'] == []
    with pytest.raises(HTTPException):
        store.import_chat({'brandId':brand['id'],'referenceIds':[ref['id']], 'sessionId':'bad','assetIds':['other']}, lambda _: '')


def test_concurrent_ingestion_and_import_retry_are_idempotent(materials):
    store, brand, ref, mid, source = materials
    with ThreadPoolExecutor(max_workers=4) as pool:
        ids = list(pool.map(lambda _:store.media_store.ingest(source)['id'], range(12)))
    assert len(set(ids)) == 1
    payload = {'brandId':brand['id'],'referenceIds':[ref['id']], 'sessionId':'retry'}
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(lambda _:store.import_chat(payload, lambda _:''), range(12)))
    assert len({r['manifestId'] for r in results}) == 1


def test_object_version_changes_without_overwriting_history(materials):
    store, brand, ref, mid, source = materials
    first = store.media_store.ingest(source)
    Image.new('RGB', (80,60), 'blue').save(source)
    second = store.media_store.ingest(source)
    assert first['id'] != second['id']
    assert Path(first['path']).read_bytes() != Path(second['path']).read_bytes()


def test_manifest_media_requires_session_and_brand_membership(materials):
    store, brand, ref, mid, source = materials
    workspace = BrandWorkspace(store)
    other = store.save_brand({'name':'品牌 B'})
    result = store.import_chat({'brandId':brand['id'],'referenceIds':[ref['id']], 'sessionId':'owned'}, lambda _: '')
    app = FastAPI(); app.include_router(brand_routes(store, None, lambda _:'', lambda:{}))
    with TestClient(app) as client:
        assert client.get('/api/brand-chat-materials/owned',params={'manifestId':result['manifestId']}).status_code == 200
        assert client.get('/api/brand-chat-materials/other',params={'manifestId':result['manifestId']}).status_code == 404
        assert client.get('/api/brand-chat-materials/owned/media/'+'0'*64, params={'manifestId':result['manifestId']}).status_code == 403
        data = client.get('/api/brand-chat-materials/owned').json()
        assert 'context' not in data and len(data['media']) == 1
        assert client.get(data['media'][0]['url']).headers['content-type'] == 'image/webp'
    token = request_brand.set(other['id'])
    try:
        with pytest.raises(HTTPException): store.material_manifest('owned')
        with pytest.raises(HTTPException): store.asset_path(brand['assets'][0]['id'])
    finally: request_brand.reset(token)


def test_migration_preserves_old_paths_and_can_resume(materials, tmp_path):
    store, brand, ref, mid, source = materials
    # Simulate two old conversation directories with independent original copies.
    for i in range(2):
        folder = store.root/'chats'/f'old-{i}'
        folder.mkdir(parents=True)
        image = folder/'old.png'
        Image.new('RGB',(40,40),'green').save(image)
        data = {'品牌':{**brand,'assets':[{**brand['assets'][0],'localPath':str(image)}]},
                '参考资料':[{**ref,'media':[]}], '产品':None,'账号':None,'画像':'','创作目标':''}
        (folder/'context.json').write_text(json.dumps({'sessionId':f'old-{i}','data':data},ensure_ascii=False))
    originals = {str(p):p.read_bytes() for p in store.root.glob('chats/*/*')}
    preview = migrate(tmp_path)
    assert not preview['applied'] and preview['duplicateBytes'] > 0
    report = migrate(tmp_path, apply=True)
    assert report['applied'] and report['manifests'] == 2
    for p, content in originals.items(): assert Path(p).read_bytes() == content
    for p in store.root.glob('chats/*/old.png'):
        assert p.is_symlink()
        assert store.safe_file(p.parent,p.name).is_file()
    again = migrate(tmp_path, apply=True)
    assert again['storage']['objects'] == report['storage']['objects']
    with store.db() as db:
        assert db.execute('SELECT COUNT(*) FROM material_manifests').fetchone()[0] == 2


def test_registered_alias_does_not_allow_arbitrary_symlink_escape(materials, tmp_path):
    store, brand, ref, mid, source = materials
    rogue = store.root/'assets/rogue.png'; rogue.symlink_to(source)
    with pytest.raises(HTTPException): store.safe_file(rogue.parent, rogue.name)
    with pytest.raises(HTTPException): store.safe_file(rogue.parent, '../outside.png')


def test_chat_product_picker_reuses_objects_and_enforces_scope(materials, monkeypatch):
    from web import app as web
    store, brand, ref, mid, source = materials
    workspace = BrandWorkspace(store)
    monkeypatch.setattr(web, 'BRAND_STORE', store)
    monkeypatch.setattr(web, 'BRAND_WORKSPACE', workspace)
    monkeypatch.setattr(web, 'REFERENCE_STORE', store.references)
    workspace.session('a', brand['id'])
    request = web.BrandAttachmentRequest(sessionId='a', assetIds=[brand['assets'][0]['id']])
    before = store.media_store.stats()
    first = web.api_brand_material_attachments(request)['files'][0]
    second = web.api_brand_material_attachments(request)['files'][0]
    assert first == second and store.media_store.stats()['originalBytes'] == before['originalBytes']
    context = web._attachment_context(web.ChatRequest(sessionId='a',message='写一篇',attachments=[first]))
    assert str(store.asset_path(brand['assets'][0]['id'])) in context
    with pytest.raises(HTTPException):
        web._attachment_context(web.ChatRequest(sessionId='b',message='偷用',attachments=[first]))
    other = store.save_brand({'name':'B'})
    workspace.session('b', other['id'])
    with pytest.raises(HTTPException):
        web.api_brand_material_attachments(web.BrandAttachmentRequest(sessionId='b',assetIds=request.assetIds))


def test_backend_adds_material_context_once_and_pins_requested_version(materials, monkeypatch):
    from web import app as web
    store, brand, ref, mid, source = materials
    workspace = BrandWorkspace(store)
    monkeypatch.setattr(web, 'BRAND_STORE', store)
    monkeypatch.setattr(web, 'BRAND_WORKSPACE', workspace)
    monkeypatch.setattr(web, 'REFERENCE_STORE', store.references)
    first = store.import_chat({'sessionId':'context','brandId':brand['id'],'referenceIds':[ref['id']],'goal':'第一个目标'}, lambda _:'')
    second = store.import_chat({'sessionId':'context','brandId':brand['id'],'referenceIds':[ref['id']],'goal':'第二个目标'}, lambda _:'')
    request = web.ChatRequest(sessionId='context',message=first['context']+'\n\n继续写',materialManifestId=first['manifestId'])
    text = web._chat_message(request)
    assert text.count('〔已导入的品牌与参考资料') == 1
    assert '第一个目标' in text and '第二个目标' not in text
    assert '原正文' not in text and '完整资料文件' in text
    saved = store.root/'manifests'/(first['manifestId']+'.json')
    assert json.loads(saved.read_text())['参考资料'][0]['body'] == '原正文'
    monkeypatch.setattr(web, '_chat_backend', lambda _: 'future-without-file-tools')
    assert '原正文' in web._chat_message(request)
    with pytest.raises(HTTPException):
        web._chat_message(web.ChatRequest(sessionId='other',message='写',materialManifestId=second['manifestId']))

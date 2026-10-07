from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT)); sys.path.insert(0, str(ROOT / 'web'))
from lumi.publish_import import import_preview, extract_document
import app as web


@pytest.fixture
def project(tmp_path):
    root=tmp_path/'outputs'; root.mkdir()
    folder=root/'article'; folder.mkdir()
    (folder/'文案初稿.md').write_text('# 文档标题\n\n## 小红书文案\n\n开头🌟 **重点**\n\n### 子标题\n1. 内容\n![图](card_1.png)\n#话题\n\n## 首图配文建议\n不要导入\n')
    for name in ('card_10.png','card_2.png','card_1.png'):
        (folder/name).write_bytes(b'image')
    assets=folder/'assets'; assets.mkdir(); (assets/'scratch.png').write_bytes(b'private')
    return root,folder


def test_extract_body_and_natural_media_order(project):
    root,folder=project
    result=import_preview(root,'article')
    assert result['title']=='文档标题'
    assert '重点' in result['body'] and '**' not in result['body']
    assert '子标题\n1. 内容' in result['body'] and '#话题' in result['body']
    assert '不要导入' not in result['body'] and 'card_1.png' not in result['body']
    assert [f['name'] for f in result['media']]==['card_1.png','card_2.png','card_10.png']
    assert len(result['mediaGroups'])==1


def test_metadata_and_declared_order(project):
    root,folder=project
    (folder/'.lumi.json').write_text(json.dumps({'title':'元数据标题','tags':['旅行','生活'],
      'deliverables':['card_10.png','card_1.png','missing.png','文案初稿.md']}))
    result=import_preview(root,'article')
    assert result['title']=='元数据标题' and result['tags']=='旅行,生活'
    assert [f['name'] for f in result['media']]==['card_10.png','card_1.png']


def test_document_and_group_selection(project):
    root,folder=project
    (folder/'最终文案.txt').write_text('最终正文\n不会截断')
    extra=folder/'另一组';extra.mkdir();(extra/'image.png').write_bytes(b'img')
    result=import_preview(root,'article','article/最终文案.txt','article/另一组:images')
    assert result['body']=='最终正文\n不会截断'
    assert [f['path'] for f in result['media']]==['article/另一组/image.png']
    assert len(result['documents'])==2 and len(result['mediaGroups'])==2
    for document,group in [('missing.md',''),('','missing')]:
        with pytest.raises(HTTPException) as exc: import_preview(root,'article',document,group)
        assert exc.value.status_code==400


def test_path_boundaries_and_missing(project,tmp_path):
    root,folder=project
    outside=tmp_path/'private';outside.mkdir();(outside/'secret.md').write_text('secret')
    for value,status in [('../private',403),('missing',404)]:
        with pytest.raises(HTTPException) as exc: import_preview(root,value)
        assert exc.value.status_code==status
    (folder/'escape.md').symlink_to(outside/'secret.md')
    with pytest.raises(HTTPException) as exc: import_preview(root,'article')
    assert exc.value.status_code==403
    (folder/'escape.md').unlink()
    (folder/'.lumi.json').write_text(json.dumps({'deliverables':['../../private/secret.md']}))
    with pytest.raises(HTTPException) as exc: import_preview(root,'article')
    assert exc.value.status_code==403


def test_no_truncation_and_fallback():
    title,body,section=extract_document('# 标题\n\n'+'字'*2000+'\n\n## 心得\n完整保留')
    assert title=='标题' and len(body)>2000 and '心得' in body and not section
    assert extract_document('正文\n保留',False)[1]=='正文\n保留'
    assert extract_document('# 小红书文案\n内容')[0]==''


def test_readonly_endpoint(project,monkeypatch):
    root,folder=project
    before={p.name:p.read_bytes() for p in folder.iterdir() if p.is_file()}
    monkeypatch.setattr(web,'OUTPUTS_DIR',root)
    with TestClient(web.app,base_url='http://127.0.0.1:7860') as client:
        res=client.get('/api/publish/import-preview',params={'project':'article'})
        assert res.status_code==200 and res.json()['body'].startswith('开头🌟')
        assert client.get('/api/publish/import-preview',params={'project':'../../private'}).status_code==403
    assert {p.name:p.read_bytes() for p in folder.iterdir() if p.is_file()}==before


@pytest.mark.parametrize('name',['上班族15分钟快手菜','自己做饭不烧心老吃家真心话','外卖烧心指数红黑榜'])
def test_existing_articles(name):
    if not (ROOT/'outputs'/name).is_dir(): pytest.skip('Local article fixture not present')
    result=import_preview(ROOT/'outputs',name)
    assert result['section']=='小红书文案'
    assert '首图配文建议' not in result['body']
    assert [f['name'] for f in result['media']]==[f'card_{i}.png' for i in range(1,6)]

from __future__ import annotations

import base64
import json
import socket
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / 'web'))
from lumi import xhs_qr
import app as web


@pytest.fixture
def bridge(monkeypatch):
    service = xhs_qr.XhsQrBridge(port=0)
    monkeypatch.setattr(xhs_qr, 'lan_addresses', lambda: ['192.168.1.10', '192.168.1.11'])
    monkeypatch.setattr(service, 'start', lambda: None)
    yield service
    service.stop()


def test_snapshot_qr_preview_and_media(bridge, tmp_path):
    path = tmp_path / 'photo.png'
    path.write_bytes(b'original-image')
    result = bridge.create('中文🌟', '</script><script>alert(1)</script> #生活', '生活,旅行,旅行', [path])
    token = next(iter(bridge.tasks))
    path.write_bytes(b'changed')
    assert len(result['options']) == 2
    for option in result['options']:
        svg = base64.b64decode(option['qr'].split(',')[1])
        assert b'<svg' in svg
        assert option['url'].endswith('/bridge/' + token)
    with TestClient(bridge.app, base_url='http://192.168.1.10:9753') as client:
        page = client.get('/bridge/' + token + '?scan=1')
        assert page.status_code == 200
        assert '\\u003c/script\\u003e' in page.text
        assert '#生活\n#旅行' in page.text
        assert 'http://192.168.1.10:9753/bridge/' + token + '/media/0' in page.text
        assert client.get(f'/bridge/{token}/media/0').content == b'original-image'
        partial = client.get(f'/bridge/{token}/media/0', headers={'Range': 'bytes=0-3'})
        assert partial.status_code == 206 and partial.content == b'orig'
        assert client.get(f'/bridge/{token}/media/-1').status_code == 404
        assert client.get(f'/bridge/{token}/media/999').status_code == 404
        assert client.post('/api/tasks', json={}).status_code == 404
        assert client.post('/bridge/' + token).status_code == 405
        assert client.get('/api/settings').status_code == 404
        assert client.get('/bridge/invalid').status_code == 410
        assert page.headers['referrer-policy'] == 'no-referrer'


def test_expiration_and_shutdown_remove_snapshots(bridge, tmp_path, monkeypatch):
    path = tmp_path / 'image.jpg'; path.write_bytes(b'img')
    bridge.create('title', 'body', '', [path])
    token = next(iter(bridge.tasks)); task = bridge.tasks[token]
    monkeypatch.setattr(xhs_qr.time, 'time', lambda: task.expires + 1)
    with TestClient(bridge.app) as client:
        assert client.get('/bridge/' + token).status_code == 410
        assert client.get(f'/bridge/{token}/media/0').status_code == 410
    assert not task.directory.exists()
    bridge.create('title', 'body', '', [path])
    directory = next(iter(bridge.tasks.values())).directory
    bridge.stop()
    assert not directory.exists() and not bridge.tasks


def test_validation(tmp_path, monkeypatch):
    image = tmp_path / '1.png'; image.write_bytes(b'img')
    for paths in ([], [image] * 19, [image, tmp_path / 'a.mp4'], [tmp_path / 'a.svg'], [tmp_path / 'a.mov']):
        with pytest.raises(ValueError):
            xhs_qr.validate_content('title', 'body', '', paths)
    with pytest.raises(ValueError):
        xhs_qr.validate_content('长' * 21, 'body', '', [image])
    with pytest.raises(ValueError):
        xhs_qr.validate_content('title', '正' * 998, '长标签', [image])
    class Probe:
        stdout = json.dumps({'streams': [{'codec_name': 'h264'}]})
    monkeypatch.setattr(xhs_qr.subprocess, 'run', lambda *args, **kwargs: Probe())
    assert xhs_qr.validate_content('title', 'body', '', [tmp_path / 'a.mp4'])[2] == 'video'
    Probe.stdout = json.dumps({'streams': [{'codec_name': 'hevc'}]})
    with pytest.raises(ValueError, match='H.264'):
        xhs_qr.validate_content('title', 'body', '', [tmp_path / 'a.mp4'])


def test_no_network_and_port_conflict(tmp_path, monkeypatch):
    image = tmp_path / 'image.jpg'; image.write_bytes(b'img')
    service = xhs_qr.XhsQrBridge()
    monkeypatch.setattr(xhs_qr, 'lan_addresses', lambda: [])
    with pytest.raises(ValueError, match='局域网'):
        service.create('title', 'body', '', [image])
    with socket.socket() as sock:
        sock.bind(('0.0.0.0', 0)); sock.listen()
        service.port = sock.getsockname()[1]
        with pytest.raises(ValueError, match='端口'):
            service.start()


def test_desktop_endpoint_guard_and_output_boundaries(bridge, tmp_path, monkeypatch):
    outputs = tmp_path / 'outputs'; outputs.mkdir()
    (outputs / 'photo.png').write_bytes(b'img')
    outside = tmp_path / 'outside.png'; outside.write_bytes(b'private')
    (outputs / 'escape.png').symlink_to(outside)
    monkeypatch.setattr(web, 'OUTPUTS_DIR', outputs)
    monkeypatch.setattr(web, 'XHS_QR_BRIDGE', bridge)
    with TestClient(web.app, base_url='http://127.0.0.1:7860', client=('127.0.0.1', 51234)) as client:
        payload = {'title': 'title', 'body': 'body', 'tags': '', 'media': ['photo.png']}
        response = client.post('/api/publish/xiaohongshu/qr', json=payload)
        assert response.status_code == 200 and response.json()['options']
        assert client.post('/api/publish/xiaohongshu/qr', json=payload, headers={'Origin': 'https://evil.example'}).status_code == 403
        for media in ('../outside.png', 'escape.png'):
            assert client.post('/api/publish/xiaohongshu/qr', json={**payload, 'media': [media]}).status_code == 403


def test_ios_android_routes_preserve_unicode_and_media():
    from playwright.sync_api import sync_playwright
    from urllib.parse import parse_qs, urlparse
    template = (ROOT / 'lumi/xhs_qr_preview.html').read_text()
    note = {'title': '中文🌟', 'content': '第一行\n第二行 #旅行 #已有[话题]#', 'type': 'normal',
            'images': ['http://192.168.1.10:9753/bridge/token/media/0'], 'video': '', 'expiresAt': 9999999999}
    with sync_playwright() as p:
        if not Path(p.chromium.executable_path).exists():
            pytest.skip('Chromium not installed')
        browser = p.chromium.launch()
        page = browser.new_page()
        page.set_content(template.replace('/*NOTE_DATA*/', json.dumps(note)))
        for kind in ('normal', 'video'):
            data = {**note, 'type': kind, 'video': 'http://192.168.1.10:9753/bridge/token/media/1' if kind == 'video' else ''}
            ios = page.evaluate('(n) => buildXhsRoute(n, "iPhone")', data)
            schema = parse_qs(urlparse(ios).query)['deeplink'][0]
            attach = json.loads(parse_qs(urlparse(schema).query)['attach'][0])
            assert attach['note_title'] == note['title']
            assert attach['note_text'] == '第一行\n第二行 #旅行[话题]# #已有[话题]#'
            assert (attach['images'] if kind == 'normal' else attach['video_resources']['video_url']) == (data['images'] if kind == 'normal' else data['video'])
            android = page.evaluate('(n) => buildXhsRoute(n, "Android")', data)
            encoded = parse_qs(urlparse(android).query)['data'][0]
            share = json.loads(base64.b64decode(encoded))
            assert share['note_info']['title']['value'] == note['title']
            assert share['note_info']['content']['value'] == note['content']
            assert (share['note_info']['image_info'][0]['url'] if kind == 'normal' else share['note_info']['video_info']['video']['url']) == (data['images'][0] if kind == 'normal' else data['video'])
        assert page.evaluate('(n) => buildXhsRoute(n, "Windows")', note) is None
        assert page.evaluate('(n) => buildXhsRoute(n, "Macintosh", "MacIntel", 5)', note).startswith('https://oia.')
        browser.close()


def test_length_error_identifies_actual_excess(tmp_path):
    image = tmp_path / 'image.png'
    with pytest.raises(ValueError, match='标题当前 21 字，最多 20 字，需减少 1 字') as exc:
        xhs_qr.validate_content('长' * 21, '正文', '', [image])
    assert '正文（含合并后的标签）当前' not in str(exc.value)
    with pytest.raises(ValueError, match='正文（含合并后的标签）当前 1003 字，最多 1000 字，需减少 3 字') as exc:
        xhs_qr.validate_content('标题', '正' * 998, '长标签', [image])
    assert '标题当前' not in str(exc.value)
    with pytest.raises(ValueError) as exc:
        xhs_qr.validate_content('长' * 22, '正' * 1001, '', [image])
    assert '标题当前 22 字' in str(exc.value) and '正文（含合并后的标签）当前 1001 字' in str(exc.value)

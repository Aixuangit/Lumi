from __future__ import annotations

import base64
import json
import socket
import sys
import io
import zipfile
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
    def offline_tunnel(port):
        raise ValueError('测试中不连接外网')
    monkeypatch.setattr(service.tunnel, 'start', offline_tunnel)
    yield service
    service.stop()


def test_snapshot_qr_preview_and_media(bridge, tmp_path):
    path = tmp_path / 'photo.png'
    path.write_bytes(b'original-image')
    result = bridge.create('中文🌟', '</script><script>alert(1)</script> #生活', '生活,旅行,旅行', [path])
    token = next(iter(bridge.tasks))
    path.write_bytes(b'changed')
    assert len(result['options']) == 2
    assert result['secure'] is False
    assert 'HTTP' in result['warning']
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
        assert f'/bridge/{token}/images.zip' in page.text
        assert client.post('/api/tasks', json={}).status_code == 404
        assert client.post('/bridge/' + token).status_code == 405
        assert client.get('/api/settings').status_code == 404
        assert client.get('/bridge/invalid').status_code == 410
        assert page.headers['referrer-policy'] == 'no-referrer'


def test_https_qr_works_without_lan_and_keeps_all_media_https(bridge, tmp_path, monkeypatch):
    photo = tmp_path / 'photo.jpg'; photo.write_bytes(b'photo')
    origin = 'https://lumi-preview-test.trycloudflare.com'
    monkeypatch.setattr(xhs_qr, 'lan_addresses', lambda: [])
    def start_tunnel(port):
        bridge.tunnel.url = origin
        return origin
    monkeypatch.setattr(bridge.tunnel, 'start', start_tunnel)
    result = bridge.create('标题', '正文', '', [photo])
    assert result['secure'] is True and not result['warning']
    assert len(result['options']) == 1
    token = next(iter(bridge.tasks))
    assert result['options'][0]['url'] == origin + '/bridge/' + token
    # Simulate a proxy omitting X-Forwarded-Proto: generated URLs must still use
    # the known HTTPS origin, never an HTTP media URL inside the HTTPS page.
    with TestClient(bridge.app, base_url=origin.replace('https:', 'http:')) as client:
        page = client.get('/bridge/' + token)
        assert origin + '/bridge/' + token + '/media/0' in page.text
        assert origin + '/bridge/' + token + '/images.zip' in page.text
        assert 'http://lumi-preview-test' not in page.text
        assert client.get('/api/settings').status_code == 404


def test_images_archive_keeps_order_original_bytes_and_token_boundary(bridge, tmp_path):
    first = tmp_path / 'one.png'; first.write_bytes(b'original-png')
    second = tmp_path / 'two.jpg'; second.write_bytes(b'original-jpeg')
    bridge.create('title', 'body', '', [first, second])
    token = next(iter(bridge.tasks))
    first.write_bytes(b'changed')
    with TestClient(bridge.app) as client:
        url = f'/bridge/{token}/images.zip'
        response = client.get(url)
        assert response.status_code == 200
        assert response.headers['content-type'] == 'application/zip'
        assert 'attachment;' in response.headers['content-disposition']
        assert response.headers['cache-control'] == 'no-store'
        with zipfile.ZipFile(io.BytesIO(response.content)) as bundle:
            assert bundle.namelist() == ['01.png', '02.jpg']
            assert bundle.read('01.png') == b'original-png'
            assert bundle.read('02.jpg') == b'original-jpeg'
        assert client.head(url).status_code == 200
        assert client.get(url).content == response.content
        assert client.get('/bridge/invalid/images.zip').status_code == 410
        from dataclasses import replace
        bridge.tasks[token] = replace(bridge.tasks[token], kind='video')
        assert client.get(url).status_code == 404


def test_expiration_and_shutdown_remove_snapshots(bridge, tmp_path, monkeypatch):
    path = tmp_path / 'image.jpg'; path.write_bytes(b'img')
    bridge.create('title', 'body', '', [path])
    token = next(iter(bridge.tasks)); task = bridge.tasks[token]
    monkeypatch.setattr(xhs_qr.time, 'time', lambda: task.expires + 1)
    with TestClient(bridge.app) as client:
        assert client.get('/bridge/' + token).status_code == 410
        assert client.get(f'/bridge/{token}/media/0').status_code == 410
        assert client.get(f'/bridge/{token}/images.zip').status_code == 410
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
    service = xhs_qr.XhsQrBridge(port=0)
    monkeypatch.setattr(xhs_qr, 'lan_addresses', lambda: [])
    monkeypatch.setattr(service.tunnel, 'start', lambda port: (_ for _ in ()).throw(ValueError('HTTPS 不可用')))
    with pytest.raises(ValueError, match='局域网'):
        service.create('title', 'body', '', [image])
    service.stop()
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


def test_ios_picker_and_android_import_routes():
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
            assert schema == 'xhsdiscover://post_new_note'
            assert 'attach=' not in schema
            android = page.evaluate('(n) => buildXhsRoute(n, "Android")', data)
            encoded = parse_qs(urlparse(android).query)['data'][0]
            share = json.loads(base64.b64decode(encoded))
            assert share['note_info']['title']['value'] == note['title']
            assert share['note_info']['content']['value'] == note['content']
            assert (share['note_info']['image_info'][0]['url'] if kind == 'normal' else share['note_info']['video_info']['video']['url']) == (data['images'][0] if kind == 'normal' else data['video'])
        assert page.evaluate('(n) => buildXhsRoute(n, "Windows")', note) is None
        assert page.evaluate('(n) => buildXhsRoute(n, "Macintosh", "MacIntel", 5)', note).startswith('https://oia.')
        browser.close()



def test_ios_preview_guides_manual_handoff_and_copy_fallback():
    from playwright.sync_api import sync_playwright
    template = (ROOT / 'lumi/xhs_qr_preview.html').read_text()
    note = {'title': '中文🌟', 'content': '第一行\n第二行 #旅行', 'type': 'normal',
            'images': [], 'video': '', 'expiresAt': 9999999999}
    with sync_playwright() as p:
        if not Path(p.chromium.executable_path).exists():
            pytest.skip('Chromium not installed')
        browser = p.chromium.launch()
        for kind in ('normal', 'video'):
            page = browser.new_page(user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')
            page.set_content(template.replace('/*NOTE_DATA*/', json.dumps({**note, 'type': kind})))
            assert page.locator('#ios-help').is_visible()
            assert '不会自动导入' in page.locator('#ios-steps').inner_text()
            assert ('选择图片' if kind == 'normal' else '选择视频') in page.locator('#launch').inner_text()
            # HTTP LAN pages lack the secure Clipboard API. A rejected legacy copy
            # must leave the exact Unicode text selectable for manual copying.
            page.evaluate("document.execCommand = () => false")
            for button, value in (('#copy-title', note['title']), ('#copy-content', note['content'])):
                page.locator(button).click()
                assert page.locator('#manual-copy').is_visible()
                assert page.locator('#manual-copy').input_value() == value
                assert '长按' in page.locator('#copy-message').inner_text()
            page.evaluate("document.execCommand = () => true")
            page.locator('#copy-content').click()
            assert page.locator('#manual-copy').is_hidden()
            assert '已复制' in page.locator('#copy-message').inner_text()
        browser.close()


def test_ios_bulk_images_http_zip_and_secure_native_share():
    from playwright.sync_api import sync_playwright, expect
    template = (ROOT / 'lumi/xhs_qr_preview.html').read_text()
    note = {'title': '标题', 'content': '正文', 'type': 'normal',
            'images': ['/media/0', '/media/1'], 'video': '', 'expiresAt': 9999999999,
            'imagesDownloadUrl': '/bridge/token/images.zip'}
    html = template.replace('/*NOTE_DATA*/', json.dumps(note))
    with sync_playwright() as p:
        if not Path(p.chromium.executable_path).exists():
            pytest.skip('Chromium not installed')
        browser = p.chromium.launch()
        for secure in (False, True):
            page = browser.new_page(user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')
            origin = 'https://lumi.test' if secure else 'http://192.168.1.10:9753'
            page.route(origin + '/bridge/token', lambda route: route.fulfill(body=html, content_type='text/html'))
            page.route(origin + '/media/*', lambda route: route.fulfill(body='image-bytes', content_type='image/png'))
            if secure:
                page.add_init_script("""
                  window.sharedFiles = [];
                  navigator.canShare = ({files}) => files.length === 2;
                  navigator.share = async ({files}) => {
                    window.sharedFiles = await Promise.all(files.map(async f => ({name: f.name, type: f.type, text: await f.text()})));
                  };
                """)
            page.goto(origin + '/bridge/token')
            expect(page.locator('#save-all')).to_be_visible()
            if secure:
                expect(page.locator('#save-all')).to_have_text('保存全部图片到相册')
                page.locator('#save-all').click()
                expect(page.locator('#save-message')).to_contain_text('确认全部图片')
                assert page.evaluate('sharedFiles') == [
                    {'name': '01.png', 'type': 'image/png', 'text': 'image-bytes'},
                    {'name': '02.png', 'type': 'image/png', 'text': 'image-bytes'}]
                page.evaluate("() => {navigator.share = async () => {throw new DOMException('cancelled', 'AbortError')}}")
                page.locator('#save-all').click()
                expect(page.locator('#save-message')).to_contain_text('已取消')
                page.evaluate("() => {navigator.share = async () => {throw new Error('failed')}}")
                page.locator('#save-all').click()
                expect(page.locator('#save-all')).to_have_text('一键下载全部图片（ZIP）')
            else:
                expect(page.locator('#save-all')).to_have_text('一键下载全部图片（ZIP）')
                assert '不会将图片存入照片' in page.locator('#save-message').inner_text()
                # Observe the download URL without leaving the preview.
                page.evaluate("HTMLAnchorElement.prototype.click = function() {window.downloadUrl = this.href}")
                page.locator('#save-all').click()
                assert page.evaluate('downloadUrl') == origin + '/bridge/token/images.zip'
                page.evaluate('note.expiresAt = 0; checkExpiry()')
                expect(page.locator('#save-all')).to_be_disabled()
            page.close()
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

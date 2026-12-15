"""Local, expiring mobile handoff for Xiaohongshu. No account credentials involved."""
from __future__ import annotations

import base64
import html
import io
import ipaddress
import json
import re
import secrets
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import zipfile
from dataclasses import dataclass
from pathlib import Path

import segno
import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse

from lumi.xhs_https import HttpsTunnel

TTL = 30 * 60
IMAGE_TYPES = {'.png', '.jpg', '.jpeg', '.webp'}
HEADERS = {'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'}


def lan_addresses() -> list[str]:
    """Prefer physical interfaces; never offer localhost or common VPN interfaces."""
    addresses = []
    try:
        result = subprocess.run(['ifconfig'], capture_output=True, text=True, timeout=5)
        interface = ''
        for line in result.stdout.splitlines():
            if line and not line[0].isspace():
                interface = line.split(':')[0]
            match = re.search(r'\binet (\d+\.\d+\.\d+\.\d+)', line)
            if match and not interface.startswith(('lo', 'utun', 'tun', 'tap', 'docker', 'veth', 'tailscale')):
                addresses.append(match.group(1))
    except (OSError, subprocess.TimeoutExpired):
        pass
    if not addresses:
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
                sock.connect(('8.8.8.8', 80))
                addresses.append(sock.getsockname()[0])
        except OSError:
            pass
    return list(dict.fromkeys(a for a in addresses if _private_address(a)))


def _private_address(value: str) -> bool:
    addr = ipaddress.ip_address(value)
    return addr.version == 4 and addr.is_private and not (addr.is_loopback or addr.is_link_local or addr.is_unspecified)


def merge_tags(body: str, tags: str) -> str:
    existing = set(re.findall(r'#([^\s#]+)(?:\[话题\])?#', body))
    existing.update(re.findall(r'#([^\s#\[\]]+)', body))
    extra = []
    for tag in re.split(r'[,，\n]', tags):
        tag = tag.strip().strip('#').removesuffix('[话题]').strip()
        if tag and tag not in existing:
            existing.add(tag)
            extra.append('#' + tag)
    return body.rstrip() + (('\n' if body.strip() else '') + ' '.join(extra) if extra else '')


def validate_content(title: str, body: str, tags: str, paths: list[Path]) -> tuple[str, str, str]:
    title = title.strip() or body.strip()[:20]
    content = merge_tags(body, tags)
    if not title and not content.strip():
        raise ValueError('标题或正文不能为空')
    exceeded = []
    if len(title) > 20:
        exceeded.append(f'标题当前 {len(title)} 字，最多 20 字，需减少 {len(title) - 20} 字')
    if len(content) > 1000:
        exceeded.append(f'正文（含合并后的标签）当前 {len(content)} 字，最多 1000 字，需减少 {len(content) - 1000} 字')
    if exceeded:
        raise ValueError('；'.join(exceeded) + '。请关闭弹窗，修改小红书文案后重新生成二维码。')
    if not paths:
        raise ValueError('请选择 1–18 张图片或一个 MP4/H.264 视频')
    if all(p.suffix.lower() in IMAGE_TYPES for p in paths):
        if len(paths) > 18:
            raise ValueError('图文最多支持 18 张图片')
        return title, content, 'normal'
    if len(paths) != 1 or paths[0].suffix.lower() != '.mp4':
        raise ValueError('请选择 PNG/JPEG/WebP 图片，或单个 MP4/H.264 视频；其他格式请先转换，图片和视频不能混选')
    try:
        probe = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
                                '-show_entries', 'stream=codec_name', '-of', 'json', str(paths[0])],
                               capture_output=True, text=True, timeout=15, check=True)
        streams = json.loads(probe.stdout).get('streams', [])
        if not streams or streams[0].get('codec_name') != 'h264':
            raise ValueError('视频必须使用 H.264 编码，请转换为 MP4/H.264 后重试')
    except (OSError, subprocess.SubprocessError, json.JSONDecodeError) as exc:
        raise ValueError('无法检查视频编码，请确认 FFmpeg 已安装、文件为有效 MP4 视频') from exc
    return title, content, 'video'


@dataclass(frozen=True)
class Task:
    title: str
    content: str
    kind: str
    files: tuple[Path, ...]
    directory: Path
    expires: float


class XhsQrBridge:
    def __init__(self, port: int = 9753):
        self.port = port
        self.tasks: dict[str, Task] = {}
        self.lock = threading.RLock()
        self.server = None
        self.thread = None
        self.sock = None
        self.tunnel = HttpsTunnel()
        self.app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
        self.app.add_api_route('/bridge/{token}', self.preview, methods=['GET'])
        self.app.add_api_route('/bridge/{token}/media/{index}', self.media, methods=['GET', 'HEAD'])
        self.app.add_api_route('/bridge/{token}/images.zip', self.images_archive, methods=['GET', 'HEAD'])

    def _purge(self):
        for token, task in list(self.tasks.items()):
            if task.expires <= time.time():
                shutil.rmtree(task.directory, ignore_errors=True)
                del self.tasks[token]

    def start(self):
        with self.lock:
            if self.thread and self.thread.is_alive():
                if not self.server.started:
                    raise ValueError('手机中转服务正在启动，请稍后重试')
                return
            sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            try:
                sock.bind(('0.0.0.0', self.port))
                sock.listen(128)
            except OSError as exc:
                sock.close()
                raise ValueError(f'手机中转端口 {self.port} 无法使用（可能已被占用），请关闭占用程序后重试') from exc
            self.port = sock.getsockname()[1]
            self.sock = sock
            self.server = uvicorn.Server(uvicorn.Config(
                self.app, log_level='error', access_log=False, lifespan='off',
                proxy_headers=True, forwarded_allow_ips='127.0.0.1'))
            self.thread = threading.Thread(target=self.server.run, kwargs={'sockets': [sock]}, daemon=True)
            self.thread.start()
            for _ in range(100):
                if self.server.started:
                    return
                if not self.thread.is_alive():
                    break
                time.sleep(.02)
            sock.close()
            self.server.should_exit = True
            raise ValueError('手机中转服务启动失败，请检查端口或防火墙后重试')

    def stop(self):
        with self.lock:
            self.tunnel.stop()
        if self.server:
            self.server.should_exit = True
        if self.thread:
            self.thread.join(timeout=5)
        if self.sock:
            self.sock.close()
        with self.lock:
            for task in self.tasks.values():
                shutil.rmtree(task.directory, ignore_errors=True)
            self.tasks.clear()

    def create(self, title: str, body: str, tags: str, paths: list[Path]) -> dict:
        title, content, kind = validate_content(title, body, tags, paths)
        self.start()
        with self.lock:
            self._purge()
            if len(self.tasks) >= 32:
                raise ValueError('有效二维码过多，请等待旧二维码过期后重试')
            warning = ''
            try:
                origin = self.tunnel.start(self.port)
                endpoints = [('HTTPS · 支持 iPhone 批量保存', origin)]
            except ValueError as exc:
                addresses = lan_addresses()
                if not addresses:
                    raise ValueError(str(exc) + '；也未找到可用的局域网地址') from exc
                warning = str(exc) + '。当前为局域网 HTTP 二维码，iPhone 无法调用系统批量保存，请重新生成 HTTPS 二维码。'
                endpoints = [(address, f'http://{address}:{self.port}') for address in addresses]
            directory = Path(tempfile.mkdtemp(prefix='lumi-xhs-'))
            token = None
            try:
                files = []
                for i, path in enumerate(paths):
                    target = directory / f'{i}{path.suffix.lower()}'
                    shutil.copyfile(path, target)
                    files.append(target)
                token = secrets.token_urlsafe(32)
                task = Task(title, content, kind, tuple(files), directory, time.time() + TTL)
                self.tasks[token] = task
                options = []
                for address, origin in endpoints:
                    url = f'{origin}/bridge/{token}'
                    svg = io.BytesIO()
                    segno.make(url, micro=False).save(svg, kind='svg', scale=6)
                    options.append({'address': address, 'url': url,
                                    'qr': 'data:image/svg+xml;base64,' + base64.b64encode(svg.getvalue()).decode()})
                return {'expiresAt': int(task.expires), 'options': options,
                        'secure': not warning, 'warning': warning}
            except Exception:
                if token:
                    self.tasks.pop(token, None)
                shutil.rmtree(directory, ignore_errors=True)
                raise

    def get(self, token: str) -> Task:
        with self.lock:
            self._purge()
            task = self.tasks.get(token)
            if not task:
                raise HTTPException(410, '二维码不存在或已过期，请在电脑重新生成')
            return task

    async def media(self, token: str, index: int):
        task = self.get(token)
        if index < 0 or index >= len(task.files):
            raise HTTPException(404, '素材不存在')
        return FileResponse(task.files[index], headers=HEADERS)

    async def images_archive(self, token: str):
        with self.lock:
            task = self.get(token)
            if task.kind != 'normal':
                raise HTTPException(404, '此笔记没有图片')
            archive = task.directory / 'images.zip'
            if not archive.exists():
                pending = task.directory / 'images.zip.tmp'
                try:
                    # Images are already compressed. Keep original bytes and note order.
                    with zipfile.ZipFile(pending, 'w', compression=zipfile.ZIP_STORED) as bundle:
                        for index, path in enumerate(task.files, 1):
                            bundle.write(path, arcname=f'{index:02d}{path.suffix}')
                    pending.replace(archive)
                finally:
                    pending.unlink(missing_ok=True)
        return FileResponse(archive, media_type='application/zip',
                            filename='lumi-xiaohongshu-images.zip', headers=HEADERS)

    async def preview(self, token: str, request: Request):
        try:
            task = self.get(token)
        except HTTPException:
            return HTMLResponse('<meta name="viewport" content="width=device-width"><p>二维码不存在或已过期，请在电脑重新生成。</p>', status_code=410, headers=HEADERS)
        base_url = str(request.url.replace(query='', fragment='')).rstrip('/')
        # Use our known public origin instead of trusting arbitrary forwarded
        # headers. This also keeps every fetched image HTTPS behind the tunnel.
        if self.tunnel.url and request.url.hostname == self.tunnel.url.removeprefix('https://'):
            base_url = f'{self.tunnel.url}/bridge/{token}'
        urls = [base_url + f'/media/{i}' for i in range(len(task.files))]
        data = {'type': task.kind, 'title': task.title, 'content': task.content,
                'images': urls if task.kind == 'normal' else [], 'video': urls[0] if task.kind == 'video' else '',
                'expiresAt': int(task.expires),
                'imagesDownloadUrl': base_url + '/images.zip' if task.kind == 'normal' else ''}
        # Prevent note text from breaking out of the embedded JSON script element.
        payload = json.dumps(data, ensure_ascii=False).replace('<', '\\u003c').replace('>', '\\u003e').replace('&', '\\u0026')
        media = ('<video controls playsinline preload="metadata" src="' + html.escape(urls[0], quote=True) + '"></video>'
                 if task.kind == 'video' else ''.join('<img alt="笔记配图" src="' + html.escape(u, quote=True) + '">' for u in urls))
        template = Path(__file__).with_name('xhs_qr_preview.html').read_text(encoding='utf-8')
        replacements = {'<!--MEDIA-->': media, '<!--TITLE-->': html.escape(task.title),
                        '<!--CONTENT-->': html.escape(task.content), '/*NOTE_DATA*/': payload}
        page = re.sub(r'<!--(?:MEDIA|TITLE|CONTENT)-->|/\*NOTE_DATA\*/',
                      lambda match: replacements[match.group()], template)
        return HTMLResponse(page, headers=HEADERS)

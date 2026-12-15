"""Server-side upload to the independent Lumi content allocation website."""
from __future__ import annotations

import hashlib
import json
import os
from contextlib import ExitStack
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from lumi.xhs_qr import validate_content


class ContentUploadError(ValueError):
    pass


def upload_content(title: str, body: str, tags: str, paths: list[Path], *, url: str | None = None,
                   key: str | None = None, category: str = 'daily', transport=None) -> dict:
    if category not in ('starter', 'daily'):
        raise ContentUploadError('请选择起号库或日常库')
    origin = (url or os.environ.get('LUMI_CONTENT_CENTER_URL', '')).rstrip('/')
    secret = key if key is not None else os.environ.get('LUMI_CONTENT_CENTER_KEY', '')
    if not origin:
        raise ContentUploadError('尚未配置内容网站地址，请设置 LUMI_CONTENT_CENTER_URL')
    address = urlsplit(origin)
    if address.scheme != 'https' and not (address.scheme == 'http' and address.hostname in ('localhost', '127.0.0.1')):
        raise ContentUploadError('内容网站地址必须使用 HTTPS（本机调试可使用 HTTP）')
    if not address.hostname or address.username or address.password or address.query or address.fragment or address.path:
        raise ContentUploadError('请将内容网站地址配置为域名根地址')
    if not secret:
        raise ContentUploadError('尚未配置上传密钥：请设置 Lumi 后端环境变量 LUMI_CONTENT_CENTER_KEY 并重启')
    if any(path.suffix.lower() not in ('.png', '.jpg', '.jpeg', '.webp') for path in paths):
        raise ContentUploadError('领用网站第一版仅支持 PNG/JPEG/WebP 图文')
    try:
        title, content, _ = validate_content(title, body, tags, paths)
    except ValueError as exc:
        raise ContentUploadError(str(exc).replace('重新生成二维码', '重新上传')) from exc
    total = 0
    hashes = []
    for path in paths:
        size = path.stat().st_size
        total += size
        if size > 20 * 1024 * 1024 or total > 100 * 1024 * 1024:
            raise ContentUploadError('单张图片最多 20MB，单条内容最多 100MB')
        hashed = hashlib.sha256()
        with path.open('rb') as source:
            for chunk in iter(lambda: source.read(1024 * 1024), b''):
                hashed.update(chunk)
        hashes.append(hashed.hexdigest())
    upload_id = hashlib.sha256(json.dumps([title, content, hashes], ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()
    types = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp'}
    try:
        with ExitStack() as stack:
            files = [('files', (f'{index+1:02d}{path.suffix.lower()}', stack.enter_context(path.open('rb')), types[path.suffix.lower()])) for index, path in enumerate(paths)]
            with httpx.Client(timeout=httpx.Timeout(180, connect=15), follow_redirects=False, transport=transport) as client:
                response = client.post(origin + '/api/uploads', headers={'Authorization': 'Bearer ' + secret},
                                       data={'title': title, 'body': content, 'tags': '', 'idempotency_key': upload_id, 'category': category}, files=files)
        if response.status_code not in (200, 201):
            try:
                detail = response.json().get('detail', '')
            except ValueError:
                detail = ''
            # Avoid echoing arbitrary upstream text or credentials into the browser.
            messages = {401: '上传密钥无效，请检查 Lumi 后端配置', 413: '图片大小超过服务器限制',
                        409: '内容标识冲突，请检查素材后重试', 400: '标题、正文或图片未通过网站校验',
                        502: '内容网站暂时不可用，请稍后重试', 503: '内容网站暂时不可用，请稍后重试'}
            if response.status_code == 400 and detail in ('只支持有效的 PNG/JPEG/WebP 图片', '标题不能为空且最多 20 字，正文含话题最多 1000 字'):
                raise ContentUploadError(detail)
            raise ContentUploadError(messages.get(response.status_code, f'上传失败（HTTP {response.status_code}），请稍后重试'))
        result = response.json()
        if not isinstance(result, dict) or not isinstance(result.get('id'), str) or not isinstance(result.get('duplicate'), bool) or result.get('status') not in ('available', 'hidden', 'claimed'):
            raise ContentUploadError('内容网站返回格式无效，请检查地址配置')
        return {'id': result['id'], 'duplicate': result['duplicate'], 'status': result['status'], 'websiteUrl': origin}
    except httpx.TimeoutException as exc:
        raise ContentUploadError('上传超时，可再次点击上传；相同内容不会重复入库') from exc
    except (httpx.HTTPError, ValueError) as exc:
        if isinstance(exc, ContentUploadError):
            raise
        raise ContentUploadError('无法连接内容网站或返回格式无效，请检查地址和网络后重试') from exc

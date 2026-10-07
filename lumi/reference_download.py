"""Pinned public-network downloads and optional logged-in social video extraction."""
from __future__ import annotations
import http.client
import json
from functools import lru_cache
from urllib.parse import urlencode
import ipaddress
import mimetypes
import socket
import ssl
import certifi
import threading
import time
import uuid
from pathlib import Path
from urllib.parse import urlsplit, urljoin
from fastapi import HTTPException
from lumi.platform_runner import platform_lock

IMAGE_LIMIT=50*1024*1024
VIDEO_LIMIT=500*1024*1024
MIMES={'image/png':'.png','image/jpeg':'.jpg','image/webp':'.webp','image/gif':'.gif','video/mp4':'.mp4','video/webm':'.webm'}

def download_tls_context():
    # Python.org macOS installations may have no OpenSSL default CA file.
    # Add bundled roots while preserving system/SSL_CERT_FILE trust and verification.
    context=ssl.create_default_context()
    context.load_verify_locations(cafile=certifi.where())
    return context

@lru_cache(maxsize=256)
def real_dns(host,epoch):
    # Fixed DoH destination; no system proxy, no untrusted resolver or redirects.
    conn=http.client.HTTPConnection('cloudflare-dns.com',443,timeout=10)
    sock=socket.create_connection(('1.1.1.1',443),timeout=10)
    try:
        conn.sock=download_tls_context().wrap_socket(sock,server_hostname='cloudflare-dns.com')
        conn.request('GET','/dns-query?'+urlencode({'name':host,'type':'A'}),headers={'Host':'cloudflare-dns.com','Accept':'application/dns-json'})
        response=conn.getresponse()
        if response.status!=200:raise ValueError('公共 DNS 查询失败，请检查网络后重试')
        raw=response.read(65537)
        if len(raw)>65536:raise ValueError('DNS 响应超过上限')
        data=json.loads(raw)
        if data.get('Status')!=0:raise ValueError('公共 DNS 未取得素材地址')
        return [r['data'] for r in data.get('Answer',[]) if r.get('type')==1]
    finally:
        conn.close()
        sock.close()

def public_address(url):
    p=urlsplit(url)
    if p.scheme not in ('http','https') or not p.hostname or p.username or p.password or p.port not in (None,80,443):raise ValueError('只允许公共 HTTP/HTTPS 素材地址')
    ips=list(dict.fromkeys(r[4][0] for r in socket.getaddrinfo(p.hostname,p.port or (443 if p.scheme=='https' else 80),type=socket.SOCK_STREAM)))
    fake=ipaddress.ip_network('198.18.0.0/15')
    if any(ipaddress.ip_address(ip) in fake for ip in ips if ':' not in ip):
        # Only platform/CDN names qualify, never IP literals or arbitrary input hosts.
        h=p.hostname.lower();trusted=h in ('xiaohongshu.com','xhslink.cn','xhslink.com','xhscdn.com','douyin.com','douyinvod.com','byteimg.com') or h.endswith(('.xiaohongshu.com','.xhslink.cn','.xhslink.com','.xhscdn.com','.douyin.com','.douyinvod.com','.byteimg.com'))
        if not trusted:raise ValueError('当前 DNS 返回 Fake-IP 保留地址；此来源不能使用公共 DNS 回退，请使用真实 DNS 后重试')
        if any(not ipaddress.ip_address(ip).is_global and not (':' not in ip and ipaddress.ip_address(ip) in fake) for ip in ips):raise ValueError('禁止下载内网、回环或保留地址')
        ips=real_dns(h,int(time.time()//60))
    if not ips or any(not ipaddress.ip_address(ip).is_global for ip in ips):raise ValueError('禁止下载内网、回环或保留地址')
    return p,ips[0]

def platform_of(url):
    h=(urlsplit(url).hostname or '').lower()
    if h in ('xiaohongshu.com','xhslink.com','xhslink.cn') or h.endswith(('.xiaohongshu.com','.xhslink.com','.xhslink.cn')):return 'xiaohongshu'
    if h=='douyin.com' or h.endswith('.douyin.com'):return 'douyin'
    return ''

def pinned_response(url,headers=None,timeout=25):
    p,ip=public_address(url);port=p.port or (443 if p.scheme=='https' else 80)
    conn=http.client.HTTPConnection(p.hostname,port,timeout=timeout)
    sock=socket.create_connection((ip,port),timeout=timeout)
    try:
        if p.scheme=='https':sock=download_tls_context().wrap_socket(sock,server_hostname=p.hostname)
        conn.sock=sock
        conn.request('GET',(p.path or '/')+('?' + p.query if p.query else ''),headers={'Host':p.netloc,'User-Agent':'Mozilla/5.0 lumi-reference/1.0',**{k:v for k,v in (headers or {}).items() if k.lower() not in ('accept-encoding','host')},'Accept-Encoding':'identity'})
        return conn,conn.getresponse()
    except Exception:
        conn.close()
        sock.close()
        raise

def download_file(url,directory,kind,cancelled=lambda:False,headers_for_url=lambda _:{}):
    directory.mkdir(parents=True,exist_ok=True);partial=directory/(uuid.uuid4().hex+'.part');conn=None
    try:
        for hop in range(6):
            if cancelled():raise InterruptedError('已取消')
            conn,response=pinned_response(url,headers_for_url(url))
            if response.status in (301,302,303,307,308):
                target=response.getheader('Location');conn.close();conn=None
                if not target:raise ValueError('素材重定向缺少地址')
                url=urljoin(url,target);continue
            break
        else:raise ValueError('素材重定向次数过多')
        if response.status!=200:raise ValueError(f'下载失败，HTTP {response.status}；可重新采集或手动上传')
        mime=response.getheader('Content-Type','').split(';')[0].lower()
        if mime not in MIMES or (kind=='image' and not mime.startswith('image/')) or (kind=='video' and not mime.startswith('video/')):raise ValueError('返回的不是支持的图片/视频文件')
        limit=IMAGE_LIMIT if kind=='image' else VIDEO_LIMIT
        length=response.getheader('Content-Length')
        if length and int(length)>limit:raise ValueError(f'文件超过 {limit//1024//1024}MB 上限')
        total=0;start=time.monotonic()
        with partial.open('wb') as file:
            while True:
                if cancelled():raise InterruptedError('已取消')
                if time.monotonic()-start>600:raise TimeoutError('下载超时，请重试')
                chunk=response.read(256*1024)
                if not chunk:break
                total+=len(chunk)
                if total>limit:raise ValueError(f'文件超过 {limit//1024//1024}MB 上限')
                file.write(chunk)
        if length and total!=int(length):raise ValueError('文件下载不完整，请重试')
        validate_file(partial,mime)
        path=partial.with_suffix(MIMES[mime]);partial.rename(path)
        return path,mime
    finally:
        if conn:conn.close()
        partial.unlink(missing_ok=True)

def validate_file(path,mime):
    with path.open('rb') as f:head=f.read(32)
    valid={'image/png':head.startswith(b'\x89PNG\r\n\x1a\n'),'image/jpeg':head.startswith(b'\xff\xd8\xff'),'image/webp':head.startswith(b'RIFF') and head[8:12]==b'WEBP','image/gif':head.startswith((b'GIF87a',b'GIF89a')),'video/mp4':head[4:8]==b'ftyp','video/webm':head.startswith(b'\x1a\x45\xdf\xa3')}
    if not valid.get(mime):raise ValueError('文件格式校验失败，不会保存为成功素材')
    if mime.startswith('image/'):
        from PIL import Image
        try:
            with Image.open(path) as image:image.verify()
        except Exception:raise ValueError('图片损坏或格式校验失败') from None
    else:
        import shutil, subprocess, json
        probe=shutil.which('ffprobe')
        if not probe:raise ValueError('视频校验需要 ffprobe，请安装 FFmpeg 后重试')
        result=subprocess.run([probe,'-v','error','-show_entries','stream=codec_type','-of','json',str(path)],capture_output=True,text=True,timeout=30)
        try:streams=json.loads(result.stdout).get('streams',[])
        except ValueError:streams=[]
        if result.returncode or not any(s.get('codec_type')=='video' for s in streams):raise ValueError('视频文件损坏或缺少可播放的视频轨道')

VIDEO_EXTRACT_JS = """() => {
 const url=new URL(location.href),id=url.searchParams.get('modal_id')||url.searchParams.get('aweme_id')||location.pathname.split('/').filter(Boolean).at(-1);
 const urls=[];const add=u=>{if(typeof u==='string' && /^https?:/.test(u) && !u.includes('.m3u8'))urls.push(u)};
 const seen=new WeakSet();let count=0;
 const streams=(v,depth=0)=>{
  if(!v||typeof v!=='object'||depth>12||seen.has(v)||++count>10000)return;seen.add(v);
  if(Array.isArray(v)){v.forEach(x=>streams(x,depth+1));return}
  for(const [key,value] of Object.entries(v)){
   if(/^(masterUrl|playAddr|play_addr|playUrl|play_url|downloadAddr|download_addr|url|backupUrls)$/.test(key)){
    if(typeof value==='string')add(value);
    if(Array.isArray(value))value.forEach(add);
    if(value&&typeof value==='object')(value.url_list||value.urlList||[]).forEach(add);
   }
   streams(value,depth+1);
  }
 };
 const note=window.__INITIAL_STATE__?.note?.noteDetailMap?.[id]?.note;
 if(note){streams(note.video?.media?.stream?.h264);streams(note.video?.media?.stream?.h265);streams(note.video);}
 const visited=new WeakSet();let searched=0;
 const find=(v,depth=0)=>{
  if(depth>12||!v||typeof v!=='object'||visited.has(v)||++searched>10000)return;visited.add(v);
  if(String(v.aweme_id||v.awemeId||'')===id){streams(v.video);return}
  Object.values(v).forEach(x=>find(x,depth+1));
 };
 find(window._ROUTER_DATA);
 for(const script of document.querySelectorAll('script#RENDER_DATA,script[type="application/json"]')){
  if(script.textContent.length>2*1024*1024)continue;
  try{find(JSON.parse(script.textContent))}catch{try{find(JSON.parse(decodeURIComponent(script.textContent)))}catch{}}
 }
 const containers=Array.from(document.querySelectorAll('[data-e2e="feed-active-video"],[data-e2e="player-container"]'));
 const root=containers.find(n=>[n.getAttribute('data-e2e-vid'),n.getAttribute('data-e2e-aweme-id')].includes(id))||containers.find(n=>n.matches('[data-e2e="feed-active-video"]'))||document.querySelector('.note-slider,.media-container');
 const videos=Array.from((root||document).querySelectorAll('video'));
 if(root||videos.length===1)videos.forEach(v=>{add(v.currentSrc);add(v.src);v.querySelectorAll('source').forEach(s=>add(s.src))});
 document.querySelectorAll('meta[property="og:video"],meta[property="og:video:url"],meta[property="og:video:secure_url"]').forEach(m=>add(m.content));
 return [...new Set(urls)];
}"""

def social_download(task,store,cancelled):
    import importlib
    from playwright.sync_api import sync_playwright
    platform=platform_of(task['url'])
    if not platform:raise ValueError('第一版仅支持小红书和抖音视频，其他视频请手动上传')
    public_address(task['url'])
    module=importlib.import_module('xhs_publish' if platform=='xiaohongshu' else 'douyin_publish')
    with platform_lock(platform,cancelled):
        if cancelled():raise InterruptedError('已取消')
        store.task_state(task['id'],'downloading','正在使用 lumi 平台登录态读取视频')
        with sync_playwright() as p:
            context=module._launch(p,headed=False,base=None,proxy=None)
            try:
                page=context.new_page();page_deadline=time.monotonic()+45
                def route(request_route):
                    if cancelled() or time.monotonic()>page_deadline:request_route.abort();return
                    url=request_route.request.url
                    if url.startswith(('data:','blob:')):request_route.continue_();return
                    try:
                        if request_route.request.is_navigation_request() and platform_of(url)!=platform:raise ValueError('页面跳转到非目标平台')
                        # Fulfill browser GETs through the same DNS-pinned transport. This also
                        # prevents a second browser DNS lookup from rebinding to a local service.
                        if request_route.request.method != 'GET':raise ValueError('只读采集不执行提交请求')
                        conn,response=pinned_response(url,request_route.request.headers,timeout=10)
                        try:
                            body=response.read(10*1024*1024+1)
                            if len(body)>10*1024*1024:raise ValueError('页面资源过大')
                            headers={k:v for k,v in response.getheaders() if k.lower() not in ('transfer-encoding','content-length')}
                            request_route.fulfill(status=response.status,headers=headers,body=body)
                        finally:conn.close()
                    except Exception:request_route.abort()
                context.route('**/*',route)
                page.goto(task['url'],wait_until='domcontentloaded',timeout=45000)
                page.wait_for_timeout(2500)
                text=page.locator('body').inner_text(timeout=10000)
                if any(word in text for word in ('完成验证','安全验证','拖动滑块','扫码登录后','登录后查看')):
                    raise PermissionError('平台要求登录或验证码：请到账号页操作后重试；也可手动上传视频')
                candidates=page.evaluate(VIDEO_EXTRACT_JS)
                if not candidates:
                    note_type=page.evaluate("() => {const u=new URL(location.href);const id=u.searchParams.get('noteId')||location.pathname.split('/').filter(Boolean).at(-1);return window.__INITIAL_STATE__?.note?.noteDetailMap?.[id]?.note?.type||''}")
                    if note_type=='normal':raise ValueError('这个来源是图文笔记，不包含视频；请采集正文与图片')
                    raise PermissionError('未取得可下载视频：可能需要登录/验证或页面协议变化，请重新登录后重试或手动上传')
                errors=[]
                for url in candidates[:5]:
                    if cancelled():raise InterruptedError('已取消')
                    def headers(target):
                        # Cookies remain in memory, scoped by Playwright to this exact URL on every hop.
                        cookie='; '.join(c['name']+'='+c['value'] for c in context.cookies([target]))
                        return {'Referer':page.url,**({'Cookie':cookie} if cookie else {})}
                    try:return download_file(url,store.root/'media','video',cancelled,headers)
                    except (InterruptedError,PermissionError):raise
                    except Exception as e:errors.append(str(e))
                raise ValueError(errors[-1] if errors else '视频下载失败')
            finally:context.close()

class DownloadManager:
    def __init__(self,store):self.store=store;self.stop_event=threading.Event();self.condition=threading.Condition();self.thread=None
    def start(self):
        if self.thread and self.thread.is_alive():return
        self.store.recover();self.stop_event.clear();self.thread=threading.Thread(target=self.run,daemon=True);self.thread.start()
    def notify(self):
        with self.condition:self.condition.notify_all()
    def stop(self):self.stop_event.set();self.notify()
    def run(self):
        while not self.stop_event.is_set():
            with self.store.db() as db:r=db.execute("SELECT id FROM jobs WHERE state='queued' ORDER BY created LIMIT 1").fetchone()
            if not r:
                with self.condition:self.condition.wait(timeout=2)
                continue
            task=self.store.task(r['id']);cancelled=lambda:self.stop_event.is_set() or self.store.task(task['id'])['state']=='cancelled'
            path=None
            try:
                if task['kind']=='video':path,mime=social_download(task,self.store,cancelled)
                else:
                    self.store.task_state(task['id'],'downloading','正在下载图片')
                    ref=self.store.get(task['ref']);position=1
                    with self.store.db() as db:
                        rows=[r['id'] for r in db.execute("SELECT id FROM jobs WHERE ref=? AND kind='image' ORDER BY created",(task['ref'],))]
                        position=task.get('position') or rows.index(task['id'])+1
                    def image_headers(target):
                        h=(urlsplit(target).hostname or '').lower()
                        return {'Referer':'https://www.xiaohongshu.com/'} if h.endswith(('.xhscdn.com','.xiaohongshu.com')) else {}
                    path,mime=download_file(task['url'],self.store.root/'media','image',cancelled,image_headers)
                if cancelled():raise InterruptedError('已取消')
                self.store.add_media(task['ref'],path,mime,('视频' if task['kind']=='video' else f'图片 {position:02d}')+path.suffix)
                self.store.task_state(task['id'],'completed','文件已下载，可以本地预览')
            except InterruptedError:self.store.cancel(task['id'])
            except PermissionError as e:self.store.task_state(task['id'],'waiting',str(e))
            except Exception as e:self.store.task_state(task['id'],'failed',('下载失败：'+str(e))[:300])
            finally:
                if path and self.store.task(task['id'])['state']!='completed':path.unlink(missing_ok=True)

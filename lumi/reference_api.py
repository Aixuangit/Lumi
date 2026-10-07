from __future__ import annotations
import asyncio
import uuid
from pathlib import Path
from fastapi import APIRouter, HTTPException, Request, UploadFile, File, Form
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from lumi.reference_store import ReferenceStore, source_url, note_identity
from lumi.reference_download import DownloadManager, IMAGE_LIMIT, VIDEO_LIMIT, MIMES, validate_file, platform_of

class SnapshotRequest(BaseModel):
    sessionId:str
    ids:list[str]=Field(default_factory=list,max_length=10)
class PairRequest(BaseModel):extensionId:str
class DownloadRequest(BaseModel):kind:str;url:str


def routes(store:ReferenceStore,manager:DownloadManager):
    router=APIRouter()
    def enqueue_media(ref,payload):
        urls=payload.get('images',[])
        if not isinstance(urls,list) or len(urls)>50 or any(not isinstance(u,str) for u in urls):raise HTTPException(400,'最多采集 50 张图片，请减少选择')
        for index,url in enumerate(dict.fromkeys(urls)):
            position=payload.get('imageOrder',[])[index] if payload.get('imageOrder') else index+1
            store.enqueue(ref,'image',source_url(url),position)
        if payload.get('downloadVideo'):
            if not platform_of(payload.get('sourceUrl','')):raise HTTPException(400,'视频下载仅支持小红书和抖音来源')
            store.enqueue(ref,'video',source_url(payload['sourceUrl']))
        manager.notify()
    def validate_payload(p):
        if not isinstance(p,dict):raise HTTPException(400,'资料必须是对象')
        urls=p.get('images',[])
        if not isinstance(urls,list) or len(urls)>50 or any(not isinstance(u,str) for u in urls):raise HTTPException(400,'最多采集 50 张图片')
        for u in urls:source_url(str(u))
        order=p.get('imageOrder',[])
        if not isinstance(order,list) or len(order)>50 or any(type(i) is not int or i<1 or i>50 for i in order) or ('images' in p and order and len(order)!=len(urls)):raise HTTPException(400,'图片顺序格式无效')
        if p.get('downloadVideo') and not platform_of(p.get('sourceUrl','')):raise HTTPException(400,'视频下载仅支持小红书和抖音')
    @router.get('/api/references')
    def listing(q:str='',kind:str='',group:str='',trash:bool=False):return store.list(q,kind,group,trash)
    @router.post('/api/references')
    async def create(request:Request):
        p=await request.json();validate_payload(p);r=store.save(p);enqueue_media(r['id'],p);return store.get(r['id'])
    @router.post('/api/references/snapshots')
    def snapshot(req:SnapshotRequest):return store.snapshot(req.sessionId,req.ids)
    @router.get('/api/references/pairings')
    def pairings():return store.pairs()
    @router.post('/api/references/pairings')
    def pair(req:PairRequest):return store.pair(req.extensionId)
    @router.delete('/api/references/pairings/{id}')
    def revoke(id:str):store.revoke(id);return {'ok':True}
    @router.get('/api/references/media/{id}')
    def media(id:str):
        path,data=store.media(id);return FileResponse(path,media_type=data['mime'],headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'})
    @router.get('/api/references/tasks/{id}')
    def task(id:str):
        t=store.task(id);return {k:t[k] for k in ('id','ref','kind','state','message','created','position')}
    @router.post('/api/references/tasks/{id}/cancel')
    def cancel(id:str):store.cancel(id);manager.notify();return {'ok':True}
    @router.post('/api/references/tasks/{id}/retry')
    def retry(id:str):
        task=store.task(id)
        if task['state'] not in ('failed','waiting','cancelled'):raise HTTPException(409,'任务尚未结束或已经完成')
        store.cancel(id);new=store.enqueue(task['ref'],task['kind'],task['url'],task.get('position',0));manager.notify();return {'id':new}
    @router.get('/api/references/{id}')
    def detail(id:str):return store.get(id)
    @router.put('/api/references/{id}')
    async def edit(id:str,request:Request):
        p=await request.json();validate_payload(p);return store.save(p,id)
    @router.post('/api/references/{id}/trash')
    def trash(id:str):store.trash(id,True);return {'ok':True}
    @router.post('/api/references/{id}/restore')
    def restore(id:str):store.trash(id,False);return store.get(id)
    @router.post('/api/references/{id}/download')
    def download(id:str,req:DownloadRequest):
        if req.kind not in ('image','video'):raise HTTPException(400,'媒体类型无效')
        url=source_url(req.url)
        if req.kind=='video' and not platform_of(url):raise HTTPException(400,'仅支持小红书和抖音视频页面')
        task=store.enqueue(id,req.kind,url);manager.notify();return {'id':task}
    @router.post('/api/references/{id}/upload')
    async def upload(id:str,file:UploadFile=File(...)):
        r=store.get(id)
        if r['trashed']:raise HTTPException(404,'资料已移入回收站')
        mime=file.content_type or ''
        if mime not in MIMES:raise HTTPException(400,'请上传 PNG/JPEG/WebP/GIF 图片或 MP4/WebM 视频')
        limit=VIDEO_LIMIT if mime.startswith('video/') else IMAGE_LIMIT
        root=store.root/'media';root.mkdir(parents=True,exist_ok=True);path=root/(uuid.uuid4().hex+MIMES[mime]);partial=path.with_suffix('.part');size=0
        try:
            with partial.open('wb') as f:
                while chunk:=await file.read(256*1024):
                    size+=len(chunk)
                    if size>limit:raise HTTPException(413,f'文件超过 {limit//1024//1024}MB 上限')
                    f.write(chunk)
            try:validate_file(partial,mime)
            except ValueError as e:raise HTTPException(400,str(e)) from None
            partial.rename(path);store.add_media(id,path,mime,Path(file.filename or '素材').name)
        except BaseException:path.unlink(missing_ok=True);raise
        finally:partial.unlink(missing_ok=True);await file.close()
        return store.get(id)
    @router.get('/api/clipper/status')
    def status():return {'ok':True,'name':'lumi','protocol':1,'clipperVersion':'0.1.2'}
    @router.get('/api/clipper/captures/{receipt}')
    def capture_status(receipt:str,request:Request):
        origin=request.headers.get('origin') or 'chrome-extension://'+request.headers.get('x-lumi-extension','')
        return store.capture_status(receipt,origin)
    @router.post('/api/clipper')
    async def clip(request:Request):
        p=await request.json();validate_payload(p)
        if p.get('updateId'):
            old=store.get(p['updateId'])
            if old['sourceUrl']!=source_url(p.get('sourceUrl','')) and not (note_identity(old['sourceUrl']) and note_identity(old['sourceUrl'])==note_identity(p.get('sourceUrl',''))):raise HTTPException(400,'更新资料必须来自同一个网页')
            r=store.save(p,p['updateId'])
        else:r=store.save(p)
        enqueue_media(r['id'],p)
        out=store.get(r['id']);origin=request.headers.get('origin') or 'chrome-extension://'+request.headers.get('x-lumi-extension','')
        out['captureReceipt']=store.capture_receipt(r['id'],origin);return out
    return router

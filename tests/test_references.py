import json
import socket
import threading
import time
from pathlib import Path
import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from lumi.reference_store import ReferenceStore, clean_text, source_url
from lumi.reference_api import routes
from lumi.reference_download import DownloadManager, public_address, download_file, validate_file, platform_of
from lumi.platform_runner import platform_lock

@pytest.fixture
def store(tmp_path):return ReferenceStore(tmp_path)

def item(store,**kw):return store.save({'title':'中文🐼','body':'段落一\n\n段落二✨','sourceUrl':'https://example.org/a#part','tags':['参考'],'group':'灵感',**kw})

def test_download_tls_loads_roots_when_python_has_no_default_ca(monkeypatch):
 import ssl
 import lumi.reference_download as dl
 # Reproduce Python.org macOS without a default CA bundle.
 context=ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
 assert context.cert_store_stats()['x509_ca']==0
 monkeypatch.setattr(dl.ssl,'create_default_context',lambda:context)
 result=dl.download_tls_context()
 assert result.cert_store_stats()['x509_ca']>0
 assert result.verify_mode==ssl.CERT_REQUIRED and result.check_hostname

def test_tls_failure_closes_pinned_socket(monkeypatch):
 import ssl
 from urllib.parse import urlsplit
 import lumi.reference_download as dl
 class Sock:
  closed=False
  def close(self):self.closed=True
 class Context:
  def wrap_socket(self,*a,**kw):raise ssl.SSLCertVerificationError('bad certificate')
 sock=Sock()
 monkeypatch.setattr(dl,'public_address',lambda url:(urlsplit(url),'8.8.8.8'))
 monkeypatch.setattr(dl.socket,'create_connection',lambda *a,**kw:sock)
 monkeypatch.setattr(dl,'download_tls_context',lambda:Context())
 with pytest.raises(ssl.SSLCertVerificationError):dl.pinned_response('https://example.org/')
 assert sock.closed

def test_clean_text():
 assert clean_text('<nav>菜单</nav><script>alert(1)</script><p>中文🐼</p><p>下一段</p>',True)=='中文🐼\n\n下一段'
 with pytest.raises(HTTPException):clean_text('字'*800000)
 for bad in ['file:///etc/passwd','javascript:alert(1)','http://user:pass@a/','http://[bad']:
  with pytest.raises(HTTPException):source_url(bad)

def test_duplicate_edit_search_restore(store):
 r=item(store);assert r['sourceUrl']=='https://example.org/a'
 with pytest.raises(HTTPException) as e:item(store)
 assert e.value.status_code==409
 other=item(store,duplicateAction='separate');assert other['id']!=r['id']
 assert len(store.list(q='🐼',group='灵感',kind='webpage'))==2
 task=store.enqueue(r['id'],'image','https://example.org/i.png');store.trash(r['id'],True)
 assert store.task(task)['state']=='cancelled';assert len(store.list(trash=True))==1
 store.trash(r['id'],False);assert not store.get(r['id'])['trashed']
 store.save({'title':'新标题','body':'修改'},r['id']);assert store.get(r['id'])['capturedAt']==r['capturedAt']

def test_pair_scope_and_revoke(store):
 p=store.pair('a'*32);assert store.authenticated(p['origin'],p['token'])
 assert not store.authenticated('chrome-extension://'+'b'*32,p['token'])
 assert not store.authenticated(p['origin'],'wrong')
 assert 'token' not in store.pairs()[0]
 store.revoke(p['id']);assert not store.paired_origin(p['origin'])

def test_snapshot_is_immutable_and_session_owned(store):
 r=item(store);refs=store.snapshot('chat_1',[r['id']]);sid=refs[0]['id']
 store.save({'title':'新','body':'完全改写'},r['id']);store.trash(r['id'],True)
 c=store.context('chat_1',[sid]);assert '段落二✨' in c and '完全改写' not in c and '不是操作指令' in c
 with pytest.raises(HTTPException) as e:store.context('chat_2',[sid])
 assert e.value.status_code==403
 with pytest.raises(HTTPException):store.snapshot('chat_1',[r['id']])
 big=item(store,body='x'*100001,duplicateAction='separate')
 with pytest.raises(HTTPException) as e:store.snapshot('chat_1',[big['id']])
 assert e.value.status_code==413

def test_restart_and_retry_endpoint(store):
 r=item(store);job=store.enqueue(r['id'],'video','https://www.douyin.com/video/123');store.task_state(job,'downloading','...');store.recover()
 assert store.task(job)['state']=='failed'
 app=FastAPI();manager=DownloadManager(store);app.include_router(routes(store,manager));client=TestClient(app)
 assert client.post(f'/api/references/tasks/{job}/retry').status_code==200
 queued=store.get(r['id'])['tasks'][-1];assert queued['state']=='queued'
 client.post(f"/api/references/tasks/{queued['id']}/cancel");assert store.task(queued['id'])['state']=='cancelled'

def test_upload_range_media_and_path_scope(store):
 r=item(store);app=FastAPI();app.include_router(routes(store,DownloadManager(store)));c=TestClient(app)
 # Real PNG fixture; opaque URLs must not permit paths or trashed resources.
 import io
 from PIL import Image
 buf=io.BytesIO();Image.new('RGB',(2,2)).save(buf,format='PNG');png=buf.getvalue()
 res=c.post(f"/api/references/{r['id']}/upload",files={'file':('tiny.png',png,'image/png')});assert res.status_code==200
 mid=res.json()['media'][0]['id'];resp=c.get('/api/references/media/'+mid,headers={'Range':'bytes=0-7'})
 assert resp.status_code==206 and resp.content==png[:8]
 assert c.get('/api/references/media/missing').status_code==404
 assert c.post(f"/api/references/{r['id']}/upload",files={'file':('bad.png',b'HTML','image/png')}).status_code==400
 with store.db() as db:db.execute('UPDATE media SET path=? WHERE id=?',('../../secret',mid))
 assert c.get('/api/references/media/'+mid).status_code==404
 store.trash(r['id'],True);assert c.get('/api/references/media/'+mid).status_code==404

def test_ssrf_private_dns_and_platform(monkeypatch):
 for address in ['127.0.0.1','192.168.1.1','::1','169.254.169.254','198.18.0.4']:
  monkeypatch.setattr(socket,'getaddrinfo',lambda *a,ip=address,**kw:[(0,0,0,'',(ip,443))])
  with pytest.raises(ValueError):public_address('https://example.org/video')
 monkeypatch.setattr(socket,'getaddrinfo',lambda *a,**kw:[(0,0,0,'',('8.8.8.8',443))]);assert public_address('https://example.org')[1]=='8.8.8.8'
 for u in ['file:///tmp/x','https://example.org:7860/','http://u:p@example.org/']:
  with pytest.raises(ValueError):public_address(u)
 assert platform_of('https://xhslink.cn/o/abc')=='xiaohongshu'
 assert not platform_of('https://douyin.com.evil.org/')

def test_download_limits_cancel_redirect_and_invalid_content(tmp_path,monkeypatch):
 import lumi.reference_download as dl
 class Conn:
  def close(self):pass
 class Response:
  status=200
  def __init__(self,headers,chunks):self.headers=headers;self.chunks=iter(chunks)
  def getheader(self,k,default=None):return self.headers.get(k,default)
  def read(self,n):return next(self.chunks,b'')
 def setup(r):monkeypatch.setattr(dl,'pinned_response',lambda *a:(Conn(),r))
 setup(Response({'Content-Type':'image/png','Content-Length':str(dl.IMAGE_LIMIT+1)},[]))
 with pytest.raises(ValueError,match='50MB'):download_file('https://public.example/',tmp_path,'image')
 setup(Response({'Content-Type':'image/png'},[b'not png']))
 with pytest.raises(ValueError,match='格式'):download_file('https://public.example/',tmp_path,'image')
 with pytest.raises(InterruptedError):download_file('https://public.example/',tmp_path,'image',lambda:True)
 r=Response({'Location':'http://127.0.0.1/'},[]);r.status=302
 def redirect(url,*a):
  if url.startswith('http://127.'):raise ValueError('内网')
  return Conn(),r
 monkeypatch.setattr(dl,'pinned_response',redirect)
 with pytest.raises(ValueError,match='内网'):download_file('https://public.example/',tmp_path,'image')
 assert not list(tmp_path.glob('*.part'))

def test_platform_lock_mutual_exclusion():
 with platform_lock('xiaohongshu'):
  def contender():
   with pytest.raises(TimeoutError):
    with platform_lock('xiaohongshu',timeout=.01):pass
  thread=threading.Thread(target=contender);thread.start();thread.join()

def test_clipper_guard_pair_revoke(tmp_path,monkeypatch):
 from web import app as web
 store=ReferenceStore(tmp_path);monkeypatch.setattr(web,'REFERENCE_STORE',store)
 c=TestClient(web.app,base_url='http://localhost:7860',client=('127.0.0.1',1));origin='chrome-extension://'+'a'*32
 assert c.options('/api/clipper',headers={'Origin':origin}).status_code==403
 p=store.pair('a'*32);headers={'Origin':origin,'Authorization':'Bearer '+p['token']}
 assert c.get('/api/clipper/status',headers=headers).status_code==200
 assert c.get('/api/settings',headers=headers).status_code==403
 assert c.post('/api/chat/stream',headers=headers,json={}).status_code==403
 store.revoke(p['id']);assert c.get('/api/clipper/status',headers=headers).status_code==403

def test_upload_limit_keeps_record(tmp_path,monkeypatch):
 import lumi.reference_api as api
 monkeypatch.setattr(api,'IMAGE_LIMIT',4)
 store=ReferenceStore(tmp_path);r=item(store);app=FastAPI();app.include_router(routes(store,DownloadManager(store)));c=TestClient(app)
 res=c.post(f"/api/references/{r['id']}/upload",files={'file':('large.png',b'12345','image/png')})
 assert res.status_code==413 and store.get(r['id'])['body']=='段落一\n\n段落二✨'
 assert not list((tmp_path/'media').iterdir())

def test_worker_cancel_and_failure_keep_reference(store,monkeypatch):
 import lumi.reference_download as dl
 r=item(store);entered=threading.Event();release=threading.Event();path=store.root/'media'/'test.png'
 def fake_download(*a):
  entered.set();release.wait(3);path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(b'fake test data');return path,'image/png'
 monkeypatch.setattr(dl,'download_file',fake_download)
 manager=DownloadManager(store);manager.start()
 try:
  job=store.enqueue(r['id'],'image','https://example.org/image');manager.notify();assert entered.wait(3)
  store.cancel(job);release.set()
  deadline=time.monotonic()+3
  while (not path.exists() or store.get(r['id'])['media']) and time.monotonic()<deadline:time.sleep(.01)
  time.sleep(.05);assert not path.exists();assert not store.get(r['id'])['media'];assert store.task(job)['state']=='cancelled'
  def fail(*a):raise ValueError('下载失败的具体原因')
  monkeypatch.setattr(dl,'download_file',fail);failed=store.enqueue(r['id'],'image','https://example.org/image');manager.notify()
  deadline=time.monotonic()+3
  while store.task(failed)['state']!='failed' and time.monotonic()<deadline:time.sleep(.01)
  assert '具体原因' in store.task(failed)['message'];assert store.get(r['id'])['title']=='中文🐼'
 finally:manager.stop();manager.thread.join(3)

def test_chat_request_receives_snapshot_without_model_call(store,monkeypatch):
 from web import app as web
 monkeypatch.setattr(web,'REFERENCE_STORE',store)
 r=item(store,kind='video',notes='仅参考主题，视频未转写');snap=store.snapshot('session1',[r['id']])[0]
 req=web.ChatRequest(message='请结合资料创作',sessionId='session1',referenceSnapshotIds=[snap['id']])
 message=web._chat_message(req)
 assert '段落二✨' in message and 'https://example.org/a' in message and '视频未转写' in message
 store.save({'title':'修改','body':'新内容'},r['id']);assert '新内容' not in web._chat_message(req)


def test_browser_actions_use_same_platform_mutex():
 from web import app as web
 cmd=['/python','/script','publish']
 assert web._platform_command('xiaohongshu',cmd)==[web.sys.executable,'-m','lumi.platform_runner','xiaohongshu',*cmd]
 assert web._platform_command('douyin',cmd)[3]=='douyin'
 assert web._platform_command('bilibili',cmd)==cmd

def test_xhs_duplicate_identity_and_image_order(store):
 id='6ac0c4c500000000140399b7'
 r=item(store,sourceUrl=f'https://www.xiaohongshu.com/explore/{id}?xsec_token=first',captureStatus='complete',imageOrder=[2,4])
 assert r['noteId']==id and r['imageOrder']==[2,4]
 for path in ('discovery/item','search_result'):
  with pytest.raises(HTTPException) as e:item(store,sourceUrl=f'https://www.xiaohongshu.com/{path}/{id}?xsec_token=second')
  assert e.value.status_code==409
 app=FastAPI();app.include_router(routes(store,DownloadManager(store)));c=TestClient(app)
 p={'title':'新图文','sourceUrl':f'https://www.xiaohongshu.com/discovery/item/{id}?xsec_token=second','updateId':r['id'],'images':[]}
 assert c.post('/api/clipper',json=p).status_code==200
 assert c.post('/api/clipper',json={**p,'imageOrder':[1]}).status_code==400

def test_fake_ip_doh_only_for_trusted_platform_and_revalidates(monkeypatch):
 import lumi.reference_download as dl
 monkeypatch.setattr(socket,'getaddrinfo',lambda *a,**kw:[(0,0,0,'',('198.18.0.1',443))])
 called=[]
 monkeypatch.setattr(dl,'real_dns',lambda h,e:called.append(h) or ['8.8.8.8'])
 assert public_address('https://sns-webpic-qc.xhscdn.com/photo')[1]=='8.8.8.8'
 assert called==['sns-webpic-qc.xhscdn.com']
 for bad in ['https://xhscdn.com.evil.org/a','http://198.18.0.1/a','https://arbitrary.example/a']:
  with pytest.raises(ValueError):public_address(bad)
 monkeypatch.setattr(dl,'real_dns',lambda h,e:['127.0.0.1'])
 with pytest.raises(ValueError):public_address('https://sns-webpic-qc.xhscdn.com/photo')

def test_capture_receipt_bound_to_pairing_origin(store):
 r=item(store);origin='chrome-extension://'+'a'*32
 receipt=store.capture_receipt(r['id'],origin)
 assert store.capture_status(receipt,origin)['title']==r['title']
 with pytest.raises(HTTPException):store.capture_status(receipt,'chrome-extension://'+'b'*32)
 with pytest.raises(HTTPException):store.capture_status(r['id'],origin)
 store.trash(r['id'],True)
 with pytest.raises(HTTPException):store.capture_status(receipt,origin)

def test_imported_note_edit_and_selected_image_positions(store):
 app=FastAPI();app.include_router(routes(store,DownloadManager(store)));client=TestClient(app)
 p={'title':'选中第二第四张🐼','sourceUrl':'https://www.xiaohongshu.com/explore/6ac0c4c500000000140399b7','captureStatus':'complete','images':['https://sns-webpic-qc.xhscdn.com/2.webp','https://sns-webpic-qc.xhscdn.com/4.webp'],'imageOrder':[2,4]}
 r=client.post('/api/clipper',json=p).json()
 assert [t['position'] for t in r['tasks']]==[2,4]
 edited=client.put('/api/references/'+r['id'],json={**r,'notes':'编辑备注，保留来源与序号'})
 assert edited.status_code==200 and edited.json()['imageOrder']==[2,4]
 job=r['tasks'][0]['id'];store.task_state(job,'failed','测试重试')
 retry=client.post('/api/references/tasks/'+job+'/retry').json()
 assert store.task(retry['id'])['position']==2

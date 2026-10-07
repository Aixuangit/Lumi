"""MV3 integration with synthetic XHS pages; never attaches to user Chrome."""
import json, os, shutil, subprocess, tempfile, time, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory(prefix='lumi-xhs-test-') as scratch:
 scratch=Path(scratch);extension=scratch/'extension';shutil.copytree(ROOT/'extensions/lumi-clipper',extension)
 manifest=json.loads((extension/'manifest.json').read_text());manifest['host_permissions']+=manifest['optional_host_permissions'];(extension/'manifest.json').write_text(json.dumps(manifest))
 env={**os.environ,'PYTHONPATH':str(ROOT),'LUMI_REFERENCE_DIR':str(scratch/'references')}
 log=(scratch/'server.log').open('wb');server=subprocess.Popen([str(ROOT/'.venv/bin/python'),'-m','uvicorn','web.app:app','--host','127.0.0.1','--port','7871'],cwd=ROOT,env=env,stdout=log,stderr=log)
 try:
  for _ in range(80):
   try:urllib.request.urlopen('http://127.0.0.1:7871/api/references');break
   except Exception:time.sleep(.1)
  with sync_playwright() as p:
   ctx=p.chromium.launch_persistent_context(str(scratch/'profile'),channel='chromium',headless=True,args=[f'--disable-extensions-except={extension}',f'--load-extension={extension}','--no-proxy-server','--host-resolver-rules=MAP *.xiaohongshu.com ~NOTFOUND, MAP xhslink.cn ~NOTFOUND'])
   worker=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
   ext=worker.url.split('/')[2];api=ctx.request;base='http://127.0.0.1:7871'
   pair=api.post(base+'/api/references/pairings',data={'extensionId':ext}).json()
   worker.evaluate('(settings)=>chrome.storage.local.set(settings)',{'address':base,'token':pair['token']})
   id='6ac0c4c500000000140399b7';id2='6ac10b760000000002012783'
   def state(note_id,title):return {'note':{'noteDetailMap':{'other':{'note':{'noteId':'other','title':'错误笔记','desc':'不能混入'}},note_id:{'note':{'noteId':note_id,'title':title,'desc':'正文中文🐼\n#卤牛肉','user':{'nickname':'温小张热卤'},'tagList':[{'name':'卤牛肉'}],'imageList':[{'infoList':[{'url':'https://cdn.example.test/1.webp'}]},{'urlDefault':'https://cdn.example.test/2.jpg'}]}}}}}
   page=ctx.new_page();page.route('https://cdn.example.test/**',lambda r:r.abort())
   def fixture(r):
    note_id=id2 if id2 in r.request.url else id;title='目标链接笔记' if note_id==id2 else '详情页笔记'
    r.fulfill(content_type='text/html; charset=utf-8',body='<meta charset="utf-8"><div class="note-container"><div id="detail-title">'+title+'</div><div id="detail-desc">正文中文🐼</div></div><script>window.__INITIAL_STATE__='+json.dumps(state(note_id,title),ensure_ascii=False)+';</script>')
   page.route('https://www.xiaohongshu.com/**',fixture)
   page.goto('https://www.xiaohongshu.com/explore/'+id+'?xsec_token=fixture')
   tab=worker.evaluate('(id)=>chrome.tabs.query({}).then(ts=>ts.find(t=>t.url?.includes(id)))',id)
   with ctx.expect_page() as opened:worker.evaluate('(tab)=>collect(tab)',tab)
   collect=opened.value;collect.wait_for_load_state();collect.locator('#captureSummary').get_by_text('v0.1.2',exact=False).wait_for()
   assert collect.locator('#title').input_value()=='详情页笔记'
   assert collect.locator('#author').input_value()=='温小张热卤'
   assert collect.locator('#images input').count()==2
   assert '正文中文🐼' in collect.locator('#body').input_value()
   [checkbox.uncheck() for checkbox in collect.locator('#images input').all()];collect.locator('#save').click();collect.get_by_text('资料已保存：',exact=False).wait_for()
   assert api.get(base+'/api/references').json()[0]['body']=='正文中文🐼\n#卤牛肉'
   with ctx.expect_page() as opened:worker.evaluate('({tab,url})=>collect(tab,{menuItemId:"link",linkUrl:url})',{'tab':tab,'url':'https://www.xiaohongshu.com/discovery/item/'+id2+'?xsec_token=fixture'})
   linked=opened.value;linked.wait_for_load_state();linked.locator('#captureSummary').get_by_text('v0.1.2',exact=False).wait_for()
   assert linked.locator('#title').input_value()=='目标链接笔记'
   assert linked.locator('#images input').count()==2
   # API-created Chrome tabs start navigation before Playwright can attach.
   # Hold only the fixture tab at about:blank so routing is installed first;
   # this harness shim is not shipped in the extension.
   worker.evaluate('''()=>{const create=chrome.tabs.create.bind(chrome.tabs);chrome.tabs.create=async options=>{if(!options.url?.startsWith('https://xhslink.cn/'))return create(options);const tab=await create({...options,url:'about:blank'});await new Promise(r=>setTimeout(r,500));await chrome.tabs.update(tab.id,{url:options.url});return tab}}''')
   # Use a navigation redirect fixture: Playwright does not re-route HTTP
   # redirect-chain requests from extension-created tabs. No live site traffic.
   page.route('https://xhslink.cn/o/test',lambda r:r.fulfill(content_type='text/html',body='<script>location.replace('+json.dumps('https://www.xiaohongshu.com/explore/'+id2+'?xsec_token=fixture')+')</script>'))
   navlog=[]
   ctx.on('page',lambda pg:pg.on('framenavigated',lambda frame:navlog.append(frame.url)))
   ctx.route('https://www.xiaohongshu.com/**',fixture)
   ctx.route('https://xhslink.cn/o/test',lambda r:r.fulfill(content_type='text/html',body='<script>location.replace('+json.dumps('https://www.xiaohongshu.com/explore/'+id2+'?xsec_token=fixture')+')</script>'))
   with ctx.expect_page() as temporary:worker.evaluate('({tab})=>void collect(tab,{menuItemId:"link",linkUrl:"https://xhslink.cn/o/test"})',{'tab':tab})
   # The first new page is the temporary note tab; find the later preview.
   for _ in range(200):
    previews=[pg for pg in ctx.pages if pg.url.startswith('chrome-extension://') and 'collect.html' in pg.url and pg not in [collect,linked]]
    if previews:break
    page.wait_for_timeout(100)
   assert previews, 'short-link did not open preview'
   short=previews[-1];short.wait_for_load_state();short.locator('#captureSummary').get_by_text('v0.1.2',exact=False).wait_for()
   assert short.locator('#title').input_value()=='目标链接笔记', (navlog,short.locator('#status').inner_text(),[pg.url for pg in ctx.pages],worker.evaluate('()=>chrome.tabs.query({}).then(ts=>ts.map(t=>({url:t.url,pending:t.pendingUrl,status:t.status})))'))
   # Explicit failure and link-only fallback.
   bad=ctx.new_page();bad.route('https://www.xiaohongshu.com/explore/'+id,lambda r:r.fulfill(content_type='text/html; charset=utf-8',body='安全验证'))
   bad.goto('https://www.xiaohongshu.com/explore/'+id)
   badtab=worker.evaluate('(target)=>chrome.tabs.query({}).then(ts=>ts.find(t=>t.url===target))','https://www.xiaohongshu.com/explore/'+id)
   with ctx.expect_page() as opened:worker.evaluate('(tab)=>collect(tab)',badtab)
   failed=opened.value;failed.wait_for_load_state();failed.locator('#captureSummary').get_by_text('v0.1.2',exact=False).wait_for();assert '登录或验证' in failed.locator('#status').inner_text(), (failed.locator('#status').inner_text(),failed.locator('#title').input_value(),bad.locator('body').inner_text());assert failed.locator('#save').is_disabled();failed.locator('#linkOnly').click();assert failed.locator('#save').is_enabled()
   out=ROOT/'output/ui-previews';out.mkdir(parents=True,exist_ok=True)
   linked.screenshot(path=str(out/'lumi-xhs-clipper-fixture.png'),full_page=True)
   print('PASS: MV3 v0.1.2, MAIN detail state, same-origin link HTML, short-link temporary tab, snapshot persistence, blocked note and explicit link-only fallback (synthetic pages)')
   ctx.close()
 finally:server.terminate();server.wait(timeout=10);log.close()

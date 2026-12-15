"""Isolated MV3 sidebar UI with a synthetic Feishu service; no user credentials."""
import json, shutil, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[2]
with tempfile.TemporaryDirectory(prefix='lumi-sidebar-') as scratch, sync_playwright() as p:
 extension=Path(scratch)/'extension';shutil.copytree(ROOT/'extensions/lumi-clipper',extension)
 manifest=json.loads((extension/'manifest.json').read_text());manifest['host_permissions']+=manifest['optional_host_permissions'];(extension/'manifest.json').write_text(json.dumps(manifest))
 ctx=p.chromium.launch_persistent_context(str(Path(scratch)/'profile'),channel='chromium',headless=True,args=[f'--disable-extensions-except={extension}',f'--load-extension={extension}','--no-proxy-server','--host-resolver-rules=MAP *.xiaohongshu.com ~NOTFOUND, MAP open.feishu.cn ~NOTFOUND'])
 worker=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker');ext=worker.url.split('/')[2]
 assert worker.evaluate('()=>chrome.sidePanel.getOptions({})')['path']=='sidepanel.html'
 assert worker.evaluate('()=>chrome.sidePanel.getPanelBehavior()')['openPanelOnActionClick']
 fields=[{'field_id':'fldTitle','field_name':'标题','type':1,'is_primary':True}]
 def fake_api(route):
  url=route.request.url;body=route.request.post_data_json if route.request.method=='POST' else {}
  if url.endswith('/internal'):result={'code':0,'tenant_access_token':'test-access'}
  elif '/fields?' in url:result={'code':0,'data':{'items':fields,'has_more':False}}
  elif url.endswith('/fields'):
   field={'field_id':'fld'+str(len(fields)),**body};fields.append(field);result={'code':0,'data':{'field':field}}
  else:raise AssertionError(url)
  route.fulfill(content_type='application/json',body=json.dumps(result))
 ctx.route('https://open.feishu.cn/**',fake_api)
 note_id='6ac0c4c500000000140399b7';note_url='https://www.xiaohongshu.com/explore/'+note_id
 state={'note':{'noteDetailMap':{note_id:{'note':{'noteId':note_id,'title':'侧边栏真实流程测试','desc':'笔记正文🐼','user':{'nickname':'测试博主'},'imageList':[{'urlDefault':'https://sns-webpic-qc.xhscdn.com/1.jpg'}]}}}}}
 source=ctx.new_page();source.route('https://www.xiaohongshu.com/**',lambda r:r.fulfill(content_type='text/html; charset=utf-8',body='<meta charset="utf-8"><title>侧边栏流程测试</title><h1>侧边栏流程测试</h1><script>window.__INITIAL_STATE__='+json.dumps(state,ensure_ascii=False)+'</script>'));source.goto(note_url)
 source_id=worker.evaluate('(url)=>chrome.tabs.query({}).then(t=>t.find(x=>x.url===url).id)',note_url)
 # Service-worker fetches use a test double; page requests above use routed HTTP.
 worker.evaluate('''(fields)=>{
  const original=fetch;globalThis.feishuWrites=[];globalThis.testFields=fields;globalThis.denyFeishu=false;
  globalThis.fetch=async(url,options)=>{
   if(String(url).startsWith('https://sns-webpic-qc.xhscdn.com/'))return new Response(new Uint8Array([255,216,255,1]));
   if(!String(url).startsWith('https://open.feishu.cn/'))return original(url,options);
   if(globalThis.denyFeishu)return {ok:true,json:async()=>({code:91403,msg:'Forbidden'})};
   let result={code:0,data:{}};
   if(url.endsWith('/internal'))result.tenant_access_token='test-access';
   else if(url.includes('/fields?'))result.data={items:globalThis.testFields,has_more:false};
   else if(url.includes('/records/search?'))result.data={items:globalThis.feishuWrites.length?[{record_id:'recTest'}]:[]};
   else if(url.endsWith('/medias/upload_all'))result.data={file_token:'fileTestImage'};
   else if(url.endsWith('/records')){globalThis.feishuWrites.push(JSON.parse(options.body));result.data={record:{record_id:'recTest'}}}
   else throw Error('Unexpected Feishu route');
   return {ok:true,json:async()=>result};
  };
 }''',fields)
 panel=ctx.new_page();panel.set_viewport_size({'width':390,'height':950});panel.goto(f'chrome-extension://{ext}/sidepanel.html');panel.get_by_role('button',name='飞书多维表格',exact=False).click();assert panel.locator('#feishuSettings').get_attribute('open') is not None
 panel.locator('#appId').fill('cli_test');panel.locator('#appSecret').fill('dummy-test-secret');panel.locator('#tableUrl').fill('https://example.feishu.cn/base/AppToken?table=tblNotes')
 panel.get_by_role('button',name='连接并读取字段').click();panel.get_by_text('连接成功。',exact=False).wait_for()
 panel.get_by_role('button',name='补齐推荐字段').click();panel.get_by_text('推荐字段已补齐',exact=False).wait_for();assert len(fields)==8
 panel.get_by_role('button',name='保存字段设置').click();panel.get_by_text('字段设置已保存',exact=False).wait_for()
 worker.evaluate('(fields)=>{globalThis.testFields=fields}',fields)
 worker.evaluate('(id)=>chrome.tabs.update(id,{active:true})',source_id)
 count=len(ctx.pages);panel.locator('#captureFeishu').click();panel.get_by_text('已采集到飞书，每篇笔记已保存为一条记录。已上传 1 张图片附件。',exact=True).wait_for()
 assert len(ctx.pages)==count
 records=worker.evaluate('()=>globalThis.feishuWrites');assert len(records)==1
 assert records[0]['fields']['标题']=='侧边栏真实流程测试' and records[0]['fields']['正文']=='笔记正文🐼'
 assert records[0]['fields']['图片链接']=='https://sns-webpic-qc.xhscdn.com/1.jpg'
 assert records[0]['fields']['图片附件']==[{'file_token':'fileTestImage'}]
 panel.locator('#captureFeishu').click();panel.get_by_text('飞书表格中已有这篇笔记。',exact=True).wait_for();assert worker.evaluate('()=>globalThis.feishuWrites.length')==1
 out=ROOT/'output/ui-previews';out.mkdir(parents=True,exist_ok=True);panel.screenshot(path=str(out/'lumi-sidebar-feishu-fixture.png'),full_page=True)
 worker.evaluate('()=>{globalThis.denyFeishu=true}')
 panel.locator('#captureFeishu').click();panel.get_by_text('91403',exact=False).wait_for();assert panel.locator('#captureFeishu').is_enabled()
 assert len(ctx.pages)==count
 print('PASS: sidePanel registration, settings, schema initialization, mapping, direct Feishu capture, ordered image links and attachment upload, duplicate prevention, permission failure and no intermediary tab (synthetic service)')
 ctx.close()

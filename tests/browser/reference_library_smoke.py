import json, tempfile,base64
from lumi.reference_download import VIDEO_EXTRACT_JS
from pathlib import Path
from playwright.sync_api import sync_playwright
BASE='http://127.0.0.1:7870'
EXT=str(Path('extensions/lumi-clipper').resolve())
OUT=Path('output/ui-previews');OUT.mkdir(parents=True,exist_ok=True)
with sync_playwright() as p:
 ctx=p.chromium.launch_persistent_context(tempfile.mkdtemp(prefix='lumi-extension-test-'),channel='chromium',headless=True,args=[f'--disable-extensions-except={EXT}',f'--load-extension={EXT}'],viewport={'width':1440,'height':1000})
 errors=[];ctx.on('page',lambda pg:pg.on('pageerror',lambda e:errors.append(str(e))))
 worker=ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker',timeout=15000)
 extension_id=worker.url.split('/')[2]; print('extension loaded',extension_id)
 api=ctx.request
 for oldpair in api.get(BASE+'/api/references/pairings').json():api.delete(BASE+'/api/references/pairings/'+oldpair['id'])
 for old in api.get(BASE+'/api/references').json():api.post(BASE+f"/api/references/{old['id']}/trash")
 paired=api.post(BASE+'/api/references/pairings',data={'extensionId':extension_id}).json()
 opts=ctx.new_page();opts.goto('chrome-extension://'+extension_id+'/options.html');opts.locator('#address').fill(BASE);opts.locator('#token').fill(paired['token']);opts.locator('#save').click();opts.get_by_text('已连接 lumi，配对有效').wait_for()
 # Fixture HTML from a local route, independent of user tabs / permissions.
 fixture=ctx.new_page();fixture.route(BASE+'/capture-fixture',lambda r:r.fulfill(content_type='text/html; charset=utf-8',body='<html><meta charset="UTF-8"><title>测试参考🐼</title><meta name="author" content="小熊猫"><nav>不要采集导航</nav><article><h1>参考文章</h1><p>中文与 emoji ✨</p><p>第二段文章</p></article><script>window.test=1</script></html>'));fixture.goto(BASE+'/capture-fixture')
 tab=worker.evaluate("async()=> (await chrome.tabs.query({})).find(t=>t.url?.includes('/capture-fixture'))")
 with ctx.expect_page() as new:worker.evaluate('(tab)=>collect(tab)',tab)
 collector=new.value;collector.wait_for_load_state();collector.locator('#title').wait_for();collector.wait_for_timeout(200);assert '中文与 emoji ✨' in collector.locator('#body').input_value();assert '不要采集导航' not in collector.locator('#body').input_value()
 collector.locator('#group').fill('浏览器验收');collector.locator('#tags').fill('参考,熊猫');collector.locator('#save').click();collector.get_by_text('资料已保存：',exact=False).wait_for()
 # Context-menu selection route uses the same preview and preserves source.
 with ctx.expect_page() as new:worker.evaluate('(tab)=>collect(tab,{menuItemId:"selection",selectionText:"手选摘录🐼"})',tab)
 selection=new.value;selection.wait_for_load_state();assert selection.locator('#body').input_value()=='手选摘录🐼';selection.locator('#title').fill('摘录验收');selection.locator('#separate').is_hidden();selection.locator('#save').click();selection.locator('#separate').wait_for(state='visible');selection.locator('#separate').click();selection.get_by_text('资料已保存：',exact=False).wait_for()
 with ctx.expect_page() as new:worker.evaluate('(tab)=>collect(tab,{menuItemId:"image",srcUrl:"https://example.org/selected-image.png"})',tab)
 image=new.value;image.wait_for_load_state();image.locator('#title').fill('图片验收');image.locator('#save').click();image.locator('#separate').wait_for(state='visible');image.locator('#separate').click();image.get_by_text('资料已保存：',exact=False).wait_for()
 assert image.locator('#kind').input_value()=='image'
 # Link saves its target, without reading that target or mixing in the page body.
 with ctx.expect_page() as new:worker.evaluate('(tab)=>collect(tab,{menuItemId:"link",linkUrl:"https://example.org/linked-target"})',tab)
 linked=new.value;linked.wait_for_load_state();linked.locator('#sourceUrl').wait_for();linked.wait_for_timeout(150)
 assert linked.locator('#sourceUrl').input_value()=='https://example.org/linked-target' and linked.locator('#body').input_value()==''
 linked.locator('#title').fill('链接验收');linked.locator('#save').click();linked.get_by_text('资料已保存：',exact=False).wait_for()
 # Synthetic social pages contain a second, unrelated work. Extraction must keep
 # the current ID in both the extension metadata and backend video candidates.
 social=ctx.new_page();social.route('https://cdn.example.test/**',lambda r:r.abort())
 dy='https://www.douyin.com/?modal_id=1234567890123456789'
 social.route(dy,lambda r:r.fulfill(content_type='text/html; charset=utf-8',body='<meta charset="UTF-8"><title>视频</title><div data-e2e="feed-video" data-e2e-vid="987654321"><div data-e2e="video-desc">别的作品</div><video preload="none" src="https://cdn.example.test/wrong.mp4"></video></div><div data-e2e="feed-active-video" data-e2e-vid="1234567890123456789"><div data-e2e="video-desc">当前作品🐼</div><video preload="none" src="https://cdn.example.test/current.mp4"></video></div>'))
 social.goto(dy);social.add_script_tag(path=EXT+'/extract.js')
 social.evaluate("window._ROUTER_DATA={other:{aweme_id:'987654321',desc:'错误作品',video:{play_addr:{url_list:['https://cdn.example.test/wrong.mp4']}}},current:{aweme_id:'1234567890123456789',desc:'正确文案🐼',author:{nickname:'作者'},video:{cover:{url_list:['https://cdn.example.test/cover.jpg']},play_addr:{url_list:['https://cdn.example.test/current.mp4']}}}}")
 assert social.evaluate('extractPage()')['sourceUrl']=='https://www.douyin.com/video/1234567890123456789'
 assert social.evaluate('extractPage()')['body']=='当前作品🐼'
 assert social.evaluate('extractSocialState()')['body']=='正确文案🐼'
 assert social.evaluate(VIDEO_EXTRACT_JS)==['https://cdn.example.test/current.mp4']
 xhs='https://www.xiaohongshu.com/explore/note_current'
 social.route(xhs,lambda r:r.fulfill(content_type='text/html; charset=utf-8',body='<meta charset="UTF-8"><title>笔记</title>'))
 social.goto(xhs);social.add_script_tag(path=EXT+'/extract.js')
 social.evaluate("window.__INITIAL_STATE__={note:{noteDetailMap:{other:{note:{desc:'别人的正文',video:{url:'https://cdn.example.test/wrong.mp4'}}},note_current:{note:{title:'当前笔记',desc:'正确正文✨',user:{nickname:'熊猫'},imageList:[{urlDefault:'https://cdn.example.test/1.jpg'},{urlDefault:'https://cdn.example.test/2.jpg'}],video:{media:{stream:{h264:[{masterUrl:'https://cdn.example.test/current.mp4'}]}}}}}}}}")
 state=social.evaluate('extractSocialState()');assert state['body']=='正确正文✨' and state['images']==['https://cdn.example.test/1.jpg','https://cdn.example.test/2.jpg']
 assert social.evaluate(VIDEO_EXTRACT_JS)==['https://cdn.example.test/current.mp4']
 # Seed local media via actual upload to exercise opaque URLs / image rendering.
 refs=api.get(BASE+'/api/references').json();record=next(r for r in refs if r['title']=='测试参考🐼')
 png=Path('web/static/lumi-panda.png').read_bytes();api.post(BASE+f"/api/references/{record['id']}/upload",multipart={'file':{'name':'熊猫.png','mimeType':'image/png','buffer':png}})
 page=ctx.new_page();page.add_init_script("localStorage.setItem('lumi_onboarding_seen','1');localStorage.setItem('lumi_theme','light')")
 sent=[];page.on('request',lambda r:sent.append(r.url) if '/api/chat/stream' in r.url or '/api/publish/' in r.url else None)
 page.goto(BASE,wait_until='networkidle');page.locator('.sidebar-nav').get_by_role('button',name='资料库',exact=True).click()
 page.get_by_role('heading',name='测试参考🐼',exact=True).wait_for();page.get_by_label('搜索资料').fill('测试参考');page.wait_for_timeout(250);assert page.locator('.reference-card').count()==1
 page.get_by_role('button',name='预览资料').click();page.get_by_role('dialog',name='资料详情').wait_for();page.get_by_role('button',name='放大预览').click();page.get_by_role('dialog',name='素材放大预览').wait_for();page.get_by_role('dialog',name='素材放大预览').get_by_role('button',name='放大',exact=True).click();page.get_by_role('button',name='125% · 重置').wait_for();page.keyboard.press('ArrowRight');page.keyboard.press('Escape');page.get_by_role('dialog',name='资料详情').get_by_role('button',name='关闭').click()
 page.screenshot(path=str(OUT/'lumi-references-light.png'),animations='disabled')
 page.get_by_label('选择资料 测试参考🐼').check();page.get_by_role('button',name='引用创作（1）').click();page.locator('.composer-attachments').get_by_text('测试参考🐼',exact=False).wait_for();page.reload(wait_until='networkidle');page.locator('.sidebar-nav').get_by_role('button',name='对话',exact=True).click();page.locator('.composer-attachments').get_by_text('测试参考🐼',exact=False).wait_for()
 page.get_by_role('button',name='📚 资料',exact=True).click();page.get_by_role('dialog',name='选择参考资料').wait_for();page.get_by_role('dialog',name='选择参考资料').get_by_role('button',name='关闭',exact=True).click()
 page.get_by_role('combobox',name='选择模型').locator('option').filter(has_text='lumi 1.0 Altra').wait_for(state='attached')
 page.screenshot(path=str(OUT/'lumi-references-chat-light.png'),animations='disabled')
 page.get_by_role('button',name='切换到夜间模式').click();page.locator('.sidebar-nav').get_by_role('button',name='资料库',exact=True).click();page.get_by_role('heading',name='测试参考🐼',exact=True).wait_for();page.screenshot(path=str(OUT/'lumi-references-dark.png'),animations='disabled')
 page.locator('.sidebar-nav').get_by_role('button',name='对话',exact=True).click();page.screenshot(path=str(OUT/'lumi-references-chat-dark.png'),animations='disabled')
 assert not sent,sent;assert not errors,errors
 # Revoke pairing and ensure plugin connection fails rather than falling back.
 api.delete(BASE+'/api/references/pairings/'+paired['id']);opts.locator('#save').click();opts.locator('#status.error').wait_for();assert any(t in opts.locator('#status').inner_text() for t in ['连接失败','未配对','凭证无效'])
 print('PASS: MV3 load, pairing, web/selection/image/link collection, focused social parsing, duplicate separate, media preview, search, quote persistence, both themes, no AI/publish calls, revoke')
 ctx.close()

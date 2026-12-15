"""Real local UI/API smoke with synthetic images. Never invokes a model or publishes."""
import json
import os
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
SERVER_CODE = '''
import os, uuid
from pathlib import Path
from PIL import Image, ImageDraw
from fastapi import Request
import uvicorn
import web.app as web
scratch=Path(os.environ['LUMI_BROWSER_SCRATCH'])
web.OUTPUTS_DIR=scratch/'outputs'; web.BRAND_STORE.outputs=web.OUTPUTS_DIR
calls=[]
def forbidden(*args):
    calls.append('model'); raise RuntimeError('Model calls forbidden in browser acceptance')
web.BRAND_MANAGER.text_model=forbidden;web.BRAND_MANAGER.edit_image=forbidden
r=web.REFERENCE_STORE.save({'title':'浏览器验收参考🐼','body':'参考主题：上班族使用教程。\\n\\n这是测试资料，不是真实采集验收。','sourceUrl':'https://example.org/brand-studio-fixture','notes':'合成素材，仅用于 UI 流程检查'})
folder=web.REFERENCE_STORE.root/'media';folder.mkdir(exist_ok=True)
for i in range(2):
    file=folder/(str(i)+'.png'); image=Image.new('RGB',(1080,1440),('#fff1d3','#cee3dd')[i]);draw=ImageDraw.Draw(image);draw.rounded_rectangle((200,350,850,1100),radius=80,fill=('#d1b993','#78978b')[i]);image.save(file)
    web.REFERENCE_STORE.add_media(r['id'],file,'image/png',f'验收参考图_{i+1}.png')
@app_route_placeholder
async def placeholder(): pass
'''.replace('@app_route_placeholder\nasync def placeholder(): pass', '''@web.app.post('/test/fixture-images/{id}')
async def fixture_images(id:str):
    c=web.BRAND_STORE.get(id); mids=[p['sourceId'] for p in c['copy']['plans']]
    c=web.BRAND_STORE.enqueue(id,{'revision':c['revision'],'sourceIds':mids},'image','synthetic-fixture')
    # Worker is sleeping; directly complete fixture jobs under its claim mutex using a paused manager.
    for mid in mids:
        job=web.BRAND_STORE.claim()
        if job is None: raise RuntimeError('fixture job already claimed')
        folder=web.BRAND_STORE.root/'creations'/id
        file=job['id']+'.png'; background=job['id']+'-background.png'
        image=Image.new('RGB',(1080,1440),'#fff8e8');image.save(folder/background)
        if job['data']['plan']['kind']=='card':
            from lumi.brand_studio import render_text
            render_text(folder/background,folder/file,job['data']['plan'])
            web.BRAND_STORE.finish(job,{'file':file,'background':background})
        else:
            draw=ImageDraw.Draw(image);draw.rounded_rectangle((300,500,800,1100),radius=60,fill='#87aa91');image.save(folder/file)
            web.BRAND_STORE.finish(job,{'file':file})
    return web.BRAND_STORE.get(id)
@web.app.get('/test/calls')
def model_calls():return calls
# All queued jobs in this test are completed by the fixture endpoint, not model workers.
web.BRAND_MANAGER.start=lambda:None
uvicorn.run(web.app,host='127.0.0.1',port=7870,log_level='error')''')

with tempfile.TemporaryDirectory(prefix='lumi-brand-ui-') as scratch:
    scratch=Path(scratch)
    env={**os.environ,'PYTHONPATH':str(ROOT),'LUMI_BROWSER_SCRATCH':str(scratch),'LUMI_REFERENCE_DIR':str(scratch/'references'),'LUMI_BRAND_DIR':str(scratch/'brands')}
    log=(scratch/'server.log').open('wb')
    server=subprocess.Popen([str(ROOT/'.venv/bin/python'),'-c',SERVER_CODE],cwd=ROOT,env=env,stdout=log,stderr=log)
    try:
        base='http://127.0.0.1:7870'
        for _ in range(100):
            try:urllib.request.urlopen(base+'/api/brands');break
            except Exception:time.sleep(.1)
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True)
            context=browser.new_context(viewport={'width':1440,'height':1000})
            # Keep dashboard status checks away from real platform browser profiles.
            context.route('**/api/accounts*',lambda r:r.fulfill(json=[]))
            context.route('**/api/analytics/platforms*',lambda r:r.fulfill(json=[]))
            context.route('**/api/status*',lambda r:r.fulfill(json={'gateway':False,'skills':[],'personas':[]}))
            context.route('**/api/personas*',lambda r:r.fulfill(json=[]))
            context.route('**/api/trends**',lambda r:r.fulfill(json={'trends':[]}))
            page=context.new_page();errors=[];mutations=[]
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.on('request',lambda r:mutations.append(r.url) if r.method=='POST' else None)
            page.add_init_script("localStorage.setItem('lumi_onboarding_seen','1');localStorage.setItem('lumi_theme','light');")
            page.goto(base);page.locator('.nav-item').filter(has_text='品牌').first.click()
            page.locator('.brand-page').get_by_role('button',name='＋ 新建品牌',exact=True).click()
            page.get_by_label('品牌名称',exact=True).fill('验收品牌🐼')
            page.get_by_label('品牌介绍',exact=True).fill('自己的真实品牌介绍')
            page.get_by_label('目标人群',exact=True).fill('上班族')
            page.get_by_role('button',name='＋ 添加产品').click()
            page.get_by_label('产品 1 产品名称',exact=True).fill('熊猫便当盒')
            page.get_by_label('产品 1 产品卖点',exact=True).fill('轻巧，适合带饭；这是测试事实')
            page.get_by_role('button',name='＋ 关联账号').click()
            page.get_by_label('账号 1 名称',exact=True).fill('品牌小红书账号')
            page.get_by_role('button',name='保存品牌资料',exact=True).click()
            expect(page.get_by_text('已保存 · 版本 1',exact=True)).to_be_visible()
            brands=context.request.get(base+'/api/brands').json();bid=brands[0]['id']
            media=context.request.get(base+'/api/references').json()[0]['media'][0]['id']
            # Upload real PNG bytes, but synthetic content; do not touch user brand assets.
            img=urllib.request.urlopen(base+'/api/references/media/'+media).read()
            response=context.request.post(base+f'/api/brands/{bid}/assets',multipart={'file':{'name':'商品.png','mimeType':'image/png','buffer':img},'name':'品牌商品','role':'product'})
            assert response.ok
            page.locator('.nav-item').filter(has_text='资料库').click()
            page.locator('.reference-card').get_by_role('checkbox').check()
            page.get_by_role('button',name='按品牌创作（1）',exact=True).click()
            page.get_by_label('创作品牌',exact=True).select_option(bid)
            page.get_by_label('创作产品',exact=True).select_option(brands[0]['products'][0]['id'])
            page.get_by_label('创作账号',exact=True).select_option(brands[0]['accounts'][0]['id'])
            page.get_by_label('创作目标',exact=True).fill('新品带饭教程')
            page.get_by_text('品牌图片（可选） · 已选 0 张',exact=True).click()
            page.get_by_label('选择品牌图片 品牌商品',exact=True).check()
            with page.expect_response(lambda r:'/api/brand-chat-import' in r.url) as imported_response:
                page.get_by_role('button',name='导入资料并开始新对话',exact=True).click()
            imported_result=imported_response.value.json()
            summary=page.get_by_text('已导入品牌与参考资料 · 展开查看完整内容',exact=True)
            expect(summary).to_be_visible()
            summary.click()
            expect(page.locator('.message-bubble.user')).to_contain_text('自己的真实品牌介绍')
            expect(page.locator('.message-bubble.user')).to_contain_text('参考主题：上班族使用教程')
            expect(page.locator('.message-bubble.user')).to_contain_text('验收参考图_2.png')
            assert page.get_by_role('button',name='生成文案与图片方案',exact=True).count()==0
            assert page.get_by_role('button',name='重试',exact=True).count()==0
            stored=page.evaluate("JSON.parse(localStorage.getItem('lumi_sessions'))")
            imported=next(s for s in stored if s.get('materialManifestId'))
            assert not imported.get('importedContext')
            assert 'localPath' not in json.dumps(imported)
            manifest=context.request.get(base+'/api/brand-chat-materials/'+imported['id'],params={'brandId':bid}).json()
            assert len(manifest['media'])==3
            assert all(context.request.get(base+m['url']).ok for m in manifest['media'])
            # Simulate an old browser returning with the full importedContext.
            page.evaluate('''({id,context,content})=>{const items=JSON.parse(localStorage.getItem('lumi_sessions'));const s=items.find(s=>s.id===id);s.importedContext=context;delete s.materialManifestId;s.messages[0].content=content;delete s.messages[0].materials;localStorage.setItem('lumi_sessions',JSON.stringify(items));}''',{'id':imported['id'],'context':imported_result['context'],'content':imported_result['content']})
            page.reload()
            page.locator('.nav-item').filter(has_text='对话').click()
            expect(page.get_by_text('已导入品牌与参考资料 · 展开查看完整内容',exact=True)).to_be_visible()
            refreshed=page.evaluate("JSON.parse(localStorage.getItem('lumi_sessions'))")
            migrated=next(s for s in refreshed if s['id']==imported['id'])
            assert migrated.get('materialManifestId') and not migrated.get('importedContext')
            shots=ROOT/'output/ui-previews';shots.mkdir(parents=True,exist_ok=True)
            page.screenshot(path=str(shots/'lumi-brand-chat-import-light.png'),full_page=True,animations='disabled')
            page.get_by_role('button',name='切换到夜间模式',exact=True).click()
            page.screenshot(path=str(shots/'lumi-brand-chat-import-dark.png'),full_page=True,animations='disabled')
            assert context.request.get(base+'/api/brand-creations').json()==[]
            assert context.request.get(base+'/test/calls').json()==[]
            assert not any('/api/chat/stream' in url or '/generate-' in url or '/api/publish/' in url for url in mutations)
            requests=[]
            def mock_chat(route):
                requests.append(route.request.post_data_json)
                route.fulfill(content_type='text/event-stream',body='event: token\ndata: "mock reply"\n\nevent: done\ndata: {}\n\n')
            page.route('**/api/chat/stream*',mock_chat)
            page.locator('textarea').fill('请根据导入资料写一篇教程')
            page.locator('textarea').press('Enter')
            expect(page.get_by_text('mock reply',exact=True)).to_be_visible()
            assert len(requests)==1
            assert requests[0]['message']=='请根据导入资料写一篇教程'
            assert not errors,errors
            browser.close()
        print('PASS: brand/reference import creates a persistent new chat with full material and no model calls or creation drafts.')
    finally:
        server.terminate()
        try:server.wait(timeout=10)
        except subprocess.TimeoutExpired:server.kill();server.wait(timeout=5)
        log.close()

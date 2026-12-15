"""Isolated workspace UI acceptance; synthetic SSE, no model/platform calls."""
import json
import os
import socket
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[2]
SERVER=r'''
import asyncio,json,os
from pathlib import Path
import uvicorn
from web import app as web
root=Path(os.environ['LUMI_BROWSER_SCRATCH'])
web.OUTPUTS_DIR=root/'outputs';web.OUTPUTS_DIR.mkdir()
web.SCHEDULE_FILE=web.OUTPUTS_DIR/'_schedule.json'
web.IDEAS_FILE=web.OUTPUTS_DIR/'_ideas.json'
web.SESSIONS_DIR=web.OUTPUTS_DIR/'_sessions'
web.BRAND_STORE.outputs=web.OUTPUTS_DIR
web.BRAND_MANAGER.start=lambda:None
A=web.BRAND_STORE.save_brand({'name':'阿韦家','description':'A 真实品牌事实'})
B=web.BRAND_STORE.save_brand({'name':'品牌 B','description':'B 真实品牌事实'})
legacy=web.OUTPUTS_DIR/'旧作品';legacy.mkdir();(legacy/'note.md').write_text('历史作品内容')
for brand in (A,B):
    project=web.OUTPUTS_DIR/(brand['id']+'-示例作品');project.mkdir()
    (project/'.lumi.json').write_text(json.dumps({'brandId':brand['id'],'title':brand['name']+'作品'}))
    (project/'note.md').write_text(brand['name']+'作品正文')
web.SCHEDULE_FILE.write_text(json.dumps([{'id':'legacy','title':'旧排期','date':'2026-10-06','status':'idea'}]))
web.IDEAS_FILE.write_text(json.dumps([{'id':'legacy','title':'旧灵感','status':'pending'}]))
web.REFERENCE_STORE.save({'title':'共享参考','body':'共享正文'})
web.app.router.routes=[route for route in web.app.router.routes if getattr(route,'path','')!='/api/chat/stream']
@web.app.post('/api/chat/stream')
async def synthetic_stream(req:web.ChatRequest):
    web._chat_message(req)
    binding=web.BRAND_WORKSPACE.session(req.sessionId)
    owner=binding['brandId'];turn=req.turnId
    web.BRAND_WORKSPACE.task(turn,owner,'running')
    web._save_turn('web:'+req.sessionId,'running','',{'turn_id':turn})
    file=web._job_event_file(turn);file.parent.mkdir(parents=True,exist_ok=True)
    file.write_text(json.dumps({'id':1,'event':'token','data':'正在生成测试内容…'})+'\n')
    async def job():
        await asyncio.sleep(2)
        project=web.OUTPUTS_DIR/(owner+'-测试生成');project.mkdir(exist_ok=True)
        (project/'note.md').write_text('合成作品')
        text='合成回答归属 '+web.BRAND_STORE.brand(owner)['name']
        with file.open('a') as out:
            out.write(json.dumps({'id':2,'event':'token','data':text})+'\n')
            out.write(json.dumps({'id':3,'event':'done','data':{'sessionKey':req.sessionId}})+'\n')
        web._save_turn('web:'+req.sessionId,'done',text,{'turn_id':turn})
        web.BRAND_WORKSPACE.task(turn,owner,'done')
    task=asyncio.create_task(job());web._BG_TASKS.add(task);task.add_done_callback(web._BG_TASKS.discard)
    return await web.api_chat_job_stream(turn)
uvicorn.run(web.app,host='127.0.0.1',port=int(os.environ['LUMI_TEST_PORT']),log_level='error')
'''


def main():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
    with tempfile.TemporaryDirectory(prefix='lumi-workspace-browser-') as scratch:
        root=Path(scratch)
        env={**os.environ,'PYTHONPATH':str(ROOT),'LUMI_BROWSER_SCRATCH':scratch,'LUMI_TEST_PORT':str(port),'LUMI_PORT':str(port),'LUMI_BRAND_DIR':str(root/'brands'),'LUMI_REFERENCE_DIR':str(root/'refs')}
        with (root/'server.log').open('wb') as log:
            server=subprocess.Popen([str(ROOT/'.venv/bin/python'),'-c',SERVER],cwd=ROOT,env=env,stdout=log,stderr=log)
            try:
                base=f'http://127.0.0.1:{port}'
                for _ in range(100):
                    try:
                        cfg=json.load(urllib.request.urlopen(base+'/api/brand-workspace'));break
                    except Exception:
                        if server.poll() is not None:raise RuntimeError((root/'server.log').read_text())
                        time.sleep(.1)
                else:raise RuntimeError('fixture server did not start')
                a=cfg['defaultBrandId'];b=next(brand['id'] for brand in cfg['brands'] if brand['name']=='品牌 B')
                with sync_playwright() as driver:
                    browser=driver.chromium.launch(headless=True)
                    context=browser.new_context(viewport={'width':1440,'height':1000})
                    def isolate(route):
                        path=route.request.url.split('?')[0]
                        if path.endswith('/api/status'):data={'gateway':False,'skills':[],'personas':[]}
                        elif path.endswith('/api/trends'):data={'trends':[]}
                        elif path.endswith('/api/chat/models'):data={'models':[],'defaultModel':''}
                        else:data=[]
                        route.fulfill(json=data)
                    for path in ('status','accounts','analytics/platforms','personas','trends','chat/models'):
                        context.route('**/api/'+path+'*',isolate)
                    errors=[]
                    page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
                    page.add_init_script('''if(!localStorage.getItem('fixture_seed')){
                      localStorage.setItem('lumi_onboarding_seen','1');
                      localStorage.setItem('lumi_sessions',JSON.stringify([{id:'legacy-chat',title:'旧对话',created:1,messages:[{role:'user',content:'历史内容'}]}]));
                      localStorage.setItem('lumi_publish_draft',JSON.stringify({title:'旧草稿',body:'历史正文',platforms:['xiaohongshu'],overrides:{},tags:''}));
                      localStorage.setItem('fixture_seed','1');}''')
                    page.goto(base)
                    expect(page.get_by_label('切换品牌')).to_have_value(a)
                    expect(page.locator('.session-item-title').filter(has_text='旧对话')).to_have_count(1)
                    # Migrated draft and separate per-brand drafts.
                    page.locator('.nav-item').filter(has_text='工作台').click()
                    page.get_by_role('button',name='去发布',exact=True).first.click()
                    expect(page.get_by_placeholder('标题（部分平台需要）')).to_have_value('旧草稿')
                    page.get_by_label('切换品牌').select_option(b)
                    expect(page.get_by_placeholder('标题（部分平台需要）')).to_have_value('')
                    page.get_by_placeholder('标题（部分平台需要）').fill('B 独立草稿')
                    page.get_by_label('切换品牌').select_option(a)
                    expect(page.get_by_placeholder('标题（部分平台需要）')).to_have_value('旧草稿')
                    # Continue a synthetic task while changing brand; result stays with A.
                    page.get_by_role('button',name='新对话',exact=True).click()
                    page.locator('.chat-page textarea').fill('创建测试内容')
                    page.get_by_title('发送',exact=True).click()
                    expect(page.get_by_test_id('brand-snapshot')).to_contain_text('阿韦家')
                    page.get_by_label('切换品牌').select_option(b)
                    expect(page.locator('.session-item-title').filter(has_text='测试内容')).to_have_count(0)
                    time.sleep(2.5)
                    page.get_by_label('切换品牌').select_option(a)
                    expect(page.locator('.chat-messages')).to_contain_text('合成回答归属 阿韦家')
                    # Reload during another task to exercise persistent SSE recovery.
                    page.get_by_role('button',name='新对话',exact=True).click()
                    page.locator('.chat-page textarea').fill('恢复测试任务')
                    page.get_by_title('发送',exact=True).click()
                    expect(page.locator('.chat-messages')).to_contain_text('正在生成测试内容')
                    page.reload()
                    page.locator('.nav-item').filter(has_text='对话').click()
                    expect(page.locator('.chat-messages')).to_contain_text('合成回答归属 阿韦家',timeout=15000)
                    # A second tab can use B while this tab remains in A.
                    second=context.new_page();second.on('pageerror',lambda e:errors.append(str(e)));second.goto(base)
                    expect(second.get_by_label('切换品牌')).to_have_value(a)
                    second.get_by_label('切换品牌').select_option(b)
                    expect(page.get_by_label('切换品牌')).to_have_value(a)
                    expect(second.get_by_label('切换品牌')).to_have_value(b)
                    second.reload();expect(second.get_by_label('切换品牌')).to_have_value(b)
                    # Unsaved brand edits require an explicit three-way choice.
                    page.locator('.nav-item').filter(has_text='品牌').first.click()
                    page.get_by_text('品牌资料',exact=True).click()
                    page.get_by_label('品牌介绍',exact=True).fill('改动未保存')
                    page.get_by_label('切换品牌').select_option(b)
                    expect(page.get_by_role('dialog',name='未保存品牌修改')).to_be_visible()
                    page.get_by_role('button',name='取消切换').click()
                    expect(page.get_by_label('切换品牌')).to_have_value(a)
                    page.get_by_label('切换品牌').select_option(b)
                    page.get_by_role('button',name='保存并切换').click()
                    expect(page.get_by_label('切换品牌')).to_have_value(b)
                    # Archive B, browse its history, restore; default brand is protected.
                    page.get_by_role('button',name='归档品牌',exact=True).click()
                    expect(page.get_by_text('品牌已归档，资料只读',exact=True)).to_be_visible()
                    expect(page.get_by_label('品牌介绍',exact=True)).to_be_disabled()
                    expect(page.get_by_role('button',name='新对话',exact=True)).to_be_disabled()
                    page.get_by_role('button',name='恢复品牌',exact=True).click()
                    expect(page.get_by_label('品牌介绍',exact=True)).to_be_enabled()
                    # Shared reference remains accessible from both brands.
                    assert context.request.get(base+'/api/references?brandId='+a).json()[0]['title']=='共享参考'
                    assert context.request.get(base+'/api/references?brandId='+b).json()[0]['title']=='共享参考'
                    outputs=context.request.get(base+'/api/outputs?brandId='+b).json()
                    assert not any('测试生成' in item['path'] for item in outputs)
                    # Create from the global selector, then search and enter the new space.
                    page.locator('.workspace-picker').get_by_role('button',name='＋ 新建品牌',exact=True).click()
                    expect(page.get_by_label('品牌名称',exact=True)).to_have_value('')
                    page.get_by_label('品牌名称',exact=True).fill('新品牌 C')
                    page.get_by_role('button',name='保存品牌资料',exact=True).click()
                    expect(page.get_by_text('已保存 · 版本 1',exact=True)).to_be_visible()
                    page.get_by_label('搜索品牌').fill('新品牌 C')
                    page.get_by_label('切换品牌').select_option(label='新品牌 C')
                    expect(page.get_by_label('品牌名称',exact=True)).to_have_value('新品牌 C')
                    assert not errors,errors
                    page.screenshot(path='/tmp/lumi-workspace-acceptance.png',full_page=True)
                    assert page.locator('.workspace-banner').first.bounding_box()['height'] < 70
                    browser.close()
                print('brand workspace browser acceptance passed: migration, switching, drafts, task ownership, SSE recovery, tabs, edit guard, archive/restore, shared references')
            except Exception:
                print((root/'server.log').read_text())
                raise
            finally:
                server.terminate();server.wait(timeout=10)

if __name__=='__main__':main()

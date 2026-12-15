"""Chat gallery, sanitized Markdown and brand-scoped media; isolated stores, no model calls."""
import json
import os
import socket
import subprocess
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from brand_workspace_smoke import ROOT, SERVER

SETUP = r'''
from PIL import Image
PROJECT=A['id']+'-画廊 示例'
folder=web.OUTPUTS_DIR/PROJECT;folder.mkdir()
(folder/'.lumi.json').write_text(json.dumps({'brandId':A['id'],'title':'图文预览示例'}))
Image.new('RGB',(1080,1440),'#e7e9d8').save(folder/'封面.png')
Image.new('RGB',(1440,900),'#e9d4b5').save(folder/'横图.png')
(folder/'文稿.md').write_text('# 本周内容计划\n\n| 日期 | 内容 |\n| --- | --- |\n| 周一 | 新品故事 |\n\n![封面](封面.png)\n\n[第二篇](next.markdown)\n\n<script>window.previewXss=1</script><img src="封面.png" onerror="window.previewXss=1">')
(folder/'next.markdown').write_text('# 第二篇文稿\n\nMarkdown 扩展名也支持预览。')
(folder/'卡片.html').write_text('<!doctype html><html><body style="margin:0;width:1080px;height:1440px;background:#f9f3e7"><h1>品牌海报预览</h1><img src="封面.png" style="width:400px"><script>try {parent.previewEscaped=1} catch(e){document.body.dataset.isolated="yes"}</script></body></html>')
CHAT_TEXT='已完成图文。\n\n![封面](<outputs/'+PROJECT+'/封面.png>)\n\n[同一封面](<outputs/'+PROJECT+'/封面.png>)\n\n[横图](<outputs/'+PROJECT+'/横图.png>)\n\n[文稿](</Users/fixture/Lumi/outputs/'+PROJECT+'/文稿.md>)\n\n[海报](<outputs/'+PROJECT+'/卡片.html>)'
'''


def main():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
    with tempfile.TemporaryDirectory(prefix='lumi-artifacts-ui-') as scratch:
        root=Path(scratch)
        env={**os.environ,'PYTHONPATH':str(ROOT),'LUMI_BROWSER_SCRATCH':scratch,'LUMI_TEST_PORT':str(port),
             'LUMI_PORT':str(port),'LUMI_BRAND_DIR':str(root/'brands'),'LUMI_REFERENCE_DIR':str(root/'refs')}
        code=SERVER.replace("web.app.router.routes=", SETUP+"\nweb.app.router.routes=",1)
        code=code.replace("text='合成回答归属 '+web.BRAND_STORE.brand(owner)['name']", 'text=CHAT_TEXT')
        with (root/'server.log').open('wb') as log:
            server=subprocess.Popen([str(ROOT/'.venv/bin/python'),'-c',code],cwd=ROOT,env=env,stdout=log,stderr=log)
            try:
                base=f'http://127.0.0.1:{port}'
                for _ in range(100):
                    try:
                        cfg=json.load(urllib.request.urlopen(base+'/api/brand-workspace'));break
                    except Exception:
                        if server.poll() is not None:raise RuntimeError((root/'server.log').read_text())
                        time.sleep(.1)
                a=cfg['defaultBrandId'];b=next(brand['id'] for brand in cfg['brands'] if brand['name']=='品牌 B')
                project=a+'-画廊 示例'; path=project+'/文稿.md'
                with sync_playwright() as driver:
                    browser=driver.chromium.launch(headless=True)
                    context=browser.new_context(viewport={'width':1440,'height':1000})
                    context.route('**/api/trends*',lambda route:route.fulfill(json={'trends':[]}))
                    context.route('**/api/accounts',lambda route:route.fulfill(json=[]))
                    context.route('**/api/chat/models*',lambda route:route.fulfill(json={'models':[],'defaultModel':''}))
                    page=context.new_page();errors=[]; media=[]
                    page.on('pageerror',lambda error:errors.append(str(error)))
                    page.on('request',lambda request:media.append(request.url) if '/api/media/' in request.url else None)
                    page.add_init_script("try { localStorage.setItem('lumi_onboarding_seen','1') } catch {}")
                    page.goto(base)
                    page.locator('.nav-item').filter(has_text='对话').click()
                    page.locator('textarea').fill('生成图文预览示例')
                    page.get_by_title('发送',exact=True).click()
                    gallery=page.get_by_role('region',name='对话产物预览')
                    expect(gallery).to_be_visible(timeout=15000)
                    expect(gallery.locator('.artifact-count')).to_have_text('1 / 4')
                    expect(gallery.locator('.artifact-stage > img')).to_be_visible()
                    assert gallery.locator('.artifact-stage > img').evaluate('(img)=>img.complete && img.naturalWidth>0')
                    gallery.focus();page.keyboard.press('ArrowRight')
                    expect(gallery.locator('.artifact-name')).to_have_text('横图.png')
                    gallery.get_by_role('button',name='预览：文稿.md').click()
                    expect(gallery.get_by_role('heading',name='本周内容计划')).to_be_visible()
                    expect(gallery.locator('table')).to_contain_text('新品故事')
                    expect(gallery.locator('.artifact-markdown img').first).to_be_visible()
                    assert gallery.locator('.artifact-markdown img').first.evaluate('(img)=>new URL(img.src).searchParams.get("brandId")')==a
                    assert page.evaluate('window.previewXss') is None
                    gallery.get_by_role('button',name='预览：卡片.html').click()
                    frame=gallery.frame_locator('iframe')
                    expect(frame.get_by_role('heading',name='品牌海报预览')).to_be_visible()
                    expect(frame.locator('body')).to_have_attribute('data-isolated','yes')
                    expect(frame.locator('img')).to_be_visible()
                    assert frame.locator('img').evaluate('(img)=>img.complete && img.naturalWidth>0')
                    assert page.evaluate('window.previewEscaped') is None
                    page.screenshot(path='/tmp/lumi-artifact-gallery.png',full_page=True)
                    gallery.get_by_role('button',name='预览：文稿.md').click()
                    page.route('**/api/output/**',lambda route:route.fulfill(status=503,json={'detail':'文稿暂时不可用'}))
                    gallery.get_by_role('button',name='预览：横图.png').click()
                    gallery.get_by_role('button',name='预览：文稿.md').click()
                    expect(gallery.get_by_role('alert')).to_contain_text('文稿暂时不可用')
                    page.unroute('**/api/output/**')
                    gallery.get_by_role('button',name='预览：横图.png').click()
                    gallery.get_by_role('button',name='预览：文稿.md').click()
                    expect(gallery.get_by_role('heading',name='本周内容计划')).to_be_visible()
                    gallery.get_by_role('link',name='内容库预览').click()
                    expect(page.locator('.drawer').get_by_role('heading',name='本周内容计划')).to_be_visible()
                    page.locator('.drawer').get_by_role('link',name='第二篇').click()
                    expect(page.locator('.drawer').get_by_role('heading',name='第二篇文稿')).to_be_visible()
                    page.goto(base+'/#/outputs/'+urllib.parse.quote(path))
                    expect(page.locator('.drawer').get_by_role('heading',name='本周内容计划')).to_be_visible()
                    page.screenshot(path='/tmp/lumi-markdown-preview.png',full_page=True)
                    denied=context.request.get(base+'/api/media/'+urllib.parse.quote(path)+'?brandId='+b)
                    assert denied.status==403
                    assert media and all(urllib.parse.parse_qs(urllib.parse.urlparse(url).query).get('brandId')==[a] for url in media)
                    page.goto(base+'/#/outputs/missing/not-here.md')
                    expect(page.get_by_text('无法找到该产物，可能已移动、删除或不属于当前品牌。')).to_be_visible()
                    assert not errors,errors
                    page.goto(base)
                    page.locator('.nav-item').filter(has_text='对话').click()
                    page.set_viewport_size({'width':390,'height':844})
                    expect(page.get_by_role('region',name='对话产物预览')).to_be_visible()
                    overflow=page.evaluate('document.documentElement.scrollWidth>window.innerWidth')
                    assert not overflow,'gallery causes horizontal overflow'
                    browser.close()
                print('PASS: gallery deduplication, keyboard, Markdown, scoped images, sandbox, deep links and narrow layout')
            finally:
                server.terminate()
                try:server.wait(timeout=8)
                except subprocess.TimeoutExpired:server.kill();server.wait()


if __name__=='__main__':main()

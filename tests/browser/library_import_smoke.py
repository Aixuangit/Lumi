"""Drag files into both libraries, reload, select and send; no model calls."""
import base64
import io
import json
import os
import socket
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright, expect
from brand_workspace_smoke import SERVER, ROOT


def drop(page, label, files):
    page.get_by_label(label, exact=True).evaluate('''(el, files) => {
      const data = new DataTransfer();
      for (const file of files) data.items.add(new File([Uint8Array.from(atob(file.data), c=>c.charCodeAt(0))],file.name,{type:file.type}));
      el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}));
    }''', files)


def main():
    image=io.BytesIO();Image.new('RGB',(24,24),'green').save(image,format='PNG')
    files=[{'name':'产品说明.md','type':'text/markdown','data':base64.b64encode('# 真实产品\n规格：250g'.encode()).decode()},
           {'name':'产品实拍.png','type':'image/png','data':base64.b64encode(image.getvalue()).decode()}]
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
    with tempfile.TemporaryDirectory(prefix='lumi-library-ui-') as scratch:
        root=Path(scratch)
        env={**os.environ,'PYTHONPATH':str(ROOT),'LUMI_BROWSER_SCRATCH':scratch,'LUMI_TEST_PORT':str(port),'LUMI_PORT':str(port),'LUMI_BRAND_DIR':str(root/'brands'),'LUMI_REFERENCE_DIR':str(root/'refs')}
        with (root/'server.log').open('wb') as log:
            server=subprocess.Popen([str(ROOT/'.venv/bin/python'),'-c',SERVER],cwd=ROOT,env=env,stdout=log,stderr=log)
            try:
                base=f'http://127.0.0.1:{port}'
                for _ in range(100):
                    try:urllib.request.urlopen(base+'/api/brand-workspace');break
                    except Exception:time.sleep(.1)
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
                    page=context.new_page();errors=[];page.on('pageerror',lambda e:(errors.append(str(e)),print('PAGE ERROR:',str(e),flush=True)))
                    page.add_init_script("localStorage.setItem('lumi_onboarding_seen','1')")
                    page.goto(base)
                    expect(page.get_by_label('切换品牌')).to_be_visible()
                    page.wait_for_timeout(800)
                    page.locator('.nav-item').filter(has_text='品牌与产品库').click()
                    drop(page,'把产品文档或图片拖到这里',files)
                    expect(page.get_by_label('产品 1 产品名称')).to_have_value('产品说明')
                    expect(page.locator('.brand-editor .brand-assets img').first).to_be_visible()
                    expect(page.get_by_role('alert')).to_have_count(0)
                    page.screenshot(path='/tmp/lumi-product-library.png',full_page=True)
                    page.reload()
                    page.locator('.nav-item').filter(has_text='品牌与产品库').click()
                    expect(page.get_by_label('产品 1 产品卖点')).to_have_value('# 真实产品\n规格：250g')
                    page.locator('.nav-item').filter(has_text='文案资料库').click()
                    drop(page,'把文案文件或参考图片拖到这里',files)
                    expect(page.locator('.reference-card').filter(has_text='产品说明')).to_have_count(1)
                    expect(page.locator('.reference-card').filter(has_text='产品实拍')).to_have_count(1)
                    expect(page.get_by_role('alert')).to_have_count(0)
                    page.screenshot(path='/tmp/lumi-copy-library.png',full_page=True)
                    # Unsupported input reports an error without losing successfully imported files.
                    drop(page,'把文案文件或参考图片拖到这里',[{'name':'bad.exe','type':'application/octet-stream','data':'YQ=='}])
                    expect(page.get_by_role('alert')).to_contain_text('仅支持')
                    page.get_by_role('button',name='新对话',exact=True).click()
                    page.get_by_role('button',name='产品库',exact=True).click()
                    dialog=page.get_by_role('dialog',name='选择产品资料')
                    expect(dialog.get_by_text('📄 产品说明',exact=True)).to_be_visible()
                    for checkbox in dialog.get_by_role('checkbox').all():checkbox.check()
                    dialog.get_by_role('button',name='添加到本轮消息').click()
                    expect(page.locator('.attach-chip')).to_have_count(2)
                    page.get_by_role('button',name='📚 文案资料库',exact=True).click()
                    picker=page.get_by_role('dialog',name='选择参考资料')
                    picker.get_by_label('选择资料 产品说明').check()
                    picker.get_by_role('button',name='引用创作').click()
                    expect(page.locator('.attach-chip')).to_have_count(3)
                    page.locator('.chat-page textarea').fill('根据产品文档和文案资料创作')
                    page.get_by_title('发送',exact=True).click()
                    expect(page.locator('.chat-messages')).to_contain_text('合成回答归属',timeout=15000)
                    assert not errors,errors
                    page.screenshot(path='/tmp/lumi-library-import.png',full_page=True)
                    browser.close()
                print('library import passed: drop MD/images, persistence, invalid file, product and copy selection, send')
            except Exception:
                print((root/'server.log').read_text());raise
            finally:
                server.terminate();server.wait(timeout=10)

if __name__=='__main__':main()

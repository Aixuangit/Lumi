"""Engine settings acceptance against isolated stores; no model inference or publishing."""
import json
import os
import socket
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright, expect
from brand_workspace_smoke import ROOT, SERVER

SETUP = '''
web.ENV_FILE=root/'.env';web.ENV_FILE.write_text('')
web.harnesses.describe=lambda runtime:{'id':runtime,'label':{'codex':'Codex','opencode':'OpenCode','openclaw':'OpenClaw'}[runtime],'protocol':'fixture','installed':True,'install_hint':'fixture'}
'''


def main():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0)); port = sock.getsockname()[1]
    with tempfile.TemporaryDirectory(prefix='lumi-harness-ui-') as scratch:
        root = Path(scratch)
        env = {**os.environ, 'PYTHONPATH': str(ROOT), 'LUMI_BROWSER_SCRATCH': scratch,
               'LUMI_TEST_PORT': str(port), 'LUMI_PORT': str(port),
               'LUMI_BRAND_DIR': str(root/'brands'), 'LUMI_REFERENCE_DIR': str(root/'refs')}
        env.pop('LUMI_AGENT_RUNTIME', None)
        code = SERVER.replace('web.BRAND_MANAGER.start=lambda:None', 'web.BRAND_MANAGER.start=lambda:None\n'+SETUP)
        with (root/'server.log').open('wb') as log:
            server = subprocess.Popen([str(ROOT/'.venv/bin/python'), '-c', code], cwd=ROOT, env=env, stdout=log, stderr=log)
            try:
                base = f'http://127.0.0.1:{port}'
                for _ in range(100):
                    try: urllib.request.urlopen(base+'/api/brand-workspace'); break
                    except Exception: time.sleep(.1)
                with sync_playwright() as driver:
                    browser = driver.chromium.launch(headless=True)
                    context = browser.new_context(viewport={'width':1440, 'height':1000})
                    context.route('**/api/trends*', lambda route: route.fulfill(json={'trends':[]}))
                    context.route('**/api/accounts', lambda route: route.fulfill(json=[]))
                    context.route('**/api/settings/harness/models/*', lambda route: route.fulfill(json={
                        'runtime':'codex', 'models':[{'id':'native-test-model','label':'Native test', 'default':True}]}))
                    page = context.new_page(); errors=[]
                    page.on('pageerror', lambda error: errors.append(str(error)))
                    page.add_init_script("localStorage.setItem('lumi_onboarding_seen','1')")
                    page.goto(base)
                    page.get_by_role('button', name='设置', exact=True).click()
                    panel=page.get_by_role('region',name='执行引擎设置')
                    expect(panel).to_be_visible()
                    panel.get_by_label('执行引擎',exact=True).select_option('codex')
                    panel.get_by_role('button',name='拉取模型').click()
                    expect(panel.locator('datalist option')).to_have_attribute('value','native-test-model')
                    panel.get_by_placeholder('留空使用原生默认模型').fill('native-test-model')
                    panel.get_by_label('Codex 文件权限').select_option('read-only')
                    panel.get_by_role('button',name='保存引擎').click()
                    expect(panel.get_by_role('status')).to_contain_text('已保存')
                    expect(page.get_by_text('经本地网关路由（主备自动降级）',exact=True)).not_to_be_visible()
                    cfg=json.loads((root/'outputs/_harness/config.json').read_text())
                    assert cfg['runtime']=='codex' and cfg['sandbox']=='read-only'
                    assert cfg['models']['codex']=='native-test-model'
                    panel.get_by_label('执行引擎',exact=True).select_option('opencode')
                    expect(panel.get_by_text('OpenCode 使用自身的工具权限策略',exact=False)).to_be_visible()
                    panel.get_by_role('button',name='保存引擎').click()
                    expect(panel.get_by_role('status')).to_contain_text('已保存')
                    assert json.loads((root/'outputs/_harness/config.json').read_text())['models']['codex']=='native-test-model'
                    page.screenshot(path='/tmp/lumi-harness-settings.png',full_page=True)
                    page.reload()
                    page.get_by_role('button',name='设置',exact=True).click()
                    expect(page.get_by_label('执行引擎',exact=True)).to_have_value('opencode')
                    assert not errors,errors
                    browser.close()
                print('PASS: engine selection, native catalog, save, model isolation and reload')
            finally:
                server.terminate()
                try: server.wait(timeout=8)
                except subprocess.TimeoutExpired: server.kill(); server.wait()


if __name__=='__main__':main()

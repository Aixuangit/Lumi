"""Isolated profile lifecycle UI checks; no real profiles or model calls."""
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
from lumi import persona
web.PROFILES_DIR=root/'profiles';web.PROFILES_DIR.mkdir()
persona.PROFILES_DIR=web.PROFILES_DIR
web.PROFILE_BUILD_DIR=root/'profile-status'
web.run_agent_sync=lambda *args: ''
web._write_baseline_profile('家常菜账号', {'direction':'十分钟家常菜','tone':'亲切日常','avoid':'不虚构价格'})
web._write_baseline_profile('烘焙账号', {'direction':'低糖烘焙','tone':'专业严谨'})
'''


def main():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0)); port = sock.getsockname()[1]
    with tempfile.TemporaryDirectory(prefix='lumi-profile-ui-') as scratch:
        root = Path(scratch)
        env = {**os.environ, 'PYTHONPATH': str(ROOT), 'LUMI_BROWSER_SCRATCH': scratch,
               'LUMI_TEST_PORT': str(port), 'LUMI_PORT': str(port),
               'LUMI_BRAND_DIR': str(root/'brands'), 'LUMI_REFERENCE_DIR': str(root/'refs')}
        code = SERVER.replace("web.BRAND_MANAGER.start=lambda:None", "web.BRAND_MANAGER.start=lambda:None\n" + SETUP)
        with (root/'server.log').open('wb') as log:
            server = subprocess.Popen([str(ROOT/'.venv/bin/python'), '-c', code], cwd=ROOT, env=env, stdout=log, stderr=log)
            try:
                base = f'http://127.0.0.1:{port}'
                for _ in range(100):
                    try: urllib.request.urlopen(base+'/api/brand-workspace'); break
                    except Exception: time.sleep(.1)
                with sync_playwright() as driver:
                    browser = driver.chromium.launch(headless=True)
                    context = browser.new_context(viewport={'width': 1440, 'height': 1000})
                    context.route('**/api/trends*', lambda r: r.fulfill(json={'trends': []}))
                    context.route('**/api/chat/models*', lambda r: r.fulfill(json={'models': [], 'defaultModel': ''}))
                    context.route('**/api/accounts', lambda r: r.fulfill(json=[]))
                    page = context.new_page(); errors = []
                    page.on('pageerror', lambda e: errors.append(str(e)))
                    page.add_init_script("localStorage.setItem('lumi_onboarding_seen','1')")
                    page.goto(base)
                    expect(page.get_by_label('切换品牌')).to_be_visible()
                    nav = lambda label: page.locator('.nav-item').filter(has_text=label).click()
                    nav('画像')
                    expect(page.get_by_role('region', name='已录入画像').get_by_role('button', name='家常菜账号')).to_be_visible()
                    expect(page.locator('.profile-content').first).to_contain_text('十分钟家常菜')
                    expect(page.locator('.profile-usage')).to_contain_text('尚未应用')
                    page.get_by_role('button', name='烘焙账号', exact=False).click()
                    expect(page.locator('.profile-content').first).to_contain_text('低糖烘焙')
                    page.get_by_role('button', name='✏️ 编辑资料').click()
                    page.get_by_label('身份定位', exact=True).fill('# 身份定位\n只做家庭低糖烘焙')
                    page.get_by_label('内容风格', exact=True).fill('# 内容风格\n温暖、清晰')
                    # Navigating away preserves unsaved drafts in this browser tab.
                    nav('对话'); nav('画像')
                    page.get_by_role('button', name='烘焙账号', exact=False).click()
                    expect(page.get_by_label('身份定位', exact=True)).to_have_value('# 身份定位\n只做家庭低糖烘焙')
                    # A failed save keeps the editor and draft, then supports retry.
                    page.route('**/api/persona/*/file?*', lambda r: r.fulfill(status=503, json={'detail':'测试保存失败'}))
                    page.get_by_role('button', name='保存并完成').click()
                    expect(page.get_by_role('alert')).to_contain_text('测试保存失败')
                    expect(page.get_by_label('内容风格', exact=True)).to_have_value('# 内容风格\n温暖、清晰')
                    page.unroute('**/api/persona/*/file?*')
                    page.get_by_role('button', name='保存并完成').click()
                    expect(page.locator('.profile-content').first).to_contain_text('只做家庭低糖烘焙')
                    page.reload(); nav('画像')
                    page.get_by_role('button', name='烘焙账号', exact=False).click()
                    expect(page.locator('.profile-content').nth(1)).to_contain_text('温暖、清晰')
                    page.screenshot(path='/tmp/lumi-profile-library.png', full_page=True)
                    page.get_by_role('button', name='用于创作').click()
                    expect(page.locator('.chat-persona-banner')).to_contain_text('本轮将使用画像「烘焙账号」')
                    page.locator('.chat-page textarea').fill('测试画像创作')
                    page.get_by_title('发送', exact=True).click()
                    expect(page.locator('.chat-messages')).to_contain_text('合成回答归属', timeout=15000)
                    page.get_by_label('当前创作画像').select_option('家常菜账号')
                    expect(page.locator('.chat-persona-banner')).to_contain_text('本轮将使用画像「家常菜账号」')
                    expect(page.locator('.chat-messages')).to_have_count(0)
                    # New profile appears even when the list refresh fails.
                    nav('画像'); page.get_by_role('button', name='+ 新建画像', exact=True).click()
                    page.get_by_placeholder('如：科技数码达人').fill('早餐账号')
                    page.get_by_role('button', name='下一步', exact=True).click()
                    page.get_by_role('button', name='下一步', exact=True).click()
                    page.get_by_placeholder('如：平价护肤测评').fill('五分钟早餐')
                    page.get_by_role('button', name='下一步', exact=True).click()
                    page.route('**/api/personas*', lambda r: r.fulfill(status=503, json={'detail':'列表暂不可用'}))
                    page.get_by_role('button', name='保存画像', exact=True).click()
                    expect(page.locator('.profile-content').first).to_contain_text('五分钟早餐')
                    expect(page.locator('.profile-choice').filter(has_text='早餐账号')).to_be_visible()
                    expect(page.get_by_role('button', name='✏️ 编辑资料')).to_be_enabled()
                    page.unroute('**/api/personas*')
                    page.get_by_role('button', name='刷新画像资料').click()
                    expect(page.locator('.profile-choice')).to_have_count(3)
                    # Completion refreshes background enhancements without a manual reload.
                    states = {'calls': 0}
                    def status(route):
                        states['calls'] += 1
                        route.fulfill(json={'state':'running' if states['calls'] == 1 else 'failed','log':''})
                    page.route('**/api/profile/build/status/*', status)
                    page.get_by_role('button', name='刷新画像资料').click()
                    expect(page.get_by_role('button', name='✏️ 编辑资料')).to_be_disabled()
                    expect(page.get_by_role('status')).to_contain_text('AI 完善未完成', timeout=12000)
                    expect(page.get_by_role('button', name='✏️ 编辑资料')).to_be_enabled()
                    page.unroute('**/api/profile/build/status/*')
                    states['calls'] = 0
                    def completed_status(route):
                        states['calls'] += 1
                        route.fulfill(json={'state':'running' if states['calls'] == 1 else 'done','log':''})
                    page.route('**/api/profile/build/status/*', completed_status)
                    page.get_by_role('button', name='刷新画像资料').click()
                    expect(page.get_by_role('button', name='✏️ 编辑资料')).to_be_disabled()
                    response = context.request.put(base+'/api/persona/早餐账号/file', data={'filename':'identity.md','content':'# 身份定位\n后台已补充的早餐定位'})
                    assert response.ok
                    expect(page.locator('.profile-content').first).to_contain_text('后台已补充的早餐定位', timeout=12000)
                    expect(page.get_by_role('button', name='✏️ 编辑资料')).to_be_enabled()
                    page.unroute('**/api/profile/build/status/*')
                    page.on('dialog', lambda dialog: dialog.accept())
                    page.get_by_role('button', name='🗑 删除画像').click()
                    expect(page.locator('.profile-choice')).to_have_count(2)
                    expect(page.get_by_label('当前创作画像')).to_have_value('')
                    expect(page.get_by_role('button', name='家常菜账号', exact=False)).to_be_visible()
                    # Mobile content stays within the available viewport.
                    page.set_viewport_size({'width': 760, 'height': 1000})
                    expect(page.locator('.profile-library')).to_be_visible()
                    assert not errors, errors
                    browser.close()
                print('profile UI passed: browse, draft recovery, failed save retry, persistence, apply, conversation isolation, create with failed list refresh, enhancement status, delete')
            except Exception:
                print((root/'server.log').read_text()); raise
            finally:
                server.terminate(); server.wait(timeout=10)


if __name__ == '__main__':
    main()

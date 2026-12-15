"""Isolated ChatPage regression: no model requests or user session changes.

Run from the repository root: .venv/bin/python tests/browser/chat_scroll_smoke.py
"""
import socket
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

FRONTEND = Path(__file__).resolve().parents[2] / 'web/frontend'
HARNESS = """
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import ChatPage from '../src/components/ChatPage';
import '../src/styles/index.css';
function Harness() {
  const [session, setSession] = useState({id:'scroll-test', title:'Test', created:0,
    messages:Array.from({length:30}, (_, i) => ({role:i%2?'assistant':'user',
      content:`History ${i}\\n\\n` + 'A paragraph of earlier conversation. '.repeat(25)}))});
  const [stream, setStream] = useState({content:'Live response', thinking:'', activity:'', questions:[]});
  window.appendOutput = () => setStream(s => ({...s, content:s.content+'\\n\\n'+ 'New output. '.repeat(80)}));
  window.replaceMessages = () => setSession(s => ({...s, messages:[...s.messages]}));
  window.finish = () => {
    setSession(s => ({...s, messages:[...s.messages, {role:'assistant', content:stream.content}]}));
    setStream(undefined);
  };
  return <ChatPage session={session} stream={stream} onSend={text=>setSession(s=>({...s,
    messages:[...s.messages,{role:'user',content:text}]}))}
    onStop={()=>{}} onResend={()=>{}} onModelChange={()=>{}} onReferencesChange={()=>{}} />;
}
createRoot(document.getElementById('root')).render(<Harness/>);
"""
METRICS = """() => {const el=document.querySelector('.chat-messages');
  return {top:el.scrollTop, gap:el.scrollHeight-el.clientHeight-el.scrollTop};} """


def main():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    with tempfile.TemporaryDirectory(prefix='scroll-fixture-', dir=FRONTEND) as folder:
        fixture = Path(folder)
        (fixture / 'index.html').write_text('<div id="root" style="height:700px"></div>'
            '<script type="module" src="./harness.tsx"></script>')
        (fixture / 'harness.tsx').write_text(HARNESS)
        server = subprocess.Popen([str(FRONTEND / 'node_modules/.bin/vite'),
            '--host', '127.0.0.1', '--port', str(port), '--strictPort'], cwd=FRONTEND,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            url = f'http://127.0.0.1:{port}/{fixture.name}/'
            for _ in range(100):
                try:
                    urllib.request.urlopen(url, timeout=1).close()
                    break
                except OSError:
                    time.sleep(0.1)
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True)
                page = browser.new_page(viewport={'width':1200, 'height':900})
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.route('**/api/**', lambda route: route.fulfill(json={
                    'models':[{'id':'test', 'label':'Test'}], 'defaultModel':'test', 'max_mb':50}))
                page.goto(url)
                page.locator('.chat-messages').wait_for()
                page.wait_for_function(f'({METRICS})().gap < 2')
                page.evaluate('window.appendOutput()')
                page.wait_for_timeout(100)
                assert page.evaluate(METRICS)['gap'] < 2, 'Stream must follow at bottom'
                page.locator('.chat-messages').hover()
                page.mouse.wheel(0, -650)
                page.wait_for_timeout(200)
                before = page.evaluate(METRICS)
                assert before['gap'] > 100
                for _ in range(5):
                    page.evaluate('window.appendOutput()')
                    page.wait_for_timeout(100)
                page.evaluate('window.replaceMessages()')
                page.wait_for_timeout(100)
                assert abs(page.evaluate(METRICS)['top'] - before['top']) < 2, 'History position moved'
                page.mouse.wheel(0, 100000)
                page.wait_for_function(f'({METRICS})().gap < 2')
                page.wait_for_timeout(100)
                page.evaluate('window.appendOutput()')
                page.wait_for_timeout(100)
                assert page.evaluate(METRICS)['gap'] < 2, 'Follow did not resume'
                page.mouse.wheel(0, -650)
                page.wait_for_timeout(200)
                before = page.evaluate(METRICS)
                page.evaluate('window.finish()')
                page.wait_for_timeout(100)
                assert abs(page.evaluate(METRICS)['top'] - before['top']) < 2, 'Completion moved history'
                page.locator('.chat-input').fill('New user message')
                page.locator('.chat-input').press('Enter')
                page.wait_for_function(f'({METRICS})().gap < 2')
                assert not errors, errors
                browser.close()
                print('PASS: bottom following, history reading during streaming and completion, resume, send')
        finally:
            server.terminate()
            server.wait(timeout=10)


if __name__ == '__main__':
    main()

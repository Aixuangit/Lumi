"""Temporary HTTPS access to the read-only mobile bridge, via Cloudflare."""
from __future__ import annotations

import re
import shutil
import subprocess
import threading
from pathlib import Path


class HttpsTunnel:
    def __init__(self):
        self.process = None
        self.url = ''
        self.reader = None

    def start(self, port: int, timeout: float = 30) -> str:
        if self.process and self.process.poll() is None and self.url:
            return self.url
        self.stop()
        executable = shutil.which('cloudflared')
        if not executable:
            # Also support installs into this project's virtual environment when
            # the desktop launcher does not inherit the shell's PATH.
            candidates = [Path(__file__).resolve().parents[1] / '.venv/bin/cloudflared',
                          Path('/opt/homebrew/bin/cloudflared'), Path('/usr/local/bin/cloudflared')]
            executable = next((str(p) for p in candidates if p.is_file()), None)
        if not executable:
            raise ValueError('未安装 cloudflared，无法创建 HTTPS 二维码；请先运行 brew install cloudflared')
        ready = threading.Event()
        connected = False
        try:
            process = subprocess.Popen(
                [executable, 'tunnel', '--no-autoupdate', '--url', f'http://127.0.0.1:{port}',
                 '--protocol', 'http2', '--edge-ip-version', '4'],
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
            )
        except OSError as exc:
            raise ValueError('无法启动 HTTPS 中转，请检查 cloudflared 安装') from exc
        self.process = process

        def read_output():
            nonlocal connected
            try:
                for line in process.stdout:
                    match = re.search(r'https://[a-z0-9-]+\.trycloudflare\.com\b', line)
                    if match:
                        self.url = match.group(0)
                    if 'Registered tunnel connection' in line:
                        connected = True
                    if self.url and connected:
                        ready.set()
            finally:
                ready.set()

        self.reader = threading.Thread(target=read_output, daemon=True)
        self.reader.start()
        ready.wait(timeout)
        if not self.url or not connected or process.poll() is not None:
            self.stop()
            raise ValueError('HTTPS 中转连接失败或超时，请检查电脑网络后重新生成二维码')
        return self.url

    def stop(self):
        process, reader = self.process, self.reader
        if process:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)
            if reader:
                reader.join(timeout=2)
            if process.stdout:
                process.stdout.close()
        self.process = None
        self.reader = None
        self.url = ''

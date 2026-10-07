"""Serialize local browser-profile use across download/login/publish/stats processes."""
from __future__ import annotations
import os
import sys
import time
from pathlib import Path
from contextlib import contextmanager

@contextmanager
def platform_lock(platform, cancelled=lambda:False, timeout=600):
    if os.name == 'nt':import msvcrt
    else:import fcntl
    root=Path.home()/'.lumi-browser-profiles'/'.lumi-locks';root.mkdir(parents=True,exist_ok=True)
    if platform not in ('xiaohongshu','douyin'):raise ValueError('unsupported platform')
    with (root/(platform+'.lock')).open('a+b') as file:
        if os.name == 'nt':
            file.seek(0,os.SEEK_END)
            if not file.tell():file.write(b'0');file.flush()
        start=time.monotonic()
        while True:
            if cancelled():raise InterruptedError('已取消')
            try:
                if os.name == 'nt':file.seek(0);msvcrt.locking(file.fileno(),msvcrt.LK_NBLCK,1)
                else:fcntl.flock(file,fcntl.LOCK_EX|fcntl.LOCK_NB)
                break
            except OSError:
                if time.monotonic()-start>timeout:raise TimeoutError('平台浏览器忙，请稍后重试')
                time.sleep(.25)
        try:yield file
        finally:
            if os.name == 'nt':file.seek(0);msvcrt.locking(file.fileno(),msvcrt.LK_UNLCK,1)
            else:fcntl.flock(file,fcntl.LOCK_UN)

if __name__=='__main__':
    platform=sys.argv[1]; cmd=sys.argv[2:]
    with platform_lock(platform) as file:
        if os.name == 'nt':
            import subprocess
            sys.exit(subprocess.call(cmd))
        os.set_inheritable(file.fileno(),True)
        os.execv(cmd[0],cmd)

"""Non-streaming tools must surface CLI failures instead of an empty result."""
import subprocess

import pytest

import web.app as web


@pytest.mark.parametrize(('code', 'stdout', 'stderr', 'expected'), [
    (1, '', 'Gateway not reachable (ECONNREFUSED)', 'Lumi 网关未连接'),
    (1, 'partial reply', 'model authentication failed', 'model authentication failed'),
    (2, '', '', '退出码 2'),
    (0, '[plugins] loaded\n', '', '没有返回正文'),
    (0, '[plugins] loaded\n拆解结果', '', '拆解结果'),
])
def test_sync_result(monkeypatch, code, stdout, stderr, expected):
    class Lock:
        def __init__(self, _):
            self.released = False

        def acquire(self, timeout):
            return True

        def release(self):
            self.released = True

    lock = Lock(None)
    monkeypatch.setattr(web, '_CrossProcLock', lambda _: lock)
    monkeypatch.setattr(web, '_heal_openclaw_session', lambda _: None)
    monkeypatch.setattr(web, 'openclaw_base_cmd', lambda: ['openclaw'])
    monkeypatch.setattr(web.subprocess, 'run', lambda *a, **kw:
                        subprocess.CompletedProcess(a[0], code, stdout, stderr))
    result = web.run_agent_sync('拆解这条内容', session_id='test-breakdown')
    assert expected in result
    assert result != '（无输出）'
    assert lock.released

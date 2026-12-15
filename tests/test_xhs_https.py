import io

import pytest

from lumi.xhs_https import HttpsTunnel


class FakeProcess:
    def __init__(self, output):
        self.stdout = io.StringIO(output)
        self.returncode = None
        self.terminated = False

    def poll(self):
        return self.returncode

    def terminate(self):
        self.terminated = True

    def wait(self, timeout):
        self.returncode = 0


def test_tunnel_waits_for_connection_reuses_process_and_stops(monkeypatch):
    from lumi import xhs_https
    monkeypatch.setattr(xhs_https.shutil, 'which', lambda name: '/bin/cloudflared')
    process = FakeProcess('https://test-preview.trycloudflare.com\nRegistered tunnel connection\n')
    calls = []
    def launch(args, **kwargs):
        calls.append(args)
        return process
    monkeypatch.setattr(xhs_https.subprocess, 'Popen', launch)
    tunnel = HttpsTunnel()
    assert tunnel.start(9753) == 'https://test-preview.trycloudflare.com'
    assert tunnel.start(9753) == tunnel.url
    assert len(calls) == 1
    assert 'http://127.0.0.1:9753' in calls[0]
    assert 'http://127.0.0.1:7860' not in calls[0]
    assert '--no-autoupdate' in calls[0]
    tunnel.stop()
    assert process.terminated and process.stdout.closed
    assert not tunnel.url and tunnel.process is None


def test_url_without_connected_tunnel_is_failure(monkeypatch):
    from lumi import xhs_https
    monkeypatch.setattr(xhs_https.shutil, 'which', lambda name: '/bin/cloudflared')
    process = FakeProcess('https://not-connected.trycloudflare.com\nfailed to dial\n')
    monkeypatch.setattr(xhs_https.subprocess, 'Popen', lambda *args, **kwargs: process)
    tunnel = HttpsTunnel()
    with pytest.raises(ValueError, match='连接失败'):
        tunnel.start(9753, timeout=0.01)
    assert process.terminated and process.stdout.closed
    assert not tunnel.url


def test_failure_to_execute_gives_actionable_error(monkeypatch):
    from lumi import xhs_https
    monkeypatch.setattr(xhs_https.shutil, 'which', lambda name: '/bin/cloudflared')
    def launch(*args, **kwargs):
        raise OSError('cannot execute')
    monkeypatch.setattr(xhs_https.subprocess, 'Popen', launch)
    with pytest.raises(ValueError, match='检查 cloudflared'):
        HttpsTunnel().start(9753)

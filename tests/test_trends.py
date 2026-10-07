"""Hotlist fallback and cache failure behavior."""
import asyncio
import ssl
import sys
import urllib.error
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'web'))
import app as web


def test_source_failure_uses_backup(monkeypatch):
    monkeypatch.setattr(web, 'TREND_SOURCES', {'weibo': ('primary', 'backup')})
    calls = []

    def get(url):
        calls.append(url)
        if url == 'primary':
            raise urllib.error.HTTPError(url, 403, 'Forbidden', {}, None)
        return {'data': [{'title': '热点', 'hot': 42}]}

    monkeypatch.setattr(web, '_http_get_json', get)
    assert web._fetch_platform('weibo')[0]['title'] == '热点'
    assert calls == ['primary', 'backup']


@pytest.mark.parametrize('cached', [False, True])
def test_failed_refresh_reports_error_and_preserves_timestamp(monkeypatch, cached):
    previous = [{'title': '上次热榜', 'hot': '', 'url': ''}]
    monkeypatch.setattr(web, '_TREND_CACHE', {'weibo': (100, previous)} if cached else {})
    monkeypatch.setattr(web.time, 'time', lambda: 1000)

    def fail(pf):
        raise RuntimeError('数据源不可用')

    monkeypatch.setattr(web, '_fetch_platform', fail)
    result = asyncio.run(web.api_trends(platforms='weibo', limit=12))
    group = result['trends'][0]
    assert group['error'] == '数据源不可用'
    assert group['items'] == (previous if cached else [])
    assert group['stale'] is cached
    assert result['updated'] == (100 if cached else 0)


def test_https_requests_verify_certificates(monkeypatch):
    observed = {}

    def open_url(req, **kwargs):
        observed.update(kwargs)
        raise urllib.error.URLError('offline')

    monkeypatch.setattr(web.urllib.request, 'urlopen', open_url)
    with pytest.raises(urllib.error.URLError):
        web._http_get_json('https://example.com')
    assert observed['context'].verify_mode == ssl.CERT_REQUIRED
    assert observed['context'].check_hostname
    assert observed['context'].cert_store_stats()['x509_ca'] > 0

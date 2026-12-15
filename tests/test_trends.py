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


def test_parse_hot_handles_plain_string_array():
    """xxapi 的 B站热榜：data 就是一串标题字符串，没有对象包着。"""
    items = web._parse_hot({"code": 200, "data": ["凉哈皮谈首登亚运解说台", "   ", "holymoly亚运金牌"]})
    assert [i["title"] for i in items] == ["凉哈皮谈首登亚运解说台", "holymoly亚运金牌"]
    assert all(i["hot"] == "" and i["url"] == "" for i in items)


def test_parse_hot_handles_capitalized_fields():
    """头条官方热榜：Title / HotValue / Url 全是大写开头，热度还会是数字。"""
    items = web._parse_hot({"data": [
        {"ClusterId": 1, "Title": "农民交公粮能否视同缴社保", "HotValue": 1234567,
         "Url": "https://www.toutiao.com/trending/1/"},
    ]})
    assert items == [{"title": "农民交公粮能否视同缴社保", "hot": "1234567",
                      "url": "https://www.toutiao.com/trending/1/"}]


def test_parse_hot_handles_nested_target_and_rewrites_zhihu_url():
    """知乎官方热榜：正文在 target 里，链接给的是 api.zhihu.com，要点开得换成网页地址。"""
    items = web._parse_hot({"data": [
        {"type": "hot_list_feed", "card_id": "Q_1",
         "target": {"id": 2088649572151194406, "title": "迪拜航空客机返航",
                    "url": "https://api.zhihu.com/questions/2088649572151194406",
                    "metrics_area": {"text": "387 万热度"}}},
    ]})
    assert items == [{"title": "迪拜航空客机返航", "hot": "387 万热度",
                      "url": "https://www.zhihu.com/question/2088649572151194406"}]


def test_parse_hot_keeps_original_shape_working():
    """60s 那套老格式（data 直接是对象数组）不能被新写法改坏。"""
    items = web._parse_hot({"data": [{"title": "迪拜航空确认航班发生事故", "hot": "118万",
                                      "url": "https://s.weibo.com/x"}]})
    assert items == [{"title": "迪拜航空确认航班发生事故", "hot": "118万", "url": "https://s.weibo.com/x"}]


def test_parse_hot_accepts_nested_data_wrapper():
    items = web._parse_hot({"data": {"list": [{"word": "热词", "num": 42}]}})
    assert items == [{"title": "热词", "hot": "42", "url": ""}]


@pytest.mark.parametrize("bad", [
    {}, {"data": None}, {"data": "不是列表"}, {"data": [1, 2, 3]}, {"data": [{"hot": "1"}]}, [],
])
def test_parse_hot_returns_empty_on_junk(bad):
    """垃圾/空响应要安静地返回空列表，不能抛异常（抛了整条平台就断）。"""
    assert web._parse_hot(bad) == []


def test_trend_web_url_passes_through_other_urls():
    assert web._trend_web_url("") == ""
    assert web._trend_web_url("https://s.weibo.com/x") == "https://s.weibo.com/x"
    assert web._trend_web_url("https://api.zhihu.com/questions/abc") == "https://api.zhihu.com/questions/abc"

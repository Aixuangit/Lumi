from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

import pytest
from fastapi import HTTPException

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'web'))
import app as web
import lumi.local_agents as local


def test_choices_brand_credentials_and_allowlist(tmp_path, monkeypatch):
    config = tmp_path / 'openclaw.json'
    config.write_text(json.dumps({
        'agents': {'defaults': {'model': {'primary': 'claude-cli/current'},
                                'models': {'claude-cli/other': {}, 'custom/m': {}}}},
        'models': {'providers': {'custom': {'apiKey': 'secret-key', 'models': [{'id': 'm', 'name': 'Custom'}]},
                                 'missing': {'models': [{'id': 'unavailable'}]}}},
    }))
    monkeypatch.setattr(web, '_oc_config_path', lambda: config)
    monkeypatch.setattr(local, 'detect_local_agents', lambda: [
        {'installed': True, 'openclawProvider': 'claude-cli', 'configured': True,
         'models': [{'id': 'current'}, {'id': 'other'}, {'id': 'disallowed'}]},
        {'installed': False, 'openclawProvider': 'unused', 'models': [{'id': 'x'}]},
    ])
    data = web._chat_model_choices()
    assert data['defaultModel'] == 'claude-cli/current'
    assert data['models'][0]['label'] == 'lumi 1.0 Altra'
    assert {m['id'] for m in data['models']} == {'claude-cli/current', 'claude-cli/other', 'custom/m'}
    assert 'secret-key' not in json.dumps(data)


def test_switch_is_session_scoped_and_failure_reported(monkeypatch):
    calls = []
    monkeypatch.setattr(web, '_chat_model_choices', lambda: {'models': [{'id': 'p/m'}]})
    monkeypatch.setattr(web, '_session_locks', {})
    monkeypatch.setattr(web, '_RUNNING_CHAT', {})

    class Client:
        def connect(self): calls.append('connect')
        def set_session_model(self, key, model): calls.append((key, model))
        def close(self): calls.append('close')

    monkeypatch.setattr(web, 'GatewayClient', Client)

    async def run():
        result = await web.api_chat_model(web.ChatModelRequest(sessionId='sample', model='p/m'))
        assert result == {'ok': True, 'model': 'p/m'}
        assert calls == ['connect', ('agent:main:sample', 'p/m'), 'close']
        with pytest.raises(HTTPException) as e:
            await web.api_chat_model(web.ChatModelRequest(sessionId='sample', model='unknown/m'))
        assert e.value.status_code == 400
        web._RUNNING_CHAT['sample'] = object()
        with pytest.raises(HTTPException) as e:
            await web.api_chat_model(web.ChatModelRequest(sessionId='sample', model='p/m'))
        assert e.value.status_code == 409
        del web._RUNNING_CHAT['sample']
        monkeypatch.setattr(Client, 'connect', lambda _: (_ for _ in ()).throw(RuntimeError('secret')))
        with pytest.raises(HTTPException) as e:
            await web.api_chat_model(web.ChatModelRequest(sessionId='sample', model='p/m'))
        assert e.value.status_code == 502
        assert 'secret' not in e.value.detail and not web._session_lock('sample').locked()

    asyncio.run(run())

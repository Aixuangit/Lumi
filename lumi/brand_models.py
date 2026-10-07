"""Text-only model calls. Never run a gateway agent with workspace tools."""
from __future__ import annotations
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
import httpx
from fastapi import HTTPException


def credentials(value, env):
    if isinstance(value, str):
        if value.startswith('${') and value.endswith('}'): return env.get(value[2:-1], '')
        return env.get(value, '') if value.isupper() and '_' in value else value
    if isinstance(value, dict) and value.get('source') == 'env': return env.get(value.get('id', ''), '')
    return ''


class BrandTextModels:
    def __init__(self, config_path, env_loader):
        self.config_path = config_path; self.env_loader = env_loader

    def config(self):
        try: return json.loads(self.config_path().read_text(encoding='utf-8'))
        except (ValueError, OSError): return {}

    def choices(self):
        config = self.config(); defaults = config.get('agents', {}).get('defaults', {})
        primary = defaults.get('model', {}).get('primary', ''); env = self.env_loader(); choices = []
        allowed = defaults.get('models', {})
        for provider, value in config.get('models', {}).get('providers', {}).items():
            if not isinstance(value, dict) or not credentials(value.get('apiKey'), env): continue
            api = value.get('api', 'openai-completions')
            if api not in ('openai-completions', 'openai-responses', 'anthropic-messages'): continue
            for m in value.get('models', []):
                if not isinstance(m, dict) or not m.get('id'): continue
                id = provider+'/'+m['id']
                if allowed and id not in allowed and id != primary: continue
                choices.append({'id': id, 'label': 'lumi 1.0 Altra' if id == primary else m.get('name', m['id'])})
        if primary.startswith('claude-cli/') and shutil.which('claude'):
            choices.insert(0, {'id': primary, 'label': 'lumi 1.0 Altra'})
        return {'models': choices, 'defaultModel': primary if any(m['id'] == primary for m in choices) else (choices[0]['id'] if choices else ''),
                'message': '仅使用纯文本调用，关闭工具；其他 CLI 通道暂不可用于结构化品牌创作。'}

    def __call__(self, ref, prompt):
        if ref not in {m['id'] for m in self.choices()['models']}:
            raise HTTPException(409, '模型配置已变化，请刷新选择')
        provider, model = ref.split('/', 1)
        env = os.environ.copy(); env.update(self.env_loader())
        if provider == 'claude-cli':
            # Explicitly disable tools, MCP, skills, hooks, project settings and persistence.
            env.pop('CLAUDECODE', None)
            with tempfile.TemporaryDirectory(prefix='lumi-brand-copy-') as folder:
                try:
                    result = subprocess.run([shutil.which('claude'), '-p', '--model', model,
                        '--output-format', 'json', '--tools', '', '--strict-mcp-config',
                        '--mcp-config', '{"mcpServers":{}}', '--disable-slash-commands',
                        '--setting-sources', '', '--settings', '{"disableAllHooks":true}',
                        '--no-session-persistence', '--system-prompt', '你是纯文本品牌编辑，只返回要求的 JSON，不能调用任何工具。'],
                        input=prompt, text=True, capture_output=True, timeout=240, cwd=folder, env=env)
                    data = json.loads(result.stdout)
                    if result.returncode or data.get('is_error'): raise ValueError()
                    return data['result']
                except (subprocess.SubprocessError, ValueError, KeyError):
                    raise HTTPException(502, '文案模型调用失败，请检查 CLI 登录、模型权限或网络后重试') from None
        p = self.config().get('models', {}).get('providers', {}).get(provider, {})
        key = credentials(p.get('apiKey'), env); base = str(p.get('baseUrl', '')).rstrip('/')
        if not key or not base: raise HTTPException(409, '文案模型未配置完整')
        api = p.get('api', 'openai-completions')
        headers = {'Authorization': 'Bearer '+key}
        if api == 'anthropic-messages':
            headers = {'x-api-key': key, 'anthropic-version': '2023-06-01'}
            url = base+('/messages' if base.endswith('/v1') else '/v1/messages')
            body = {'model': model, 'max_tokens': 12000, 'messages': [{'role': 'user', 'content': prompt}]}
        elif api == 'openai-responses':
            url = base+'/responses'; body = {'model': model, 'input': prompt, 'max_output_tokens': 12000}
        else:
            url = base+'/chat/completions'; body = {'model': model, 'messages': [{'role': 'user', 'content': prompt}], 'max_tokens': 12000}
        try:
            with httpx.Client(timeout=240, follow_redirects=False) as client:
                response = client.post(url, headers=headers, json=body)
            if response.status_code >= 400: raise HTTPException(502, f'文案接口返回 HTTP {response.status_code}，请检查配置、余额或模型权限')
            data = response.json()
            if api == 'anthropic-messages': return ''.join(b.get('text', '') for b in data['content'] if b.get('type') == 'text')
            if api == 'openai-responses': return ''.join(b.get('text', '') for item in data['output'] for b in item.get('content', []) if b.get('type') == 'output_text')
            return data['choices'][0]['message']['content']
        except (httpx.HTTPError, ValueError, KeyError, IndexError):
            raise HTTPException(502, '文案模型网络异常或返回格式无效，请重试') from None

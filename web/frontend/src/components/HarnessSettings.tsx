import { useEffect, useRef, useState } from 'react';
import { fetchHarnessSettings, fetchHarnessModels, saveHarnessSettings } from '../lib/api';
import type { HarnessSettingsResponse, HarnessModel } from '../lib/api';

export default function HarnessSettings({ onRuntime }: { onRuntime: (runtime: string) => void }) {
  const [settings, setSettings] = useState<HarnessSettingsResponse>();
  const [runtime, setRuntime] = useState('openclaw');
  const [model, setModel] = useState('');
  const [sandbox, setSandbox] = useState('workspace-write');
  const [catalog, setCatalog] = useState<HarnessModel[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [note, setNote] = useState('');
  const sequence = useRef(0);

  useEffect(() => {
    let alive = true;
    fetchHarnessSettings().then(value => {
      if (!alive) return;
      setSettings(value); setRuntime(value.runtime); setModel(value.models[value.runtime] || '');
      setSandbox(value.sandbox); onRuntime(value.runtime);
    }).catch(error => { if (alive) setNote(`读取失败：${error.message}`); });
    return () => { alive = false; sequence.current += 1; };
  }, [onRuntime]);

  const pull = async () => {
    const current = ++sequence.current;
    setLoading(true); setNote('');
    try {
      const value = await fetchHarnessModels(runtime);
      if (sequence.current === current) {
        setCatalog(value.models);
        if (!value.models.length) setNote('未返回模型，可留空使用原生默认模型。');
      }
    } catch (error) {
      if (sequence.current === current) setNote(error instanceof Error ? error.message : String(error));
    } finally { if (sequence.current === current) setLoading(false); }
  };
  const save = async () => {
    setBusy(true); setNote('');
    try {
      const value = await saveHarnessSettings(runtime, model, sandbox);
      setSettings(value); onRuntime(value.runtime);
      setNote('已保存。新建对话使用所选引擎，已有对话继续使用原来的引擎和模型。');
    } catch (error) { setNote(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };
  const selected = settings?.agents.find(agent => agent.id === runtime);
  return <section className="st-panel active harness-settings" aria-label="执行引擎设置">
    <div className="panel-top"><strong>执行引擎</strong><span className="spacer" />
      <button className="btn btn-sm" disabled={!settings || busy || settings.locked || !selected?.installed}
        onClick={() => void save()}>{busy ? '保存中…' : '保存引擎'}</button></div>
    <div className="harness-fields">
      <label>运行方式<select aria-label="执行引擎" value={runtime} disabled={!settings || busy || settings.locked}
        onChange={event => {
          const value = event.target.value;
          sequence.current += 1; setLoading(false); setRuntime(value);
          setModel(settings?.models[value] || ''); setCatalog([]); setNote('');
        }}>
        {(settings?.agents || [{ id: 'openclaw', label: 'OpenClaw', installed: true }]).map(agent =>
          <option key={agent.id} value={agent.id}>{agent.label}{agent.installed ? '' : '（未检测到）'}</option>)}
      </select></label>
      {runtime !== 'openclaw' && <>
        <label>模型<input list="harness-native-models" value={model} maxLength={240}
          disabled={busy || settings?.locked} onChange={event => setModel(event.target.value)}
          placeholder="留空使用原生默认模型" /></label>
        <datalist id="harness-native-models">{catalog.map(item =>
          <option key={item.id} value={item.id}>{item.label}</option>)}</datalist>
        <button className="btn btn-sm" disabled={!selected?.installed || busy || loading}
          onClick={() => void pull()}>{loading ? '读取中…' : '拉取模型'}</button>
        {runtime === 'codex' && <label>文件权限<select aria-label="Codex 文件权限" value={sandbox}
          disabled={busy || settings?.locked} onChange={event => setSandbox(event.target.value)}>
          <option value="workspace-write">项目工作区写入</option><option value="read-only">只读</option>
        </select></label>}
      </>}
    </div>
    <div className="foot-note">{runtime === 'openclaw' ? 'OpenClaw 的模型与 API 配置在下方设置。'
      : `${selected?.protocol || ''} · 沿用 CLI 自身的登录与模型配置。工具授权会在对话中确认。`}</div>
    {selected && !selected.installed && <div className="foot-note">{selected.install_hint}。完成后重新打开设置。</div>}
    {runtime === 'opencode' && <div className="foot-note">OpenCode 使用自身的工具权限策略；不会自动提供 Codex 的文件沙箱。</div>}
    {settings?.locked && <div className="foot-note">启动环境已指定引擎，修改 LUMI_AGENT_RUNTIME 后重启生效。</div>}
    {note && <div className="foot-note" role="status">{note}</div>}
  </section>;
}

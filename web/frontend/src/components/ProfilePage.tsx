import './ProfilePage.css';
import { useState, useEffect } from 'react';
import { fetchPersonaFiles, savePersonaFile, deletePersona, fetchAccountAnalytics, fetchPersonas, profileBuildStatus } from '../lib/api';
import type { PersonaFile, AccountAnalytics, PersonaItem } from '../lib/api';
import { renderMarkdown } from '../lib/sanitize';

// 粉丝量级：把粉丝数映射成人话档位（画像里“粉丝量级”一栏要的是量级而非精确值）
function fanTier(n: number): string {
  if (n <= 0) return '新号 / 0';
  if (n < 500) return '冷启动 <500';
  if (n < 1000) return '数百';
  if (n < 5000) return '千级';
  if (n < 10000) return '数千';
  if (n < 100000) return '万级';
  if (n < 1000000) return '十万级';
  return '百万+';
}

// 用注释围栏包住自动抓取段，重复抓取只替换该段、不动用户手写内容（幂等）
const WX_START = '<!-- wechat-oa:auto:start -->';
const WX_END = '<!-- wechat-oa:auto:end -->';

function buildWechatBlock(a: AccountAnalytics): string {
  const fans = a.followers ?? 0;
  const posts = a.posts ?? 0;
  const reads = a.likes ?? 0;
  const tops = [...new Set(a.notes.map((n) => n.title).filter(Boolean))].slice(0, 3);
  const stamp = new Date().toLocaleString('zh-CN', { hour12: false });
  const lines = [
    `### 微信公众号（自动抓取 · ${stamp}）`,
    '',
    `- **粉丝量级**：${fans}（${fanTier(fans)}）`,
    `- **内容形式**：图文推文（公众号文章）；已发表 ${posts} 篇${reads ? `，累计阅读 ${reads}` : ''}`,
  ];
  if (a.metrics?.length) {
    lines.push(`- **后台数据**：${a.metrics.map((m) => `${m.label} ${m.value}`).join(' · ')}`);
  }
  if (tops.length) lines.push(`- **代表内容**：${tops.join('｜')}`);
  return lines.join('\n');
}

function mergeWechatBlock(existing: string, block: string): string {
  const wrapped = `${WX_START}\n${block}\n${WX_END}`;
  const s = existing.indexOf(WX_START);
  const e = existing.indexOf(WX_END);
  if (s !== -1 && e !== -1 && e > s) {
    return existing.slice(0, s) + wrapped + existing.slice(e + WX_END.length);
  }
  const head = existing.replace(/\s+$/, '');
  return head ? `${head}\n\n${wrapped}` : wrapped;
}

interface ProfilePageProps {
  persona: string;
  personas: PersonaItem[];
  onUse: (name: string) => void;
  onRefresh: (items: PersonaItem[]) => void;
  onNewProfile: () => void;
  onDeleted: (name: string) => void;
}

const DIM_META: Record<string, { label: string; icon: string }> = {
  'identity.md': { label: '身份定位', icon: '🪪' },
  'style.md': { label: '内容风格', icon: '🎨' },
  'audience.md': { label: '目标受众', icon: '👥' },
  'platforms.md': { label: '平台运营', icon: '📱' },
  'preferences.md': { label: '偏好与红线', icon: '⚖️' },
  'memory.md': { label: '经验沉淀', icon: '🧠' },
};

export default function ProfilePage({ persona: activePersona, personas, onUse, onRefresh, onNewProfile, onDeleted }: ProfilePageProps) {
  const [persona, setPersona] = useState(activePersona || personas[0]?.name || '');
  const [refresh, setRefresh] = useState(0);
  const [buildState, setBuildState] = useState('checking');
  const [listError, setListError] = useState('');
  const [loadedPersona, setLoadedPersona] = useState('');
  const [files, setFiles] = useState<PersonaFile[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [savingFile, setSavingFile] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [toast, setToast] = useState('');
  const [fetchingWx, setFetchingWx] = useState(false);

  useEffect(() => {
    let ignore = false;
    fetchPersonas().then(items => { if (!ignore) { onRefresh(items); setListError(''); } })
      .catch(() => { if (!ignore) setListError('画像列表加载失败，请重试'); });
    return () => { ignore = true; };
  }, [refresh, onRefresh]);

  useEffect(() => {
    if (activePersona) setPersona(activePersona);
  }, [activePersona]);

  useEffect(() => {
    if (!personas.some(p => p.name === persona)) setPersona(personas[0]?.name || '');
  }, [personas, persona]);

  useEffect(() => {
    if (!persona) { setFiles([]); setDrafts({}); return; }
    let ignore = false;
    let timer: ReturnType<typeof setTimeout>;
    setLoading(true); setFiles([]); setDrafts({}); setError(''); setEditing(false); setBuildState('checking');
    const hydrate = (items: PersonaFile[]) => {
      setFiles(items); setLoadedPersona(persona);
      let restored: Record<string, string> = {};
      try {
        const cached = JSON.parse(sessionStorage.getItem(`lumi_profile_draft:${persona}`) || '{}');
        restored = Object.fromEntries(Object.entries(cached).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
      } catch { /* Storage may be unavailable. */ }
      setDrafts(Object.fromEntries(items.map(f => [f.filename, restored[f.filename] ?? f.content])));
      if (items.some(f => restored[f.filename] !== undefined && restored[f.filename] !== f.content)) {
        setEditing(true); setToast('已恢复尚未保存的修改，请检查后保存');
      }
    };
    const status = () => profileBuildStatus(persona).catch(() => ({ state: 'unavailable' }));
    const poll = async () => {
      const result = await status();
      if (ignore) return;
      if (result.state === 'running') timer = setTimeout(poll, 5000);
      else {
        try { const data = await fetchPersonaFiles(persona); if (!ignore) hydrate(data.files); }
        catch { if (!ignore) setError('加载画像失败，请刷新重试'); }
      }
      if (!ignore) setBuildState(result.state);
    };
    Promise.all([fetchPersonaFiles(persona), status()]).then(([data, result]) => {
      if (ignore) return;
      hydrate(data.files); setBuildState(result.state);
      if (result.state === 'running') timer = setTimeout(poll, 5000);
    }).catch(() => { if (!ignore) setError('加载画像失败，请刷新重试'); })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; clearTimeout(timer); };
  }, [persona, refresh]);

  // 在当前标签页保留草稿，切页后回来仍可继续编辑。
  useEffect(() => {
    if (loading || !persona || loadedPersona !== persona || !files.length) return;
    try {
      const pending = Object.fromEntries(files.filter(f => (drafts[f.filename] ?? '') !== f.content)
        .map(f => [f.filename, drafts[f.filename] ?? '']));
      if (Object.keys(pending).length) sessionStorage.setItem(`lumi_profile_draft:${persona}`, JSON.stringify(pending));
      else sessionStorage.removeItem(`lumi_profile_draft:${persona}`);
    } catch { /* Preserve the in-memory draft if browser storage is unavailable. */ }
  }, [drafts, files, loading, persona, loadedPersona]);

  const showToast = (msg: string) => { setToast(msg); setTimeout(() => setToast(''), 2500); };

  const handleSave = async (filename: string) => {
    setSavingFile(filename);
    setError('');
    try {
      await savePersonaFile(persona, filename, drafts[filename] ?? '');
      setFiles((prev) => prev.map((f) => f.filename === filename ? { ...f, content: drafts[filename] ?? '' } : f));
      void fetchPersonas().then(onRefresh).catch(() => {});
      showToast(`已保存 ${DIM_META[filename]?.label || filename} ✓`);
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试');
    } finally {
      setSavingFile('');
    }
  };

  const dirtyFiles = files.filter(f => (drafts[f.filename] ?? '') !== f.content);
  const finishEditing = async () => {
    setError('');
    setSavingFile('all');
    try {
      for (const file of dirtyFiles) {
        const content = drafts[file.filename] ?? '';
        await savePersonaFile(persona, file.filename, content);
        setFiles(prev => prev.map(f => f.filename === file.filename ? { ...f, content } : f));
      }
      setEditing(false);
      showToast('全部资料已保存，后续创作会使用最新画像');
      void fetchPersonas().then(onRefresh).catch(() => {});
    } catch (e) { setError(e instanceof Error ? e.message : '保存失败，请重试；未保存的内容仍保留在编辑框中'); }
    finally { setSavingFile(''); }
  };
  const selectProfile = (name: string) => {
    if (dirtyFiles.length && !window.confirm('有未保存的修改，确定放弃这些修改并切换画像吗？')) return;
    if (dirtyFiles.length) { try { sessionStorage.removeItem(`lumi_profile_draft:${persona}`); } catch { /* ignore */ } }
    setPersona(name);
  };
  useEffect(() => {
    if (!editing || !dirtyFiles.length) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [editing, dirtyFiles.length]);

  const pageHeader = <header className="profile-page-header">
    <div><span className="profile-eyebrow">创作设置 / 账号画像</span><h1>账号画像</h1>
      <p>管理你的定位、表达风格与受众，让每次创作都有据可依。</p></div>
    <button className="btn btn-primary" onClick={onNewProfile} disabled={fetchingWx || !!savingFile || dirtyFiles.length > 0}>+ 新建画像</button>
  </header>;

  const library = <section className="profile-library" aria-label="已录入画像">
    <div className="profile-library-head"><h2>我的画像</h2><span className="profile-count">{personas.length}</span></div>
    <div className="profile-list">
      {personas.map(p => <button key={p.name} className={`profile-choice ${persona === p.name ? 'selected' : ''}`}
        aria-pressed={persona === p.name} disabled={fetchingWx || !!savingFile || deleting} onClick={() => selectProfile(p.name)}>
        <span className="profile-choice-avatar" aria-hidden="true">{p.name.slice(0, 1)}</span>
        <span className="profile-choice-info"><strong>{p.name}</strong>{activePersona === p.name && <span className="profile-badge">当前对话</span>}
        <small>{p.description || '查看并完善账号资料'}</small></span>
      </button>)}
    </div>
    {listError && <p role="alert">{listError}</p>}
    <button className="btn btn-sm" disabled={fetchingWx || !!savingFile || dirtyFiles.length > 0} onClick={() => setRefresh(n => n + 1)}>刷新画像资料</button>
  </section>;

  // 「平台运营」一键抓取公众号数据：复用数据中心同一个 mp 后台会话接口，把粉丝量级/内容形式
  // 抓完“直接落盘”并刷新视图——不进编辑态、不用用户点保存（否则会露出原始 markdown 破坏观感）。
  const handleFetchWechat = async (filename: string) => {
    setFetchingWx(true);
    try {
      const a = await fetchAccountAnalytics('wechat-oa');
      if (!a.loggedIn) {
        showToast('公众号后台未登录：请先到「账号」页扫码登录后再抓取');
        return;
      }
      const base = files.find((f) => f.filename === filename)?.content ?? '';
      const merged = mergeWechatBlock(base, buildWechatBlock(a));
      await savePersonaFile(persona, filename, merged);
      // 同步更新 files（视图）与 drafts（若正在编辑也一致），无需手动保存
      setFiles((prev) => prev.map((f) => f.filename === filename ? { ...f, content: merged } : f));
      setDrafts((p) => ({ ...p, [filename]: merged }));
      showToast(`已抓取并更新画像（粉丝 ${a.followers ?? 0}，已发表 ${a.posts ?? 0} 篇）✓`);
    } catch (e) {
      showToast(e instanceof Error ? `抓取失败：${e.message}` : '抓取失败（可能未登录或平台改版）');
    } finally {
      setFetchingWx(false);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm(`确定删除画像「${persona}」吗？\n此操作不可恢复，将删除该画像的全部六维文件。`)) return;
    setDeleting(true);
    try {
      await deletePersona(persona);
      try { sessionStorage.removeItem(`lumi_profile_draft:${persona}`); } catch { /* ignore */ }
      onDeleted(persona);
      setPersona('');
      showToast(`已删除画像「${persona}」`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '删除失败');
    } finally {
      setDeleting(false);
    }
  };

  if (!persona) {
    return (
      <div className="profile-page">
        {pageHeader}<div className="profile-workspace">{library}
        <div className="empty-state profile-detail">
          <div className="empty-icon">👤</div>
          <h3>还没有选择画像</h3>
          <p>画像沉淀你的定位、风格、受众与红线，生成内容会更贴合你的人设。</p>
          <p>已录入的画像会显示在上方列表中；也可以新建一个账号画像。</p>
        </div></div>
      </div>
    );
  }

  return (
    <div className="profile-page">
      {pageHeader}
      <div className="profile-workspace">{library}
      <section className="profile-detail" aria-label="画像资料">
      <div className="profile-head">
        <div>
          <span className="profile-eyebrow">画像详情</span>
          <h2>{persona}</h2>
          <p className="page-subtitle">资料用于选题、文案、风格和人设一致性检查；保存后在后续请求中生效。</p>
        </div>
        <div className="profile-actions">
          <button className={`btn ${editing ? 'btn-primary' : ''}`} disabled={fetchingWx || loading || !files.length || !!savingFile || (buildState === 'running' || buildState === 'checking' || buildState === 'unavailable')} onClick={() => editing ? void finishEditing() : setEditing(true)}>
            {savingFile === 'all' ? '保存中…' : editing ? '保存并完成' : '✏️ 编辑资料'}
          </button>
          <button className="btn" style={{ color: 'var(--red)', borderColor: 'var(--red)' }}
            disabled={fetchingWx || deleting || !!savingFile || (buildState === 'running' || buildState === 'checking' || buildState === 'unavailable')} onClick={handleDelete}>
            {deleting ? '删除中…' : '🗑 删除画像'}
          </button>
        </div>
      </div>

      <div className="profile-usage card">
        <div><strong>{activePersona === persona ? '当前对话已选择此画像' : '正在查看资料，尚未应用到当前对话'}</strong>
          <p>创作时提供定位、风格、受众、平台、偏好与经验。品牌事实和产品信息仍从品牌与产品库读取。</p>
          <p>经验沉淀需经你确认后写入，不会自动记录每次对话。</p></div>
        <button className="btn btn-primary" disabled={fetchingWx || loading || !!error || !!savingFile || dirtyFiles.length > 0}
          onClick={() => onUse(persona)}>用于创作</button>
      </div>
      {buildState === 'running' && <p role="status">资料已保存，可用于创作。AI 正在后台完善，完成后会自动刷新；完善期间暂不可编辑。</p>}
      {buildState === 'unavailable' && <p role="status">后台完善状态暂时无法获取，可刷新重试。</p>}
      {buildState === 'failed' && <p role="status">AI 完善未完成，你录入的资料已保留，可直接查看、编辑和使用。</p>}
      {editing && <p role="status">{dirtyFiles.length ? `${dirtyFiles.length} 个维度有未保存修改` : '所有修改已保存'} · 编辑完成后请点击「保存并完成」。</p>}
      {error && <div role="alert" style={{ color: 'var(--red)', fontSize: 14, marginTop: 12 }}>{error}</div>}

      {loading ? (
        <div className="loading"><div className="spinner" />加载中…</div>
      ) : (
        <div className={`profile-dim-grid${editing ? ' is-editing' : ''}`}>{files.map((f) => {
          const meta = DIM_META[f.filename] || { label: f.filename, icon: '📄' };
          const dirty = editing && (drafts[f.filename] ?? '') !== f.content;
          return (
            <div key={f.filename} className="profile-dim">
              <div className="profile-dim-head">
                <div className="profile-dim-title">{meta.icon} {meta.label}</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {f.filename === 'platforms.md' && (
                    <button className="btn btn-sm" disabled={fetchingWx || !!savingFile || buildState === 'running' || buildState === 'checking' || buildState === 'unavailable' || dirtyFiles.length > 0}
                      title="用已登录的公众号后台会话抓取粉丝/内容数据，写入本栏（与数据中心同源）"
                      onClick={() => handleFetchWechat(f.filename)}>
                      {fetchingWx ? '抓取中…' : '📊 抓取公众号数据'}
                    </button>
                  )}
                  {editing && (
                    <button className="btn btn-sm btn-primary" disabled={!dirty || !!savingFile || buildState === 'running' || buildState === 'checking' || buildState === 'unavailable'}
                      onClick={() => handleSave(f.filename)}>
                      {savingFile === f.filename ? '保存中…' : dirty ? '保存' : '已保存'}
                    </button>
                  )}
                </div>
              </div>
              {editing ? (
                <textarea
                  className="field"
                  style={{ minHeight: 150, fontFamily: "'SF Mono','Consolas',monospace", fontSize: 13 }}
                  aria-label={meta.label}
                  disabled={!!savingFile || buildState === 'running' || buildState === 'checking' || buildState === 'unavailable'}
                  value={drafts[f.filename] ?? ''}
                  onChange={(e) => setDrafts((p) => ({ ...p, [f.filename]: e.target.value }))}
                />
              ) : (
                <div className="profile-dim-body">
                  <div className="profile-content"
                    dangerouslySetInnerHTML={{ __html: renderMarkdown(f.content || '_（空）_') }} />
                </div>
              )}
            </div>
          );
        })}</div>
      )}
      </section></div>

      {toast && <div className="toast ok"><span className="toast-icon">✓</span>{toast}</div>}
    </div>
  );
}

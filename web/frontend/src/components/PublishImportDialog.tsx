import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchOutputs, fetchPublishImport, mediaUrl } from '../lib/api';
import type { OutputNode, PublishImportPreview, PublishImportResult } from '../lib/api';
import MediaLightbox from './MediaLightbox';
import './PublishImport.css';

export default function PublishImportDialog({ initialProject = '', initialDocument = '', hasDraft, onClose, onImport }: {
  initialProject?: string; initialDocument?: string; hasDraft: boolean;
  onClose: () => void; onImport: (draft: PublishImportResult) => void;
}) {
  const [projects, setProjects] = useState<OutputNode[]>([]);
  const [summaries, setSummaries] = useState<Record<string, PublishImportPreview>>({});
  const [query, setQuery] = useState('');
  const [project, setProject] = useState(initialProject);
  const [preview, setPreview] = useState<PublishImportPreview | null>(null);
  const [title, setTitle] = useState(''); const [body, setBody] = useState(''); const [tags, setTags] = useState('');
  const [media, setMedia] = useState<string[]>([]);
  const [loading, setLoading] = useState(false); const [error, setError] = useState('');
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const sequence = useRef(0);
  const load = useCallback(async (path: string, document = '', group = '', keepText = false) => {
    const seq = ++sequence.current;
    setProject(path); setLoading(true); setError(''); setPreview(null); setConfirmReplace(false);
    try {
      const data = await fetchPublishImport(path, document, group);
      if (seq !== sequence.current) return;
      setPreview(data);
      if (!keepText) { setTitle(data.title); setBody(data.body); setTags(data.tags); }
      setMedia(data.media.map(f => f.path));
    } catch (e) { if (seq === sequence.current) setError(e instanceof Error ? e.message : '读取失败'); }
    finally { if (seq === sequence.current) setLoading(false); }
  }, []);
  useEffect(() => {
    const requests = sequence;
    let cancelled = false;
    fetchOutputs().then(roots => {
      if (cancelled) return;
      const dirs = roots.filter(p => p.type === 'dir');
      setProjects(dirs);
      // Cache lightweight preview summaries for project cards; failure remains visible on selection.
      dirs.forEach(p => { void fetchPublishImport(p.path).then(data => {
        if (!cancelled) setSummaries(s => ({ ...s, [p.path]: data }));
      }).catch(() => {}); });
    }).catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : '内容库加载失败'); });
    if (initialProject) void load(initialProject, initialDocument);
    return () => { cancelled = true; requests.current++; };
  }, [initialProject, initialDocument, load]);
  const result = (): PublishImportResult => ({title, body, tags, media,
    source: { projectPath: preview?.project || project, documentPath: preview?.document || '', projectTitle: preview?.projectTitle || project }});
  const submit = () => { if (hasDraft) setConfirmReplace(true); else onImport(result()); };
  const toggle = (path: string) => setMedia(current => {
    const chosen = current.includes(path) ? current.filter(p => p !== path) : [...current, path];
    return (preview?.media || []).filter(f => chosen.includes(f.path)).map(f => f.path);
  });
  const count = (s: string) => Array.from(s).length;
  return <div className="overlay" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="modal publish-import-modal" role="dialog" aria-modal="true" aria-label="从内容库导入">
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}><h3>从内容库导入</h3><button className="btn btn-sm" onClick={onClose}>关闭</button></div>
      <p>按文章选择文案和对应素材，导入后仍可编辑，不会自动发布。</p>
      <div className="import-layout">
        <div><input className="field" placeholder="搜索文章标题或摘要" value={query} onChange={e => setQuery(e.target.value)} />
          <div className="import-projects">
            {projects.filter(p => `${p.meta?.title || p.name} ${summaries[p.path]?.body || p.meta?.summary || ''}`.includes(query)).map(p => {
              const data = summaries[p.path]; const cover = p.meta?.cover || data?.media.find(f => f.kind === 'image')?.path;
              return <button className={`import-project ${project === p.path ? 'active' : ''}`} key={p.path} onClick={() => void load(p.path)}>
                {cover ? <img src={mediaUrl(cover)} alt="文章封面" /> : <span>文案</span>}
                <span><strong>{p.meta?.title || p.name}</strong><small>{(data?.body || p.meta?.summary || '选择后查看文案与素材').slice(0,60)}</small><small>{data ? `${data.media.length} 个素材 · ${data.documents.length} 份文案` : '加载摘要…'}</small></span>
              </button>;
            })}
            {!projects.length && <p>内容库暂无文章项目。</p>}
          </div>
        </div>
        <div className="import-detail">
          {loading && <p>正在读取文案和素材…</p>}
          {error && <p role="alert" style={{color:'var(--red)'}}>{error}</p>}
          {!project && <p>选择左侧文章，预览正文和配图。</p>}
          {preview && <>
            <label>文案文件</label><select className="field" aria-label="文案文件" value={preview.document} disabled={!preview.documents.length} onChange={e => void load(project,e.target.value,preview.mediaGroup)}>
              {!preview.documents.length && <option value="">没有文案文件</option>}
              {preview.documents.map(d => <option key={d.path} value={d.path}>{d.name}</option>)}
            </select>
            <p style={{fontSize:12,color:'var(--text-secondary)'}}>{preview.section ? `已提取「${preview.section}」章节` : preview.warnings.join(' ')}</p>
            <label>标题 · {count(title)} 字</label><input className="field" aria-label="导入标题" value={title} onChange={e => {setTitle(e.target.value);setConfirmReplace(false);}} />
            <label>正文 · {count(body)} 字</label><textarea className="field" aria-label="导入正文" value={body} onChange={e => {setBody(e.target.value);setConfirmReplace(false);}} />
            <label>话题标签</label><input className="field" aria-label="导入标签" value={tags} onChange={e => {setTags(e.target.value);setConfirmReplace(false);}} />
            {(count(title)>20 || count(body)>1000) && <p style={{color:'var(--amber)'}}>文案超出小红书字数限制，已保留完整内容；可在此处或导入后修改。</p>}
            <label>素材组 · 已选 {media.length} 个</label>
            <select className="field" aria-label="素材组" value={preview.mediaGroup} disabled={!preview.mediaGroups.length} onChange={e => void load(project,preview.document,e.target.value,true)}>
              {!preview.mediaGroups.length && <option value="">没有配图或视频</option>}
              {preview.mediaGroups.map(g => <option key={g.id} value={g.id}>{g.label} · {g.files.length} 个</option>)}
            </select>
            <div className="import-media-grid">{preview.media.map((f,i) => <div key={f.path} className={`import-media-tile ${media.includes(f.path)?'selected':''}`}>
              {f.kind==='image' ? <img src={mediaUrl(f.path)} alt={f.name} loading="lazy" /> : <video src={mediaUrl(f.path)} preload="metadata" muted />}
              <label><input type="checkbox" checked={media.includes(f.path)} onChange={() => toggle(f.path)} />{f.name}</label>
              <button className="btn btn-sm" onClick={() => setLightbox(i)}>{f.kind==='video'?'播放预览':'放大预览'}</button>
            </div>)}</div>
          </>}
        </div>
      </div>
      {confirmReplace && <p role="alert">导入将替换当前标题、正文、标签和全部附件，带入 {media.length} 个所选素材，并清空旧的平台适配文案；发布平台选择保持不变。</p>}
      <div className="import-actions"><button className="btn btn-sm" onClick={onClose}>取消</button>
        <button className="btn btn-sm btn-primary" disabled={!preview || loading} onClick={confirmReplace ? () => onImport(result()) : submit}>{confirmReplace?'确认替换并导入':'导入发布中心'}</button></div>
    </div>
    {preview && lightbox != null && <MediaLightbox files={preview.media} initialIndex={lightbox} projectTitle={preview.projectTitle} onClose={() => setLightbox(null)} />}
  </div>;
}

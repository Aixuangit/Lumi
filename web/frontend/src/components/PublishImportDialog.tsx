import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchOutputs, fetchPublishImport, mediaUrl } from '../lib/api';
import type { OutputNode, PublishImportPreview, PublishImportResult, ContentCenterCategory } from '../lib/api';
import MediaLightbox from './MediaLightbox';
import './PublishImport.css';

export default function PublishImportDialog({ initialProject = '', initialDocument = '', hasDraft, onClose, onImport, uploadMode = false, busy = false, externalError = '', embedded = false }: {
  initialProject?: string; initialDocument?: string; hasDraft: boolean; uploadMode?: boolean; busy?: boolean; externalError?: string; embedded?: boolean;
  onClose: () => void; onImport: (draft: PublishImportResult) => void;
}) {
  const [category, setCategory] = useState<ContentCenterCategory | ''>('');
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
    ...(uploadMode && category ? {category} : {}),
    source: { projectPath: preview?.project || project, documentPath: preview?.document || '', projectTitle: preview?.projectTitle || project }});
  const alreadyUploaded = uploadMode && !!projects.find(p => project === p.path || project.startsWith(p.path + '/'))?.contentCenterUploaded;
  const submit = () => { if (alreadyUploaded || (uploadMode && !category)) return; if (hasDraft) setConfirmReplace(true); else onImport(result()); };
  const toggle = (path: string) => setMedia(current => {
    const chosen = current.includes(path) ? current.filter(p => p !== path) : [...current, path];
    return (preview?.media || []).filter(f => chosen.includes(f.path)).map(f => f.path);
  });
  const count = (s: string) => Array.from(s).length;
  return <div className={embedded ? "content-center-editor" : "overlay"} onClick={e => { if (!embedded && !busy && e.target === e.currentTarget) onClose(); }}>
    <div className={embedded ? "content-center-editor-panel" : "modal publish-import-modal"} role={embedded ? "region" : "dialog"} aria-modal={embedded ? undefined : true} aria-label={uploadMode ? "发布到内容中心" : "从内容库导入"}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}><h3>{uploadMode ? "发布到内容中心" : "从内容库导入"}</h3><button className="btn btn-sm" disabled={busy} onClick={onClose}>{embedded ? "返回内容库" : "关闭"}</button></div>
      <p>{uploadMode ? "先调整标题、正文、话题与图片顺序，再选择起号库或日常库，确认后上传到所选库；每条内容仅可上传一次，已上传内容不可再次上传。" : "按文章选择文案和对应素材，导入后仍可编辑，不会自动发布。"}</p>
      <fieldset disabled={busy} style={{border:0,padding:0,margin:0,minWidth:0}}>
      {uploadMode && <div className="content-center-destination"><label htmlFor="content-center-category">上传到哪个库</label><select id="content-center-category" className="field" value={category} onChange={e => setCategory(e.target.value as ContentCenterCategory | '')} required><option value="" disabled>请选择目标库</option><option value="starter">起号库</option><option value="daily">日常库</option></select></div>}
      <div className="import-layout">
        <div><input className="field" placeholder="搜索文章标题或摘要" value={query} onChange={e => setQuery(e.target.value)} />
          <div className="import-projects">
            {projects.filter(p => `${p.meta?.title || p.name} ${summaries[p.path]?.body || p.meta?.summary || ''}`.includes(query)).map(p => {
              const data = summaries[p.path]; const cover = p.meta?.cover || data?.media.find(f => f.kind === 'image')?.path;
              return <button className={`import-project ${project === p.path ? 'active' : ''}`} key={p.path} onClick={() => void load(p.path)}>
                {cover ? <img src={mediaUrl(cover)} alt="文章封面" /> : <span>文案</span>}
                <span><strong>{p.meta?.title || p.name}</strong><small>{(data?.body || p.meta?.summary || '选择后查看文案与素材').slice(0,60)}</small><small>{uploadMode && p.contentCenterUploaded ? '已上传到领用网站' : data ? `${data.media.length} 个素材 · ${data.documents.length} 份文案` : '加载摘要…'}</small></span>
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
            {uploadMode && <div><label>发布图片顺序（点击箭头调整）</label>{media.map((path, index) => <div key={path} style={{display:'flex',gap:8,alignItems:'center',margin:'6px 0'}}><span style={{flex:1,fontSize:12}}>{index+1}. {path.split('/').pop()}</span><button className="btn btn-sm" disabled={index===0} onClick={() => setMedia(items => {const next=[...items];[next[index-1],next[index]]=[next[index],next[index-1]];return next;})}>↑</button><button className="btn btn-sm" disabled={index===media.length-1} onClick={() => setMedia(items => {const next=[...items];[next[index],next[index+1]]=[next[index+1],next[index]];return next;})}>↓</button></div>)}</div>}
          </>}
        </div>
      </div>
      </fieldset>
      {alreadyUploaded && <p role="status">此内容已上传到领用网站，不可再次上传。</p>}
      {externalError && <p role="alert" style={{color:'var(--red)'}}>{externalError}</p>}
      {confirmReplace && <p role="alert">导入将替换当前标题、正文、标签和全部附件，带入 {media.length} 个所选素材，并清空旧的平台适配文案；发布平台选择保持不变。</p>}
      <div className="import-actions"><button className="btn btn-sm" disabled={busy} onClick={onClose}>取消</button>
        <button className="btn btn-sm btn-primary" disabled={!preview || loading || busy || alreadyUploaded || (uploadMode && !category)} onClick={confirmReplace ? () => onImport(result()) : submit}>{busy?'正在上传…':uploadMode?'确认上传到内容中心':confirmReplace?'确认替换并导入':'导入发布中心'}</button></div>
    </div>
    {preview && lightbox != null && <MediaLightbox files={preview.media} initialIndex={lightbox} projectTitle={preview.projectTitle} onClose={() => setLightbox(null)} />}
  </div>;
}

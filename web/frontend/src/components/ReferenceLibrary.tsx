import { useCallback, useEffect, useRef, useState } from 'react';
import PageTitle from './PandaDecor';
import LibraryDropZone, { readLibraryFile } from './LibraryDropZone';
import MediaLightbox from './MediaLightbox';
import { fetchReferences, fetchReference, saveReference, referenceAction, referenceTaskAction, uploadReference, downloadReference, referenceMediaUrl, fetchReferencePairs, pairReferenceExtension, revokeReferencePair } from '../lib/api';
import type { ReferenceItem, ReferenceInput, ReferencePair, OutputNode } from '../lib/api';
import './ReferenceLibrary.css';

const labels:Record<string,string>={webpage:'网页',excerpt:'摘录',image:'图片',video:'视频'};
const states:Record<string,string>={queued:'排队中',downloading:'下载中',waiting:'待登录 / 验证',completed:'已下载',failed:'下载失败',cancelled:'已取消'};
const captureLabels:Record<string,string>={complete:'图文已采集',partial:'页面可见内容，请核对图片完整性',failed:'图文采集失败', 'link-only':'仅保存链接'};
const blank:ReferenceInput={title:'',body:'',sourceUrl:'',author:'',notes:'',tags:[],group:'',kind:'webpage'};
export default function ReferenceLibrary({ onQuote, onBrandCreate, picker=false }: {onQuote:(items:ReferenceItem[])=>void;onBrandCreate?:(items:ReferenceItem[])=>void;picker?:boolean}) {
 const [items,setItems]=useState<ReferenceItem[]>([]);const [query,setQuery]=useState('');const [kind,setKind]=useState('');const [group,setGroup]=useState('');const [trash,setTrash]=useState(false);
 const [selected,setSelected]=useState<string[]>([]);const [detail,setDetail]=useState<ReferenceItem|null>(null);const [edit,setEdit]=useState<ReferenceInput|null>(null);
 const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [preview,setPreview]=useState<number|null>(null);
 const [pairing,setPairing]=useState(false);const [pairs,setPairs]=useState<ReferencePair[]>([]);const [extensionId,setExtensionId]=useState('');const [token,setToken]=useState('');
 const [duplicate,setDuplicate]=useState<string|null>(null);const upload=useRef<HTMLInputElement>(null);const sequence=useRef(0);
 const report=(e:unknown)=>setError(e instanceof Error?e.message:'操作失败');
 const load=useCallback(async()=>{const seq=++sequence.current;try{const data=await fetchReferences(query,kind,group,trash);if(seq===sequence.current)setItems(data);}catch(e){report(e);}},[query,kind,group,trash]);
 useEffect(()=>{void load();},[load]);
 useEffect(()=>{
  if(!items.some(i=>i.tasks.some(t=>['queued','downloading'].includes(t.state))))return;
  const id=window.setInterval(()=>void load(),2000);return()=>clearInterval(id);
 },[items,load]);
 useEffect(()=>{setDetail(prev=>prev ? items.find(i=>i.id===prev.id)||prev : prev);},[items]);
 const operation=async(fn:()=>Promise<unknown>)=>{setBusy(true);setError('');try{await fn();await load();}catch(e){report(e);}finally{setBusy(false);}};
 const importFiles=async(files:File[])=>{if(!files.length)return;await operation(async()=>{
  const failures:string[]=[];let count=0;
  for(const file of files){let created:ReferenceItem|undefined;try{const item=await readLibraryFile(file);
   created=await saveReference({...blank,title:item.title,body:item.body,kind:item.text?'excerpt':'image'});
   if(!item.text)await uploadReference(created.id,file);count++;
  }catch(e){if(created){try{await referenceAction(created.id,'trash');}catch{/* Keep a visible record if cleanup fails. */}}failures.push(`${file.name}：${e instanceof Error?e.message:'导入失败'}`);}}
  if(failures.length)setError(`已导入 ${count} 个文件；${failures.join('；')}`);
 });};
 const open=async(id:string)=>{setPreview(null);setError('');try{setDetail(await fetchReference(id));}catch(e){report(e);}};
 const submit=async(id?:string)=>{
  if(!edit)return;setBusy(true);setError('');
  try{const r=await saveReference({...edit,...(!id?{duplicateAction:duplicate==='separate'?'separate':undefined}:{})},id);setDetail(r);setEdit(null);setDuplicate(null);await load();}
  catch(e){const d=(e as {detail?:{existingIds?:string[]}}).detail;if(d?.existingIds?.length)setDuplicate(d.existingIds[0]);report(e);}finally{setBusy(false);}
 };
 const quote=async()=>{if(selected.length>10){setError('每次最多引用 10 份资料，请减少选择');return;}try{const chosen=await Promise.all(selected.map(fetchReference));onQuote(chosen);}catch(e){report(e);}};
 const files:OutputNode[]=(detail?.media||[]).map(m=>({type:'file',name:m.name,path:m.id,kind:m.mime.startsWith('video/')?'video':'image'}));
 return <div className={`page-scroll reference-page ${picker?'reference-picker':''}`}>
  {!picker&&<><PageTitle>文案资料库</PageTitle><p className="page-subtitle">拖入文案、Markdown 或图片，保存后选中“引用创作”，即可用于对话。</p></>}
  {!trash&&<LibraryDropZone label="把文案文件或参考图片拖到这里" busy={busy} onFiles={files=>void importFiles(files)}/>}
  <div className="reference-toolbar">{onBrandCreate&&!trash&&<button className="btn btn-primary btn-sm" disabled={!selected.length||busy} onClick={()=>void operation(async()=>{if(selected.length>10)throw new Error('每次最多选择 10 份参考资料');onBrandCreate(await Promise.all(selected.map(fetchReference)));})}>按品牌创作（{selected.length}）</button>}<button className="btn btn-sm" onClick={()=>void load()}>刷新资料</button>
   <input className="field" aria-label="搜索资料" placeholder="搜索标题、正文、备注或标签" value={query} onChange={e=>setQuery(e.target.value)}/>
   <select className="field" aria-label="资料类型" value={kind} onChange={e=>setKind(e.target.value)}><option value="">全部类型</option>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select>
   <input className="field" aria-label="资料分组筛选" placeholder="按分组筛选" list="reference-group-options" value={group} onChange={e=>setGroup(e.target.value)}/>
   <datalist id="reference-group-options">{[...new Set(items.map(i=>i.group).filter(Boolean))].map(g=><option key={g} value={g}/>)}</datalist>
   <button className="btn btn-sm" onClick={()=>{setTrash(v=>!v);setSelected([]);}}>{trash?'返回资料库':'回收站'}</button>
   {!picker&&<><button className="btn btn-sm" onClick={()=>{setDetail(null);setEdit({...blank});setDuplicate(null);}}>新建资料</button><button className="btn btn-sm" onClick={()=>{setPairing(true);setToken('');void fetchReferencePairs().then(setPairs).catch(report);}}>插件配对</button></>}
   {!trash&&<button className="btn btn-primary btn-sm" disabled={!selected.length||busy} onClick={()=>void quote()}>引用创作（{selected.length}）</button>}
  </div>
  {error&&<p className="notice-error" role="alert">{error}</p>}
  <div className="reference-grid">{items.map(item=><article className="card reference-card" key={item.id}>
   <div className="reference-card-head"><span className="badge">{labels[item.kind]}</span>{!trash&&<label><input type="checkbox" aria-label={`选择资料 ${item.title}`} checked={selected.includes(item.id)} onChange={()=>setSelected(ids=>ids.includes(item.id)?ids.filter(id=>id!==item.id):[...ids,item.id])}/>选择</label>}</div>
   {item.media.find(m=>m.mime.startsWith('image/'))&&<img className="reference-cover" src={referenceMediaUrl(item.media.find(m=>m.mime.startsWith('image/'))!.id)} alt={item.title} loading="lazy"/>}
   <h3>{item.title}</h3><p className="reference-summary">{item.body||item.notes||'暂无正文，可编辑备注或添加素材。'}</p>
   <div className="reference-meta">{item.author||'未知作者'} · {new Date(item.capturedAt*1000).toLocaleDateString()}<br/>{item.group||'未分组'} {item.tags.map(t=>'#'+t).join(' ')}</div>
   {item.captureStatus&&<small>{captureLabels[item.captureStatus]}</small>}
   <small>{item.media.length} 个本地素材 {item.tasks.length>0&&` · ${states[item.tasks.at(-1)!.state]}`}</small>
   <div className="reference-actions"><button className="btn btn-sm" onClick={()=>void open(item.id)}>预览资料</button><button className="btn btn-sm" disabled={busy} onClick={()=>void operation(()=>referenceAction(item.id,trash?'restore':'trash'))}>{trash?'恢复':'移入回收站'}</button></div>
  </article>)}</div>
  {!items.length&&<div className="empty-state"><h3>{trash?'回收站为空':'还没有匹配的资料'}</h3><p>拖入 Markdown、TXT 或图片，也可以采集网页或新建资料。</p></div>}
  {detail&&!edit&&<div className="overlay" onClick={e=>{if(e.target===e.currentTarget)setDetail(null);}}><div className="modal reference-detail" role="dialog" aria-modal="true" aria-label="资料详情">
   <div className="reference-heading"><h3>{detail.title}</h3><button className="btn btn-sm" onClick={()=>setDetail(null)}>关闭</button></div>
   <p className="reference-meta">{detail.author} · {new Date(detail.capturedAt*1000).toLocaleString()} · {labels[detail.kind]}</p>
   {detail.captureStatus&&<p className="reference-meta">资料已保存 · {captureLabels[detail.captureStatus]} · {detail.media.length} 个素材已下载到本地</p>}
   {detail.sourceUrl&&<a href={detail.sourceUrl} target="_blank" rel="noopener noreferrer">查看原始来源</a>}
   <pre className="reference-body">{detail.body||'暂无正文'}</pre><h4>备注</h4><pre className="reference-body">{detail.notes||'暂无备注'}</pre>
   <p>{detail.group||'未分组'} · {detail.tags.map(t=>'#'+t).join(' ')}</p>
   {detail.kind==='video'&&<p className="reference-meta">视频未自动转写，AI 引用仅使用标题、正文和备注。</p>}
   <div className="reference-media">{detail.media.map((m,i)=><div key={m.id}>{m.mime.startsWith('video/')?<video src={referenceMediaUrl(m.id)} controls preload="metadata"/>:<img src={referenceMediaUrl(m.id)} alt={m.name}/>}<span>{m.name}</span><button className="btn btn-sm" onClick={()=>setPreview(i)}>{m.mime.startsWith('video/')?'播放预览':'放大预览'}</button></div>)}</div>
   <div className="reference-tasks">{detail.tasks.map(t=><div key={t.id}><strong>{states[t.state]} · {t.kind==='video'?'视频':`图片 ${t.position||detail.tasks.filter(task=>task.kind==='image').findIndex(task=>task.id===t.id)+1}`}</strong><p>{t.message}</p>{['queued','downloading','waiting'].includes(t.state)&&<button className="btn btn-sm" onClick={()=>void operation(()=>referenceTaskAction(t.id,'cancel'))}>取消下载</button>}{['failed','waiting','cancelled'].includes(t.state)&&<button className="btn btn-sm" onClick={()=>void operation(()=>referenceTaskAction(t.id,'retry'))}>重试下载</button>}</div>)}</div>
   {!detail.trashed&&<div className="reference-actions"><button className="btn btn-sm" onClick={()=>setEdit({...detail})}>编辑资料</button><button className="btn btn-sm" onClick={()=>upload.current?.click()}>上传图片 / 视频</button>{detail.kind==='video'&&<button className="btn btn-sm" disabled={busy} onClick={()=>void operation(()=>downloadReference(detail.id,'video',detail.sourceUrl))}>下载来源视频</button>}<button className="btn btn-primary btn-sm" onClick={()=>onQuote([detail])}>引用这份资料</button>{onBrandCreate&&<button className="btn btn-primary btn-sm" onClick={()=>onBrandCreate([detail])}>按品牌创作</button>}</div>}
   <input ref={upload} type="file" accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm" hidden onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void operation(()=>uploadReference(detail.id,f));}}/>
  </div></div>}
  {edit&&<div className="overlay"><form className="modal reference-detail" role="dialog" aria-modal="true" aria-label="编辑资料" onSubmit={e=>{e.preventDefault();void submit(detail?.id);}}>
   <h3>{detail?'编辑资料':'新建资料'}</h3>
   <label>标题<input className="field" aria-label="资料标题" required value={edit.title} onChange={e=>setEdit({...edit,title:e.target.value})}/></label>
   <label>类型<select className="field" value={edit.kind} onChange={e=>setEdit({...edit,kind:e.target.value as ReferenceItem['kind']})}>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
   <label>来源 URL<input className="field" aria-label="资料来源" value={edit.sourceUrl||''} onChange={e=>setEdit({...edit,sourceUrl:e.target.value})}/></label>
   <label>作者<input className="field" value={edit.author||''} onChange={e=>setEdit({...edit,author:e.target.value})}/></label>
   <label>正文<textarea className="field" aria-label="资料正文" value={edit.body||''} onChange={e=>setEdit({...edit,body:e.target.value})}/></label>
   <label>备注<textarea className="field" aria-label="资料备注" value={edit.notes||''} onChange={e=>setEdit({...edit,notes:e.target.value})}/></label>
   <div className="reference-form-row"><label>分组<input className="field" value={edit.group||''} onChange={e=>setEdit({...edit,group:e.target.value})}/></label><label>标签（逗号分隔）<input className="field" value={edit.tags?.join(',')||''} onChange={e=>setEdit({...edit,tags:e.target.value.split(/[,，]/).map(t=>t.trim()).filter(Boolean)})}/></label></div>
   {error&&<p role="alert" className="notice-error">{error}</p>}
   {duplicate&&duplicate!=='separate'&&<p>来源已收藏：<button type="button" className="btn btn-sm" onClick={()=>void submit(duplicate)}>更新已有资料</button><button type="button" className="btn btn-sm" onClick={()=>setDuplicate('separate')}>另存一份</button></p>}
   <div className="reference-actions"><button type="button" className="btn btn-sm" onClick={()=>{setEdit(null);setDuplicate(null);}}>取消</button><button className="btn btn-primary btn-sm" disabled={busy}>{busy?'保存中…':'保存资料'}</button></div>
  </form></div>}
  {pairing&&<div className="overlay"><div className="modal reference-detail" role="dialog" aria-modal="true" aria-label="采集插件配对"><h3>lumi 采集插件配对</h3><p>在 Chrome 扩展详情中复制扩展 ID。首版仅连接本机 lumi。</p><input className="field" aria-label="扩展 ID" value={extensionId} placeholder="32 位扩展 ID" onChange={e=>setExtensionId(e.target.value)}/><button className="btn btn-primary btn-sm" disabled={busy} onClick={()=>void operation(async()=>{const p=await pairReferenceExtension(extensionId.trim());setToken(p.token);setPairs(await fetchReferencePairs());})}>生成配对凭证</button>
   {token&&<div><p>仅展示本次凭证，请复制到插件设置；它仅能采集资料。</p><textarea className="field" aria-label="配对凭证" readOnly value={token}/><button className="btn btn-sm" onClick={()=>void navigator.clipboard.writeText(token)}>复制凭证</button></div>}
   {pairs.map(p=><p key={p.id}>{p.origin}<button className="btn btn-sm" onClick={()=>void operation(async()=>{await revokeReferencePair(p.id);setPairs(await fetchReferencePairs());setToken('');})}>撤销配对</button></p>)}
   {error&&<p className="notice-error" role="alert">{error}</p>}<button className="btn btn-sm" onClick={()=>{setPairing(false);setToken('');}}>关闭</button>
  </div></div>}
  {preview!==null&&detail&&<MediaLightbox files={files} initialIndex={preview} projectTitle={detail.title} mediaSource={referenceMediaUrl} onClose={()=>setPreview(null)}/>}
 </div>;
}

export function ReferencePicker({onPick,onClose}:{onPick:(items:ReferenceItem[])=>void;onClose:()=>void}) {
 return <div className="overlay"><div className="modal reference-picker-modal" role="dialog" aria-modal="true" aria-label="选择参考资料"><div className="reference-heading"><h3>选择参考资料</h3><button className="btn btn-sm" onClick={onClose}>关闭</button></div><ReferenceLibrary picker onQuote={onPick}/></div></div>;
}

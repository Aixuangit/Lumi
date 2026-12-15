import { useEffect, useRef, useState } from 'react';
import PageTitle from './PandaDecor';
import { ReferencePicker } from './ReferenceLibrary';
import { fetchReference, referenceMediaUrl } from '../lib/api';
import type { ReferenceItem } from '../lib/api';
import { fetchBrands, brandAssetUrl } from '../lib/brandApi';
import type { Brand, BrandChatImportInput } from '../lib/brandApi';
import './BrandStudio.css';

export default function BrandStudio({initialBrandId,initialReferences,onConsumed,onBrands,onStartChat}:{initialBrandId:string;initialReferences:string[];onConsumed:()=>void;onBrands:()=>void;onStartChat:(input:BrandChatImportInput)=>Promise<void>}) {
 const [brands,setBrands]=useState<Brand[]>([]);
 const [brandId,setBrandId]=useState(initialBrandId),[productId,setProductId]=useState(''),[accountId,setAccountId]=useState(''),[goal,setGoal]=useState(''),[references,setReferences]=useState<ReferenceItem[]>([]);
 const [picker,setPicker]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [assetIds,setAssetIds]=useState<string[]>([]),[excludedMedia,setExcludedMedia]=useState<string[]>([]);
 const operationId=useRef(crypto.randomUUID());
 const report=(e:unknown)=>setError(e instanceof Error?e.message:'导入失败，请重试');
 useEffect(()=>{void fetchBrands().then(setBrands).catch(report);},[]);
 useEffect(()=>{if(!initialReferences.length)return;let cancelled=false;void Promise.all(initialReferences.map(fetchReference)).then(items=>{if(cancelled)return;setReferences(items);onConsumed();}).catch(report);return()=>{cancelled=true;};},[initialReferences,onConsumed]);
 const chosenBrand=brands.find(b=>b.id===brandId);
 const pick=(items:ReferenceItem[])=>{setReferences(items);setExcludedMedia([]);setPicker(false);};
 const start=async()=>{setBusy(true);setError('');try{await onStartChat({brandId,productId,accountId,goal,referenceIds:references.map(r=>r.id),assetIds,referenceMediaIds:references.flatMap(r=>r.media.filter(m=>!excludedMedia.includes(m.id)).map(m=>m.id)),operationId:operationId.current});}catch(e){report(e);}finally{setBusy(false);}};
 return <div className="page-scroll brand-page"><PageTitle>品牌创作</PageTitle><p className="page-subtitle">导入品牌与参考资料，在新对话中继续创作</p>
 <div className="brand-toolbar"><button className="btn" onClick={onBrands}>管理品牌资料</button></div>
 {error&&<p role="alert" className="notice-error">{error}</p>}
 <section className="card brand-editor"><h3>选择品牌和参考资料</h3><div className="brand-fields"><label>品牌<select className="field" aria-label="创作品牌" value={brandId} onChange={e=>{setBrandId(e.target.value);setProductId('');setAccountId('');setAssetIds([]);}}><option value="">选择品牌</option>{brands.filter(b=>!b.archived||b.id===initialBrandId).map(b=><option key={b.id} value={b.id} disabled={b.archived}>{b.name}{b.archived?'（已归档）':''}</option>)}</select></label><label>本次产品（可选）<select className="field" aria-label="创作产品" value={productId} onChange={e=>setProductId(e.target.value)}><option value="">不指定产品（按品牌创作）</option>{chosenBrand?.products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label>账号与画像（可选）<select className="field" aria-label="创作账号" value={accountId} onChange={e=>setAccountId(e.target.value)}><option value="">不指定账号（使用品牌风格）</option>{chosenBrand?.accounts.filter(a=>a.platform==='xiaohongshu').map(a=><option key={a.id} value={a.id}>{a.name} · {a.persona||'无画像'}</option>)}</select></label></div>
 <p className="brand-muted">产品和账号可留空，直接按品牌信息和参考资料复刻内容；选择后会加入对应产品信息或账号画像。</p>
 {chosenBrand&&<p className="brand-muted">{chosenBrand.description||'待补充品牌介绍'} · 面向 {chosenBrand.audience||'待补充目标人群'} · 资料版本 {chosenBrand.version}</p>}
 <details className="brand-source"><summary>品牌图片（可选） · 已选 {assetIds.length} 张</summary><p className="brand-muted">只关联本次勾选的图片。原文件共享存储，历史对话保留所选版本。</p><div className="brand-assets">{chosenBrand?.assets.filter(a=>!a.archived).map(a=><label className="brand-asset-choice" key={a.id}><img loading="lazy" src={brandAssetUrl(a.id,true)} alt={a.name}/><span><input type="checkbox" aria-label={`选择品牌图片 ${a.name}`} checked={assetIds.includes(a.id)} onChange={e=>setAssetIds(items=>e.target.checked?[...items,a.id]:items.filter(id=>id!==a.id))}/>{a.name}</span></label>)}</div></details>
 <label>本次创作目标（可选）<textarea className="field" aria-label="创作目标" placeholder="例如：用参考中的教程结构，为新品写一篇面向上班族的使用教程" value={goal} onChange={e=>setGoal(e.target.value)}/></label>
 <div className="brand-toolbar"><button className="btn" onClick={()=>setPicker(true)}>选择参考资料</button><span>已选 {references.length} 份资料 · {references.reduce((n,r)=>n+r.media.length,0)} 个本地素材</span></div>
 {references.map(r=><details key={r.id} className="brand-source"><summary>{r.title} · 已下载 {r.media.filter(m=>m.mime.startsWith('image/')).length} 张图片</summary><p>{r.author}</p><pre>{r.body||'暂无正文，请补充资料'}</pre><p>{r.notes}</p>{r.sourceUrl&&<a href={r.sourceUrl} target="_blank" rel="noopener noreferrer">查看来源</a>}{r.tasks.some(t=>t.state!=='completed'&&t.kind==='image')&&<p className="brand-muted">有图片尚未下载完成。请到资料库重试或上传；已下载的素材会完整导入，尚未下载的媒体会保留状态。</p>}</details>)}
 <fieldset><legend>本次参考素材 · 已选 {references.reduce((n,r)=>n+r.media.filter(m=>!excludedMedia.includes(m.id)).length,0)} 个</legend>{references.flatMap(r=>r.media).map(m=><label key={m.id}><input type="checkbox" checked={!excludedMedia.includes(m.id)} onChange={e=>setExcludedMedia(items=>e.target.checked?items.filter(id=>id!==m.id):[...items,m.id])}/>{m.name} <a href={referenceMediaUrl(m.id)} target="_blank" rel="noopener noreferrer">预览</a></label>)}</fieldset>
 <p className="brand-muted">品牌文字与参考正文保存为版本快照，仅关联所选图片，不为新对话复制原图。带入后，在对话中输入创作要求。</p>
 <button className="btn btn-primary" disabled={busy||!brandId||!references.length||chosenBrand?.archived} onClick={()=>void start()}>{busy?'正在导入资料…':'导入资料并开始新对话'}</button></section>
 {picker&&<ReferencePicker onPick={pick} onClose={()=>setPicker(false)}/>}
 </div>;
}

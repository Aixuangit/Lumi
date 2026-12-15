import { useEffect, useState, useRef } from 'react';
import PageTitle from './PandaDecor';
import LibraryDropZone, { readLibraryFile } from './LibraryDropZone';
import MediaLightbox from './MediaLightbox';
import { fetchPersonas, fetchAccounts } from '../lib/api';
import type { PersonaItem, AccountItem } from '../lib/api';
import { fetchBrands, fetchMaterialStorage, archiveBrand, saveBrand, uploadBrandAsset, editBrandAsset, brandAssetUrl, newBrand, newProduct, newAccount } from '../lib/brandApi';
import type { Brand, BrandProduct } from '../lib/brandApi';
import './BrandStudio.css';
const brandFields: [keyof Brand,string][]=[['name','品牌名称'],['description','品牌介绍'],['positioning','品牌定位'],['audience','目标人群'],['voice','表达风格'],['colors','视觉颜色与设计说明'],['tags','常用标签（逗号分隔）'],['restrictions','禁止使用的说法']];
const productFields: [keyof BrandProduct,string][]=[['name','产品名称'],['specification','规格'],['sellingPoints','产品卖点'],['price','价格'],['scenarios','使用场景'],['allowedClaims','允许宣传的信息与依据']];
const roles:Record<string,string>={logo:'Logo',product:'商品实拍',packaging:'包装图',visual:'视觉参考'};
interface BrandsProps { onCreate:()=>void; initialBrandId:string; newBrandRequest:number; onNewBrandConsumed:()=>void; defaultBrandId:string; onSaved:()=>Promise<void>; registerGuard:(guard:(()=>Promise<boolean>)|null)=>void }
export default function BrandsPage({onCreate,initialBrandId,newBrandRequest,onNewBrandConsumed,defaultBrandId,onSaved,registerGuard}:BrandsProps) {
 const [switchDialog,setSwitchDialog]=useState(false);
 const [storage,setStorage]=useState<{objects:number;originalBytes:number;legacyAliases:number}|null>(null);
 useEffect(()=>{void fetchMaterialStorage().then(setStorage).catch(()=>{});},[]);
 const switchResolve=useRef<((allow:boolean)=>void)|null>(null);
 const currentRef=useRef<{form:Brand|null;dirty:boolean;busy:boolean}>({form:null,dirty:false,busy:false});
 const [brands,setBrands]=useState<Brand[]>([]),[form,setForm]=useState<Brand|null>(null),[personas,setPersonas]=useState<PersonaItem[]>([]),[accounts,setAccounts]=useState<AccountItem[]>([]);
 const [assetEdit,setAssetEdit]=useState<{id:string;name:string;role:string}|null>(null),[preview,setPreview]=useState<number|null>(null);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[dirty,setDirty]=useState(false),[name,setName]=useState(''),[role,setRole]=useState('visual'),[replace,setReplace]=useState('');
 const load=async()=>{const list=await fetchBrands();setBrands(list);return list;};
 currentRef.current={form,dirty,busy};
 useEffect(()=>{registerGuard(async()=>{
   if(currentRef.current.busy)return false;
   if(!currentRef.current.dirty)return true;
   setSwitchDialog(true);return new Promise<boolean>(resolve=>{switchResolve.current=resolve;});
 });return()=>registerGuard(null);},[registerGuard]);
 const finishSwitch=(allow:boolean)=>{setSwitchDialog(false);switchResolve.current?.(allow);switchResolve.current=null;};
 useEffect(()=>{if(newBrandRequest){setForm(newBrand());onNewBrandConsumed();}},[newBrandRequest,onNewBrandConsumed]);
 useEffect(()=>{void load().then(list=>{if(!currentRef.current.form)setForm(list.find(b=>b.id===initialBrandId)||null);}).catch(e=>setError(String(e)));void fetchPersonas().then(setPersonas).catch(()=>{});void fetchAccounts().then(setAccounts).catch(()=>{});},[initialBrandId]);
 useEffect(()=>{const warn=(e:BeforeUnloadEvent)=>{if(dirty)e.preventDefault();};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);},[dirty]);
 const folderAssets=form?.assets.filter(a=>!a.archived&&a.source==='folder')||[];
 const save=async()=>{if(!form)return;const saved=await saveBrand(form);setForm(saved);setDirty(false);await load();await onSaved();};
 const change=(f:Brand)=>{setForm(f);setDirty(true);};
 const select=(b:Brand)=>{if(dirty&&!window.confirm('切换品牌将放弃尚未保存的表单内容。'))return;setForm(structuredClone(b));setDirty(false);setError('');setReplace('');setPreview(null);setAssetEdit(null);};
 const run=async(fn:()=>Promise<void>)=>{setBusy(true);setError('');try{await fn();}catch(e){setError(e instanceof Error?e.message:'操作失败');}finally{setBusy(false);}};
 const importProducts=async(files:File[])=>{if(!form||!files.length)return;
   await run(async()=>{let current=form;const failures:string[]=[];let count=0;
     for(const file of files){try{const item=await readLibraryFile(file);
       if(item.text){if(item.body.length>20000)throw new Error('产品文档最多 2 万字');current=await saveBrand({...current,products:[...current.products,{...newProduct(),name:item.title,sellingPoints:item.body}]});}
       else{if(!current.id||dirty&&count===0)current=await saveBrand(current);current=await uploadBrandAsset(current.id,file,file.name,'product');}
       count++;setForm(current);setDirty(false);
     }catch(e){failures.push(`${file.name}：${e instanceof Error?e.message:'导入失败'}`);}}
     await load();await onSaved();setError(failures.length?`已导入 ${count} 个文件；${failures.join('；')}`:'');
   });
 };
 return <div className="page-scroll brand-page"><PageTitle>品牌与产品库</PageTitle><p className="page-subtitle">把品牌事实和自己的素材保存好，让每篇创作都有依据。保存资料不会调用 AI。</p>
 <div className="brand-toolbar"><button className="btn btn-primary" onClick={()=>select(newBrand())}>＋ 新建品牌</button><button className="btn" onClick={onCreate}>进入品牌创作工作台</button></div>
 {storage&&<p className="brand-muted">资料存储：{storage.objects} 个共享原文件 · {(storage.originalBytes/1024/1024).toFixed(1)} MB。对话引用原文件，保留历史版本。</p>}
 {error&&<p role="alert" className="notice-error">{error}</p>}
 <div className="brand-layout"><aside className="brand-list">{brands.map(b=><button key={b.id} className={`brand-item ${form?.id===b.id?'active':''}`} onClick={()=>select(b)}><strong>{b.name}{b.archived?'（已归档）':''}</strong><small>{b.products.length} 个产品 · {b.accounts.length} 个账号</small><small>资料版本 {b.version}</small></button>)}{!brands.length&&<p>先建立你的第一个品牌。</p>}</aside>
 {form?<section className="card brand-editor"><form onSubmit={e=>{e.preventDefault();void run(save);}}><fieldset disabled={busy||form.archived}>
 <h3>产品库</h3><LibraryDropZone label="把产品文档或图片拖到这里" busy={busy||!!form.archived} onFiles={files=>void importProducts(files)}/><p className="brand-muted">文档保存为产品资料，图片保存为产品素材。在对话中点击“产品库”选择后使用。</p><div className="brand-assets">{form.assets.filter(a=>!a.archived&&a.source!=='folder').map(a=><div key={a.id}><img loading="lazy" src={brandAssetUrl(a.id,true)} alt={a.name}/><strong>{a.name}</strong></div>)}</div><p className="brand-muted">一次创作明确选择一个产品；价格和宣传信息以这里填写的事实为依据。</p>
 {form.products.map((p,index)=><fieldset key={p.id}><legend>产品 {index+1}</legend><div className="brand-fields">{productFields.map(([key,label])=><label key={key}>{label}<textarea className="field" aria-label={`产品 ${index+1} ${label}`} value={p[key]} onChange={e=>change({...form,products:form.products.map(it=>it.id===p.id?{...it,[key]:e.target.value}:it)})}/></label>)}</div><button type="button" className="btn btn-sm" onClick={()=>change({...form,products:form.products.filter(it=>it.id!==p.id)})}>移除产品</button></fieldset>)}
 <button type="button" className="btn btn-sm" onClick={()=>change({...form,products:[...form.products,newProduct()]})}>＋ 添加产品</button>
 <details open={!form.id}><summary>品牌资料</summary><h3>{form.id?'编辑品牌':'新建品牌'}</h3><div className="brand-fields">{brandFields.map(([key,label])=><label key={key}>{label}{key==='name'?<input className="field" required aria-label={label} value={String(form[key])} onChange={e=>change({...form,[key]:e.target.value})}/>:<textarea className="field" aria-label={label} value={String(form[key])} onChange={e=>change({...form,[key]:e.target.value})}/>}</label>)}</div>
 </details><details><summary>高级设置：引用本地文件夹</summary><label>本地素材文件夹<input className="field" aria-label="本地素材文件夹" placeholder="/Users/你的用户名/品牌素材 或 ~/Pictures/品牌素材" value={form.assetFolder||''} onChange={e=>change({...form,assetFolder:e.target.value})}/></label><p className="brand-muted">直接引用运行 Lumi 的电脑上的文件夹，包含子文件夹中的 PNG、JPEG、WebP。保存路径后无需上传；文件增删后刷新素材即可。留空可取消引用。</p>
 <section className="brand-folder-panel" aria-label="本地素材预览">
 <div className="brand-toolbar"><button type="submit" className="btn btn-primary" disabled={busy}>{busy?'读取中…':'保存并读取素材'}</button><button type="button" className="btn" disabled={busy||dirty||!form.id} onClick={()=>void run(async()=>{const list=await load();setForm(list.find(b=>b.id===form.id)||null);})}>刷新素材</button></div>
 {dirty?<p className="brand-muted">保存品牌资料后，将读取并显示该文件夹中的图片。</p>:form.assetFolderError?<p role="alert" className="notice-error">{form.assetFolderError}</p>:form.assetFolder?<><p role="status">已连接文件夹 · {folderAssets.length} 张图片</p>{!folderAssets.length&&<p className="brand-muted">未找到 PNG、JPEG、WebP 图片，请检查文件夹内容后刷新。</p>}</>:<p className="brand-muted">填写文件夹路径后点击“保存并读取素材”。</p>}
 <p className="brand-muted">调用方式：进入对话，点击输入框下方的“产品库”，选择图片并添加到本轮消息；也可在品牌创作工作台的配图方案中选用。</p>
 {!!folderAssets.length&&<div className="brand-assets">{folderAssets.map(a=><div key={a.id}><button type="button" className="btn" onClick={()=>setPreview(form.assets.filter(it=>!it.archived).findIndex(it=>it.id===a.id))}><img loading="lazy" src={brandAssetUrl(a.id,true)+(a.modified?`&v=${a.modified}`:'')} alt={a.name}/></button><strong>{a.name}</strong></div>)}</div>}
 </section></details>
 <h3>关联账号与画像</h3><p className="brand-muted">账号名称用于区分创作语气。现有登录态仍由账号页管理；此处不会创建或切换平台登录。</p>
 {form.accounts.map((a,index)=><fieldset key={a.id}><legend>账号 {index+1}</legend><div className="brand-fields"><label>账号名称<input className="field" aria-label={`账号 ${index+1} 名称`} value={a.name} onChange={e=>change({...form,accounts:form.accounts.map(it=>it.id===a.id?{...it,name:e.target.value}:it)})}/></label><label>发布平台<select className="field" value={a.platform} onChange={e=>change({...form,accounts:form.accounts.map(it=>it.id===a.id?{...it,platform:e.target.value}:it)})}><option value="xiaohongshu">小红书</option>{accounts.filter(it=>it.platform!=='xiaohongshu').map(it=><option key={it.platform} value={it.platform}>{it.name}</option>)}</select></label><label>账号画像<select className="field" value={a.persona} onChange={e=>change({...form,accounts:form.accounts.map(it=>it.id===a.id?{...it,persona:e.target.value}:it)})}><option value="">不关联画像</option>{a.persona&&!personas.some(p=>p.name===a.persona)&&<option value={a.persona}>{a.persona}（已缺失）</option>}{personas.map(p=><option key={p.name} value={p.name}>{p.name}</option>)}</select></label></div><button type="button" className="btn btn-sm" onClick={()=>change({...form,accounts:form.accounts.filter(it=>it.id!==a.id)})}>移除关联</button></fieldset>)}
 <button type="button" className="btn btn-sm" onClick={()=>change({...form,accounts:[...form.accounts,newAccount()]})}>＋ 关联账号</button>
 <div className="brand-toolbar"><button className="btn btn-primary" disabled={busy}>{busy?'保存中…':'保存品牌资料'}</button><span className="brand-muted">{dirty?'有未保存的修改':`已保存 · 版本 ${form.version}`}</span></div>
 </fieldset></form><div className="brand-toolbar">
 {form.id&&form.id!==defaultBrandId&&<button className="btn" disabled={busy||dirty} onClick={()=>void run(async()=>{setForm(await archiveBrand(form,!form.archived));await load();await onSaved();})}>{form.archived?'恢复品牌':'归档品牌'}</button>}
 {form.archived&&<span>品牌已归档，资料只读</span>}
 </div><h3>品牌素材</h3>{form.assetFolderError&&<p role="alert" className="notice-error">{form.assetFolderError}</p>}<p className="brand-muted">支持 PNG、JPEG、WebP，单张不超过 50MB。替换素材会保留旧版本，已有创作使用自己的快照。</p>
 {!form.id||dirty||form.archived?<p>请先保存品牌表单，再上传或替换素材。</p>:<><div className="brand-toolbar"><button className="btn btn-sm" disabled={busy} onClick={()=>void run(async()=>{const list=await load();setForm(list.find(b=>b.id===form.id)||null);})}>刷新素材</button><input className="field" placeholder="素材名称（可选）" aria-label="素材名称" value={name} onChange={e=>setName(e.target.value)}/><select className="field" aria-label="素材用途" value={role} onChange={e=>setRole(e.target.value)}>{Object.entries(roles).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select><select className="field" aria-label="替换素材" value={replace} onChange={e=>setReplace(e.target.value)}><option value="">上传新素材</option>{form.assets.filter(a=>!a.archived&&a.source!=='folder').map(a=><option key={a.id} value={a.id}>替换 {a.name}</option>)}</select><label className="btn btn-sm">{busy?'上传中…':'选择图片上传'}<input hidden type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void run(async()=>{const saved=await uploadBrandAsset(form.id,file,name,role,replace);setForm(saved);setName('');setReplace('');await load();});}}/></label></div>
 <div className="brand-assets">{form.assets.filter(a=>!a.archived).map(a=><div key={a.id}><img src={brandAssetUrl(a.id,true)+(a.modified?`&v=${a.modified}`:'')} alt={a.name}/><button className="btn btn-sm" onClick={()=>setPreview(form.assets.filter(it=>!it.archived).findIndex(it=>it.id===a.id))}>放大预览</button><strong>{a.name}</strong><small>{roles[a.role]} · {a.source==='folder'?'本地文件夹':`版本 ${a.version}`}</small>{a.source!=='folder'&&<button className="btn btn-sm" disabled={busy} onClick={()=>setAssetEdit({id:a.id,name:a.name,role:a.role})}>编辑名称与用途</button>}</div>)}</div></>}
 </section>:<div className="empty-state"><h3>选择或新建一个品牌</h3><p>品牌事实、账号画像与参考资料各自保存，在创作时组合使用。</p></div>}</div>
 {switchDialog&&<div className="overlay"><div className="modal" role="dialog" aria-modal="true" aria-label="未保存品牌修改"><h3>品牌资料有未保存的修改</h3><p>保存后切换，或放弃本次修改。</p>
 <button className="btn" disabled={busy} onClick={()=>finishSwitch(false)}>取消切换</button>
 <button className="btn" disabled={busy} onClick={()=>finishSwitch(true)}>放弃并切换</button>
 <button className="btn btn-primary" disabled={busy} onClick={()=>void run(async()=>{const value=currentRef.current.form;if(!value)return;const saved=await saveBrand(value);setForm(saved);setDirty(false);await onSaved();finishSwitch(true);})}>保存并切换</button>
 </div></div>}
 {assetEdit&&<div className="overlay"><div className="modal" role="dialog" aria-modal="true" aria-label="编辑品牌素材"><h3>编辑素材名称与用途</h3><label>名称<input className="field" value={assetEdit.name} onChange={e=>setAssetEdit({...assetEdit,name:e.target.value})}/></label><label>用途<select className="field" value={assetEdit.role} onChange={e=>setAssetEdit({...assetEdit,role:e.target.value})}>{Object.entries(roles).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><button className="btn" onClick={()=>setAssetEdit(null)}>取消</button><button className="btn btn-primary" disabled={busy} onClick={()=>void run(async()=>{setForm(await editBrandAsset(assetEdit.id,assetEdit.name,assetEdit.role));setAssetEdit(null);await load();})}>保存素材信息</button></div></div>}
 {preview!==null&&form&&<MediaLightbox files={form.assets.filter(a=>!a.archived).map(a=>({type:'file',kind:'image',path:a.id,name:a.name}))} projectTitle={form.name} initialIndex={preview} mediaSource={brandAssetUrl} onClose={()=>setPreview(null)}/>}
 </div>;
}

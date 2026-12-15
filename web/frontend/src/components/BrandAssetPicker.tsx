import { useEffect, useState } from 'react';
import { brandAssetUrl, fetchBrands, attachBrandMaterials } from '../lib/brandApi';
import type { Brand } from '../lib/brandApi';
import type { UploadedFile } from '../lib/api';
import './BrandStudio.css';

export default function BrandAssetPicker({ brandId, sessionId, onClose, onPick, onBusyChange }: {
  brandId?: string; sessionId: string; onClose: () => void;
  onPick: (files: UploadedFile[]) => void; onBusyChange: (busy: boolean) => void;
}) {
  const [brand, setBrand] = useState<Brand>();
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    fetchBrands().then(items => {
      if (cancelled) return;
      const item = items.find(b => b.id === brandId);
      if (!item) throw new Error('未找到当前品牌，请重新选择品牌。');
      setBrand(item);
    }).catch(e => { if (!cancelled) setError(e.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [brandId]);
  const assets = brand?.assets.filter(a => !a.archived) || [];
  const products = brand?.products || [];
  const add = async () => {
    setBusy(true); onBusyChange(true); setError('');
    try {
      const saved = await attachBrandMaterials(sessionId, selected.filter(id=>!id.startsWith('product:')),
        selected.filter(id=>id.startsWith('product:')).map(id=>id.slice(8)), brandId);
      onPick(saved.files);
    } catch (e) { setError(e instanceof Error ? e.message : '添加品牌素材失败'); }
    finally { setBusy(false); onBusyChange(false); }
  };
  return <div className="overlay"><section className="modal brand-asset-picker" role="dialog" aria-modal="true" aria-label="选择产品资料">
    <h3>{brand?.name || '当前品牌'} · 产品库</h3>
    <p className="brand-muted">选择产品文档或图片添加到本轮消息，再输入创作要求并发送。所选资料固定版本，原文件共享存储。</p>
    {error && <p role="alert" className="notice-error">{error}</p>}
    {brand?.assetFolderError && <p role="alert" className="notice-error">{brand.assetFolderError}。请在品牌页检查路径并刷新素材。</p>}
    {loading ? <p role="status">正在读取素材…</p> : !assets.length && !products.length && !error ? <p>产品库为空，请先到品牌与产品库拖入文档或图片。</p> : null}
    <div className="brand-assets">{products.map(p => <label className="brand-asset-choice" key={p.id}><strong>📄 {p.name}</strong><p className="brand-muted">{p.sellingPoints.slice(0,100)}</p><span><input type="checkbox" checked={selected.includes('product:'+p.id)} disabled={busy} onChange={e=>setSelected(items=>e.target.checked?[...items,'product:'+p.id]:items.filter(id=>id!=='product:'+p.id))}/>产品文档</span></label>)}{assets.map(a => <label className="brand-asset-choice" key={a.id}>
      <img loading="lazy" src={brandAssetUrl(a.id,true)+(a.modified?`&v=${a.modified}`:'')} alt={a.name}/>
      <span><input type="checkbox" checked={selected.includes(a.id)} disabled={busy} onChange={e => setSelected(items => e.target.checked ? [...items,a.id] : items.filter(id => id !== a.id))}/>{a.name}</span>
      <small>{a.source === 'folder' ? '本地文件夹' : '已上传'}</small>
    </label>)}</div>
    <div className="brand-toolbar"><button className="btn" disabled={busy} onClick={onClose}>取消</button><button className="btn btn-primary" disabled={loading || busy || !selected.length} onClick={() => void add()}>{busy ? '添加中…' : `添加到本轮消息${selected.length ? `（${selected.length}）` : ''}`}</button></div>
  </section></div>;
}

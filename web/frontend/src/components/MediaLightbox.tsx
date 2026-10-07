import { useEffect, useState } from 'react';
import { mediaUrl } from '../lib/api';
import type { OutputNode } from '../lib/api';
import './PublishImport.css';

export default function MediaLightbox({ files, initialIndex, projectTitle, onClose, mediaSource = mediaUrl }: {
  files: OutputNode[]; initialIndex: number; projectTitle: string; onClose: () => void; mediaSource?: (path: string) => string;
}) {
  const [index, setIndex] = useState(initialIndex);
  const [zoom, setZoom] = useState(1);
  const change = (delta: number) => { setIndex(i => (i + delta + files.length) % files.length); setZoom(1); };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); setIndex(i => (i - 1 + files.length) % files.length); setZoom(1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); setIndex(i => (i + 1) % files.length); setZoom(1); }
    };
    document.addEventListener('keydown', handler, true);
    return () => document.removeEventListener('keydown', handler, true);
  }, [files.length, onClose]);
  const file = files[index];
  if (!file) return null;
  const sameProject = mediaSource !== mediaUrl || files.every(f => f.path.split('/')[0] === file.path.split('/')[0]);
  const heading = sameProject ? projectTitle || file.path.split('/')[0] : file.path.split('/')[0];
  return <div className="media-lightbox" role="dialog" aria-modal="true" aria-label="素材放大预览" onClick={onClose}>
    <div className="media-lightbox-panel" onClick={e => e.stopPropagation()}>
      <header><div><strong>{heading}</strong><div>{file.name} · {index + 1}/{files.length}</div></div>
        <button className="btn btn-sm" onClick={onClose}>关闭预览</button></header>
      <div className="media-lightbox-stage">
        {file.kind === 'video' ? <video key={file.path} src={mediaSource(file.path)} controls />
          : <img src={mediaSource(file.path)} alt={file.name} style={{ width: `${zoom * 100}%`, maxWidth: 'none' }} />}
      </div>
      <footer><button className="btn btn-sm" disabled={files.length < 2} onClick={() => change(-1)}>上一张</button>
        {file.kind !== 'video' && <><button className="btn btn-sm" onClick={() => setZoom(z => Math.max(.5, z - .25))}>缩小</button>
          <button className="btn btn-sm" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}% · 重置</button>
          <button className="btn btn-sm" onClick={() => setZoom(z => Math.min(4, z + .25))}>放大</button></>}
        <button className="btn btn-sm" disabled={files.length < 2} onClick={() => change(1)}>下一张</button></footer>
    </div>
  </div>;
}

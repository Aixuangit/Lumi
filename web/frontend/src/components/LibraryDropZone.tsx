import { useRef, useState } from 'react';
import './LibraryDropZone.css';
export default function LibraryDropZone({label, busy, onFiles}: {label:string; busy:boolean; onFiles:(files:File[])=>void}) {
 const input=useRef<HTMLInputElement>(null);
 const [over,setOver]=useState(false);
 return <div className={`library-drop-zone ${over?'is-over':''}`} aria-label={label} onDragOver={e=>{e.preventDefault();if(!busy)setOver(true);}} onDragLeave={()=>setOver(false)} onDrop={e=>{e.preventDefault();e.stopPropagation();setOver(false);if(!busy)onFiles(Array.from(e.dataTransfer.files));}}>
  <strong>{busy?'正在导入…':label}</strong><p>支持 Markdown、TXT 和 PNG / JPEG / WebP 图片，可一次拖入多个文件。</p>
  <button type="button" className="btn btn-sm" disabled={busy} onClick={()=>input.current?.click()}>选择文件</button>
  <input ref={input} hidden type="file" multiple accept=".md,.markdown,.txt,image/png,image/jpeg,image/webp" onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value='';if(files.length)onFiles(files);}}/>
 </div>;
}
export async function readLibraryFile(file:File) {
 const text=/\.(md|markdown|txt)$/i.test(file.name);
 if(!text&&!/\.(png|jpe?g|webp)$/i.test(file.name))throw new Error('仅支持 Markdown、TXT、PNG、JPEG、WebP');
 if(file.size>(text?2:50)*1024*1024)throw new Error(text?'文档超过 2MB':'图片超过 50MB');
 return {text,body:text?await file.text():'',title:file.name.replace(/\.[^.]+$/,'')};
}

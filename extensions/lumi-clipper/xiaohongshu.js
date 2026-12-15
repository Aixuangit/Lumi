/* Single-note reader. Runs only after an explicit capture action. */
(function(scope){
 const hosts=new Set(['www.xiaohongshu.com','xiaohongshu.com','xhslink.cn','www.xhslink.cn','xhslink.com','www.xhslink.com']);
 const unwrap=v=>{for(let i=0;i<4&&v&&typeof v==='object';i++){const key=['value','_value','_rawValue'].find(k=>Object.prototype.hasOwnProperty.call(v,k));if(!key)break;v=v[key]}return v};
 const noteId=url=>{try{const u=new URL(url);return u.pathname.match(/\/(?:explore|search_result|discovery\/item|user\/profile\/[0-9a-f]{24})\/([^/?#]+)/)?.[1]||u.searchParams.get('noteId')||u.searchParams.get('note_id')||''}catch{return ''}};
 const isLink=url=>{try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&(!u.port||u.port==='443')&&hosts.has(u.hostname)&&(Boolean(noteId(url))||/xhslink\.(cn|com)$/.test(u.hostname))}catch{return false}};
 const http=u=>{if(typeof u!=='string')return '';if(u.startsWith('//'))u='https:'+u;try{const p=new URL(u);return ['http:','https:'].includes(p.protocol)&&!p.username&&!p.password?u:''}catch{return ''}};
 function fromState(state,id,sourceUrl){
  state=unwrap(state);const map=unwrap(unwrap(state?.note)?.noteDetailMap);
  const item=unwrap(map?.[id]);let note=unwrap(item?.note);
  if(!note&&map)for(const entry of Object.values(map)){const n=unwrap(unwrap(entry)?.note);if(String(n?.noteId||n?.note_id||'')===id){note=n;break}}
  if(!note){const n=unwrap(unwrap(unwrap(state?.noteData)?.data)?.noteData);if(String(n?.noteId||n?.note_id||'')===id)note=n}
  if(!note)return null;
  const actual=String(note.noteId||note.note_id||id);if(actual!==id)return null;
  let missingImage=false;const images=[];for(const image of unwrap(note.imageList||note.image_list)||[]){const im=unwrap(image);const info=unwrap(im.infoList||im.info_list)||[];const u=http(im.urlDefault||im.url_default||im.url||im.urlPre||info.find(x=>x.imageScene==='WB_DFT')?.url||info.find(x=>x.url)?.url);if(!u)missingImage=true;else if(!images.includes(u))images.push(u)}
  const user=unwrap(note.user)||{};const title=String(note.title||'').trim(),body=String(note.desc||note.description||'').replace(/#([^#\n]+)\[话题\]#/g,'#$1').trim();
  if(!title&&!body&&!images.length)return null;
  return {title:title||body.split('\n')[0].slice(0,100)||'小红书图文',body,author:String(user.nickname||user.nickName||''),tags:[...new Set((unwrap(note.tagList||note.tag_list)||[]).map(t=>t.name).filter(Boolean))],images,sourceUrl,platform:'xiaohongshu',noteId:id,captureStatus:images.length&&!missingImage?'complete':'partial',imageOrder:images.map((_,i)=>i+1),kind:note.type==='video'?'video':'webpage',videoCandidates:[]};
 }
 function parseState(html){
  if(html.length>10*1024*1024)throw Error('笔记页面超过读取上限');
  const marker='window.__INITIAL_STATE__',pos=html.indexOf(marker);if(pos<0)return null;
  const match=/^\s*=\s*/.exec(html.slice(pos+marker.length));if(!match)return null;
  const start=pos+marker.length+match[0].length;if(html[start]!=='{')return null;
  let depth=0,quoted=false,escape=false,out='';
  for(let i=start;i<html.length;i++){const c=html[i];if(quoted){out+=c;if(escape)escape=false;else if(c==='\\')escape=true;else if(c==='"')quoted=false;continue}if(c==='"'){quoted=true;out+=c;continue}const token=/^(?:undefined|-?Infinity|NaN)\b/.exec(html.slice(i));if(token&&!/[\w$]/.test(html[i-1]||'')){out+='null';i+=token[0].length-1;continue}out+=c;if(c==='{')depth++;if(c==='}'&&!--depth){try{return JSON.parse(out)}catch{return null}}}return null;
 }
 function fromDOM(id,url,doc=document){
  if(noteId(url)!==id)return null;
  const roots=Array.from(doc.querySelectorAll('.note-container,.note-detail')).filter(n=>n.getClientRects().length&&n.querySelector('#detail-desc,.note-text,.desc'));if(roots.length!==1)return null;const root=roots[0];
  const text=root.querySelector('#detail-desc,.note-text,.desc');const title=root.querySelector('#detail-title,.title')?.textContent?.trim()||'';
  if(!text)return null;
  const body=(text.innerText||text.textContent||'').trim();const slider=root.querySelector('.note-slider,.media-container');
  const images=slider?[...new Set(Array.from(slider.querySelectorAll('img')).map(i=>http(i.currentSrc||i.src||i.getAttribute('data-src'))).filter(Boolean))]:[];
  if(!body&&!title)return null;
  return {title:title||body.split('\n')[0].slice(0,100)||'小红书图文',body,author:root.querySelector('.author .username,.author-wrapper .username')?.textContent?.trim()||'',tags:[],images,sourceUrl:url,platform:'xiaohongshu',noteId:id,captureStatus:'partial',imageOrder:images.map((_,i)=>i+1),kind:'webpage',videoCandidates:[]};
 }
 async function capture({targetUrl=location.href,htmlOnly=false,timeout=15000}={}){
  if(!isLink(targetUrl))throw Error('不是支持的小红书笔记链接');const target=new URL(targetUrl);let id=noteId(targetUrl);
  if(id&&noteId(location.href)===id){const n=fromState(scope.__INITIAL_STATE__,id,location.href);if(n)return n}
  if(htmlOnly||noteId(location.href)!==id){
   if(target.origin!==location.origin)throw Error('目标链接需要打开详情页读取');
   const response=await fetch(target.href,{credentials:'include',signal:AbortSignal.timeout(10000)});if(!response.ok)throw Error('笔记页面读取失败：HTTP '+response.status);
   if(!hosts.has(new URL(response.url).hostname))throw Error('笔记跳转到非小红书页面');
   const n=fromState(parseState(await response.text()),id,response.url);if(n)return n;
   throw Error('目标页面未返回完整笔记，请打开详情页读取');
  }
  const end=Date.now()+timeout;let dom=null;
  while(Date.now()<end){if(noteId(location.href)!==id)throw Error('页面已切换，请重新采集');const n=fromState(scope.__INITIAL_STATE__,id,location.href);if(n)return n;dom=fromDOM(id,location.href);await new Promise(r=>setTimeout(r,250))}
  const text=document.body?.innerText||'';
  if(/安全验证|完成验证|拖动滑块|登录后查看|扫码登录后/.test(text))throw Error('小红书要求登录或验证，请在详情页完成后重试');
  if(/笔记不存在|内容已删除|无法查看/.test(text))throw Error('笔记已删除或无法查看');
  if(dom)return dom;
  throw Error('15 秒内未读到笔记正文和图片，请打开详情页检查后重试');
 }
 scope.lumiXhs={fromState,parseState,fromDOM,capture,noteId,isLink,hosts};
})(globalThis);

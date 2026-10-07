// Runs only after an explicit toolbar or context-menu action.
function extractPage() {
 const meta=n=>document.querySelector(`meta[property="${n}"],meta[name="${n}"]`)?.content||'';
 const platform=/(^|\.)xiaohongshu\.com$/.test(location.hostname)?'xiaohongshu':/(^|\.)douyin\.com$/.test(location.hostname)?'douyin':'';
 const url=new URL(location.href);const currentId=url.searchParams.get('modal_id')||url.searchParams.get('aweme_id')||location.pathname.split('/').filter(Boolean).at(-1);
 const blocks=Array.from(document.querySelectorAll('[data-e2e="feed-active-video"],[data-e2e="player-container"]'));
 const active=blocks.find(n=>[n.getAttribute('data-e2e-vid'),n.getAttribute('data-e2e-aweme-id')].includes(currentId))||blocks.find(n=>n.matches('[data-e2e="feed-active-video"]'));
 const root=platform==='douyin'&&active?active:document;
 const selectors=platform==='xiaohongshu'?['#detail-desc','.note-text','.desc']:platform==='douyin'?['[data-e2e="video-desc"]','[data-e2e="detail-video-desc"]']:['article','main','[role="main"]'];
 const source=selectors.map(s=>root.querySelector(s)).find(Boolean)||(root===document?document.body:root);
 const clone=source.cloneNode(true);
 clone.querySelectorAll('script,style,nav,header,footer,noscript,iframe,svg,button,form,[aria-hidden="true"]').forEach(n=>n.remove());
 // innerText on a detached node is unreliable; preserve block boundaries explicitly.
 clone.querySelectorAll('p,div,li,br,h1,h2,h3,h4,blockquote').forEach(n=>{n.prepend('\n');n.append('\n');});
 const body=(clone.textContent||'').replace(/\n[ \t]*\n(?:[ \t]*\n)+/g,'\n\n').trim();
 const mediaRoot=platform==='xiaohongshu'?(document.querySelector('.note-detail-mask .note-slider,.note-slider,.note-container')||source):platform==='douyin'?root:source;
 const images=[...new Set([meta('og:image'),...Array.from(mediaRoot.querySelectorAll('video')).map(v=>v.poster),...Array.from(mediaRoot.querySelectorAll('img')).filter(i=>i.naturalWidth>=120||platform).map(i=>i.currentSrc||i.src)].filter(u=>/^https?:\/\//.test(u)))];
 const videoCandidates=[...new Set([meta('og:video'),...Array.from(mediaRoot.querySelectorAll('video,video source')).map(v=>v.src)].filter(u=>/^https?:\/\//.test(u)))];
 return {title:meta('og:title')||document.title,body,sourceUrl:platform==='douyin'&&/^\d+$/.test(currentId||'')?'https://www.douyin.com/video/'+currentId:location.href,author:meta('author')||root.querySelector(platform==='xiaohongshu'?'.author .username':'[data-e2e="video-author-name"]')?.textContent||'',images,videoCandidates,kind:videoCandidates.length?'video':'webpage',platform};
}
// Main-world bridge returns only public note fields, never cookies or arbitrary state.
function extractSocialState() {
 const out={images:[],videoCandidates:[]};const addImage=u=>{if(typeof u==='string'&&/^https?:\/\//.test(u))out.images.push(u)};
 const initial=window.__INITIAL_STATE__;const current=new URL(location.href);const id=current.searchParams.get('modal_id')||current.searchParams.get('aweme_id')||location.pathname.split('/').filter(Boolean).at(-1);
 const map=initial?.note?.noteDetailMap;
 const note=map?.[id]?.note;
 if(note){out.title=note.title||'';out.body=note.desc||'';out.author=note.user?.nickname||'';(note.imageList||[]).forEach(i=>addImage(i.urlDefault||i.url||i.urlPre));}
 let visited=0;const seen=new WeakSet();
 const walk=(v,depth=0)=>{
  if(!v||typeof v!=='object'||depth>12||++visited>10000||seen.has(v))return;seen.add(v);
  if(String(v.aweme_id||v.awemeId||v.id||'')===id&&typeof v.desc==='string'){
   out.body=v.desc;out.author=v.author?.nickname||'';
   (v.video?.cover?.url_list||[]).forEach(addImage);
  }
  if(Array.isArray(v)){v.forEach(x=>walk(x,depth+1));return;}
  Object.values(v).forEach(x=>walk(x,depth+1));
 };
 walk(window._ROUTER_DATA);
 const render=document.querySelector('script#RENDER_DATA');
 if(render?.textContent?.length<2*1024*1024)try{walk(JSON.parse(decodeURIComponent(render.textContent)))}catch{}
 return out;
}

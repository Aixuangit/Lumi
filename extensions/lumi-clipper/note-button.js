/* Only mounts the entry point; note reading starts with a user click. */
(() => {
 const selector='.note-container,.note-detail';
 let scheduled=false;
 function mount(){
  scheduled=false;
  const roots=[...document.querySelectorAll(selector)].filter(root=>root.getClientRects().length&&root.querySelector('#detail-desc,.note-text,.desc'));
  const root=roots.length===1&&lumiXhs.isLink(location.href)?roots[0]:null;
  const name=root&&[...root.querySelectorAll('.author-wrapper .username,.author-container .username,.author .username')].find(node=>node.getClientRects().length&&getComputedStyle(node).visibility==='visible');
  const anchor=name?.closest('a')||name;
  for(const button of document.querySelectorAll('[data-lumi-note-capture]')){
   if(!anchor||button.previousElementSibling!==anchor){button.lumiStatus?.remove();button.remove();}
  }
  if(!anchor)return;
  const existing=anchor.nextElementSibling;
  if(existing?.matches('[data-lumi-note-capture]')){
   if(existing.dataset.noteId!==lumiXhs.noteId(location.href)){
    existing.dataset.noteId=lumiXhs.noteId(location.href);existing.textContent='Lumi采集';existing.title='采集当前笔记到 Lumi';existing.lumiStatus.textContent='';
   }
   return;
  }
  const button=document.createElement('button');
  button.type='button';button.className='lumi-note-capture';button.dataset.lumiNoteCapture='';
  button.textContent='Lumi采集';button.title='采集当前笔记到 Lumi';
  button.dataset.noteId=lumiXhs.noteId(location.href);
  const status=document.createElement('span');status.className='lumi-note-capture-status';status.setAttribute('role','status');button.lumiStatus=status;
  button.addEventListener('click',async event=>{
   event.preventDefault();event.stopPropagation();
   if(button.disabled)return;
   const targetUrl=location.href;
   button.disabled=true;button.textContent='采集中…';status.textContent='';
   try{
    const result=await chrome.runtime.sendMessage({type:'captureCurrentNote',targetUrl});
    if(location.href!==targetUrl)return;
    if(!result?.ok)throw Error(result?.error||'采集失败，请重试');
    button.textContent=result.duplicate?'已采集':'采集成功';
    const message=result.duplicate?'资料库中已有这篇笔记':result.captureStatus==='partial'?'已保存到资料库，图片可能不全':`已保存到资料库${result.imageCount?'，图片在后台下载':''}`;
    button.title=message;status.dataset.state='success';status.textContent=message;
   }catch(error){
    if(location.href!==targetUrl)return;
    const message=/Extension context invalidated/i.test(error.message)?'插件已更新，请刷新小红书页面后重试':error.message||'采集失败，请重试';
    button.textContent='重试采集';button.title=message;status.dataset.state='error';status.textContent=message;
   }
   finally{button.disabled=false;}
  });
  anchor.after(button);document.body.append(status);
 }
 function schedule(){if(!scheduled){scheduled=true;requestAnimationFrame(mount)}}
 new MutationObserver(schedule).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['class','style']});
 window.addEventListener('popstate',schedule);
 // Also covers SPA URL changes which keep the same author elements.
 let lastUrl=location.href;
 setInterval(()=>{if(lastUrl!==location.href){lastUrl=location.href;schedule()}},500);
 schedule();
})();

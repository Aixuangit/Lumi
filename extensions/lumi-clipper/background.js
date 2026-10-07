importScripts('extract.js','xiaohongshu.js');
async function ensureMenus() {
 await chrome.contextMenus.removeAll();
 chrome.contextMenus.create({id:'lumi-root',title:'保存到 lumi',contexts:['page','selection','link','image','video']});
 for(const [id,title,contexts] of [
  ['page','保存当前页面到资料库',['page']],
  ['selection','保存选中文字到资料库',['selection']],
  ['link','保存当前链接到资料库',['link']],
  ['image','保存当前图片到资料库',['image']],
  ['video','保存当前视频到资料库',['video']]
 ])chrome.contextMenus.create({id,parentId:'lumi-root',title,contexts});
}
chrome.runtime.onInstalled.addListener(()=>void ensureMenus());
chrome.runtime.onStartup.addListener(()=>void ensureMenus());
const XHS_ORIGINS=['https://*.xiaohongshu.com/*','https://xiaohongshu.com/*','https://*.xhslink.cn/*','https://xhslink.cn/*','https://*.xhslink.com/*','https://xhslink.com/*'];
async function readXhs(tabId,targetUrl,htmlOnly=false,timeout=15000){
 await chrome.scripting.executeScript({target:{tabId},world:'MAIN',files:['xiaohongshu.js']});
 const result=await chrome.scripting.executeScript({target:{tabId},world:'MAIN',func:async options=>{try{return {ok:true,data:await globalThis.lumiXhs.capture(options)}}catch(error){return {ok:false,error:error.message}}},args:[{targetUrl,htmlOnly,timeout}]});
 const capture=result[0]?.result;if(!capture)throw Error('小红书笔记读取失败');if(!capture.ok)throw Error(capture.error||'小红书笔记读取失败');return capture.data;
}
async function readTarget(tab,targetUrl){
 try{return await readXhs(tab.id,targetUrl,true)}catch{}
 const permitted=await chrome.permissions.contains({origins:XHS_ORIGINS});
 if(!permitted)throw Error('需要允许读取小红书站点后，才能打开目标笔记并采集整篇图文');
 const temporary=await chrome.tabs.create({url:targetUrl,active:false});let lastUrl=targetUrl;let preserve=false;const expected=lumiXhs.noteId(targetUrl);const deadline=Date.now()+15000;
 try{
  while(Date.now()<deadline){const current=await chrome.tabs.get(temporary.id);lastUrl=/^https?:/.test(current.url||'')?current.url:targetUrl;
   if(current.status==='complete'&&lumiXhs.noteId(lastUrl)){if(expected&&lumiXhs.noteId(lastUrl)!==expected){preserve=true;throw Error('临时页已切换到其他笔记，请重新采集')}return await readXhs(temporary.id,lastUrl,false,Math.max(250,deadline-Date.now()))}
   if(/^https?:/.test(current.url||'')&&!lumiXhs.hosts.has(new URL(current.url).hostname))throw Error('笔记跳转到非小红书页面');
   await new Promise(r=>setTimeout(r,200));
  }throw Error('目标笔记加载超时，请手动打开并完成登录或验证后重试');
 }finally{try{const current=await chrome.tabs.get(temporary.id);if(!preserve&&current.url===lastUrl&&lumiXhs.hosts.has(new URL(lastUrl).hostname))await chrome.tabs.remove(temporary.id)}catch{}}
}
async function collect(tab,info={}) {
 const pageUrl=info.pageUrl||tab?.url||'';const targetUrl=info.linkUrl||pageUrl;let data;
 try {
  if(!tab?.id||!/^https?:\/\//.test(pageUrl))throw Error('请在普通 HTTP/HTTPS 网页使用采集功能');
  if(info.menuItemId==='link'&&lumiXhs.isLink(targetUrl))data=await readTarget(tab,targetUrl);
  else if(!['selection','image','link'].includes(info.menuItemId)&&lumiXhs.isLink(pageUrl))data=await readXhs(tab.id,pageUrl);
  else if(!['selection','image','link'].includes(info.menuItemId)&&/(^|\.)xiaohongshu\.com$/.test(new URL(pageUrl).hostname))throw Error('请打开一篇小红书笔记详情后采集，或右键笔记链接采集整篇图文');
  else if(['selection','image','link'].includes(info.menuItemId)){
   data={title:tab.title||pageUrl,sourceUrl:pageUrl,body:'',author:'',images:[],videoCandidates:[],platform:'',kind:'webpage'};
   if(info.menuItemId==='selection'){data.kind='excerpt';data.body=info.selectionText||'';}
   if(info.menuItemId==='image'){if(!/^https?:\/\//.test(info.srcUrl||''))throw Error('此图片地址不能直接下载，请使用手动上传');data.kind='image';data.images=[info.srcUrl];}
   if(info.menuItemId==='link'){if(!/^https?:\/\//.test(info.linkUrl||''))throw Error('仅支持 HTTP/HTTPS 来源链接');data.sourceUrl=info.linkUrl;data.title=info.selectionText||info.linkUrl;}
  }else{
   data=(await chrome.scripting.executeScript({target:{tabId:tab.id},func:extractPage}))[0]?.result;if(!data)throw Error('页面读取失败，请刷新页面');
   if(data.platform){try{const state=(await chrome.scripting.executeScript({target:{tabId:tab.id},world:'MAIN',func:extractSocialState}))[0]?.result;if(state){for(const k of ['title','body','author'])if(state[k])data[k]=state[k];if(state.images?.length)data.images=[...new Set(state.images)];}}catch{}}
  }
  if(info.menuItemId==='video'){data.kind='video';data.requestVideo=Boolean(data.platform);}
 }catch(e){data={error:e.message,sourceUrl:targetUrl,title:'小红书链接',body:'',author:'',images:[],kind:'webpage',platform:lumiXhs.isLink(targetUrl)?'xiaohongshu':'',captureStatus:'failed',retryTabId:tab?.id,retryInfo:info};}
 const id=crypto.randomUUID();await chrome.storage.session.set({[id]:data});await chrome.tabs.create({url:chrome.runtime.getURL('collect.html')+'#'+id});
}
chrome.action.onClicked.addListener(tab=>collect(tab));
chrome.contextMenus.onClicked.addListener((info,tab)=>{if(info.menuItemId!=='lumi-root')void collect(tab,info);});
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
 if(sender.id!==chrome.runtime.id||message.type!=='retryCapture')return;
 (async()=>{const tab=await chrome.tabs.get(message.tabId);await collect(tab,message.info||{});return {ok:true}})().then(reply,e=>reply({error:e.message}));return true;
});

import {request} from './client.js';
const $=id=>document.getElementById(id);const key=location.hash.slice(1);const data=(await chrome.storage.session.get(key))[key];let existing;let saved=false;
$('options').onclick=()=>chrome.runtime.openOptionsPage();
const runningVersion=chrome.runtime.getManifest().version;$('captureSummary').textContent='采集插件 v'+runningVersion+(runningVersion!=='0.1.2'?' · 请重新加载插件以启用小红书图文采集':'');
if(!data||data.error){$('status').textContent=data?.error||'采集预览已过期，请重新采集';$('save').disabled=true;
 if(data?.sourceUrl){$('sourceUrl').value=data.sourceUrl;$('title').value=data.title||'来源链接';$('linkOnly').hidden=false;}
 if(data?.platform==='xiaohongshu')$('retryCapture').hidden=false;
}
function attachRetry(){ $('retryCapture').onclick=async()=>{try{const granted=await chrome.permissions.request({origins:['https://*.xiaohongshu.com/*','https://xiaohongshu.com/*','https://*.xhslink.cn/*','https://xhslink.cn/*','https://*.xhslink.com/*','https://xhslink.com/*']});if(!granted)throw Error('未授予站点权限，请打开笔记详情后使用工具栏采集');const result=await chrome.runtime.sendMessage({type:'retryCapture',tabId:data.retryTabId,info:data.retryInfo});if(result?.error)throw Error(result.error);$('status').textContent='已打开新的采集预览';}catch(e){$('status').textContent=e.message;}};
$('linkOnly').onclick=()=>{$('save').disabled=false;$('kind').value='webpage';$('status').textContent='仅保存来源链接，不包含笔记正文和图片';data.captureStatus='link-only';}; }
if(data&&!data.error){
 for(const k of ['title','body','sourceUrl','author','kind','notes'])$(k).value=data[k]||'';
 $('tags').value=(data.tags||[]).join(',');$('captureSummary').textContent+=` · ${data.captureStatus==='partial'?'页面可见内容，图片可能不全，请核对':data.platform==='xiaohongshu'?'已读取笔记':!data.body&&!data.images?.length?'仅保存来源链接':'已读取页面内容'} · ${(data.images||[]).length} 张图片`;
 for(const url of data.images||[]){const label=document.createElement('label'),img=document.createElement('img'),check=document.createElement('input');img.src=url;img.referrerPolicy='strict-origin-when-cross-origin';img.alt='笔记图片 '+((data.images||[]).indexOf(url)+1);check.type='checkbox';check.checked=true;check.dataset.url=url;const state=document.createElement('span');state.dataset.imageStatus=url;state.textContent='图片 '+((data.images||[]).indexOf(url)+1)+' · 待保存';label.append(check,img,state);$('images').append(label);}
 $('videoRow').hidden=!data.platform;$('downloadVideo').checked=Boolean(data.requestVideo);
}
attachRetry();
async function submit(extra={}){if(saved)return;$('save').disabled=true;try{const body={};for(const k of ['title','body','sourceUrl','author','kind','notes','group'])body[k]=$(k).value;body.platform=data.platform;body.noteId=data.noteId;body.captureStatus=data.captureStatus;body.imageOrder=Array.from(document.querySelectorAll('#images input:checked')).map(i=>(data.images||[]).indexOf(i.dataset.url)+1);body.tags=$('tags').value.split(/[,，]/).map(t=>t.trim()).filter(Boolean);body.images=Array.from(document.querySelectorAll('#images input:checked')).map(i=>i.dataset.url);body.downloadVideo=$('downloadVideo').checked;const result=await request('/api/clipper',{...body,...extra});saved=true;$('status').textContent=`资料已保存：${result.title}\n媒体任务已加入后台队列。请在 lumi 资料库查看下载状态、重试或手动上传。`;$('update').hidden=true;$('separate').hidden=true;if(result.captureReceipt)void followDownloads(result.captureReceipt,body.images);await chrome.storage.session.remove(key);}catch(e){$('status').textContent=e.message;$('status').className='error';existing=e.detail?.existingIds?.[0];$('update').hidden=!existing;$('separate').hidden=!existing;$('save').disabled=false;}}
$('save').onclick=()=>submit();$('update').onclick=()=>submit({updateId:existing});$('separate').onclick=()=>submit({duplicateAction:'separate'});

async function followDownloads(receipt,urls){
 const labels={queued:'排队中',downloading:'下载中',completed:'已下载到本地',failed:'下载失败',waiting:'待登录 / 验证',cancelled:'已取消'};
 const poll=async()=>{try{const result=await request('/api/clipper/captures/'+encodeURIComponent(receipt));const tasks=result.tasks.filter(t=>t.kind==='image').slice(-urls.length);for(let i=0;i<urls.length;i++){const node=Array.from(document.querySelectorAll('[data-image-status]')).find(n=>n.dataset.imageStatus===urls[i]);const t=tasks[i];if(node&&t){node.textContent=`图片 ${(data.images||[]).indexOf(urls[i])+1} · ${labels[t.state]||t.state}`;node.title=t.message;}}
 $('status').textContent=`资料已保存：${result.title} · ${result.mediaCount} 个素材已下载到本地。`+result.tasks.filter(t=>['failed','waiting'].includes(t.state)).map(t=>'\n'+t.message).join('');
 if(result.tasks.some(t=>['queued','downloading'].includes(t.state)))setTimeout(poll,2000);
 }catch(e){$('status').textContent='资料已保存，下载状态读取失败：'+e.message+'；请在 lumi 资料库查看。'}};await poll();
}

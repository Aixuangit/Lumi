const $=id=>document.getElementById(id);
const {Client,columns,supports,suggest,recordFields,imageOrigins}=globalThis.lumiFeishu;
let fields=[],config={},currentTab=null,busy=false;
function status(message,state='success'){$('status').hidden=!message;$('status').textContent=message;$('status').dataset.state=state}
function lock(value){busy=value;for(const id of ['captureLumi','captureFeishu','connect','initialize','saveMapping','disconnect'])$(id).disabled=value}
function connectionLabel(){$('connectionState').textContent=config.appId?'已设置':'未连接';$('feishuTarget').textContent=config.appId?'每篇笔记一条记录 · '+(config.tableName||'已设置目标表格'):'设置表格后，每篇笔记新增一条记录'}
function drawMapping(){
 $('mapping').replaceChildren();
 for(const column of columns){
  const label=document.createElement('label');label.textContent=column.label+(column.required?' *':'');
  const select=document.createElement('select');select.dataset.key=column.key;select.setAttribute('aria-label',column.label+'对应字段');
  const none=document.createElement('option');none.value='';none.textContent=column.required?'请选择字段':'不采集此项';select.append(none);
  for(const field of fields.filter(f=>supports(column,f))){const option=document.createElement('option');option.value=field.field_id;option.textContent=field.field_name;select.append(option)}
  select.value=config.mapping?.[column.key]||'';label.append(select);$('mapping').append(label);
 }
 $('mappingSection').hidden=false;
}
function formConfig(){return {appId:$('appId').value.trim(),appSecret:$('appSecret').value.trim(),tableUrl:$('tableUrl').value.trim()}}
async function updatePage(){
 const tabs=await chrome.tabs.query({active:true,currentWindow:true});currentTab=tabs[0]||null;
 $('pageTitle').textContent=currentTab?.title||'打开一篇笔记开始采集';
 try{$('pageDomain').textContent=new URL(currentTab.url).hostname}catch{$('pageDomain').textContent='当前页面不支持采集'}
}
$('options').onclick=()=>chrome.runtime.openOptionsPage();
$('connectionForm').onsubmit=async event=>{
 event.preventDefault();if(busy)return;
 try{
  const next=formConfig(),client=new Client(next);
  const granted=await chrome.permissions.request({origins:['https://open.feishu.cn/*']});if(!granted)throw Error('连接飞书需要允许访问飞书开放平台');
  lock(true);status('正在连接飞书并读取表格字段…');
  fields=await client.fields();
  const mapping=config.tableUrl===next.tableUrl?{...suggest(fields),...config.mapping}:suggest(fields);
  config={...next,mapping};await chrome.storage.local.set({feishuConfig:config});connectionLabel();drawMapping();
  status('连接成功。请确认字段对应；缺少字段时可点击「补齐推荐字段」。');
 }catch(error){status(error.message,'error')}finally{lock(false)}
};
$('initialize').onclick=async()=>{
 if(busy)return;lock(true);
 try{status('正在为目标数据表补齐推荐字段…');fields=await new Client(config).initialize();config.mapping={...suggest(fields),...config.mapping};drawMapping();status('推荐字段已补齐，请确认对应关系并保存。')}
 catch(error){status(error.message,'error')}finally{lock(false)}
};
$('saveMapping').onclick=async()=>{
 try{
  const mapping=Object.fromEntries([...$('mapping').querySelectorAll('select')].map(select=>[select.dataset.key,select.value]));
  recordFields({title:'测试',sourceUrl:'https://www.xiaohongshu.com/'},fields,mapping);
  if(mapping.attachments&&!await chrome.permissions.request({origins:imageOrigins}))throw Error('上传图片附件需要允许读取小红书图片 CDN；也可将图片附件设为不采集');
  config={...config,mapping};await chrome.storage.local.set({feishuConfig:config});status('字段设置已保存，可以采集到飞书了。');$('feishuSettings').open=false;
 }catch(error){status(error.message,'error')}
};
$('disconnect').onclick=async()=>{
 await chrome.storage.local.remove('feishuConfig');config={};fields=[];
 for(const id of ['appId','appSecret','tableUrl'])$(id).value='';$('mappingSection').hidden=true;$('resultLink').hidden=true;connectionLabel();status('已清除本机保存的飞书连接。');
};
async function capture(destination){
 if(busy)return;
 if(destination==='feishu'&&!config.appId){$('feishuSettings').open=true;$('appId').focus();status('请先连接飞书目标表格。','error');return}
 lock(true);$('resultLink').hidden=true;
 try{
  if(destination==='feishu'&&config.mapping?.attachments&&!await chrome.permissions.request({origins:imageOrigins}))throw Error('上传图片附件需要允许读取小红书图片 CDN');
  await updatePage();if(!currentTab?.id||!/^https?:\/\//.test(currentTab.url||''))throw Error('请在普通网页或笔记详情页使用采集');
  status(destination==='feishu'?'正在采集并写入飞书…':'正在采集并保存到 Lumi…');
  const result=await chrome.runtime.sendMessage({type:'sidepanelCapture',destination,tabId:currentTab.id,targetUrl:currentTab.url});
  if(!result?.ok)throw Error(result?.error||'采集失败，请重试');
  if(destination==='feishu'){
   status(result.duplicate?'飞书表格中已有这篇笔记。':'已采集到飞书，每篇笔记已保存为一条记录。'+(result.attachmentCount?'已上传 '+result.attachmentCount+' 张图片附件。':'')+(result.captureStatus==='partial'?' 本次页面图片可能不全。':''));
   if(result.tableUrl){$('resultLink').href=result.tableUrl;$('resultLink').hidden=false}
  }else status(result.duplicate?'Lumi 资料库中已有这篇笔记。':'已保存到 Lumi 资料库。'+(result.imageCount?'图片在后台下载。':'')+(result.captureStatus==='partial'?' 本次页面图片可能不全。':''));
 }catch(error){status(error.message,'error')}finally{lock(false)}
}
$('captureLumi').onclick=()=>capture('lumi');$('captureFeishu').onclick=()=>capture('feishu');
chrome.tabs.onActivated.addListener(()=>void updatePage());
chrome.tabs.onUpdated.addListener((id,change)=>{if(id===currentTab?.id&&(change.url||change.status==='complete'))void updatePage()});
chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.feishuConfig){config=changes.feishuConfig.newValue||{};connectionLabel()}});
$('version').textContent='v'+chrome.runtime.getManifest().version;
const stored=await chrome.storage.local.get('feishuConfig');config=stored.feishuConfig||{};
for(const [key,id] of [['appId','appId'],['appSecret','appSecret'],['tableUrl','tableUrl']])$(id).value=config[key]||'';
connectionLabel();await updatePage();

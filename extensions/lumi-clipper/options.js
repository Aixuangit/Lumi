import {settings,localAddress,request} from './client.js';
const $=id=>document.getElementById(id);$('extension').value=chrome.runtime.id;
const s=await settings();$('address').value=s.address;$('token').value=s.token;
$('save').onclick=async()=>{try{const address=localAddress($('address').value.trim());await chrome.storage.local.set({address,token:$('token').value.trim()});await request('/api/clipper/status');$('status').textContent='已连接 lumi，配对有效';$('status').className='';}catch(e){$('status').textContent=e.message;$('status').className='error';}};

$('version').textContent='当前运行版本 v'+chrome.runtime.getManifest().version;
$('reload').onclick=()=>chrome.runtime.reload();

(function(scope){
async function settings(){const v=await chrome.storage.local.get(['address','token']);return {address:v.address||'http://localhost:7860',token:v.token||''};}
function localAddress(value){const u=new URL(value);if(u.protocol!=='http:'||!['localhost','127.0.0.1'].includes(u.hostname)||u.username||u.password||u.search||u.hash||!['','/'].includes(u.pathname))throw Error('首版只支持 http://localhost 或 http://127.0.0.1 的本机地址');return u.origin;}
async function request(path,body){const s=await settings();const url=localAddress(s.address);if(!s.token)throw Error('请先在设置中填写配对凭证');let r;try{r=await fetch(url+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','Authorization':'Bearer '+s.token,'X-Lumi-Extension':chrome.runtime.id},...(body?{body:JSON.stringify(body)}:{})});}catch{throw Error('连接失败：请确认 lumi 已启动、地址正确，并检查配对是否已撤销或需要重新配对');}const data=await r.json();if(!r.ok){const e=Error(typeof data.detail==='string'?data.detail:data.detail?.message||'请求失败');e.detail=data.detail;e.status=r.status;throw e;}return data;}
scope.lumiClient={settings,localAddress,request};
})(globalThis);

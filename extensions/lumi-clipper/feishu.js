/* Feishu requests run only in trusted extension pages and the service worker. */
(function(scope){
 const origin='https://open.feishu.cn';
 const columns=[
  {key:'title',label:'标题',type:1,aliases:['标题','笔记标题','名称','Name'],required:true},
  {key:'body',label:'正文',type:1,aliases:['正文','内容','笔记正文'],required:true},
  {key:'author',label:'作者',type:1,aliases:['作者','博主','博主名称']},
  {key:'sourceUrl',label:'来源链接',type:15,aliases:['来源链接','笔记链接','链接','来源'],required:true},
  {key:'images',label:'图片链接',type:1,aliases:['图片链接','图片地址']},
  {key:'attachments',label:'图片附件',type:17,aliases:['图片附件','封面截图','笔记图片','附件']},
  {key:'noteId',label:'笔记ID',type:1,aliases:['笔记ID','笔记id','noteId']},
  {key:'capturedAt',label:'采集时间',type:5,aliases:['采集时间','收藏时间']},
 ];
 function target(value){
  let url;try{url=new URL(value)}catch{throw Error('请填写飞书多维表格链接')}
  const token=url.pathname.match(/^\/base\/([a-zA-Z0-9]+)\/?$/)?.[1],table=url.searchParams.get('table');
  if(url.protocol!=='https:'||!/(^|\.)feishu\.cn$/.test(url.hostname)||url.username||url.password||url.port||!token||!/^tbl[a-zA-Z0-9]+$/.test(table||''))throw Error('请打开具体数据表，复制含 /base/ 和 table= 的飞书链接（暂不支持知识库链接）');
  return {appToken:token,tableId:table,url:url.origin+'/base/'+token+'?table='+table};
 }
 const imageOrigins=['https://*.xhscdn.com/*','https://*.xhsimg.com/*'];
 const maxImageBytes=20*1024*1024;
 function supports(column,field){return column.key==='attachments'?field.type===17:field.type===1||(column.key==='sourceUrl'&&field.type===15)||(column.key==='capturedAt'&&field.type===5)}
 function imageUrl(value){
  let url;try{url=new URL(value)}catch{throw Error('图片地址无效，请重新采集')}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.port||!/(^|\.)(xhscdn|xhsimg)\.com$/.test(url.hostname))throw Error('图片附件目前仅支持 HTTPS 小红书图片 CDN，请将其他图片保存为链接');
  url.protocol='https:';return url.href;
 }
 function imageFormat(bytes){
  if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return {mime:'image/jpeg',ext:'jpg'};
  if([137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v))return {mime:'image/png',ext:'png'};
  const ascii=(a,b)=>String.fromCharCode(...bytes.slice(a,b));
  if(['GIF87a','GIF89a'].includes(ascii(0,6)))return {mime:'image/gif',ext:'gif'};
  if(ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP')return {mime:'image/webp',ext:'webp'};
  throw Error('图片响应不是支持的 JPG、PNG、GIF 或 WebP 文件，请重新打开笔记后重试');
 }
 async function downloadImage(value){
  const url=imageUrl(value);let response;
  try{response=await fetch(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(20000)})}catch{throw Error('图片下载失败，请检查图片站点权限和网络后重试')}
  if(!response.ok)throw Error('图片下载失败（HTTP '+response.status+'），请重新打开笔记后重试');
  if(Number(response.headers.get('content-length'))>maxImageBytes){await response.body?.cancel();throw Error('单张图片超过 20 MB，暂不支持上传')}
  const reader=response.body?.getReader();if(!reader)throw Error('图片响应为空');
  const chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxImageBytes)throw Error('单张图片超过 20 MB，暂不支持上传');chunks.push(value)}}catch(error){await reader.cancel().catch(()=>{});throw error}finally{reader.releaseLock()}
  if(!size)throw Error('图片文件为空');
  const head=new Uint8Array(Math.min(size,12));let offset=0;for(const chunk of chunks){const part=chunk.subarray(0,head.length-offset);head.set(part,offset);offset+=part.length;if(offset===head.length)break}
  const format=imageFormat(head);return {blob:new Blob(chunks,{type:format.mime}),ext:format.ext};
 }
 function suggest(fields){
  const mapping={},used=new Set();
  for(const column of columns){const field=fields.find(f=>supports(column,f)&&column.aliases.includes(f.field_name))||(column.key==='title'?fields.find(f=>f.is_primary&&f.type===1):null);if(field&&!used.has(field.field_id)){mapping[column.key]=field.field_id;used.add(field.field_id)}}
  return mapping;
 }
 function recordFields(note,fields,mapping,now=Date.now()){
  const result={},used=new Set();
  for(const column of columns){
   const field=fields.find(f=>f.field_id===mapping[column.key]);
   if(!field){if(column.required)throw Error('请在飞书设置中匹配「'+column.label+'」字段');continue}
   if(!supports(column,field))throw Error('「'+column.label+'」的字段类型不兼容，请重新匹配');
   if(used.has(field.field_id))throw Error('不同内容不能写入同一个飞书字段');used.add(field.field_id);
   // Attachment values are populated only after media upload returns file_token.
   if(column.key==='attachments')continue;
   let value=column.key==='images'?(note.images||[]).join('\n'):column.key==='capturedAt'?now:note[column.key]||'';
   if(field.type===15)value={text:note.title||'来源笔记',link:note.sourceUrl};
   else if(field.type===1)value=column.key==='capturedAt'?new Date(now).toISOString():String(value);
   if(typeof value==='string'&&value.length>100000)throw Error('「'+column.label+'」超过飞书单元格长度限制，请先编辑内容');
   result[field.field_name]=value;
  }
  return result;
 }
 class Client{
  constructor(config){this.config=config;this.target=target(config.tableUrl);if(!config.appId?.trim()||!config.appSecret?.trim())throw Error('请先设置飞书应用 App ID 和 App Secret')}
  async raw(path,options={}){
   let response;try{response=await fetch(origin+'/open-apis/'+path,{...options,signal:AbortSignal.timeout(path==='drive/v1/medias/upload_all'?25000:15000),redirect:'error'})}catch{throw Error('飞书连接失败或超时，请检查网络后重试')}
   let data;try{data=await response.json()}catch{throw Error('飞书返回了无法读取的响应')}
   if(!response.ok||data.code!==0)throw Error('飞书请求失败（'+(data.code||response.status)+'）：'+(data.msg||'请检查应用权限和表格授权'));
   return data;
  }
  async token(){if(!this.accessToken){const data=await this.raw('auth/v3/tenant_access_token/internal',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({app_id:this.config.appId.trim(),app_secret:this.config.appSecret.trim()})});if(!data.tenant_access_token)throw Error('飞书未返回访问凭证');this.accessToken=data.tenant_access_token}return this.accessToken}
  async api(suffix,body){return (await this.raw('bitable/v1/apps/'+this.target.appToken+'/tables/'+this.target.tableId+'/'+suffix,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+await this.token(),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})})).data}
  async fields(){const fields=[];let page='';do{const data=await this.api('fields?page_size=100'+(page?'&page_token='+encodeURIComponent(page):''));fields.push(...(data?.items||[]));page=data?.has_more?data.page_token:'';if(data?.has_more&&!page)throw Error('飞书字段分页响应不完整')}while(page);return fields}
  async initialize(){
   const fields=await this.fields(),mapping=suggest(fields);
   for(const column of columns){if(mapping[column.key])continue;const existing=fields.find(f=>f.field_name===column.label);if(existing)continue;const data=await this.api('fields',{field_name:column.label,type:column.type});if(data?.field)fields.push(data.field)}
   return fields;
  }
  async uploadImages(note){
   const images=[...new Set(note.images||[])];if(images.length>50)throw Error('单篇笔记最多上传 50 张图片，请减少图片后重试');
   // Validate all destinations before sending any image requests.
   images.forEach(imageUrl);const attachments=[];
   for(let index=0;index<images.length;index++){
    try{
     const {blob,ext}=await downloadImage(images[index]);
     const form=new FormData();form.append('file_name','note-'+String(index+1).padStart(2,'0')+'.'+ext);form.append('parent_type','bitable_image');form.append('parent_node',this.target.appToken);form.append('size',String(blob.size));form.append('file',blob,'note-'+String(index+1).padStart(2,'0')+'.'+ext);
     const data=await this.raw('drive/v1/medias/upload_all',{method:'POST',headers:{Authorization:'Bearer '+await this.token()},body:form});
     if(!data.data?.file_token)throw Error('飞书未确认图片上传');attachments.push({file_token:data.data.file_token});
    }catch(error){throw Error('第 '+(index+1)+'/'+images.length+' 张图片上传失败：'+error.message+'。本次未新增笔记记录；请检查素材上传权限后重试')}
   }
   return attachments;
  }
  async save(note){
   const fields=await this.fields(),mapping=this.config.mapping||{},values=recordFields(note,fields,mapping);
   const identity=fields.find(f=>f.field_id===mapping.noteId&&f.type===1);
   if(identity&&note.noteId){const existing=await this.api('records/search?page_size=1',{field_names:[identity.field_name],filter:{conjunction:'and',conditions:[{field_name:identity.field_name,operator:'is',value:[note.noteId]}]}});if(existing?.items?.length)return {ok:true,duplicate:true,recordId:existing.items[0].record_id,tableUrl:this.target.url}}
   const attachmentField=fields.find(f=>f.field_id===mapping.attachments);
   const attachments=attachmentField?await this.uploadImages(note):[];
   if(attachmentField&&attachments.length)values[attachmentField.field_name]=attachments;
   const data=await this.api('records',{fields:values});
   if(!data?.record?.record_id)throw Error('飞书未确认记录写入，请到表格核对后再重试');
   return {ok:true,recordId:data.record.record_id,tableUrl:this.target.url,title:note.title,attachmentCount:attachments.length};
  }
 }
 scope.lumiFeishu={Client,target,columns,supports,suggest,recordFields,imageOrigins,imageUrl,imageFormat,downloadImage};
})(globalThis);

const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
vm.runInThisContext(fs.readFileSync('extensions/lumi-clipper/feishu.js','utf8'));
const f=globalThis.lumiFeishu;
const fields=[{field_id:'title',field_name:'笔记标题',type:1,is_primary:true},{field_id:'body',field_name:'正文',type:1},{field_id:'url',field_name:'笔记链接',type:15},{field_id:'id',field_name:'笔记ID',type:1},{field_id:'files',field_name:'封面截图',type:17}];
const mapping=f.suggest(fields),config={appId:'cli_test',appSecret:'fake',tableUrl:'https://example.feishu.cn/base/AppToken?table=tblNotes',mapping};
const note={title:'图片采集',body:'正文',sourceUrl:'https://www.xiaohongshu.com/explore/test',noteId:'test',images:['https://sns-webpic-qc.xhscdn.com/1','https://sns-webpic-qc.xhscdn.com/2']};
assert.equal(mapping.attachments,'files');
assert(!f.supports(f.columns.find(c=>c.key==='attachments'),{type:1}));
assert(!f.supports(f.columns.find(c=>c.key==='images'),{type:17}));
assert.equal(f.imageUrl('http://sns.xhscdn.com/a'),'https://sns.xhscdn.com/a');
for(const url of ['https://xhscdn.com.evil.test/a','https://user:pass@sns.xhscdn.com/a','https://127.0.0.1/a','https://sns.xhscdn.com:8080/a'])assert.throws(()=>f.imageUrl(url));
for(const [bytes,ext] of [[[255,216,255],'jpg'],[[137,80,78,71,13,10,26,10],'png'],[Array.from(Buffer.from('GIF89a')),'gif'],[Array.from(Buffer.from('RIFF0000WEBP')),'webp']])assert.equal(f.imageFormat(new Uint8Array(bytes)).ext,ext);
assert.throws(()=>f.imageFormat(new Uint8Array(Buffer.from('<html>error</html>'))));
let uploads=[],writes=[],downloads=[],duplicate=false,mode='ok';
global.fetch=async(url,options={})=>{
 if(url.includes('.xhscdn.com/')){
  downloads.push(url);assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');assert(!options.headers?.Authorization);
  if(mode==='oversize')return new Response('x',{headers:{'content-length':String(21*1024*1024)}});
  if(mode==='streamOversize')return new Response(new Uint8Array(21*1024*1024));
  if(mode==='html')return new Response('<html>Access denied</html>',{headers:{'content-type':'image/jpeg'}});
  if(mode==='downloadDenied')return new Response('denied',{status:403});
  return new Response(new Uint8Array([255,216,255,0,1,2]),{headers:{'content-type':'application/octet-stream'}});
 }
 let data={};
 if(url.endsWith('/internal'))return Response.json({code:0,tenant_access_token:'token'});
 assert.equal(options.headers.Authorization,'Bearer token');
 if(url.includes('/fields?'))data={items:fields};
 else if(url.includes('/records/search?'))data={items:duplicate?[{record_id:'recOld'}]:[]};
 else if(url.endsWith('/medias/upload_all')){
  assert(options.body instanceof FormData);assert(!options.headers['Content-Type']);
  const form=options.body;assert.equal(form.get('parent_node'),'AppToken');assert.equal(form.get('parent_type'),'bitable_image');assert.equal(form.get('size'),'6');assert.equal(form.get('file').type,'image/jpeg');
  uploads.push(form.get('file_name'));
  if(mode==='uploadDenied'||(mode==='secondDenied'&&uploads.length===2))return Response.json({code:99991672,msg:'Access denied'});
  if(mode==='missingToken')return Response.json({code:0,data:{}});
  data={file_token:'file'+uploads.length};
 }else if(url.endsWith('/records')){writes.push(JSON.parse(options.body));data={record:{record_id:'recNew'}}}
 else throw Error('Unexpected route: '+url);
 return Response.json({code:0,data});
};
(async()=>{
 const result=await new f.Client(config).save({...note,images:[...note.images,note.images[0]]});
 assert.equal(result.attachmentCount,2);assert.deepEqual(uploads,['note-01.jpg','note-02.jpg']);assert.deepEqual(writes[0].fields['封面截图'],[{file_token:'file1'},{file_token:'file2'}]);
 duplicate=true;uploads=[];downloads=[];writes=[];assert.equal((await new f.Client(config).save(note)).duplicate,true);assert.equal(downloads.length,0);assert.equal(uploads.length,0);assert.equal(writes.length,0);duplicate=false;
 for(mode of ['oversize','streamOversize','html','downloadDenied','uploadDenied','secondDenied','missingToken']){uploads=[];writes=[];await assert.rejects(new f.Client(config).save(note),/未新增笔记记录/);assert.equal(writes.length,0)}
 mode='ok';uploads=[];downloads=[];await new f.Client({...config,mapping:{...mapping,attachments:''}}).save(note);assert.equal(downloads.length,0);assert.equal(uploads.length,0);
 uploads=[];await new f.Client(config).save({...note,images:[]});assert.equal(uploads.length,0);assert(!('封面截图' in writes.at(-1).fields));
 writes=[];await assert.rejects(new f.Client(config).save({...note,images:[note.images[0],'https://evil.test/image']}),/仅支持/);assert.equal(uploads.length,0);assert.equal(writes.length,0);
 console.log('PASS: attachment mapping, ordered multipart uploads, duplicate/no-image paths, bounded public CDN downloads, invalid images and upload failures prevent record creation');
})().catch(error=>{console.error(error);process.exitCode=1});

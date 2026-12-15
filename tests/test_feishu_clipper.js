const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
vm.runInThisContext(fs.readFileSync('extensions/lumi-clipper/feishu.js','utf8'));
const f=globalThis.lumiFeishu;
const tableUrl='https://example.feishu.cn/base/AppToken?table=tblNotes&view=vewDefault';
const config={appId:'cli_test',appSecret:'test-secret',tableUrl};
const fields=[{field_id:'title',field_name:'笔记名称',type:1,is_primary:true},{field_id:'body',field_name:'正文',type:1},{field_id:'url',field_name:'来源链接',type:15},{field_id:'images',field_name:'图片链接',type:1},{field_id:'id',field_name:'笔记ID',type:1},{field_id:'date',field_name:'采集时间',type:5}];
const mapping=f.suggest(fields),note={title:'合肥美食🐼',body:'正文\n第二段',sourceUrl:'https://www.xiaohongshu.com/explore/6ac0c4c500000000140399b7?xsec_token=kept',noteId:'6ac0c4c500000000140399b7',images:['https://cdn.example/1.jpg','https://cdn.example/2.jpg']};
assert.equal(f.target(tableUrl).tableId,'tblNotes');
for(const url of ['https://feishu.cn.evil.test/base/App?table=tblTest','http://example.feishu.cn/base/App?table=tblTest','https://user:pass@example.feishu.cn/base/App?table=tblTest','https://example.feishu.cn/wiki/Node?table=tblTest','https://example.feishu.cn/base/App'])assert.throws(()=>f.target(url));
const values=f.recordFields(note,fields,mapping,1234567890000);
assert.equal(values['笔记名称'],note.title);assert.equal(values['正文'],note.body);assert.equal(values['图片链接'],note.images.join('\n'));assert.deepEqual(values['来源链接'],{text:note.title,link:note.sourceUrl});assert.equal(values['采集时间'],1234567890000);
assert.throws(()=>f.recordFields(note,fields,{...mapping,body:''}),/正文/);
assert.throws(()=>f.recordFields(note,fields,{...mapping,body:mapping.title}),/同一个/);
let calls=[],duplicate=false,fail=false;
global.fetch=async(url,options)=>{
 calls.push({url,options});
 if(fail)return {ok:true,json:async()=>({code:91403,msg:'Forbidden'})};
 let data={};
 if(url.endsWith('/auth/v3/tenant_access_token/internal'))return {ok:true,json:async()=>({code:0,tenant_access_token:'fake-token'})};
 if(url.includes('/fields?'))data={items:fields,has_more:false};
 else if(url.includes('/records/search?'))data={items:duplicate?[{record_id:'recExisting'}]:[]};
 else if(url.endsWith('/records')){assert.equal(JSON.parse(options.body).fields['正文'],note.body);data={record:{record_id:'recNew'}}}
 return {ok:true,json:async()=>({code:0,data})};
};
(async()=>{
 const client=new f.Client({...config,mapping});
 assert.equal((await client.save(note)).recordId,'recNew');
 assert.equal(calls.filter(c=>c.url.endsWith('/records')).length,1);
 assert(calls.filter(c=>!c.url.endsWith('/internal')).every(c=>c.options.headers.Authorization==='Bearer fake-token'));
 duplicate=true;calls=[];
 assert.equal((await client.save(note)).duplicate,true);assert(!calls.some(c=>c.url.endsWith('/records')));
 fail=true;await assert.rejects(new f.Client(config).fields(),/91403/);
 console.log('PASS: Feishu URL boundaries, field matching/types/order, token auth, record creation, duplicate lookup and permission failure');
})().catch(error=>{console.error(error);process.exitCode=1});

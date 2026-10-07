const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {runInNewContext}=require('node:vm');
const ts=require('../web/frontend/node_modules/typescript');
const source=readFileSync(join(__dirname,'../web/frontend/src/lib/store.ts'),'utf8');
const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function storage(initial={}) {
  const values=new Map(Object.entries(initial));
  return {getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key),values};
}
function boot(local=storage()) {
  const exports={};let brand='A';
  runInNewContext(code,{exports,require:()=>({getWorkspaceBrand:()=>brand}),localStorage:local,Date,Math,Set,Map});
  return {api:exports,local,setBrand:id=>{brand=id;}};
}
const session=(id,brandId,messages=[])=>({id,brandId,title:id,created:1,messages});
test('migration backs up history, preserves reliable ownership and is idempotent',()=>{
  const original=[session('old'),session('known','B')];
  const draft={title:'old draft',body:'text'};
  const local=storage({lumi_sessions:JSON.stringify(original),lumi_publish_draft:JSON.stringify(draft),lumi_active_session:'old'});
  const {api,setBrand}=boot(local);
  api.migrateWorkspaceStorage('A');api.migrateWorkspaceStorage('A');
  assert.deepEqual(JSON.parse(local.getItem('lumi_sessions')).map(s=>s.brandId),['A','B']);
  assert.equal(JSON.parse(local.getItem('lumi_workspace_backup_v1')).sessions[0].brandId,undefined);
  assert.equal(api.loadPublishDraft().title,'old draft');
  assert.equal(api.loadActiveId(),'old');
  setBrand('B');assert.equal(api.loadPublishDraft().title,'');
});
test('quota failure retains old draft and leaves migration retryable',()=>{
  const local=storage({lumi_publish_draft:'{"title":"precious"}'});
  const write=local.setItem;local.setItem=(key,value)=>{if(key==='lumi_publish_draft:A')throw new Error('quota');write(key,value);};
  const {api}=boot(local);
  assert.throws(()=>api.migrateWorkspaceStorage('A'),/quota/);
  assert.equal(local.getItem('lumi_workspace_migration_v1'),null);
  assert.equal(local.getItem('lumi_publish_draft'),' {"title":"precious"}'.trim());
  local.setItem=write;api.migrateWorkspaceStorage('A');
  assert.equal(api.loadPublishDraft().title,'precious');
});
test('empty-session pruning and history limits apply independently to each brand',()=>{
  const {api,local}=boot();
  const rows=[session('A-empty','A'),session('B-empty','B'),session('A-other','A')];
  api.rememberLoadedSessions(rows);api.saveSessions(rows);
  assert.deepEqual(JSON.parse(local.getItem('lumi_sessions')).map(s=>s.id),['A-empty','B-empty']);
});
test('each brand has its own draft and active conversation',()=>{
  const {api,setBrand}=boot();
  api.savePublishDraft({title:'draft A'});api.saveActiveId('chat A');
  setBrand('B');api.savePublishDraft({title:'draft B'});api.saveActiveId('chat B');
  assert.equal(api.loadPublishDraft().title,'draft B');assert.equal(api.loadActiveId(),'chat B');
  setBrand('A');assert.equal(api.loadPublishDraft().title,'draft A');assert.equal(api.loadActiveId(),'chat A');
});
test('a background response changes its original brand without overwriting another tab',()=>{
  const initial=[session('a','A',[{role:'user',content:'A'}]),session('b','B',[{role:'user',content:'B'}])];
  const local=storage({lumi_sessions:JSON.stringify(initial)});
  const first=boot(local),second=boot(local);
  first.api.rememberLoadedSessions(initial);second.api.rememberLoadedSessions(initial);
  const changedB=JSON.parse(JSON.stringify(initial));changedB[1].messages.push({role:'assistant',content:'B answer'});
  second.setBrand('B');second.api.saveSessions(changedB);
  const changedA=JSON.parse(JSON.stringify(initial));changedA[0].messages.push({role:'assistant',content:'A answer'});
  first.setBrand('B');first.api.saveSessions(changedA);
  const saved=JSON.parse(local.getItem('lumi_sessions'));
  assert.equal(saved[0].messages[1].content,'A answer');assert.equal(saved[1].messages[1].content,'B answer');
});

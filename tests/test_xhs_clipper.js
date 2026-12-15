const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');
vm.runInThisContext(fs.readFileSync('extensions/lumi-clipper/xiaohongshu.js','utf8'));
const x=lumiXhs,id='6ac0c4c500000000140399b7',url='https://www.xiaohongshu.com/explore/'+id;
const note={noteId:id,title:'中文🐼',desc:'正文✨\n第二段 #话题',user:{nickName:'作者'},imageList:[{infoList:[{imageScene:'WB_DFT',url:'//sns-webpic-qc.xhscdn.com/1.jpg'}]},{urlDefault:'https://sns-webpic-qc.xhscdn.com/2.webp'},{url:'https://sns-webpic-qc.xhscdn.com/1.jpg'}],tagList:[{name:'话题'}]};
const state={note:{noteDetailMap:{wrong:{note:{...note,noteId:'wrong',desc:'不应采集'}},[id]:{note}}}};
const n=x.fromState(state,id,url);assert.equal(n.body,note.desc);assert.equal(n.author,'作者');assert.equal(n.images.length,2);assert.deepEqual(n.tags,['话题']);assert.deepEqual(n.imageOrder,[1,2]);
assert.equal(x.fromState(state,'missing',url),null);assert.equal(x.fromState({note:{noteDetailMap:{[id]:{note:{...note,noteId:'other'}}}}},id,url),null);
assert.equal(x.fromState({value:{note:{noteDetailMap:{_value:{[id]:{note:{_rawValue:note}}}}}}},id,url).title,'中文🐼');
assert.equal(x.fromState({noteData:{data:{noteData:note}}},id,url).body,note.desc);
const htmlState=structuredClone(state);htmlState.note.noteDetailMap[id].note.title='中文🐼 undefined } "';
const html='<script>window.__INITIAL_STATE__ = '+JSON.stringify(htmlState)+';</script>';
assert.equal(x.parseState(html).note.noteDetailMap[id].note.title,'中文🐼 undefined } "');
assert.deepEqual(x.parseState('<script>window.__INITIAL_STATE__={"missing":undefined,"nan":NaN,"infinite":Infinity,"text":"undefined NaN Infinity"};</script>'),{missing:null,nan:null,infinite:null,text:'undefined NaN Infinity'});
assert.equal(x.parseState('window.__INITIAL_STATE__={broken}'),null);assert.equal(x.parseState('window.__INITIAL_STATE__={"broken":1'),null);
for(const p of ['/explore/','/search_result/','/discovery/item/','/user/profile/6ac0c4c500000000140399b8/']){
 const link='https://www.xiaohongshu.com'+p+id+'?xsec_token=kept&xsec_source=pc_search';
 assert.equal(x.noteId(link),id);assert(x.isLink(link));
 assert.equal(x.fromState(state,id,link).sourceUrl,link);
}
const searchPage='https://www.xiaohongshu.com/search_result?keyword=合肥必吃榜top1&source=web_ai_search_result&type=51';
assert.equal(x.noteId(searchPage),'');assert(!x.isLink(searchPage));
assert(x.isLink('https://xhslink.cn/o/example'));assert(!x.isLink('https://xiaohongshu.com.evil.org/explore/'+id));assert(!x.isLink('https://www.xiaohongshu.com/user/profile/author'));
assert.equal(x.fromState({noteData:{data:{noteData:{...note,desc:'#金钱腱[话题]# 🐼'}}}},id,url).body,'#金钱腱 🐼');
console.log('PASS: state variants, reactive values, Chinese/emoji, identity isolation, image fields/order, HTML tokens, malformed data, note/short URL detection');

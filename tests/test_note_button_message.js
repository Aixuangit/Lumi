const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const id = '6ac0c4c500000000140399b7';
const noteUrl = 'https://www.xiaohongshu.com/explore/' + id;
let listener, currentUrl = noteUrl, captures = 0;
const event = { addListener() {} };
const context = vm.createContext({
 URL,
 chrome: {
  runtime: { id: 'extension', getURL:path=>'chrome-extension://extension/'+path, onInstalled: event, onStartup: event, onMessage: { addListener(fn) { listener = fn; } } },
  action: { onClicked: event }, contextMenus: { onClicked: event },
  storage: {local:{async setAccessLevel(){}}},
  sidePanel: {async setPanelBehavior(){}},
  tabs: { async get() { return { id: 1, url: currentUrl }; } },
 },
});
context.importScripts = (...files) => {
 for (const file of files) vm.runInContext(fs.readFileSync('extensions/lumi-clipper/' + file, 'utf8'), context);
};
vm.runInContext(fs.readFileSync('extensions/lumi-clipper/background.js', 'utf8'), context);
context.saveCurrentNote = async () => { captures++; return {ok:true}; };
function send(url, options = {}) {
 return new Promise(resolve => listener(
  { type: 'captureCurrentNote', targetUrl: noteUrl, ...options.message },
  { id: 'extension', frameId: 0, tab: { id: 1 }, url, ...options.sender }, resolve,
 ));
}
(async () => {
 for (const path of ['/search_result?keyword=test', '/user/profile/author']) {
  assert.equal((await send('https://www.xiaohongshu.com' + path)).ok, true);
 }
 assert.equal(captures, 2);
 assert.match((await send(noteUrl,{message:{type:'sidepanelCapture',destination:'feishu',tabId:1}})).error,/侧边栏/);
 assert.match((await send(noteUrl, { sender: { frameId: 1 } })).error, /详情页/);
 assert.match((await send('https://www.xiaohongshu.com.evil.test/explore/' + id)).error, /详情页/);
 assert.match((await send('http://www.xiaohongshu.com/explore/' + id)).error, /详情页/);
 currentUrl = 'https://www.xiaohongshu.com/search_result?keyword=test';
 assert.match((await send(noteUrl)).error, /打开笔记详情/);
 currentUrl = noteUrl.replace(id, '6ac10b760000000002012783');
 assert.match((await send(noteUrl)).error, /页面已切换/);
 assert.equal(captures, 2);
 console.log('PASS: SPA search/profile senders, top-frame/origin validation, closed and switched notes');
})().catch(error => { console.error(error); process.exitCode = 1; });

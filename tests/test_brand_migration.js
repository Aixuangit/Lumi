const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { test } = require('node:test');

const html = readFileSync(join(__dirname, '../web/frontend/index.html'), 'utf8');
const bootstrap = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function storage(entries = {}) {
  const values = new Map(Object.entries(entries));
  return {
    get length() { return values.size; },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

function boot(localStorage, sessionStorage) {
  runInNewContext(bootstrap, {
    localStorage,
    sessionStorage,
    window: { localStorage, sessionStorage, matchMedia: () => ({ matches: false }) },
    document: { documentElement: { dataset: {}, style: {} } },
  });
}

test('rename preserves chat history, drafts, preferences and pending turns', () => {
  const local = storage({ easel_sessions: '[{"id":"chat-1"}]', easel_publish_draft: '{"title":"draft"}', easel_theme: 'dark', unrelated: 'keep' });
  const session = storage({ 'easel_pending_turn:chat-1': 'turn-1' });
  boot(local, session);
  assert.equal(local.getItem('lumi_sessions'), '[{"id":"chat-1"}]');
  assert.equal(local.getItem('lumi_publish_draft'), '{"title":"draft"}');
  assert.equal(local.getItem('lumi_theme'), 'dark');
  assert.equal(session.getItem('lumi_pending_turn:chat-1'), 'turn-1');
  assert.equal(local.getItem('easel_sessions'), null);
  assert.equal(local.getItem('unrelated'), 'keep');
  boot(local, session);
  assert.equal(local.getItem('lumi_sessions'), '[{"id":"chat-1"}]');
});

test('existing Lumi values are preserved alongside conflicting legacy data', () => {
  const local = storage({ lumi_sessions: 'new', easel_sessions: 'old' });
  boot(local, storage());
  assert.equal(local.getItem('lumi_sessions'), 'new');
  assert.equal(local.getItem('easel_sessions'), 'old');
});

test('unavailable local storage does not prevent session migration or page loading', () => {
  const local = { get length() { throw new Error('blocked'); }, getItem() { throw new Error('blocked'); } };
  const session = storage({ easel_tab_session: 'tab-1' });
  boot(local, session);
  assert.equal(session.getItem('lumi_tab_session'), 'tab-1');
});

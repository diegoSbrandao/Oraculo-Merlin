'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDemo } = require('../renderer/demo-data');
const { createServer } = require('./serve');
const { quota, windows } = require('../shared/consumption');

test('synthetic sessions and scores are internally consistent', () => {
  const state = createDemo(1800000000000);
  assert.equal(state.sessions.length, 26);
  assert.equal(new Set(state.sessions.map(s => s.key)).size, 26);
  assert.equal(state.settings.autoTitles, false);
  for (const s of state.sessions) {
    assert.equal(s.tokens, s.modelTokens.reduce((n, [, tokens]) => n + tokens, 0));
    assert.ok(!('cwd' in s));
    if (s.practice) assert.equal(s.practice.score, s.practice.items.filter(x => x.ok).reduce((n, x) => n + x.weight, 0));
  }
});
test('quota distinguishes missing, expired and exhausted data', () => {
  const now = Date.now();
  assert.equal(quota(100, now + 10000, now, true, now).remaining, 0);
  assert.equal(quota(20, now - 1, now, true, now).remaining, null);
  assert.equal(windows({ quotas: { gemini: { primary: null } } }, 'gemini')[0].remaining, null);
});
test('demo instances do not share mutations', () => {
  const first = createDemo(), second = createDemo();
  first.sessions[0].title = 'changed';
  assert.notEqual(first.sessions[0].title, second.sessions[0].title);
});
test('local server exposes only presentation assets, refuses writes and traversal', async () => {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(base + '/')).status, 200);
    assert.equal((await fetch(base + '/package.json')).status, 403);
    assert.equal((await fetch(base + '/.git/config')).status, 403);
    assert.equal((await fetch(base + '/renderer/%2e%2e%5cpackage.json')).status, 403);
    assert.equal((await fetch(base + '/', { method: 'POST', body: 'x' })).status, 405);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

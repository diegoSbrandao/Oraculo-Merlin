'use strict';
// Terminals waiting for the user, from fixture Claude Code and Codex logs.
// Usage: node scripts/test-waiting.js
const assert = require('assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const { WaitingWatcher } = require('../waiting');
let checks = 0; const ok = (v, label) => { assert.ok(v, label); checks++; };
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wait-'));
const T0 = Date.now(), iso = ms => new Date(ms).toISOString(), line = o => JSON.stringify(o) + '\n';
const claudeDir = path.join(home, '.claude', 'projects', 'C--app'); fs.mkdirSync(claudeDir, { recursive: true });
const codexDir = path.join(home, '.codex', 'sessions', '2026', '11', '20'); fs.mkdirSync(codexDir, { recursive: true });
const write = (file, text, mtime) => { fs.writeFileSync(file, text); const d = new Date(mtime); fs.utimesSync(file, d, d); };
const user = (ts, text) => line({ type: 'user', timestamp: iso(ts), cwd: 'C:\\work\\loja', message: { role: 'user', content: text } });
const said = (ts, content, stop) => line({ type: 'assistant', timestamp: iso(ts), message: { id: 'm' + ts, model: 'claude-sonnet-5-5', stop_reason: stop, content } });

// Claude A: finished its turn (final text) -> reply
const A = path.join(claudeDir, 'aaaaaaaa-0000-0000-0000-000000000001.jsonl');
write(A, user(T0 - 120000, 'corrige o login') + said(T0 - 90000, [{ type: 'text', text: 'Pronto.' }], 'end_turn'), T0 - 90000);
// Claude B: tool call without result for 40 s -> stalled (maybe a permission prompt)
const B = path.join(claudeDir, 'bbbbbbbb-0000-0000-0000-000000000002.jsonl');
write(B, user(T0 - 60000, 'roda o deploy') + said(T0 - 50000, [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm run deploy' } }], 'tool_use'), T0 - 50000);
// Claude C: tool call 5 s ago -> still working, nothing to show
const C = path.join(claudeDir, 'cccccccc-0000-0000-0000-000000000003.jsonl');
write(C, user(T0 - 8000, 'lÃª o readme') + said(T0 - 5000, [{ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'README.md' } }], 'tool_use'), T0 - 5000);
// Claude D: asked a question -> question
const D = path.join(claudeDir, 'dddddddd-0000-0000-0000-000000000004.jsonl');
write(D, user(T0 - 30000, 'qual banco usar?') + said(T0 - 20000, [{ type: 'tool_use', id: 't3', name: 'AskUserQuestion', input: {} }], 'tool_use'), T0 - 20000);
// Claude E: tool ran and returned, the agent is thinking -> working
const E = path.join(claudeDir, 'eeeeeeee-0000-0000-0000-000000000005.jsonl');
write(E, user(T0 - 90000, 'testa') + said(T0 - 80000, [{ type: 'tool_use', id: 't4', name: 'Bash', input: { command: 'npm test' } }], 'tool_use') + line({ type: 'user', timestamp: iso(T0 - 70000), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't4', content: 'ok' }] } }), T0 - 70000);
// Claude subagent file: ignored
fs.mkdirSync(path.join(claudeDir, 'aaaaaaaa-0000-0000-0000-000000000001', 'subagents'), { recursive: true });
write(path.join(claudeDir, 'aaaaaaaa-0000-0000-0000-000000000001', 'subagents', 'agent-x.jsonl'), user(T0 - 50000, 'x') + said(T0 - 40000, [{ type: 'text', text: 'ok' }], 'end_turn'), T0 - 40000);
// Claude old session (5 h ago): outside the window
write(path.join(claudeDir, 'ffffffff-0000-0000-0000-000000000006.jsonl'), user(T0 - 5 * 3600000, 'x') + said(T0 - 5 * 3600000, [{ type: 'text', text: 'ok' }], 'end_turn'), T0 - 5 * 3600000);

// Codex F: task complete -> reply; Codex G: review thread -> ignored; Codex H: task running, quiet 90 s -> stalled
const codex = (id, meta, events, mtime) => write(path.join(codexDir, 'rollout-2026-11-20T10-00-00-' + id + '.jsonl'), line({ timestamp: iso(T0 - 600000), type: 'session_meta', payload: { id, cwd: 'C:\\work\\api', ...meta } }) + events.join(''), mtime);
const ev = (ts, type, extra) => line({ timestamp: iso(ts), type: 'event_msg', payload: { type, ...extra } });
codex('01a10000-0000-7000-8000-00000000000f', { thread_source: 'user' }, [ev(T0 - 300000, 'task_started'), ev(T0 - 200000, 'task_complete')], T0 - 200000);
codex('01a10000-0000-7000-8000-00000000000a', { thread_source: 'guardian_review' }, [ev(T0 - 300000, 'task_started'), ev(T0 - 200000, 'task_complete')], T0 - 200000);
codex('01a10000-0000-7000-8000-00000000000b', { thread_source: 'user' }, [ev(T0 - 100000, 'task_started'), ev(T0 - 95000, 'item_completed', { item: { type: 'CommandExecution', command: ['npm', 'run', 'migrate'] } })], T0 - 90000);

const both = () => Promise.resolve(new Set(['claude.exe', 'codex.exe']));
(async () => {
  const w = new WaitingWatcher({ home, now: () => T0, running: both });
  w.scan(); await new Promise(r => setTimeout(r, 50)); w.aliveAt = 0;
  let items = w.scan();
  const got = items.map(i => i.key.slice(0, 15) + '=' + i.kind).sort().join(' ');
  ok(got === 'claude:aaaaaaaa=reply claude:bbbbbbbb=stalled claude:dddddddd=question codex:01a10000-=reply codex:01a10000-=stalled' && items.some(i => i.key.endsWith('0f') && i.kind === 'reply') && items.some(i => i.key.endsWith('0b') && i.kind === 'stalled'), 'Detects reply, question and stalled; ignores working, subagents, reviews and old sessions (' + got + ')');
  ok(items.every(i => i.project === 'loja' || i.project === 'api'), 'Items carry the project name');
  ok(items[0].since <= items[items.length - 1].since, 'Oldest wait first');

  // Answering in the terminal (new prompt) clears that session.
  fs.appendFileSync(A, user(T0 - 1000, 'valeu, agora o logout'));
  ok(!w.scan().some(i => i.key.startsWith('claude:aaaaaaaa')), 'A new prompt clears the wait');

  // Dismiss hides until something new happens in that session.
  w.dismiss(['claude:dddddddd-0000-0000-0000-000000000004']);
  ok(!w.scan().some(i => i.key.startsWith('claude:dddddddd')), 'Dismissed wait stays hidden');
  fs.appendFileSync(D, line({ type: 'user', timestamp: iso(T0 - 500), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't3', content: 'Postgres' }] } }) + said(T0 - 100, [{ type: 'text', text: 'Feito com Postgres.' }], 'end_turn'));
  ok(w.scan().some(i => i.key.startsWith('claude:dddddddd') && i.kind === 'reply'), 'A new wait in the same session shows again');

  // With Claude Code's hook pointing here, a permission prompt is exact and the guess is off.
  const attention = path.join(home, 'attention.json');
  const hooked = new WaitingWatcher({ home, now: () => T0, running: both, attentionPath: attention, claudeHooks: true });
  hooked.scan(); await new Promise(r => setTimeout(r, 50)); hooked.aliveAt = 0;
  ok(!hooked.scan().some(i => i.key.startsWith('claude:bbbbbbbb')), 'With hooks, a silent tool call is not guessed as a prompt');
  fs.writeFileSync(attention, JSON.stringify({ kind: 'notification', ts: T0 - 30000 }));
  ok(hooked.scan().some(i => i.key.startsWith('claude:bbbbbbbb') && i.kind === 'approval'), 'Hook signal marks the pending tool call as an approval request');

  // No Claude process running: every Claude terminal is closed, nothing waits there.
  const closed = new WaitingWatcher({ home, now: () => T0, running: () => Promise.resolve(new Set(['codex.exe'])) });
  closed.scan(); await new Promise(r => setTimeout(r, 50)); closed.aliveAt = 0;
  ok(closed.scan().every(i => i.provider === 'codex'), 'Closed terminals (no process) do not count');
  console.log('PASS: ' + checks + ' waiting-terminal checks');
})().catch(e => { console.error(e); process.exit(1); });

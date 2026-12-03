'use strict';
// Usage: node scripts/test-sessions.js <empty-folder>
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oraculo-sessions-'));
// Arguments are intentionally ignored: this suite never deletes a supplied path.
process.env.CLAUDE_CONFIG_DIR = path.join(home, '.claude'); process.env.CODEX_HOME = path.join(home, '.codex');
os.homedir = () => home;
const line = o => JSON.stringify(o) + '\n', iso = ms => new Date(ms).toISOString(), now = Date.now();
const usage = { input_tokens: 1000000, output_tokens: 100000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const proj = path.join(home, '.claude', 'projects', 'p'); fs.mkdirSync(proj, { recursive: true });
const shared = line({ type: 'assistant', timestamp: iso(now - 9000), requestId: 'r1', message: { id: 'm1', model: 'claude-sonnet-5-5', usage, content: [] } });
fs.writeFileSync(path.join(proj, 'aaaaaaaa-0000-0000-0000-000000000001.jsonl'), line({ type: 'user', timestamp: iso(now - 10000), cwd: 'C:\\work\\app', message: { content: 'Primeira tarefa' } }) + shared);
// A resumed session repeats the same message: it must be counted once.
fs.writeFileSync(path.join(proj, 'aaaaaaaa-0000-0000-0000-000000000002.jsonl'), line({ type: 'user', timestamp: iso(now - 5000), cwd: 'C:\\work\\app', message: { content: 'Continuação' } }) + shared +
  line({ type: 'assistant', timestamp: iso(now - 4000), requestId: 'r2', message: { id: 'm2', model: 'modelo-sem-preco', usage, content: [] } }));
const cx = path.join(home, '.codex', 'sessions', '2026', '11', '17'); fs.mkdirSync(cx, { recursive: true });
fs.writeFileSync(path.join(cx, 'rollout-x-01a10000-0000-7000-8000-000000000003.jsonl'),
  line({ timestamp: iso(now - 3000), type: 'session_meta', payload: { id: '01a10000-0000-7000-8000-000000000003', cwd: 'C:\\work\\app', originator: 'Codex Desktop', thread_source: 'guardian_review', source: { subagent: { other: 'guardian' } } } }) +
  line({ timestamp: iso(now - 2000), type: 'event_msg', payload: { type: 'task_started' } }));

const sessions = require('../sessions');
let checks = 0; const ok = (v, m) => { assert.ok(v, m); checks++; };
sessions.listSessions().then(async list => {
  const first = list.find(s => s.id.endsWith('1')), second = list.find(s => s.id.endsWith('2')), guard = list.find(s => s.tool === 'codex');
  ok(list.length === 3, 'three sessions');
  ok(first.tokens === 1100000, 'first session tokens');
  ok(second.tokens === 1100000, 'resumed message counted once; only the new message is added');
  const sonnet = sessions.priceFor('claude-sonnet-5-5');
  ok(Math.abs(first.cost - (sonnet.input + sonnet.output * 0.1)) < 1e-9, 'cost uses the price table');
  ok(second.unpriced && second.cost === null, 'model without price is not estimated');
  ok(guard.sub && guard.subKind === 'guardian_review' && guard.resume === null, 'guardian review cannot be resumed');
  ok(first.resume === 'claude --resume ' + first.id && first.project === 'app', 'resume command and project');
  ok(list[0].id === guard.id, 'most recent first');
  const detail = await sessions.sessionDetail(first.key);
  ok(/# HANDOFF — Primeira tarefa/.test(detail.markdown) && /claude --resume/.test(detail.markdown), 'handoff markdown');
  await assert.rejects(sessions.sessionDetail('claude:../../x')); checks++;
  console.log('PASS: ' + checks + ' session list checks (dedupe, prices, subagents, handoff)');
}).catch(e => { console.error(e); process.exit(1); });

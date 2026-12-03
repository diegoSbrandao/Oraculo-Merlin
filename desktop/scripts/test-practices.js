'use strict';
// Good-practice score: criteria, weights and the "does not apply" rules.
// Usage: node scripts/test-practices.js
const assert = require('assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const P = require('../practices');
let checks = 0; const ok = (v, label) => { assert.ok(v, label); checks++; };

function session(tool, prompts, build) {
  const s = { tool, sub: false, nPrompts: 0, turns: 0, cmds: 0, cwd: '', sig: P.newSignals() };
  prompts.forEach((t, i) => { s.nPrompts++; s.turns++; P.notePrompt(s.sig, t, new Date(2026, 10, 20, 10, i).toISOString()); });
  if (build) build(s);
  return s;
}
const ids = r => r.items.map(i => i.id + (i.ok ? '+' : '-')).join(' ');

// Not graded: subagent, no prompts, greeting.
ok(P.scoreSession({ ...session('claude', ['Corrigir o login do app no arquivo src/login.js']), sub: true }) === null, 'Subagents have no score');
ok(P.scoreSession(session('claude', ['oi'])) === null, 'A greeting has no score');
ok(P.scoreSession(session('gemini', ['Corrigir o login do app no arquivo src/login.js'])) === null, 'Only Claude Code and Codex are graded');

// Specific prompt + verification asked + test after the last edit.
const project = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-'));
fs.writeFileSync(path.join(project, 'CLAUDE.md'), '# regras');
const good = session('claude', ['Corrija o erro de login em src/login.js: o botão não envia. Não mude a API. Rode npm test no fim.', 'Agora confira se o teste passou', 'Obrigado'], s => {
  s.cwd = project; s.cmds = 2; P.noteEdit(s.sig); P.noteCommand(s.sig, 'npm test'); s.sig.mainModels['claude-sonnet-5-5'] = 1;
});
let r = P.scoreSession(good);
ok(r.score === 100 && ids(r) === 'verify+ context+ memory+ focus+ corrections+ model+', 'Good Claude session scores 100 (' + ids(r) + ')');
ok(r.skipped.some(t => /Plano antes de editar: sessão pequena/.test(t)), 'Plan does not apply to a small session');
ok(r.items.every(i => i.sources.length && i.sources.every(x => /^https:\/\//.test(x.url))), 'Every criterion cites an official source');

// Vague prompt, no verification, test only BEFORE the edit, 3 corrections, 2 models.
const bad = session('claude', ['ajusta isso', 'não funcionou', 'ainda não está certo', 'continua dando erro'], s => {
  s.cmds = 1; P.noteCommand(s.sig, 'npm test'); P.noteEdit(s.sig); s.sig.mainModels.a = 1; s.sig.mainModels.b = 1;
});
r = P.scoreSession(bad);
ok(ids(r) === 'verify- context- focus+ corrections- model-', 'Weak Claude session fails the right criteria (' + ids(r) + ')');
ok(r.score === Math.round(10 / 70 * 100), 'Score = weight met / weight that applies (' + r.score + ')');
ok(/Nenhum teste reconhecido rodou depois da última alteração/.test(r.items[0].evidence), 'A test before the last edit does not count');

// Large task: plan mode or a plan request counts; Codex has no corrections/model criteria.
const large = session('codex', ['Implemente o checkout novo seguindo docs/checkout.md e rode os testes'], s => { for (let i = 0; i < 6; i++) P.noteEdit(s.sig); s.cmds = 3; s.sig.planMode = true; });
r = P.scoreSession(large);
ok(r.items.find(i => i.id === 'plan').ok && !r.items.some(i => i.id === 'corrections' || i.id === 'model'), 'Codex: plan mode counts; Claude-only criteria are left out (' + ids(r) + ')');
const noPlan = session('codex', ['Implemente o checkout novo seguindo docs/checkout.md'], s => { for (let i = 0; i < 6; i++) P.noteEdit(s.sig); });
ok(!P.scoreSession(noPlan).items.find(i => i.id === 'plan').ok, 'Large task without plan loses the plan criterion');

// Compaction or many days break "one task per conversation".
const long = session('codex', ['Revise o README.md do projeto', 'agora o CHANGELOG.md', 'e o package.json'], s => { s.sig.compactions = 1; });
ok(!P.scoreSession(long).items.find(i => i.id === 'focus').ok, 'A compaction fails "one task per conversation"');

// Signals from text.
ok(P.RX.correction.test('não funcionou de novo') && !P.RX.correction.test('funcionou, obrigado'), 'Correction pattern');
ok(P.RX.testCmd.test('node --check main.js') && P.RX.testCmd.test('electron scripts/test-ui.js out') && !P.RX.testCmd.test('git status'), 'Test command pattern');
console.log('PASS: ' + checks + ' good-practice score checks');

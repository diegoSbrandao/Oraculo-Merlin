'use strict';
// Session list for the expanded window. Reads the local Claude Code and Codex
// logs, adapted from the AI CLI Painel parsers. Runs inside the history worker.
const fs = require('fs'), path = require('path'), os = require('os'), zlib = require('zlib'), readline = require('readline');
const practices = require('./practices');

const HOME = () => os.homedir();
const DIRS = () => ({
  claude: process.env.CLAUDE_CONFIG_DIR || path.join(HOME(), '.claude'),
  codex: process.env.CODEX_HOME || path.join(HOME(), '.codex'),
});

// ---------- prices ----------
let PRICES = null;
function prices() {
  if (PRICES) return PRICES;
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'prices.json'), 'utf8'));
    PRICES = (raw.modelos || []).filter(p => typeof p?.match === 'string' && p.match.trim()).sort((a, b) => b.match.length - a.match.length);
  } catch { PRICES = []; }
  return PRICES;
}
function priceFor(model) {
  const id = String(model || '').toLowerCase();
  return prices().find(p => {
    const prefix = p.match.toLowerCase();
    if (id === prefix) return true;
    if (!id.startsWith(prefix)) return false;
    return /^-(?:\d{8}|\d{4}-\d{2}-\d{2})$/.test(id.slice(prefix.length));
  }) || null;
}
const longAt = model => priceFor(model)?.long?.acima_de || 0;
const bucket = () => ({ i: 0, cr: 0, w5: 0, w1: 0, o: 0, n: 0 });
function costOf(model, m) {
  const p = priceFor(model);
  if (!p || m.priceUncertain) return null;
  const rates = { i: 'input', cr: 'cache_read', w5: 'cache_write', w1: 'cache_write_1h', o: 'output' };
  let total = 0;
  for (const [usage, tariff] of [[m.b, p], [m.l, p.long || p]]) {
    for (const [key, rate] of Object.entries(rates)) {
      if (!usage[key]) continue;
      if (!Number.isFinite(tariff[rate]) || tariff[rate] < 0) return null;
      total += usage[key] * tariff[rate];
    }
  }
  return total / 1e6;
}

// ---------- helpers ----------
const trunc = (s, n) => (s.length > n ? s.slice(0, n) + ' […cortado]' : s);
const cleanCwd = c => { c = String(c || ''); return c.startsWith('\\\\?\\') ? c.slice(4) : c; };
function base(tool, file) {
  return { tool, file, id: '', title: '', cwd: '', start: '', end: '', turns: 0, nPrompts: 0, prompts: [], agent: [], files: [],
    activeMs: 0, cmds: 0, userAt: '', agentAt: '', sub: false, subKind: '', origin: '', ver: '', branch: '', models: Object.create(null), sig: practices.newSignals() };
}
function touch(s, ts) { if (!ts) return; if (!s.start || ts < s.start) s.start = ts; if (!s.end || ts > s.end) s.end = ts; }
function addPrompt(s, text, full, ts) {
  text = String(text || '').trim(); if (!text) return;
  s.nPrompts++; practices.notePrompt(s.sig, text, ts); if (ts && ts > s.userAt) s.userAt = ts;
  if (!full) { if (!s.prompts.length) s.prompts.push(trunc(text, 300)); return; }
  s.prompts.push(trunc(text, 4000)); if (s.prompts.length > 40) s.prompts.splice(3, 1);
}
function addAgent(s, text, full, ts) { if (!full) return; text = String(text || '').trim(); if (!text) return; if (ts && ts > s.agentAt) s.agentAt = ts; s.agent.push(trunc(text, 6000)); if (s.agent.length > 3) s.agent.shift(); }
function addFile(s, f, full) { if (full && f && typeof f === 'string' && s.files.length < 300 && !s.files.includes(f)) s.files.push(f); }
function addUsage(s, model, u) {
  model = model || 'desconhecido';
  const m = s.models[model] || (s.models[model] = { b: bucket(), l: bucket() });
  if (u.priceUncertain) m.priceUncertain = true;
  const th = longAt(model), k = th && u.p > th ? m.l : m.b;
  for (const f of ['i', 'cr', 'w5', 'w1', 'o']) k[f] += Math.max(0, u[f] || 0);
  k.n++;
}
function textOf(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map(x => (typeof x === 'string' ? x : x && typeof x.text === 'string' ? x.text : '')).filter(Boolean).join('\n');
  return '';
}
function eachLine(file, fn) {
  return new Promise((resolve, reject) => {
    const src = fs.createReadStream(file); let input = src;
    src.on('error', reject);
    if (file.endsWith('.zst')) {
      if (!zlib.createZstdDecompress) { src.destroy(); return resolve(); }
      input = src.pipe(zlib.createZstdDecompress()); input.on('error', reject);
    }
    const rl = readline.createInterface({ input, crlfDelay: Infinity });
    rl.on('line', l => { require('./history-progress')(); try { fn(l); } catch { /* skip malformed line */ } });
    rl.on('close', resolve);
  });
}
function walk(dir, test, out = [], depth = 0) {
  let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const f = path.join(dir, e.name);
    if (e.isDirectory() && !e.isSymbolicLink()) { if (depth < 8) walk(f, test, out, depth + 1); }
    else if (e.isFile() && test(f)) out.push(f);
  }
  return out;
}

// ---------- Codex ----------
function codexUsage(u) {
  const input = u.input_tokens || 0, cached = u.cached_input_tokens || 0, written = u.cache_write_input_tokens || 0;
  return { i: input - cached - written, cr: cached, w5: written, o: u.output_tokens || 0, p: input };
}
async function parseCodex(file, names, full) {
  const s = base('codex', file);
  let cur = null, prev = null, recSince = false, sawItems = false, metaDone = false;
  const fallbackPrompts = [], fallbackAgent = [];
  await eachLine(file, line => {
    if (line.length < 20) return;
    const isResp = line.slice(0, 200).includes('"type":"response_item"');
    // Context compaction (counted before big response items are skipped).
    if (isResp && line.slice(0, 300).includes('"type":"compaction"')) { s.sig.compactions++; return; }
    if (isResp && (sawItems || line.length > 60000)) return;
    const o = JSON.parse(line), t = o.type, p = o.payload || {}, ts = o.timestamp;
    touch(s, ts);
    if (t === 'world_state') {
      const st = p.state || {};
      if (st.collaboration_mode && st.collaboration_mode.mode === 'plan') s.sig.planMode = true;
      if (st.agents_md && st.agents_md.text) s.sig.agentsMd = true;
    } else if (t === 'session_meta') {
      if (metaDone) return; metaDone = true;
      s.id = p.id || p.session_id || ''; s.cwd = cleanCwd(p.cwd); s.origin = p.originator || ''; s.ver = p.cli_version || '';
      s.subKind = p.thread_source && p.thread_source !== 'user' ? p.thread_source : (typeof p.source === 'object' && p.source ? 'subagent' : '');
      s.sub = !!s.subKind; if (p.git && p.git.branch) s.branch = p.git.branch;
    } else if (t === 'turn_context') {
      if (p.model) { cur = p.model; s.sig.mainModels[p.model] = 1; } if (!s.cwd && p.cwd) s.cwd = cleanCwd(p.cwd);
      if (p.collaboration_mode && p.collaboration_mode.mode === 'plan') s.sig.planMode = true;
    } else if (t === 'token_usage_record') {
      if (!p.usage) return; recSince = true; addUsage(s, p.model || cur, codexUsage(p.usage));
    } else if (t === 'event_msg') {
      const k = p.type;
      if (k === 'token_count') {
        const info = p.info, total = info && info.total_token_usage; if (!total) return;
        let d = null; const last = info.last_token_usage;
        if (prev === null) { if (last && last.total_tokens === total.total_tokens) d = total; }
        else {
          d = {}; let negative = false;
          for (const f of ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens', 'output_tokens', 'reasoning_output_tokens']) { d[f] = (total[f] || 0) - (prev[f] || 0); if (d[f] < 0) negative = true; }
          if (negative) d = last || null;
        }
        prev = total;
        if (d && !recSince && ((d.input_tokens || 0) + (d.output_tokens || 0)) > 0) {
          const usage = codexUsage(d);
          if (last && d.input_tokens !== last.input_tokens && longAt(cur)) usage.priceUncertain = true;
          addUsage(s, cur, usage);
        }
        recSince = false;
      } else if (k === 'thread_settings_applied') { const m = p.thread_settings && p.thread_settings.model; if (m) cur = m; }
      else if (k === 'task_started') s.turns++;
      else if (k === 'task_complete') { if (p.last_agent_message) addAgent(s, p.last_agent_message, full, ts); s.activeMs += p.duration_ms || 0; }
      else if (k === 'thread_name_updated' && p.thread_name) s.title = p.thread_name;
      else if (k === 'user_message') fallbackPrompts.push([p.message, ts]);
      else if (k === 'agent_message') { if (full) fallbackAgent.push([p.message, ts]); }
      else if (k === 'item_completed' && p.item) {
        sawItems = true; const it = p.item;
        if (it.type === 'UserMessage') addPrompt(s, textOf(it.content), full, ts);
        else if (it.type === 'CommandExecution') { s.cmds++; practices.noteCommand(s.sig, it.command); }
        else if (it.type === 'FileChange') {
          practices.noteEdit(s.sig);
          const ch = it.changes;
          if (Array.isArray(ch)) ch.forEach(c => addFile(s, c && (c.path || c.file || c.file_path), full));
          else if (ch && typeof ch === 'object') Object.keys(ch).forEach(f => addFile(s, f, full));
          addFile(s, it.path, full);
        }
      }
    } else if (t === 'response_item' && p.type === 'message' && p.role === 'user') {
      const text = textOf(p.content); if (text && !/^\s*</.test(text)) fallbackPrompts.push([text, ts]);
    }
  });
  if (!s.nPrompts) fallbackPrompts.forEach(([x, at]) => addPrompt(s, x, full, at));
  if (!s.agent.length) fallbackAgent.slice(-3).forEach(([x, at]) => addAgent(s, x, full, at));
  if (!s.id) { const m = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl/.exec(file); s.id = m ? m[1] : path.basename(file); }
  if (names[s.id]) s.title = names[s.id];
  return s;
}
function codexNames(dir) {
  const names = {};
  try { for (const line of fs.readFileSync(path.join(dir, 'session_index.jsonl'), 'utf8').split('\n')) { try { const o = JSON.parse(line); if (o.id && o.thread_name) names[o.id] = o.thread_name; } catch {} } } catch {}
  return names;
}

// ---------- Claude Code ----------
async function parseClaude(file, full) {
  const s = base('claude', file);
  s.id = path.basename(file, '.jsonl'); s.origin = 'Claude Code';
  const parts = file.split(path.sep), si = parts.lastIndexOf('subagents');
  if (si > 0) { s.sub = true; s.subKind = 'subagent'; s.parent = parts[si - 1]; }
  const msgs = new Map(), uuids = new Set(), summaries = []; let n = 0, lastTs = 0;
  await eachLine(file, line => {
    n++; if (line.length < 10) return;
    const o = JSON.parse(line), ts = o.timestamp, t = o.type || '';
    if (ts) { touch(s, ts); const ms = Date.parse(ts); if (lastTs && ms - lastTs > 0 && ms - lastTs < 300000) s.activeMs += ms - lastTs; if (ms) lastTs = ms; }
    if (o.cwd && !s.cwd) s.cwd = o.cwd;
    if (o.gitBranch) s.branch = o.gitBranch;
    if (o.version) s.ver = o.version;
    if (o.uuid) uuids.add(o.uuid);
    if (o.isCompactSummary || (t === 'system' && o.subtype === 'compact_boundary')) s.sig.compactions++;
    if (o.permissionMode === 'plan') s.sig.planMode = true;
    if (t === 'summary') { if (o.summary) summaries.push([o.leafUuid, o.summary]); }
    else if (/title/i.test(t)) { const v = o.customTitle || o.aiTitle || o.title; if (typeof v === 'string' && v) s.title = v; }
    else if (t === 'user' && o.message) {
      if (o.isMeta || o.isCompactSummary || (o.isSidechain && !s.sub)) return;
      const c = o.message.content;
      const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter(x => x && x.type === 'text').map(x => x.text).join('\n') : '';
      if (text && !/^\s*<(local-command|command-|system-reminder|bash-|task-notification|user-prompt-submit-hook)/.test(text) && !/^Caveat: /.test(text)) addPrompt(s, text, full, ts);
    } else if (t === 'assistant' && o.message) {
      const m = o.message, u = m.usage;
      if (m.model && m.model !== '<synthetic>' && (!o.isSidechain || s.sub)) s.sig.mainModels[m.model] = 1;
      if (Array.isArray(m.content)) for (const b of m.content) {
        if (!b || b.type !== 'tool_use') continue;
        const name = b.name || '', input = b.input || {};
        if (/^(Bash|PowerShell)$/.test(name)) practices.noteCommand(s.sig, input.command);
        else if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(name)) practices.noteEdit(s.sig);
        else if (name === 'ExitPlanMode' || name === 'EnterPlanMode') s.sig.planMode = true;
      }
      if (u && m.model && m.model !== '<synthetic>') {
        const cc = u.cache_creation || {}, w1 = cc.ephemeral_1h_input_tokens || 0;
        let w5 = cc.ephemeral_5m_input_tokens; if (w5 == null) w5 = Math.max(0, (u.cache_creation_input_tokens || 0) - w1);
        msgs.set(m.id ? m.id + ':' + (o.requestId || '') : file + ':' + n, [m.model, u.input_tokens || 0, u.cache_read_input_tokens || 0, w5, w1, u.output_tokens || 0]);
      }
      if (Array.isArray(m.content)) for (const b of m.content) if (b && b.type === 'tool_use' && /^(Bash|PowerShell)$/.test(b.name || '')) s.cmds++;
      if (full && Array.isArray(m.content)) for (const b of m.content) {
        if (!b) continue;
        if (b.type === 'text') { if (!o.isSidechain || s.sub) addAgent(s, b.text, full, ts); }
        else if (b.type === 'tool_use' && /^(Edit|Write|MultiEdit|NotebookEdit)$/.test(b.name || '')) addFile(s, (b.input || {}).file_path || (b.input || {}).notebook_path, full);
      }
    }
  });
  if (!s.title) { const ok = summaries.filter(x => uuids.has(x[0])).pop(); if (ok) s.title = ok[1]; }
  s.turns = s.nPrompts;
  s.msgs = [...msgs];
  return s;
}

// ---------- list ----------
function listFiles() {
  const d = DIRS();
  const claude = walk(path.join(d.claude, 'projects'), f => f.endsWith('.jsonl'));
  const codex = [path.join(d.codex, 'sessions'), path.join(d.codex, 'archived_sessions')]
    .flatMap(dir => walk(dir, f => /rollout-.*\.jsonl(\.zst)?$/.test(path.basename(f))));
  return { claude, codex };
}
const toolLabel = s => s.tool === 'claude' ? 'Claude Code' : (s.origin || 'Codex');
function resumeCommand(s) {
  if (s.sub || !require('./security').validSessionId(s.id)) return null;
  return s.tool === 'claude' ? 'claude --resume ' + s.id : 'codex resume ' + s.id;
}
function view(s) {
  const models = []; let cost = 0, unpriced = false, tokens = 0;
  for (const [model, m] of Object.entries(s.models)) {
    let t = 0; for (const k of [m.b, m.l]) t += k.i + k.cr + k.w5 + k.w1 + k.o;
    if (!t) continue;
    models.push([model, t]); tokens += t;
    const c = costOf(model, m);
    if (c == null) unpriced = true; else cost += c;
  }
  models.sort((a, b) => b[1] - a[1]);
  const title = (s.title || (s.prompts[0] || '').split('\n').find(x => x.trim()) || (s.sub ? 'Subagente' : '(sem prompt)')).trim().slice(0, 140);
  const cwd = s.cwd || '';
  return {
    key: s.tool + ':' + s.id, tool: s.tool, toolLabel: toolLabel(s), id: s.id, title, cwd,
    project: cwd ? cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || cwd : '(sem pasta)',
    start: s.start, end: s.end, turns: s.turns, prompts: s.nPrompts, activeMs: s.activeMs, sub: s.sub, subKind: s.subKind,
    models: models.map(m => m[0]), modelTokens: models, tokens, cost: cost > 0 ? cost : null, unpriced, resume: resumeCommand(s),
    practice: practices.scoreSession(s),
  };
}

const cache = new Map();
async function cached(file, parse) {
  let stat; try { stat = fs.statSync(file); } catch { return null; }
  const old = cache.get(file);
  if (old && old.size === stat.size && old.mtime === stat.mtimeMs) return old.value;
  let value = null; try { value = await parse(); } catch { value = null; }
  cache.set(file, { size: stat.size, mtime: stat.mtimeMs, value });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return value;
}

async function listSessions() {
  const { claude, codex } = listFiles(), names = codexNames(DIRS().codex), sessions = [];
  const alive = new Set([...claude, ...codex]);
  for (const file of cache.keys()) if (!alive.has(file)) cache.delete(file);
  for (const file of codex) { const s = await cached(file, () => parseCodex(file, names, false)); if (s) { if (names[s.id]) s.title = names[s.id]; sessions.push(s); } }
  const claudeSessions = [];
  for (const file of claude) { const s = await cached(file, () => parseClaude(file, false)); if (s) claudeSessions.push(s); }
  // A resumed Claude session repeats messages in more than one file: count each message once.
  const seen = new Set();
  for (const s of claudeSessions.sort((a, b) => String(a.start).localeCompare(String(b.start)))) {
    s.models = Object.create(null);
    for (const [key, [model, i, cr, w5, w1, o]] of s.msgs || []) { if (seen.has(key)) continue; seen.add(key); addUsage(s, model, { i, cr, w5, w1, o, p: i + cr + w5 + w1 }); }
    sessions.push(s);
  }
  return sessions.map(view).filter(v => v.tokens > 0 || v.turns > 0).sort((a, b) => String(b.end).localeCompare(String(a.end)));
}

// ---------- handoff ----------
const fmtDate = ts => { const d = new Date(ts); return isNaN(d) ? '?' : d.toLocaleString('pt-BR'); };
const fmtNumber = n => Math.round(n).toLocaleString('pt-BR');
// Short last messages that only confirm or close the work ("ok", "pronto, tudo
// ok?", "pode subir", "valeu").
const CLOSING = /^\s*(ok|okay|blz|beleza|pronto|perfeito|show|top|ótimo|otimo|valeu|obrigad[oa]|tudo (ok|certo)|pode (subir|fechar|mergear|encerrar)|isso|certo|fechado|feito|sim)(?![\wÀ-ú])[^\n]{0,60}$/i;
// Where the session stopped, from the log alone: who spoke last and whether
// the last request was only a confirmation.
function handoffState(s) {
  const lastPrompt = s.prompts[s.prompts.length - 1] || '';
  const answered = !!s.agentAt && (!s.userAt || s.agentAt >= s.userAt);
  const closing = answered && s.prompts.length > 1 && CLOSING.test(lastPrompt);
  const ago = Date.now() - Date.parse(s.end);
  const idle = Number.isFinite(ago) ? (ago < 3600000 ? Math.max(1, Math.round(ago / 60000)) + ' min' : ago < 172800000 ? Math.round(ago / 3600000) + ' h' : Math.round(ago / 86400000) + ' dias') : '?';
  if (closing) return { kind: 'done', idle, text: 'Concluída. O último pedido do usuário foi uma confirmação ("' + trunc(lastPrompt.replace(/\s+/g, ' '), 120) + '") e o agente respondeu. Não há pedido pendente no registro.' };
  if (answered) return { kind: 'answered', idle, text: 'O agente respondeu ao último pedido do usuário. Não há pedido sem resposta no registro; a resposta final (abaixo) diz se sobrou algo.' };
  return { kind: 'open', idle, text: 'O último pedido do usuário não tem resposta registrada. A sessão pode ter sido interrompida no meio desse pedido.' };
}
function handoffMarkdown(s, v) {
  const L = [], st = handoffState(s);
  L.push('# HANDOFF — ' + v.title, '',
    '> Gerado pelo Oráculo em ' + fmtDate(Date.now()) + '. Montado mecanicamente a partir do log da sessão (sem resumo por IA). Confira o estado real do projeto antes de confiar.', '',
    '## Origem',
    '- Ferramenta: ' + v.toolLabel + (s.ver ? ' v' + s.ver : ''),
    '- Modelo(s): ' + (v.models.join(', ') || 'não registrado'),
    '- Sessão: `' + s.id + '`',
    '- Pasta de trabalho: `' + (s.cwd || '?') + '`');
  if (s.branch) L.push('- Branch git: `' + s.branch + '`');
  L.push('- Período: ' + fmtDate(s.start) + ' → ' + fmtDate(s.end),
    '- Turnos: ' + v.turns + ' | Tokens: ' + fmtNumber(v.tokens) + ' | Custo equivalente de API: ' + (v.cost ? 'US$ ' + v.cost.toFixed(2) : 'n/d') + (v.unpriced && v.cost ? ' (parcial: há modelo sem preço)' : ''));
  if (v.resume) L.push('- Para retomar a sessão original: `' + v.resume + '` (dentro da pasta de trabalho)');
  L.push('', '## Situação ao gerar este handoff', '', '- ' + st.text, '- Última atividade registrada: há ' + st.idle + '.');
  L.push('', '## Objetivo inicial', '', s.prompts[0] || '(sem prompt registrado)', '');
  if (s.prompts.length > 1) {
    L.push('## Pedidos seguintes do usuário (ordem cronológica)', '');
    if (s.nPrompts > s.prompts.length) L.push('_' + (s.nPrompts - s.prompts.length) + ' pedidos intermediários omitidos (ficaram os 3 primeiros e os mais recentes)._', '');
    s.prompts.slice(1).forEach(p => L.push('- ' + trunc(p, 1500).replace(/\n/g, '\n  ')));
    L.push('');
  }
  L.push('## Últimas respostas do agente', '');
  if (s.agent.length) s.agent.forEach((a, i) => L.push('### Resposta ' + (i + 1) + ' de ' + s.agent.length, '', a, ''));
  else L.push('(nenhuma resposta registrada)', '');
  L.push('## Arquivos alterados na sessão', '');
  if (s.files.length) s.files.forEach(f => L.push('- `' + f + '`')); else L.push('(nenhuma alteração de arquivo registrada pelas ferramentas de edição)');
  L.push('', '_Arquivos criados ou alterados por comandos de terminal (scripts, shell) não aparecem nesta lista. Comandos executados na sessão: ' + (s.cmds || 0) + '._');
  L.push('', '## Instruções para quem assume', '',
    '1. Leia este documento inteiro antes de agir.',
    '2. Verifique o estado real (arquivos, `git status`, branches, PRs) sem alterar nada. O log pode estar atrás do disco: trabalho feito depois deste documento conta como feito.',
    st.kind === 'open'
      ? '3. O último pedido parece pendente. Confirme no estado real se ele já foi feito; se não foi, diga em poucas linhas o que vai fazer e continue dele.'
      : '3. A sessão parece concluída. Não refaça nem repita nada: responda em poucas linhas o que foi entregue, o estado atual que você conferiu e pergunte o que o usuário deseja fazer agora.',
    '4. Não reexecute builds, merges, publicações ou correções que já aparecem como feitos. Na dúvida, pergunte antes de alterar.', '');
  return L.join('\n');
}
function sessionFile(key) {
  const [tool, id] = String(key || '').split(/:(.*)/s);
  if (!['claude', 'codex'].includes(tool) || !/^[A-Za-z0-9][\w.-]{0,127}$/.test(id || '')) throw new Error('Sessão inválida');
  const { claude, codex } = listFiles();
  const file = tool === 'claude' ? claude.find(f => path.basename(f, '.jsonl') === id) : codex.find(f => f.includes(id));
  if (!file) throw new Error('Sessão não encontrada');
  return { tool, id, file };
}
async function sessionDetail(key) {
  const { tool, file } = sessionFile(key);
  const s = tool === 'claude' ? await parseClaude(file, true) : await parseCodex(file, codexNames(DIRS().codex), true);
  if (tool === 'claude') for (const [, [model, i, cr, w5, w1, o]] of s.msgs || []) addUsage(s, model, { i, cr, w5, w1, o, p: i + cr + w5 + w1 });
  const v = view(s);
  return { view: v, markdown: handoffMarkdown(s, v) };
}

// ---------- title input ----------
// What the title model reads: the project, the first request, the latest ones
// and the start of the last answer. Short on purpose (cost).
async function titleInput(key) {
  const { tool, file } = sessionFile(key);
  const s = tool === 'claude' ? await parseClaude(file, true) : await parseCodex(file, codexNames(DIRS().codex), true);
  const cut = (x, n) => { x = String(x || '').replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n) + '…' : x; };
  const L = ['Projeto (pasta): ' + (s.cwd ? s.cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() : '?'), '', 'Primeiro pedido: ' + cut(s.prompts[0], 600)];
  const later = s.prompts.slice(1).slice(-8);
  if (later.length) L.push('', 'Pedidos mais recentes (do mais antigo ao mais novo):', ...later.map(p => '- ' + cut(p, 300)));
  if (s.agent.length) L.push('', 'Início da última resposta do agente: ' + cut(s.agent[s.agent.length - 1], 400));
  return { text: L.join('\n'), prompts: s.nPrompts };
}

// ---------- skills ----------
// Local skills (user, Codex, Claude, Gemini, Codex plugins and the project
// folder and its parents) and signs of their use in the session log.
// Who a skill comes from, by where it is installed:
// - mine:   created or installed by you (~/.agents, ~/.claude/skills, ~/.codex/skills,
//           ~/.gemini/skills and the project folders);
// - claude: Claude Code plugins and skills synced from claude.ai;
// - openai: Codex system skills and Codex/OpenAI plugins;
// - gemini: Gemini CLI extensions.
function skillOrigin(file) {
  const p = file.replace(/\\/g, '/').toLowerCase();
  if (p.includes('/.claude/plugins/') || p.includes('/.claude/skills/synced/')) return 'claude';
  if (p.includes('/.codex/skills/.system/') || p.includes('/.codex/plugins/')) return 'openai';
  if (p.includes('/.gemini/extensions/')) return 'gemini';
  return 'mine';
}
// Which client reads the folder (for your own skills installed in several places).
function skillClient(file) {
  const p = file.replace(/\\/g, '/').toLowerCase();
  return p.includes('/.claude/') ? 'Claude Code' : p.includes('/.gemini/') ? 'Gemini' : p.includes('/.codex/') ? 'Codex' : p.includes('/.agents/') ? 'Codex e outros agentes' : 'projeto';
}
function skillCatalog(cwd) {
  const d = DIRS(), home = HOME(), gemini = path.join(home, '.gemini');
  const roots = [path.join(home, '.agents', 'skills'), path.join(d.codex, 'skills'), path.join(d.codex, 'plugins', 'cache'), path.join(d.claude, 'skills'), path.join(d.claude, 'plugins', 'cache'), path.join(gemini, 'skills'), path.join(gemini, 'extensions')];
  // Project skills: the session folder and its parents, stopping at the home
  // folder (whose skill folders are already in the list above).
  const homeKey = path.resolve(home).toLowerCase();
  if (cwd) for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    if (dir.toLowerCase() === homeKey || homeKey.startsWith(dir.toLowerCase().replace(/[\\/]*$/, path.sep))) break;
    for (const name of ['.agents', '.codex', '.claude', '.gemini']) roots.push(path.join(dir, name, 'skills'));
    if (path.dirname(dir) === dir) break;
  }
  const files = new Set(roots.flatMap(root => walk(root, file => path.basename(file).toLowerCase() === 'skill.md')));
  const list = [...files].map(file => {
    let text; try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] || '';
    const field = name => new RegExp('^' + name + ':\\s*(.+)$', 'm').exec(front)?.[1]?.trim().replace(/^["']|["']$/g, '');
    return { name: field('name') || path.basename(path.dirname(file)), description: (field('description') || '').slice(0, 400), path: file, origin: skillOrigin(file), clients: [skillClient(file)] };
  }).filter(Boolean);
  // The same skill copied to several places (or plugin versions) is listed once.
  const byKey = new Map();
  for (const s of list.sort((a, b) => a.path.length - b.path.length)) {
    const key = s.origin + ':' + s.name.toLowerCase(), seen = byKey.get(key);
    if (!seen) byKey.set(key, s);
    else { for (const c of s.clients) if (!seen.clients.includes(c)) seen.clients.push(c); (seen.copies = seen.copies || []).push(s.path); }
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- MCP servers ----------
// Configured by you (Claude Code user/project scopes, .mcp.json of the
// project, Codex config.toml, Gemini settings) or brought by the tools
// (Claude Code / Codex plugins, claude.ai connectors seen in the session).
const TOOL_MANAGED_MCP = new Set(['node_repl']); // written by the Codex app itself
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function mcpDetail(cfg) {
  if (!cfg || typeof cfg !== 'object') return '';
  if (cfg.url || cfg.httpUrl || cfg.serverUrl) { try { return new URL(cfg.url || cfg.httpUrl || cfg.serverUrl).host; } catch { return 'remoto'; } }
  const cmd = [cfg.command, ...(Array.isArray(cfg.args) ? cfg.args : [])].filter(x => typeof x === 'string').join(' ');
  return cmd ? path.basename(String(cfg.command)) + (cfg.args && cfg.args.length ? ' …' : '') : '';
}
function mcpCatalog(cwd) {
  const d = DIRS(), home = HOME(), out = [];
  const add = (name, origin, client, scope, cfg) => { if (name && !out.some(m => m.name === name && m.client === client)) out.push({ name, origin, client, scope, detail: mcpDetail(cfg) }); };
  const claudeJson = readJson(path.join(home, '.claude.json')) || {};
  for (const [name, cfg] of Object.entries(claudeJson.mcpServers || {})) add(name, 'mine', 'Claude Code', 'usuário', cfg);
  if (cwd && claudeJson.projects) {
    const want = path.resolve(cwd).toLowerCase();
    for (const [dir, p] of Object.entries(claudeJson.projects)) if (path.resolve(dir).toLowerCase() === want) for (const [name, cfg] of Object.entries(p.mcpServers || {})) add(name, 'mine', 'Claude Code', 'este projeto', cfg);
  }
  if (cwd) for (const [name, cfg] of Object.entries((readJson(path.join(cwd, '.mcp.json')) || {}).mcpServers || {})) add(name, 'mine', 'Claude Code', 'projeto (.mcp.json)', cfg);
  for (const [name, cfg] of Object.entries((readJson(path.join(d.claude, 'settings.json')) || {}).mcpServers || {})) add(name, 'mine', 'Claude Code', 'usuário', cfg);
  // Codex config.toml: [mcp_servers.NAME] tables (sub-tables like .env/.tools are skipped).
  let toml = ''; try { toml = fs.readFileSync(path.join(d.codex, 'config.toml'), 'utf8'); } catch {}
  for (const m of toml.matchAll(/^\[mcp_servers\.("?)([^\]."]+)\1\]\s*$/gm)) {
    const body = toml.slice(m.index + m[0].length).split(/^\[/m)[0];
    const command = /^\s*command\s*=\s*"([^"]*)"/m.exec(body)?.[1], url = /^\s*url\s*=\s*"([^"]*)"/m.exec(body)?.[1];
    add(m[2], TOOL_MANAGED_MCP.has(m[2]) ? 'openai' : 'mine', 'Codex', TOOL_MANAGED_MCP.has(m[2]) ? 'app do Codex' : 'config.toml', url ? { url } : { command });
  }
  for (const [name, cfg] of Object.entries((readJson(path.join(home, '.gemini', 'settings.json')) || {}).mcpServers || {})) add(name, 'mine', 'Gemini', 'settings.json', cfg);
  // Plugins: a .mcp.json inside an installed plugin.
  for (const [root, origin, client] of [[path.join(d.claude, 'plugins', 'cache'), 'claude', 'Claude Code'], [path.join(d.codex, 'plugins', 'cache'), 'openai', 'Codex']]) {
    for (const file of walk(root, f => path.basename(f) === '.mcp.json')) {
      const j = readJson(file) || {}, servers = j.mcpServers || j;
      const plugin = path.relative(root, file).split(path.sep).slice(0, 2).join('/');
      for (const [name, cfg] of Object.entries(servers)) if (cfg && typeof cfg === 'object') add(name, origin, client, 'plugin ' + plugin, cfg);
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
async function sessionSkills(key) {
  const { file } = sessionFile(key);
  let cwd = '';
  const evidence = new Map(), seen = [];
  // MCP calls in the session: Claude "mcp__<server>__<tool>" tool uses, Codex McpToolCall items.
  const mcpCalls = new Map();
  const countMcp = (server, client) => { if (!server) return; const k = client + '|' + server; mcpCalls.set(k, (mcpCalls.get(k) || 0) + 1); };
  await eachLine(file, line => {
    if (!cwd) { const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(line); if (m) { try { cwd = cleanCwd(JSON.parse('"' + m[1] + '"')); } catch {} } }
    if (line.includes('"tool_use"') && line.includes('"mcp__')) {
      try { const o = JSON.parse(line); if (o.type === 'assistant' && Array.isArray(o.message?.content)) for (const b of o.message.content) { const m = b && b.type === 'tool_use' && /^mcp__(.+?)__.+$/.exec(b.name || ''); if (m) countMcp(m[1], 'Claude Code'); } } catch {}
    } else if (line.includes('"McpToolCall"')) {
      try { const o = JSON.parse(line), it = o.payload?.item; if (it && it.type === 'McpToolCall') countMcp(it.server, 'Codex'); } catch {}
    }
    if (!/skill/i.test(line)) return;
    seen.push(line.length > 20000 ? line.slice(0, 20000) : line);
  });
  const available = skillCatalog(cwd);
  const mark = (skill, reason) => { if (!evidence.has(skill.path)) evidence.set(skill.path, new Set()); evidence.get(skill.path).add(reason); };
  const inspect = (o, depth = 0) => {
    if (!o || typeof o !== 'object' || depth > 30) return;
    const name = o.name || o.tool_name || '';
    const command = [o.command, o.cmd, o.file_path, o.path, o.arguments, /read|exec|shell|skill/i.test(name) ? JSON.stringify(o.input || {}) : ''].filter(x => typeof x === 'string').join(' ').replace(/\\\\/g, '/').replace(/\\/g, '/').toLowerCase();
    for (const skill of available) {
      if (command.includes(skill.path.replace(/\\/g, '/').toLowerCase())) mark(skill, 'Arquivo da skill referenciado numa chamada de ferramenta');
      if (/^skill$/i.test(name) && (o.input?.skill === skill.name || o.arguments === skill.name || String(o.input?.skill || '').endsWith(':' + skill.name))) mark(skill, 'Invocação da ferramenta Skill');
    }
    for (const value of Object.values(o)) if (value && typeof value === 'object') { if (Array.isArray(value)) value.forEach(item => inspect(item, depth + 1)); else inspect(value, depth + 1); }
  };
  for (const line of seen) { try { inspect(JSON.parse(line)); } catch {} }
  // MCP servers: configured ones plus the ones only seen in the session (claude.ai connectors, plugins).
  const mcps = mcpCatalog(cwd);
  for (const [k, calls] of mcpCalls) {
    const [client, server] = k.split('|');
    const pretty = server.replace(/^claude_ai_/, '').replace(/_/g, ' ');
    let m = mcps.find(x => x.client === client && (x.name === server || x.name.replace(/[^\w]/g, '_') === server));
    if (!m) {
      const connector = /^claude_ai_/.test(server), plugin = /^plugin_/.test(server);
      m = { name: connector ? pretty + ' (claude.ai)' : server, origin: connector || plugin ? (client === 'Codex' ? 'openai' : 'claude') : 'mine', client, scope: connector ? 'conector do claude.ai' : plugin ? 'plugin' : 'visto nesta sessão', detail: '' };
      mcps.push(m);
    }
    m.calls = (m.calls || 0) + calls;
  }
  return { cwd, available, mcps: mcps.sort((a, b) => (b.calls || 0) - (a.calls || 0) || a.name.localeCompare(b.name)),
    used: available.filter(skill => evidence.has(skill.path)).map(skill => ({ ...skill, evidence: [...evidence.get(skill.path)] })),
    note: 'Uso identificado por invocações da ferramenta Skill ou referências ao SKILL.md em chamadas de ferramentas. A lista de skills disponíveis no prompt não conta como uso. Logs incompletos e skills removidas podem não aparecer.' };
}

// ---------- analysis input ----------
// What the analysis model receives: the handoff document, the numbers of the
// session and the skills (used and available).
async function analysisInput(key) {
  const [{ view, markdown }, skills] = await Promise.all([sessionDetail(key), sessionSkills(key)]);
  const lines = [markdown.slice(0, 120000), '', '## Métricas da sessão',
    '- Tokens: ' + Math.round(view.tokens).toLocaleString('pt-BR') + ' | Custo equivalente de API: ' + (view.cost ? 'US$ ' + view.cost.toFixed(2) : 'sem estimativa') + ' | Tempo ativo: ' + Math.round(view.activeMs / 60000) + ' min | Turnos: ' + view.turns,
    '', '## Skills usadas (evidência no log)'];
  if (skills.used.length) skills.used.forEach(s => lines.push('- ' + s.name + ': ' + s.evidence.join('; ')));
  else lines.push('(nenhum uso identificado)');
  lines.push('', '## Skills disponíveis nesta máquina (nome: descrição)');
  for (const s of skills.available.slice(0, 150)) lines.push('- ' + s.name + ': ' + s.description.replace(/\s+/g, ' ').slice(0, 220));
  return { view, text: lines.join('\n') };
}

module.exports = { handoffState, titleInput, listSessions, sessionDetail, sessionSkills, analysisInput, skillCatalog, priceFor, costOf };

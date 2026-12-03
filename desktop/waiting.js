'use strict';
// Which terminals are stopped waiting for the user. Reads only the tail of the
// Claude Code and Codex session files written in the last hours:
// - "reply":    the agent finished its turn and the next move is yours
//               (Claude: last line is a final assistant message; Codex:
//               task_complete/turn_aborted after the last task_started).
// - "question": Claude asked something (AskUserQuestion) or showed a plan to
//               approve (ExitPlanMode) and is waiting for the answer.
// - "stalled":  a tool call (Claude) or a task (Codex) started and the file has
//               been silent for a while. It is usually a permission prompt in
//               the terminal, but can also be a long command; the text says so.
// - "approval": Claude Code's Notification hook fired (permission request or
//               idle prompt), when the hook writes to this app's folder.
// Subagents, reviews and sessions older than WINDOW_MS are ignored, and a tool
// with no process running (every terminal of it closed) has nothing waiting.
// Nothing of the conversation is kept: only the tool, the project and times.
const fs = require('fs'), path = require('path'), os = require('os'), { execFile } = require('child_process');
const { EventEmitter } = require('events');

const TAIL_BYTES = 128 * 1024;
const WINDOW_MS = 3 * 3600000;       // sessions written in the last 3 hours
const STALL_CLAUDE_MS = 45000;       // tool call without result for 45 s
const STALL_CODEX_MS = 90000;        // task without events for 90 s
const projectOf = cwd => (cwd ? String(cwd).replace(/^\\\\\?\\/, '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() : '');

function tail(file) {
  const stat = fs.statSync(file), size = Math.min(stat.size, TAIL_BYTES), buf = Buffer.alloc(size);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, size, stat.size - size); } finally { fs.closeSync(fd); }
  const lines = buf.toString('utf8').split('\n');
  if (stat.size > size) lines.shift();
  return lines.filter(Boolean);
}
function head(file, bytes = 65536) {
  const fd = fs.openSync(file, 'r'), buf = Buffer.alloc(bytes);
  try { return buf.subarray(0, fs.readSync(fd, buf, 0, bytes, 0)).toString('utf8'); } finally { fs.closeSync(fd); }
}

// Claude Code: the last meaningful line decides the state.
function claudeState(file) {
  let state = null, at = 0, cwd = '';
  const pending = new Map();
  for (const line of tail(file)) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.cwd) cwd = o.cwd;
    if (o.isSidechain) continue;
    const ts = Date.parse(o.timestamp); if (!Number.isFinite(ts)) continue;
    if (o.type === 'assistant' && o.message) {
      const content = Array.isArray(o.message.content) ? o.message.content : [];
      const tools = content.filter(c => c && c.type === 'tool_use');
      if (tools.length) {
        for (const t of tools) pending.set(t.id, t.name);
        const ask = tools.find(t => t.name === 'AskUserQuestion' || t.name === 'ExitPlanMode');
        state = ask ? 'question' : 'tool'; at = ts;
      } else if (content.some(c => c && c.type === 'text') && o.message.stop_reason !== 'tool_use') { state = 'reply'; at = ts; }
      else { state = 'working'; at = ts; }
    } else if (o.type === 'user' && o.message) {
      const c = o.message.content;
      const results = Array.isArray(c) ? c.filter(x => x && x.type === 'tool_result') : [];
      if (results.length) { for (const r of results) pending.delete(r.tool_use_id); if (!pending.size) { state = 'working'; at = ts; } }
      else if (!o.isMeta) { state = 'working'; at = ts; }
    } else if (o.type === 'system' && o.subtype === 'compact_boundary') { state = 'working'; at = ts; }
  }
  if (state === 'tool' && !pending.size) state = 'working';
  return state && { state, at, project: projectOf(cwd) };
}

// Codex: task_started opens a turn; task_complete or turn_aborted closes it.
function codexState(file) {
  let state = null, at = 0, last = 0, cwd = '';
  for (const line of tail(file)) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    const p = o.payload || {}, ts = Date.parse(o.timestamp);
    if (o.type === 'turn_context' && p.cwd) cwd = p.cwd;
    if (!Number.isFinite(ts)) continue;
    last = Math.max(last, ts);
    if (o.type !== 'event_msg') continue;
    if (p.type === 'task_started') { state = 'working'; at = ts; }
    else if (p.type === 'task_complete' || p.type === 'turn_aborted') { state = 'reply'; at = ts; }
    else if (p.type === 'item_completed' && p.item && p.item.type === 'UserMessage') { state = 'working'; at = ts; }
  }
  if (!cwd) { const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(head(file)); if (m) try { cwd = JSON.parse('"' + m[1] + '"'); } catch {} }
  return state && { state: state === 'working' ? 'tool' : state, at: state === 'working' ? last : at, project: projectOf(cwd) };
}
// Codex sessions started by another agent (subagents, reviews) are not yours to answer.
function codexIsUserSession(file) {
  const text = head(file, 16384);
  const source = /"thread_source":"([^"]*)"/.exec(text);
  if (source && source[1] !== 'user') return false;
  return !/"source":\{/.test(text.slice(0, text.indexOf('\n') + 1 || undefined));
}

function listProcesses() {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') return resolve(null);
    execFile('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true, timeout: 8000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => {
      if (err) return reject(err);
      resolve(new Set(String(out).split(/\r?\n/).map(l => (/^"([^"]+)"/.exec(l) || [])[1]).filter(Boolean)));
    });
  });
}

class WaitingWatcher extends EventEmitter {
  // claudeHooks: Claude Code's Notification hook writes to attentionPath, so
  // a Claude permission prompt is known exactly and the "stalled" guess is off.
  constructor({ home = os.homedir(), attentionPath = null, claudeHooks = false, now = () => Date.now(), running = null } = {}) {
    super();
    this.now = now; this.attentionPath = attentionPath; this.claudeHooks = claudeHooks;
    // running(): Promise<Set of process names>; null = Windows tasklist.
    this.runningFn = running || listProcesses; this.alive = null; this.aliveAt = 0;
    this.roots = [
      { tool: 'Claude Code', provider: 'claude', proc: /^claude(\.exe)?$/i, dir: path.join(process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'projects'), test: f => f.endsWith('.jsonl') && !f.split(path.sep).includes('subagents'), read: claudeState, stall: STALL_CLAUDE_MS, key: f => 'claude:' + path.basename(f, '.jsonl') },
      { tool: 'Codex', provider: 'codex', proc: /^codex(\.exe)?$/i, dir: path.join(process.env.CODEX_HOME || path.join(home, '.codex'), 'sessions'), test: f => /rollout-.*\.jsonl$/.test(f), read: codexState, stall: STALL_CODEX_MS, key: f => 'codex:' + ((/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/.exec(f) || [])[1] || path.basename(f)) },
    ];
    this.cache = new Map(); this.dismissed = new Map(); this.items = []; this.timer = null; this.userSession = new Map();
  }
  files(root) {
    const out = [], since = this.now() - WINDOW_MS;
    const walk = (dir, depth) => {
      let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory() && !e.isSymbolicLink()) { if (depth < 5 && e.name !== 'subagents') walk(full, depth + 1); }
        else if (e.isFile() && root.test(full)) { try { const st = fs.statSync(full); if (st.mtimeMs >= since) out.push({ file: full, mtime: st.mtimeMs, size: st.size }); } catch {} }
      }
    };
    walk(root.dir, 0);
    return out;
  }
  attention() {
    if (!this.attentionPath) return null;
    try { const a = JSON.parse(fs.readFileSync(this.attentionPath, 'utf8')); return a && a.kind !== 'clear' && this.now() - a.ts < 30 * 60000 ? a : null; } catch { return null; }
  }
  // Process names, refreshed at most every 15 s (async; the last answer is used meanwhile).
  refreshAlive() {
    if (this.aliveBusy || this.now() - this.aliveAt < 15000) return;
    this.aliveBusy = true;
    Promise.resolve().then(() => this.runningFn()).then(set => { this.alive = set; }, () => { this.alive = null; })
      .finally(() => { this.aliveBusy = false; this.aliveAt = this.now(); });
  }
  scan() {
    const now = this.now(), items = [], hook = this.attention();
    this.refreshAlive();
    for (const root of this.roots) {
      if (this.alive && ![...this.alive].some(name => root.proc.test(name))) continue;
      for (const f of this.files(root)) {
        if (root.provider === 'codex') {
          if (!this.userSession.has(f.file)) { try { this.userSession.set(f.file, codexIsUserSession(f.file)); } catch { this.userSession.set(f.file, false); } }
          if (!this.userSession.get(f.file)) continue;
        }
        let c = this.cache.get(f.file);
        if (!c || c.mtime !== f.mtime || c.size !== f.size) {
          let value = null; try { value = root.read(f.file); } catch {}
          c = { mtime: f.mtime, size: f.size, value }; this.cache.set(f.file, c);
        }
        const v = c.value; if (!v) continue;
        const key = root.key(f.file), quiet = now - Math.max(f.mtime, v.at);
        let kind = null;
        if (v.state === 'reply' || v.state === 'question') kind = v.state;
        else if (v.state === 'tool') {
          // The hook names its session; an older hook without it matches any pending Claude call.
          if (root.provider === 'claude' && hook && hook.ts >= v.at - 2000 && (!hook.session || key === 'claude:' + hook.session)) kind = 'approval';
          else if (quiet >= root.stall && !(root.provider === 'claude' && this.claudeHooks)) kind = 'stalled';
        }
        if (!kind) continue;
        const since = kind === 'stalled' ? Math.max(f.mtime, v.at) : v.at;
        if (this.dismissed.get(key) === since) continue;
        items.push({ key, provider: root.provider, tool: root.tool, project: v.project, kind, since });
      }
    }
    items.sort((a, b) => a.since - b.since);
    const sig = JSON.stringify(items);
    if (sig !== this.sig) { this.sig = sig; this.items = items; this.emit('update', items); }
    return items;
  }
  dismiss(keys) {
    for (const item of this.items) if (!keys || keys.includes(item.key)) this.dismissed.set(item.key, item.since);
    this.sig = ''; return this.scan();
  }
  start(intervalMs = 3000) { this.scan(); this.timer = setInterval(() => { try { this.scan(); } catch {} }, intervalMs); return this; }
  close() { clearInterval(this.timer); this.timer = null; }
}

module.exports = { WaitingWatcher, claudeState, codexState, codexIsUserSession, WINDOW_MS, STALL_CLAUDE_MS, STALL_CODEX_MS };

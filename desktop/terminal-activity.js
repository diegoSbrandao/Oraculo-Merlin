'use strict';
// Live view of what Claude Code and Codex are doing right now, for the mascot.
// Watches the local session folders and reads only the tail of the file that
// changed. Only a short description of the current action is kept (kind,
// tool, a file name, a command type or a short search term), never message
// text or command output.
const fs = require('fs'), path = require('path'), os = require('os');
const { EventEmitter } = require('events');

const TAIL_BYTES = 96 * 1024;
const projectOf = cwd => (cwd ? String(cwd).replace(/^file:\/\/\//, '').replace(/^\\\\\?\\/, '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() : '');
const short = (text, max) => { text = String(text || '').replace(/\s+/g, ' ').trim(); return text.length > max ? text.slice(0, max - 1) + '…' : text; };
const base = file => short(String(file || '').split(/[\\/]/).pop(), 32);

// Turns a shell command into what it means for the user.
const COMMANDS = [
  [/\bgit\s+push\b/, 'git', 'enviando o código para o GitHub'],
  [/\bgit\s+commit\b/, 'git', 'registrando um commit'],
  [/\bgit\s+(switch|checkout|branch)\b/, 'git', 'trocando de branch'],
  [/\bgit\s+(pull|fetch|merge|rebase|cherry-pick)\b/, 'git', 'sincronizando o repositório'],
  [/\bgit\s+(status|diff|log|show|add)\b/, 'git', 'conferindo as mudanças no git'],
  [/\bgh(\.exe)?["']?\s+pr\s+create\b/, 'git', 'abrindo um pull request'],
  [/\bgh(\.exe)?["']?\s+pr\s+merge\b/, 'git', 'mergeando um pull request'],
  [/\bgh(\.exe)?["']?\s+/, 'git', 'consultando o GitHub'],
  [/\b(npm|pnpm|yarn)\s+(run\s+)?test\b|\btest[-_\w]*\.(js|ts|mjs|py)\b|\bpytest\b|\bgo\s+test\b|\b(jest|vitest|playwright)\b|\bmvn\s+test\b|\bcargo\s+test\b/, 'test', 'rodando os testes'],
  [/\b(npm|pnpm|yarn)\s+(i|install|ci|add)\b|\bpip\s+install\b|\bwinget\s+install\b|\bchoco\s+install\b|\bgo\s+get\b/, 'install', 'instalando dependências'],
  [/\b(npm|pnpm|yarn)\s+(run\s+)?(build|dist)\b|\btsc\b|\bgo\s+build\b|\bmvn\s+(package|compile|install)\b|\bcargo\s+build\b|\bdotnet\s+build\b/, 'build', 'compilando o projeto'],
  [/\bnode\s+--check\b|\beslint\b|\bprettier\b/, 'test', 'checando a sintaxe do código'],
  [/\belectron(\.exe)?\b|\bnpm\s+start\b|\bStart-Process\b/, 'command', 'abrindo o app'],
  [/\bff(mpeg|probe)\b/, 'command', 'processando vídeo'],
  [/\b(rg|grep|findstr|Select-String)\b/, 'search', 'procurando no código'],
  [/\b(curl|wget|Invoke-WebRequest|Invoke-RestMethod)\b/, 'web', 'consultando a web'],
  [/\b(Stop-Process|taskkill|kill)\b/, 'command', 'encerrando um processo'],
  [/\b(ls|dir|Get-ChildItem|find|tree)\b/, 'list', 'listando arquivos'],
  [/\b(cat|head|tail|Get-Content|type)\b|\bsed\s+-n\b/, 'read', 'lendo arquivos'],
  [/\b(python|py|node|pwsh|powershell|bash)(\.exe)?\b/, 'command', 'rodando um script'],
];
function describeCommand(command, description) {
  const text = String(command || '').replace(/^\s*cd\s+[^;&|]+(&&|;)\s*/, '');
  for (const [pattern, kind, phrase] of COMMANDS) if (pattern.test(text)) return { kind, phrase };
  if (description) return { kind: 'command', phrase: short(description.charAt(0).toLowerCase() + description.slice(1), 44) };
  const head = text.trim().split(/\s+/).slice(0, 3).join(' ');
  return { kind: 'command', phrase: head ? 'rodando ' + short(head, 32) : 'rodando um comando' };
}
function hostOf(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } }

// Claude Code tool call -> action.
function describeClaudeTool(name, input = {}) {
  if (/^(Edit|MultiEdit|NotebookEdit)$/.test(name)) return { kind: 'edit', phrase: 'editando ' + (base(input.file_path || input.notebook_path) || 'arquivos') };
  if (name === 'Write') return { kind: 'edit', phrase: 'escrevendo ' + (base(input.file_path) || 'um arquivo') };
  if (name === 'Read') return { kind: 'read', phrase: 'lendo ' + (base(input.file_path) || 'arquivos') };
  if (name === 'Grep') return { kind: 'search', phrase: input.pattern ? 'procurando “' + short(input.pattern, 24) + '” no código' : 'procurando no código' };
  if (name === 'Glob' || name === 'LS') return { kind: 'list', phrase: 'listando arquivos' + (input.pattern ? ' (' + short(input.pattern, 20) + ')' : '') };
  if (/^(Bash|PowerShell)$/.test(name)) return describeCommand(input.command, input.description);
  if (name === 'BashOutput') return { kind: 'command', phrase: 'acompanhando um comando em segundo plano' };
  if (name === 'KillShell' || name === 'TaskStop') return { kind: 'command', phrase: 'encerrando um comando em segundo plano' };
  if (name === 'WebFetch') return { kind: 'web', phrase: 'lendo uma página' + (hostOf(input.url) ? ' de ' + hostOf(input.url) : ' da web') };
  if (name === 'WebSearch') return { kind: 'web', phrase: 'pesquisando “' + short(input.query, 28) + '” na web' };
  if (name === 'Task' || name === 'Agent') return { kind: 'agent', phrase: 'chamou um subagente' + (input.description ? ': ' + short(input.description, 36) : '') };
  if (name === 'Skill') return { kind: 'skill', phrase: 'usando a skill ' + short(input.skill || '', 28) };
  if (/^(TodoWrite|TaskCreate|TaskUpdate)$/.test(name)) return { kind: 'plan', phrase: 'organizando a lista de tarefas' };
  if (name === 'AskUserQuestion') return { kind: 'ask', phrase: 'te fazendo uma pergunta' };
  if (name === 'ExitPlanMode') return { kind: 'ask', phrase: 'esperando você aprovar o plano' };
  const mcp = /^mcp__([^_]+(?:_[^_]+)*)__(.+)$/.exec(name || '');
  if (mcp) return { kind: 'tool', phrase: 'usando ' + short(mcp[2].replace(/_/g, ' '), 28) };
  return { kind: 'tool', phrase: 'usando ' + short(name || 'uma ferramenta', 28) };
}
function tailLines(file) {
  const stat = fs.statSync(file), size = Math.min(stat.size, TAIL_BYTES), buffer = Buffer.alloc(size);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buffer, 0, size, stat.size - size); } finally { fs.closeSync(fd); }
  const lines = buffer.toString('utf8').split('\n');
  if (stat.size > size) lines.shift(); // first line may be cut
  return lines.filter(Boolean);
}

// Claude Code transcript: the last meaningful line decides the action.
function readClaude(file) {
  let result = null, cwd = '';
  for (const line of tailLines(file)) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.cwd) cwd = o.cwd;
    const at = Date.parse(o.timestamp); if (!Number.isFinite(at)) continue;
    if (o.isSidechain && !file.includes(path.sep + 'subagents' + path.sep)) continue;
    if (o.type === 'assistant' && o.message) {
      const content = Array.isArray(o.message.content) ? o.message.content : [];
      const tool = [...content].reverse().find(c => c && c.type === 'tool_use');
      if (tool) result = { ...describeClaudeTool(tool.name, tool.input || {}), at };
      else if (content.some(c => c && c.type === 'text')) result = { kind: o.message.stop_reason === 'tool_use' ? 'thinking' : 'done', at };
      else if (content.some(c => c && c.type === 'thinking')) result = { kind: 'thinking', at };
    } else if (o.type === 'user' && o.message) {
      const c = o.message.content;
      const isToolResult = Array.isArray(c) && c.some(x => x && x.type === 'tool_result');
      if (isToolResult) { if (result) result = { ...result, at }; }
      else if (!o.isMeta) {
        const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter(x => x && x.type === 'text').map(x => x.text).join('') : '';
        if (text && !/^\s*<(local-command|command-|system-reminder|bash-|task-notification)/.test(text)) result = { kind: 'prompt', at };
      }
    }
  }
  return result && { ...result, provider: 'claude', tool: 'Claude Code', project: projectOf(cwd) };
}

// Codex rollout: task and item events.
function codexCommand(item) {
  const command = Array.isArray(item.command) ? item.command[item.command.length - 1] : item.command;
  const parsed = Array.isArray(item.parsed_cmd) ? item.parsed_cmd[0] : null;
  if (parsed?.type === 'read') return { kind: 'read', phrase: 'lendo ' + (base(parsed.name || parsed.path) || 'arquivos') };
  if (parsed?.type === 'search') return { kind: 'search', phrase: parsed.query ? 'procurando “' + short(parsed.query, 24) + '” no código' : 'procurando no código' };
  if (parsed?.type === 'list_files') return { kind: 'list', phrase: 'listando arquivos' };
  return describeCommand(command);
}
function readCodex(file) {
  let result = null, cwd = '', origin = '';
  for (const line of tailLines(file)) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    const p = o.payload || {}, at = Date.parse(o.timestamp);
    if (o.type === 'session_meta') { cwd = p.cwd || cwd; origin = p.originator || origin; continue; }
    if (o.type === 'turn_context' && p.cwd) cwd = p.cwd;
    if (!Number.isFinite(at)) continue;
    if (o.type === 'event_msg') {
      if (p.type === 'task_started') result = { kind: 'thinking', at };
      else if (p.type === 'task_complete') result = { kind: 'done', at };
      else if (p.type === 'turn_aborted') result = { kind: 'done', at };
      else if (p.type === 'item_completed' && p.item) {
        const it = p.item, t = it.type;
        if (t === 'UserMessage') result = { kind: 'prompt', at };
        else if (t === 'CommandExecution') result = { ...codexCommand(it), at };
        else if (t === 'FileChange') {
          const files = Array.isArray(it.changes) ? it.changes.map(c => c && (c.path || c.file)) : it.changes && typeof it.changes === 'object' ? Object.keys(it.changes) : [];
          result = { kind: 'edit', phrase: 'editando ' + (base(files[0]) || 'arquivos') + (files.length > 1 ? ' e mais ' + (files.length - 1) : ''), at };
        }
        else if (t === 'Reasoning') result = { kind: 'thinking', at };
        else if (t === 'WebSearch') result = { kind: 'web', phrase: 'pesquisando na web', at };
        else if (t !== 'AgentMessage' && t !== 'ContextCompaction') result = { kind: 'tool', phrase: 'usando ' + short(t, 24), at };
        else if (result && result.kind !== 'done') result = { ...result, at };
      }
    } else if (o.type === 'response_item' && /call$/.test(p.type || '')) {
      const input = typeof p.input === 'string' ? p.input : typeof p.arguments === 'string' ? p.arguments : '';
      if (p.name === 'apply_patch') { const f = /\*\*\* (?:Update|Add) File: (.+)/.exec(input); result = { kind: 'edit', phrase: 'editando ' + (f ? base(f[1].trim()) : 'arquivos'), at }; }
      else if (p.name === 'exec' || p.name === 'shell' || p.name === 'exec_command') {
        const m = /cmd["']?\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(input);
        let cmd = ''; try { cmd = m ? JSON.parse('"' + m[1] + '"') : input; } catch { cmd = input; }
        result = { ...describeCommand(cmd), at };
      }
      else if (p.name !== 'wait') result = { kind: 'tool', phrase: 'usando ' + short(p.name, 24), at };
    }
  }
  // Session meta sits at the top of the file and may be outside the tail.
  if (!cwd || !origin) {
    try {
      const fd = fs.openSync(file, 'r'), head = Buffer.alloc(65536), n = fs.readSync(fd, head, 0, head.length, 0); fs.closeSync(fd);
      const text = head.subarray(0, n).toString('utf8'), m = text.match(/"cwd":"((?:[^"\\]|\\.)*)"/), g = text.match(/"originator":"([^"]*)"/);
      if (m && !cwd) cwd = JSON.parse('"' + m[1] + '"');
      if (g && !origin) origin = g[1];
    } catch {}
  }
  return result && { ...result, provider: 'codex', tool: 'Codex', origin, project: projectOf(cwd) };
}

class TerminalActivity extends EventEmitter {
  constructor(home = os.homedir()) {
    super();
    this.roots = [
      { dir: path.join(process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'projects'), read: readClaude, test: f => f.endsWith('.jsonl') },
      { dir: path.join(process.env.CODEX_HOME || path.join(home, '.codex'), 'sessions'), read: readCodex, test: f => /rollout-.*\.jsonl$/.test(f) },
    ];
    this.latest = null; this.watchers = []; this.timers = new Map();
  }
  start() {
    for (const root of this.roots) {
      try {
        const watcher = fs.watch(root.dir, { recursive: true }, (_event, name) => {
          if (!name || !root.test(String(name))) return;
          const file = path.join(root.dir, String(name));
          clearTimeout(this.timers.get(file));
          this.timers.set(file, setTimeout(() => { this.timers.delete(file); this.update(root, file); }, 400));
        });
        watcher.on('error', () => {});
        this.watchers.push(watcher);
      } catch { /* folder missing: that client is not installed */ }
    }
    this.seed();
    return this;
  }
  // Initial state: the most recently written file of each client.
  seed() {
    for (const root of this.roots) {
      let newest = null;
      const walk = (dir, depth) => {
        let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
          const full = path.join(dir, e.name);
          if (e.isDirectory() && !e.isSymbolicLink()) { if (depth < 5) walk(full, depth + 1); }
          else if (e.isFile() && root.test(e.name)) { try { const m = fs.statSync(full).mtimeMs; if (!newest || m > newest.m) newest = { full, m }; } catch {} }
        }
      };
      walk(root.dir, 0);
      if (newest) this.update(root, newest.full);
    }
  }
  update(root, file) {
    let value = null; try { value = root.read(file); } catch { return; }
    if (!value || value.at > Date.now() + 60000) return;
    value.file = file;
    if (this.latest && this.latest.file !== file && value.at < this.latest.at) return;
    this.latest = value;
    const { file: _file, ...view } = value;
    this.emit('update', view);
  }
  close() { for (const w of this.watchers) try { w.close(); } catch {} this.watchers = []; for (const t of this.timers.values()) clearTimeout(t); this.timers.clear(); }
}

module.exports = { TerminalActivity, readClaude, readCodex, describeCommand, describeClaudeTool };

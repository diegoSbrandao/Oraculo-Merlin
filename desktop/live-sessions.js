'use strict';
// Which sessions are open right now: a Claude Code / Codex CLI process is
// running for them. Windows only (Get-CimInstance); elsewhere nothing is open.
// - CLI processes: claude.exe / codex.exe at the top of their tree, not the
//   desktop apps (WindowsApps), app-server, sandbox or helper processes.
// - Each process gets the session named in its command line (--resume <id>,
//   resume <id>) or else the session of that tool started after the process
//   with the latest activity (a CLI writes its session after it starts; /clear
//   or /new start another file, and the newest one is the open one).
// Closing a session ends its CLI process tree (taskkill /T /F); the terminal
// window stays, back at its shell.
const { execFile } = require('child_process');

const PS = `$ErrorActionPreference='SilentlyContinue'
$all = Get-CimInstance Win32_Process -Filter "Name='claude.exe' or Name='codex.exe'"
$ids = @{}; foreach ($p in $all) { $ids[[int]$p.ProcessId] = $p }
$out = foreach ($p in $all) {
  $parent = $ids[[int]$p.ParentProcessId]
  if ($parent -and $parent.Name -ieq $p.Name) { continue }
  if ($p.ExecutablePath -like '*WindowsApps*' -or $p.CommandLine -match 'app-server|\\bsandbox\\b|--type=') { continue }
  [pscustomobject]@{ pid = [int]$p.ProcessId; name = $p.Name; created = ([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds(); cmd = [string]$p.CommandLine }
}
ConvertTo-Json -Compress -InputObject @($out)`;

function listCli() {
  // ORACULO_LIVE_PROCESSES: JSON list of fake processes, for tests.
  if (process.env.ORACULO_LIVE_PROCESSES != null) { try { return Promise.resolve(JSON.parse(process.env.ORACULO_LIVE_PROCESSES || '[]')); } catch { return Promise.resolve([]); } }
  if (process.platform !== 'win32') return Promise.resolve([]);
  return new Promise(resolve => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PS], { windowsHide: true, timeout: 15000, maxBuffer: 2 * 1024 * 1024 }, (err, out) => {
      if (err) return resolve(null);
      try { const v = JSON.parse(String(out).trim() || '[]'); resolve((Array.isArray(v) ? v : [v]).filter(p => p && p.pid)); } catch { resolve(null); }
    });
  });
}

// processes: [{ pid, name, created (ms), cmd }]; sessions: the session list.
// Returns Map key -> { pid, created }.
function assign(processes, sessions) {
  const out = new Map(), taken = new Set();
  const tools = s => (s.tool === 'claude' ? 'claude' : 'codex');
  const mains = sessions.filter(s => !s.sub);
  const procs = processes.map(p => ({ ...p, tool: /codex/i.test(p.name) ? 'codex' : 'claude' })).sort((a, b) => b.created - a.created);
  // 1) The session id is in the command line.
  for (const p of procs) {
    const s = mains.find(x => tools(x) === p.tool && x.id && x.id.length >= 8 && String(p.cmd || '').split(/[\s"']+/).includes(x.id) && !taken.has(x.key));
    if (s) { out.set(s.key, { pid: p.pid, created: p.created, name: p.name, sessionId: s.id, confidence: 'exact' }); taken.add(s.key); p.done = true; }
  }
  // 2) Newest process first: the session started after it with the latest activity.
  for (const p of procs) {
    if (p.done) continue;
    const s = mains.filter(x => tools(x) === p.tool && !taken.has(x.key) && Date.parse(x.start) >= p.created - 10000)
      .sort((a, b) => String(b.end).localeCompare(String(a.end)))[0];
    if (s) { out.set(s.key, { pid: p.pid, created: p.created, confidence: 'heuristic' }); taken.add(s.key); }
  }
  return out;
}

class LiveSessions {
  constructor({ listProcesses = listCli, terminate = terminateProcess } = {}) { this.procs = []; this.at = 0; this.busy = null; this.map = new Map(); this.listProcesses = listProcesses; this.terminate = terminate; }
  // Process list cached for 10 s.
  async processes() {
    if (Date.now() - this.at < 10000) return this.procs;
    if (!this.busy) this.busy = this.listProcesses().then(list => { if (list) this.procs = list; this.at = Date.now(); }).finally(() => { this.busy = null; });
    await this.busy; return this.procs;
  }
  async apply(sessions) {
    this.map = assign(await this.processes(), sessions);
    return sessions.map(s => (this.map.has(s.key) ? { ...s, live: this.map.get(s.key) } : s));
  }
  async close(key, { force = false } = {}) {
    const hit = this.map.get(key);
    if (!hit || hit.confidence !== 'exact') return { ok: false, message: 'Não foi possível identificar esse processo com segurança. Encerre pelo terminal.' };
    const fresh = await this.listProcesses();
    const process = fresh?.find(p => p.pid === hit.pid && p.created === hit.created && p.name === hit.name && String(p.cmd || '').split(/[\s"']+/).includes(hit.sessionId));
    if (!process) { this.map.delete(key); this.at = 0; return { ok: false, message: 'O processo mudou. Atualize a lista antes de encerrar.' }; }
    const result = await this.terminate(hit.pid, { force });
    if (result.ok) { this.procs = this.procs.filter(p => p.pid !== hit.pid); this.map.delete(key); this.at = 0; }
    return result;
  }
}

function terminateProcess(pid, { force = false, execFileImpl = execFile } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return Promise.resolve({ ok: false, message: 'Processo inválido.' });
  if (process.env.ORACULO_LIVE_PROCESSES != null) return Promise.resolve({ ok: true, pid });
  const args = ['/PID', String(pid), '/T']; if (force) args.push('/F');
  return new Promise(resolve => execFileImpl('taskkill', args, { windowsHide: true, timeout: 10000 }, err => resolve(err ? { ok: false, needsForce: !force, message: force ? 'Não foi possível encerrar o processo.' : 'O encerramento normal não foi aceito. Você pode confirmar o encerramento forçado.' } : { ok: true, pid, forced: force })));
}

module.exports = { LiveSessions, assign, listCli, terminateProcess };

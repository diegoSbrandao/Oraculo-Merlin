'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawnSync } = require('node:child_process'), { performance } = require('node:perf_hooks');
async function sample(count) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oraculo-benchmark-'));
  const claude = path.join(home, 'claude'), codex = path.join(home, 'codex');
  process.env.CLAUDE_CONFIG_DIR = claude; process.env.CODEX_HOME = codex; process.env.GEMINI_CONFIG_DIR = path.join(home, 'gemini'); os.homedir = () => home;
  fs.mkdirSync(path.join(claude, 'projects', 'fixture'), { recursive: true }); fs.mkdirSync(path.join(codex, 'sessions'), { recursive: true });
  let bytes = 0;
  for (let i = 0; i < count; i++) {
    const id = 'aaaaaaaa-0000-4000-8000-' + String(i).padStart(12, '0'), records = [], timestamp = new Date().toISOString();
    if (i % 2) {
      records.push({ type: 'session_meta', timestamp, payload: { id, cwd: home } });
      for (let j = 0; j < 20; j++) {
        records.push({ type: 'event_msg', timestamp, payload: { type: 'task_started' } });
        records.push({ type: 'event_msg', timestamp, payload: { type: 'user_message', message: 'Atividade fictícia ' + j + ' ' + 'contexto '.repeat(30) } });
      }
    } else {
      for (let j = 0; j < 20; j++) {
        records.push({ type: 'user', timestamp, cwd: home, message: { content: 'Atividade fictícia ' + j + ' ' + 'contexto '.repeat(30) } });
        records.push({ type: 'assistant', timestamp, requestId: id + '-' + j, message: { id: id + '-' + j, model: 'claude-sonnet-5-5', content: [{ type: 'text', text: 'Resposta fictícia.' }], usage: { input_tokens: 100, output_tokens: 20 } } });
      }
    }
    const content = records.map(x => JSON.stringify(x)).join('\n') + '\n'; bytes += Buffer.byteLength(content);
    fs.writeFileSync(path.join(i % 2 ? path.join(codex, 'sessions') : path.join(claude, 'projects', 'fixture'), (i % 2 ? 'rollout-' : '') + id + '.jsonl'), content);
  }
  const client = require('../desktop/history-client');
  try {
    const cpu = process.cpuUsage(), start = performance.now(); const first = await client.listSessions(); const coldMs = performance.now() - start;
    const warm = performance.now(); const second = await client.listSessions(); const warmMs = performance.now() - warm, used = process.cpuUsage(cpu);
    if (first.length !== count || second.length !== count) throw Error('Número de sessões diverge da fixture.');
    return { sessions: count, promptsPerSession: 20, megabytes: +(bytes / 1048576).toFixed(2), coldMs: +coldMs.toFixed(1), warmMs: +warmMs.toFixed(1), cpuMs: +((used.user + used.system) / 1000).toFixed(1), peakRssMiB: process.resourceUsage().maxRSS ? +(process.resourceUsage().maxRSS / 1024).toFixed(1) : null };
  } finally {
    client.close();
    const target = fs.realpathSync(home), tempRoot = fs.realpathSync(os.tmpdir());
    if (path.dirname(target) !== tempRoot || !path.basename(target).startsWith('oraculo-benchmark-')) throw Error('Limpeza fora da fixture recusada.');
    fs.rmSync(target, { recursive: true });
  }
}
if (process.argv[2] === '--sample') {
  const count = Number(process.argv[3]);
  if (![100, 1000, 5000].includes(count)) throw Error('Volume não permitido.');
  sample(count).then(value => console.log(JSON.stringify(value))).catch(error => { console.error(error.message); process.exitCode = 1; });
} else {
  const results = [100, 1000, 5000].map(count => {
    const result = spawnSync(process.execPath, [__filename, '--sample', String(count)], { encoding: 'utf8', timeout: 120000, maxBuffer: 1048576 });
    if (result.status !== 0) throw Error(result.stderr || 'Benchmark interrompido.');
    return JSON.parse(result.stdout);
  });
  console.log(JSON.stringify({ synthetic: true, node: process.version, platform: process.platform, arch: process.arch, cache: 'warm = cache de resposta do worker; cold = primeira leitura com worker novo, sem limpar cache do SO', results }, null, 2));
}

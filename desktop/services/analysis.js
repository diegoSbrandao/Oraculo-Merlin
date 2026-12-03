'use strict';
const fs = require('node:fs'), path = require('node:path'), { randomUUID } = require('node:crypto');
const { runTask } = require('./codex-task');
function registerAnalysis({ handle, findSession, usage, drafts, dataDir, getModel, findCodex, shell, run = runTask }) {
  const dir = path.join(dataDir, 'analises'), jobs = new Map();
  const fileFor = key => path.join(dir, 'ANALISE-' + key.replace(':', '-').replace(/[^\w-]/g, '_').slice(0, 60) + '.md');
  handle('sessions:prepareAnalysis', async (_event, key) => { await findSession(key); return drafts.prepare('analysis', key, (await usage.analysisInput(key)).text); });
  handle('sessions:analysis', async (_event, key) => {
    await findSession(key); const file = fileFor(key);
    if (!fs.existsSync(file)) return { ok: false };
    return { ok: true, file, markdown: fs.readFileSync(file, 'utf8'), at: fs.statSync(file).mtimeMs };
  });
  handle('sessions:analyze', async (_event, key, reviewed) => {
    await findSession(key);
    if (jobs.has(key)) return { ok: false, message: 'Já existe uma análise em andamento.' };
    const text = drafts.consume('analysis', key, reviewed), model = getModel();
    const job = (async () => {
      const instructions = fs.readFileSync(path.join(__dirname, '../skills/analisar-sessao/SKILL.md'), 'utf8');
      const result = await run({ model, work: path.join(dir, 'work'), instructions, text, findCodex, timeoutMs: 360000 });
      if (!result.ok) return result;
      fs.mkdirSync(dir, { recursive: true }); const file = fileFor(key), tmp = file + '.' + randomUUID() + '.tmp';
      try { fs.writeFileSync(tmp, result.text, { flag: 'wx', mode: 0o600 }); fs.renameSync(tmp, file); }
      finally { try { fs.unlinkSync(tmp); } catch {} }
      return { ok: true, file, markdown: result.text, model, at: Date.now() };
    })().catch(() => ({ ok: false, message: 'Não foi possível concluir a análise.' })).finally(() => jobs.delete(key));
    jobs.set(key, job); return job;
  });
  handle('sessions:showAnalysis', (_event, file) => {
    const resolved = path.resolve(String(file || ''));
    if (path.dirname(resolved) !== dir || !/^ANALISE-[\w-]+\.md$/.test(path.basename(resolved)) || !fs.existsSync(resolved)) return { ok: false };
    shell.showItemInFolder(resolved); return { ok: true };
  });
}
module.exports = { registerAnalysis };

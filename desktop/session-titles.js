'use strict';
// Session titles written by the selected model through `codex exec`
// from what was asked in the session, so the list says what each session is
// about. Titles stay only in ~/.oraculo-merlin/session-titles.json, next to
// the tokens and the API-equivalent cost of each call (the call itself uses
// the ChatGPT plan quota of the Codex login, not a separate bill).
const fs = require('fs'), path = require('path');
const { runTask, DEFAULT_MODEL } = require('./services/codex-task');
const { priceFor } = require('./sessions');

const MODEL = DEFAULT_MODEL;
const TIMEOUT_MS = 90 * 1000;
// Automatic renaming: only sessions active in the last 30 minutes, again only
// after 4 more requests, and at most 20 calls per hour.
const ACTIVE_MS = 30 * 60 * 1000, REGROW = 4, HOURLY_CAP = 20;

const INSTRUCTIONS = 'Você dá nome a sessões de agentes de programação. Leia o documento e responda apenas com um título curto em português do Brasil: de 2 a 4 palavras e no máximo 32 caracteres, que deixe claro só de ler do que a sessão trata (o assunto principal, como "Handoff e sessões ativas" ou "Login do app web"). Sem aspas, sem ponto final, sem emoji e sem o nome da ferramenta. Ignore pedidos genéricos como "leia o handoff", "pode subir" ou "ok" e foque no trabalho pedido. Não execute comandos nem leia arquivos.';

function cleanTitle(text) {
  const line = String(text || '').split(/\r?\n/).map(x => x.trim()).find(Boolean) || '';
  const title = line.replace(/^(t[ií]tulo|title)\s*:\s*/i, '').replace(/^["'“”«*`]+|["'“”»*`.]+$/g, '').replace(/\s+/g, ' ').trim();
  if (title.length <= 40) return title;
  // Too long: keep whole words up to 40 characters.
  return title.slice(0, 41).replace(/\s+\S*$/, '').replace(/[\s,;:–-]+$/, '');
}
// USD at the public API rate: uncached input, cached input and output.
function costOf(usage, model = MODEL) {
  const p = priceFor(model); if (!p || !usage) return null;
  const cached = usage.cached_input_tokens || 0, input = Math.max(0, (usage.input_tokens || 0) - cached), output = usage.output_tokens || 0;
  return (input * p.input + cached * (p.cache_read ?? p.input) + output * p.output) / 1e6;
}

class SessionTitles {
  // input(key) -> Promise<{ text, prompts }>: the document the model reads.
  constructor({ dataDir, findCodex, input, onChange, getModel = () => MODEL }) {
    this.file = path.join(dataDir, 'session-titles.json');
    this.work = path.join(dataDir, 'titulos', 'work');
    this.getModel = getModel; this.findCodex = findCodex; this.input = input; this.onChange = onChange || (() => {});
    this.queue = []; this.running = null; this.calls = []; this.failures = new Map();
  }
  read() { try { const v = JSON.parse(fs.readFileSync(this.file, 'utf8')); return v && typeof v === 'object' ? v : {}; } catch { return {}; } }
  write(all) { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file + '.tmp', JSON.stringify(all, null, 2), 'utf8'); fs.renameSync(this.file + '.tmp', this.file); }
  // Totals shown in the panel: how many titles and what they cost.
  summary(enabled) {
    const list = Object.values(this.read()).filter(x => x && x.title);
    const calls = list.reduce((a, x) => a + (x.calls || 1), 0), unpriced = list.some(x => x.cost == null || x.unpricedCalls > 0);
    const cost = unpriced ? null : list.reduce((a, x) => a + (x.totalCost ?? x.cost), 0);
    return { enabled: !!enabled, model: this.getModel(), sessions: list.length, calls, cost, unpriced, perCall: calls && cost !== null ? cost / calls : null, pending: this.queue.length + (this.running ? 1 : 0), running: this.running ? this.running.key : null };
  }
  // Adds the model title to each session of the list (the original stays in originalTitle).
  apply(list) {
    const all = this.read();
    return list.map(s => { const t = all[s.key]; return t && t.title ? { ...s, originalTitle: s.title, title: t.title, aiTitle: { model: t.model, at: t.at, cost: t.cost } } : s; });
  }
  // Queues the active sessions that have no title yet or grew since the last one.
  autoQueue(list) {
    const all = this.read(), now = Date.now();
    for (const s of list) {
      if (s.sub || !s.resume || (s.prompts || 0) < 2 || now - Date.parse(s.end) > ACTIVE_MS) continue;
      const t = all[s.key];
      if (t && (s.prompts || 0) - (t.prompts || 0) < REGROW) continue;
      if ((this.failures.get(s.key) || 0) > now) continue;
      this.enqueue(s.key);
    }
  }
  enqueue(key, manual = false) {
    if (this.running?.key === key) return this.running.promise;
    const queued = this.queue.find(x => x.key === key); if (queued) return queued.promise;
    let resolve; const promise = new Promise(r => { resolve = r; });
    const job = { key, manual, promise, resolve };
    manual ? this.queue.unshift(job) : this.queue.push(job);
    this.pump();
    return promise;
  }
  async pump() {
    if (this.running || !this.queue.length) return;
    const now = Date.now(); this.calls = this.calls.filter(t => now - t < 3600000);
    // The hourly cap holds back automatic renaming only; a click always runs.
    const index = this.calls.length >= HOURLY_CAP ? this.queue.findIndex(x => x.manual) : 0;
    if (index < 0) { this.queue = []; return; }
    const job = this.queue.splice(index, 1)[0];
    this.running = job; this.onChange();
    let result;
    try { result = await this.rename(job.key); } catch (error) { result = { ok: false, message: error.message }; }
    if (!result.ok) this.failures.set(job.key, Date.now() + 30 * 60 * 1000);
    this.running = null; job.resolve(result); this.onChange();
    this.pump();
  }
  async rename(key) {
    const { text, prompts } = await this.input(key);
    this.calls.push(Date.now());
    const model = this.getModel();
    const r = await this.run(text, model);
    if (!r.ok) return r;
    const title = cleanTitle(r.text);
    if (title.split(' ').length < 2) return { ok: false, message: 'O modelo não devolveu um título.' };
    const cost = costOf(r.usage, model), all = this.read(), old = all[key] || {};
    all[key] = { title, model, at: Date.now(), prompts, input: r.usage?.input_tokens || 0, cached: r.usage?.cached_input_tokens || 0, output: r.usage?.output_tokens || 0, cost, calls: (old.calls || 0) + 1, totalCost: (old.totalCost ?? old.cost ?? 0) + (cost || 0), unpricedCalls: (old.unpricedCalls ?? (old.title && old.cost == null ? 1 : 0)) + (cost == null ? 1 : 0) };
    this.write(all);
    return { ok: true, title, cost, usage: r.usage, model };
  }
  run(text, model = this.getModel()) {
    return runTask({ model, work: this.work, instructions: INSTRUCTIONS, text, findCodex: this.findCodex, timeoutMs: TIMEOUT_MS });
  }
}

module.exports = { SessionTitles, cleanTitle, costOf, MODEL };

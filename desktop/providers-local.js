'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { StringDecoder } = require('string_decoder');
const fileCache = new Map();
function files(dir, accept, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && !entry.isSymbolicLink()) files(full, accept, out);
    else if (entry.isFile() && accept(entry.name)) out.push(full);
  }
  return out;
}
function* lines(file) {
  const fd = fs.openSync(file, 'r'), decoder = new StringDecoder('utf8'), buffer = Buffer.alloc(65536);
  let rest = '';
  try {
    let n;
    while ((n = fs.readSync(fd, buffer, 0, buffer.length, null))) {
      require('./history-progress')();
      rest += decoder.write(buffer.subarray(0, n));
      let end;
      while ((end = rest.indexOf('\n')) >= 0) { yield rest.slice(0, end); rest = rest.slice(end + 1); }
      if (rest.length > 16 * 1024 * 1024) throw new Error('Registro excede limite seguro de leitura');
    }
    rest += decoder.end(); if (rest) yield rest;
  } finally { fs.closeSync(fd); }
}
function parseCodex(file) {
  const stat = fs.statSync(file), old = fileCache.get(file);
  if (old?.size === stat.size && old.mtime === stat.mtimeMs) return old.value;
  let previous = 0, model = null, latest = null, lastLimits = null;
  const byDay = {}, events = [];
  for (const line of lines(file)) {
    if (!line.includes('"token_count"') && !line.includes('"turn_context"')) continue;
    let item; try { item = JSON.parse(line); } catch { continue; }
    if (item.type === 'turn_context') { model = item.payload?.model || model; continue; }
    if (item.payload?.type !== 'token_count') continue;
    const stamp = Date.parse(item.timestamp), info = item.payload.info;
    if (!Number.isFinite(stamp)) continue;
    if (item.payload.rate_limits && (!lastLimits || stamp >= lastLimits.at)) lastLimits = { at: stamp, ...item.payload.rate_limits };
    const total = info?.total_token_usage?.total_tokens;
    if (!Number.isFinite(total) || total < 0) continue;
    // Cumulative counters repeat in token_count events. Count increases only.
    // If a session counter resets, start the new segment at its new total.
    const delta = total >= previous ? total - previous : total;
    previous = total;
    if (delta > 0) events.push({ at: stamp, tokens: delta });
    const day = new Date(stamp).toLocaleDateString('en-CA');
    byDay[day] = (byDay[day] || 0) + delta;
    latest = { at: stamp, total, model };
  }
  const value = { byDay, events, latest, limits: lastLimits };
  fileCache.set(file, { size: stat.size, mtime: stat.mtimeMs, value });
  if (fileCache.size > 200) fileCache.delete(fileCache.keys().next().value);
  return value;
}
function aggregate(records, installed) {
  const now = Date.now(), today = new Date().toLocaleDateString('en-CA');
  let todayTokens = 0, weeklyTokens = 0, monthlyTokens = 0, latest = null, limits = null, recordsWithUsage = 0;
  for (const record of records) {
    if (record.latest) recordsWithUsage++;
    for (const [day, value] of Object.entries(record.byDay)) {
      if (day === today) todayTokens += value;
      if (day.startsWith(today.slice(0, 7)) && day <= today) monthlyTokens += value;
    }
    for (const event of record.events || []) {
      if (event.at >= now - 7 * 86400000 && event.at <= now) weeklyTokens += event.tokens;
    }
    if (record.latest && (!latest || record.latest.at > latest.at)) latest = record.latest;
    if (record.limits && (!limits || record.limits.at > limits.at)) limits = record.limits;
  }
  return { installed, hasUsage: recordsWithUsage > 0, todayTokens, weeklyTokens, monthlyTokens, latest, limits, recordsWithUsage, source: 'registros locais' };
}
function getSnapshot() {
  const home = os.homedir(), codexRoot = process.env.CODEX_HOME || path.join(home, '.codex'), geminiRoot = process.env.GEMINI_CONFIG_DIR || path.join(home, '.gemini');
  const codexRecords = files(path.join(codexRoot, 'sessions'), n => n.endsWith('.jsonl')).flatMap(file => { try { return [parseCodex(file)]; } catch { return []; } });
  const geminiRecords = [];
  const geminiFiles = files(path.join(geminiRoot, 'tmp'), n => /^session-.*\.jsonl?$/.test(n));
  for (const file of geminiFiles) {
    if (file.endsWith('.jsonl') && fs.existsSync(file.slice(0, -1))) continue;
    let messages;
    if (file.endsWith('.jsonl')) {
      messages = (function* () { for (const line of lines(file)) { try { yield JSON.parse(line); } catch {} } })();
    } else {
      if (fs.statSync(file).size > 16 * 1024 * 1024) continue;
      try { messages = JSON.parse(fs.readFileSync(file, 'utf8')).messages || []; } catch { continue; }
    }
    const records = new Map(); let anonymous = 0;
    try { for (const item of messages) {
      const m = item.message || item;
      if (m.type !== 'gemini' || !m.tokens) continue;
      const total = m.tokens.total ?? ((m.tokens.input || 0) + (m.tokens.output || 0) + (m.tokens.thoughts || 0) + (m.tokens.tool || 0));
      const at = Date.parse(m.timestamp);
      if (!Number.isFinite(total) || !Number.isFinite(at)) continue;
      records.set(m.id || `anonymous-${anonymous++}`, { at, total, model: m.model || null });
    }
    } catch { continue; }
    const byDay = {}; let latest = null;
    for (const record of records.values()) {
      const day = new Date(record.at).toLocaleDateString('en-CA');
      byDay[day] = (byDay[day] || 0) + record.total;
      if (!latest || record.at > latest.at) latest = record;
    }
    geminiRecords.push({ byDay, latest, events: [...records.values()].map(r => ({ at: r.at, tokens: r.total })) });
  }
  return { codex: aggregate(codexRecords, fs.existsSync(codexRoot)), gemini: aggregate(geminiRecords, fs.existsSync(geminiRoot)) };
}
module.exports = { getSnapshot, parseCodex };

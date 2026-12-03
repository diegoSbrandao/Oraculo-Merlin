'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const activity = require('./activity');

const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const PROJECTS_DIR = path.join(CLAUDE_DIR, 'projects');

const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
function* readLines(file) {
  const fd = fs.openSync(file, 'r');
  const decoder = new (require('string_decoder').StringDecoder)('utf8');
  const chunk = Buffer.alloc(65536);
  let rest = '';
  try {
    let count;
    while ((count = fs.readSync(fd, chunk, 0, chunk.length, null))) {
      require('./history-progress')();
      rest += decoder.write(chunk.subarray(0, count));
      let end;
      while ((end = rest.indexOf('\n')) >= 0) {
        yield rest.slice(0, end); rest = rest.slice(end + 1);
      }
      if (rest.length > 16 * 1024 * 1024) throw new Error('History line exceeds safe processing limit');
    }
    rest += decoder.end();
    if (rest) yield rest;
  } finally { fs.closeSync(fd); }
}

function listTranscriptFiles() {
  const files = [];
  if (!fs.existsSync(PROJECTS_DIR)) return files;
  for (const projectDir of fs.readdirSync(PROJECTS_DIR)) {
    const full = path.join(PROJECTS_DIR, projectDir);
    if (!fs.statSync(full).isDirectory()) continue;
    for (const entry of fs.readdirSync(full)) {
      if (entry.endsWith('.jsonl')) files.push(path.join(full, entry));
    }
  }
  return files;
}

function tokensForEntry(usage) {
  if (!usage) return 0;
  return (
    (usage.input_tokens || 0) +
    (usage.output_tokens || 0) +
    (usage.cache_creation_input_tokens || 0) +
    (usage.cache_read_input_tokens || 0)
  );
}

const transcriptCache = new Map();
function readEntries(sinceMs) {
  const cutoff=sinceMs?Date.now()-sinceMs:0,files=listTranscriptFiles(),seen=new Map(),entries=[];
  for(const file of transcriptCache.keys())if(!files.includes(file))transcriptCache.delete(file);
  for(const file of files){
    let cached;
    try{
      const stat=fs.statSync(file);cached=transcriptCache.get(file);
      if(!cached||cached.size!==stat.size||cached.mtime!==stat.mtimeMs){
        const records=[];
        for(const line of readLines(file)){
          if(!line.includes('"usage"')||!line.includes('"assistant"'))continue;
          let obj;try{obj=JSON.parse(line);}catch{continue;}
          if(obj.type!=='assistant'||!obj.message?.usage)continue;
          const timestamp=Date.parse(obj.timestamp);if(!Number.isFinite(timestamp))continue;
          const u=obj.message.usage;
          records.push({id:obj.message.id,timestamp,model:obj.message.model||'unknown',tokens:tokensForEntry(u),cacheCreationTokens:u.cache_creation_input_tokens||0,cacheReadTokens:u.cache_read_input_tokens||0,content:(Array.isArray(obj.message.content)?obj.message.content:[]).filter(c=>c.type==='tool_use').map(c=>({type:c.type,name:c.name}))});
        }
        cached={size:stat.size,mtime:stat.mtimeMs,records};transcriptCache.set(file,cached);
      }
    }catch{continue;}
    for(const item of cached.records){
      if(item.timestamp<cutoff)continue;
      if(item.id&&seen.has(item.id)){const existing=seen.get(item.id);existing.content.push(...item.content);continue;}
      const entry={...item,content:[...item.content]};if(item.id)seen.set(item.id,entry);entries.push(entry);
    }
  }
  return entries;
}

function getCurrentSessionUsage() {
  const entries = readEntries(FIVE_HOURS_MS);
  const total = entries.reduce((sum, e) => sum + e.tokens, 0);
  const earliestMs = entries.length ? Math.min(...entries.map((e) => e.timestamp)) : null;
  return { totalTokens: total, entryCount: entries.length, windowHours: 5, earliestMs };
}

function getWeeklyModelBreakdown() {
  const entries = readEntries(SEVEN_DAYS_MS);
  const byModel = {};
  for (const e of entries) {
    byModel[e.model] = (byModel[e.model] || 0) + e.tokens;
  }
  return byModel;
}
function localDateKey(ts) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getThirtyDayHeatmap() {
  const entries = readEntries(THIRTY_DAYS_MS);
  const byDay = {};
  for (const e of entries) {
    const day = localDateKey(e.timestamp);
    byDay[day] = (byDay[day] || 0) + e.tokens;
  }
  return byDay;
}

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

function getLastActivityMs() {
  const entries = readEntries(ONE_DAY_MS);
  if (entries.length === 0) return null;
  return Math.max(...entries.map((e) => e.timestamp));
}

function sumTokens(map) {
  return Object.values(map).reduce((sum, v) => sum + v, 0);
}
function getTodayTokens() {
  const now = new Date();
  const startOfDayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const entries = readEntries(ONE_DAY_MS); // superset seguro: um dia local nunca passa de 24h
  return entries
    .filter((e) => e.timestamp >= startOfDayMs)
    .reduce((sum, e) => sum + e.tokens, 0);
}
function getCurrentMonthTokens() {
  const now = new Date();
  const startOfMonthMs = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const entries = readEntries(); // historico inteiro, filtra por timestamp abaixo
  return entries
    .filter((e) => e.timestamp >= startOfMonthMs)
    .reduce((sum, e) => sum + e.tokens, 0);
}
function getSevenDayMedian() {
  const allEntries = readEntries(); // sem corte de tempo = historico inteiro
  if (allEntries.length === 0) return null;

  const earliestMs = Math.min(...allEntries.map((e) => e.timestamp));
  const daysOfHistory = (Date.now() - earliestMs) / ONE_DAY_MS;
  if (daysOfHistory < 6) return null;

  const dailyLast30 = getThirtyDayHeatmap();
  const values = [];
  const today = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const key = localDateKey(d);
    values.push(dailyLast30[key] || 0);
  }
  values.sort((a, b) => a - b);
  return values[3]; // mediana de 7 valores = o do meio, apos ordenar
}



function parseSessionFile(file) {
  let raw;
  try {
    raw = readLines(file);
  } catch {
    return null;
  }
  let startMs = null;
  let endMs = null;
  let totalTokens = 0;
  let entryCount = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheCreationTokens = 0;
  let cacheReadTokens = 0;
  const tokensByModel = {};
  const seenIds = new Set();

  for (const line of raw) {
    if (!line.trim()) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj.type !== 'assistant' || !obj.message || !obj.message.usage) continue;
    const ts = Date.parse(obj.timestamp);
    if (Number.isNaN(ts)) continue;
    if (startMs == null || ts < startMs) startMs = ts;
    if (endMs == null || ts > endMs) endMs = ts;
    const id = obj.message.id;
    if (id && seenIds.has(id)) continue;
    if (id) seenIds.add(id);
    const u = obj.message.usage;
    const tokens = tokensForEntry(u);
    totalTokens += tokens;
    entryCount += 1;
    inputTokens += u.input_tokens || 0;
    outputTokens += u.output_tokens || 0;
    cacheCreationTokens += u.cache_creation_input_tokens || 0;
    cacheReadTokens += u.cache_read_input_tokens || 0;
    const model = obj.message.model || 'unknown';
    tokensByModel[model] = (tokensByModel[model] || 0) + tokens;
  }

  if (entryCount === 0) return null;

  const cacheTotal = cacheCreationTokens + cacheReadTokens;
  const cacheHitRatio = cacheTotal > 0 ? cacheReadTokens / cacheTotal : null;

  let topModel = null;
  let topModelTokens = -1;
  for (const [model, tokens] of Object.entries(tokensByModel)) {
    if (tokens > topModelTokens) {
      topModel = model;
      topModelTokens = tokens;
    }
  }

  return {
    sessionId: path.basename(file, '.jsonl'),
    project: path.basename(path.dirname(file)),
    startMs,
    endMs,
    totalTokens,
    entryCount,
    topModel,
    tokensByModel,
    inputTokens,
    outputTokens,
    cacheCreationTokens,
    cacheReadTokens,
    cacheHitRatio,
    avgTokensPerMessage: totalTokens / entryCount,
  };
}
function getSessionHistory() {
  const sessions = [];
  for (const file of listTranscriptFiles()) {
    const summary = parseSessionFile(file);
    if (summary) sessions.push(summary);
  }
  sessions.sort((a, b) => b.startMs - a.startMs);
  return sessions;
}
function tierForAvgTokensPerMessage(avg, maxAvg) {
  const ratio = maxAvg > 0 ? avg / maxAvg : 0;
  if (ratio >= 0.9) return 'bad';
  if (ratio >= 0.6) return 'warn';
  return 'ok';
}

function getToolBreakdownAllTime() {
  const byTool = {};
  for (const file of listTranscriptFiles()) {
    let raw;
    try {
      raw = readLines(file);
    } catch {
      continue;
    }
    const toolNameById = {};
    for (const line of raw) {
      if (!line.trim()) continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }
      if (obj.type === 'assistant' && obj.message && Array.isArray(obj.message.content)) {
        for (const c of obj.message.content) {
          if (c.type === 'tool_use' && c.id && c.name) toolNameById[c.id] = c.name;
        }
      } else if (obj.type === 'user' && obj.message && Array.isArray(obj.message.content)) {
        for (const c of obj.message.content) {
          if (c.type !== 'tool_result') continue;
          const name = toolNameById[c.tool_use_id] || 'outro';
          const text = typeof c.content === 'string' ? c.content : JSON.stringify(c.content || '');
          const approxTokens = Math.round(text.length / 4);
          byTool[name] = byTool[name] || { count: 0, approxTokens: 0 };
          byTool[name].count += 1;
          byTool[name].approxTokens += approxTokens;
        }
      }
    }
  }
  return Object.entries(byTool)
    .map(([name, v]) => ({ name, count: v.count, approxTokens: v.approxTokens }))
    .sort((a, b) => b.approxTokens - a.approxTokens);
}


function getSnapshot() {
  const dailyLast30 = getThirtyDayHeatmap();
  const weeklyByModel = getWeeklyModelBreakdown();
  return {
    generatedAt: new Date().toISOString(),
    currentSession: getCurrentSessionUsage(),
    weeklyByModel,
    dailyLast30,
    todayTokens: getTodayTokens(),
    weeklyTokens: sumTokens(weeklyByModel),
    monthlyTokens: getCurrentMonthTokens(),
    lastActivityMs: getLastActivityMs(),
  };
}

module.exports = {
  getSnapshot,
  getCurrentSessionUsage,
  getWeeklyModelBreakdown,
  getThirtyDayHeatmap,
  getLastActivityMs,
  getSessionHistory,
  getSevenDayMedian,
  tierForAvgTokensPerMessage,
  getToolBreakdownAllTime,
  parseSessionFile,
};

if (require.main === module) {
  console.log(JSON.stringify(getSnapshot(), null, 2));
}

'use strict';

// Le uso de token do Google Antigravity / Gemini (IDE + CLI `agy`).
//
// Diferente do Claude Code (JSONL em texto puro com `usage` explicito por
// mensagem, ver usage.js), o Antigravity guarda cada conversa num banco
// SQLite proprio (~/.gemini/antigravity/conversations/<id>.db e
// ~/.gemini/antigravity-cli/conversations/<id>.db), numa tabela
// `gen_metadata` cujo blob e' protobuf binario SEM schema publico (nao ha'
// .proto oficial, nem protoc/lib disponivel pra decodificar por nome de
// campo).
//
// Confirmamos os numeros de campo rodando `agy --print <prompt>
// --output-format json` (que devolve o uso real da chamada:
// input_tokens/output_tokens/thinking_tokens/total_tokens) e cruzando esses
// valores exatos contra o `.db` da mesma conversa logo em seguida. Dentro
// de `gen_metadata`, a mensagem no campo 1 -> 4 (repetida em 1 -> 17 -> 2)
// tem:
//   campo 2 = input_tokens
//   campo 3 = output_tokens
//   campo 9 = thinking_tokens
//   campo 6 = step_index
// So' usamos o campo 1.4 (ignoramos o 1.17.2 duplicado) pra nao contar
// tokens 2x. Isso e' engenharia reversa de um formato interno fechado —
// pode quebrar numa atualizacao futura do Antigravity que mude os numeros
// de campo. Se os totais pararem de bater com o que o app mostra, essa e'
// a primeira suspeita.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { DatabaseSync } = require('node:sqlite');

const GEMINI_DIR = process.env.GEMINI_CONFIG_DIR || path.join(os.homedir(), '.gemini');
const CONVERSATION_DIRS = [
  { source: 'antigravity', dir: path.join(GEMINI_DIR, 'antigravity', 'conversations') },
  { source: 'antigravity-cli', dir: path.join(GEMINI_DIR, 'antigravity-cli', 'conversations') },
];

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

// --- Decoder protobuf generico (subset: varint, length-delimited com
// tentativa de parse recursivo, fixed32/64 ignorados pro nosso uso). Nao e'
// uma implementacao completa de protobuf - so' o suficiente pra navegar
// pelos campos que sabemos que existem (ver comentario acima).

function readVarint(buf, pos) {
  let result = 0n;
  let shift = 0n;
  while (true) {
    if (pos >= buf.length) throw new Error('truncated varint');
    const b = buf[pos++];
    result |= BigInt(b & 0x7f) << shift;
    if (!(b & 0x80)) break;
    shift += 7n;
    if (shift > 70n) throw new Error('varint too long');
  }
  return [result, pos];
}

// Decodifica um buffer protobuf em Map<fieldNumber, Array<entry>>, onde
// entry e' { wireType, value }. Para wireType 2 (length-delimited), value
// e' o Map aninhado quando o conteudo parseia inteiro como mensagem, senao
// o Buffer bruto.
function decodeMessage(buf, depth = 0) {
  if (depth > 32) throw Error('Protobuf nesting limit');
  const fields = new Map();
  let pos = 0;
  while (pos < buf.length) {
    let tag, val;
    [tag, pos] = readVarint(buf, pos);
    const tagNum = Number(tag);
    const fieldNum = tagNum >>> 3;
    const wireType = tagNum & 7;
    let value;
    if (wireType === 0) {
      [val, pos] = readVarint(buf, pos);
      value = val;
    } else if (wireType === 1) {
      if (pos + 8 > buf.length) throw new Error('truncated fixed64');
      value = buf.subarray(pos, pos + 8);
      pos += 8;
    } else if (wireType === 5) {
      if (pos + 4 > buf.length) throw new Error('truncated fixed32');
      value = buf.subarray(pos, pos + 4);
      pos += 4;
    } else if (wireType === 2) {
      let len;
      [len, pos] = readVarint(buf, pos);
      const length = Number(len);
      if (pos + length > buf.length) throw new Error('truncated length-delimited');
      const chunk = buf.subarray(pos, pos + length);
      pos += length;
      try {
        value = decodeMessage(chunk, depth + 1);
      } catch {
        value = chunk;
      }
    } else {
      throw new Error(`unsupported wire type ${wireType}`);
    }
    if (!fields.has(fieldNum)) fields.set(fieldNum, []);
    fields.get(fieldNum).push({ wireType, value });
  }
  return fields;
}

function firstVarint(fields, fieldNum) {
  const entries = fields.get(fieldNum);
  if (!entries || !entries.length) return 0;
  const entry = entries[0];
  if (entry.wireType !== 0) return 0;
  return Number(entry.value);
}

function firstString(fields, fieldNum) {
  const entries = fields.get(fieldNum);
  if (!entries || !entries.length) return null;
  const entry = entries[0];
  if (entry.wireType !== 2 || Buffer.isBuffer(entry.value) === false) return null;
  try {
    return entry.value.toString('utf8');
  } catch {
    return null;
  }
}

// O Antigravity Pro separa quota em dois grupos (ver quota-sources.js
// pra tela oficial `/quota`): Gemini de um lado, Claude+GPT do outro.
// Classificamos pelo nome do modelo (campo 19, ex.: "gemini-3.8-flash",
// "claude-sonnet-4-6", "gpt-oss-120b-medium") pra poder mostrar o mesmo
// agrupamento usando o token estimado local, quando a % oficial nao
// estiver disponivel.
function modelGroup(modelName) {
  if (!modelName) return 'other';
  if (modelName.startsWith('gemini')) return 'gemini';
  if (modelName.startsWith('claude') || modelName.startsWith('gpt')) return 'claudeAndGpt';
  return 'other';
}

// Extrai {inputTokens, outputTokens, thinkingTokens} de UM blob de
// gen_metadata (uma linha da tabela). Retorna null se o blob nao tiver o
// formato esperado (ex.: registros de telemetria sem geracao de modelo).
function extractTokensFromBlob(buf) {
  let top;
  try {
    top = decodeMessage(buf);
  } catch {
    return null;
  }
  const field1 = top.get(1);
  if (!field1) return null;
  for (const entry of field1) {
    if (entry.wireType !== 2 || !(entry.value instanceof Map)) continue;
    const outer = entry.value;
    const field4 = outer.get(4);
    if (!field4) continue;
    for (const genEntry of field4) {
      if (genEntry.wireType !== 2 || !(genEntry.value instanceof Map)) continue;
      const gen = genEntry.value;
      const inputTokens = firstVarint(gen, 2);
      const outputTokens = firstVarint(gen, 3);
      const thinkingTokens = firstVarint(gen, 9);
      if (inputTokens || outputTokens || thinkingTokens) {
        const modelName = firstString(outer, 19);
        return { inputTokens, outputTokens, thinkingTokens, modelName, group: modelGroup(modelName) };
      }
    }
  }
  return null;
}

function listConversationDbFiles() {
  const files = [];
  for (const { source, dir } of CONVERSATION_DIRS) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir)) {
      if (!entry.endsWith('.db')) continue;
      const full = path.join(dir, entry);
      let stat;
      try {
        stat = fs.statSync(full);
      } catch {
        continue;
      }
      files.push({
        source,
        conversationId: entry.replace(/\.db$/, ''),
        path: full,
        mtimeMs: stat.mtimeMs,
      });
    }
  }
  return files;
}

// Le uma conversa e soma os tokens de todas as linhas de gen_metadata.
// Cada linha e' um "step" (uma chamada ao modelo); somamos todas pra ter o
// total da conversa inteira, do mesmo jeito que usage.js soma por sessao.
function readConversationTotals(fileInfo) {
  let db;
  try {
    db = new DatabaseSync(fileInfo.path, { readOnly: true });
  } catch {
    return null;
  }
  try {
    const rows = db.prepare('SELECT data FROM gen_metadata').iterate();
    let inputTokens = 0;
    let outputTokens = 0;
    let thinkingTokens = 0;
    let steps = 0;
    const byGroup = { gemini: 0, claudeAndGpt: 0, other: 0 };
    for (const row of rows) {
      require('./history-progress')();
      if (row.data.byteLength > 8 * 1024 * 1024) continue;
      const tokens = extractTokensFromBlob(Buffer.from(row.data));
      if (!tokens) continue;
      inputTokens += tokens.inputTokens;
      outputTokens += tokens.outputTokens;
      thinkingTokens += tokens.thinkingTokens;
      byGroup[tokens.group] += tokens.inputTokens + tokens.outputTokens;
      steps += 1;
    }
    if (!steps) return null;
    return {
      source: fileInfo.source,
      conversationId: fileInfo.conversationId,
      timestamp: fileInfo.mtimeMs,
      inputTokens,
      outputTokens,
      thinkingTokens,
      byGroup,
      totalTokens: inputTokens + outputTokens,
      steps,
    };
  } catch {
    return null;
  } finally {
    try {
      db.close();
    } catch {
      // best-effort
    }
  }
}

// `timestamp` de cada entrada e' a data de ultima modificacao do .db (SQLite
// atualiza mtime a cada escrita), nao o timestamp exato de cada chamada -
// Portanto todos os totais por periodo sao estimativas de conversas
// modificadas no periodo; nao representam o consumo exato desse periodo.
function readEntries(sinceMs) {
  const cutoff = sinceMs ? Date.now() - sinceMs : 0;
  const entries = [];
  for (const fileInfo of listConversationDbFiles()) {
    if (fileInfo.mtimeMs < cutoff) continue;
    const totals = readConversationTotals(fileInfo);
    if (totals) entries.push(totals);
  }
  return entries;
}

function sumTokens(entries) {
  return entries.reduce((acc, e) => acc + e.totalTokens, 0);
}

function sumByGroup(entries) {
  const total = { gemini: 0, claudeAndGpt: 0, other: 0 };
  for (const e of entries) {
    if (!e.byGroup) continue;
    total.gemini += e.byGroup.gemini || 0;
    total.claudeAndGpt += e.byGroup.claudeAndGpt || 0;
    total.other += e.byGroup.other || 0;
  }
  return total;
}

function localDateKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function getTodayTokens() {
  const todayKey = localDateKey(Date.now());
  return sumTokens(readEntries(THIRTY_DAYS_MS).filter((e) => localDateKey(e.timestamp) === todayKey));
}

function getWeeklyTokens() {
  return sumTokens(readEntries(SEVEN_DAYS_MS));
}

function getMonthlyTokens() {
  const start = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  return sumTokens(readEntries(Date.now() - start + 86400000).filter(e => e.timestamp >= start));
}

// Snapshot pronto pra UI: totais + lista de conversas recentes (pra
// eventual breakdown/debug), no mesmo espirito de usage.getSnapshot().
function getSnapshot() {
  const available = CONVERSATION_DIRS.some(({ dir }) => fs.existsSync(dir));
  if (!available) {
    return {
      available: false,
      estimated: true, periodBasis: 'conversation-mtime',
      todayTokens: 0,
      weeklyTokens: 0,
      monthlyTokens: 0,
      byGroupEstimate: { gemini: 0, claudeAndGpt: 0, other: 0 },
      recentConversations: [],
    };
  }
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const monthEntries = readEntries(Math.max(THIRTY_DAYS_MS, Date.now() - monthStart + 86400000));
  const todayKey = localDateKey(Date.now());
  return {
    available: true,
    estimated: true, periodBasis: 'conversation-mtime',
    todayTokens: sumTokens(monthEntries.filter((e) => localDateKey(e.timestamp) === todayKey)),
    weeklyTokens: sumTokens(monthEntries.filter((e) => e.timestamp >= Date.now() - SEVEN_DAYS_MS)),
    monthlyTokens: sumTokens(monthEntries.filter(e => e.timestamp >= monthStart)),
    // Split estimado (token local, nao % oficial) por familia de modelo -
    // ver modelGroup() acima. Janela de 30 dias, so pra dar uma nocao de
    // "voce usa mais Gemini ou Claude/GPT dentro do Antigravity" quando a
    // quota oficial (official, abaixo) nao estiver disponivel.
    byGroupEstimate: sumByGroup(monthEntries),
    recentConversations: monthEntries
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 10),
  };
}

module.exports = {
  readEntries,
  getTodayTokens,
  getWeeklyTokens,
  getMonthlyTokens,
  getSnapshot,
  // exportado pra teste isolado (node -e) e pra reuso caso precisemos
  // decodificar outro campo do mesmo blob no futuro.
  extractTokensFromBlob,
  decodeMessage,
};

'use strict';
const { randomUUID } = require('node:crypto');
const MAX_TEXT = 2 * 1024 * 1024;
function sanitize(text) {
  let value = String(text || ''), redactions = 0;
  const replace = (pattern, replacement) => { value = value.replace(pattern, (...args) => { redactions++; return typeof replacement === 'function' ? replacement(...args) : replacement; }); };
  replace(/-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?-----END [^-\r\n]*PRIVATE KEY-----/g, '[CHAVE PRIVADA REMOVIDA]');
  replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}|AIza[A-Za-z0-9_-]{30,}|(?:AKIA|ASIA)[A-Z0-9]{16})\b/g, '[TOKEN REMOVIDO]');
  replace(/\b(Bearer\s+)[A-Za-z0-9._~+\/-]{12,}=*/gi, (_match, prefix) => prefix + '[REMOVIDO]');
  replace(/(\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|senha|aws_secret_access_key)\b["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;\r\n]+)/gi, (_match, prefix) => prefix + '[REMOVIDO]');
  replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[EMAIL REMOVIDO]');
  replace(/\b[A-Z]:[\\/](?:Users|Documents and Settings)[\\/][^\\/\s"'<>]+/gi, '[HOME]');
  replace(/\/(?:home|Users)\/[^/\s"'<>]+/g, '[HOME]');
  return { text: value, redactions };
}
class ReviewDrafts {
  constructor({ ttlMs = 15 * 60 * 1000, limit = 20 } = {}) { this.entries = new Map(); this.ttlMs = ttlMs; this.limit = limit; }
  prepare(kind, key, text) {
    for (const [id, entry] of this.entries) if (Date.now() - entry.at > this.ttlMs) this.entries.delete(id);
    if (typeof text !== 'string' || text.length > MAX_TEXT) throw Error('Contexto muito grande para revisão. Reduza o histórico.');
    while (this.entries.size >= this.limit) this.entries.delete(this.entries.keys().next().value);
    const draftId = randomUUID(), result = sanitize(text);
    this.entries.set(draftId, { kind, key, at: Date.now() });
    return { draftId, ...result };
  }
  consume(kind, key, value = {}) {
    const draft = this.entries.get(value.draftId);
    if (!draft || draft.kind !== kind || draft.key !== key || Date.now() - draft.at > this.ttlMs) throw Error('A revisão expirou. Prepare e revise o contexto novamente.');
    if (typeof value.text !== 'string' || !value.text.trim() || value.text.length > MAX_TEXT) throw Error('Conteúdo revisado inválido.');
    this.entries.delete(value.draftId);
    return sanitize(value.text).text;
  }
}
module.exports = { ReviewDrafts, sanitize };

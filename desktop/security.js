'use strict';
const fs = require('node:fs');
const validSessionId = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
function projectDirectory(value) {
  if (typeof value !== 'string' || !value || /^[/\\]{2}/.test(value)) throw Error('Pasta local inválida.');
  const resolved = fs.realpathSync(value);
  if (!fs.statSync(resolved).isDirectory()) throw Error('O caminho não é uma pasta.');
  return resolved;
}
function trustedSender(event, contents, entryUrl) {
  return !!contents && event?.sender === contents && event.senderFrame === contents.mainFrame && event.senderFrame?.url === entryUrl;
}
function referenceUrl(value) {
  try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password && ['code.claude.com','learn.chatgpt.com','developers.openai.com'].includes(u.hostname) ? u.href : null; } catch { return null; }
}
module.exports = { validSessionId, projectDirectory, trustedSender, referenceUrl };

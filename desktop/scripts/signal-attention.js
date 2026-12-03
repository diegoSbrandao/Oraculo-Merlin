'use strict';

// Chamado por hooks do Claude Code (configurados em ~/.claude/settings.json):
// - "Notification" (kind default): dispara quando o Claude Code esta
//   esperando aprovacao/permissao ou avisando algo no terminal — grava
//   attention.json com o horario e a sessao (session_id do JSON que o hook
//   recebe no stdin), para o Oraculo acender so o terminal certo.
// - "PreToolUse"/"UserPromptSubmit"/"Stop" com argumento "clear": disparam
//   assim que voce aprova algo ou manda uma mensagem nova — apaga
//   attention.json na hora.
const fs = require('fs');
const path = require('path');
const os = require('os');

const kind = process.argv[2] || 'notification';
const dir = path.join(os.homedir(), '.oraculo-merlin');
const attentionPath = path.join(dir, 'attention.json');

function finish(input) {
  let hook = {};
  try { hook = JSON.parse(String(input || '').replace(/^﻿/, '').trim() || '{}') || {}; } catch { hook = {}; }
  fs.mkdirSync(dir, { recursive: true });
  if (kind === 'clear') {
    try { fs.unlinkSync(attentionPath); } catch { /* ja nao existia */ }
    return;
  }
  const session = typeof hook.session_id === 'string' && /^[\w-]{8,80}$/.test(hook.session_id) ? hook.session_id : null;
  fs.writeFileSync(attentionPath, JSON.stringify({ kind, ts: Date.now(), session }));
}

// The hook JSON arrives on stdin; never wait more than 1 s for it.
if (process.stdin.isTTY) finish('');
else {
  let input = '', done = false;
  const end = () => { if (!done) { done = true; finish(input); } };
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', d => { input += d; if (input.length > 65536) input = input.slice(0, 65536); });
  process.stdin.on('end', end);
  process.stdin.on('error', end);
  setTimeout(() => { end(); process.exit(0); }, 1000).unref();
}

'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const ignored = new Set(['node_modules', '.git', 'test-output']);
const forbidden = [/\.env(?:\.|$)/i, /(?:^|\/)(?:credentials|auth\.json|config\.toml|settings\.json|HANDOFF[^/]*|AGENTS\.md|CLAUDE\.md)$/i, /\.(?:pem|p12|pfx|key|jsonl|log)$/i];
const patterns = [
  /AKIA[A-Z0-9]{16}/, /(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}/,
  /sk-(?:proj-)?[A-Za-z0-9_-]{25,}/, /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /C:[\\/]+Users[\\/]+(?!Public(?:[\\/]|$))[^\s"'<>]+/i,
  /[A-Z0-9._%+-]+@(?!example\.(?:com|org|net)\b)[A-Z0-9.-]+\.[A-Z]{2,}/i,
];
let count = 0;
const problems = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ignored.has(entry.name)) continue;
    const file = path.join(dir, entry.name), relative = path.relative(root, file).replaceAll('\\', '/');
    if (entry.isSymbolicLink()) { problems.push(relative + ': symbolic link'); continue; }
    if (entry.isDirectory()) { walk(file); continue; }
    count++;
    if (forbidden.some(p => p.test(relative))) problems.push(relative + ': excluded filename');
    if (/\.(?:png|gif|webm|ico)$/.test(relative) || relative === 'scripts/audit-public.cjs') continue;
    const text = fs.readFileSync(file, 'utf8').replace(relative === 'package-lock.json' ? /i@izs\.me/g : /$^/g, 'public-package-contact');
    patterns.forEach((p, i) => { if (p.test(text)) problems.push(relative + ': content rule ' + (i + 1)); });
  }
}
walk(root);
if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1; }
else console.log(`Public-content checks passed: ${count} files. Binary assets require visual review.`);

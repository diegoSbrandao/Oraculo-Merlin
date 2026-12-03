'use strict';
const fs = require('node:fs'), path = require('node:path');
function resolveClients(home, env = process.env) {
  const find = (override, relative, name) => {
    if (override) return override;
    const candidates = relative.map(p => path.join(home, p));
    for (const dir of (env.PATH || '').split(path.delimiter)) if (dir) candidates.push(path.join(dir, name));
    return candidates.find(f => fs.existsSync(f)) || candidates[0];
  };
  return {
    claude: find(env.ORACULO_CLAUDE_BIN, ['.local/bin/claude.exe'], 'claude.exe'),
    codex: find(env.ORACULO_CODEX_BIN, ['AppData/Local/Programs/OpenAI/Codex/bin/codex.exe'], 'codex.exe'),
    agy: find(env.ORACULO_AGY_BIN, ['AppData/Local/agy/bin/agy.exe'], 'agy.exe'),
    gemini: env.ORACULO_GEMINI_JS || path.join(home, 'AppData/Roaming/npm/node_modules/@google/gemini-cli/bundle/gemini.js')
  };
}
module.exports = { resolveClients };

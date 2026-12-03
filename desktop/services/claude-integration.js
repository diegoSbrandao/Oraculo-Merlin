'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), { randomUUID, createHash } = require('node:crypto');
const hash = value => createHash('sha256').update(value).digest('hex');
function atomic(file, value, io = fs) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try { io.writeFileSync(tmp, value, { flag: 'wx', mode: 0o600 }); io.renameSync(tmp, file); }
  finally { try { io.unlinkSync(tmp); } catch {} }
}
function locations({ home = os.homedir(), configDir = process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), io = fs } = {}) {
  const dir = path.join(home, '.oraculo-merlin', 'integrations');
  return { io, configDir, file: path.join(configDir, 'settings.json'), dir, manifest: path.join(dir, 'claude-install.json') };
}
function readSettings(io, file) {
  const original = io.existsSync(file) ? io.readFileSync(file, 'utf8') : '{}';
  const settings = JSON.parse(original.replace(/^\uFEFF/, ''));
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw Error('Configuração Claude inválida; nenhuma alteração aplicada.');
  return { original, settings };
}
function install(options = {}) {
  const { io, configDir, file, dir, manifest } = locations(options), { original, settings } = readSettings(io, file);
  const previous = io.existsSync(manifest) ? io.readFileSync(manifest, 'utf8') : null;
  const saved = previous ? JSON.parse(previous) : null;
  if (saved && saved.settingsFile !== file) throw Error('Há uma integração registrada em outra pasta. Restaure-a antes de mudar CLAUDE_CONFIG_DIR.');
  const quote = value => '"' + value.replaceAll('\\', '/') + '"', node = quote(process.execPath);
  const command = node + ' ' + quote(path.join(dir, 'claude-statusline.cjs'));
  if (settings.statusLine?.command && settings.statusLine.command !== command) throw Error('Já existe uma status line personalizada. Nenhuma configuração foi alterada.');
  const record = saved || { version: 1, settingsFile: file, hadStatusLine: Object.hasOwn(settings, 'statusLine') && settings.statusLine?.command !== command, statusLine: settings.statusLine, commands: [], files: {} };
  settings.statusLine = { ...settings.statusLine, type: 'command', command }; record.installedStatusLine = settings.statusLine;
  const assets = [['claude-statusline.cjs', path.join(__dirname, '../claude-statusline.js')]];
  if (options.hooks) {
    assets.push(['signal-attention.js', path.join(__dirname, '../scripts/signal-attention.js')]);
    settings.hooks ||= {};
    for (const event of ['Notification', 'PreToolUse', 'UserPromptSubmit', 'Stop']) {
      const hook = node + ' ' + quote(path.join(dir, 'signal-attention.js')) + (event === 'Notification' ? '' : ' clear');
      const list = settings.hooks[event] || [];
      if (!Array.isArray(list)) throw Error('Configuração de hooks inesperada; nenhuma alteração aplicada.');
      if (!list.some(rule => (rule.hooks || []).some(item => item.command === hook))) list.push({ hooks: [{ type: 'command', command: hook, timeout: 2 }] });
      settings.hooks[event] = list;
      if (!record.commands.includes(hook)) record.commands.push(hook);
    }
  }
  io.mkdirSync(configDir, { recursive: true }); io.mkdirSync(dir, { recursive: true });
  const backup = file + '.oraculo-backup-' + randomUUID(); io.writeFileSync(backup, original, { mode: 0o600, flag: 'wx' }); record.backup ||= backup;
  try {
    for (const [name, source] of assets) { const content = io.readFileSync(source); atomic(path.join(dir, name), content, io); record.files[name] = hash(content); }
    atomic(manifest, JSON.stringify(record, null, 2), io);
    atomic(file, JSON.stringify(settings, null, 2) + '\n', io);
  } catch (error) {
    // Replace settings last; earlier write failures preserve the original.
    try { if (previous) atomic(manifest, previous, io); else io.unlinkSync(manifest); } catch {}
    throw error;
  }
  return { backup };
}
function uninstall(options = {}) {
  const { io, file, dir, manifest } = locations(options);
  if (!io.existsSync(manifest)) return { changed: false, message: 'Nenhuma integração registrada. Configuração preservada.' };
  const record = JSON.parse(io.readFileSync(manifest, 'utf8'));
  if (record.settingsFile !== file) throw Error('CLAUDE_CONFIG_DIR difere da instalação registrada. Nenhuma alteração aplicada.');
  const { settings, original } = readSettings(io, file);
  if (JSON.stringify(settings.statusLine) === JSON.stringify(record.installedStatusLine)) {
    if (record.hadStatusLine) settings.statusLine = record.statusLine; else delete settings.statusLine;
  }
  for (const [event, rules] of Object.entries(settings.hooks || {})) {
    if (!Array.isArray(rules)) continue;
    settings.hooks[event] = rules.map(rule => !Array.isArray(rule.hooks) ? rule : ({ ...rule, hooks: rule.hooks.filter(item => !record.commands.includes(item.command)) })).filter(rule => !Array.isArray(rule.hooks) || rule.hooks.length);
    if (!settings.hooks[event].length) delete settings.hooks[event];
  }
  if (settings.hooks && !Object.keys(settings.hooks).length) delete settings.hooks;
  const backup = file + '.oraculo-backup-' + randomUUID(); io.writeFileSync(backup, original, { mode: 0o600, flag: 'wx' });
  atomic(file, JSON.stringify(settings, null, 2) + '\n', io);
  for (const name of ['claude-statusline.cjs', 'signal-attention.js']) {
    const target = path.join(dir, name);
    try { if (record.files[name] && hash(io.readFileSync(target)) === record.files[name]) io.unlinkSync(target); } catch {}
  }
  io.unlinkSync(manifest); return { changed: true, backup };
}
module.exports = { install, uninstall, restore: uninstall };

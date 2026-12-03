'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { install, uninstall } = require('../desktop/scripts/install-claude-integration');
const { resolveClients } = require('../desktop/client-paths');
test('client overrides support other installation locations', () => {
  assert.deepEqual(resolveClients('unused', { PATH: '', ORACULO_CLAUDE_BIN: 'custom-claude.exe', ORACULO_CODEX_BIN: 'custom-codex.exe', ORACULO_AGY_BIN: 'custom-agy.exe', ORACULO_GEMINI_JS: 'custom-gemini.js' }), { claude: 'custom-claude.exe', codex: 'custom-codex.exe', agy: 'custom-agy.exe', gemini: 'custom-gemini.js' });
});
test('integration backs up settings, preserves hooks and remains idempotent', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oraculo-connect-'));
  const configDir = path.join(home, '.claude'), file = path.join(configDir, 'settings.json');
  fs.mkdirSync(configDir); const original = JSON.stringify({ theme: 'dark', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'existing-hook' }] }] } });
  fs.writeFileSync(file, original);
  const first = install({ home, configDir, hooks: true });
  assert.equal(fs.readFileSync(first.backup, 'utf8'), original);
  const before = JSON.parse(fs.readFileSync(file));
  assert.equal(before.theme, 'dark'); assert.equal(before.hooks.Stop.length, 2);
  assert.ok(before.statusLine.command.includes('claude-statusline.cjs'));
  assert.ok(fs.existsSync(path.join(home,'.oraculo-merlin','integrations','signal-attention.js')));
  const oldNow = Date.now; Date.now = () => oldNow() + 1000;
  try { install({ home, configDir, hooks: true }); } finally { Date.now = oldNow; }
  assert.equal(JSON.parse(fs.readFileSync(file)).hooks.Stop.length, 2);
});
test('existing custom status line is preserved without changes', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oraculo-existing-'));
  const configDir = path.join(home, '.claude'); fs.mkdirSync(configDir);
  const file = path.join(configDir, 'settings.json'), original = '{"statusLine":{"command":"my-status"}}'; fs.writeFileSync(file, original);
  assert.throws(() => install({ home, configDir }), /Já existe/);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
});
test('uninstall restores owned settings and preserves subsequent user edits', () => {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'oraculo-restore-')),configDir=path.join(home,'.claude'),file=path.join(configDir,'settings.json');
  fs.mkdirSync(configDir);fs.writeFileSync(file,JSON.stringify({theme:'dark',hooks:{Stop:[{hooks:[{type:'command',command:'existing-hook'}]}]}}));
  install({home,configDir,hooks:true});install({home,configDir,hooks:true});
  const edited=JSON.parse(fs.readFileSync(file));edited.theme='light';edited.hooks.Stop.push({hooks:[{type:'command',command:'new-user-hook'}]});fs.writeFileSync(file,JSON.stringify(edited));
  const result=uninstall({home,configDir});assert.equal(result.changed,true);
  const restored=JSON.parse(fs.readFileSync(file));assert.equal(restored.theme,'light');assert.equal(restored.statusLine,undefined);assert.deepEqual(restored.hooks.Stop.map(rule=>rule.hooks[0].command),['existing-hook','new-user-hook']);
  assert.equal(fs.existsSync(path.join(home,'.oraculo-merlin','integrations','claude-statusline.cjs')),false);assert.equal(uninstall({home,configDir}).changed,false);
});
test('uninstall preserves a replacement status line and an edited collector', () => {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'oraculo-restore-')),configDir=path.join(home,'.claude'),file=path.join(configDir,'settings.json');
  install({home,configDir});const edited=JSON.parse(fs.readFileSync(file));edited.statusLine={command:'user-replacement'};fs.writeFileSync(file,JSON.stringify(edited));
  const collector=path.join(home,'.oraculo-merlin','integrations','claude-statusline.cjs');fs.appendFileSync(collector,'\n// user edit\n');
  uninstall({home,configDir});assert.equal(JSON.parse(fs.readFileSync(file)).statusLine.command,'user-replacement');assert.equal(fs.existsSync(collector),true);
});
test('failed installation restores its manifest and leaves settings untouched', () => {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'oraculo-rollback-')),configDir=path.join(home,'.claude'),file=path.join(configDir,'settings.json');fs.mkdirSync(configDir);fs.writeFileSync(file,'{"theme":"dark"}');
  const io=Object.create(fs);io.renameSync=(from,to)=>{if(to===file)throw Error('fixture write denied');return fs.renameSync(from,to);};
  assert.throws(()=>install({home,configDir,io}),/write denied/);assert.equal(fs.readFileSync(file,'utf8'),'{"theme":"dark"}');assert.equal(fs.existsSync(path.join(home,'.oraculo-merlin','integrations','claude-install.json')),false);
});

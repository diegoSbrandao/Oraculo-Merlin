'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const security = require('../desktop/security');
const { LiveSessions, assign } = require('../desktop/live-sessions');
const source = fs.readFileSync(path.join(root,'desktop/main.js'),'utf8');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(),'oraculo-security-'));
test('only session IDs in UUID format can become resume arguments', () => {
  for (const value of ['--help','--dangerously-skip-permissions','x;command','../id','not-a-session']) assert.equal(security.validSessionId(value), false);
  assert.equal(security.validSessionId('aaaaaaaa-0000-0000-0000-000000000001'), true);
});
test('project paths must be local directories, never executable or regular files', () => {
  const dir = temp(), file = path.join(dir,'fixture.txt'); fs.writeFileSync(file,'synthetic');
  assert.equal(security.projectDirectory(dir), fs.realpathSync(dir));
  assert.throws(() => security.projectDirectory(file));
  assert.throws(() => security.projectDirectory('\\\\untrusted-host\\share'));
});
test('IPC rejects different windows, frames and URLs', async () => {
  const entryUrl = 'file:///oraculo/index.html', frame = { url: entryUrl }, contents = { mainFrame: frame };
  const registered = new Map();
  const start = source.indexOf('function handle(channel'), end = source.indexOf('// ---------- sessions (expanded window)', start);
  vm.runInNewContext(source.slice(start,end), { ipcMain: { handle: (channel, fn) => registered.set(channel,fn), on: () => {} }, mainWindow: { webContents: contents }, ENTRY_URL: entryUrl, trustedSender: security.trustedSender });
  // Evaluate the real registration wrapper with a harmless handler.
  const context = { ipcMain: { handle: (channel, fn) => registered.set(channel,fn), on: () => {} }, mainWindow: { webContents: contents }, ENTRY_URL: entryUrl, trustedSender: security.trustedSender };
  vm.runInNewContext(source.slice(start,end) + '\nhandle("fixture", () => "ok");',context);
  const fn=registered.get('fixture');
  assert.equal(fn({ sender: contents, senderFrame: frame }), 'ok');
  assert.throws(() => fn({ sender: {}, senderFrame: frame }));
  assert.throws(() => fn({ sender: contents, senderFrame: { url: entryUrl } }));
  frame.url='file:///untrusted.html'; assert.throws(() => fn({ sender: contents, senderFrame: frame }));
});
test('navigation blocks local files and external links have a narrow allowlist', () => {
  let listener;
  const start=source.indexOf("mainWindow.webContents.on('will-navigate'"), end=source.indexOf('\n',start);
  vm.runInNewContext(source.slice(start,end),{mainWindow:{webContents:{on:(_name,fn)=>{listener=fn;}}}});
  let blocked=false;listener({preventDefault:()=>{blocked=true;}},'file:///untrusted.html');assert.equal(blocked,true);
  assert.equal(security.referenceUrl('https://example.com'), null);
  assert.equal(security.referenceUrl('https://code.claude.com/docs/en/statusline'), 'https://code.claude.com/docs/en/statusline');
});
test('Git Bash discovery does not use PATH parent folders', () => {
  const source=fs.readFileSync(path.join(root,'desktop/services/terminals.js'),'utf8');
  const start=source.indexOf('function findGitBash()'),end=source.indexOf('function launchTerminal(',start);
  const context={process:{env:{PATH:'untrusted-directory'}},path,fs:{existsSync:()=>true}};
  assert.equal(vm.runInNewContext(source.slice(start,end)+'\nfindGitBash()',context),undefined);
});
test('uncertain session assignment cannot terminate a process', async () => {
  const now=Date.now(), process={pid:1234,name:'claude.exe',created:now,cmd:'claude'};
  const sessions=[{key:'claude:a',id:'aaaaaaaa',tool:'claude',start:new Date(now).toISOString(),end:new Date(now+1).toISOString()}];
  let kills=0;const manager=new LiveSessions({listProcesses:async()=>[process],terminate:async()=>{kills++;return{ok:true};}});
  await manager.apply(sessions); assert.equal(assign([process],sessions).get('claude:a').confidence,'heuristic');
  assert.equal((await manager.close('claude:a')).ok,false);assert.equal(kills,0);
});
test('changed PID identity is rejected before termination', async () => {
  const now=Date.now(), process={pid:1234,name:'claude.exe',created:now,cmd:'claude --resume aaaaaaaa'};
  const sessions=[{key:'claude:a',id:'aaaaaaaa',tool:'claude',start:new Date(now).toISOString(),end:new Date(now).toISOString()}];
  let current=process,kills=0;const manager=new LiveSessions({listProcesses:async()=>[current],terminate:async()=>{kills++;return{ok:true};}});
  await manager.apply(sessions);current={...process,created:now+1};
  assert.equal((await manager.close('claude:a')).ok,false);assert.equal(kills,0);
  current=process;await manager.apply(sessions);assert.equal((await manager.close('claude:a')).ok,true);assert.equal(kills,1);
});
test('normal termination omits force and never retries forcibly by itself',async()=>{
  const {terminateProcess}=require('../desktop/live-sessions');const calls=[];
  const execFileImpl=(bin,args,options,callback)=>{calls.push({bin,args,options});callback(Error('fixture cannot close normally'));};
  const normal=await terminateProcess(1234,{execFileImpl});assert.equal(normal.needsForce,true);assert.equal(calls.length,1);assert.ok(!calls[0].args.includes('/F'));assert.equal(calls[0].options.windowsHide,true);
  await terminateProcess(1234,{force:true,execFileImpl});assert.ok(calls[1].args.includes('/F'));
});
test('saving handoffs in the project requires native confirmation and never overwrites', async () => {
  const dir=temp(), project=path.join(dir,'project'), handoffs=path.join(dir,'handoffs');fs.mkdirSync(project);
  let handler,consent=1;
  const drafts=new (require('../desktop/services/review-drafts').ReviewDrafts)();
  require('../desktop/services/session-transfer').registerHandoffs({handle:(name,fn)=>{if(name==='sessions:handoff')handler=fn;},findSession:async()=>({cwd:project}),usage:{sessionDetail:async()=>({view:{tool:'claude',id:'aaaaaaaa-0000-0000-0000-000000000001'},markdown:'synthetic handoff'})},drafts,dataDir:dir,dialog:{showMessageBox:async()=>({response:consent})},getWindow:()=>({}),clipboard:{writeText:()=>{}},bashQuote:x=>x});
  const options=()=>({...drafts.prepare('handoff','fixture','synthetic handoff'),inProject:true});
  await handler({},'fixture',options());assert.equal(fs.readdirSync(project).length,0);
  consent=0;await handler({},'fixture',options());await handler({},'fixture',options());
  assert.equal(fs.readdirSync(project).length,2);assert.equal(fs.readdirSync(handoffs).length,3);
});
test('CSP and sandbox are present in functional renderer configuration', () => {
  assert.match(fs.readFileSync(path.join(root,'desktop/renderer/index.html'),'utf8'),/Content-Security-Policy/);
  assert.match(source,/sandbox: true/);
});
test('session suite never removes or rewrites a directory supplied as an argument', () => {
  const dir=temp(),sentinel=path.join(dir,'keep.txt');fs.writeFileSync(sentinel,'keep');
  const result=require('node:child_process').spawnSync(process.execPath,[path.join(root,'desktop/scripts/test-sessions.js'),dir],{encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);assert.equal(fs.readFileSync(sentinel,'utf8'),'keep');
});

'use strict';
const { app, BrowserWindow }=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {PassThrough}=require('node:stream'),{EventEmitter}=require('node:events');
const home=fs.mkdtempSync(path.join(os.tmpdir(),'oraculo-window-'));os.homedir=()=>home;
app.setPath('userData',path.join(home,'electron'));app.setName('Oraculo renderer test');app.setLoginItemSettings=()=>{};app.getLoginItemSettings=()=>({openAtLogin:false});
process.env.CLAUDE_CONFIG_DIR=path.join(home,'.claude');process.env.CODEX_HOME=path.join(home,'.codex');process.env.GEMINI_CONFIG_DIR=path.join(home,'.gemini');
for(const key of ['ORACULO_CLAUDE_BIN','ORACULO_CODEX_BIN','ORACULO_AGY_BIN','ORACULO_GEMINI_JS'])delete process.env[key];
process.env.PATH='';process.env.ORACULO_LIVE_PROCESSES='[]';process.env.ORACULO_WAITING_PROCESSES='';
// The foreground watcher is simulated; this smoke test must not inspect real terminals.
require('node:child_process').spawn=command=>{
  if(command!=='powershell.exe')throw Error('Unexpected external process in window test');
  return Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),stdin:new PassThrough(),kill(){}});
};
require('../desktop/main');
setTimeout(()=>{console.error('Native renderer test exceeded 30 seconds.');app.exit(1);},30000).unref();
app.whenReady().then(async()=>{
  try{
    const win=BrowserWindow.getAllWindows()[0];assert.ok(win);
    const errors=[];win.webContents.on('console-message',(_event,details)=>{if(details.level==='error')errors.push(details.message);});
    if(win.webContents.isLoading())await new Promise(resolve=>win.webContents.once('did-finish-load',resolve));
    const value=await win.webContents.executeJavaScript('window.oraculoApi.requestSnapshot().then(s=>({hasBridge:typeof window.oraculoApi === "object",hasNode:typeof require !== "undefined",hasSnapshot:!!s}))');
    assert.equal(value.hasBridge,true);assert.equal(value.hasNode,false);assert.equal(value.hasSnapshot,true);
    const original=win.webContents.getURL();await win.webContents.executeJavaScript('location.href="file:///untrusted-example.html"');
    await new Promise(resolve=>setTimeout(resolve,150));assert.equal(win.webContents.getURL(),original);
    assert.deepEqual(errors,[]);
    console.log('PASS: native functional window, isolated fixtures, real preload/IPC and blocked local navigation; no real accounts or terminals used.');app.exit(0);
  }catch(error){console.error(error.stack);app.exit(1);}
});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const home=fs.mkdtempSync(path.join(os.tmpdir(),'oraculo-readers-'));os.homedir=()=>home;
process.env.CLAUDE_CONFIG_DIR=path.join(home,'custom-claude');process.env.CODEX_HOME=path.join(home,'custom-codex');process.env.GEMINI_CONFIG_DIR=path.join(home,'custom-gemini');
const write=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);};
test('one oversized Gemini file and malformed Codex file do not discard valid usage',()=>{
  const now=new Date().toISOString();
  write(path.join(process.env.CODEX_HOME,'sessions','rollout-valid.jsonl'),JSON.stringify({type:'event_msg',timestamp:now,payload:{type:'token_count',info:{total_token_usage:{total_tokens:42}}}})+'\n');
  write(path.join(process.env.CODEX_HOME,'sessions','rollout-large.jsonl'),Buffer.alloc(16*1024*1024+2,120));
  write(path.join(process.env.GEMINI_CONFIG_DIR,'tmp','session-large.json'),Buffer.alloc(16*1024*1024+2,120));
  write(path.join(process.env.GEMINI_CONFIG_DIR,'tmp','session-large.jsonl'),Buffer.alloc(16*1024*1024+2,120));
  write(path.join(process.env.GEMINI_CONFIG_DIR,'tmp','session-valid.json'),JSON.stringify({messages:[{id:'valid',type:'gemini',timestamp:now,tokens:{total:23}}]}));
  const snapshot=require('../desktop/providers-local').getSnapshot();assert.equal(snapshot.codex.todayTokens,42);assert.equal(snapshot.gemini.todayTokens,23);
});
test('Claude usage and export use CLAUDE_CONFIG_DIR',()=>{
  write(path.join(process.env.CLAUDE_CONFIG_DIR,'projects','fixture','aaaaaaaa-0000-0000-0000-000000000001.jsonl'),JSON.stringify({type:'assistant',timestamp:new Date().toISOString(),message:{id:'fixture',model:'fixture',usage:{input_tokens:10,output_tokens:4}}})+'\n');
  const usage=require('../desktop/usage');assert.equal(usage.getSnapshot().todayTokens,14);assert.equal(usage.getSessionHistory().length,1);
});
test('Antigravity period totals explicitly report conversation-mtime estimates',()=>{
  const {DatabaseSync}=require('node:sqlite');const dir=path.join(process.env.GEMINI_CONFIG_DIR,'antigravity','conversations');fs.mkdirSync(dir,{recursive:true});
  const db=new DatabaseSync(path.join(dir,'fixture.db'));db.exec('CREATE TABLE gen_metadata (data BLOB)');db.close();
  const snapshot=require('../desktop/antigravity').getSnapshot();assert.equal(snapshot.available,true);assert.equal(snapshot.estimated,true);assert.equal(snapshot.periodBasis,'conversation-mtime');
});
test('Excel export remains compatible with the patched UUID dependency',async()=>{
  const Excel=require('exceljs'),book=new Excel.Workbook(),sheet=book.addWorksheet('fixture');sheet.addRow([42]);sheet.addRow([23]);
  sheet.addConditionalFormatting({ref:'A1:A2',rules:[{type:'dataBar',cfvo:[{type:'min'},{type:'max'}],color:{argb:'FF00FF00'}}]});
  const buffer=await book.xlsx.writeBuffer(),read=new Excel.Workbook();await read.xlsx.load(buffer);assert.equal(read.worksheets[0].getCell('A1').value,42);
});
test('a manipulated session log cannot generate a resume command with an option as ID',async()=>{
  write(path.join(process.env.CLAUDE_CONFIG_DIR,'projects','fixture','--help.jsonl'),JSON.stringify({type:'user',timestamp:new Date().toISOString(),message:{content:'synthetic'}})+'\n');
  const sessions=require('../desktop/sessions'),rows=await sessions.listSessions();
  assert.equal(rows.find(row=>row.id==='--help').resume,null);
  await assert.rejects(sessions.sessionDetail('claude:--help'));
});
test('unknown title pricing is not displayed as zero cost',()=>{
  const {SessionTitles}=require('../desktop/session-titles');
  const titles=new SessionTitles({dataDir:fs.mkdtempSync(path.join(os.tmpdir(),'oraculo-titles-')),findCodex:()=>'',input:async()=>({text:'',prompts:0})});
  titles.write({fixture:{title:'synthetic',cost:null,totalCost:0,calls:1}});
  assert.equal(titles.summary(false).cost,null);assert.equal(titles.summary(false).perCall,null);
  titles.write({fixture:{title:'synthetic',cost:0.2,totalCost:0.5,calls:2}});
  assert.equal(titles.summary(false).cost,0.5);assert.equal(titles.summary(false).perCall,0.25);
  titles.write({fixture:{title:'synthetic',cost:0.2,totalCost:0.5,calls:2,unpricedCalls:1}});
  assert.equal(titles.summary(false).unpriced,true);assert.equal(titles.summary(false).cost,null);
});

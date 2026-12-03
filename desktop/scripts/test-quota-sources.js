'use strict';
const assert=require('assert/strict'),fs=require('fs'),path=require('path'),os=require('os');
const {googleQuota,claudeQuota,codexQuota}=require('../quota-sources');const {collect}=require('../claude-statusline');
let checks=0;const equal=(a,b)=>{assert.deepEqual(a,b);checks++;};const reject=fn=>{assert.throws(fn);checks++;};
const now=Date.now(),reset=new Date(now+3600000).toISOString();
const sample={num_turns:0,usage:{total_tokens:0},command:{name:'usage',data:{groups:[{name:'Claude and GPT models',buckets:[{id:'3p-5h',window:'5h',remaining_fraction:.05,reset_time:reset}]},{name:'Gemini Models',buckets:[{id:'gemini-5h',window:'5h',remaining_fraction:.8,reset_time:reset},{id:'gemini-weekly',window:'weekly',remaining_fraction:.6,reset_time:reset}]},{name:'Gemini Argon',buckets:[{id:'argon',window:'weekly',remaining_fraction:.4,reset_time:reset}]}]}}};
const g=googleQuota(sample,now);equal(Math.round(g.primary.usedPercent),20);equal(Math.round(g.secondary.usedPercent),40);equal(g.observedAt,now);equal(g.primary.resetsAt,Date.parse(reset)/1000);equal(g.additional.length,1);equal(g.additional[0].label,'Gemini Argon');
reject(()=>googleQuota({...sample,num_turns:1}));reject(()=>googleQuota({...sample,usage:{total_tokens:1}}));reject(()=>googleQuota({...sample,command:{name:'prompt'}}));reject(()=>googleQuota({...sample,command:{name:'usage',data:{groups:[sample.command.data.groups[0]]}}}));
const bad=JSON.parse(JSON.stringify(sample));bad.command.data.groups[1].buckets[0].remaining_fraction=2;equal(googleQuota(bad).primary,null);
const c=collect({rate_limits:{five_hour:{used_percentage:21,resets_at:12345},seven_day:{used_percentage:20,resets_at:23456}},accessToken:'SECRET',session_id:'PRIVATE',messages:['PRIVATE']},now);equal(c,{observedAt:now,primary:{usedPercent:21,resetsAt:12345},secondary:{usedPercent:20,resetsAt:23456}});equal(collect({}).primary,null);equal(collect({rate_limits:{five_hour:{used_percentage:NaN}}}).primary,null);
equal(codexQuota({primary:{usedPercent:33,resetsAt:12345}},now).primary.usedPercent,33);
const home=fs.mkdtempSync(path.join(os.tmpdir(),'oraculo-quota-'));const dir=path.join(home,'.oraculo-merlin');fs.mkdirSync(dir);const file=path.join(dir,'claude-quota.json');equal(claudeQuota(home),null);fs.writeFileSync(file,JSON.stringify(c));equal(claudeQuota(home).secondary.usedPercent,20);fs.writeFileSync(file,JSON.stringify({...c,observedAt:now+3600000}));equal(claudeQuota(home),null);fs.writeFileSync(file,'bad JSON');equal(claudeQuota(home),null);
// Exact fixture files only; no user files or credential directories are touched.
fs.unlinkSync(file);fs.rmdirSync(dir);fs.rmdirSync(home);
console.log(`PASS: ${checks} official quota source checks`);

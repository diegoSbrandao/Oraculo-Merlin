'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),{EventEmitter}=require('events');
const {NativeAccounts,safeOpenAIUrl}=require('../native-accounts');
const {NativeRpc}=require('../native-rpc');
const home=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'oraculo-accounts-'));
let checks=0;const ok=(v,label)=>{assert.ok(v,label);checks++;};const calls=[];
class FakeRpc extends EventEmitter{
 constructor(fresh=false){super();this.fresh=fresh;this.signedIn=!fresh;}
 async request(method,params){calls.push({method,params});
  if(method==='initialize')return{authMethods:[{id:'oauth-personal'}]};
  if(method==='authenticate')return{_meta:{antigravity:{tier:{name:'Pro'}}}};
  if(method==='account/read')return{account:this.signedIn?{type:'chatgpt',email:'fixture@example.com',planType:'plus',accessToken:'PRIVATE_NOT_FOR_RENDERER'}:null};
  if(method==='account/rateLimits/read')return{rateLimits:{primary:{usedPercent:25,resetsAt:2000000000},secondary:null}};
  if(method==='account/usage/read')return{summary:{lifetimeTokens:42},dailyUsageBuckets:[{startDate:'2026-11-09',tokens:42}]};
  if(method==='account/login/start'){this.signedIn=true;return{authUrl:'https://auth.openai.com/oauth/authorize?state=fixture',loginId:'fixture'};}
  throw Error('Unexpected method');
 }
 notify(){} waitFor(){return Promise.resolve({success:true});}close(){this.emit('closed');}
}
(async()=>{
 const manager=new NativeAccounts({home,rpcFactory:()=>new FakeRpc()});
 for(const command of Object.values(manager.commands)){fs.mkdirSync(path.dirname(command),{recursive:true});fs.writeFileSync(command,'fixture');}
 manager.run=async()=>({value:{loggedIn:true,email:'fixture@example.com',authMethod:'claude.ai',subscriptionType:'pro'}});
 await manager.refresh();
 ok(manager.state.claude.connected,'Claude official status is recognized');
 ok(manager.state.chatgpt.connected,'ChatGPT native account is recognized');
 ok(manager.state.chatgpt.rateLimits.primary.usedPercent===25,'Native quota is exposed');
 ok(manager.state.chatgpt.usage.dailyUsageBuckets.length===1,'Native activity is exposed');
 ok(!JSON.stringify(manager.view()).includes('PRIVATE_NOT_FOR_RENDERER'),'Account tokens are not exposed');
 ok(!calls.some(c=>c.method==='authenticate'),'Google login is not started by a status check');
 await manager.connect('gemini');
 ok(manager.state.gemini.connected&&manager.state.gemini.client==='Antigravity','Google uses the installed supported client');
 ok(calls.some(c=>c.method==='authenticate'&&c.params.methodId==='oauth-personal'),'Official Google authentication method is used');
 await manager.connect('chatgpt');await manager.connect('claude');
 ok(!calls.some(c=>c.method==='account/login/start'),'Existing ChatGPT login is reused');
 ok(!fs.existsSync(path.join(home,'.oraculo-merlin/auth.json')),'Oráculo does not create a token store');
 ok(calls.every(c=>['initialize','authenticate','account/read','account/rateLimits/read','account/usage/read'].includes(c.method)),'No prompts or agent turns are submitted');
 await assert.rejects(manager.connect('unknown'));checks++;
 ok(manager.clients.size===0,'Native connections are closed after the checks');manager.close();
 ok(safeOpenAIUrl('https://chatgpt.com/auth?state=fixture').startsWith('https://chatgpt.com/'),'Official sign-in URL is accepted');
 for(const url of ['http://auth.openai.com/','https://auth.openai.com.evil.test/','javascript:alert(1)','https://' + 'user:pass' + '@auth.openai.com/']){assert.throws(()=>safeOpenAIUrl(url));checks++;}
 let opened=0;const fresh=new NativeAccounts({home,rpcFactory:()=>new FakeRpc(true),openExternal:()=>{opened++;}});
 await fresh.connect('chatgpt');ok(opened===1&&fresh.state.chatgpt.connected,'New login uses browser and official completion notification');fresh.close();
 const fixture=path.join(home,'rpc-fixture.cjs');fs.writeFileSync(fixture,`require('readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.method==='hang')return;console.log(JSON.stringify(m.method==='fail'?{id:m.id,error:{code:-32000,message:'PRIVATE_DIAGNOSTIC'}}:{id:m.id,result:{value:m.params.value}}));});`);
 const rpc=new NativeRpc(process.execPath,[fixture]);
 const [a,b]=await Promise.all([rpc.request('echo',{value:1}),rpc.request('echo',{value:2})]);
 ok(a.value===1&&b.value===2,'Concurrent RPC responses are matched by id');
 await assert.rejects(rpc.request('fail',{}),e=>!e.message.includes('PRIVATE_DIAGNOSTIC'));checks++;
 await assert.rejects(rpc.request('hang',{},50));checks++;
 ok(rpc.closed,'Timeout closes the native helper');
 console.log(`PASS: ${checks} native account/RPC checks; fixtures only, no network or credentials`);
})().catch(e=>{console.error(e);process.exitCode=1;});

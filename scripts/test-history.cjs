'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {createHistoryClient}=require('../desktop/history-client');
test('active scans survive idle deadline while a stalled worker is stopped',async()=>{
  class Active extends EventEmitter {postMessage({id}) {this.interval=setInterval(()=>this.emit('message',{id,progress:true}),20);this.timer=setTimeout(()=>{clearInterval(this.interval);this.emit('message',{id,value:'done'});},200);}terminate(){clearInterval(this.interval);clearTimeout(this.timer);}}
  const client=createHistoryClient({WorkerClass:Active,idleMs:100,maxMs:1000});assert.equal(await client.call('fixture'),'done');client.close();
  class Stalled extends EventEmitter {postMessage(){} terminate(){this.stopped=true;}}
  const stalled=createHistoryClient({WorkerClass:Stalled,idleMs:30,maxMs:1000});await assert.rejects(stalled.call('fixture'),/sem progresso/);stalled.close();
});
test('one request cannot extend another request deadline or terminate its active sibling',async()=>{
  class Concurrent extends EventEmitter {
    postMessage({id,method}) { if(method!=='active')return;this.interval=setInterval(()=>this.emit('message',{id,progress:true}),15);this.timer=setTimeout(()=>{clearInterval(this.interval);this.emit('message',{id,value:'done'});},150); }
    terminate(){clearInterval(this.interval);clearTimeout(this.timer);}
  }
  const client=createHistoryClient({WorkerClass:Concurrent,idleMs:60,maxMs:500});
  try { const active=client.call('active'), stalled=client.call('stalled');await assert.rejects(stalled,/sem progresso/);assert.equal(await active,'done'); }
  finally { client.close(); }
});

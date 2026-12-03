'use strict';
const {spawn}=require('child_process');
const {EventEmitter}=require('events');
class NativeRpc extends EventEmitter {
  constructor(command,args,options={}) {
    super(); this.nextId=1;this.pending=new Map();this.buffer='';this.closed=false;
    this.child=spawn(command,args,{cwd:options.cwd,env:options.env||process.env,windowsHide:true,stdio:['pipe','pipe','pipe']});
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data',chunk=>{
      this.buffer+=chunk;
      if(this.buffer.length>2*1024*1024){this.close();return;}
      let end;
      while((end=this.buffer.indexOf('\n'))>=0){
        const line=this.buffer.slice(0,end);this.buffer=this.buffer.slice(end+1);
        let message;try{message=JSON.parse(line);}catch{continue;}
        if(message.id!=null&&this.pending.has(message.id)){
          const item=this.pending.get(message.id);this.pending.delete(message.id);clearTimeout(item.timer);
          message.error?item.reject(new Error(`Cliente oficial recusou a operação (${message.error.code ?? 'erro'}).`)):item.resolve(message.result);
        } else if(message.id!=null&&message.method){
          this.child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:message.id,error:{code:-32601,message:'Read-only account monitor'}})+'\n');
        } else if(message.method)this.emit('notification',message);
      }
    });
    // Never copy raw stderr, OAuth tokens or authorization URLs into the renderer/logs.
    this.child.stderr.resume();
    this.child.on('error',()=>this.fail());this.child.on('exit',()=>this.fail());
    this.child.stdin.on('error',()=>this.fail());
  }
  fail(){if(this.closed)return;this.closed=true;for(const item of this.pending.values()){clearTimeout(item.timer);item.reject(new Error('Cliente oficial encerrou a conexão.'));}this.pending.clear();this.emit('closed');}
  request(method,params={},timeout=20000){
    if(this.closed)return Promise.reject(new Error('Cliente oficial não está em execução.'));
    const id=this.nextId++;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending.delete(id);reject(new Error('Tempo limite do cliente oficial.'));this.close();},timeout);
      this.pending.set(id,{resolve,reject,timer});this.child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,id,params})+'\n');
    });
  }
  notify(method,params={}){if(!this.closed)this.child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,params})+'\n');}
  waitFor(method,test=()=>true,timeout=180000){
    return new Promise((resolve,reject)=>{
      const cleanup=()=>{clearTimeout(timer);this.removeListener('notification',listener);this.removeListener('closed',closed);};
      const listener=m=>{if(m.method===method&&test(m.params)){cleanup();resolve(m.params);}};
      const closed=()=>{cleanup();reject(new Error('Cliente oficial encerrou o login.'));};
      const timer=setTimeout(()=>{cleanup();reject(new Error('Login não concluído no tempo esperado.'));},timeout);
      this.on('notification',listener);this.on('closed',closed);
    });
  }
  close(){if(!this.closed){this.child.stdin.end();this.child.kill();this.fail();}}
}
module.exports={NativeRpc};

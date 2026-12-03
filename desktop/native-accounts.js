'use strict';
const fs=require('fs'),path=require('path'),os=require('os');
const {execFile}=require('child_process');
const {EventEmitter}=require('events');
const {NativeRpc}=require('./native-rpc');
const {claudeQuota,codexQuota,googleQuota}=require('./quota-sources');
const allowed=new Set(['claude','chatgpt','gemini']);
function safeOpenAIUrl(raw){const url=new URL(raw);if(url.protocol!=='https:'||!['chatgpt.com','auth.openai.com'].includes(url.hostname)||url.username||url.password)throw Error('Endereço de login não reconhecido.');return url.href;}
function jsonFile(file){try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch{return null;}}
class NativeAccounts extends EventEmitter{
  constructor(options={}){
    super();this.home=options.home||os.homedir();this.openExternal=options.openExternal||(()=>{});this.rpcFactory=options.rpcFactory||((...args)=>new NativeRpc(...args));
    this.clients=new Set();this.children=new Set();this.queue=Promise.resolve();this.jobs=new Map();this.closed=false;
    this.commands=require('./client-paths').resolveClients(this.home, options.home ? {} : process.env);
    this.state={claude:{status:'unknown',connected:false},chatgpt:{status:'unknown',connected:false},gemini:{status:'unknown',connected:false}};
  }
  view(){return JSON.parse(JSON.stringify(this.state));}
  set(provider,patch){Object.assign(this.state[provider],patch);this.emit('updated',this.view());}
  installed(provider){return provider==='gemini' ? fs.existsSync(this.commands.agy)||fs.existsSync(this.commands.gemini) : fs.existsSync(this.commands[provider==='chatgpt'?'codex':provider]);}
  run(command,args,timeout=15000){return new Promise((resolve,reject)=>{const child=execFile(command,args,{windowsHide:true,timeout,maxBuffer:65536},(error,stdout)=>{try{resolve({code:error?.code||0,value:JSON.parse(stdout)});}catch{reject(Error('Não foi possível consultar o cliente oficial.'));}});this.children.add(child);child.stdin?.end();child.once('exit',()=>this.children.delete(child));});}
  updateClaudeQuota(){if(!this.state.claude.connected)return;const quota=claudeQuota(this.home);if(quota&&quota.observedAt!==this.state.claude.quota?.observedAt)this.set('claude',{quota});}
  async claudeStatus(){
    if(!this.installed('claude')){this.set('claude',{status:'not_installed',connected:false});return;}
    const {value}=await this.run(this.commands.claude,['auth','status','--json']);
    const connected=value.loggedIn===true;
    this.set('claude',{quota:connected?claudeQuota(this.home):null,status:connected?'connected':'disconnected',connected,email:typeof value.email==='string'?value.email:null,method:value.authMethod||null,plan:value.subscriptionType||null,verifiedAt:Date.now(),error:null});
  }
  rpc(command,args,options){const rpc=this.rpcFactory(command,args,options);this.clients.add(rpc);rpc.once('closed',()=>this.clients.delete(rpc));return rpc;}
  async codexClient(){
    const rpc=this.rpc(this.commands.codex,['app-server','--stdio'],{cwd:this.home});
    try{await rpc.request('initialize',{clientInfo:{name:'oraculo_monitor',title:'Oráculo',version:'3.0.0'},capabilities:{experimentalApi:true}});rpc.notify('initialized');return rpc;}catch(e){rpc.close();throw e;}
  }
  async readChatGPT(rpc){
    const result=await rpc.request('account/read',{refreshToken:false});const account=result?.account;
    const connected=account?.type==='chatgpt';
    const patch={status:connected?'connected':account?'other_auth':'disconnected',connected,email:connected?account.email:null,plan:connected?account.planType:null,verifiedAt:Date.now(),error:null};
    if(connected){
      try{const data=await rpc.request('account/rateLimits/read',{});patch.rateLimits=data.rateLimits;patch.rateLimitsByLimitId=data.rateLimitsByLimitId;patch.limitsObservedAt=Date.now();patch.quota=codexQuota(data.rateLimitsByLimitId?.codex||data.rateLimits,patch.limitsObservedAt);}catch{patch.quotaError='O serviço não retornou os limites nesta consulta.';}
      try{const usage=await rpc.request('account/usage/read',{});patch.usage={summary:usage.summary||null,dailyUsageBuckets:usage.dailyUsageBuckets||null};}catch{patch.usage=null;}
    } else {patch.quota=null;patch.rateLimits=null;patch.rateLimitsByLimitId=null;patch.usage=null;}
    this.set('chatgpt',patch);
  }
  async chatgptStatus(){
    if(!this.installed('chatgpt')){this.set('chatgpt',{status:'not_installed',connected:false});return;}
    const rpc=await this.codexClient();try{await this.readChatGPT(rpc);}finally{rpc.close();}
  }
  geminiStatus(){
    if(!this.installed('gemini')){this.set('gemini',{status:'not_installed',connected:false});return;}
    if(this.state.gemini.connected)return;
    if(fs.existsSync(this.commands.agy)){this.set('gemini',{status:'configured',connected:false,method:'oauth-personal',client:'Antigravity',email:null});return;}
    const selected=jsonFile(path.join(this.home,'.gemini/settings.json'))?.security?.auth?.selectedType;
    const account=jsonFile(path.join(this.home,'.gemini/google_accounts.json'))?.active;
    this.set('gemini',{status:selected?'configured':'disconnected',connected:false,method:selected||null,email:selected==='oauth-personal'&&typeof account==='string'?account:null});
  }
  async googleQuotaStatus(){
    if(!fs.existsSync(this.commands.agy))return;
    try{const {value}=await this.run(this.commands.agy,['--print','/usage','--output-format','json','--print-timeout','15s'],20000);
      const quota=googleQuota(value);this.set('gemini',{quota,quotaError:null,status:'connected',connected:true,client:'Antigravity',verifiedAt:Date.now()});
    }catch{this.set('gemini',{quotaError:'A consulta de quota Google não respondeu nesta atualização.'});}
  }
  refresh(){return this.enqueue('refresh',async()=>{for(const provider of ['claude','chatgpt']){try{await this[provider==='claude'?'claudeStatus':'chatgptStatus']();}catch(e){this.set(provider,{status:'error',connected:false,error:e.message});}}this.geminiStatus();await this.googleQuotaStatus();});}
  enqueue(key,operation){if(this.jobs.has(key))return this.jobs.get(key);const job=this.queue.then(()=>{if(this.closed)throw Error('Monitor de contas encerrado.');return operation();});this.queue=job.catch(()=>{});this.jobs.set(key,job);job.then(()=>this.jobs.delete(key),()=>this.jobs.delete(key));return job;}
  connect(provider){
    if(!allowed.has(provider))return Promise.reject(Error('Provedor inválido.'));
    return this.enqueue(provider,async()=>{
      if(!this.installed(provider)){this.set(provider,{status:'not_installed',connected:false});return;}
      this.set(provider,{status:'connecting',error:null});
      try{
        if(provider==='claude'){
          await this.claudeStatus();
          if(!this.state.claude.connected){
            this.set('claude',{status:'connecting'});
            await new Promise((resolve,reject)=>{const child=execFile(this.commands.claude,['auth','login'],{windowsHide:true,timeout:180000,maxBuffer:65536},error=>error?reject(Error('O login do Claude Code não foi concluído.')):resolve());this.children.add(child);child.once('exit',()=>this.children.delete(child));});
            await this.claudeStatus();
          }
        } else if(provider==='chatgpt'){
          const rpc=await this.codexClient();
          try{
            await this.readChatGPT(rpc);
            if(!this.state.chatgpt.connected){
              this.set('chatgpt',{status:'connecting'});
              const completed=rpc.waitFor('account/login/completed');completed.catch(()=>{});
              const login=await rpc.request('account/login/start',{type:'chatgpt',useHostedLoginSuccessPage:true,appBrand:'chatgpt'});
              await this.openExternal(safeOpenAIUrl(login.authUrl));
              const result=await completed;if(!result.success)throw Error('Login ChatGPT não concluído.');
              await this.readChatGPT(rpc);
            }
          }finally{rpc.close();}
        } else {
          const useAgy=fs.existsSync(this.commands.agy);
          const rpc=useAgy ? this.rpc(this.commands.agy,['acp','--disable-telemetry'],{cwd:this.home}) : this.rpc(process.execPath,['--max-old-space-size=256',this.commands.gemini,'--acp'],{cwd:this.home,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}});
          try{
            const init=await rpc.request('initialize',{protocolVersion:1,clientCapabilities:{fs:{readTextFile:false,writeTextFile:false},terminal:false},clientInfo:{name:'oraculo-monitor',version:'3.0.0'}},30000);
            if(!init.authMethods?.some(m=>m.id==='oauth-personal'))throw Error('Esta versão do Gemini CLI não oferece login Google via ACP.');
            const authenticated=await rpc.request('authenticate',{methodId:'oauth-personal'},180000);
            const account=jsonFile(path.join(this.home,'.gemini/google_accounts.json'))?.active;
            this.set('gemini',{status:'connected',connected:true,method:'oauth-personal',client:useAgy?'Antigravity':'Gemini CLI',plan:authenticated?._meta?.antigravity?.tier?.name||null,email:useAgy?null:typeof account==='string'?account:null,verifiedAt:Date.now(),error:null});
          }finally{rpc.close();}
          await this.googleQuotaStatus();
        }
      }catch(e){this.set(provider,{status:'error',connected:false,error:e.message});throw e;}
    });
  }
  close(){this.closed=true;for(const client of this.clients)client.close();this.clients.clear();for(const child of this.children)child.kill();this.children.clear();}
}
module.exports={NativeAccounts,safeOpenAIUrl};

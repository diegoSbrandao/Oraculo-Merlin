'use strict';
const fs=require('fs'),path=require('path');
const finite=n=>typeof n==='number'&&Number.isFinite(n);
function windowValue(usedPercent,resetsAt){return finite(usedPercent)&&usedPercent>=0&&usedPercent<=100?{usedPercent,resetsAt:finite(resetsAt)&&resetsAt>0?resetsAt:null}:null;}
function claudeQuota(home){
  try{const file=path.join(home,'.oraculo-merlin','claude-quota.json');if(fs.statSync(file).size>16384)return null;const data=JSON.parse(fs.readFileSync(file,'utf8'));
    if(!finite(data.observedAt)||data.observedAt>Date.now()+60000)return null;
    const primary=windowValue(data.primary?.usedPercent,data.primary?.resetsAt),secondary=windowValue(data.secondary?.usedPercent,data.secondary?.resetsAt);
    return primary||secondary?{source:'Claude Code • barra de status oficial',observedAt:data.observedAt,primary,secondary}:null;
  }catch{return null;}
}
function codexQuota(rate,at){return {source:'Codex • consulta da conta',observedAt:at,primary:windowValue(rate?.primary?.usedPercent,rate?.primary?.resetsAt),secondary:windowValue(rate?.secondary?.usedPercent,rate?.secondary?.resetsAt)};}
function googleQuota(result,now=Date.now()){
  if(result.command?.name!=='usage'||result.num_turns!==0||result.usage?.total_tokens!==0)throw Error('O cliente Google não retornou uma consulta de quota sem geração.');
  const groups=result.command?.data?.groups;if(!Array.isArray(groups))throw Error('Formato de quota Google indisponível.');
  const normalize=group=>{
    const bucket=kind=>{const b=group.buckets?.find(b=>b.window===kind);const reset=Date.parse(b?.reset_time);return finite(b?.remaining_fraction)&&b.remaining_fraction>=0&&b.remaining_fraction<=1?windowValue((1-b.remaining_fraction)*100,Number.isFinite(reset)?reset/1000:null):null;};
    return {label:String(group.name||'Grupo Google').slice(0,100),source:'Antigravity CLI • consulta de uso',observedAt:now,primary:bucket('5h'),secondary:bucket('weekly')};
  };
  // Select only the Gemini group, never borrow the Claude/GPT allowance.
  const group=groups.find(g=>g.buckets?.some(b=>b.id==='gemini-5h'));
  if(!group)throw Error('Grupo de quota Gemini não encontrado.');
  return {...normalize(group),additional:groups.filter(g=>g!==group&&/^Gemini\b/i.test(g.name||'')).map(normalize)};
}
module.exports={claudeQuota,codexQuota,googleQuota,windowValue};

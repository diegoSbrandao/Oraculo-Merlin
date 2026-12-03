'use strict';
// Official statusLine stdin only. Never read credentials or retain the payload.
const fs=require('fs'),path=require('path'),os=require('os');
function collect(data,now=Date.now()){
  const pick=key=>{const q=data.rate_limits?.[key];return typeof q?.used_percentage==='number'&&Number.isFinite(q.used_percentage)&&q.used_percentage>=0&&q.used_percentage<=100?{usedPercent:q.used_percentage,resetsAt:typeof q.resets_at==='number'&&Number.isFinite(q.resets_at)?q.resets_at:null}:null;};
  return {observedAt:now,primary:pick('five_hour'),secondary:pick('seven_day')};
}
function main(){let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{input+=chunk;if(input.length>1048576){process.stdin.destroy();process.exitCode=1;}});process.stdin.on('end',()=>{
  try{const quota=collect(JSON.parse(input));if(quota.primary||quota.secondary){const dir=path.join(os.homedir(),'.oraculo-merlin');fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,'claude-quota.json'),tmp=file+'.'+process.pid+'.tmp';fs.writeFileSync(tmp,JSON.stringify(quota),{mode:0o600});fs.renameSync(tmp,file);}
    const labels=[quota.primary?'5h: '+Math.round(quota.primary.usedPercent)+'% usado':null,quota.secondary?'7d: '+Math.round(quota.secondary.usedPercent)+'% usado':null].filter(Boolean);process.stdout.write('Oráculo'+(labels.length?' | '+labels.join(' | '):' | aguardando quota oficial'));
  }catch{process.stdout.write('Oráculo | quota indisponível');}
});}
if(require.main===module)main();module.exports={collect};

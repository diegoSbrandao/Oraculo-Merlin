'use strict';
const {spawnSync}=require('node:child_process'),path=require('node:path');const root=path.resolve(__dirname,'..');
const suites=[['--test','scripts/test-demo.cjs','scripts/test-connections.cjs','scripts/test-security.cjs','scripts/test-readers.cjs','scripts/test-history.cjs','scripts/test-context.cjs'],
 ...['consumption','practices','quota-sources','sessions','waiting','native-accounts'].map(name=>['desktop/scripts/test-'+name+'.js']),['desktop/activity.js']];
for(const args of suites){const result=spawnSync(process.execPath,args,{cwd:root,stdio:'inherit',env:{...process.env,CLAUDE_CONFIG_DIR:'',CODEX_HOME:'',GEMINI_CONFIG_DIR:'',ORACULO_CLAUDE_BIN:'',ORACULO_CODEX_BIN:'',ORACULO_AGY_BIN:'',ORACULO_GEMINI_JS:''}});if(result.status!==0)process.exit(result.status||1);}

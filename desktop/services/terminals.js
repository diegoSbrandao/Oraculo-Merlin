'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto'),{spawn}=require('node:child_process');
const {projectDirectory}=require('../security');
function createTerminals(dataDir) {
const bashQuote = value => "'" + String(value).replace(/'/g, "'\"'\"'") + "'";
function findGitBash() {
  const candidates = [process.env.GIT_BASH_PATH,
    ...['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'].map(key => process.env[key] && path.join(process.env[key], key === 'LOCALAPPDATA' ? 'Programs/Git/git-bash.exe' : 'Git/git-bash.exe'))];
  return candidates.find(file => file && fs.existsSync(file));
}
function launchTerminal(cwd, commandLine, name) {
  if (process.platform !== 'win32') return Promise.resolve({ ok: false, message: 'Abertura automática disponível só no Windows. Copie o comando.' });
  const exe = findGitBash();
  if (!exe) return Promise.resolve({ ok: false, message: 'Git Bash não encontrado. Instale o Git for Windows ou defina GIT_BASH_PATH.' });
  let dir; try { dir = projectDirectory(cwd); } catch { return Promise.resolve({ ok: false, message: 'A pasta local do projeto não está disponível.' }); }
  const warning = '';
  const runDir = path.join(dataDir, 'run'); fs.mkdirSync(runDir, { recursive: true });
  const script = path.join(runDir, name.replace(/[^\w.-]/g, '_') + '-' + randomUUID() + '.sh');
  fs.writeFileSync(script, '#!/usr/bin/env bash\ncd -- ' + bashQuote(dir.replace(/\\/g, '/')) + ' || exit\n' + commandLine + '\nprintf "\\nSessão encerrada.\\n"\nexec bash -i\n', 'utf8');
  return new Promise(resolve => {
    const args = path.basename(exe).toLowerCase() === 'bash.exe' ? ['-l', '-i', '-c', 'source ' + bashQuote(script.replace(/\\/g, '/'))] : ['--cd=' + dir, '-l', '-i', '-c', 'source ' + bashQuote(script.replace(/\\/g, '/'))];
    const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.once('error', error => resolve({ ok: false, message: 'Não foi possível abrir o Git Bash: ' + error.message }));
    child.once('spawn', () => { child.unref(); resolve({ ok: true, message: warning }); });
  });
}

return {bashQuote,findGitBash,launchTerminal};
}
module.exports={createTerminals};

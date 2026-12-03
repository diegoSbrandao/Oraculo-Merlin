'use strict';

const { app, BrowserWindow, Tray, Menu, ipcMain, Notification, dialog, shell, screen, clipboard } = require('electron');
const path = require('path');
const { pathToFileURL } = require('node:url');
const { projectDirectory, trustedSender, referenceUrl } = require('./security');
const { validModel, DEFAULT_MODEL } = require('./services/codex-task');
const ENTRY_URL = pathToFileURL(path.join(__dirname, 'renderer/index.html')).href;
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');


const usage = require('./history-client');
// Avoid GPU compositing while the reported desktop compositor failures are investigated.
app.disableHardwareAcceleration();
// Own taskbar identity, so Windows shows the Oráculo icon instead of Electron's.
if (process.platform === 'win32') app.setAppUserModelId('com.diegosbrandao.oraculomerlin');
if (!app.requestSingleInstanceLock()) app.exit(0);
const activity = require('./activity');
const { NativeAccounts } = require('./native-accounts');
const accounts = new NativeAccounts({ openExternal: url => shell.openExternal(url) });
const { TerminalActivity } = require('./terminal-activity');
const terminalActivity = new TerminalActivity();
const { WaitingWatcher } = require('./waiting');

// Precise Claude permission prompts when Claude Code's hooks call this app's
// signal-attention.js (they write attention.json in ~/.oraculo-merlin).
function claudeHooksPointHere() {
  try { const text = fs.readFileSync(path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json'), 'utf8'); return /signal-attention\.js/.test(text.replace(/\\\\/g, '\\')); } catch { return false; }
}
// ORACULO_WAITING_PROCESSES (comma list) replaces the process check, for tests.
const fakeProcesses = process.env.ORACULO_WAITING_PROCESSES;
const waiting = new WaitingWatcher({ attentionPath: path.join(os.homedir(), '.oraculo-merlin', 'attention.json'), claudeHooks: claudeHooksPointHere(),
  running: fakeProcesses == null ? null : () => Promise.resolve(new Set(fakeProcesses.split(',').filter(Boolean))) });

// Config default vem empacotado junto com o app (dentro do asar depois de
// empacotado — so leitura, nunca escrita). A copia de verdade, que o
// usuario pode editar, mora em DATA_DIR — se nao existir ainda (primeira
// execucao), copiamos o default pra la. Isso e obrigatorio pra funcionar
// depois de empacotado: a pasta onde o app fica instalado nao e gravavel.
const DEFAULT_CONFIG_PATH = path.join(__dirname, 'config.json');
const DATA_DIR = path.join(os.homedir(), '.oraculo-merlin');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const HISTORY_XLSX_PATH = path.join(DATA_DIR, 'historico-sessoes.xlsx');
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');
const ATTENTION_PATH = path.join(DATA_DIR, 'attention.json');
const ATTENTION_MAX_AGE_MS = 5 * 60 * 1000;
// Janelas do Windows cujo foco conta como "usuario voltou pro terminal" -
// limpa o sinal de attention na hora, sem esperar o proximo hook do Claude
// Code (ver startForegroundWatcher() abaixo). Nomes de processo em
// minusculo (Get-Process retorna sem ".exe").
const TERMINAL_PROCESS_NAMES = ['windowsterminal', 'cmd', 'powershell', 'pwsh', 'conhost', 'mintty', 'code'];

const COMPACT_SIZE = { width: 372, height: 620 };
const EXPANDED_SIZE = { width: 1280, height: 660 };
const MINI_SIZE = { width: 156, height: 174 };
const MINI_MARGIN = 16;

const HARDCODED_FALLBACK_CONFIG = {
  softSessionLimitTokens: 3000000,
  dailyLimitTokens: 100000000,
  weeklyLimitTokens: 40000000,
  monthlyLimitTokens: 150000000,
  activityThresholdsMs: { working: 90000, coffeeAfter: 300000, sleepAfter: 600000 },
  pollIntervalMs: 500,
  notifyThresholds: [0.75, 0.9, 1.0],
  startInTray: false,
};

function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.copyFileSync(DEFAULT_CONFIG_PATH, CONFIG_PATH);
    } catch {
      // best-effort: se nao conseguir copiar, cai no fallback abaixo.
    }
  }
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    try {
      return JSON.parse(fs.readFileSync(DEFAULT_CONFIG_PATH, 'utf8'));
    } catch {
      return HARDCODED_FALLBACK_CONFIG;
    }
  }
}

// Configuracoes editaveis pelo usuario via UI (engrenagem), separadas do
// config.json (que e pra ajuste manual/avancado). Vive em ~/.oraculo-merlin
// junto com a exportação local, fora do repositório.
// Limit alert ("Aviso de limite"): on by default at 80% of usage, for the
// current round and the weekly window of every provider.
const LIMIT_CHOICES = [50, 70, 80, 90, 95];
const SESSION_DAYS_CHOICES = [30, 90, 180, 365, 0];
const SESSION_PAGE_CHOICES = [20, 40, 80];
function normalizeSettings(value) {
  const next = { ...value };
  if (typeof next.limitAlertEnabled !== 'boolean') next.limitAlertEnabled = true;
  if (!LIMIT_CHOICES.includes(Number(next.limitAlertPercent))) next.limitAlertPercent = 80;
  // Sessions list: how far back (0 = everything) and how many rows before "Mostrar mais".
  if (!SESSION_DAYS_CHOICES.includes(Number(next.sessionsDays))) next.sessionsDays = 0;
  if (!SESSION_PAGE_CHOICES.includes(Number(next.sessionsPage))) next.sessionsPage = 40;
  // Optional session titles for the active sessions (off by default).
  if (typeof next.autoTitles !== 'boolean') next.autoTitles = false;
  if (!validModel(next.analysisModel)) next.analysisModel = DEFAULT_MODEL;
  delete next.dailyAlertEnabled; delete next.dailyAlertPercent;
  return next;
}
function loadSettings() {
  try {
    return normalizeSettings(JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8')));
  } catch {
    return normalizeSettings({});
  }
}

// Sinal gravado por um hook "Notification" do Claude Code (ver
// scripts/signal-attention.js) — o unico jeito confiavel de saber que ele
// esta esperando aprovacao/te avisando algo agora, porque os .jsonl locais
// so registram o que ja aconteceu, nao um estado "pendente". Fica ativo
// ate no maximo ATTENTION_MAX_AGE_MS, ou ate uma nova mensagem assistant
// aparecer depois do sinal (sinal de que voce ja respondeu e o Claude
// Code seguiu em frente).
function isAttentionActive(lastActivityMs) {
  let signal;
  try {
    signal = JSON.parse(fs.readFileSync(ATTENTION_PATH, 'utf8'));
  } catch {
    return false;
  }
  if (!signal || typeof signal.ts !== 'number') return false;
  const age = Date.now() - signal.ts;
  if (age > ATTENTION_MAX_AGE_MS) return false;
  if (lastActivityMs != null && lastActivityMs > signal.ts) return false;
  return true;
}

// Complemento de isAttentionActive(): sem isso, o unico jeito de limpar
// o aviso de attention e' um hook do Claude Code disparar (proxima
// mensagem/tool aprovada) - se o usuario so' clicar/focar o terminal sem
// enviar nada ainda, o aviso continua piscando ate' os 5min expirarem.
// Aqui a gente sobe UM processo PowerShell persistente (nao um por
// segundo - custo de spawn seria alto) que fica escrevendo o nome do
// processo da janela em foco a cada 1s via GetForegroundWindow/
// GetWindowThreadProcessId (user32.dll). Quando esse processo bate com
// TERMINAL_PROCESS_NAMES, apaga attention.json na hora - o fs.watch(DATA_DIR)
// ja existente (ver app.whenReady abaixo) pega a mudanca e atualiza o
// badge sozinho, sem precisar de nenhum caminho novo de IPC.
let foregroundWatcherProc = null;
function startForegroundWatcher() {
  if (process.platform !== 'win32') return;
  const script = [
    'Add-Type -Name Win32Util -Namespace OraculoMerlin -MemberDefinition \'',
    '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
    '[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);',
    '\'',
    'while ($true) {',
    '  $hwnd = [OraculoMerlin.Win32Util]::GetForegroundWindow()',
    '  $procId = 0',
    '  [void][OraculoMerlin.Win32Util]::GetWindowThreadProcessId($hwnd, [ref]$procId)',
    '  try { $name = (Get-Process -Id $procId -ErrorAction Stop).ProcessName } catch { $name = "" }',
    '  Write-Output $name',
    '  Start-Sleep -Milliseconds 1000',
    '}',
  ].join('\n');
  try {
    foregroundWatcherProc = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
    );
    let buf = '';
    foregroundWatcherProc.stdout.on('data', (chunk) => {
      buf += chunk.toString();
      let idx;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line && TERMINAL_PROCESS_NAMES.includes(line.toLowerCase())) {
          try { fs.unlinkSync(ATTENTION_PATH); } catch {
            // ja limpo ou nao existia - nada a fazer.
          }
        }
      }
    });
    foregroundWatcherProc.on('error', () => { foregroundWatcherProc = null; });
  } catch {
    foregroundWatcherProc = null;
  }
}

function persistSettingsToDisk() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2), 'utf8');
  } catch {
    // best-effort: se nao conseguir persistir, vale so pra sessao atual.
  }
}

function saveSettings(next) {
  if (Object.hasOwn(next, 'analysisModel') && !validModel(next.analysisModel)) throw Error('Identificador de modelo inválido.');
  // Merge, nao substitui inteiro: senao um save vindo so do painel de
  // "meta diaria" (que nao manda autoStartEnabled) apagaria a intencao
  // de autostart guardada por setAutoStart().
  // Only the fields sent are changed (the accounts panel and the
  // preferences panel save different fields).
  settings = { ...settings };
  if (typeof next.limitAlertEnabled === 'boolean') settings.limitAlertEnabled = next.limitAlertEnabled;
  if (LIMIT_CHOICES.includes(Number(next.limitAlertPercent))) settings.limitAlertPercent = Number(next.limitAlertPercent);
  if (typeof next.reduceMotion === 'boolean') settings.reduceMotion = next.reduceMotion;
  if (SESSION_DAYS_CHOICES.includes(Number(next.sessionsDays))) settings.sessionsDays = Number(next.sessionsDays);
  if (SESSION_PAGE_CHOICES.includes(Number(next.sessionsPage))) settings.sessionsPage = Number(next.sessionsPage);
  if (typeof next.autoTitles === 'boolean') settings.autoTitles = next.autoTitles;
  if (Object.hasOwn(next, 'analysisModel')) {
    settings.analysisModel = next.analysisModel;
  }
  persistSettingsToDisk();
  return settings;
}

let config = loadConfig();
let settings = loadSettings();
let mainWindow = null;
let tray = null;
let pollTimer = null;
let layout = 'compact';
const notifiedThresholdsThisWindow = new Set();

// Official quotas are cheap metadata and never wait for a history worker.
let localHistory={todayTokens:null,weeklyTokens:null,monthlyTokens:null,lastActivityMs:null,providers:{codex:{hasUsage:false},gemini:{hasUsage:false}},antigravity:{available:false,recentConversations:[]}};
let historyState='loading',historyJob=null,historyAt=0;
function composeSnapshot(){
  const snap={...localHistory,historyState,connections:accounts.view(),settings};
  snap.quotas=Object.fromEntries(Object.entries(snap.connections).map(([key,value])=>[key==='chatgpt'?'codex':key,value.connected?value.quota||null:null]));
  snap.activityState=activity.computeState({lastActivityMs:snap.lastActivityMs,workingMs:config.activityThresholdsMs.working,coffeeAfterMs:config.activityThresholdsMs.coffeeAfter,sleepAfterMs:config.activityThresholdsMs.sleepAfter});
  snap.attention=isAttentionActive(snap.lastActivityMs);return snap;
}
function refreshHistory(){
  if(historyJob||Date.now()-historyAt<60000)return;
  historyJob=(async()=>{
    let failed=false;
    try{Object.assign(localHistory,await usage.getSnapshot());}catch{failed=true;}
    try{localHistory.providers=await usage.providersSnapshot();}catch{failed=true;}
    try{localHistory.antigravity=await usage.antigravitySnapshot();}catch{failed=true;}
    historyAt=Date.now();historyState=failed?'error':'ready';
    if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('usage:update',composeSnapshot());
  })().finally(()=>{historyJob=null;});
}
function buildSnapshot(){refreshHistory();return Promise.resolve(composeSnapshot());}

function maybeNotify(snap) {
  if(!settings.limitAlertEnabled){notifiedThresholdsThisWindow.clear();return;}
  const threshold=settings.limitAlertPercent;
  for(const [provider,quota] of Object.entries(snap.quotas||{})){
    for(const [slot,label] of [['primary','rodada atual'],['secondary','semanal']]){
      const window=quota?.[slot];if(!window||Date.now()-quota.observedAt>600000||(window.resetsAt&&window.resetsAt*1000<=Date.now()))continue;
      const key=provider+':'+slot+':'+window.resetsAt+':'+threshold;
      if(window.usedPercent>=threshold&&!notifiedThresholdsThisWindow.has(key)){
        notifiedThresholdsThisWindow.add(key);
        if(Notification.isSupported())new Notification({title:'Oráculo',body:`${{claude:'Claude Code',codex:'ChatGPT / Codex',gemini:'Gemini'}[provider]} (${label}): ${Math.round(window.usedPercent)}% usado. Você pediu aviso em ${threshold}%.`}).show();
      }
    }
  }
  if(notifiedThresholdsThisWindow.size>100)notifiedThresholdsThisWindow.clear();
}

async function pushSnapshot() {
  const snap=await buildSnapshot();maybeNotify(snap);
  if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('usage:update',snap);
  return snap;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    title: 'Oráculo',
    icon: path.join(__dirname, '../assets', 'icon.png'),
    width: COMPACT_SIZE.width,
    height: COMPACT_SIZE.height,
    resizable: false,
    maximizable: false,
    frame: false,
    // Transparent so the panel keeps its rounded, gradient edges.
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: config.startInTray,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: 'persist:oraculo-merlin',
    },
  });
  // Links (sources of the good-practice criteria) open in the browser, never
  // inside the app window.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => { const allowed = referenceUrl(url); if (allowed) shell.openExternal(allowed); return { action: 'deny' }; });
  mainWindow.webContents.on('will-navigate', event => event.preventDefault());
  const browserSession = mainWindow.webContents.session;
  browserSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  browserSession.setPermissionCheckHandler(() => false);
  browserSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !['file:', 'data:', 'blob:'].includes(new URL(details.url).protocol) });
  });
  mainWindow.loadURL(ENTRY_URL);
  if (config.startInTray) mainWindow.hide();
}

function createTray() {
  tray = new Tray(path.join(__dirname, '../assets', 'icon.png'));
  tray.setToolTip('Oráculo');
  const menu = Menu.buildFromTemplate([
    { label: 'Mostrar/ocultar widget', click: () => {
      if (!mainWindow) return;
      mainWindow.isVisible() ? mainWindow.hide() : mainWindow.show();
    } },
    { label: 'Exportar historico (Excel)', click: () => {
      exportHistorySessions().catch((err) => dialog.showErrorBox('Erro ao exportar', String(err)));
    } },
    { type: 'separator' },
    { label: 'Sair', click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
  tray.on('click', () => {
    if (!mainWindow) return;
    mainWindow.isVisible() ? mainWindow.hide() : mainWindow.show();
  });
}

const exportHistorySessions = require('./services/export-history').createHistoryExport({ usage, file: HISTORY_XLSX_PATH, dialog });

handle('usage:request', () => buildSnapshot());
handle('usage:exportXlsx', async () => {
  await exportHistorySessions();
  return HISTORY_XLSX_PATH;
});
// The X sends the widget to the tray; the first time in each run, a balloon
// says where it went.
let trayHintShown = false;
handle('window:hide', () => {
  if (mainWindow) mainWindow.hide();
  if (!trayHintShown && tray && process.platform === 'win32') {
    trayHintShown = true;
    try { tray.displayBalloon({ title: 'Oráculo', content: 'Continuo aqui na bandeja. Clique no ícone para me abrir de novo.', iconType: 'info' }); } catch {}
  }
});
handle('window:minimize', () => { if (mainWindow) mainWindow.minimize(); });

// Compact (372x620) and expanded (1280x660) share one window, so the tab and
// the mascot keep their state. The window grows from its current corner and
// stays inside the work area.
// "mini" (Minimizar) is a 156x174 widget docked in the bottom-right corner of
// the current screen; leaving it brings the window back where it was.
// The user can drag the mini anywhere; its last spot is reused the next time.
let beforeMiniBounds = null, miniPosition = null;
function clampToScreen(x, y, size) {
  const { workArea } = screen.getDisplayNearestPoint({ x: Math.round(x + size.width / 2), y: Math.round(y + size.height / 2) });
  return { x: Math.max(workArea.x, Math.min(Math.round(x), workArea.x + workArea.width - size.width)), y: Math.max(workArea.y, Math.min(Math.round(y), workArea.y + workArea.height - size.height)) };
}
onMessage('window:moveMini', (_event, x, y) => {
  if (!mainWindow || layout !== 'mini' || !Number.isFinite(x) || !Number.isFinite(y)) return;
  miniPosition = clampToScreen(x, y, MINI_SIZE);
  mainWindow.setBounds({ ...miniPosition, ...MINI_SIZE });
});
handle('window:setLayout', (_event, next) => {
  const previous = layout;
  layout = next === 'expanded' || next === 'mini' ? next : 'compact';
  if (!mainWindow) return layout;
  const current = mainWindow.getBounds();
  if (layout === 'mini') {
    if (previous !== 'mini') beforeMiniBounds = current;
    const { workArea } = screen.getDisplayMatching(current);
    const spot = miniPosition ? clampToScreen(miniPosition.x, miniPosition.y, MINI_SIZE) : { x: workArea.x + workArea.width - MINI_SIZE.width - MINI_MARGIN, y: workArea.y + workArea.height - MINI_SIZE.height - MINI_MARGIN };
    mainWindow.setBounds({ ...spot, ...MINI_SIZE });
    return layout;
  }
  const size = layout === 'expanded' ? EXPANDED_SIZE : COMPACT_SIZE;
  const bounds = previous === 'mini' && beforeMiniBounds ? beforeMiniBounds : current;
  const { workArea } = screen.getDisplayMatching(bounds);
  const x = Math.max(workArea.x, Math.min(bounds.x, workArea.x + workArea.width - size.width));
  const y = Math.max(workArea.y, Math.min(bounds.y, workArea.y + workArea.height - size.height));
  mainWindow.setBounds({ x, y, width: size.width, height: size.height });
  return layout;
});

function handle(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trustedSender(event, mainWindow?.webContents, ENTRY_URL)) throw Error('Origem IPC não autorizada.');
    return handler(event, ...args);
  });
}
function onMessage(channel, handler) {
  ipcMain.on(channel, (event, ...args) => {
    if (trustedSender(event, mainWindow?.webContents, ENTRY_URL)) handler(event, ...args);
  });
}
// ---------- sessions (expanded window) ----------
async function findSession(key) {
  const sessions = await usage.listSessions();
  const session = sessions.find(s => s.key === key);
  if (!session) throw new Error('Sessão não encontrada');
  return session;
}
// Terminals open only in Git Bash, in the session folder. The command is built
// from validated data (never from text sent by the renderer) and the shell
// stays open when the CLI exits.
const { bashQuote, launchTerminal } = require('./services/terminals').createTerminals(DATA_DIR);
const drafts = new (require('./services/review-drafts').ReviewDrafts)();
// Optional session titles: the list carries them, and active sessions get renamed in
// the background when the option is on (see session-titles.js).
const { SessionTitles } = require('./session-titles');
const titles = new SessionTitles({ dataDir: DATA_DIR, findCodex: () => findCodex(), getModel: () => settings.analysisModel, input: key => usage.titleInput(key),
  onChange: () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('titles:changed', titles.summary(settings.autoTitles)); } });
// Open sessions: a CLI process is running for them (see live-sessions.js).
const { LiveSessions } = require('./live-sessions');
const liveSessions = new LiveSessions();
handle('sessions:list', async () => {
  const list = await liveSessions.apply(await usage.listSessions());
  if (settings.autoTitles) titles.autoQueue(list);
  return titles.apply(list);
});
handle('sessions:close', async (_event, key, options = {}) => {
  await findSession(key);
  if (options.force === true) {
    const consent = await dialog.showMessageBox(mainWindow, { type: 'warning', title: 'Forçar encerramento?', message: 'O processo será encerrado à força e pode perder trabalho não salvo.', buttons: ['Forçar encerramento', 'Cancelar'], defaultId: 1, cancelId: 1 });
    if (consent.response !== 0) return { ok: false, message: 'Encerramento forçado cancelado.' };
  }
  return liveSessions.close(String(key), { force: options.force === true });
});
handle('titles:summary', () => titles.summary(settings.autoTitles));
handle('titles:rename', async (_event, key) => { await findSession(key); return titles.enqueue(String(key), true); });
handle('titles:setAuto', async (_event, on) => {
  if (on && !settings.autoTitles) {
    const consent = await dialog.showMessageBox(mainWindow, { type: 'question', title: 'Ativar títulos automáticos?', message: 'Trechos das sessões ativas serão enviados ao modelo escolhido, usando sua conta e quota.', detail: 'Padrões conhecidos de dados sensíveis são ocultados, mas não há revisão individual de cada envio. Evite esta opção em históricos sensíveis.', buttons: ['Ativar', 'Cancelar'], defaultId: 1, cancelId: 1 });
    if (consent.response !== 0) return titles.summary(false);
  }
  saveSettings({ autoTitles: !!on }); return titles.summary(settings.autoTitles);
});

// ---------- pinned sessions ----------
const PINS_PATH = path.join(DATA_DIR, 'pinned-sessions.json');
function readPins() {
  try { const value = JSON.parse(fs.readFileSync(PINS_PATH, 'utf8')); return Array.isArray(value) ? value.filter(x => typeof x === 'string' && x.length < 200) : []; }
  catch { return []; }
}
handle('sessions:pins', () => readPins());
handle('sessions:pin', (_event, key, pinned) => {
  if (typeof key !== 'string' || !/^(claude|codex):[\w.-]+$/.test(key)) throw new Error('Sessão inválida');
  const pins = new Set(readPins()); pinned ? pins.add(key) : pins.delete(key);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(PINS_PATH + '.tmp', JSON.stringify([...pins], null, 2), 'utf8'); fs.renameSync(PINS_PATH + '.tmp', PINS_PATH);
  return [...pins];
});

// ---------- skills of a session ----------
// Skills the user included in a session through the app, kept until the
// session log shows them being used.
const INCLUDED_PATH = path.join(DATA_DIR, 'session-skills.json');
function readIncluded() { try { const value = JSON.parse(fs.readFileSync(INCLUDED_PATH, 'utf8')); return value && typeof value === 'object' ? value : {}; } catch { return {}; } }
function writeIncluded(value) { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(INCLUDED_PATH + '.tmp', JSON.stringify(value, null, 2), 'utf8'); fs.renameSync(INCLUDED_PATH + '.tmp', INCLUDED_PATH); }
handle('sessions:skills', async (_event, key) => {
  await findSession(key);
  const data = await usage.sessionSkills(key), used = new Set(data.used.map(skill => skill.path));
  const included = (readIncluded()[key] || []).map(item => ({ ...item, used: used.has(item.path) }));
  return { ...data, included };
});
// mode 'resume': open the session in Git Bash already asking for the skills;
// mode 'copy': copy the request to paste in an open terminal.
handle('sessions:includeSkills', async (_event, key, paths, mode) => {
  const session = await findSession(key);
  const { available } = await usage.sessionSkills(key);
  const chosen = available.filter(skill => Array.isArray(paths) && paths.includes(skill.path));
  if (!chosen.length) return { ok: false, message: 'Nenhuma skill selecionada.' };
  const request = 'Use as seguintes skills nesta sessão. Leia cada SKILL.md e siga suas instruções:\n' + chosen.map(skill => '- ' + skill.name + ': ' + skill.path).join('\n');
  let launched = null;
  if (mode === 'resume') {
    if (!session.resume) return { ok: false, message: 'Esta sessão não pode ser retomada; use "Copiar pedido".' };
    launched = await launchTerminal(session.cwd, session.resume + ' ' + bashQuote(request), 'skills-' + session.tool + '-' + session.id.slice(0, 8));
  }
  // Always copied: if the CLI fails to start the turn, the request can be pasted again.
  clipboard.writeText(request);
  const all = readIncluded(), now = Date.now(), list = (all[key] || []).filter(item => !chosen.some(skill => skill.path === item.path));
  all[key] = [...list, ...chosen.map(skill => ({ name: skill.name, path: skill.path, at: now, mode: launched?.ok ? 'resume' : 'copy' }))];
  writeIncluded(all);
  return { ok: true, count: chosen.length, launched, copied: !launched?.ok };
});

// ---------- reviewed session analysis ----------
function findCodex() { return require('./client-paths').resolveClients(os.homedir()).codex; }
require('./services/analysis').registerAnalysis({ handle, findSession, usage, drafts, dataDir: DATA_DIR, getModel: () => settings.analysisModel, findCodex, shell });
handle('sessions:resume', async (_event, key) => {
  const session = await findSession(key);
  if (!session.resume) return { ok: false, message: 'Esta sessão não pode ser retomada direto. Use a passagem para outra ferramenta.' };
  return launchTerminal(session.cwd, session.resume, 'retomar-' + session.tool + '-' + session.id.slice(0, 8));
});
handle('sessions:copyResume', async (_event, key) => {
  const session = await findSession(key);
  if (!session.resume) return { ok: false };
  clipboard.writeText(session.resume);
  return { ok: true, command: session.resume };
});
handle('sessions:openFolder', async (_event, key) => {
  const session = await findSession(key);
  let directory; try { directory = projectDirectory(session.cwd); } catch { return { ok: false, message: 'O caminho do projeto não é uma pasta local válida.' }; }
  const error = await shell.openPath(directory);
  return error ? { ok: false, message: error } : { ok: true };
});
handle('sessions:showFile', (_event, file) => {
  const resolved = path.resolve(String(file || ''));
  if (!/^HANDOFF-[\w-]+\.md$/.test(path.basename(resolved)) || !fs.existsSync(resolved)) return { ok: false };
  shell.showItemInFolder(resolved); return { ok: true };
});
// Options: target ('claude' | 'codex' | 'gemini' | ''), inProject (also save in
// the project folder), open (start the target CLI in a terminal with the prompt).
require('./services/session-transfer').registerHandoffs({ handle, findSession, usage, drafts, dataDir: DATA_DIR, dialog, getWindow: () => mainWindow, clipboard, bashQuote, launchTerminal });

handle('settings:get', () => settings);
handle('settings:save', (event, next) => {
  const saved = saveSettings(next);
  pushSnapshot();
  return saved;
});

// Abrir com o Windows: a fonte de verdade pra UI e a INTENCAO do usuario
// (settings.autoStartEnabled), nao mais uma leitura ao vivo do registro
// do Windows. Motivo: o Windows pode desligar a entrada de startup por
// fora do app (reinstalar em outro caminho, "Startup impact" no Task
// Manager, etc) sem o app saber - com a fonte de verdade sendo so o SO,
// isso aparecia como "toggle volta desligado sozinho". Agora o app
// reaplica a intencao salva no SO toda vez que abre (ver app.whenReady
// abaixo), entao mesmo se o Windows tiver derrubado o registro, o
// proximo lancamento do app (manual ou por acaso ainda estar no
// startup) conserta sozinho.
// Em dev (`electron .`) o execPath e o binario do Electron, entao precisa
// apontar path/args pro projeto explicitamente; empacotado, o exe ja e o
// app certo, nao precisa de nada extra.
// No Windows, getLoginItemSettings() so reconhece uma entrada custom
// (path/args) se voce passar o MESMO path/args na leitura — sem isso ele
// checa contra o execPath padrao (sem args), nao acha a entrada que o dev
// criou com args, e sempre volta openAtLogin:false mesmo com o registro
// gravado certinho. Por isso path/args tem que ser identicos em leitura
// (osReportsAutoStart) e escrita (setAutoStart).
function loginItemOptions() {
  if (app.isPackaged) return {};
  return { path: process.execPath, args: [path.resolve(process.argv[1] || '.')] };
}
function osReportsAutoStart() {
  return app.getLoginItemSettings(loginItemOptions()).openAtLogin;
}
function getAutoStart() {
  return !!settings.autoStartEnabled;
}
function setAutoStart(enabled) {
  app.setLoginItemSettings({ openAtLogin: enabled, ...loginItemOptions() });
  settings = { ...settings, autoStartEnabled: enabled };
  persistSettingsToDisk();
  return getAutoStart();
}

handle('autostart:get', () => getAutoStart());
handle('autostart:set', (event, enabled) => setAutoStart(!!enabled));

// Lista os checks (so id/label) pro renderer poder desenhar a checklist
handle('connections:read', () => accounts.view());
handle('connections:refresh', async () => { await accounts.refresh();return accounts.view(); });
handle('connections:connect', (_event, provider) => {
  if (!['claude','chatgpt','gemini'].includes(provider)) throw new Error('Provedor inválido');
  accounts.connect(provider).catch(() => {}); return { pending: true };
});
let accountUpdateTimer = null, accountRefreshTimer = null;
accounts.on('updated', state => {
  if (accounts.closed) return;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('connections:update', state);
  clearTimeout(accountUpdateTimer); accountUpdateTimer = setTimeout(() => { pushSnapshot(); }, 400);
});
app.on('before-quit', () => { clearTimeout(accountUpdateTimer); clearInterval(accountRefreshTimer); accounts.close(); usage.close(); terminalActivity.close(); waiting.close(); });
handle('terminal:latest', () => { const latest = terminalActivity.latest; if (!latest) return null; const { file, ...view } = latest; return view; });
terminalActivity.on('update', view => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('terminal:activity', view); });

// ---------- terminals waiting for you ----------
// Each new wait gives one Windows notification and flashes the taskbar
// button; the app keeps showing it (Merlin, tabs, mini) until you answer in
// the terminal or dismiss it.
const WAIT_TEXT = { reply: 'terminou e espera sua resposta', question: 'está te fazendo uma pergunta', approval: 'está pedindo sua aprovação', stalled: 'parou: pode estar esperando sua aprovação' };
const waitingLine = item => item.tool + (item.project ? ' em ' + item.project : '') + ' ' + WAIT_TEXT[item.kind] + '.';
const notifiedWaits = new Set();
waiting.on('update', items => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('waiting:update', items);
  if (tray) tray.setToolTip(items.length ? 'Oráculo · ' + (items.length === 1 ? waitingLine(items[0]) : items.length + ' terminais esperando você') : 'Oráculo');
  const fresh = items.filter(i => !notifiedWaits.has(i.key + '@' + i.since));
  for (const i of fresh) notifiedWaits.add(i.key + '@' + i.since);
  if (notifiedWaits.size > 500) notifiedWaits.clear();
  if (!fresh.length || settings.waitingAlertEnabled === false) return;
  if (Notification.isSupported()) {
    const n = new Notification({ title: fresh.length === 1 ? 'Um terminal espera você' : fresh.length + ' terminais esperam você', body: fresh.map(waitingLine).join('\n') });
    n.on('click', () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } });
    n.show();
  }
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFocused()) mainWindow.flashFrame(true);
});
handle('waiting:list', () => waiting.items);
handle('waiting:dismiss', (_event, keys) => waiting.dismiss(Array.isArray(keys) ? keys.map(String) : null));


app.whenReady().then(() => {
  createWindow();
  createTray();
  // Reafirma "abrir com o Windows" a cada lancamento, segundo a ultima
  // intencao salva - se settings.json ainda nao tem esse campo (versao
  // anterior a esse fix), usa o que o SO ja reportava como ponto de
  // partida, pra nao desligar de surpresa algo que o usuario ja tinha
  // ligado antes.
  const desiredAutoStart = typeof settings.autoStartEnabled === 'boolean'
    ? settings.autoStartEnabled
    : osReportsAutoStart();
  setAutoStart(desiredAutoStart);
  pushSnapshot();
  pollTimer = setInterval(pushSnapshot, Math.max(60000, config.pollIntervalMs));
  startForegroundWatcher();
  terminalActivity.start();
  waiting.start();
  accounts.refresh().catch(() => {});
  accountRefreshTimer = setInterval(() => accounts.refresh().catch(() => {}), 300000);

  // Watcher dedicado pro attention.json, separado do poll pesado acima.
  // buildSnapshot() le todos os .jsonl de sessao do disco (caro, cresce com
  // o historico) — rodar isso a cada mudanca do sinal de attention seria
  // pesado demais. Aqui so checamos a existencia do arquivo (fs.existsSync,
  // praticamente gratis) e mandamos um IPC leve que so alterna o badge no
  // renderer, sem re-renderizar o resto do snapshot.
  let attentionDebounce, quotaDebounce;
  fs.watch(DATA_DIR, (eventType, filename) => {
    if(filename==='claude-quota.json'){clearTimeout(quotaDebounce);quotaDebounce=setTimeout(()=>accounts.updateClaudeQuota(),250);return;}
    if (filename !== 'attention.json') return;
    clearTimeout(attentionDebounce);
    attentionDebounce = setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('attention:update', fs.existsSync(ATTENTION_PATH));
      }
    }, 15);
  });
});

app.on('window-all-closed', () => {
  if (pollTimer) clearInterval(pollTimer);
  if (foregroundWatcherProc) foregroundWatcherProc.kill();
  if (process.platform !== 'darwin') app.quit();
});

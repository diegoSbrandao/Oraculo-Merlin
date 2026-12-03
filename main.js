'use strict';
const { app, BrowserWindow, session } = require('electron');
const path = require('node:path');

app.setName('Oráculo Demo');
app.disableHardwareAcceleration();
app.whenReady().then(() => {
  const isolated = session.fromPartition('oraculo-demo');
  isolated.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !['file:', 'data:', 'blob:'].includes(new URL(details.url).protocol) });
  });
  const win = new BrowserWindow({
    width: 1440, height: 860, minWidth: 420, minHeight: 740,
    title: 'Oráculo · demonstração', backgroundColor: '#090b18',
    icon: path.join(__dirname, 'assets/icon.png'), autoHideMenuBar: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, session: isolated }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.loadFile(path.join(__dirname, 'renderer/index.html'));
});
app.on('window-all-closed', () => app.quit());

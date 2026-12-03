'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('oraculoApi', {
  readConnections: () => ipcRenderer.invoke('connections:read'),
  refreshConnections: () => ipcRenderer.invoke('connections:refresh'),
  connectProvider: provider => ipcRenderer.invoke('connections:connect',provider),
  onConnectionsUpdate: callback => ipcRenderer.on('connections:update',(_event,state)=>callback(state)),
  requestSnapshot: () => ipcRenderer.invoke('usage:request'),
  exportXlsx: () => ipcRenderer.invoke('usage:exportXlsx'),
  hideWindow: () => ipcRenderer.invoke('window:hide'),
  onUpdate: (callback) => {
    ipcRenderer.on('usage:update', (_event, snapshot) => callback(snapshot));
  },
  onAttentionUpdate: (callback) => {
    ipcRenderer.on('attention:update', (_event, active) => callback(active));
  },

  setLayout: (layout) => ipcRenderer.invoke('window:setLayout', layout),
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  moveMini: (x, y) => ipcRenderer.send('window:moveMini', x, y),
  listSessions: () => ipcRenderer.invoke('sessions:list'),
  getTerminalActivity: () => ipcRenderer.invoke('terminal:latest'),
  onTerminalActivity: (callback) => ipcRenderer.on('terminal:activity', (_event, value) => callback(value)),
  getWaiting: () => ipcRenderer.invoke('waiting:list'),
  dismissWaiting: (keys) => ipcRenderer.invoke('waiting:dismiss', keys),
  onWaiting: (callback) => ipcRenderer.on('waiting:update', (_event, items) => callback(items)),
  resumeSession: (key) => ipcRenderer.invoke('sessions:resume', key),
  prepareHandoff: key => ipcRenderer.invoke('sessions:prepareHandoff', key),
  prepareAnalysis: key => ipcRenderer.invoke('sessions:prepareAnalysis', key),
  handoffSession: (key, options) => ipcRenderer.invoke('sessions:handoff', key, options),
  copyResumeCommand: (key) => ipcRenderer.invoke('sessions:copyResume', key),
  openSessionFolder: (key) => ipcRenderer.invoke('sessions:openFolder', key),
  showHandoffFile: (file) => ipcRenderer.invoke('sessions:showFile', file),
  getPinnedSessions: () => ipcRenderer.invoke('sessions:pins'),
  pinSession: (key, pinned) => ipcRenderer.invoke('sessions:pin', key, pinned),
  getSessionSkills: (key) => ipcRenderer.invoke('sessions:skills', key),
  includeSkills: (key, paths, mode) => ipcRenderer.invoke('sessions:includeSkills', key, paths, mode),
  getSessionAnalysis: (key) => ipcRenderer.invoke('sessions:analysis', key),
  analyzeSession: (key, reviewed) => ipcRenderer.invoke('sessions:analyze', key, reviewed),
  showAnalysisFile: (file) => ipcRenderer.invoke('sessions:showAnalysis', file),
  closeSession: (key, options) => ipcRenderer.invoke('sessions:close', key, options),
  getTitlesSummary: () => ipcRenderer.invoke('titles:summary'),
  renameSession: (key) => ipcRenderer.invoke('titles:rename', key),
  setAutoTitles: (on) => ipcRenderer.invoke('titles:setAuto', on),
  onTitlesChanged: (callback) => ipcRenderer.on('titles:changed', (_event, summary) => callback(summary)),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (next) => ipcRenderer.invoke('settings:save', next),


  getAutoStart: () => ipcRenderer.invoke('autostart:get'),
  setAutoStart: (enabled) => ipcRenderer.invoke('autostart:set', enabled),

});

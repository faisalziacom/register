'use strict';
/** Preload: the only bridge between the renderer and Node/Electron APIs. */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('timetableAPI', {
  loadData: () => ipcRenderer.invoke('store:load'),
  saveData: (data) => ipcRenderer.invoke('store:save', data),
  dataPath: () => ipcRenderer.invoke('store:path'),
  getFirebaseConfig: () => ipcRenderer.invoke('firebase:config'),
  saveFirebaseConfig: (cfg) => ipcRenderer.invoke('firebase:save-config', cfg),
  parseExcelFile: () => ipcRenderer.invoke('excel:parse'),
  onMenu: (channel, fn) => ipcRenderer.on(channel, (_e, ...args) => fn(...args)),
});

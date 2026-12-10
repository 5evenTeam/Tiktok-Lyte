'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('miniApi', {
  close: () => ipcRenderer.send('mini:close'),
  restore: () => ipcRenderer.send('mini:restore'),
  togglePin: () => ipcRenderer.invoke('mini:toggle-pin'),
  toggleCompact: () => ipcRenderer.invoke('mini:toggle-compact'),
  info: () => ipcRenderer.invoke('mini:info'),
  onInfo: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('mini:info', handler);
    return () => ipcRenderer.removeListener('mini:info', handler);
  },
});

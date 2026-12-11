'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);
const on = (channel, callback) => {
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('tt', {
  platform: process.platform,
  versions: () => invoke('app:versions'),
  state: () => invoke('tabs:state'),

  tabs: {
    create: (url, options) => invoke('tabs:create', url, options),
    close: (id) => invoke('tabs:close', id),
    activate: (id) => invoke('tabs:activate', id),
    reload: (id, hard) => invoke('tabs:reload', id, Boolean(hard)),
    stop: (id) => invoke('tabs:stop', id),
    back: (id) => invoke('tabs:back', id),
    forward: (id) => invoke('tabs:forward', id),
    navigate: (id, input) => invoke('tabs:navigate', id, input),
    destination: (id) => invoke('tabs:destination', id),
    cycle: (direction) => invoke('tabs:cycle', direction),
    reopen: () => invoke('tabs:reopen'),
    mute: () => invoke('tabs:mute'),
    zoom: (level) => invoke('tabs:zoom', level),
    state: () => invoke('tabs:state'),
  },

  ui: {
    chromeHeight: (height) => ipcRenderer.send('ui:chrome-height', height),
    menuNewTab: () => ipcRenderer.send('ui:menu-newtab'),
    menuApp: () => ipcRenderer.send('ui:menu-app'),
    closeMenu: () => ipcRenderer.send('ui:close-menu'),
    focusView: () => ipcRenderer.send('ui:focus-view'),
    openFind: (text) => invoke('find:start', text),
    nextFind: (forward) => invoke('find:next', Boolean(forward)),
    stopFind: () => invoke('find:stop'),
  },

  settings: {
    get: () => invoke('settings:get'),
    set: (patch) => invoke('settings:set', patch),
    reset: () => invoke('settings:reset'),
    open: () => invoke('settings:open'),
  },

  hidden: {
    list: () => invoke('hidden:list'),
    remove: (index) => invoke('hidden:remove', index),
    clear: () => invoke('hidden:clear'),
  },

  adblock: {
    stats: () => invoke('adblock:stats'),
    reset: () => invoke('adblock:reset'),
  },

  app: {
    versions: () => invoke('app:versions'),
    openExternal: (url) => invoke('app:open-external', url),
    openPath: (target) => invoke('app:open-path', target),
    openDownloads: () => invoke('app:open-downloads'),
    chooseDownloadDir: () => invoke('app:choose-download-dir'),
    checkUpdates: () => invoke('app:check-updates'),
    installUpdate: () => invoke('app:install-update'),
    syncNow: () => invoke('app:sync-now'),
    clearCache: () => invoke('app:clear-cache'),
    relaunch: () => invoke('app:relaunch'),
    quit: () => invoke('app:quit'),
    setFullscreen: (value) => invoke('win:fullscreen', Boolean(value)),
  },

  mini: {
    toggle: () => invoke('mini:toggle'),
    close: () => invoke('mini:close'),
    info: () => invoke('mini:info'),
    togglePin: () => invoke('mini:toggle-pin'),
    toggleCompact: () => invoke('mini:toggle-compact'),
  },

  onState: (callback) => on('state', callback),
  onStatus: (callback) => on('status', callback),
  onFullscreen: (callback) => on('ui:fullscreen', callback),
  onFocusAddress: (callback) => on('ui:focus-address', callback),
  onFindOpen: (callback) => on('find:open', callback),
  onFindClose: (callback) => on('find:close', callback),
  onFindResult: (callback) => on('find:result', callback),
  onUpdater: (callback) => on('updater:status', callback),
  onHiddenChanged: (callback) => on('hidden:changed', callback),
});

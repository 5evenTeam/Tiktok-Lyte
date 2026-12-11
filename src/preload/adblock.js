'use strict';

// Tab preload: installs the ad-block page hook before the site boots.
//
// It does not expose Node or ipcRenderer to the page. contextBridge hands the
// page exactly one function, a bounded counter callback, so the isolated world
// can keep statistics without widening the renderer surface.
const { contextBridge, ipcRenderer, webFrame } = require('electron');

let config = null;
try {
  config = ipcRenderer.sendSync('adblock:config');
} catch {
  config = null;
}

const enabled = !config || config.enabled !== false;
const script = config && typeof config.script === 'string' ? config.script : '';

if (enabled && script && /^https?:$/.test(location.protocol)) {
  try {
    contextBridge.exposeInMainWorld('__ttAdblockReport', (kind, count) => {
      if (kind !== 'feed' && kind !== 'cards') return;
      const value = Math.floor(Number(count));
      if (!Number.isFinite(value) || value <= 0 || value > 500) return;
      ipcRenderer.send('adblock:report', kind, value);
    });
    webFrame.executeJavaScript(script).catch(() => {});
  } catch {
    // A page that rejects injection still gets the network layer.
  }
}

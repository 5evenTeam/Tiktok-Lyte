'use strict';

const { Menu, shell: electronShell, app, clipboard } = require('electron');
const { DESTINATIONS } = require('./constants');

/**
 * All menus are native popups. Native menus paint above the WebContentsView,
 * which lets the shell keep its custom titlebar without layering hacks.
 */

function newTabMenu({ win, onPick, onOpenLink }) {
  const template = DESTINATIONS.map((entry) => ({
    label: entry.label,
    click: () => onPick(entry),
  }));

  template.push(
    { type: 'separator' },
    {
      label: 'Open link\u2026',
      accelerator: 'CmdOrCtrl+L',
      click: () => onOpenLink(),
    },
  );

  Menu.buildFromTemplate(template).popup({ window: win });
}

function appMenu({ win, actions }) {
  const zoom = actions.zoomLevel;
  const template = [
    {
      label: 'New tab',
      submenu: DESTINATIONS.map((entry) => ({
        label: entry.label,
        click: () => actions.newTab(entry),
      })),
    },
    { label: 'Open link\u2026', accelerator: 'CmdOrCtrl+L', click: actions.focusAddress },
    { type: 'separator' },
    { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => actions.reload(false) },
    { label: 'Hard reload', accelerator: 'CmdOrCtrl+Shift+R', click: () => actions.reload(true) },
    { label: 'Reload every tab', click: actions.reloadAll },
    { type: 'separator' },
    {
      label: 'Mini player',
      accelerator: 'CmdOrCtrl+Shift+M',
      click: actions.mini,
    },
    {
      label: actions.muted ? 'Unmute tab' : 'Mute tab',
      type: 'checkbox',
      checked: actions.muted,
      click: actions.toggleMute,
    },
    {
      label: 'Zoom',
      submenu: [
        { label: 'Reset', accelerator: 'CmdOrCtrl+0', click: () => actions.setZoom(0) },
        { label: 'Zoom in', accelerator: 'CmdOrCtrl+=', click: () => actions.zoomBy(1) },
        { label: 'Zoom out', accelerator: 'CmdOrCtrl+-', click: () => actions.zoomBy(-1) },
        { type: 'separator' },
        { label: `Level ${zoom > 0 ? `+${zoom}` : zoom}`, enabled: false },
      ],
    },
    { type: 'separator' },
    { label: 'Downloads folder', click: actions.openDownloads },
    { label: 'Settings\u2026', accelerator: 'CmdOrCtrl+,', click: actions.settings },
    { label: 'Check for updates\u2026', click: actions.checkUpdates },
    { type: 'separator' },
    {
      label: 'Developer tools',
      accelerator: 'F12',
      click: actions.devtools,
    },
    { label: 'About TikTok Desktop', click: actions.about },
    { type: 'separator' },
    { label: 'Quit', click: actions.quit },
  ];

  Menu.buildFromTemplate(template).popup({ window: win });
}

function tabMenu({ win, tab, params, actions }) {
  const template = [];
  const hasSelection = Boolean(params.selectionText);

  if (params.linkURL) {
    template.push(
      {
        label: 'Open link in new tab',
        click: () => actions.openTab(params.linkURL),
      },
      {
        label: 'Open link in browser',
        click: () => electronShell.openExternal(params.linkURL),
      },
      {
        label: 'Copy link',
        click: () => clipboard.writeText(params.linkURL),
      },
      { type: 'separator' },
    );
  }

  if (params.mediaType === 'image' && params.srcURL) {
    template.push(
      { label: 'Save image\u2026', click: () => actions.downloadUrl(params.srcURL, tab.url) },
      { label: 'Copy image', click: () => tab.view.webContents.copyImageAt(params.x, params.y) },
      { type: 'separator' },
    );
  }

  if (params.mediaType === 'video') {
    template.push(
      { label: 'Save video\u2026', click: actions.downloadVideo },
      { type: 'separator' },
    );
  }

  if (hasSelection) {
    template.push(
      {
        label: 'Copy',
        click: () => tab.view.webContents.copy(),
      },
      { type: 'separator' },
    );
  }

  template.push(
    {
      label: 'Cut',
      enabled: params.isEditable,
      click: () => tab.view.webContents.cut(),
    },
    {
      label: 'Paste',
      enabled: params.isEditable,
      click: () => tab.view.webContents.paste(),
    },
    {
      label: 'Select all',
      click: () => tab.view.webContents.selectAll(),
    },
    { label: 'Hide this element', click: () => actions.hideElement(params.x, params.y) },
    { type: 'separator' },
    { label: 'Back', enabled: tab.view.webContents.navigationHistory.canGoBack(), click: actions.back },
    { label: 'Forward', enabled: tab.view.webContents.navigationHistory.canGoForward(), click: actions.forward },
    { label: 'Reload', click: () => actions.reload(false) },
    { type: 'separator' },
  );

  if (params.mediaType !== 'video') {
    template.push({ label: 'Save video\u2026', click: actions.downloadVideo });
  }
  template.push({ label: 'Open page in browser', click: () => electronShell.openExternal(tab.url) });

  if (!app.isPackaged) {
    template.push(
      { type: 'separator' },
      { label: 'Inspect element', click: () => tab.view.webContents.inspectElement(params.x, params.y) },
    );
  }

  Menu.buildFromTemplate(template).popup({ window: win });
}

module.exports = { newTabMenu, appMenu, tabMenu };

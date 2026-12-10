'use strict';

const { Tray, Menu, nativeImage } = require('electron');
const { ASSETS } = require('./constants');
const { debounce } = require('./util');

const ICON_FALLBACK = nativeImage.createEmpty();

class TrayController {
  constructor({ settings, actions }) {
    this.settings = settings;
    this.actions = actions;
    this.tray = null;
    this.unread = 0;
    this.refresh = debounce(() => this.#build(), 300);
  }

  create() {
    if (this.tray) return;
    const image = nativeImage.createFromPath(ASSETS.tray);
    this.tray = new Tray(image.isEmpty() ? ICON_FALLBACK : image);
    this.tray.setToolTip('TikTok Desktop');
    if (process.platform === 'darwin') {
      // Left click opens the menu on macOS; double click still restores.
      this.tray.on('click', () => this.tray.popUpContextMenu(this.#menu()));
    } else {
      this.tray.on('click', () => this.actions.toggleWindow());
    }
    this.tray.on('double-click', () => this.actions.showWindow());
    this.tray.on('right-click', () => this.tray.popUpContextMenu(this.#menu()));
    this.#build();
  }

  setUnread(count) {
    this.unread = count;
    if (!this.tray) return;
    this.tray.setToolTip(count > 0 ? `TikTok Desktop \u2014 ${count} unread` : 'TikTok Desktop');
    this.refresh();
  }

  #menu() {
    const s = this.settings.get();
    const template = [
      { label: 'Open TikTok Desktop', click: () => this.actions.showWindow() },
      { label: 'Mini player', click: () => this.actions.mini() },
      { type: 'separator' },
      {
        label: 'Mute tab',
        type: 'checkbox',
        checked: Boolean(this.actions.isMuted()),
        click: () => this.actions.mute(),
      },
      {
        label: 'Always on top',
        type: 'checkbox',
        checked: Boolean(s.alwaysOnTop),
        click: () => this.actions.toggleAlwaysOnTop(),
      },
      {
        label: 'Launch at login',
        type: 'checkbox',
        checked: Boolean(s.launchAtLogin),
        click: () => this.actions.toggleLaunchAtLogin(),
      },
      { type: 'separator' },
      { label: 'Downloads folder', click: () => this.actions.openDownloads() },
      { label: 'Settings\u2026', click: () => this.actions.settings() },
      { label: 'Check for updates\u2026', click: () => this.actions.checkUpdates() },
    ];

    if (this.actions.updateReady) {
      template.push({
        label: `Restart to install v${this.actions.updateReady}\u2026`,
        click: () => this.actions.installUpdate(),
      });
    }

    template.push(
      { type: 'separator' },
      { label: 'Quit TikTok Desktop', click: () => this.actions.quit() },
    );

    return Menu.buildFromTemplate(template);
  }

  #build() {
    if (!this.tray || this.tray.isDestroyed()) return;
    this.tray.setToolTip(this.unread > 0 ? `TikTok Desktop \u2014 ${this.unread} unread` : 'TikTok Desktop');
  }

  destroy() {
    this.refresh.cancel?.();
    if (this.tray && !this.tray.isDestroyed()) this.tray.destroy();
    this.tray = null;
  }
}

module.exports = TrayController;

'use strict';

const { BrowserWindow } = require('electron');
const { MINI_HTML, MINI_PRELOAD, ASSETS } = require('./constants');

const MINI_BAR = 38;

const COMPACT_CSS = `
  [data-e2e="top-header"], [data-e2e="sidebar"], [data-e2e="feed-tabs"],
  [data-e2e="explore-nav"], [data-e2e="recommend-list-header"], footer { display: none !important; }
  [data-e2e="recommend-list"], [data-e2e="recommend-list-item-container"] {
    padding: 0 !important; margin: 0 !important; border-radius: 0 !important;
  }
  article { border-radius: 0 !important; }
  body { overflow-x: hidden !important; }
  video { max-height: calc(100vh - ${MINI_BAR}px) !important; }
`;

/**
 * Reparents the active WebContentsView into a small always-on-top window.
 * Nothing reloads, the video keeps playing, scroll position survives.
 */
class MiniPlayer {
  constructor({ tabs, settings, notify, onWindow }) {
    this.tabs = tabs;
    this.settings = settings;
    this.notify = notify;
    this.onWindow = onWindow;
    this.win = null;
    this.tabId = null;
    this.compactKey = null;
    this.compactSeq = 0;
  }

  get isOpen() {
    return Boolean(this.win);
  }

  open() {
    if (this.win) {
      this.win.show();
      this.win.focus();
      return;
    }

    const tab = this.tabs.active;
    if (!tab) {
      this.notify('Open a tab first.');
      return;
    }

    this.tabId = tab.id;

    const win = new BrowserWindow({
      width: 420,
      height: 760,
      minWidth: 320,
      minHeight: 420,
      frame: false,
      show: false,
      resizable: true,
      maximizable: false,
      fullscreenable: false,
      backgroundColor: '#000000',
      skipTaskbar: false,
      title: 'TikTok Mini',
      icon: ASSETS.icon,
      alwaysOnTop: true,
      webPreferences: {
        preload: MINI_PRELOAD,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    this.win = win;
    this.onWindow?.(win.webContents.id);
    win.setAlwaysOnTop(true, 'floating');
    win.loadFile(MINI_HTML).catch((error) => {
      console.error('[mini] load', error.message);
      this.close();
    });

    win.webContents.once('did-finish-load', () => {
      if (this.win !== win) return;
      const current = this.tabs.get(this.tabId);
      if (!current) {
        this.close();
        return;
      }
      this.tabs.detachForMini(this.tabId);
      try {
        win.contentView.addChildView(current.view);
      } catch (error) {
        console.error('[mini] attach', error);
      }
      this.layout();
      win.show();
      current.view.webContents.focus();
      this.applyCompact();
    });

    win.on('resize', () => this.layout());
    win.on('close', () => this.#detachView(win));
    win.on('closed', () => this.#handleClosed());

    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
  }

  toggle() {
    if (this.win) this.close();
    else this.open();
  }

  layout() {
    if (!this.win || this.win.isDestroyed()) return;
    const tab = this.tabs.get(this.tabId);
    if (!tab) return;
    const [width, height] = this.win.getContentSize();
    tab.view.setBounds({
      x: 0,
      y: MINI_BAR,
      width: Math.max(0, width),
      height: Math.max(0, height - MINI_BAR),
    });
  }

  applyCompact() {
    const tab = this.tabs.get(this.tabId);
    const win = this.win;
    if (!tab || !win) return;
    const wc = tab.view.webContents;
    if (wc.isDestroyed()) return;

    const seq = ++this.compactSeq;
    this.#removeCompact();

    if (!this.settings.get().miniCompactCss) return;

    wc.insertCSS(COMPACT_CSS, { cssOrigin: 'user' })
      .then((key) => {
        if (this.win === win && this.compactSeq === seq) this.compactKey = key;
        else wc.removeInsertedCSS(key).catch(() => {});
      })
      .catch(() => {});
  }

  toggleCompact() {
    const next = !this.settings.get().miniCompactCss;
    this.settings.set({ miniCompactCss: next });
    this.applyCompact();
    return next;
  }

  togglePin() {
    if (!this.win) return false;
    const next = !this.win.isAlwaysOnTop();
    this.win.setAlwaysOnTop(next, next ? 'floating' : 'normal');
    return next;
  }

  info() {
    return {
      pinned: this.win ? this.win.isAlwaysOnTop() : true,
      compact: Boolean(this.settings.get().miniCompactCss),
    };
  }

  close() {
    const win = this.win;
    if (!win) return;
    const tabId = this.tabId;
    this.compactSeq += 1;
    this.#removeCompact();
    this.#detachView(win);
    this.win = null;
    this.tabId = null;
    try {
      win.destroy();
    } catch {
      /* already destroyed */
    }
    if (tabId) this.tabs.attachFromMini(tabId);
  }

  /** Strip the compact stylesheet from the page before the view returns. */
  #removeCompact() {
    const tab = this.tabs.get(this.tabId);
    const key = this.compactKey;
    this.compactKey = null;
    if (!tab || !key) return;
    const wc = tab.view.webContents;
    if (wc.isDestroyed()) return;
    wc.removeInsertedCSS(key).catch(() => {});
  }

  #detachView(win) {
    const tab = this.tabs.get(this.tabId);
    if (!tab || !win || win.isDestroyed()) return;
    try {
      win.contentView.removeChildView(tab.view);
    } catch {
      /* already detached */
    }
  }

  #handleClosed() {
    if (!this.win) return;
    const tabId = this.tabId;
    this.compactSeq += 1;
    this.#removeCompact();
    this.win = null;
    this.tabId = null;
    if (tabId) this.tabs.attachFromMini(tabId);
  }
}

module.exports = MiniPlayer;

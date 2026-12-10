'use strict';

const { EventEmitter } = require('node:events');
const { WebContentsView, shell: electronShell } = require('electron');
const { TOPBAR_HEIGHT, HOME_URL, PARTITION } = require('./constants');
const { clamp, debounce, debug, isTikTokUrl, isTikTokSiteUrl, isAuthUrl, safeExternal } = require('./util');

const MAX_TABS = 12;
const MAX_RETRIES = 3;

const PAUSE_SCRIPT = `(() => {
  for (const v of document.querySelectorAll('video')) { try { v.pause(); } catch (e) {} }
})()`;

const ARROW_SCRIPT = (direction) => `(() => {
  const el = document.querySelector('[data-e2e="arrow-${direction}"]');
  if (el) { el.click(); return true; }
  return false;
})()`;

class Tabs extends EventEmitter {
  constructor({ win, ses, settings }) {
    super();
    this.win = win;
    this.ses = ses;
    this.settings = settings;
    this.items = new Map();
    this.order = [];
    this.activeId = null;
    this.miniTabId = null;
    this.chromeHeight = TOPBAR_HEIGHT;
    this.retryTimers = new Map();
    this.closedStack = [];
    this.nextId = 1;
    this.onMiniLeave = null;
    this.emitState = debounce(() => this.emit('state', this.state()), 60);
  }

  /* ---------------------------------------------------------------- create */

  create(url = HOME_URL, { activate = true } = {}) {
    if (this.items.size >= MAX_TABS) {
      this.emit('notice', `Tab limit reached (${MAX_TABS}). Close one first.`);
      return null;
    }

    // A restored session or a stale deep link must never smuggle file:// or a
    // javascript: URL into a privileged tab. Only the live site and blank tabs.
    if (typeof url !== 'string' || (!/^https?:\/\//i.test(url) && url !== 'about:blank')) {
      url = HOME_URL;
    }

    const view = new WebContentsView({
      webPreferences: {
        partition: PARTITION,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: true,
        backgroundThrottling: true,
      },
    });
    view.setBackgroundColor('#000000');

    const tab = {
      id: `tab-${this.nextId++}`,
      view,
      url,
      title: 'TikTok',
      favicon: null,
      unread: 0,
      loading: true,
      retries: 0,
      crashes: 0,
      htmlFullscreen: false,
    };

    this.items.set(tab.id, tab);
    this.order.push(tab.id);
    this.#wire(tab);
    debug('create', tab.id, url, 'window', this.win.getContentSize().join('x'));
    view.webContents.setZoomLevel(this.settings.get().zoom || 0);
    view.webContents.loadURL(url).catch((error) => {
      if (error && error.code !== 'ERR_ABORTED') console.warn('[tabs] load', url, error.message);
    });

    if (activate || !this.activeId) this.activate(tab.id);
    else this.emitState();

    this.emit('created', tab);
    return tab.id;
  }

  #wire(tab) {
    const wc = tab.view.webContents;
    const update = () => this.emitState();

    wc.on('page-title-updated', (event, title) => {
      event.preventDefault();
      tab.fullTitle = title;
      const match = /^\((\d+)\+?\)\s*/.exec(title || '');
      tab.unread = match ? Number(match[1]) : 0;
      tab.title =
        String(title || '')
          .replace(/^\(\d+\+?\)\s*/, '')
          .replace(/\s*[|\u2013-]\s*TikTok\s*$/i, '')
          .trim() || 'TikTok';
      update();
    });

    wc.on('page-favicon-updated', (event, favicons) => {
      if (favicons && favicons.length) tab.favicon = favicons[0];
      update();
    });

    wc.on('did-start-loading', () => {
      tab.loading = true;
      debug('did-start-loading', tab.id, tab.url);
      update();
    });

    wc.on('dom-ready', () => debug('dom-ready', tab.id, wc.getURL()));

    wc.on('did-finish-load', () => debug('did-finish-load', tab.id, wc.getURL()));

    wc.on('did-stop-loading', () => {
      tab.loading = false;
      tab.retries = 0;
      debug('did-stop-loading', tab.id, wc.getURL(), wc.getTitle());
      update();
    });

    const setUrl = (url) => {
      if (!url || url === 'about:blank') return;
      tab.url = url;
      update();
    };
    wc.on('did-navigate', (event, url) => setUrl(url));
    wc.on('did-navigate-in-page', (event, url, isMainFrame) => {
      if (isMainFrame) setUrl(url);
    });

    wc.on('did-fail-load', (event, code, description, failedUrl, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      tab.loading = false;
      debug('did-fail-load', tab.id, code, description, failedUrl);
      if (tab.retries >= MAX_RETRIES) {
        this.emit('notice', `Could not load ${failedUrl || 'page'} (${description}).`);
        update();
        return;
      }
      tab.retries += 1;
      const delay = 1200 * tab.retries;
      this.#clearRetry(tab.id);
      const timer = setTimeout(() => {
        this.retryTimers.delete(tab.id);
        if (this.items.has(tab.id)) {
          wc.loadURL(failedUrl || tab.url).catch(() => {});
        }
      }, delay);
      this.retryTimers.set(tab.id, timer);
      update();
    });

    wc.on('render-process-gone', (event, details) => {
      if (!this.items.has(tab.id) || details.reason === 'clean-exit') return;
      this.emit('notice', `Tab crashed (${details.reason}). Reloading.`);
      if (tab.crashes >= 2) return;
      tab.crashes += 1;
      setTimeout(() => {
        if (!this.items.has(tab.id) || wc.isDestroyed()) return;
        try {
          wc.reload();
        } catch {
          /* view torn down before the retry */
        }
      }, 800);
    });

    wc.on('will-navigate', (event, url) => {
      if (!url) return;
      if (url.startsWith('file://')) {
        event.preventDefault();
        return;
      }
      if (!isTikTokUrl(url) && !isAuthUrl(url) && !url.startsWith('about:')) {
        event.preventDefault();
        if (safeExternal(url)) electronShell.openExternal(url);
      }
    });

    wc.on('will-attach-webview', (event) => event.preventDefault());

    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (!url || url === 'about:blank') return { action: 'deny' };

      const wantsPopup =
        isAuthUrl(url) ||
        /\/login|\/oauth|\/passport\//i.test(url) ||
        (disposition === 'new-window' && isTikTokSiteUrl(url));

      if (wantsPopup) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 540,
            height: 760,
            backgroundColor: '#0a0a0c',
            autoHideMenuBar: true,
            icon: require('./constants').ASSETS.icon,
            webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
          },
        };
      }

      if (isTikTokUrl(url)) {
        this.create(url, { activate: true });
        return { action: 'deny' };
      }

      if (safeExternal(url)) electronShell.openExternal(url);
      return { action: 'deny' };
    });

    wc.on('did-create-window', (child) => {
      child.setMenu(null);
      child.webContents.on('will-navigate', (event, url) => {
        if (safeExternal(url) && !isTikTokUrl(url) && !isAuthUrl(url)) {
          event.preventDefault();
          electronShell.openExternal(url);
        }
      });
    });

    wc.on('context-menu', (event, params) => {
      this.emit('context-menu', { tab, params });
    });

    // Site-driven fullscreen (the player's own button) must hide the shell
    // chrome too, otherwise the video sits under a 46px bar.
    wc.on('enter-html-full-screen', () => {
      tab.htmlFullscreen = true;
      this.emitState();
    });

    wc.on('leave-html-full-screen', () => {
      tab.htmlFullscreen = false;
      this.emitState();
    });

    wc.on('found-in-page', (event, result) => {
      this.emit('find-result', { tabId: tab.id, result });
    });

    wc.on('before-input-event', (event, input) => {
      if (this.onBeforeInput) {
        try {
          if (this.onBeforeInput(input, wc)) event.preventDefault();
        } catch (error) {
          console.error('[tabs] shortcut handler', error);
        }
      }
    });
  }

  /* --------------------------------------------------------------- manage */

  get(id) {
    return this.items.get(id) || null;
  }

  get active() {
    return this.items.get(this.activeId) || null;
  }

  indexOf(id) {
    return this.order.indexOf(id);
  }

  activate(id) {
    const tab = this.items.get(id);
    if (!tab) return;
    if (this.activeId === id) {
      tab.view.webContents.focus();
      this.emitState();
      return;
    }

    if (this.miniTabId) this.onMiniLeave?.();

    const previous = this.active;
    this.activeId = id;

    if (previous && previous.id !== id) {
      this.#detach(previous.view);
      this.#pause(previous);
    }

    tab.unread = 0;
    this.#attach(tab);
    this.layout();
    tab.view.webContents.focus();
    this.emit('activated', tab);
    this.emitState();
  }

  close(id = this.activeId) {
    const tab = this.items.get(id);
    if (!tab) return;

    if (this.miniTabId === id) this.onMiniLeave?.();

    const index = this.indexOf(id);
    this.#clearRetry(id);
    this.#detach(tab.view);

    this.closedStack.push(tab.url);
    if (this.closedStack.length > 10) this.closedStack.shift();

    try {
      tab.view.webContents.close();
    } catch {
      /* already gone */
    }

    this.items.delete(id);
    this.order = this.order.filter((entry) => entry !== id);

    if (this.activeId === id) {
      this.activeId = null;
      const next = this.order[Math.min(index, this.order.length - 1)];
      if (next) this.activate(next);
      else this.emitState();
    } else {
      this.emitState();
    }

    this.emit('closed', id);
  }

  closeActive() {
    this.close(this.activeId);
  }

  reopenClosed() {
    const url = this.closedStack.pop();
    if (!url) return;
    this.create(url, { activate: true });
  }

  cycle(direction = 1) {
    if (this.order.length < 2) return;
    const index = this.order.indexOf(this.activeId);
    const next = (index + direction + this.order.length) % this.order.length;
    this.activate(this.order[next]);
  }

  activateIndex(index) {
    const id = this.order[index];
    if (id) this.activate(id);
  }

  reload(id = this.activeId, { hard = false } = {}) {
    const tab = this.items.get(id);
    if (!tab) return;
    tab.retries = 0;
    try {
      if (hard) tab.view.webContents.reloadIgnoringCache();
      else tab.view.webContents.reload();
    } catch {
      /* view went away mid-reload */
    }
  }

  stop(id = this.activeId) {
    const tab = this.items.get(id);
    if (!tab) return;
    try {
      tab.view.webContents.stop();
      tab.loading = false;
    } catch {
      /* already stopped */
    }
    this.emitState();
  }

  reloadAll({ hard = false } = {}) {
    for (const id of this.order) this.reload(id, { hard });
  }

  navigate(id, input) {
    const tab = this.items.get(id);
    if (!tab) return;
    const { normalizeUrl } = require('./util');
    const url = normalizeUrl(input);
    tab.view.webContents.loadURL(url).catch(() => {});
  }

  back(id = this.activeId) {
    const tab = this.items.get(id);
    if (tab && tab.view.webContents.navigationHistory.canGoBack()) {
      tab.view.webContents.navigationHistory.goBack();
    }
  }

  forward(id = this.activeId) {
    const tab = this.items.get(id);
    if (tab && tab.view.webContents.navigationHistory.canGoForward()) {
      tab.view.webContents.navigationHistory.goForward();
    }
  }

  /* --------------------------------------------------------------- layout */

  setChromeHeight(height) {
    this.chromeHeight = clamp(Math.round(height), 0, 140);
    this.layout();
  }

  layout() {
    if (!this.win || this.win.isDestroyed()) return;
    const [width, height] = this.win.getContentSize();
    if (this.miniTabId) return;
    const tab = this.active;
    if (!tab) return;
    const bounds = {
      x: 0,
      y: this.chromeHeight,
      width: Math.max(0, width),
      height: Math.max(0, height - this.chromeHeight),
    };
    tab.view.setBounds(bounds);
    debug('layout', tab.id, JSON.stringify(bounds), 'visible', this.win.isVisible(), 'url', tab.view.webContents.getURL());
  }

  focusActive() {
    this.active?.view.webContents.focus();
  }

  /* ----------------------------------------------------------------- mini */

  detachForMini(id) {
    const tab = this.items.get(id);
    if (!tab) return null;
    this.miniTabId = id;
    this.#detach(tab.view);
    this.emitState();
    return tab;
  }

  attachFromMini(id) {
    const tab = this.items.get(id);
    this.miniTabId = null;
    if (!tab) {
      this.emitState();
      return;
    }
    if (tab.view.webContents.isDestroyed()) {
      this.items.delete(id);
      this.order = this.order.filter((entry) => entry !== id);
      if (this.activeId === id) {
        this.activeId = null;
        if (this.order.length) this.activate(this.order[0]);
      }
      this.emitState();
      return;
    }
    if (this.activeId === id) {
      this.#attach(tab);
      this.layout();
      tab.view.webContents.focus();
    }
    this.emitState();
  }

  /* ------------------------------------------------------------- features */

  setZoom(level) {
    const zoom = clamp(Number(level) || 0, -3, 4);
    for (const tab of this.items.values()) {
      tab.view.webContents.setZoomLevel(zoom);
    }
  }

  toggleMute() {
    const tab = this.active;
    if (!tab) return false;
    const muted = !tab.view.webContents.isAudioMuted();
    tab.view.webContents.setAudioMuted(muted);
    this.emitState();
    return muted;
  }

  isMuted() {
    return this.active ? this.active.view.webContents.isAudioMuted() : false;
  }

  pauseAllExcept(id) {
    for (const tab of this.items.values()) {
      if (tab.id === id || tab.id === this.miniTabId) continue;
      tab.view.webContents.executeJavaScript(PAUSE_SCRIPT, true).catch(() => {});
    }
  }

  mediaPlayPause() {
    const tab = this.active;
    if (!tab) return Promise.resolve('none');
    return tab.view.webContents
      .executeJavaScript(
        `(() => {
          const v = document.querySelector('video');
          if (!v) return 'none';
          if (v.paused) { v.play(); return 'play'; }
          v.pause();
          return 'pause';
        })()`,
        true,
      )
      .catch(() => 'none');
  }

  mediaStep(direction) {
    const tab = this.active;
    if (!tab) return Promise.resolve(false);
    return tab.view.webContents
      .executeJavaScript(ARROW_SCRIPT(direction), true)
      .catch(() => false);
  }

  async videoSource() {
    const tab = this.active;
    if (!tab) return null;
    try {
      return await tab.view.webContents.executeJavaScript(
        `(() => {
          const v = document.querySelector('video');
          if (!v) return null;
          const src = v.currentSrc || v.src;
          if (!src) return null;
          return { src, page: location.href, title: document.title };
        })()`,
        true,
      );
    } catch {
      return null;
    }
  }

  find(text, { forward = true, findNext = false } = {}) {
    const tab = this.active;
    if (!tab) return;
    tab.view.webContents.findInPage(text, { forward, findNext, matchCase: false });
  }

  stopFind() {
    const tab = this.active;
    if (!tab) return;
    try {
      tab.view.webContents.stopFindInPage('clearSelection');
    } catch {
      /* no active find session */
    }
  }

  /* ---------------------------------------------------------------- state */

  state() {
    const tabs = this.order.map((id) => {
      const tab = this.items.get(id);
      let canBack = false;
      let canForward = false;
      let muted = false;
      try {
        const wc = tab.view.webContents;
        canBack = wc.navigationHistory.canGoBack();
        canForward = wc.navigationHistory.canGoForward();
        muted = wc.isAudioMuted();
      } catch {
        /* webContents gone */
      }
      return {
        id: tab.id,
        title: tab.title,
        url: tab.url,
        favicon: tab.favicon,
        unread: tab.unread,
        loading: tab.loading,
        muted,
        canBack,
        canForward,
        htmlFullscreen: Boolean(tab.htmlFullscreen),
        active: tab.id === this.activeId,
      };
    });

    return {
      tabs,
      activeId: this.activeId,
      miniTabId: this.miniTabId,
      chromeHeight: this.chromeHeight,
      unreadTotal: tabs.reduce((sum, tab) => sum + (tab.unread || 0), 0),
    };
  }

  serialize() {
    return {
      tabs: this.order.map((id) => {
        const tab = this.items.get(id);
        return { url: tab.url, title: tab.title };
      }),
      activeIndex: Math.max(0, this.indexOf(this.activeId)),
    };
  }

  /* -------------------------------------------------------------- private */

  #attach(tab) {
    try {
      this.win.contentView.addChildView(tab.view);
      debug('attach', tab.id, 'children', this.win.contentView.children.length);
    } catch (error) {
      debug('attach-failed', tab.id, error.message);
    }
  }

  #detach(view) {
    try {
      this.win.contentView.removeChildView(view);
      debug('detach', view.webContents.id, 'children', this.win.contentView.children.length);
    } catch {
      /* not attached */
    }
  }

  #pause(tab) {
    if (!this.settings.get().pauseBackgroundTabs) return;
    const wc = tab.view.webContents;
    if (wc.isDestroyed()) return;
    wc.executeJavaScript(PAUSE_SCRIPT, true).catch(() => {});
  }

  #clearRetry(id) {
    const timer = this.retryTimers.get(id);
    if (timer) clearTimeout(timer);
    this.retryTimers.delete(id);
  }

  destroy() {
    for (const timer of this.retryTimers.values()) clearTimeout(timer);
    this.retryTimers.clear();
    for (const id of [...this.order]) this.close(id);
  }
}

module.exports = Tabs;

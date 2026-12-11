'use strict';

const path = require('node:path');
const fs = require('node:fs');
const {
  app,
  BrowserWindow,
  Menu,
  ipcMain,
  shell: electronShell,
  session: electronSession,
  nativeImage,
  dialog,
  globalShortcut,
  powerSaveBlocker,
  Notification,
} = require('electron');

const C = require('./constants');
const Settings = require('./settings');
const Tabs = require('./tabs');
const Downloader = require('./downloads');
const MiniPlayer = require('./mini');
const { AdBlocker, selftest: adblockSelftest } = require('./adblock');
const { ElementHider } = require('./hide');
const Updater = require('./updater');
const Sync = require('./sync');
const TrayController = require('./tray');
const menus = require('./menus');
const { createShortcutHandler } = require('./shortcuts');
const {
  clamp,
  debounce,
  normalizeUrl,
  isTikTokUrl,
  isAuthUrl,
  safeExternal,
  stamp,
} = require('./util');

const IS_SMOKE = process.argv.includes('--smoke-test');
const START_HIDDEN = process.argv.includes('--hidden');

const ALLOWED_PERMISSIONS = new Set([
  'media',
  'notifications',
  'fullscreen',
  'clipboard-sanitized-write',
  'pointerLock',
  'keyboardLock',
]);

let settings = null;
let ses = null;
let win = null;
let settingsWin = null;
let shellUi = null;
let tabs = null;
let downloads = null;
let mini = null;
let updater = null;
let sync = null;
let tray = null;
let hider = null;
let adblocker = null;

let isQuitting = false;
let trusted = new Set();
let shellReady = false;
let powerId = null;
let pendingUpdate = null;
let pendingDeepLink = null;
let clipboardPrompt = null;

const find = { open: false, text: '', requestId: 0 };

app.setName(C.APP_NAME);
app.setAppUserModelId(C.APP_ID);

app.on('open-url', (event, url) => {
  event.preventDefault();
  captureDeepLink([url]);
});

app.userAgentFallback = `Mozilla/5.0 (${platformToken()}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;

function platformToken() {
  if (process.platform === 'win32') return 'Windows NT 10.0; Win64; x64';
  if (process.platform === 'darwin') return 'Macintosh; Intel Mac OS X 10_15_7';
  return 'X11; Linux x86_64';
}

if (IS_SMOKE) {
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('no-sandbox');
  app.setPath('userData', path.join(app.getPath('temp'), 'tiktok-lyte-smoke'));
}

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

process.on('uncaughtException', (error) => {
  console.error('[fatal]', error);
  if (IS_SMOKE) app.exit(1);
});
process.on('unhandledRejection', (error) => {
  console.error('[fatal:promise]', error);
  if (IS_SMOKE) app.exit(1);
});

if (!app.requestSingleInstanceLock()) {
  if (IS_SMOKE) {
    console.error('[smoke] another instance holds the single-instance lock');
    app.exit(1);
  } else {
    app.quit();
  }
} else {
  app.on('second-instance', (event, argv) => {
    showWindow();
    captureDeepLink(argv);
  });
  main().catch((error) => {
    console.error('[boot]', error);
    app.exit(1);
  });
}

async function main() {
  await app.whenReady();

  settings = new Settings(path.join(app.getPath('userData'), 'settings.json'));
  migrateSettings();

  adblocker = new AdBlocker({ settings });
  registerAdblockIpc();

  configureSessionProduct();
  adblocker.attach(ses);

  downloads = new Downloader({
    ses,
    settings,
    notify: (text, options) => status(text, options),
  });
  downloads.attach();

  createWindow();

  tabs = new Tabs({ win, ses, settings });
  tabs.onBeforeInput = createShortcutHandler(shortcutContext());
  hider = new ElementHider({
    settings,
    targets: () => [...tabs.items.values()].map((tab) => tab.view.webContents),
  });
  wireTabs();

  mini = new MiniPlayer({
    tabs,
    settings,
    notify: (text, options) => status(text, options),
    onWindow: (id) => trusted.add(id),
  });
  tabs.onMiniLeave = () => mini.close();

  updater = new Updater({
    settings,
    onStatus: (payload) => {
      if (payload.state === 'ready') {
        pendingUpdate = payload.version || null;
        tray?.refresh();
      }
      if (shellUi && !shellUi.isDestroyed()) shellUi.send('updater:status', payload);
      if (settingsWin && !settingsWin.isDestroyed() && settingsWin.webContents) {
        settingsWin.webContents.send('updater:status', payload);
      }
      if (payload.state === 'ready') {
        notifyNative('Update ready', `TikTok Lyte ${payload.version} will install on restart.`);
      }
    },
  });

  sync = new Sync({
    settings,
    ses,
    tabs,
    notify: (text) => status(text, { timeout: 7000 }),
  });

  tray = new TrayController({
    settings,
    actions: trayActions(),
  });
  tray.create();

  registerIpc();
  registerShortcutKeys();
  applySettings(settings.get(), { initial: true });

  settings.on('change', (patch) => applySettings(patch));

  if (process.platform === 'darwin') Menu.setApplicationMenu(buildMacMenu());
  else Menu.setApplicationMenu(null);

  if (app.isPackaged && !IS_SMOKE) {
    app.setAsDefaultProtocolClient('tiktok-lyte');
  }

  updater.init();
  sync.start();

  win.webContents.once('did-finish-load', () => {
    shellReady = true;
    shellUi = win.webContents;
    trusted.add(shellUi.id);

    if (IS_SMOKE) {
      runSmoke().catch((error) => {
        console.error('[smoke] failed:', error.message);
        app.exit(1);
      });
      return;
    }

    restoreTabs();
    pushState();
    handleDeepLink(process.argv);
    if (pendingDeepLink) {
      handleDeepLink([pendingDeepLink]);
      pendingDeepLink = null;
    }
  });

  win.once('ready-to-show', () => {
    if (!START_HIDDEN && !IS_SMOKE) {
      win.show();
      syncPowerBlocker();
    }
  });

  win.webContents.on('before-input-event', (event, input) => {
    try {
      if (tabs.onBeforeInput(input)) event.preventDefault();
    } catch (error) {
      console.error('[keys]', error);
    }
  });

  attachWindowEvents();

  if (settings.get().window.maximized && !IS_SMOKE) win.maximize();

  if (IS_SMOKE) {
    win.showInactive();
  }
}

function migrateSettings() {
  const stored = settings.getStored();
  if (stored.schema === C.DEFAULT_SETTINGS.schema) return;
  settings.setQuiet({
    schema: C.DEFAULT_SETTINGS.schema,
    update: { feedUrl: C.DEFAULT_SETTINGS.update.feedUrl },
    sync: { manifestUrl: C.DEFAULT_SETTINGS.sync.manifestUrl },
  });
}

function clipboardMode() {
  const mode = settings?.get().clipboard;
  return mode === 'allow' || mode === 'block' ? mode : 'ask';
}

function clipboardOrigin(contents) {
  try {
    return new URL(contents.getURL()).origin;
  } catch {
    return '';
  }
}

function promptClipboard(contents) {
  if (clipboardPrompt) return Promise.resolve(false);
  const origin = clipboardOrigin(contents);
  const box = {
    type: 'question',
    title: 'Clipboard access',
    message: origin ? `${origin} wants to read your clipboard` : 'This page wants to read your clipboard',
    detail:
      'Clipboard contents can include passwords, addresses and private text. ' +
      'Allow only if you trust the page.',
    buttons: ['Allow once', 'Block'],
    defaultId: 1,
    cancelId: 1,
    checkboxLabel: 'Remember this choice for every site',
    checkboxChecked: false,
    noLink: true,
  };
  const parent = win && !win.isDestroyed() ? win : null;
  clipboardPrompt = (parent ? dialog.showMessageBox(parent, box) : dialog.showMessageBox(box))
    .then((result) => {
      const allowed = result.response === 0;
      if (result.checkboxChecked) settings.set({ clipboard: allowed ? 'allow' : 'block' });
      return allowed;
    })
    .catch(() => false)
    .finally(() => {
      clipboardPrompt = null;
    });
  return clipboardPrompt;
}

function configureSessionProduct() {
  ses = electronSession.fromPartition(C.PARTITION);
  ses.setUserAgent(app.userAgentFallback);

  const originAllowed = (contents, requestingOrigin) => {
    let origin = requestingOrigin;
    if (!origin || origin === 'null') {
      try {
        origin = contents?.getURL() || '';
      } catch {
        origin = '';
      }
    }
    return isTikTokUrl(origin) || isAuthUrl(origin);
  };

  ses.setPermissionRequestHandler((contents, permission, callback) => {
    if (!originAllowed(contents)) {
      callback(false);
      return;
    }
    if (permission === 'clipboard-read') {
      const mode = clipboardMode();
      if (mode === 'allow') {
        callback(true);
        return;
      }
      if (mode === 'block') {
        callback(false);
        return;
      }
      promptClipboard(contents).then(callback).catch(() => callback(false));
      return;
    }
    callback(ALLOWED_PERMISSIONS.has(permission));
  });
  ses.setPermissionCheckHandler((contents, permission, requestingOrigin) => {
    if (permission === 'clipboard-read') {
      return clipboardMode() === 'allow' && originAllowed(contents, requestingOrigin);
    }
    return ALLOWED_PERMISSIONS.has(permission) && originAllowed(contents, requestingOrigin);
  });
  try {
    ses.setSpellCheckerLanguages(['en-US']);
  } catch {}
}

function registerAdblockIpc() {
  // Called synchronously from the tab preload at document-start. The config
  // carries the generated page-world script only when the feature is enabled.
  ipcMain.on('adblock:config', (event) => {
    event.returnValue = adblocker ? adblocker.configForPreload() : { enabled: false, script: '' };
  });

  ipcMain.on('adblock:report', (event, kind, count) => {
    if (kind !== 'feed' && kind !== 'cards') return;
    let url = '';
    try {
      url = event.senderFrame?.url || event.sender.getURL();
    } catch {}
    if (!isTikTokUrl(url)) return;
    adblocker?.addRemoved(kind, count);
  });
}

function createWindow() {
  const saved = settings.get().window;
  const options = {
    width: saved.width || 1440,
    height: saved.height || 900,
    minWidth: 980,
    minHeight: 620,
    show: false,
    backgroundColor: '#0a0a0c',
    title: C.APP_NAME,
    icon: C.ASSETS.icon,
    autoHideMenuBar: true,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    trafficLightPosition: process.platform === 'darwin' ? { x: 16, y: 15 } : undefined,
    webPreferences: {
      preload: C.PRELOAD,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  };

  if (saved.x !== null && saved.x !== undefined && saved.y !== null && saved.y !== undefined) {
    options.x = saved.x;
    options.y = saved.y;
  }

  if (process.platform !== 'darwin') {
    options.titleBarOverlay = {
      color: '#0b0b0d',
      symbolColor: '#e9e9ec',
      height: C.TOPBAR_HEIGHT,
    };
  }

  win = new BrowserWindow(options);
  win.setMenu(null);
  win.loadFile(C.SHELL_HTML);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (safeExternal(url)) electronShell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => event.preventDefault());

  trusted.add(win.webContents.id);
}

function attachWindowEvents() {
  win.on('resize', () => {
    tabs?.layout();
    saveBounds();
  });
  win.on('move', saveBounds);
  win.on('maximize', () => {
    saveBounds();
    pushState();
  });
  win.on('unmaximize', saveBounds);
  win.on('enter-full-screen', () => {
    shellUi?.send('ui:fullscreen', true);
    syncPowerBlocker();
  });
  win.on('leave-full-screen', () => {
    shellUi?.send('ui:fullscreen', false);
    syncPowerBlocker();
  });
  win.on('show', syncPowerBlocker);
  win.on('hide', syncPowerBlocker);
  win.on('focus', () => tray?.refresh());

  win.on('close', (event) => {
    if (!isQuitting && settings.get().closeToTray) {
      event.preventDefault();
      win.hide();
      syncPowerBlocker();
      return;
    }
    if (!isQuitting) {
      isQuitting = true;
      persistSession();
      settings.flush();
      app.quit();
    }
  });

  win.on('closed', () => {
    win = null;
    shellUi = null;
    shellReady = false;
  });
}

const saveBounds = debounce(() => {
  if (!win || win.isDestroyed()) return;
  const bounds = win.getNormalBounds();
  settings.setQuiet({
    window: {
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      maximized: win.isMaximized(),
    },
  });
}, 400);

async function runSmoke() {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const waitFor = async (predicate, label, timeout = 20000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (predicate()) return;
      await sleep(100);
    }
    throw new Error(`timed out waiting for ${label}`);
  };
  const waitForAsync = async (predicate, label, timeout = 20000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (await predicate()) return;
      await sleep(150);
    }
    throw new Error(`timed out waiting for ${label}`);
  };

  const tabId = tabs.create('about:blank', { activate: true });
  pushState();
  await waitFor(() => tabs.activeId === tabId, 'active tab');

  const bridge = await win.webContents.executeJavaScript(
    `Promise.all([window.tt.versions(), window.tt.state()]).then(([versions, state]) => ({
      electron: versions.electron,
      tabs: state.tabs.length,
    }))`,
    true,
  );
  if (!bridge || !bridge.electron || bridge.tabs !== 1) {
    throw new Error('preload bridge returned no state');
  }

  openSettings();
  settingsWin.webContents.on('did-fail-load', (_event, code, description, url) => {
    console.error(`[smoke] settings load failed: ${code} ${description} ${url}`);
  });
  await waitFor(
    () => Boolean(settingsWin) && !settingsWin.isDestroyed() && !settingsWin.webContents.isLoading(),
    'settings window',
  );
  await waitForAsync(async () => {
    const meta = await settingsWin.webContents.executeJavaScript(
      `document.getElementById('meta')?.textContent || ''`,
      true,
    );
    return meta.includes('Version');
  }, 'settings page to fill');
  const adblockStats = await settingsWin.webContents.executeJavaScript(
    `window.tt.adblock.stats()`,
    true,
  );
  if (!adblockStats || typeof adblockStats.network !== 'number') {
    throw new Error('adblock stats bridge failed');
  }
  settingsWin.close();
  await waitFor(() => !settingsWin, 'settings window to close');

  hider.settings.set({
    hiddenElements: [{ origin: 'https://www.tiktok.com', selector: '.smoke-rule', label: 'Smoke' }],
  });
  if (hider.entries().length !== 1) throw new Error('hidden element store failed');
  await hider.clear();
  if (hider.entries().length !== 0) throw new Error('hidden element clear failed');

  adblockSelftest();

  mini.open();
  await waitFor(
    () => tabs.miniTabId === tabId && mini.win && !mini.win.isDestroyed() && mini.win.contentView.children.length === 1,
    'mini player to take the tab',
  );

  mini.close();
  const view = tabs.get(tabId)?.view;
  await waitFor(
    () => !mini.isOpen && tabs.miniTabId === null && view && win.contentView.children.includes(view),
    'mini player to return the tab',
  );

  console.log('[smoke] main window, tabs, ipc, settings, mini and state ok');
  app.exit(0);
}

function wireTabs() {
  tabs.on('state', (state) => {
    pushState(state);
    saveSessionSoon();
  });

  tabs.on('notice', (text) => status(text, { timeout: 6000 }));

  tabs.on('context-menu', ({ tab, params }) => {
    menus.tabMenu({
      win,
      tab,
      params,
      actions: {
        openTab: (url) => tabs.create(url, { activate: true }),
        downloadUrl: (url, referer) => downloads.saveUrl(url, { referer, filename: `tiktok-lyte-${stamp()}.jpg` }),
        downloadVideo: () => downloadCurrentVideo(),
        back: () => tabs.back(tab.id),
        forward: () => tabs.forward(tab.id),
        reload: (hard) => tabs.reload(tab.id, { hard }),
        hideElement: (x, y) => hideElementAt(tab, x, y),
      },
    });
  });

  tabs.on('activated', () => {
    if (find.open) closeFind();
    tray?.refresh();
  });

  tabs.on('find-result', ({ tabId, result }) => {
    if (tabId !== tabs.activeId || !shellUi) return;
    shellUi.send('find:result', {
      matches: result.matches,
      active: result.activeMatchOrdinal,
    });
  });

  tabs.on('created', (tab) => {
    tab.view.webContents.on('dom-ready', () => {
      hider?.apply(tab.view.webContents);
      adblocker?.applyCosmetic(tab.view.webContents);
    });
    tray?.refresh();
  });

  tabs.on('closed', () => {
    saveSessionSoon();
    tray?.refresh();
  });
}

async function hideElementAt(tab, x, y) {
  if (!tab || !hider) return;
  const result = await hider.hideAt(tab.view.webContents, x, y);
  if (!result) {
    status('Nothing to hide at that point.', { timeout: 3500 });
    return;
  }
  notifyHiddenChanged();
  if (result.duplicate) {
    status('That element is already hidden.', { timeout: 3500 });
    return;
  }
  status(
    `Hidden: ${result.label || result.selector}. Undo in Settings \u2192 Page cleanup.`,
    { timeout: 6500 },
  );
}

function notifyHiddenChanged() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.webContents.send('hidden:changed', hider.entries());
  }
}

function restoreTabs() {
  const saved = settings.get().session;
  const list = Array.isArray(saved.tabs) && saved.tabs.length ? saved.tabs : [{ url: C.HOME_URL }];
  const usable = list.filter((entry) => entry?.url && !entry.url.startsWith('about:'));
  const restored = usable.length ? usable : [{ url: C.HOME_URL }];
  const activeIndex = clamp(Number(saved.activeIndex) || 0, 0, restored.length - 1);

  restored.forEach((entry, index) => {
    tabs.create(entry.url, { activate: index === activeIndex });
  });

  if (!tabs.activeId && tabs.order.length) tabs.activate(tabs.order[0]);
}

const saveSessionSoon = debounce(() => persistSession(), 700);

function persistSession() {
  if (!tabs || IS_SMOKE) return;
  try {
    const serialized = tabs.serialize();
    settings.setQuiet({
      session: {
        tabs: serialized.tabs.filter((entry) => entry.url && !entry.url.startsWith('about:')),
        activeIndex: serialized.activeIndex,
      },
    });
  } catch {}
}

function shortcutContext() {
  return {
    newTabMenu: () => {
      menus.newTabMenu({
        win,
        onPick: (entry) => openDestination(entry),
        onOpenLink: () => focusAddress(),
      });
    },
    reopenClosed: () => tabs.reopenClosed(),
    closeTab: () => tabs.closeActive(),
    focusAddress: () => focusAddress(),
    reload: (hard) => tabs.reload(tabs.activeId, { hard }),
    find: () => openFind(),
    closeFind: () => closeFind(),
    isFindOpen: () => find.open,
    mini: () => toggleMini(),
    settings: () => openSettings(),
    setZoom: (level) => setZoom(level),
    zoomBy: (delta) => setZoom((settings.get().zoom || 0) + delta),
    downloadVideo: () => downloadCurrentVideo(),
    activateIndex: (index) => tabs.activateIndex(index),
    cycle: (direction) => tabs.cycle(direction),
    back: () => tabs.back(),
    forward: () => tabs.forward(),
    fullscreen: () => win && win.setFullScreen(!win.isFullScreen()),
    devtools: () => {
      if (settingsWin && settingsWin.isFocused()) settingsWin.webContents.toggleDevTools();
      else tabs.active?.view.webContents.toggleDevTools();
    },
  };
}

function trayActions() {
  return {
    showWindow,
    toggleWindow,
    mini: () => toggleMini(),
    mute: () => tabs?.toggleMute(),
    isMuted: () => tabs?.isMuted() ?? false,
    toggleAlwaysOnTop: () => settings.set({ alwaysOnTop: !settings.get().alwaysOnTop }),
    toggleLaunchAtLogin: () => settings.set({ launchAtLogin: !settings.get().launchAtLogin }),
    openDownloads: () => downloads.openFolder(),
    settings: () => openSettings(),
    checkUpdates: () => updater?.check({ manual: true }),
    installUpdate: () => updater?.install(),
    quit: () => quitApp(),
    get updateReady() {
      return pendingUpdate;
    },
  };
}

function showWindow() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  syncPowerBlocker();
}

function toggleWindow() {
  if (!win || win.isDestroyed()) return;
  if (win.isVisible() && !win.isMinimized()) {
    win.hide();
  } else {
    showWindow();
  }
  syncPowerBlocker();
}

function quitApp() {
  isQuitting = true;
  persistSession();
  settings.flush();
  mini?.close();
  app.quit();
}

function toggleMini() {
  if (!mini) return;
  mini.toggle();
  pushState();
  syncPowerBlocker();
  setTimeout(() => {
    mini?.layout();
    pushState();
  }, 250);
}

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }

  settingsWin = new BrowserWindow({
    width: 660,
    height: 820,
    minWidth: 560,
    minHeight: 560,
    backgroundColor: '#0b0b0d',
    title: 'TikTok Lyte Settings',
    icon: C.ASSETS.icon,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: C.PRELOAD,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  settingsWin.setMenu(null);
  settingsWin.loadFile(C.SETTINGS_HTML);
  trusted.add(settingsWin.webContents.id);
  settingsWin.webContents.setWindowOpenHandler(({ url }) => {
    if (safeExternal(url)) electronShell.openExternal(url);
    return { action: 'deny' };
  });
  settingsWin.webContents.on('will-navigate', (event) => event.preventDefault());
  settingsWin.once('ready-to-show', () => settingsWin.show());

  settingsWin.on('closed', () => {
    settingsWin = null;
  });
}

function focusAddress() {
  if (!shellUi) return;
  win.webContents.focus();
  shellUi.send('ui:focus-address');
}

function openFind() {
  find.open = true;
  if (shellUi) {
    win.webContents.focus();
    shellUi.send('find:open');
  }
}

function closeFind() {
  find.open = false;
  find.text = '';
  tabs.stopFind();
  shellUi?.send('find:close');
}

function setZoom(level) {
  settings.set({ zoom: clamp(Number(level) || 0, -3, 4) });
}

async function downloadCurrentVideo() {
  const source = await tabs.videoSource();
  if (!source?.src) {
    status('No video found in the active tab.', { timeout: 4000 });
    return;
  }
  if (source.src.startsWith('blob:')) {
    status('The player is serving a blob stream; this video cannot be saved directly.', { timeout: 6000 });
    return;
  }
  downloads.saveUrl(source.src, {
    referer: source.page || 'https://www.tiktok.com/',
    filename: `tiktok-lyte-${stamp()}.mp4`,
  });
}

async function openDestination(entry) {
  if (!tabs) return;
  let url = entry.url;
  if (entry.id === 'profile') url = await resolveProfileUrl();
  tabs.create(url || C.HOME_URL, { activate: true });
}

async function resolveProfileUrl() {
  const saved = settings.get().session.profileUrl;
  if (saved) return saved;

  const tab = tabs.active || tabs.get(tabs.order[0]);
  if (tab) {
    try {
      const href = await tab.view.webContents.executeJavaScript(
        `(() => {
          const icon = document.querySelector('[data-e2e="profile-icon"]');
          const anchor = icon && icon.closest('a[href^="/@"]');
          if (anchor) return new URL(anchor.getAttribute('href'), location.origin).href;
          const nav = document.querySelector('[data-e2e="nav-profile"] a, a[data-e2e="nav-profile"]');
          if (nav) return new URL(nav.getAttribute('href'), location.origin).href;
          const links = [...document.querySelectorAll('a[href^="/@"]')]
            .map((a) => a.href)
            .filter((h) => !/\\/(video|photo|live)\\//.test(h));
          return links[0] || null;
        })()`,
        true,
      );
      if (href && href.includes('/@')) {
        settings.setQuiet({ session: { profileUrl: href } });
        return href;
      }
    } catch {}
  }

  return 'https://www.tiktok.com/login';
}

function status(text, options = {}) {
  if (shellUi && !shellUi.isDestroyed()) {
    shellUi.send('status', { text, ...options });
  }
  if (win && !win.isDestroyed() && typeof options.progress === 'number') {
    win.setProgressBar(clamp(options.progress, 0, 1));
  } else if (win && !win.isDestroyed() && options.progress === null) {
    win.setProgressBar(-1);
  }
  if (options.progress === undefined && /^Saved|^Download|^Update ready/i.test(text)) {
    setTimeout(() => {
      if (win && !win.isDestroyed()) win.setProgressBar(-1);
    }, 3000);
  }
}

function pushState(explicit) {
  const state = explicit || (tabs ? tabs.state() : null);
  if (!state || !shellUi || !shellReady) return;

  const publicSettings = {
    zoom: settings.get().zoom,
    alwaysOnTop: settings.get().alwaysOnTop,
    closeToTray: settings.get().closeToTray,
    launchAtLogin: settings.get().launchAtLogin,
    keepAwake: settings.get().keepAwake,
    mediaKeys: settings.get().mediaKeys,
    pauseBackgroundTabs: settings.get().pauseBackgroundTabs,
    miniCompactCss: settings.get().miniCompactCss,
    adblock: settings.get().adblock,
    summonShortcut: settings.get().summonShortcut,
    downloadDir: settings.get().downloadDir,
    update: settings.get().update,
    sync: settings.get().sync,
  };

  shellUi.send('state', {
    ...state,
    settings: publicSettings,
    version: app.getVersion(),
    platform: process.platform,
    fullscreen: win ? win.isFullScreen() : false,
    find: { open: find.open, text: find.text },
    updateReady: pendingUpdate,
  });

  updateBadge(state.unreadTotal);
  tray?.setUnread(state.unreadTotal);
}

let badgeImage = null;

function updateBadge(count) {
  if (!win || win.isDestroyed()) return;
  if (count > 0) {
    if (!badgeImage) badgeImage = nativeImage.createFromPath(C.ASSETS.badge);
    if (!badgeImage.isEmpty()) win.setOverlayIcon(badgeImage, `${count} unread`);
    win.setTitle(`(${count}) ${C.APP_NAME}`);
  } else {
    win.setOverlayIcon(null, '');
    win.setTitle(C.APP_NAME);
  }
}

function notifyNative(title, body) {
  if (!Notification.isSupported()) return;
  try {
    new Notification({ title, body, icon: C.ASSETS.icon }).show();
  } catch {}
}

function syncPowerBlocker() {
  if (!settings) return;
  const wanted =
    Boolean(settings.get().keepAwake) &&
    ((win && !win.isDestroyed() && win.isVisible()) || Boolean(mini?.isOpen));

  if (wanted && powerId === null) {
    powerId = powerSaveBlocker.start('prevent-display-sleep');
  } else if (!wanted && powerId !== null) {
    if (powerSaveBlocker.isStarted(powerId)) powerSaveBlocker.stop(powerId);
    powerId = null;
  }
}

function applySettings(patch, { initial = false } = {}) {
  if (!settings) return;

  if (initial || 'alwaysOnTop' in patch) {
    win?.setAlwaysOnTop(Boolean(settings.get().alwaysOnTop));
  }

  if (initial || 'launchAtLogin' in patch) {
    applyLoginItem();
  }

  if (initial || 'zoom' in patch) {
    tabs?.setZoom(settings.get().zoom);
  }

  if (initial || 'summonShortcut' in patch || 'mediaKeys' in patch) {
    registerShortcutKeys();
  }

  if (initial || 'keepAwake' in patch) {
    syncPowerBlocker();
  }

  if (initial || 'update' in patch) {
    updater?.configure();
  }

  if (initial || 'sync' in patch) {
    sync?.reconfigure();
  }

  if (initial || 'miniCompactCss' in patch) {
    mini?.applyCompact();
  }

  if (initial || 'adblock' in patch) {
    const changed = adblocker?.setEnabled(settings.get().adblock !== false) || false;
    if (changed && !initial) {
      tabs?.reloadAll({ hard: true });
      status(`Ad blocking ${settings.get().adblock ? 'on' : 'off'}. Tabs reloaded.`, { timeout: 5000 });
    }
  }

  if (!initial) {
    pushState();
    tray?.refresh();
  }
}

function applyLoginItem() {
  if (process.platform === 'linux' || !app.isPackaged || IS_SMOKE) return;
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(settings.get().launchAtLogin),
      openAsHidden: true,
      args: ['--hidden'],
    });
  } catch (error) {
    console.warn('[login]', error.message);
  }
}

function registerShortcutKeys() {
  globalShortcut.unregisterAll();

  const summon = settings.get().summonShortcut;
  if (summon) {
    try {
      const ok = globalShortcut.register(summon, () => toggleWindow());
      if (!ok) console.warn('[keys] summon shortcut unavailable:', summon);
    } catch (error) {
      console.warn('[keys]', error.message);
    }
  }

  if (settings.get().mediaKeys) {
    const bind = (accelerator, handler) => {
      try {
        globalShortcut.register(accelerator, handler);
      } catch {}
    };
    bind('MediaPlayPause', () => tabs?.mediaPlayPause());
    bind('MediaNextTrack', () => tabs?.mediaStep('right'));
    bind('MediaPreviousTrack', () => tabs?.mediaStep('left'));
  }
}

function isTrusted(event) {
  return Boolean(event?.sender && trusted.has(event.sender.id));
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!isTrusted(event)) throw new Error('IPC rejected: untrusted sender');
    return fn(...args);
  });
}

function sender(channel, fn) {
  ipcMain.on(channel, (event, ...args) => {
    if (!isTrusted(event)) return;
    fn(...args);
  });
}

function registerIpc() {
  handle('app:versions', () => ({
    app: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
  }));

  handle('tabs:state', () => (tabs ? tabs.state() : null));
  handle('tabs:create', (url, options) =>
    tabs.create(normalizeUrl(url || C.HOME_URL), { activate: options?.activate !== false }),
  );
  handle('tabs:destination', (id) => {
    const entry = C.DESTINATIONS.find((item) => item.id === id);
    if (entry) openDestination(entry);
  });
  handle('tabs:close', (id) => tabs.close(id || tabs.activeId));
  handle('tabs:activate', (id) => tabs.activate(id));
  handle('tabs:reload', (id, hard) => tabs.reload(id || tabs.activeId, { hard: Boolean(hard) }));
  handle('tabs:stop', (id) => tabs.stop(id || tabs.activeId));
  handle('tabs:back', (id) => tabs.back(id || tabs.activeId));
  handle('tabs:forward', (id) => tabs.forward(id || tabs.activeId));
  handle('tabs:navigate', (id, input) => tabs.navigate(id || tabs.activeId, input));
  handle('tabs:cycle', (direction) => tabs.cycle(Number(direction) > 0 ? 1 : -1));
  handle('tabs:reopen', () => tabs.reopenClosed());
  handle('tabs:mute', () => tabs.toggleMute());
  handle('tabs:zoom', (level) => {
    settings.set({ zoom: clamp(Number(level) || 0, -3, 4) });
    return settings.get().zoom;
  });

  sender('ui:chrome-height', (height) => tabs?.setChromeHeight(height));
  sender('ui:menu-newtab', () => {
    menus.newTabMenu({
      win,
      onPick: (entry) => openDestination(entry),
      onOpenLink: () => focusAddress(),
    });
  });
  sender('ui:menu-app', () => {
    menus.appMenu({
      win,
      actions: {
        zoomLevel: settings.get().zoom,
        newTab: (entry) => openDestination(entry),
        focusAddress: () => focusAddress(),
        reload: (hard) => tabs.reload(tabs.activeId, { hard }),
        reloadAll: () => tabs.reloadAll({ hard: false }),
        mini: () => toggleMini(),
        muted: tabs?.isMuted() ?? false,
        toggleMute: () => tabs.toggleMute(),
        setZoom: (level) => setZoom(level),
        zoomBy: (delta) => setZoom((settings.get().zoom || 0) + delta),
        openDownloads: () => downloads.openFolder(),
        settings: () => openSettings(),
        checkUpdates: () => updater.check({ manual: true }),
        devtools: () => tabs.active?.view.webContents.toggleDevTools(),
        about: () => showAbout(),
        quit: () => quitApp(),
      },
    });
  });
  sender('ui:close-menu', () => {});
  sender('ui:focus-view', () => tabs?.focusActive());

  handle('settings:get', () => ({
    settings: settings.get(),
    file: settings.getFile(),
    version: app.getVersion(),
    updater: updater?.lastResult || null,
    adblock: adblocker?.stats() || null,
    versions: {
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
    },
  }));

  handle('settings:set', (patch) => {
    const clean = sanitizePatch(patch);
    settings.set(clean);
    return settings.get();
  });

  handle('settings:reset', async () => {
    settings.reset();
    await hider.reapply();
    notifyHiddenChanged();
    return settings.get();
  });

  handle('hidden:list', () => hider.entries());
  handle('hidden:remove', async (index) => {
    await hider.remove(Number(index));
    notifyHiddenChanged();
    return hider.entries();
  });
  handle('hidden:clear', async () => {
    await hider.clear();
    notifyHiddenChanged();
    return hider.entries();
  });

  handle('adblock:stats', () => adblocker?.stats() || {
    enabled: false,
    network: 0,
    feed: 0,
    cards: 0,
    total: 0,
    byCategory: {},
  });
  handle('adblock:reset', () => {
    adblocker?.resetStats();
    return adblocker?.stats() || null;
  });

  handle('settings:open', () => {
    openSettings();
    return true;
  });

  handle('app:open-external', (url) => {
    if (!safeExternal(url)) return false;
    electronShell.openExternal(url);
    return true;
  });

  handle('app:open-path', (target) => {
    if (!isPathAllowed(target)) return false;
    electronShell.openPath(target);
    return true;
  });

  handle('app:open-downloads', () => downloads.openFolder());

  handle('app:choose-download-dir', async () => {
    const result = await dialog.showOpenDialog(settingsWin || win, {
      title: 'Choose download folder',
      defaultPath: downloads.dir(),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths.length) return null;
    settings.set({ downloadDir: result.filePaths[0] });
    return result.filePaths[0];
  });

  handle('app:check-updates', () => updater.check({ manual: true }));
  handle('app:install-update', () => updater.install());
  handle('app:sync-now', () => sync.check({ manual: true }));

  handle('app:clear-cache', async () => {
    await ses.clearCache();
    tabs.reloadAll({ hard: true });
    status('Cache cleared. All tabs reloaded.', { timeout: 5000 });
    return true;
  });

  handle('app:relaunch', () => {
    isQuitting = true;
    persistSession();
    settings.flush();
    app.relaunch();
    app.exit(0);
  });

  handle('app:quit', () => {
    quitApp();
    return true;
  });

  handle('win:fullscreen', (value) => {
    if (!win) return false;
    win.setFullScreen(Boolean(value));
    return win.isFullScreen();
  });

  handle('find:start', (text) => {
    find.text = String(text || '');
    find.open = true;
    if (find.text) tabs.find(find.text, { findNext: false });
    else tabs.stopFind();
    return true;
  });

  handle('find:next', (forward) => {
    if (!find.text) return false;
    tabs.find(find.text, { findNext: true, forward: Boolean(forward) });
    return true;
  });

  handle('find:stop', () => {
    closeFind();
    return true;
  });

  handle('mini:toggle', () => {
    toggleMini();
    return mini?.isOpen ?? false;
  });

  handle('mini:close', () => {
    mini?.close();
    pushState();
    syncPowerBlocker();
    return false;
  });

  sender('mini:close', () => {
    mini?.close();
    pushState();
    syncPowerBlocker();
  });

  sender('mini:restore', () => {
    mini?.close();
    showWindow();
    pushState();
  });

  handle('mini:info', () => mini?.info() || { pinned: true, compact: true });
  handle('mini:toggle-pin', () => mini?.togglePin() ?? false);
  handle('mini:toggle-compact', () => mini?.toggleCompact() ?? false);
}

function sanitizePatch(patch) {
  const allow = [
    'zoom',
    'alwaysOnTop',
    'closeToTray',
    'launchAtLogin',
    'keepAwake',
    'mediaKeys',
    'pauseBackgroundTabs',
    'miniCompactCss',
    'adblock',
    'summonShortcut',
    'downloadDir',
    'clipboard',
  ];
  const clean = {};
  if (!patch || typeof patch !== 'object') return clean;

  for (const key of allow) {
    if (!(key in patch)) continue;
    const value = patch[key];
    if (key === 'zoom') clean.zoom = clamp(Number(value) || 0, -3, 4);
    else if (key === 'downloadDir') clean.downloadDir = typeof value === 'string' ? value : '';
    else if (key === 'summonShortcut') clean.summonShortcut = typeof value === 'string' ? value : '';
    else if (key === 'clipboard') clean.clipboard = ['ask', 'allow', 'block'].includes(value) ? value : 'ask';
    else clean[key] = Boolean(value);
  }

  if (patch.update && typeof patch.update === 'object') {
    clean.update = {};
    if (typeof patch.update.feedUrl === 'string') clean.update.feedUrl = patch.update.feedUrl.trim();
    if ('auto' in patch.update) clean.update.auto = Boolean(patch.update.auto);
    if ('intervalHours' in patch.update) clean.update.intervalHours = clamp(Number(patch.update.intervalHours) || 4, 1, 72);
  }

  if (patch.sync && typeof patch.sync === 'object') {
    clean.sync = {};
    if (typeof patch.sync.manifestUrl === 'string') clean.sync.manifestUrl = patch.sync.manifestUrl.trim();
    if ('enabled' in patch.sync) clean.sync.enabled = Boolean(patch.sync.enabled);
    if ('intervalMinutes' in patch.sync) clean.sync.intervalMinutes = clamp(Number(patch.sync.intervalMinutes) || 30, 5, 720);
  }

  return clean;
}

function isPathAllowed(target) {
  if (typeof target !== 'string' || !target) return false;
  const resolved = path.resolve(target);
  const bases = [app.getPath('downloads'), app.getPath('userData'), app.getPath('temp')];
  if (downloads) bases.push(downloads.dir());
  return bases.some((base) => {
    const root = path.resolve(base);
    return resolved === root || resolved.startsWith(`${root}${path.sep}`);
  });
}

function showAbout() {
  dialog.showMessageBox(win, {
    type: 'info',
    title: 'About TikTok Lyte',
    message: 'TikTok Lyte',
    detail:
      `Version ${app.getVersion()}\n` +
      `Electron ${process.versions.electron} \u00b7 Chromium ${process.versions.chrome}\n\n` +
      'A native shell around the live TikTok web runtime. Upstream changes arrive on reload; ' +
      'the sync manifest forces cache-free reloads when the site ships a new build.\n\n' +
      'Not affiliated with TikTok Ltd.',
    buttons: ['OK'],
    icon: nativeImage.createFromPath(C.ASSETS.icon),
  });
}

function buildMacMenu() {
  return Menu.buildFromTemplate([
    { role: 'appMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ]);
}

function captureDeepLink(argv) {
  if (!Array.isArray(argv)) return;
  const link = argv.find((arg) => typeof arg === 'string' && arg.startsWith('tiktok-lyte://'));
  if (!link) return;
  if (tabs) handleDeepLink([link]);
  else pendingDeepLink = link;
}

function handleDeepLink(argv) {
  if (!tabs || !Array.isArray(argv)) return;
  const link = argv.find((arg) => typeof arg === 'string' && arg.startsWith('tiktok-lyte://'));
  if (!link) return;
  try {
    const url = new URL(link);
    const target = url.searchParams.get('url') || url.searchParams.get('u');
    if (target && /^https?:\/\//i.test(target)) {
      tabs.create(target, { activate: true });
      return;
    }
    if (url.hostname === 'open') {
      const pathname = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
      if (pathname) tabs.create(normalizeUrl(pathname), { activate: true });
    }
  } catch {}
}

app.on('before-quit', () => {
  isQuitting = true;
  persistSession();
  settings?.flush();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  sync?.stop();
  mini?.close();
  settings?.flush();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  showWindow();
});

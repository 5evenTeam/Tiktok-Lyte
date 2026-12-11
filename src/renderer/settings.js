'use strict';

const api = window.tt;
const $ = (id) => document.getElementById(id);

let data = null;
let noteTimer = null;

function note(text, tone = '') {
  const node = $('note');
  node.textContent = text;
  node.className = `note${tone ? ` ${tone}` : ''}`;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => {
    node.textContent = '';
    node.className = 'note';
  }, 9000);
}

function updateZoomLabel() {
  const level = Number($('zoom').value) || 0;
  const percent = Math.round(1.2 ** level * 100);
  $('zoom-label').textContent = `${percent}%${level === 0 ? ' (default)' : ''}`;
}

function renderAdblock(stats) {
  if (!stats) return;
  const blocked = Number(stats.network) || 0;
  const removed = (Number(stats.feed) || 0) + (Number(stats.cards) || 0);
  const state = stats.enabled === false ? 'Off' : 'On';
  $('adblock-stats').textContent =
    `${state} · ${blocked} ${blocked === 1 ? 'request' : 'requests'} blocked · ` +
    `${removed} sponsored ${removed === 1 ? 'item' : 'items'} removed`;
}

async function loadAdblock() {
  try {
    renderAdblock(await api.adblock.stats());
  } catch {}
}

function fill(snapshot) {
  data = snapshot;
  const s = snapshot.settings;

  $('meta').textContent = `Version ${snapshot.version} \u00b7 Electron ${snapshot.versions.electron} \u00b7 Chromium ${snapshot.versions.chrome}`;
  $('epoch').textContent = `sync epoch ${Number(s.sync?.epoch) || 0}`;

  $('launchAtLogin').checked = Boolean(s.launchAtLogin);
  $('closeToTray').checked = Boolean(s.closeToTray);
  $('alwaysOnTop').checked = Boolean(s.alwaysOnTop);
  $('keepAwake').checked = Boolean(s.keepAwake);
  $('mediaKeys').checked = Boolean(s.mediaKeys);
  $('pauseBackgroundTabs').checked = Boolean(s.pauseBackgroundTabs);
  $('miniCompactCss').checked = Boolean(s.miniCompactCss);
  $('adblock').checked = s.adblock !== false;
  if (snapshot.adblock) renderAdblock(snapshot.adblock);

  $('zoom').value = String(Number(s.zoom) || 0);
  updateZoomLabel();
  $('summonShortcut').value = s.summonShortcut || '';
  $('downloadDir').value = s.downloadDir || '';
  $('clipboard').value = ['ask', 'allow', 'block'].includes(s.clipboard) ? s.clipboard : 'ask';

  $('update-feed').value = s.update?.feedUrl || '';
  $('update-auto').checked = Boolean(s.update?.auto);
  $('update-interval').value = String(s.update?.intervalHours || 4);

  $('sync-manifest').value = s.sync?.manifestUrl || '';
  $('sync-enabled').checked = Boolean(s.sync?.enabled);
  $('sync-interval').value = String(s.sync?.intervalMinutes || 30);

  if (snapshot.updater) {
    $('update-status').textContent = snapshot.updater.message || snapshot.updater.state;
    if (snapshot.updater.state === 'ready') {
      $('install-update').hidden = false;
      $('install-update').textContent = snapshot.updater.version
        ? `Restart & install v${snapshot.updater.version}`
        : 'Restart & install';
    }
  }
}

function collect() {
  return {
    launchAtLogin: $('launchAtLogin').checked,
    closeToTray: $('closeToTray').checked,
    alwaysOnTop: $('alwaysOnTop').checked,
    keepAwake: $('keepAwake').checked,
    mediaKeys: $('mediaKeys').checked,
    pauseBackgroundTabs: $('pauseBackgroundTabs').checked,
    miniCompactCss: $('miniCompactCss').checked,
    adblock: $('adblock').checked,
    zoom: Number($('zoom').value) || 0,
    summonShortcut: $('summonShortcut').value.trim(),
    downloadDir: $('downloadDir').value.trim(),
    clipboard: $('clipboard').value,
    update: {
      feedUrl: $('update-feed').value.trim(),
      auto: $('update-auto').checked,
      intervalHours: Number($('update-interval').value) || 4,
    },
    sync: {
      manifestUrl: $('sync-manifest').value.trim(),
      enabled: $('sync-enabled').checked,
      intervalMinutes: Number($('sync-interval').value) || 30,
    },
  };
}

async function load() {
  try {
    fill(await api.settings.get());
  } catch (error) {
    note(`Could not load settings: ${error.message}`, 'bad');
  }
}

function renderHidden(items) {
  const list = $('hidden-list');
  const count = Array.isArray(items) ? items.length : 0;
  $('hidden-empty').hidden = count > 0;
  $('hidden-count').textContent = `${count} ${count === 1 ? 'rule' : 'rules'}`;
  $('hidden-clear').disabled = count === 0;
  list.textContent = '';

  if (!Array.isArray(items)) return;
  items.forEach((entry, index) => {
    const item = document.createElement('li');
    item.className = 'hidden-item';

    const what = document.createElement('div');
    what.className = 'hidden-what';
    const name = document.createElement('strong');
    name.textContent = entry.label || 'Hidden element';
    const selector = document.createElement('code');
    selector.textContent = entry.selector;
    what.append(name, selector);

    const remove = document.createElement('button');
    remove.className = 'ghost small';
    remove.textContent = 'Remove';
    remove.dataset.index = String(index);

    item.append(what, remove);
    list.append(item);
  });
}

async function loadHidden() {
  try {
    renderHidden(await api.hidden.list());
  } catch (error) {
    note(`Could not load hidden elements: ${error.message}`, 'bad');
  }
}

$('hidden-list').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-index]');
  if (!button) return;
  try {
    renderHidden(await api.hidden.remove(Number(button.dataset.index)));
    note('Element restored.', 'ok');
  } catch (error) {
    note(`Could not remove rule: ${error.message}`, 'bad');
  }
});

$('hidden-clear').addEventListener('click', async () => {
  if (!window.confirm('Unhide every element on every site?')) return;
  try {
    renderHidden(await api.hidden.clear());
    note('All hidden elements restored.', 'ok');
  } catch (error) {
    note(`Could not clear rules: ${error.message}`, 'bad');
  }
});

$('adblock-reset').addEventListener('click', async () => {
  try {
    renderAdblock(await api.adblock.reset());
    note('Ad block counters reset.', 'ok');
  } catch (error) {
    note(`Could not reset counters: ${error.message}`, 'bad');
  }
});

$('zoom').addEventListener('input', updateZoomLabel);
$('zoom-reset').addEventListener('click', () => {
  $('zoom').value = '0';
  updateZoomLabel();
});

$('save').addEventListener('click', async () => {
  try {
    await api.settings.set(collect());
    note('Saved. Ad block changes reload open tabs; the rest applies immediately.', 'ok');
    const snapshot = await api.settings.get();
    data = snapshot;
    $('epoch').textContent = `sync epoch ${Number(snapshot.settings.sync?.epoch) || 0}`;
  } catch (error) {
    note(`Save failed: ${error.message}`, 'bad');
  }
});

$('choose-dir').addEventListener('click', async () => {
  try {
    const dir = await api.app.chooseDownloadDir();
    if (dir) {
      $('downloadDir').value = dir;
      note('Download folder updated.', 'ok');
    }
  } catch (error) {
    note(error.message, 'bad');
  }
});

$('open-dir').addEventListener('click', async () => {
  const target = $('downloadDir').value.trim();
  if (target) await api.app.openPath(target);
  else await api.app.openDownloads();
});

$('check-updates').addEventListener('click', async () => {
  note('Checking for updates\u2026');
  try {
    const result = await api.app.checkUpdates();
    if (result?.message) note(result.message);
  } catch (error) {
    note(error.message, 'bad');
  }
});

$('install-update').addEventListener('click', () => api.app.installUpdate());

$('sync-now').addEventListener('click', async () => {
  $('sync-status').textContent = 'Checking manifest\u2026';
  try {
    const result = await api.app.syncNow();
    $('sync-status').textContent = result?.message || 'Done.';
    note(result?.message || 'Sync complete.', result?.state === 'error' ? 'bad' : 'ok');
    const snapshot = await api.settings.get();
    $('epoch').textContent = `sync epoch ${Number(snapshot.settings.sync?.epoch) || 0}`;
  } catch (error) {
    $('sync-status').textContent = error.message;
    note(error.message, 'bad');
  }
});

$('clear-cache').addEventListener('click', async () => {
  if (!window.confirm('Clear the HTTP cache and hard-reload every tab? Login stays intact.')) return;
  try {
    await api.app.clearCache();
    note('Cache cleared and tabs reloaded.', 'ok');
  } catch (error) {
    note(error.message, 'bad');
  }
});

$('open-data').addEventListener('click', async () => {
  if (!data?.file) return;
  const dir = data.file.replace(/[\\/][^\\/]+$/, '');
  await api.app.openPath(dir);
});

$('relaunch').addEventListener('click', () => {
  if (window.confirm('Relaunch TikTok Lyte now?')) api.app.relaunch();
});

$('reset').addEventListener('click', async () => {
  if (!window.confirm('Reset every setting to defaults? Tabs and login are preserved.')) return;
  try {
    await api.settings.reset();
    await load();
    await loadHidden();
    note('Defaults restored.', 'ok');
  } catch (error) {
    note(error.message, 'bad');
  }
});

api.onUpdater((payload) => {
  if (!payload) return;
  $('update-status').textContent = payload.message || payload.state;
  if (payload.state === 'ready') {
    $('install-update').hidden = false;
    note(payload.message, 'ok');
  } else if (payload.state === 'error') {
    note(payload.message, 'bad');
  }
});

api.onHiddenChanged(renderHidden);

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') window.close();
});

load();
loadHidden();
loadAdblock();
setInterval(loadAdblock, 2500);

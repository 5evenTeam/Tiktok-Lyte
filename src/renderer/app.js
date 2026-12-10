'use strict';

const api = window.tt;

const DESTINATIONS = [
  { id: 'foryou', label: 'For You', sub: 'The algorithmic feed' },
  { id: 'following', label: 'Following', sub: 'Creators you follow' },
  { id: 'explore', label: 'Explore', sub: 'Trends, sounds, hashtags' },
  { id: 'live', label: 'LIVE', sub: 'Live streams', accent: true },
  { id: 'upload', label: 'Upload', sub: 'Post from this machine' },
  { id: 'messages', label: 'Messages', sub: 'DMs and activity' },
  { id: 'profile', label: 'Profile', sub: 'Your account' },
  { id: 'search', label: 'Search', sub: 'Find anything' },
];

const el = (id) => document.getElementById(id);

let state = {
  tabs: [],
  activeId: null,
  miniTabId: null,
  settings: {},
  find: { open: false },
  fullscreen: false,
  updateReady: null,
};
let lastActiveId = null;
let addressOpen = false;
let findOpen = false;
let fullscreen = false;
let lastChrome = -1;
let statusTimer = null;

document.body.dataset.platform = api.platform;

/* ------------------------------------------------------------ placeholder */

function buildDestinations() {
  const host = el('destinations');
  host.replaceChildren();
  for (const entry of DESTINATIONS) {
    const button = document.createElement('button');
    button.className = 'dest';
    button.type = 'button';
    button.dataset.id = entry.id;

    const label = document.createElement('span');
    label.className = 'dest-label';
    label.textContent = entry.label;
    if (entry.accent) label.dataset.accent = 'true';

    const sub = document.createElement('span');
    sub.className = 'dest-sub';
    sub.textContent = entry.sub;

    button.append(label, sub);
    button.addEventListener('click', () => {
      if (entry.id === 'search') openAddress();
      else api.tabs.destination(entry.id);
      api.ui.focusView();
    });
    host.append(button);
  }
}

/* ------------------------------------------------------------------ tabs */

function renderTabs() {
  const strip = el('tabstrip');
  const activeId = state.activeId;
  strip.replaceChildren();

  for (const tab of state.tabs) {
    const node = document.createElement('div');
    node.className = `tab${tab.active ? ' active' : ''}${tab.loading ? ' loading' : ''}`;
    node.dataset.id = tab.id;
    node.setAttribute('role', 'tab');
    node.setAttribute('aria-selected', tab.active ? 'true' : 'false');
    node.title = `${tab.title || 'TikTok'}${tab.url ? `\n${tab.url}` : ''}`;

    const fav = document.createElement('span');
    fav.className = 'fav';
    if (tab.favicon && /^https:/i.test(tab.favicon)) {
      const image = document.createElement('img');
      image.src = tab.favicon;
      image.alt = '';
      image.referrerPolicy = 'no-referrer';
      image.addEventListener('error', () => image.remove());
      fav.append(image);
    }

    const title = document.createElement('span');
    title.className = 'tab-title';
    title.textContent = tab.title || 'TikTok';

    node.append(fav, title);

    if (tab.unread > 0) {
      const unread = document.createElement('span');
      unread.className = 'tab-unread';
      unread.textContent = tab.unread > 99 ? '99+' : String(tab.unread);
      node.append(unread);
    }

    const close = document.createElement('button');
    close.className = 'tab-close';
    close.type = 'button';
    close.textContent = '\u00d7';
    close.title = 'Close tab (Ctrl+W)';
    close.addEventListener('click', (event) => {
      event.stopPropagation();
      api.tabs.close(tab.id);
    });
    node.append(close);

    node.addEventListener('click', () => {
      api.tabs.activate(tab.id);
      api.ui.focusView();
    });
    node.addEventListener('auxclick', (event) => {
      if (event.button === 1) {
        event.preventDefault();
        api.tabs.close(tab.id);
      }
    });

    strip.append(node);
  }

  if (activeId !== lastActiveId) {
    lastActiveId = activeId;
    const active = strip.querySelector('.tab.active');
    if (active) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

/* ---------------------------------------------------------------- render */

function render() {
  renderTabs();

  const active = state.tabs.find((tab) => tab.active) || null;
  const wantFullscreen = Boolean(state.fullscreen) || Boolean(active?.htmlFullscreen);
  if (wantFullscreen !== fullscreen) {
    fullscreen = wantFullscreen;
    applyChrome();
  }

  const miniActive = Boolean(state.miniTabId) && state.miniTabId === state.activeId;
  const hasTabs = state.tabs.length > 0;
  const showPlaceholder = !hasTabs || miniActive;

  document.body.classList.toggle('has-tabs', hasTabs && !miniActive);
  el('placeholder').hidden = !showPlaceholder;
  el('welcome').hidden = hasTabs;
  el('mini-note').hidden = !miniActive;

  el('back').disabled = !active || !active.canBack;
  el('forward').disabled = !active || !active.canForward;
  el('mini').classList.toggle('active', Boolean(state.miniTabId));
  el('reload').title = active?.loading ? 'Stop loading' : 'Reload (Ctrl+R) / hard reload (Ctrl+Shift+R)';

  document.title = active ? `${active.title || 'TikTok'} \u2014 TikTok Desktop` : 'TikTok Desktop';

  if (addressOpen) {
    el('tabs-wrap').classList.add('address-open');
    el('address').hidden = false;
  } else {
    el('tabs-wrap').classList.remove('address-open');
    el('address').hidden = true;
  }
}

/* --------------------------------------------------------------- address */

function openAddress() {
  const active = state.tabs.find((tab) => tab.active);
  const input = el('address-input');
  input.value = active?.url && !active.url.startsWith('about:') ? active.url : '';
  addressOpen = true;
  el('tabs-wrap').classList.add('address-open');
  el('address').hidden = false;
  requestAnimationFrame(() => {
    input.focus();
    input.select();
  });
}

function closeAddress(refocus = true) {
  addressOpen = false;
  el('address').hidden = true;
  el('tabs-wrap').classList.remove('address-open');
  if (refocus) api.ui.focusView();
}

function submitAddress() {
  const value = el('address-input').value.trim();
  if (!value) {
    closeAddress();
    return;
  }
  if (state.activeId) api.tabs.navigate(state.activeId, value);
  else api.tabs.create(value);
  closeAddress(false);
  api.ui.focusView();
}

/* ------------------------------------------------------------------ find */

function applyChrome() {
  const height = (fullscreen ? 0 : 46) + (findOpen ? 40 : 0);
  if (height !== lastChrome) {
    lastChrome = height;
    api.ui.chromeHeight(height);
  }
  el('findbar').hidden = !findOpen;
  document.body.classList.toggle('fullscreen', fullscreen);
}

function showFind() {
  findOpen = true;
  el('findbar').hidden = false;
  applyChrome();
  const input = el('find-input');
  requestAnimationFrame(() => {
    input.focus();
    input.select();
    if (input.value.trim()) api.ui.openFind(input.value.trim());
  });
}

function hideFindUI() {
  findOpen = false;
  el('findbar').hidden = true;
  el('find-count').textContent = '0/0';
  applyChrome();
}

function closeFind() {
  hideFindUI();
  api.ui.stopFind();
  api.ui.focusView();
}

/* ---------------------------------------------------------------- status */

function showStatus(payload) {
  const node = el('status');
  clearTimeout(statusTimer);
  if (!payload || !payload.text) {
    node.hidden = true;
    return;
  }

  node.hidden = false;
  el('status-text').textContent = payload.text;

  const action = el('status-action');
  const spec = payload.action;
  if (spec) {
    action.hidden = false;
    action.textContent = typeof spec === 'string' ? 'Restart now' : spec.label || 'Open';
    action.onclick = () => {
      if (spec === 'install') api.app.installUpdate();
      else if (spec?.path) api.app.openPath(spec.path);
    };
  } else {
    action.hidden = true;
    action.onclick = null;
  }

  const pct = typeof payload.progress === 'number' ? Math.max(0, Math.min(1, payload.progress)) : null;
  node.style.setProperty('--progress', pct === null ? '0%' : `${Math.round(pct * 100)}%`);

  const ttl = payload.timeout ?? (pct === null ? 4200 : 0);
  if (ttl > 0) {
    statusTimer = setTimeout(() => {
      node.hidden = true;
    }, ttl);
  }
}

/* ----------------------------------------------------------------- wiring */

el('newtab').addEventListener('click', () => api.ui.menuNewTab());
el('menu').addEventListener('click', () => api.ui.menuApp());
el('mini').addEventListener('click', () => api.mini.toggle());
el('mini-return').addEventListener('click', () => api.mini.close());

el('back').addEventListener('click', () => {
  api.tabs.back(state.activeId);
  api.ui.focusView();
});
el('forward').addEventListener('click', () => {
  api.tabs.forward(state.activeId);
  api.ui.focusView();
});
el('reload').addEventListener('click', () => {
  const active = state.tabs.find((tab) => tab.active);
  if (active?.loading) api.tabs.stop(state.activeId);
  else api.tabs.reload(state.activeId, false);
  api.ui.focusView();
});
el('reload').addEventListener('contextmenu', (event) => {
  event.preventDefault();
  api.tabs.reload(state.activeId, true);
});

el('address-go').addEventListener('click', submitAddress);
el('address-input').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    submitAddress();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeAddress();
  }
});

el('find-input').addEventListener('input', () => {
  clearTimeout(el('find-input')._timer);
  const text = el('find-input').value;
  if (!text) {
    el('find-count').textContent = '0/0';
    api.ui.stopFind();
    return;
  }
  el('find-input')._timer = setTimeout(() => api.ui.openFind(text), 140);
});

el('find-input').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    api.ui.nextFind(!event.shiftKey);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    closeFind();
  }
});

el('find-prev').addEventListener('click', () => api.ui.nextFind(false));
el('find-next').addEventListener('click', () => api.ui.nextFind(true));
el('find-close').addEventListener('click', closeFind);

el('tabstrip').addEventListener('wheel', (event) => {
  if (event.deltaY === 0) return;
  event.currentTarget.scrollLeft += event.deltaY;
}, { passive: true });

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (addressOpen) {
      event.preventDefault();
      closeAddress();
    } else if (findOpen) {
      event.preventDefault();
      closeFind();
    }
  }
});

api.onState((next) => {
  if (!next) return;
  state = { ...state, ...next };
  render();
});

api.onStatus(showStatus);
api.onFullscreen((value) => {
  state.fullscreen = Boolean(value);
  render();
});
api.onFocusAddress(() => openAddress());
api.onFindOpen(() => showFind());
api.onFindClose(() => hideFindUI());
api.onFindResult((result) => {
  if (!result) return;
  el('find-count').textContent = `${result.active || 0}/${result.matches || 0}`;
});
api.onUpdater((payload) => {
  if (!payload) return;
  if (payload.state === 'ready') {
    state.updateReady = payload.version || true;
    showStatus({ text: payload.message, action: 'install', timeout: 12000 });
  } else if (payload.state === 'error') {
    showStatus({ text: payload.message, timeout: 5000 });
  }
});

buildDestinations();
applyChrome();
render();

api.state().then((initial) => {
  if (!initial) return;
  state = { ...state, ...initial };
  render();
}).catch(() => {});

'use strict';

// Ad and tracker filtering for TikTok Lyte.
//
// Two layers:
//   1. session.webRequest blocks ad/tracking hosts and TikTok's own ad API paths
//      before the request leaves the process.
//   2. A page-world hook (injected by the tab preload at document-start) removes
//      sponsored entries from item-list JSON replies and sweeps feed cards that
//      still render an ad label. Main-world injection is required because the
//      page's fetch/XHR run there; contextIsolation keeps it away from Node.
//
// The JSON scrubbing is deliberately data-shape based, never selector based:
// TikTok changes class names constantly, but the item payload keeps isAd/adInfo.

const { isTikTokSiteUrl } = require('./util');

const MAX_REPORT = 500;

// Ad exchanges, marketing pixels and TikTok's own telemetry endpoints. None of
// these serve the watch page, login or player. Facebook's SDK host is *not*
// here because some regions offer Facebook sign-in.
const AD_HOSTS = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'adservice.google.com',
  'amazon-adsystem.com',
  'adnxs.com',
  'adsrvr.org',
  'criteo.com',
  'criteo.net',
  'taboola.com',
  'outbrain.com',
  'moatads.com',
  'scorecardresearch.com',
  'quantserve.com',
  'quantcount.com',
  'rubiconproject.com',
  'pubmatic.com',
  'casalemedia.com',
  'openx.net',
  'smartadserver.com',
  'teads.tv',
  'tremorhub.com',
  '3lift.com',
  'indexexchange.com',
  'adsafeprotected.com',
  'doubleverify.com',
  'google-analytics.com',
  'googletagmanager.com',
  'analytics.tiktok.com',
  'business-api.tiktok.com',
  'ads.tiktok.com',
  'ads-api.tiktok.com',
  'mcs.zijieapi.com',
  'mon.tiktokv.com',
  'log.tiktokv.com',
  'mon-va.tiktokv.com',
  'log-va.tiktokv.com',
  'mon.tiktokv.us',
  'log.tiktokv.us',
  'app-measurement.com',
  'appsflyer.com',
  'adjust.com',
  'kochava.com',
  'singular.net',
];

// Path segments that only make sense for ad delivery. Applied to every host;
// tabs only ever load TikTok and auth pages, so this cannot catch a normal
// website's documentation path.
const GENERIC_AD_PATH = /(?:^|\/)(?:pagead|gampad|adsbygoogle|adserver|adservice|advert|advertising|prebid|openrtb|vast|vmap)(?:\/|$|\.)/i;

// TikTok web API endpoints for promoted inventory. The web client still calls
// these for reporting and fill; the feed item list itself carries ads inline,
// which is what the JSON hook strips.
const TIKTOK_AD_PATH = /^\/api\/(?:v\d+\/)?(?:ad|ads|advert|adverts|advertising|promotion|promotions|promoted|sponsor|sponsored)(?:\/|$)/i;

const LABEL_WORDS = /^(?:sponsored|promoted|advertisement|ad|paid partnership|sponsored post|promoted post)$/i;

function hostMatches(host, entries) {
  return entries.some((entry) => host === entry || host.endsWith(`.${entry}`));
}

function parseUrl(raw) {
  try {
    return new URL(String(raw));
  } catch {
    return null;
  }
}

// Returns a short category string when the request should be cancelled.
function matchRequest(rawUrl, resourceType = '') {
  if (resourceType === 'mainFrame') return null;
  const parsed = parseUrl(rawUrl);
  if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) return null;

  const host = parsed.hostname.toLowerCase();
  if (hostMatches(host, AD_HOSTS)) return 'ad-host';
  if (GENERIC_AD_PATH.test(parsed.pathname)) return 'ad-path';

  if (hostMatches(host, ['tiktok.com'])) {
    if (TIKTOK_AD_PATH.test(parsed.pathname)) return 'tiktok-ad-api';
  }

  return null;
}

function isAdRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;

  const flags = [
    'isAd',
    'is_ad',
    'isAds',
    'is_ads',
    'isAdItem',
    'is_ad_item',
    'isPromoted',
    'is_promoted',
    'isSponsored',
    'is_sponsored',
    'isCommerceAd',
    'is_commerce_ad',
    'isEcomAd',
    'is_ecom_ad',
    'isLiveAd',
    'is_live_ad',
    'isPgcAd',
    'is_pgc_ad',
  ];
  for (const key of flags) {
    if (value[key] === true || value[key] === 1) return true;
  }

  const metadata = [
    'adInfo',
    'ad_info',
    'adItem',
    'ad_item',
    'adData',
    'ad_data',
    'promotionInfo',
    'promotion_info',
    'sponsorInfo',
    'sponsor_info',
  ];
  for (const key of metadata) {
    const nested = value[key];
    if (nested && typeof nested === 'object' && Object.keys(nested).length > 0) return true;
  }

  if (typeof value.itemType === 'string' && /^(?:ad|promoted|sponsored)$/i.test(value.itemType)) return true;
  if (typeof value.type === 'string' && /^(?:ad|promoted|sponsored)$/i.test(value.type)) return true;

  return false;
}

// Removes promoted records from every array in a parsed JSON payload. Returns
// the number of removed records. The function is stringified into the page;
// keep it self-contained and free of Node/Electron references.
function scrubAds(root) {
  let removed = 0;
  const seen = new Set();

  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (seen.has(node)) return;
    seen.add(node);

    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i -= 1) {
        if (isAdRecord(node[i])) {
          node.splice(i, 1);
          removed += 1;
        }
      }
      for (const entry of node) visit(entry);
      return;
    }

    for (const key of Object.keys(node)) visit(node[key]);
  };

  visit(root);
  return removed;
}

// The main-world half. It is serialized with Function#toString and evaluated
// at document-start, so it must not close over anything outside its parameter
// list.
function installAdblock(scrub) {
  'use strict';

  if (window.__ttAdblockInstalled) return;
  window.__ttAdblockInstalled = true;

  const report = (kind, count) => {
    try {
      if (typeof window.__ttAdblockReport === 'function') window.__ttAdblockReport(kind, count);
    } catch {}
  };

  const shouldScrub = (raw) => {
    try {
      const parsed = new URL(String(raw), location.href);
      return parsed.origin === location.origin && /^\/api\/(?:v\d+\/)?(?:recommend|related|search|challenge|music|user|post|share)\//i.test(parsed.pathname);
    } catch {
      return false;
    }
  };

  const scrubText = (text) => {
    if (typeof text !== 'string' || text.length < 16 || text.length > 8 * 1024 * 1024) {
      return { text, removed: 0 };
    }
    if (!/"(?:isAd|is_ad|isAds|is_ads|isAdItem|is_ad_item|isPromoted|is_promoted|isSponsored|is_sponsored|adInfo|ad_info|adItem|ad_item|adData|ad_data|promotionInfo|promotion_info|sponsorInfo|sponsor_info)"\s*:/i.test(text)) {
      return { text, removed: 0 };
    }
    try {
      const data = JSON.parse(text);
      const removed = scrub(data);
      if (!removed) return { text, removed: 0 };
      return { text: JSON.stringify(data), removed };
    } catch {
      return { text, removed: 0 };
    }
  };

  if (typeof window.fetch === 'function') {
    const nativeFetch = window.fetch;
    window.fetch = function patchedFetch(...args) {
      const input = args[0];
      const url = typeof input === 'string' ? input : input && typeof input.url === 'string' ? input.url : '';
      const pending = nativeFetch.apply(this, args);
      if (!url || !shouldScrub(url)) return pending;

      return pending.then((response) => {
        try {
          const contentType = response.headers.get('content-type') || '';
          if (!/json/i.test(contentType) || response.body === null) return response;
          return response.clone().text().then((text) => {
            const result = scrubText(text);
            if (!result.removed) return response;
            report('feed', result.removed);
            const headers = new Headers(response.headers);
            headers.delete('content-length');
            const cooked = new Response(result.text, {
              status: response.status,
              statusText: response.statusText,
              headers,
            });
            try {
              Object.defineProperty(cooked, 'url', { value: response.url });
            } catch {}
            return cooked;
          });
        } catch {
          return response;
        }
      });
    };
  }

  if (typeof window.XMLHttpRequest === 'function') {
    const NativeXHR = window.XMLHttpRequest;
    const urls = new WeakMap();
    const cleaned = new WeakMap();
    const nativeOpen = NativeXHR.prototype.open;
    const nativeSend = NativeXHR.prototype.send;
    const textDescriptor = Object.getOwnPropertyDescriptor(NativeXHR.prototype, 'responseText');
    const responseDescriptor = Object.getOwnPropertyDescriptor(NativeXHR.prototype, 'response');

    NativeXHR.prototype.open = function patchedOpen(method, url, ...rest) {
      try {
        urls.set(this, String(url));
      } catch {}
      return nativeOpen.call(this, method, url, ...rest);
    };

    NativeXHR.prototype.send = function patchedSend(...args) {
      const xhr = this;
      const url = urls.get(xhr) || '';
      if (url && shouldScrub(url)) {
        xhr.addEventListener(
          'readystatechange',
          () => {
            if (xhr.readyState !== 4) return;
            try {
              const type = xhr.responseType;
              if (type === '' || type === 'text') {
                const result = scrubText(xhr.responseText);
                if (result.removed) {
                  cleaned.set(xhr, result.text);
                  report('feed', result.removed);
                }
              } else if (type === 'json') {
                const data = xhr.response;
                if (data && typeof data === 'object') {
                  const removed = scrub(data);
                  if (removed) report('feed', removed);
                }
              }
            } catch {}
          },
          true,
        );

        try {
          if (textDescriptor && textDescriptor.get) {
            Object.defineProperty(xhr, 'responseText', {
              configurable: true,
              get() {
                const value = cleaned.get(xhr);
                if (value !== undefined) return value;
                try {
                  return textDescriptor.get.call(xhr);
                } catch {
                  return '';
                }
              },
            });
          }
          if (responseDescriptor && responseDescriptor.get) {
            Object.defineProperty(xhr, 'response', {
              configurable: true,
              get() {
                const value = cleaned.get(xhr);
                if (value !== undefined) return value;
                return responseDescriptor.get.call(xhr);
              },
            });
          }
        } catch {}
      }
      return nativeSend.apply(xhr, args);
    };
  }

  if (!/(^|\.)tiktok\.com$/i.test(location.hostname)) return;

  const CARD_SELECTOR = [
    '[data-e2e="recommend-list-item-container"]',
    '[data-e2e="search-card-container"]',
    '[data-e2e="user-post-item"]',
    '[data-e2e="video-card"]',
    'article[data-e2e]',
    'div[class*="DivItemContainer"]',
    'div[class*="DivVideoCard"]',
  ].join(',');

  const LABEL_SELECTOR = [
    '[data-e2e$="-ad"]',
    '[data-e2e*="ad-"]',
    '[data-e2e*="-ad-"]',
    '[data-e2e*="ads-"]',
    '[data-e2e*="promoted"]',
    '[data-e2e*="sponsor"]',
    '[class*="AdLabel"]',
    '[class*="ad-label"]',
    '[class*="Sponsored"]',
    '[class*="sponsored"]',
    '[aria-label*="Sponsored" i]',
  ].join(',');

  const hidden = new WeakSet();

  const hideCard = (card) => {
    if (!card || hidden.has(card)) return false;
    hidden.add(card);
    card.style.setProperty('display', 'none', 'important');
    return true;
  };

  const cardOf = (node) => {
    try {
      return node.closest(CARD_SELECTOR);
    } catch {
      return null;
    }
  };

  const isLabel = (node) => {
    if (!node || node.children.length > 0) return false;
    const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
    return text.length > 0 && text.length <= 24 && LABEL_WORDS.test(text);
  };

  const sweep = () => {
    let removed = 0;
    for (const marker of document.querySelectorAll(LABEL_SELECTOR)) {
      if (hideCard(cardOf(marker))) removed += 1;
    }
    for (const card of document.querySelectorAll(CARD_SELECTOR)) {
      if (hidden.has(card)) continue;
      let labelled = false;
      for (const node of card.querySelectorAll('span, p, strong, div')) {
        if (isLabel(node)) {
          labelled = true;
          break;
        }
      }
      if (labelled && hideCard(card)) removed += 1;
    }
    if (removed) report('cards', removed);
  };

  let timer = null;
  const schedule = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      sweep();
    }, 250);
  };

  const startDom = () => {
    if (!document.documentElement) return;
    sweep();
    try {
      new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
    } catch {}
    setTimeout(schedule, 1000);
    setTimeout(schedule, 3000);
    setTimeout(schedule, 8000);
  };

  if (document.documentElement) startDom();
  else document.addEventListener('DOMContentLoaded', startDom, { once: true });
}

function buildPageScript() {
  // Concatenation, not a template literal: the function sources contain
  // backticks after serialization and must not terminate the wrapper.
  // isAdRecord and LABEL_WORDS are lexical in the serialized functions, so
  // define them in the same wrapper scope.
  return (
    '(function(){ const isAdRecord = ' +
    isAdRecord.toString() +
    '; const LABEL_WORDS = ' +
    LABEL_WORDS.toString() +
    '; const scrubAds = ' +
    scrubAds.toString() +
    '; (' +
    installAdblock.toString() +
    ')(scrubAds); })();'
  );
}

// Cosmetic rules are inserted by the main process, so they are not subject to
// the page's style-src policy. Label matching in the page hook catches cards
// that carry no stable ad attribute.
const COSMETIC_CSS = `
[data-e2e="ad-banner"],
[data-e2e="ad-card"],
[data-e2e="ad-container"],
[data-e2e="ads-container"],
[data-e2e="sidebar-ad"],
[data-e2e="in-feed-ad"],
[data-e2e="search-ad-card"],
[data-e2e="promoted-video"],
[data-e2e="promoted-search-card"],
[data-e2e="video-card-ad-label"],
[class*="DivAdBanner"],
[class*="DivAdContainer"],
[class*="DivAdWrapper"],
[class*="DivAds"],
[class*="AdBanner"],
[class*="AdContainer"],
[class*="ad-banner"],
[class*="ad-container"],
[class*="ads-container"],
[class*="sponsored-post"],
[class*="SponsoredPost"],
[aria-label*="Sponsored" i],
iframe[src*="doubleclick.net"],
iframe[src*="googlesyndication.com"],
iframe[src*="googleadservices.com"],
iframe[src*="amazon-adsystem.com"] {
  display: none !important;
}
`;

class AdBlocker {
  constructor({ settings }) {
    this.settings = settings;
    this.enabled = settings.get().adblock !== false;
    this.attached = false;
    this.network = 0;
    this.feed = 0;
    this.cards = 0;
    this.byCategory = {};
  }

  attach(ses) {
    if (this.attached || !ses || !ses.webRequest) return;
    this.attached = true;
    ses.webRequest.onBeforeRequest({ urls: ['*://*/*'] }, (details, callback) => {
      if (!this.enabled) {
        callback({});
        return;
      }
      const category = matchRequest(details.url, details.resourceType);
      if (!category) {
        callback({});
        return;
      }
      this.network += 1;
      this.byCategory[category] = (this.byCategory[category] || 0) + 1;
      callback({ cancel: true });
    });
  }

  configForPreload() {
    if (!this.enabled) return { enabled: false, script: '' };
    return { enabled: true, script: buildPageScript() };
  }

  setEnabled(value) {
    const next = value !== false;
    if (this.enabled === next) return false;
    this.enabled = next;
    return true;
  }

  addRemoved(kind, count) {
    const amount = Math.floor(Number(count));
    if (!Number.isFinite(amount) || amount <= 0) return;
    const bounded = Math.min(amount, MAX_REPORT);
    if (kind === 'feed') this.feed += bounded;
    else if (kind === 'cards') this.cards += bounded;
  }

  applyCosmetic(webContents) {
    if (!this.enabled || !webContents || webContents.isDestroyed()) return;
    let url = '';
    try {
      url = webContents.getURL();
    } catch {
      return;
    }
    if (!isTikTokSiteUrl(url)) return;
    webContents.insertCSS(COSMETIC_CSS, { cssOrigin: 'user' }).catch(() => {});
  }

  stats() {
    return {
      enabled: this.enabled,
      network: this.network,
      feed: this.feed,
      cards: this.cards,
      total: this.network + this.feed + this.cards,
      byCategory: { ...this.byCategory },
    };
  }

  resetStats() {
    this.network = 0;
    this.feed = 0;
    this.cards = 0;
    this.byCategory = {};
  }
}

function selftest() {
  const cases = [
    ['https://googleads.g.doubleclick.net/pagead/id', 'script', true],
    ['https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js', 'script', true],
    ['https://analytics.tiktok.com/i18n/pixel/events.js', 'script', true],
    ['https://www.tiktok.com/api/v1/ad/report/', 'xhr', true],
    ['https://www.tiktok.com/api/v1/promotion/list/', 'xhr', true],
    ['https://www.tiktok.com/api/recommend/item_list/?aid=1988', 'xhr', false],
    ['https://www.tiktok.com/api/v1/user/detail/?uniqueId=ad', 'xhr', false],
    ['https://www.tiktok.com/passport/web/login/', 'xhr', false],
    ['https://www.tiktok.com/@ad/video/7300000000000000000', 'mainFrame', false],
    ['https://www.tiktok.com/@ad', 'mainFrame', false],
    ['https://www.tiktok.com/api/comment/list/?aweme_id=1', 'xhr', false],
  ];

  for (const [url, type, blocked] of cases) {
    const actual = Boolean(matchRequest(url, type));
    if (actual !== blocked) {
      throw new Error(`adblock matcher: ${url} expected blocked=${blocked} got ${actual}`);
    }
  }

  const payload = {
    itemList: [
      { id: 'organic-1' },
      { id: 'ad-1', isAd: true },
      { id: 'ad-2', adInfo: { id: 'campaign' } },
      { id: 'organic-2', isPromoted: false },
    ],
    nested: {
      data: [
        { id: 'organic-3' },
        { id: 'ad-3', is_ad: 1 },
      ],
    },
  };
  const removed = scrubAds(payload);
  if (removed !== 3) throw new Error(`adblock scrubber: expected 3 removals, got ${removed}`);
  if (payload.itemList.length !== 2) throw new Error('adblock scrubber: itemList was not filtered');
  if (payload.nested.data.length !== 1) throw new Error('adblock scrubber: nested list was not filtered');

  const script = buildPageScript();
  if (!script.includes('__ttAdblockReport') || !script.includes('recommend-list-item-container')) {
    throw new Error('adblock page script is missing its injection markers');
  }

  return true;
}

module.exports = {
  AdBlocker,
  COSMETIC_CSS,
  buildPageScript,
  installAdblock,
  isAdRecord,
  matchRequest,
  scrubAds,
  selftest,
};

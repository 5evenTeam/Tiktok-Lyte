'use strict';

(() => {
  const repo = '5evenTeam/tiktok-desktop';
  const fallbackTag = 'v1.0.3';
  const fallbackVersion = fallbackTag.replace(/^v/, '');
  const base = `https://github.com/${repo}/releases/download/${fallbackTag}`;
  const fallback = {
    installer: `${base}/TikTok.Lyte-${fallbackVersion}-x64.exe`,
    portable: `${base}/TikTok.Lyte-${fallbackVersion}-portable.exe`,
    'mac-arm64': `${base}/TikTok.Lyte-${fallbackVersion}-arm64.dmg`,
    'mac-x64': `${base}/TikTok.Lyte-${fallbackVersion}-x64.dmg`,
    'linux-appimage': `${base}/TikTok.Lyte-${fallbackVersion}-x64.AppImage`,
    'linux-deb': `${base}/TikTok.Lyte-${fallbackVersion}-x64.deb`,
  };

  const suffixes = {
    installer: '-x64.exe',
    portable: '-portable.exe',
    'mac-arm64': '-arm64.dmg',
    'mac-x64': '-x64.dmg',
    'linux-appimage': '-x64.AppImage',
    'linux-deb': '-x64.deb',
  };

  const apply = (urls, tag) => {
    for (const [kind, url] of Object.entries(urls)) {
      for (const node of document.querySelectorAll(`[data-download="${kind}"]`)) {
        node.href = url;
      }
    }
    if (tag) {
      for (const node of document.querySelectorAll('[data-version]')) {
        node.textContent = tag;
      }
    }
  };

  apply(fallback, fallbackTag);

  fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
  })
    .then((response) => (response.ok ? response.json() : null))
    .then((release) => {
      if (!release || !Array.isArray(release.assets)) return;
      const urls = {};
      for (const [kind, suffix] of Object.entries(suffixes)) {
        const asset = release.assets.find((item) => item.name.endsWith(suffix));
        if (asset) urls[kind] = asset.browser_download_url;
      }
      apply(urls, release.tag_name);
    })
    .catch(() => {
    });
})();

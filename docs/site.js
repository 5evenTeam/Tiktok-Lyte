'use strict';

(() => {
  const repo = '5evenTeam/tiktok-desktop';
  const fallbackTag = 'v1.0.1';
  const fallbackVersion = fallbackTag.replace(/^v/, '');
  const fallback = {
    installer: `https://github.com/${repo}/releases/download/${fallbackTag}/TikTok.Lyte-${fallbackVersion}-x64.exe`,
    portable: `https://github.com/${repo}/releases/download/${fallbackTag}/TikTok.Lyte-${fallbackVersion}-portable.exe`,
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
      const find = (suffix) => release.assets.find((asset) => asset.name.endsWith(suffix));
      const urls = {};
      const installer = find('-x64.exe');
      const portable = find('-portable.exe');
      if (installer) urls.installer = installer.browser_download_url;
      if (portable) urls.portable = portable.browser_download_url;
      apply(urls, release.tag_name);
    })
    .catch(() => {
    });
})();

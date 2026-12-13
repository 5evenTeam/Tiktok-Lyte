# TikTok Lyte

A native desktop port of TikTok for Windows, macOS and Linux. It does not re-implement
the site. It wraps the live TikTok web runtime in a hardened Electron shell with real
tabs, an always-on-top mini player, request-level ad blocking, downloads, tray
integration and two independent update channels.

**Website:** https://5eventeam.github.io/tiktok-desktop/ · **Downloads:** https://github.com/5evenTeam/tiktok-desktop/releases

The consequence: **when TikTok ships a new frontend, the app is already running it on the
next reload.** No reverse engineering, no re-porting, no waiting for the wrapper to catch
up. The sync manifest exists to push that reload across installs and flag breaking
changes.

Not affiliated with TikTok Ltd.

---

## Prebuilt downloads

Every release carries precompiled desktop builds; a toolchain is only needed to modify
the app. Grab the asset for your platform from
[Releases](https://github.com/5evenTeam/tiktok-desktop/releases/latest):

| Platform | Asset |
|---|---|
| Windows 10/11 x64 | `TikTok.Lyte-1.0.3-x64.exe` (NSIS) or `TikTok.Lyte-1.0.3-portable.exe` |
| macOS Apple silicon | `TikTok.Lyte-1.0.3-arm64.dmg` |
| macOS Intel | `TikTok.Lyte-1.0.3-x64.dmg` |
| Linux x64 | `TikTok.Lyte-1.0.3-x64.AppImage` or `TikTok.Lyte-1.0.3-x64.deb` |

macOS builds are unsigned. Right-click the app and choose **Open**, or clear the
quarantine flag:

```bash
xattr -dr com.apple.quarantine "/Applications/TikTok Lyte.app"
```

Linux AppImages need FUSE on most distributions:

```bash
chmod +x TikTok.Lyte-1.0.3-x64.AppImage
./TikTok.Lyte-1.0.3-x64.AppImage
# No FUSE:
./TikTok.Lyte-1.0.3-x64.AppImage --appimage-extract-and-run
```

Debian/Ubuntu:

```bash
sudo apt install ./TikTok.Lyte-1.0.3-x64.deb
```

The update channel publishes `latest.yml`, `latest-linux.yml` and `latest-mac.yml` beside
the artifacts, so installed Windows, AppImage/deb and macOS builds all see the same
version.

---

## Features

| Area | What you get |
|---|---|
| Tabs | Real tabs with favicons, titles, unread counts, drag-free close, middle-click close, session restore |
| Session | Persistent `persist:tiktok` partition — login, cookies and localStorage survive restarts |
| Navigation | Back / forward / reload / stop, hard reload, omnibox (`Ctrl+L`) that accepts URLs or search text |
| Fullscreen | Window fullscreen (`F11`) and site-driven fullscreen both hide the shell chrome and fill the screen |
| Mini player | Reparents the live `WebContentsView` into a small always-on-top window. Same video, same scroll position, no reload. Optional compact CSS strips site chrome |
| Page cleanup | Right-click any element → **Hide this element**. Rules are scoped per site, reapplied on every load, and listed in Settings with per-rule undo. The top-bar **Get App** button is stripped by default |
| Ad blocking | Cancels ad/tracker requests, strips promoted records from feed JSON before render, and hides cards that still carry an ad label. On by default; Settings shows per-session counters |
| Downloads | `Ctrl+Shift+D` saves the current video through the session jar with a TikTok referer; native downloads land in `Downloads/TikTok Lyte`; progress in toolbar and taskbar |
| Find | `Ctrl+F` page search with match counter, next/previous, `Esc` to close |
| Tray | Show/hide, mute, mini player, always-on-top, launch at login, settings, update check, quit |
| Badge | Unread count parsed from tab titles, shown on the taskbar overlay and in the tab strip |
| Media keys | Play/pause and next/previous where the OS exposes them |
| Shortcuts | Full keyboard map, works while the TikTok page has focus |
| Updates | `electron-updater` from GitHub Releases for the shell, remote `compat.json` epoch for upstream sync |
| Deep links | `tiktok-lyte://open?url=...`, single-instance aware |
| Platform | Windows 11, macOS (dmg/zip), Linux (AppImage/deb) |

---

## Run

```bash
npm install
npm start
```

If npm 12 blocks Electron's postinstall, fetch the binary once:

```bash
node node_modules/electron/install.js
```

`npm run smoke` launches a hidden window with a local tab, exercises the preload
bridge, tab state, the settings window and the mini player reparent/restore path, then
exits 0. Use it in CI. It needs an interactive desktop session.

`npm run diag` (or `npm start -- --diag`) writes a load/layout log to
`%TEMP%\tiktok-lyte-debug.log` (or `/tmp/...`).

Requires Node 20+ and a machine with a desktop session. On Windows, first launch triggers
a firewall prompt because Chromium opens its own sockets — allow it.

---

## Build

```bash
npm run dist          # NSIS installer + portable exe, x64
npm run dist:win      # configured targets: x64 + arm64 NSIS, x64 portable
npm run dist:mac
npm run dist:linux
```

Artifacts land in `release/`:

```
TikTok.Lyte-1.0.3-x64.exe           NSIS installer
TikTok.Lyte-1.0.3-portable.exe      portable single-file exe
latest.yml                          electron-updater feed metadata
TikTok.Lyte-1.0.3-x64.exe.blockmap  differential update map

TikTok.Lyte-1.0.3-arm64.dmg         macOS Apple silicon
TikTok.Lyte-1.0.3-x64.dmg           macOS Intel
TikTok.Lyte-1.0.3-arm64.zip         macOS update archive
TikTok.Lyte-1.0.3-x64.zip           macOS update archive
latest-mac.yml                      macOS updater feed metadata

TikTok.Lyte-1.0.3-x64.AppImage      Linux AppImage
TikTok.Lyte-1.0.3-x64.deb           Debian/Ubuntu package
latest-linux.yml                    Linux updater feed metadata
```

Artifact names use dots so the local build, GitHub release URLs, Pages download links
and the updater feed all resolve to the same file. Windows builds come from
`.github/workflows/release.yml`; `.github/workflows/cross-platform.yml` builds and
attaches the macOS and Linux assets, with smoke tests on both runners. Pushes and pull
requests run `.github/workflows/ci.yml`. `WINDOWS_CERTIFICATE` and
`WINDOWS_CERTIFICATE_PASSWORD` repository secrets enable Authenticode signing without
changing the build command.

Icons are generated from `scripts/make-icon.mjs` (`npm run icon`) into `src/assets/`
and `build/`.

Windows note: electron-builder needs permission to create symlinks while extracting its
code-signing tools. If the build fails with `Cannot create symbolic link`, enable Developer
Mode or run the shell as administrator once. Unsigned installers trigger SmartScreen until
you sign them.

Runtime assets are under `src/assets/`, so they are packaged by the `files` glob. `build/`
only holds installer icons.

---

## Keyboard map

| Keys | Action |
|---|---|
| `Ctrl+T` | New tab menu |
| `Ctrl+Shift+T` | Reopen last closed tab |
| `Ctrl+W` | Close tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Cycle tabs |
| `Ctrl+1` … `Ctrl+9` | Jump to tab |
| `Ctrl+L` | Address bar |
| `Ctrl+R` / `F5` | Reload |
| `Ctrl+Shift+R` | Hard reload (bypass cache) |
| `Ctrl+F` | Find in page |
| `Ctrl+Shift+M` | Mini player |
| `Ctrl+Shift+D` | Save current video |
| `Ctrl+,` | Settings |
| `Ctrl+0` / `Ctrl+=` / `Ctrl+-` | Reset / in / out zoom |
| `Alt+Left` / `Alt+Right` | Back / forward |
| `F11` | Fullscreen |
| `F12` / `Ctrl+Shift+I` | DevTools |
| `Ctrl+Alt+T` | Global show/hide (configurable in settings) |

The reload button turns into a stop button while a page is loading. Site-driven
fullscreen (the player's own control) hides the toolbar the same way `F11` does.

---

## Page cleanup

Right-click any button, banner or panel on a tiktok.com page and choose
**Hide this element**. The shell derives a stable selector (preferring `data-e2e`
hooks, ids and aria labels), scopes it to that origin, and re-injects it on every
load. Settings → Page cleanup lists every rule with a Remove button and a Clear all
action; removing a rule unhides the element immediately.

The top-bar **Get App** button is removed automatically on every TikTok page,
including re-renders during hydration. It has no stable id, so the shell matches its
visible label inside the action bar and hides the tooltip wrapper.

---

## Ad blocking

Ad blocking is on by default and runs in two layers:

- **Request layer.** `src/main/adblock.js` registers `webRequest.onBeforeRequest` on
  the `persist:tiktok` session. It cancels known ad exchanges, marketing pixels and
  TikTok's own ad/tracking API paths before the request leaves the process. Top-level
  navigation is never blocked.
- **Feed layer.** A sandboxed tab preload asks the main process for a generated page
  script and evaluates it in the page's main world at document-start, before TikTok's
  bundle runs. The hook wraps `fetch` and `XMLHttpRequest`; item-list replies are
  parsed, arrays are filtered for records carrying `isAd`, `adInfo`, `isPromoted` and
  related keys, and the response is re-serialized without them. The same hook sweeps
  DOM cards that still carry a sponsored/promoted label, while the main process
  inserts cosmetic CSS for stable ad containers.

Settings → Ad blocking toggles the feature and shows the current session's counters:
requests cancelled, feed records removed and cards hidden. Toggling reloads open tabs
so the page hook is installed, or skipped, from document-start. Counters reset on
relaunch; **Reset stats** clears them immediately.

The filtering is deliberately shape-based. TikTok can rename CSS classes without
breaking it; a payload change that stops carrying ad flags degrades to network and
cosmetic filtering instead of blocking the feed. As with any wrapper, TikTok can add
a new delivery path at any time. In-feed ads that arrive without ad metadata survive
until the DOM sweep sees a label.

---

## Deep links

The packaged app registers the `tiktok-lyte://` scheme (Windows HKCU, macOS
`Info.plist`, Linux desktop entry). Both forms work:

```text
tiktok-lyte://open?url=https%3A%2F%2Fwww.tiktok.com%2F%40creator
tiktok-lyte://open/https://www.tiktok.com/@creator
```

A second instance forwards its URL to the running app. Cold-start URLs are applied
after tabs restore; macOS `open-url` events that arrive before the shell is ready are
queued.

---

## Update channels

### 1. Shell updates — GitHub Releases

The app reads `latest.yml` from this repository's latest GitHub release:

```
https://github.com/5evenTeam/tiktok-desktop/releases/latest/download/
```

`electron-builder.yml` ships that URL; it is editable in Settings. `npm run dist` writes
`latest.yml`, the NSIS installer, the portable exe and the blockmap. Upload them to a
release; the app downloads in the background and installs on restart. electron-updater
verifies the SHA-512 in `latest.yml`, and GitHub serves the assets over HTTPS.

The NSIS install updates in place. The portable exe does not self-replace (the running
file is locked); ship a new portable next to the installer and let those users download it.

CI signs Windows artifacts when `WINDOWS_CERTIFICATE` and
`WINDOWS_CERTIFICATE_PASSWORD` are configured. Without a certificate the build is
unsigned and SmartScreen appears once; the release notes publish SHA-256 hashes so the
download can be checked independently.

### 2. Upstream sync — `compat.json`

TikTok changes its frontend without notice. Since the shell loads the live site, a reload
is usually enough. The manifest lets you force that across every install at once, purge
stale service workers, and require a minimum shell version when the DOM contract breaks.

The live manifest is `docs/compat.json`, served at:

```
https://5eventeam.github.io/tiktok-desktop/compat.json
```

`docs/compat.example.json` shows the shape:

```json
{
  "epoch": 7,
  "reload": true,
  "purgeServiceWorkers": false,
  "message": "TikTok shipped a new player build. Tabs reloaded.",
  "minShell": "1.0.3"
}
```

| Field | Meaning |
|---|---|
| `epoch` | Monotonic counter. Applied only when higher than the stored epoch |
| `reload` | `false` skips the cache-purge + reload, leaving the epoch bump informational |
| `purgeServiceWorkers` | Also clears service workers and cache storage. Use sparingly; login cookies survive |
| `message` | Shown in the toolbar and settings |
| `minShell` | If the running shell is older, the app warns the user to update |

Checks run at launch and every 30 minutes (configurable). ETag is honoured. Invalid JSON
or a missing URL is ignored silently; `Sync now` in Settings reports the error.

Point `sync.manifestUrl` at your own static host, or clear it to disable checks. The
manifest is parsed as data only; it cannot execute code or install files.

### Supply-chain notes

- The default update feed is this repository's GitHub release, not a personal or workspace
  domain. Repository access, release publishing and CI share one GitHub organization.
- The compat manifest can clear HTTP cache/service workers and reload tabs. It cannot run
  JavaScript, read local files or install an executable.
- Package metadata, installer metadata, LICENSE and the About dialog all identify
  `5evenTeam`; there is no separate author identity.
- Releases are built from tagged commits by `.github/workflows/release.yml`. The workflow
  runs the audit, smoke test and packaging before publishing.

---

## Architecture

```
src/
  main/
    index.js       bootstrap, window lifecycle, IPC, session policy, tray/updater wiring
    adblock.js     request matcher, feed scrubber, cosmetic CSS, page-hook generator
    tabs.js        WebContentsView tab manager, navigation, recovery, serialization
    mini.js        reparents the active view into the always-on-top window
    downloads.js   will-download handler + streamed media fetcher (referer, cookies)
    menus.js       native popup menus (above the view layer by construction)
    shortcuts.js   before-input-event key map shared by every view
    settings.js    deep-merged JSON store, atomic writes
    updater.js     electron-updater wrapper + status events
    sync.js        compat.json polling and cache purge
    tray.js        tray icon and menu
    util.js        URL policy, formatting, debounce, opt-in diagnostics
  preload/
    bridge.js      contextBridge API for shell and settings windows
    adblock.js     tab preload: installs the page hook and forwards bounded counters
    mini.js        mini window API
  renderer/
    index.html/.css/.js        custom titlebar shell, tabs, omnibox, find, empty state
    settings.html/.css/.js     settings window
    mini.html/.css/.js         mini player chrome
  assets/          generated icons
build/             installer icons
scripts/           icon generator, smoke test
```

### Why the chrome is outside the page

The window's own webContents renders the toolbar. Each tab is a `WebContentsView`
overlaying everything below 46px. Menus are native popups and settings is a separate
`BrowserWindow`, because a child view always paints above the window's HTML — that
ordering is exactly what a browser shell wants.

The mini player exploits the same model: the active view is removed from the main window
and added to the mini window's `contentView`. The page never reloads. On close it is
reparented and focused.

---

## Data and settings

| Path | Contents |
|---|---|
| `%APPDATA%\TikTok Lyte\settings.json` | All settings, tab session, update/sync config |
| `%APPDATA%\TikTok Lyte\Partitions\tiktok` | Cookies, localStorage, cache for `persist:tiktok` |
| `%USERPROFILE%\Downloads\TikTok Lyte` | Default download folder |

macOS uses `~/Library/Application Support/TikTok Lyte`, Linux `~/.config/TikTok Lyte`.

Settings applies on save: zoom, always-on-top, launch at login, media keys, background-tab
pausing, mini compact CSS, download folder, clipboard policy, update feed/interval, sync
manifest/interval. Reset-all preserves login and tabs.

---

## Security model

- `sandbox`, `contextIsolation`, `nodeIntegration: false` on every window and tab.
- Tabs use a dedicated sandboxed preload that installs the ad-block hook and exposes one
  bounded counter callback. Node, `ipcRenderer` and the filesystem are not reachable from
  the page; the shell/settings bridge is a separate preload.
- Privileged IPC handlers verify the sender's `webContents` id against a trusted set.
  The ad-block config channel returns only a boolean and the generated page script;
  removal counters are accepted only from TikTok-origin frames and clamped.
- Permissions are allowlisted (media, notifications, fullscreen, clipboard write, pointer
  lock) and restricted to TikTok or auth-provider origins; everything else is denied.
- Clipboard reads are never granted silently. The default is a native Allow once / Block
  prompt; Settings can pin the answer to Ask every time, Always allow or Always block.
- External navigation opens in the system browser. Only TikTok and auth-provider hosts stay
  in-app. `file://` top-level navigation is blocked.
- The shell carries a strict CSP; it never loads remote script. Diagnostics are opt-in.
- User agent strips the Electron token so the site receives a normal Chrome UA.

No remote code is fetched into the privileged process. The only remote data is the
electron-updater feed, the JSON sync manifest and the Pages site assets.

---

## Limits worth knowing

- **Google sign-in may refuse the embedded browser.** TikTok's email/phone login works;
  Google and Apple deliberately reject embedded user agents. Use the QR/phone flow or log
  in once, export cookies, and restore them into the partition.
- **Blob-backed videos can't be saved directly.** The downloader stores HTTP(S) MP4 URLs
  with the session cookies. Blob streams are rejected with a message.
- **Profile resolution is heuristic.** Desktop TikTok exposes the avatar link; the app
  caches the first `/@handle` it finds. If it guesses a creator, open your avatar once and
  the next attempt is correct.
- **Compact mini CSS is best-effort.** TikTok can rename its `data-e2e` attributes; the
  toggle degrades to the normal layout rather than breaking playback.
- **Ad blocking is best-effort.** The host list and feed keys are maintained against the
  live site. A new ad delivery path can appear before the filter does; the Settings
  counters show what is being caught. Toggle it off if a page behaves badly.
- **The sync manifest is a reload lever, not a compatibility layer.** If TikTok changes
  its login or player contract in a way the shell itself breaks, ship a shell update and
  set `minShell`.
- Windows builds are unsigned until the release workflow receives a code-signing
  certificate. SmartScreen shows once; the source and SHA-256 hashes are published for
  independent verification.

---

## License

MIT. TikTok is a trademark of its owner; this project ships no TikTok code.

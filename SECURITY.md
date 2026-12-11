# Security

## Reporting a vulnerability

Use the repository's private vulnerability reporting form:

https://github.com/5evenTeam/tiktok-desktop/security/advisories/new

Do not open a public issue for a vulnerability that affects installed users. Include the
version, operating system, reproduction steps and whether the issue is in the Electron
shell, the update channel, the compatibility manifest or the packaged runtime. Reports are
acknowledged in the advisory thread.

## Trust model

TikTok Lyte is a shell around the live TikTok web runtime. The TikTok page is untrusted
remote content. The shell, settings window and mini-player window are local content. The
page has no preload, no Node integration and no IPC bridge. Only local windows receive the
`window.tt` bridge, and every IPC handler checks the sender against a trusted webContents
allowlist.

The application does not ship or fetch JavaScript from the update feed or the
compatibility manifest. Those channels carry installer metadata and JSON data only.

## Update channel

The default feed is:

```
https://github.com/5evenTeam/tiktok-desktop/releases/latest/download/
```

`electron-updater` fetches `latest.yml`, verifies the SHA-512 of the installer and blockmap,
downloads over HTTPS and installs on restart. Portable builds do not self-replace; they
update by downloading the current portable exe. The feed and interval are visible and
editable in Settings. The default is owned by the same GitHub organization that publishes
the source and the releases; there is no separate personal or workspace update host.

Windows Authenticode signing is configured in `.github/workflows/release.yml` through the
`WINDOWS_CERTIFICATE` and `WINDOWS_CERTIFICATE_PASSWORD` repository secrets. A build
without those secrets is unsigned and triggers SmartScreen once. Release notes publish
SHA-256 hashes so a download can be checked independently of SmartScreen.

## Compatibility manifest

The live manifest is:

```
https://5eventeam.github.io/tiktok-desktop/compat.json
```

It is fetched as data, validated as JSON and applied by `src/main/sync.js`. It can:

- require a minimum shell version;
- clear HTTP cache and service workers;
- hard-reload open tabs;
- show a message.

It cannot execute code, read local files, change permissions or install an executable.
Checks run at launch and every 30 minutes by default. The URL and interval are editable in
Settings.

## Permissions

The session allowlist covers media, notifications, fullscreen, clipboard writes, pointer
lock and keyboard lock. Requests are restricted to TikTok hosts and the supported
auth-provider hosts. Everything else is denied.

Clipboard reads are not in the automatic allowlist. The default policy is `ask`: a native
dialog shows the requesting origin with **Allow once** and **Block** choices. Checking
**Remember this choice for every site** stores `allow` or `block`; Settings also exposes
**Ask every time**, **Always allow** and **Always block**. A permission check never reports
a clipboard grant before the user has decided.

## Local data

Settings, tab session and the clipboard policy live in
`%APPDATA%\TikTok Lyte\settings.json` (or the platform equivalent). Cookies, localStorage
and cache live in the `persist:tiktok` partition. No telemetry, analytics SDK or remote
settings service is present. Diagnostics are opt-in through `--diag`.

## Release verification

- Source builds from a tagged commit.
- CI runs `npm run audit`, syntax checks, `npm run smoke` and packaging on every push.
- Release assets include the NSIS installer, portable exe, blockmap, `latest.yml` and
  `SHA256SUMS.txt`.
- `npm run audit` checks the default feed, the manifest host, the clipboard default and the
  absence of retired workspace branding.

## Supported versions

Security fixes are shipped on the latest release line. Version 1.0.2 and newer use the
GitHub release feed and the clipboard prompt described here. Version 1.0.0 used a retired
update host and granted clipboard reads automatically; replace it with the current release.

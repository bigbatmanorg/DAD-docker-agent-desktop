# DAD — Docker Agent Desktop

Desktop app built with [Neutralinojs](https://neutralino.js.org/) + TypeScript.
Installs per-user on Linux and Windows and keeps itself up to date from GitHub Releases.

```
dad <folder>      # open DAD on a folder
```

## Install

**Linux (x86_64)** — needs WebKitGTK (`sudo apt install libwebkit2gtk-4.1-0` on Debian/Ubuntu):

```bash
curl -q -fsSL https://github.com/bigbatmanorg/DAD-docker-agent-desktop/releases/latest/download/install.sh | sh
```

Installs to `~/.local/share/dad`, the `dad` command to `~/.local/bin`, and a desktop menu entry.

**Windows (x64)** — PowerShell:

```powershell
irm https://github.com/bigbatmanorg/DAD-docker-agent-desktop/releases/latest/download/install.ps1 | iex
```

Installs to `%LOCALAPPDATA%\Programs\DAD`, adds it to the user `PATH` (so `dad <folder>` works in a new
terminal), creates a Start menu shortcut and installs the WebView2 runtime if it is missing.

Pin a version with `DAD_VERSION=0.1.0` (`$env:DAD_VERSION='0.1.0'` on Windows).
Uninstall: `curl -q -fsSL …/install.sh | sh -s -- --uninstall` / `$env:DAD_UNINSTALL='1'; irm …/install.ps1 | iex`.

## How auto-update works

Every release publishes an `update.json` manifest. On startup the app fetches
`releases/latest/download/update.json` and, if that version is newer than its own:

- **Same Neutralino runtime** (the usual case — only app code changed): downloads the release's
  `resources.neu`, checks its SHA-256, swaps it in place next to the binary and restarts. ~1 second.
- **New Neutralino runtime**: launches that release's `install.sh` / `install.ps1` in the background
  and quits; the installer replaces the binary and relaunches DAD.

A version is recorded as attempted (`update-state.json`) only once its `resources.neu` is in place
or its installer is about to start, so a failed download (for example while offline) is retried on
the next start, while a broken release still cannot cause a restart loop.

While other DAD windows are open no update is applied (swapping `resources.neu` under a running
window breaks it). The window shows "Update <version> is ready. Close the other DAD windows and
start DAD again." The manifest check gives up after about 10 seconds when offline.

Set `DAD_NO_UPDATE=1` to disable updates, or `DAD_UPDATE_URL=<manifest url>` to point at another
manifest. The app logs to `dad.log` in its install folder; a log over 1 MB is moved to `dad.log.1`
at start-up.

## Development

```bash
npm install
npm run setup     # downloads Neutralino binaries into bin/
npm run dev       # bundle TypeScript and run the app
npm test
npm run build     # -> dist/release/ (all release assets)
```

Code lives in `src/` (TypeScript, bundled by esbuild to `resources/js/main.js`).
The version's single source of truth is `package.json`; `scripts/sync-version.mjs` copies it into
`neutralino.config.json`, which becomes `NL_APPVERSION` at runtime.

Scratch files (test homes, screenshots, compiled tests) go under `.work/`. Never put anything in
`.tmp/`: `neu build` packs that folder into `resources.neu`.

On a headless Linux box with a Wayland session, run the GUI under Xvfb with
`env -u WAYLAND_DISPLAY GDK_BACKEND=x11 xvfb-run -a …`.

## Releasing

```bash
npm run release -- patch      # or minor / major / 1.2.3
```

Bumps the version, commits, tags `vX.Y.Z` and pushes. The `release` GitHub Actions workflow builds
and publishes the GitHub release with these assets:

| Asset | Purpose |
| --- | --- |
| `dad-linux_x64`, `dad-win_x64.exe` | Neutralino runtime binaries |
| `resources.neu` | the app (what in-app updates replace) |
| `install.sh`, `install.ps1` | installers / full updaters |
| `update.json` | update manifest polled by the app |
| `SHA256SUMS` | checksums |

Installed apps pick the release up on their next start.

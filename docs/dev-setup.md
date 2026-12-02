# Development Setup

This guide covers local setup, run paths, verification gates, packaging, and release-version workflow for the current ReelRoulette runtime.

## Prerequisites

- .NET SDK 10.0.1xx, 10.0.112 or a later patch, as pinned in `global.json` (verify with `dotnet --version` in the repo; a 10.0.4xx SDK alone does not satisfy it)
- Node.js 24 + npm, matching CI and release (for WebUI build/verify; verify with `node --version` and `npm --version`)
- PowerShell Core (`pwsh`) for repository scripts under `tools/scripts/` (for example `pwsh ./tools/scripts/run-server.ps1`).
  - Windows: install PowerShell 7+ with `winget install Microsoft.PowerShell` so `pwsh` is on your PATH. Built-in Windows PowerShell 5.1 is not enough for scripts that rely on PowerShell 7+; use `pwsh` after install (restart the terminal if `pwsh` is not found until PATH refreshes).
  - Linux (Arch Linux, CachyOS, and similar): install from the AUR, for example `paru -S powershell-bin` or `yay -S powershell-bin`; that package provides `pwsh` on your PATH.
- FFmpeg (with `ffprobe` on `PATH`) on the **server** for library refresh (duration, loudness, thumbnails). Install from your OS on Linux and for local Windows `dotnet run`. **Velopack** Windows server packages bundle FFmpeg/ffprobe; Linux AppImages don't.

## Key Projects

- Core domain: `src/core/ReelRoulette.Core/ReelRoulette.Core.csproj`
- Server transport: `src/core/ReelRoulette.Server/ReelRoulette.Server.csproj`
- Default runtime host: `src/core/ReelRoulette.ServerApp/ReelRoulette.ServerApp.csproj`
- WebUI client: `src/clients/web/ReelRoulette.WebUI/package.json`
- Core tests: `src/core/ReelRoulette.Core.Tests/ReelRoulette.Core.Tests.csproj`
- Server host tests: `src/core/ReelRoulette.ServerApp.Tests/ReelRoulette.ServerApp.Tests.csproj`
- System-check harness: `src/core/ReelRoulette.Core.SystemChecks/ReelRoulette.Core.SystemChecks.csproj`

## Recommended Local Run Paths

### Run ServerApp (default consolidated runtime)

- Direct:
  - Windows (`net10.0-windows`): `dotnet run --framework net10.0-windows --project ./src/core/ReelRoulette.ServerApp/ReelRoulette.ServerApp.csproj`
  - Linux/macOS (`net10.0`): `dotnet run --framework net10.0 --project ./src/core/ReelRoulette.ServerApp/ReelRoulette.ServerApp.csproj` (Avalonia tray when the session supports it; otherwise headless)
- Scripted (from repo root):
  - `pwsh ./tools/scripts/run-server.ps1` installs the WebUI's packages with `npm ci` when `node_modules` is missing or `package-lock.json` changed since the last install, builds the WebUI, and runs the server on your real settings, serving a copy of that build in `artifacts/run-server/webui/`. Another build, such as `npm run verify`'s, then reaches the running server only when the script runs again.

Runtime notes:

- API, SSE, media, and WebUI are served from the same host.
- When the WebUI's folder or its `index.html` is missing, opening the app gets a plain 404, and `last.log` gets a warning saying which.
- The server always serves the WebUI, and its runtime config at `/runtime-config.json`.
- Default listen URL/port is `http://localhost:45123` unless overridden by runtime settings or script parameters.
- Windows runtime uses tray-hosted ServerApp behavior (no visible command prompt when launched as app binary). On Linux, tray appears when a status notifier/tray is available; otherwise the host runs headless deterministically.
- `Launch Server on Startup` can be toggled from the tray and the WebUI's admin section and applies immediately (no restart required).
- **Linux packaged/binary:** XDG autostart writes `reelroulette-server.desktop` with `Exec=`/`Path=` from the stable server path (**`APPIMAGE`** when running an AppImage, so autostart does not capture `/tmp/.mount_*`); ServerApp sets ASP.NET `ContentRootPath` to `AppContext.BaseDirectory` so login autostart still loads `appsettings` and `wwwroot` when cwd is not the install folder.

## API and Control Surfaces (High-Signal)

- Health and version:
  - `/health`
  - `/api/version`
- Core events:
  - `/api/events`
- Control plane:
  - `/control/status`
  - `/control/settings`
  - `/control/startup`
  - `/control/pair`
  - `/control/restart`
  - `/control/stop`
  - `/control/log-viewer`

## Verification Workflow

### Baseline gates

- `dotnet build ReelRoulette.sln`
- `dotnet test ReelRoulette.sln`
- Server host tests open the tray menu window Avalonia uses on Windows, headlessly with `Avalonia.Headless`, and check that it shows every menu item.
- Core, server, and server host tests set `REELROULETTE_DATA_DIR` to a temporary folder, removed when the run ends, so server code they run never falls back to your real data folders. On Linux they also point `XDG_CONFIG_HOME` and `XDG_DATA_HOME` at temporary folders.

### WebUI verification

From `src/clients/web/ReelRoulette.WebUI`:

- `npm ci` (first run)
- `npm run verify`
- `npm run build` auto-syncs shared assets into WebUI `public/`:
  - `assets/logo/favicon.ico` -> `public/favicon.ico`
  - Logo and PWA icons: `scripts/sync-shared-icon.mjs` copies `logo-icon.svg`, `logo-lockup.svg`, `logo-lockup-dark.svg`, `png/pwa-192.png`, `png/pwa-512.png`, `png/pwa-maskable-192.png`, `png/pwa-maskable-512.png`, and `png/apple-touch-icon.png` from `assets/logo/` into `public/icons/` as they are.
  - PWA service worker: `public/sw.js` (copied to `dist/` root) is registered from `src/main.ts` in secure contexts.
    - Its fetch handler intercepts document navigations only, which satisfies Chromium installability for standalone install on Android Chrome. API calls, the event stream, and media are not intercepted.
    - `ServerApp` sets `Cache-Control: no-store` for `sw.js` when serving WebUI static files.
  - `assets/fonts/MaterialSymbolsOutlined.var.ttf` -> `public/assets/fonts/MaterialSymbolsOutlined.var.ttf`
- App version: the build and the tests read the repository's `.version` through `scripts/app-version.mjs`, without its leading `v`, for the Settings tab's Diagnostics; a missing or empty `.version` fails the build
- `scripts/verify-build-output.mjs` checks the build `npm run verify` makes:
  - the page, manifest, service worker, favicon, logos, and Apple touch icon are in `dist/`;
  - each manifest icon's pixel size matches its `sizes`;
  - the built scripts hold the app's version;
  - `index.html` loads its module script from `/assets/`, which the page compares with the server's build;
  - `index.html` keeps the theme boot script.

Optional helper scripts:

- `pwsh ./tools/scripts/verify-web-deploy.ps1` installs the WebUI's packages when needed, as `run-server.ps1` does, builds the WebUI, and starts the server on a free local port.
  - It sets `REELROULETTE_DATA_DIR` to a temporary folder on every OS, plus temporary `XDG_CONFIG_HOME` and `XDG_DATA_HOME` on Linux, so your real data folders are not touched.
  - It checks that the server wrote its log, catalog, and settings there, then stops the server it started and removes that folder.

### Optional system checks

- `dotnet run --project ./src/core/ReelRoulette.Core.SystemChecks/ReelRoulette.Core.SystemChecks.csproj -- --verbose`

For the pre-release pass, use `docs/checklists/testing-checklist.md` and `pwsh ./tools/scripts/reset-checklist.ps1`.

## Auth and Runtime Settings Notes

- Pairing/auth is server enforced via `/api/pair` and runtime policy. It covers `/api` routes only: the WebUI's files and `/runtime-config.json` load for every caller, and the runtime config includes the pairing token only for a caller that pairing already accepts.
- **Allow remote connections** (`webRuntime.bindOnLan`) off: the server refuses every request from another device with `403`, directly or through a proxy, on every path, and listens only on localhost from its next start. On: it listens on the LAN from its next start, and other devices pair as usual.
- Localhost means a direct connection from the server machine. A request through a reverse proxy is not localhost, even when the proxy runs on the server machine, and neither is one with no remote address.
- Control routes trust localhost and need the control token from any other address; see the control-plane auth rules in `docs/api.md`. The token is `controlRuntime.adminSharedToken` in `core-settings.json` under the data folder below, generated on first start when none is set.
- Browser-client cookie behavior is controlled by `CoreServer` settings. The WebUI and the API share one origin, directly or through a proxy, so the server has no CORS policy.
- Some settings changes require restart to fully apply (for example port, remote connection, and authentication changes); use `/control/restart` or restart the process.
- Requests keep Kestrel's default body limit of about 30 MB, except the library import's upload (`POST /api/library/import/upload`), which sets its own limit of 1 GiB.

## Reverse proxy and HTTPS

The server serves only HTTP. For HTTPS, which Android needs to install the WebUI as an app, run a reverse proxy on the server machine; the README covers [Tailscale Serve and Caddy](../README.md#webui-over-https-install-as-an-app).

- **Trusted proxies:** the server applies forwarded headers only from loopback (`127.0.0.0/8` and `::1`), one hop. Point the proxy at `http://127.0.0.1:<port>`. A proxy on another machine, or one that connects to the server's LAN address, is not supported; its forwarded headers are ignored, and the first request from each such address writes a warning to `last.log`.
- **Headers:**
  - `X-Forwarded-For` gives the client's address, used in logs and connected-client lists.
  - `X-Forwarded-Proto` gives the scheme, which marks pairing and control cookies `Secure` over HTTPS and makes `/runtime-config.json` return `https://` URLs.
  - `X-Forwarded-Host`, or the original `Host` passed through, gives the host those URLs use.
  - Any forwarding header makes the request non-local, so a proxy on the server machine must send `X-Forwarded-For`; without any of them, its requests look like direct ones from the server machine.
- **Allow remote connections** must be on, or every request through the proxy gets `403`. It also opens plain HTTP on the LAN at the server's port.
- **Host root:** the WebUI's manifest, service worker, icons, and start URL use root paths, and the WebUI rejects an API base URL with a path.
- **Event stream:** the server sends `X-Accel-Buffering: no` on `/api/events`, so nginx passes events through without buffering. An idle stream that a proxy times out reconnects with its last event ID.
- **Media:** range requests pass through the proxy unchanged.

An nginx server block, with your certificate paths and port:

```nginx
server {
    listen 443 ssl;
    server_name reel.example.com;
    ssl_certificate     /etc/ssl/reel.example.com/fullchain.pem;
    ssl_certificate_key /etc/ssl/reel.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:45123;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 1h;
    }
}
```

## Logging and Diagnostics

- Server diagnostics are available through `last.log` and its archives, admin's Log Viewer, and `/control/log-viewer`.
- The server console shows what the server logs through its loggers (`ILogger`) as warnings and errors, with each error's full exception, and only these `info` entries:
  - `Microsoft.Hosting.Lifetime`'s, such as the address it listens on.
  - The server starting, with the listen URL, shutting down, restarting, and applying an update.
- Everything else goes only to `last.log`: other `info` entries, such as update checks, tray actions, and each request's own, and the server's hand-written, Avalonia's, and the WebUI's entries at any level.
- `last.log` doesn't have the messages or stack traces of exceptions logged through `ILogger`, so the console is the only place for those. After a restart from admin or the tray, the new server has no console.
- `last.log` has only the message template of the warnings and errors from loggers outside the app, without the values they fill in, such as paths and URLs. The console shows ASP.NET Core's and other `ILogger` libraries' in full. Avalonia's never reach it.
- The console's levels are `Logging:LogLevel` in ServerApp's `appsettings.json`, and they don't change what `last.log` takes. To see ASP.NET Core's per-request lines on the console for one run, set `Logging__LogLevel__Microsoft.AspNetCore=Information`:
  - Linux/macOS: `env Logging__LogLevel__Microsoft.AspNetCore=Information pwsh ./tools/scripts/run-server.ps1`
  - Any OS: `pwsh -c '${env:Logging__LogLevel__Microsoft.AspNetCore} = "Information"; ./tools/scripts/run-server.ps1'`, which drops the variable when that shell exits.
  - The dot in the name rules out the `NAME=value command` form in bash, zsh, and fish.
- Clients can relay logs to server ingestion endpoint:
  - `POST /api/logs/client`
- `last.log` holds one JSON object per line, from the server and its clients alike, written by one writer. `docs/api.md` describes the entries.
  - It's kept across restarts. At 25 MB it becomes `last.log.1`, and the ten newest of those are kept, as `docs/architecture.md` describes.
  - Each run starts with a `lifecycle` entry whose `op` is `Start`. Only warnings about `core-settings.json`, which it loads first, can come before it.
  - The Log Viewer shows these entries, newest first, back through the archives, and skips the lines v0.15.0 wrote, which stay in the file until rotation removes them.
- To change the lowest level `last.log` keeps, stop the server, set `logging.minimumLevel` in `core-settings.json`, and start it again:
  - It's `trace`, `debug`, `info`, `warn`, `error`, or `fatal`, ignoring case, and applies to server and client entries alike. With `debug`, the log also gets the app's own debug entries, from the server and the WebUI.
  - Loggers outside the app, such as ASP.NET Core's, still write only `warn` and above.
  - At `warn` or above, the log also leaves out each run's `lifecycle` entry, which is `info`.
  - Without one, it's `info`, which startup adds to the file. Any other text also counts as `info`, with a warning in `last.log` at each start, until the next save in admin replaces it.
  - Anything that isn't text makes the whole settings file unreadable, as the Server settings section below describes.
- The WebUI has a log API, `api.log`, which new code logs through and `docs/architecture.md` describes with its privacy rules: give each entry a WebUI component, a PascalCase operation, and a fixed message, with counts, flags, and durations in `data`, such as `api.log.error({ comp: "web.api", op: "SetFavorite", msg: "API request failed.", ex: error })`.
- The WebUI's lines today go through its relay (`api.relayLog`), which is temporary, and leave out file paths and names: the WebUI sends no item ids, file or preset names, or media URLs.
- Connected client/session diagnostics are available in the WebUI's admin section, on its Activity tab, and `/control/status`.

## User data locations

Per-user data uses .NET `Environment.SpecialFolder` mappings:

- **Linux** (XDG): config / roaming (`ApplicationData`) → `~/.config/ReelRoulette/` (includes `library.db`). Local cache (`LocalApplicationData`) → `~/.local/share/ReelRoulette/` (thumbnails in `thumbnails/`).
- **Windows**: config / roaming (`ApplicationData`) → `%APPDATA%/ReelRoulette/`. Local cache (`LocalApplicationData`) → `%LOCALAPPDATA%/ReelRoulette/` (thumbnails in `thumbnails/`).

### Server data folder override

- Set `REELROULETTE_DATA_DIR` to run the server against another folder on any OS. The server then keeps its settings, catalog, backups, `last.log`, and thumbnails (in `thumbnails/`) under that folder and does not use the folders above.
- A relative path resolves against the working directory.
- Setting `APPDATA` does not move anything on Windows, because .NET resolves that folder through the OS.
- Scripts that start a server for verification or smoke testing set this variable to a fresh temporary folder, stop the server they started, and remove that folder afterward, including on failure. On Linux they also set `XDG_CONFIG_HOME` and `XDG_DATA_HOME`.
- Dev-run helpers such as `run-server.ps1` use your real data on purpose.

### Copy of your data

- `./tools/scripts/copy-live-data.sh` copies the data folder the server uses into a new `artifacts/scratch/live-copy-<timestamp>/` folder in the checkout it runs from, and prints that folder's path. It runs on Linux and needs `sqlite3`.
- It finds the folder as the server does: `REELROULETTE_DATA_DIR` when set, otherwise `~/.config/ReelRoulette/` (under `XDG_CONFIG_HOME` when that is set), with thumbnails in `~/.local/share/ReelRoulette/thumbnails/` (under `XDG_DATA_HOME` when that is set).
- It copies `library.db` and the settings file, `core-settings.json`, which holds the server's tokens. `--thumbnails` adds the thumbnails folder, and `--logs` adds `last.log` and the rotated logs, `last.log.1` and so on. It never copies `backups/`.
- It never writes to the data folder:
  - A read-only SQLite open would leave `-wal` and `-shm` files beside the catalog, so it copies the catalog with SQLite's backup from an immutable open, which writes nothing.
  - An immutable open takes no locks, so it copies only while no server connection holds the catalog open, and keeps the copy only if the catalog didn't change meanwhile. It waits up to 30 seconds for such a moment, so a copy taken while the server runs is consistent.
- It takes no destination and refuses any other argument. A run that fails removes its partial copy.
- Delete the copy when you're done with it.

### Server settings

- The server keeps its settings in `core-settings.json` in the data folder, and its settings backups are `core-settings.json.backup.*` files in `backups/`.
- It reads the file only as it starts, and each save writes every setting it holds, so stop the server before you edit the file by hand.
- Each save writes a temporary file beside it and renames it over `core-settings.json`, so a crash or power loss during a save leaves the previous file or the new one.
- A `core-settings.json` the server can't read when it starts, such as one cut short or edited into invalid JSON, is moved aside to `core-settings.json.unreadable` (or `core-settings.json.unreadable.1`, and so on) before anything is written, `last.log` gets a warning naming it, and the server starts with default settings.
- Default settings turn Allow remote connections off and give the server a new control token, so other devices can't connect until the settings are restored on the server machine.
- While the server runs with default settings that way, it takes no settings backups, so `backups/` keeps only copies of settings that were saved.
- To get the settings back, stop the server, copy the newest `core-settings.json.backup` file from `backups/`, which also holds the library's backups, into the data folder as `core-settings.json`, and start the server.

### Library catalog

- The server opens `library.db` in the roaming directory, or the data folder override, at startup (`user_version` 13).
- A `user_version` 2 or 3 catalog, from v0.14.x or earlier, or 4, 5, 6, 7, 8, 9, 10, 11, or 12, from a development build, is upgraded in place on that start in one transaction, one step per version, and `last.log` records how long it took; an interrupted upgrade leaves the older catalog as it was.
- The upgrade from version 3 clears every stored peak, so the next refresh scans every video with audio again to measure its true peak, one video at a time, which takes hours for a large library on a network share.
- After a newer build has opened a data folder, do not run v0.14.0 against it: v0.14.0 moves a catalog it does not recognize aside and then deletes its backups.
- Presets, profiles, and thumbnail revision, width, and height live in the catalog. Core settings stay in `core-settings.json`.
- `GET /api/library/catalog-checkpoint` writes a standalone copy of `library.db`, with presets, profiles, and thumbnail metadata, which admin's Export Library downloads.
- Admin's Import Library… replaces `library.db` while the server runs, and the Backups card's Restore replaces it with one of the server's backups; each backs up the library it replaces first, as `library.db.backup.*.before-import` or `.before-restore`.
- Server catalog backups are `library.db.backup.*` files in `backups/`.

When the server cannot use its catalog, it keeps running without a library instead of stopping:

- A `library.db`, `library.db.previous`, or `library.db.incoming` saved by a newer version of ReelRoulette (a higher `user_version`) is left exactly as it is. Updating ReelRoulette opens it.
- One of those files that ReelRoulette cannot open or read at the moment, for example because another program holds or locks it or the folder's permissions block it, is also left exactly as it is, since it cannot be checked.
- A `library.db` that is not a database, is corrupt, or has another schema, including a schema version before 2, is moved aside to `library.db.refused` (or `library.db.refused.1`, and so on).
- An upgrade from an older version that cannot run, for example because another program holds the file, leaves `library.db` unchanged, like a file that cannot be read.
- An empty `library.db` is created only on a fresh install: no `library.db`, no `library.db.refused*` file, and no `library.db.backup.*` file in `backups/`.

Without a library:

- `last.log` has a warning with the reason.
- When an upgrade or the read of the schema version failed, a second warning follows with the error.
- The WebUI's admin section shows the reason.
- `/api/version` and `/control/status` report it in `libraryState` and `libraryMessage`.
- Library API routes answer 503 with that message.
- Catalog backups and refresh do not run.
- Settings, logs, restart, stop, and in-app update keep working.
- Admin's Import Library… and the Backups card's Restore keep working, and either one brings a library back while the server runs.

- Catalog backup rotation deletes valid current-version backups beyond the backup count, oldest first.
- The backups taken before an import or a restore count toward neither the backup count nor the time between backups; the newest two of them stay.
- Backups at another schema version, such as backups from before an upgrade, count toward neither the backup count nor the time between backups.
- With the days of daily backups kept at 0, the default, rotation deletes nothing else, so older-version backups stay in `backups/` until you remove them by hand.
- With it above 0, rotation also keeps the newest current- or older-version backup of each of that many dates, today included, and deletes every other current- and older-version backup, so older-version backups age out with their dates.
- Newer-version backups and files rotation does not recognize always stay.

### Restoring a catalog backup by hand

Admin's Backups card restores a backup while the server runs, with or without a library, and backs up the library it replaces first, so use it when admin opens. Restore by hand only when it can't:

1. Stop the server.
2. In the data folder, move `library.db`, `library.db.previous`, and `library.db.incoming`, each with any `-wal` and `-shm` file beside it, and any `library.db.refused*` files somewhere outside the data folder. Keep them until the restored library looks right.
3. Copy the backup you want from `backups/`, usually the newest `library.db.backup.*` file, into the data folder as `library.db`. A backup saved by a newer version opens only in that version or later. A backup at an older schema version, from 2, is upgraded when the server starts.
4. Start the server. If the WebUI's admin section still shows that there is no library, read the message there and in `last.log`.

To start over with an empty library instead, move `library.db`, `library.db.previous`, and `library.db.incoming` with their `-wal` and `-shm` files, every `library.db.refused*` file, and every `library.db.backup.*` file out of the data folder and `backups/`, then start the server.

## Velopack packaging and release

All shipping packages are produced by **`.github/workflows/release.yml`** (tag push or `workflow_dispatch`). The workflow:

- Validates `.version` against the requested tag.
- Builds **ServerApp** self-contained for `win-x64` and `linux-x64`.
- Stages WebUI via **`stage-webui-assets.ps1`**.
- Bundles Windows FFmpeg and its license text (`runtimes/win-x64/native/FFmpeg-LICENSE.txt`) inline on Windows legs.
- Packs with **`vpk`** (Windows skips portable zips) and uploads feeds to Backblaze B2; stable tags also mirror **`Setup.exe`** and **`.AppImage`** to GitHub Releases.

Windows output is a per-user **`Setup.exe`** (no MSI, no portable zip). Linux output is a Velopack **AppImage**-style bundle. Update channels follow `{os}-server` for stable and `{os}-server-dev` for dev builds.

### Linux AppImage menu integration

- When `APPIMAGE` is set (running the downloaded `.AppImage` file), ServerApp reconciles a Freedesktop launcher under `$XDG_DATA_HOME/applications/` (default `~/.local/share/applications/`) and hicolor icons on every startup—silent, no first-run flag.
- `dotnet run` and Windows builds skip registration.
- Dangling entries after deleting an AppImage are not removed automatically.

### Installed runtime

- ServerApp calls **`VelopackApp.Build().Run()`** at startup so Velopack **install/update/uninstall hook** invocations work.
- **Velopack-installed** builds also check the B2 feed: a background loop is **check-only**; download and apply are confirmed actions in the WebUI's admin section (`/control/update/*`), stable or preview/dev via the dev-channel toggle.
- Unpackaged `dotnet run` sessions report not-installed and skip apply.

### Packaged-server smoke (Linux)

After local changes that affect server packaging, run:

```bash
./tools/scripts/verify-linux-packaged-server-smoke.sh
```

- With no argument, the script publishes and `vpk pack`s a server AppImage (matching the workflow shape), using the workflow's `vpk` version, which it installs once under `artifacts/velopack-smoke/tools/` without touching a global `vpk` (override with `VPK_VERSION`).
- It always runs the AppImage headlessly with `--appimage-extract-and-run`, which extracts it into the script's temporary folder, so it needs no FUSE. The script deletes that folder when it ends.
- It checks `/health`, `/api/version`, `/control/status`, the WebUI's main page, and `/control/access`, that a library import's upload over 30 MB isn't refused for its size, and the menu entry and icons.
- It sets `REELROULETTE_DATA_DIR`, `XDG_CONFIG_HOME`, and `XDG_DATA_HOME` to temporary folders, so menu registration and settings do not touch your real `~/.config` or `~/.local/share` tree.

## Release Versioning

Repo-root **`.version`** holds the canonical release version as a single v-prefixed semver2 line (for example `v0.12.0-dev`). Use one command to align release-version surfaces:

- `pwsh ./tools/scripts/set-release-version.ps1 -Version v0.15.1-dev.1`
- Omit `-Version` to read `.version` and fan out without changing the file.
- By default, the script also runs `npm run generate:contracts` in WebUI, runs solution build/test plus WebUI verify and `verify-web-deploy.ps1`, and updates release command examples in `README.md` and `docs/dev-setup.md`.
- Use `-NoDocUpdates` to skip the README/dev-setup example updates.
- Use `-NoRegenerateContracts` and/or `-NoRunVerify` to skip contract regeneration or the verify steps respectively.

This updates:

- `.version` (when `-Version` is supplied)
- OpenAPI `info.version`
- server `assetsVersion` in `/api/version` response
- release-version test fixtures
- server app project `<Version>`

GitHub / B2 release flow:

- Run `set-release-version.ps1`, then `pwsh ./tools/scripts/cut-changelog.ps1 -Version {VERSION} -Name "{Release Name}"` to move `[Unreleased]` into the release section and update the footer compare links. It changes nothing if `[Unreleased]` is empty, the version already exists, or a heading is not one of the standard six.
- Commit and push.
- Create and publish the GitHub release for the **`v*`** tag matching `.version`, on that commit, with its release notes. Publishing it creates the tag, and **`release.yml`** then builds all matrix legs and publishes to B2 (stable also uploads to GitHub).

Reset testing checklist state, including `Failed:`, `Skipped:`, and `Pending:` notes, for a fresh run. Release version is filled from `.version` without its `-dev.N` suffix:

- `pwsh ./tools/scripts/reset-checklist.ps1`
- `pwsh ./tools/scripts/reset-checklist.ps1 -KeepMetadata`

Check `MILESTONES.md` and `MILESTONES-COMPLETED.md` against their maintenance rules:

- `pwsh ./tools/scripts/check-milestones.ps1` checks that milestone IDs appear only in section headers, the tracker line, and the Planned Releases outline; that the outline and the sections agree; that every milestone title in a `Depends on` bullet, and every milestone a `Not included` bullet names after "which is", is an existing milestone title; and that active and planned entries follow the structure of the Entry Format in `MILESTONES.md`.
- `-BaseRef <ref>` also checks that `MILESTONES-COMPLETED.md` only grew by entries moved in from Active or Planned since `<ref>`, newest on top. The skills pass the branch's merge base with main, `$(git merge-base main HEAD)`.
- `-BaseRef <previous release tag> -Release` does the same across a release, allowing completed entries that were planned after the tag. A base without `MILESTONES-COMPLETED.md` is refused.
- `pwsh ./tools/scripts/tests/test-scripts.ps1` runs the milestones checker, changelog cut script, and checklist reset script against the fixtures in `tools/scripts/tests/fixtures/`, checks when `webui-packages.ps1`, which `run-server.ps1`, `stage-webui-assets.ps1`, and `verify-web-deploy.ps1` share, decides the WebUI's packages need installing, and runs `copy-live-data.sh` on fixture data folders.

## Troubleshooting

- WebUI changes not appearing:
  - `run-server.ps1` rebuilds the WebUI on every run, so stop it and run it again. A server started with `dotnet run` serves the WebUI only when `ServerApp__WebUiStaticRootPath` points at a WebUI build, such as the WebUI's `dist` or the copy `run-server.ps1` makes.
- Velopack release workflow failures:
  - confirm `.version` matches the tag; inspect the failing matrix leg log (Windows ffprobe gate, FFmpeg license gate, or pack/upload steps).
- Packaged Linux server smoke failures:
  - re-run `./tools/scripts/verify-linux-packaged-server-smoke.sh` and inspect server stdout/stderr from the script.

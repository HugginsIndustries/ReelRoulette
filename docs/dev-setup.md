# Development Setup

This guide is for building and changing ReelRoulette: its prerequisites, scripts and commands, run paths, verification gates, packaging, and release workflow. Installing and using ReelRoulette is in the [README](../README.md).

## Scripts and commands

Run these from the repository root unless a group says otherwise. The sections below give the details.

Scripts in `tools/scripts/`:

- `pwsh ./tools/scripts/run-server.ps1`: builds the WebUI and runs the server from source on a fresh copy of your live data, deleted when the server stops, on Linux only. `-Port` changes the listen port, `-PairingToken` sets the pairing token used while authentication is on and no shared token is saved, and `-DisableLocalhostTrust` makes the server machine pair like another device. See [Running from source](#running-from-source).
- `pwsh ./tools/scripts/verify-web-deploy.ps1`: builds the WebUI, starts the server on a free local port with a temporary data folder, checks that it serves the WebUI and writes its data, then stops it and removes the folder. See [WebUI verification](#webui-verification).
- `./tools/scripts/verify-linux-packaged-server-smoke.sh [path to AppImage]`: builds a Velopack server AppImage, or takes one, and checks it headlessly. See [Packaged-server smoke (Linux)](#packaged-server-smoke-linux).
- `pwsh ./tools/scripts/stage-webui-assets.ps1 -RepoRoot <repo> -PublishDir <folder>`: builds the WebUI and copies it into a server publish folder's `wwwroot`. `release.yml` and the packaged-server smoke run it.
- `pwsh ./tools/scripts/set-release-version.ps1`: sets the release version everywhere it appears, from `-Version` or from `.version`. See [Release Versioning](#release-versioning).
- `./tools/scripts/copy-live-data.sh`: copies your live data folder into the main checkout's `artifacts/scratch/live-copies/.work/`, even from a worktree, to inspect or measure. `--thumbnails`, `--logs`, and `--backups` add those. See [Copy of your data](#copy-of-your-data).
- `pwsh ./tools/scripts/tests/test-scripts.ps1`: tests `webui-packages.ps1`, `copy-live-data.sh`, `run-server.ps1`, and `set-release-version.ps1` against small folders and repos it creates, and checks this list and the version example below. See [Script tests](#script-tests).
- The milestone checker, the doc checker, the changelog cutter, and the checklist reset script are the developer's user-level tools, kept with the tracker skill rather than in this repo. See [Milestone checks](#milestone-checks) and [Doc checks](#doc-checks).
- `tools/scripts/webui-packages.ps1` is not run on its own: `run-server.ps1`, `stage-webui-assets.ps1`, and `verify-web-deploy.ps1` load it to install the WebUI's packages with `npm ci` when `node_modules` is missing or `package-lock.json` changed since the last install.

.NET commands:

- `dotnet build ReelRoulette.sln`: builds every project.
- `dotnet test ReelRoulette.sln`: runs the Core and server host tests.
- `dotnet run --framework net11.0 --project ./src/core/ReelRoulette.ServerApp/ReelRoulette.ServerApp.csproj`: runs the server on Linux or macOS, without the WebUI unless you point it at a build.
- `dotnet run --framework net11.0-windows --project ./src/core/ReelRoulette.ServerApp/ReelRoulette.ServerApp.csproj`: runs the server on Windows, with its tray.
- Both server `dotnet run` commands use your real data folders unless `REELROULETTE_DATA_DIR` points at a copy, as [Server data folder override](#server-data-folder-override) describes. Only a released build opens your real data, so run main or a branch with `run-server.ps1`.
- `dotnet run --project ./src/core/ReelRoulette.Core.SystemChecks/ReelRoulette.Core.SystemChecks.csproj -- --verbose`: runs the Core system checks.

npm commands, in `src/clients/web/ReelRoulette.WebUI`:

- `npm ci`: installs the WebUI's packages from `package-lock.json`.
- `npm run verify`: the WebUI's gate, which runs `verify:contracts`, `typecheck`, `test`, `build`, and `verify:build-output` in that order.
- `npm run build`: builds the WebUI into `dist/`, after `npm run sync:icon`.
- `npm run sync:icon`: copies the shared logo, icons, and font from `assets/` into `public/`.
- `npm run test`: runs the WebUI's tests with Vitest.
- `npm run typecheck`: typechecks the app and its tests.
- `npm run generate:contracts`: regenerates `src/types/openapi.generated.ts` from `shared/api/openapi.yaml`.
- `npm run verify:contracts`: checks that the generated contract types match `shared/api/openapi.yaml`.
- `npm run verify:build-output`: checks the build in `dist/`, as [WebUI verification](#webui-verification) describes.

## Prerequisites

- .NET SDK 11.0.1xx, 11.0.101 or a later patch, as pinned in `global.json`. Check it with `dotnet --version` in the repo. An 11.0.2xx or later SDK alone, such as the one Visual Studio installs, does not satisfy it. Running the server also needs the ASP.NET Core 11.0 runtime.
- Node.js 24 with npm, as CI and release use. Check them with `node --version` and `npm --version`.
- PowerShell 7 or later (`pwsh`) for the scripts in `tools/scripts/`. Windows PowerShell 5.1 is not enough.
- FFmpeg, with `ffmpeg` and `ffprobe` on your `PATH`, for library refresh, remuxes, and transcodes in a server run from source, and for the Core tests, which make their clips with it and transcode them with its libx264 encoder. Velopack Windows packages bundle it, but a Windows `dotnet run` uses the one on your `PATH`.
- `sqlite3`, which `copy-live-data.sh`, `run-server.ps1` through it, and `tests/test-scripts.ps1` use. All three run on Linux.
- `curl` and `python3`, which `verify-linux-packaged-server-smoke.sh` uses.

Install them on:

- **Arch-based, such as CachyOS:**
  - `sudo pacman -S dotnet-sdk aspnet-runtime aspnet-targeting-pack nodejs-lts-krypton npm ffmpeg sqlite curl python`
  - PowerShell from the AUR: `paru -S powershell-bin` or `yay -S powershell-bin`.
- **Fedora:**
  - `sudo dnf install dotnet-sdk-11.0 ffmpeg-free sqlite curl python3`
  - Fedora's own `ffmpeg-free` can't read HEVC videos and has no libx264, so a library with HEVC videos, a transcode, and the Core tests need the full `ffmpeg` from [RPM Fusion](https://rpmfusion.org/Howto/Multimedia) instead.
  - Node.js 24 from [Node.js's download page](https://nodejs.org/en/download), and PowerShell from [Microsoft's Linux install guide](https://learn.microsoft.com/powershell/scripting/install/installing-powershell-on-linux).
- **Debian and Ubuntu:**
  - `sudo apt install ffmpeg sqlite3 curl python3`
  - The .NET SDK from Microsoft's guide for [Ubuntu](https://learn.microsoft.com/dotnet/core/install/linux-ubuntu) or [Debian](https://learn.microsoft.com/dotnet/core/install/linux-debian), installing `dotnet-sdk-11.0`.
  - Node.js 24 from [Node.js's download page](https://nodejs.org/en/download), and PowerShell from [Microsoft's Linux install guide](https://learn.microsoft.com/powershell/scripting/install/installing-powershell-on-linux).
- **Windows:**
  - PowerShell: `winget install Microsoft.PowerShell`. Restart the terminal if `pwsh` isn't found yet.
  - An 11.0.1xx .NET SDK from [the .NET 11.0 download page](https://dotnet.microsoft.com/download/dotnet/11.0).
  - Node.js 24 from [Node.js's download page](https://nodejs.org/en/download).
  - FFmpeg's `ffmpeg` and `ffprobe` on your `PATH`.

## Key Projects

- Core domain: `src/core/ReelRoulette.Core/ReelRoulette.Core.csproj`
- Server transport: `src/core/ReelRoulette.Server/ReelRoulette.Server.csproj`
- Default runtime host: `src/core/ReelRoulette.ServerApp/ReelRoulette.ServerApp.csproj`
- WebUI client: `src/clients/web/ReelRoulette.WebUI/package.json`
- Core tests: `src/core/ReelRoulette.Core.Tests/ReelRoulette.Core.Tests.csproj`
- Server host tests: `src/core/ReelRoulette.ServerApp.Tests/ReelRoulette.ServerApp.Tests.csproj`
- System-check harness: `src/core/ReelRoulette.Core.SystemChecks/ReelRoulette.Core.SystemChecks.csproj`

## What the server runs

- `ReelRoulette.ServerApp` is the runtime host, one process that serves:
  - the API (`/api/*`),
  - the event stream (`/api/events`),
  - media streaming (`/api/media/{token}`),
  - and the WebUI's static files, with its runtime config at `/runtime-config.json`.
- The WebUI is the only client, over the API and the event stream; the server and Core own the domain state.
- Control-plane and admin operations are under `/control/*`:
  - `/control/status`
  - `/control/settings`
  - `/control/startup`
  - `/control/pair`
  - `/control/access`
  - `/control/restart`
  - `/control/stop`
  - `/control/update/*` (check, download, apply, status)
  - `/control/log-viewer`
  - `/control/tmdb-settings`
- Health and version: `/health` and `/api/version`.

## Running from source

- `pwsh ./tools/scripts/run-server.ps1` is the usual way to run the server from the repo, to try main or a branch on your devices. It runs on Linux only.
  - It installs the WebUI's packages with `npm ci` when `node_modules` is missing or `package-lock.json` changed since the last install.
  - It builds the WebUI and serves a copy of that build in `artifacts/run-server/webui/`. Another build, such as `npm run verify`'s, reaches the running server only when the script runs again.
  - It always runs the server on a fresh copy of your live data, from the main checkout and from a git worktree alike, so it never opens or upgrades your real library. Main and every branch can hold a catalog upgrade step that still changes until its release ships.
  - After the WebUI build, it makes the copy with `copy-live-data.sh --thumbnails`, as [Copy of your data](#copy-of-your-data) describes.
  - It points `REELROULETTE_DATA_DIR` at the copy, and `XDG_CONFIG_HOME` and `XDG_DATA_HOME` at folders inside it, so autostart and menu entries don't touch your real ones.
  - Links and folders the server opens, such as with the tray's Open ReelRoulette, still open in your default apps. The script puts its own `xdg-open` first on the server's `PATH`, in the copy's `bin` folder. It puts back every variable the script changed, then runs the desktop's `xdg-open`, which couldn't find your default browser through the copy's XDG folders.
  - It listens where your usual server does, on the copied settings' saved port and Allow remote connections, so stop your usual server first. With a `-Port` other than 45123, it listens on localhost only, so other devices can't reach it.
  - On the usual address, it shares each device's browser storage with your usual server, so device settings changed while trying a branch carry over, and the installed release's WebUI falls back to defaults for any it rejects. The catalog and server settings aren't shared. Another `-Port` is a separate origin, with storage of its own.
  - It deletes the copy when the server stops, including on a failure or Ctrl+C. Closing the terminal window instead can leave the copy in the main checkout's `artifacts/scratch/live-copies/.work/`.
  - The media files are the real ones, so moving or deleting files while testing moves or deletes them. The script prints a warning saying so when it starts.
  - A restart from the Control card or the tray only stops the server, since a restarted server would outlive the copy. Run the script again for a fresh copy.
- `dotnet run` runs the server alone:
  - Windows (`net11.0-windows`), with the tray: `dotnet run --framework net11.0-windows --project ./src/core/ReelRoulette.ServerApp/ReelRoulette.ServerApp.csproj`
  - Linux/macOS (`net11.0`), with the Avalonia tray when the session supports it and headless otherwise: `dotnet run --framework net11.0 --project ./src/core/ReelRoulette.ServerApp/ReelRoulette.ServerApp.csproj`
  - It uses your real data folders unless `REELROULETTE_DATA_DIR` points at a copy, as [Server data folder override](#server-data-folder-override) describes. Only a released build opens your real data, so run main or a branch with `run-server.ps1`.
  - It serves the WebUI only when `ServerApp__WebUiStaticRootPath` points at a WebUI build, such as the WebUI's `dist` or the copy `run-server.ps1` makes.
- To check the Windows tray as the app binary runs it, without a console window, build it and run the executable:

  ```bash
  dotnet build ./src/core/ReelRoulette.ServerApp/ReelRoulette.ServerApp.csproj -f net11.0-windows
  ./src/core/ReelRoulette.ServerApp/bin/Debug/net11.0-windows/ReelRoulette.ServerApp.exe
  ```

Runtime notes:

- API, SSE, media, and WebUI are served from the same host.
- When the WebUI's folder or its `index.html` is missing, opening the app gets a plain 404, and `last.log` gets a warning saying which.
- Default listen URL/port is `http://localhost:45123` unless overridden by runtime settings or script parameters.
- Windows runtime uses tray-hosted ServerApp behavior (no visible command prompt when launched as app binary). On Linux, the tray starts in a desktop session, with `DISPLAY` or `WAYLAND_DISPLAY` set, and the host runs headless otherwise, even with a session bus, as over SSH. A desktop without a tray host, such as plain GNOME, runs the tray with no visible icon.
- The tray's menu is in the README's [Running in the background](../README.md#running-in-the-background).
- `Launch Server on Startup` applies at once from the tray, and from the admin section's Control card when its Save is pressed, with no restart. A `dotnet run` session reports it unavailable, since only the app binary registers.
- **Linux packaged/binary:** XDG autostart writes `reelroulette-server.desktop` under your XDG autostart directory with `Exec=`/`Path=` from the stable server path (**`APPIMAGE`** when running an AppImage, so autostart does not capture `/tmp/.mount_*`, and the process path otherwise); ServerApp sets ASP.NET `ContentRootPath` to `AppContext.BaseDirectory` so login autostart still loads `appsettings` and `wwwroot` when cwd is not the install folder.

## Verification Workflow

### Baseline gates

- `dotnet build ReelRoulette.sln`
- `dotnet test ReelRoulette.sln`
- Both test projects use [xUnit.net v3](https://xunit.net/docs/getting-started/v3/whats-new), which builds each into a program of its own. They take it from `xunit.v3.mtp-off`, without Microsoft Testing Platform, since `dotnet test` with VSTest [needs that package](https://xunit.net/releases/v3/4.0.0) on the .NET 10 SDK and later.
- Server host tests open the tray menu window Avalonia uses on Windows, headlessly with `Avalonia.Headless`, and check that it shows every menu item.
- Core and server host tests set `REELROULETTE_DATA_DIR` to a temporary folder, removed when the run ends, so server code they run never falls back to your real data folders. On Linux they also point `XDG_CONFIG_HOME` and `XDG_DATA_HOME` at temporary folders.

### WebUI verification

From `src/clients/web/ReelRoulette.WebUI`:

- `npm ci` (first run)
- `npm run verify`
- `npm run build` auto-syncs shared assets into WebUI `public/`:
  - `assets/logo/favicon.ico` -> `public/favicon.ico`
  - Logo and PWA icons: `scripts/sync-shared-icon.mjs` copies `logo-icon.svg`, `logo-lockup.svg`, `logo-lockup-dark.svg`, `png/pwa-192.png`, `png/pwa-512.png`, `png/pwa-maskable-192.png`, `png/pwa-maskable-512.png`, and `png/apple-touch-icon.png` (180×180) from `assets/logo/` into `public/icons/` as they are. The 192 and 512 px icons are the manifest's `any` and `maskable` icons.
  - `assets/fonts/MaterialSymbolsOutlined.var.ttf` -> `public/assets/fonts/MaterialSymbolsOutlined.var.ttf`
- PWA metadata is kept in `public/` itself, not synced: `manifest.webmanifest` and `sw.js`.
  - `sw.js` (copied to `dist/` root) is registered from `src/main.ts` in secure contexts.
  - Its fetch handler intercepts document navigations only, which satisfies Chromium installability for standalone install on Android Chrome. API calls, the event stream, and media are not intercepted. Chrome installs from the manifest over HTTPS and does not need the worker.
  - `ServerApp` sets `Cache-Control: no-store` for `sw.js` when serving WebUI static files, so updates are not stuck behind caching.
- App version: the build and the tests read the repository's `.version` through `scripts/app-version.mjs`, without its leading `v`, for the Settings tab's Diagnostics; a missing or empty `.version` fails the build
- `scripts/verify-build-output.mjs` checks the build `npm run verify` makes:
  - the page, manifest, service worker, favicon, logos, and Apple touch icon are in `dist/`;
  - each manifest icon's pixel size matches its `sizes`;
  - the built scripts hold the app's version;
  - `index.html` loads its module script from `/assets/`, which the page compares with the server's build;
  - `index.html` keeps the theme boot script;
  - `third-party-licenses.md` names hls.js, preact, and `@preact/signals`.
- The build writes `dist/third-party-licenses.md`, through Vite's `build.license`: each bundled dependency's name, version, license, and license file's text. `stage-webui-assets.ps1` copies it into the server's `wwwroot` with the rest of the build.
- `pwsh ./tools/scripts/verify-web-deploy.ps1` installs the WebUI's packages when needed, as `run-server.ps1` does, builds the WebUI, and starts the server on a free local port.
  - It sets `REELROULETTE_DATA_DIR` to a temporary folder on every OS, plus temporary `XDG_CONFIG_HOME` and `XDG_DATA_HOME` on Linux, so your real data folders are not touched.
  - It checks that the server wrote its log, catalog, and settings there, then stops the server it started and removes that folder.

### Optional system checks

- `dotnet run --project ./src/core/ReelRoulette.Core.SystemChecks/ReelRoulette.Core.SystemChecks.csproj -- --verbose`

### Script tests

- `pwsh ./tools/scripts/tests/test-scripts.ps1` runs on Linux, in a temporary folder it removes afterward:
  - It checks when `webui-packages.ps1` decides the WebUI's packages need installing.
  - It runs `copy-live-data.sh` on data folders it creates, from small git repositories and worktrees it creates, and checks that a copy made from a worktree lands in the main checkout.
  - It runs `run-server.ps1` in such repositories and worktrees, with stand-ins for `npm`, `dotnet`, and `xdg-open`. It checks that the server gets a fresh copy of the data in the main checkout, run from the main checkout or a worktree, with the XDG folders inside it and self-restart off, that the copy is deleted afterward, even when the server fails, and that a copier printing any folder but one of its copies stops the run before the server starts. It also checks that a link the server opens reaches `xdg-open` with your session's own variables, and that the variables the script sets for the server are put back when it ends.
  - It runs `set-release-version.ps1` in small repositories it creates, and checks that it sets every version and this guide's example, and that `-NoDocUpdates` leaves the example as it was.
  - It checks that this guide has exactly one example `set-release-version.ps1` rewrites, as [Release Versioning](#release-versioning) describes.
  - It checks that [Scripts and commands](#scripts-and-commands) names every script in `tools/scripts/` and `tools/scripts/tests/` but `webui-packages.ps1`, that every script it names exists, and that it has an `npm run <name>` item for every WebUI `npm` script but `prebuild`, and none for a script `package.json` doesn't have.

### Release pass

- The release pass uses `docs/checklists/testing-checklist.md`, run with the release skill.

## Auth and Runtime Settings Notes

- Pairing/auth is server enforced via `/api/pair` and runtime policy. It covers `/api` routes only: the WebUI's files and `/runtime-config.json` load for every caller, and the runtime config includes the pairing token only for a caller that pairing already accepts.
- The saved Authentication setting decides whether the server requires pairing, and a saved Shared token is the pairing token.
- **Allow remote connections** (`webRuntime.bindOnLan`) off: the server refuses every request from another device with `403`, directly or through a proxy, on every path, and listens only on localhost from its next start. On: it listens on the LAN from its next start, and other devices pair as usual.
- Localhost means a direct connection from the server machine. A request through a reverse proxy is not localhost, even when the proxy runs on the server machine, and neither is one with no remote address.
- Control routes trust localhost and need the control token from any other address; see the control-plane auth rules in `docs/api.md`. The token is `controlRuntime.adminSharedToken` in `core-settings.json` under the data folder below, generated on first start when none is set.
- Browser-client cookie behavior is controlled by `CoreServer` settings. The WebUI and the API share one origin, directly or through a proxy, so the server has no CORS policy.
- Some settings changes require restart to fully apply (for example port, remote connection, and authentication changes); use `/control/restart` or restart the process.
- Requests keep Kestrel's default body limit of about 30 MB, except the library import's upload (`POST /api/library/import/upload`), which sets its own limit of 1 GiB.

## Reverse proxy and HTTPS

The server serves only HTTP. For HTTPS, which Android needs to install the WebUI as an app, run a reverse proxy on the server machine; the README covers [Tailscale Serve and Caddy](../README.md#installing-reelroulette-as-an-app).

- **Trusted proxies:** the server applies forwarded headers only from loopback (`127.0.0.0/8` and `::1`), one hop. Point the proxy at `http://127.0.0.1:<port>`. A proxy on another machine, or one that connects to the server's LAN address, is not supported: its forwarded headers are ignored, the first request from each such address writes a warning to `last.log`, and the WebUI it serves would call the server over `http://`, which the HTTPS page cannot do.
- **Headers:**
  - `X-Forwarded-For` gives the client's address, used in logs and connected-client lists.
  - `X-Forwarded-Proto` gives the scheme, which marks pairing and control cookies `Secure` over HTTPS and makes `/runtime-config.json` return `https://` URLs.
  - `X-Forwarded-Host`, or the original `Host` passed through, gives the host those URLs use.
  - Tailscale Serve and Caddy send these by default.
  - Any forwarding header makes the request non-local, so a proxy on the server machine must send `X-Forwarded-For`; without any of them, its requests look like direct ones from the server machine.
- **Allow remote connections** must be on, or every request through the proxy gets `403`. It also opens plain HTTP on the LAN at the server's port.
- **Host root:** the WebUI's manifest, service worker, icons, and start URL use root paths, and the WebUI rejects an API base URL with a path.
- **Event stream:** the server sends `X-Accel-Buffering: no` on `/api/events`, so nginx passes events through without buffering. The server pings a stream after 20 seconds with nothing written, so a proxied stream never sits idle, and the WebUI reopens one with nothing on it for 45 seconds, with its last event ID.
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
- Everything else goes only to `last.log`: other `info` entries, such as update checks, tray actions, and each request's own, and at any level the entries about `core-settings.json`, Avalonia's, the WebUI's, and the warning for a request that stops arriving.
- `last.log` doesn't have the messages or stack traces of exceptions logged through `ILogger`, so the console is the only place for those. After a restart from admin or the tray, the new server has no console.
- `last.log` has only the message template of the warnings and errors from loggers outside the app, without the values they fill in, such as paths and URLs. The console shows ASP.NET Core's and other `ILogger` libraries' in full. Avalonia's never reach it.
- The console's levels are `Logging:LogLevel` in ServerApp's `appsettings.json`, and they don't change what `last.log` takes. To see ASP.NET Core's per-request lines on the console for one run, set `Logging__LogLevel__Microsoft.AspNetCore=Information`:
  - `env Logging__LogLevel__Microsoft.AspNetCore=Information pwsh ./tools/scripts/run-server.ps1`
  - The dot in the name rules out the `NAME=value command` form in bash, zsh, and fish.
- Clients send their log entries to the server:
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
- The WebUI logs only through its log API, `api.log`, which `docs/architecture.md` describes with its privacy rules: give each entry a WebUI component, a PascalCase operation, and a fixed message, with counts, flags, and durations in `data`, such as `api.log.info({ comp: "web.app", op: "PairDevice", cat: "access", msg: "Paired.", data: { fromPrompt: true } })`. A failed API request logs itself. A named flow, such as a play or a change to items, also logs its own outcome, under the same trace.
- Connected client/session diagnostics are available in the WebUI's admin section, on its Activity tab, and `/control/status`.

## User data locations

Per-user data uses .NET `Environment.SpecialFolder` mappings:

- **Linux** (XDG): config / roaming (`ApplicationData`) → `~/.config/ReelRoulette/` (includes `library.db`). Local cache (`LocalApplicationData`) → `~/.local/share/ReelRoulette/` (thumbnails in `thumbnails/`, movies' posters in `thumbnails/movie-posters/`, and remux and transcode segments in `streams/`).
- **Windows**: config / roaming (`ApplicationData`) → `%APPDATA%/ReelRoulette/`. Local cache (`LocalApplicationData`) → `%LOCALAPPDATA%/ReelRoulette/` (thumbnails in `thumbnails/`, movies' posters in `thumbnails/movie-posters/`, and remux and transcode segments in `streams/`).

### Server data folder override

- Set `REELROULETTE_DATA_DIR` to run the server against another folder on any OS. The server then keeps its settings, catalog, backups, `last.log`, thumbnails (in `thumbnails/`), and remux and transcode segments (in `streams/`) under that folder and does not use the folders above.
- A relative path resolves against the working directory.
- Setting `APPDATA` does not move anything on Windows, because .NET resolves that folder through the OS.
- Scripts that start a server for verification or smoke testing set this variable to a fresh temporary folder, stop the server they started, and remove that folder afterward, including on failure. On Linux they also set `XDG_CONFIG_HOME` and `XDG_DATA_HOME`.
- `run-server.ps1` sets it to a fresh copy of your live data and deletes the copy when the server stops, as [Running from source](#running-from-source) describes.

### Copy of your data

- `./tools/scripts/copy-live-data.sh` copies the data folder the server uses into a new `artifacts/scratch/live-copies/.work/live-copy-<timestamp>/` folder in the repo's main checkout, and prints that folder's path. It runs on Linux and needs `sqlite3`.
- Run from a git worktree, it still copies into the main checkout, so removing the worktree doesn't remove the copy.
- It finds the folder as the server does: `REELROULETTE_DATA_DIR` when set, otherwise `~/.config/ReelRoulette/` (under `XDG_CONFIG_HOME` when that is set), with thumbnails in `~/.local/share/ReelRoulette/thumbnails/` (under `XDG_DATA_HOME` when that is set).
- It copies `library.db` and the settings file, `core-settings.json`, which holds the server's tokens. `--thumbnails` adds the thumbnails folder, `--logs` adds `last.log` and the rotated logs, `last.log.1` and so on, and `--backups` adds `backups/`.
- It never changes the data, though a server that stops during a copy can leave SQLite's own files beside the catalog:
  - While the server runs, it keeps the catalog open, with its `-wal` and `-shm` files. The script then copies it at once with SQLite's backup from a read-only open, in one read transaction, so the copy is consistent and holds every committed write, even during a refresh.
  - With no server running, a read-only open would leave `-wal` and `-shm` files beside the catalog, so it copies from an immutable open, which writes nothing. That takes no locks, so it keeps the copy only if the catalog didn't change meanwhile, and tries again for up to 30 seconds.
  - A server that is just closing the catalog locks it, so the read-only copy fails. The script then checks the files again and retries, in the same way, and prints SQLite's last error if no try works.
  - A server that stops while the script copies can leave the `-wal` and `-shm` files there. The `-wal` file is empty if the server stopped just before the copy opened the catalog, and holds the last changes if it stopped during the copy. Leave both files in place: the server reads those changes when it next starts, and removes the files when it next stops.
  - A release that doesn't keep the catalog open closes it after every call, so any call can leave those files in the same way, and its next call removes them.
- It takes no destination and refuses any other argument. A run that fails removes its partial copy.
- Delete the copy when you're done with it. A `.work/` folder holds only what can be cleaned up at any time, so move a copy you want to keep out of it.

### Server settings

- The server keeps its settings in `core-settings.json` in the data folder, and its settings backups are `core-settings.json.backup.*` files in `backups/`.
- It reads the file only as it starts, and each save writes every setting it holds, so stop the server before you edit the file by hand.
- Each save writes a temporary file beside it and renames it over `core-settings.json`, so a crash or power loss during a save leaves the previous file or the new one.
- A `core-settings.json` the server can't read when it starts, such as one cut short or edited into invalid JSON, is moved aside to `core-settings.json.unreadable` (or `core-settings.json.unreadable.1`, and so on) before anything is written, `last.log` gets a warning naming it, and the server starts with default settings.
- Default settings turn Allow remote connections off and give the server a new control token, so other devices can't connect until the settings are restored on the server machine.
- While the server runs with default settings that way, it takes no settings backups, so `backups/` keeps only copies of settings that were saved.
- The README's [Troubleshooting](../README.md#the-library-or-settings-went-missing) describes how to restore the settings from a backup.

### Library catalog

- The server opens `library.db` in the roaming directory, or the data folder override, at startup (`user_version` 15), and keeps it open until it stops, so `library.db-wal` and `library.db-shm` stay beside it while the server runs. SQLite empties the log into the catalog about every 4 MiB, and one very large change can leave a larger file until the server stops.
- A `user_version` 2 or 3 catalog, from v0.14.x or earlier, 13, from v0.15.x, 14, from v0.16.x, or 4 through 12, from a development build, is upgraded in place on that start in one transaction, one step per version, and `last.log` records how long it took; an interrupted upgrade leaves the older catalog as it was.
- The upgrade from version 3 clears every stored peak, so the next refresh scans every video with audio again to measure its true peak, one video at a time, which takes hours for a large library on a network share.
- The upgrade from version 14 adds no probe results, so the next refresh probes every video once, a few at a time: about 11 minutes for 20,319 videos on a network share (inferred from rates measured 2026-12-09 on a Ryzen 9 7950X, with the media on a NAS over SMB 3.0 and 2.5 GbE).
- After a newer build has opened a data folder, do not run v0.14.0 against it: v0.14.0 moves a catalog it does not recognize aside and then deletes its backups.
- Presets, profiles, and thumbnail revision, width, and height live in the catalog. Core settings stay in `core-settings.json`.
- `GET /api/library/catalog-checkpoint` writes a standalone copy of `library.db`, with presets, profiles, and thumbnail metadata, which admin's Export Library downloads.
- Admin's Import Library… replaces `library.db` while the server runs, and the Backups card's Restore replaces it with one of the server's backups; each backs up the library it replaces first, as `library.db.backup.*.before-import` or `.before-restore`.
- Server catalog backups are `library.db.backup.*` files in `backups/`.

When the server cannot use its catalog, it keeps running without a library instead of stopping:

- A `library.db`, `library.db.previous`, or `library.db.incoming` saved by a newer version of ReelRoulette (a higher `user_version`) is left exactly as it is. Updating ReelRoulette opens it.
- One of those files that ReelRoulette cannot open or read at the moment, for example because another program holds or locks it or the folder's permissions block it, is also left exactly as it is, since it cannot be checked.
- A `library.db` that is not a database, is corrupt, or has another schema, including a schema version before 2, is moved aside to `library.db.refused` (or `library.db.refused.1`, and so on).
- An upgrade from an older version first backs up `library.db` as `library.db.backup.*.before-upgrade` in `backups/`, at its older version, so the release before can open the backup.
- An upgrade from an older version that cannot run, for example because another program holds the file, leaves `library.db` unchanged, like a file that cannot be read.
- So does a backup before an upgrade that can't be written, for example because the disk is full; the next start tries again.
- An empty `library.db` is created only on a fresh install: no `library.db`, no `library.db.refused*` file, and no `library.db.backup.*` file in `backups/`.

Without a library:

- `last.log` has a warning with the reason.
- When an upgrade, the backup before it, or the read of the schema version failed, a second warning follows with the error.
- The WebUI's admin section shows the reason.
- `/api/version` and `/control/status` report it in `libraryState` and `libraryMessage`.
- Library API routes answer 503 with that message.
- Catalog backups and refresh do not run.
- Settings, logs, restart, stop, and in-app update keep working.
- Admin's Import Library… and the Backups card's Restore keep working, and either one brings a library back while the server runs.

- Catalog backup rotation deletes valid current-version backups beyond the backup count, oldest first.
- The backups taken before an import, a restore, or an upgrade count toward neither the backup count nor the time between backups; the newest two of them stay.
- Backups at another schema version, such as the scheduled backups from before an upgrade, count toward neither the backup count nor the time between backups.
- With the days of daily backups kept at 0, the default, rotation deletes nothing else, so older-version backups stay in `backups/` until you remove them by hand.
- With it above 0, rotation also keeps the newest current- or older-version backup of each of that many dates, today included, and deletes every other current- and older-version backup, so older-version backups age out with their dates.
- Newer-version backups and files rotation does not recognize always stay.

### Restoring a catalog backup by hand

- Admin's Backups card restores a backup while the server runs, with or without a library, and backs up the library it replaces first, so use it when admin opens.
- When it can't, follow the steps in the README's [Troubleshooting](../README.md#the-library-or-settings-went-missing). A backup at an older schema version, from 2, is upgraded when the server starts.
- To start over with an empty library instead, move `library.db`, `library.db.previous`, and `library.db.incoming` with their `-wal` and `-shm` files, every `library.db.refused*` file, and every `library.db.backup.*` file out of the data folder and `backups/`, then start the server.

## Velopack packaging and release

All shipping packages are produced by **`.github/workflows/release.yml`** (tag push or `workflow_dispatch`). The workflow:

- Validates `.version` against the requested tag.
- Builds **ServerApp** self-contained for `win-x64` and `linux-x64`.
- Stages WebUI via **`stage-webui-assets.ps1`**, which copies the built WebUI into the published **`wwwroot`**.
- Bundles Windows FFmpeg and its license text (`runtimes/win-x64/native/FFmpeg-LICENSE.txt`) inline on Windows legs.
- Packs with **`vpk`** and uploads feeds to Backblaze B2; stable tags also mirror **`Setup.exe`** and **`.AppImage`** to GitHub Releases, while update packages and feed JSON stay on B2, and dev releases publish to B2 only.

- Windows output is a per-user **`Setup.exe`** that installs under `%LocalAppData%`, with no MSI and no elevation.
- Linux output is a Velopack **AppImage**-style bundle.
- A stable tag publishes to both `{os}-server` and `{os}-server-dev`, so the dev channel also gets stable releases, and a dev tag publishes only to `{os}-server-dev`.
- Windows release legs run on GitHub-hosted runners; packing for Windows locally is optional.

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

- With no argument, the script publishes and `vpk pack`s a server AppImage (matching the workflow shape), using the workflow's `vpk` version, which it installs once under `artifacts/velopack-smoke/tools/` without touching a global `vpk` (override with `VPK_VERSION`). Pass an AppImage's path to check that one instead.
- It always runs the AppImage headlessly with `--appimage-extract-and-run`, which extracts it into the script's temporary folder, so it needs no FUSE. The script deletes that folder when it ends.
- It checks `/health`, `/api/version`, `/control/status`, the WebUI's main page, and `/control/access`, that a library import's upload over 30 MB isn't refused for its size, and the menu entry and icons.
- It sets `REELROULETTE_DATA_DIR`, `XDG_CONFIG_HOME`, and `XDG_DATA_HOME` to temporary folders, so menu registration and settings do not touch your real `~/.config` or `~/.local/share` tree.

## Release Versioning

Repo-root **`.version`** holds the canonical release version as a single v-prefixed semver2 line (for example `v0.12.0-dev`). Use one command to align release-version surfaces:

- `pwsh ./tools/scripts/set-release-version.ps1 -Version v0.20.0-dev.1`
- Omit `-Version` to read `.version` and fan out without changing the file.
- `.version` keeps the leading `v`, and the files below get the version without it, except this guide's example.
- By default, the script also runs `npm run generate:contracts` in WebUI, runs solution build/test plus WebUI verify and `verify-web-deploy.ps1`, and updates the command example above to the new version.
- Use `-NoDocUpdates` to leave that example unchanged.
- Use `-NoRegenerateContracts` and/or `-NoRunVerify` to skip contract regeneration or the verify steps respectively.
- It stops with an error if this guide no longer has that example, after it has already changed the files below.

This updates:

- `.version` (when `-Version` is supplied)
- OpenAPI `info.version`
- server `assetsVersion` in `/api/version` response
- release-version test fixtures
- server app project `<Version>`
- this guide's command example

GitHub / B2 release flow:

1. Run `set-release-version.ps1` with the release's version.
2. Cut the changelog with `pwsh ~/.claude/skills/tracker/scripts/cut-changelog.ps1 -Version {VERSION} -Name "{Release Name}"`, which moves `[Unreleased]` into the release section and updates the footer compare links. It changes nothing if `[Unreleased]` is empty, the version already exists, or a heading is not one of the standard six.
3. Commit and push.
4. Create and publish the GitHub release for the **`v*`** tag matching `.version`, on that commit, with its release notes. Publishing it creates the tag, and **`release.yml`** then builds all matrix legs and publishes to B2 (stable also uploads to GitHub).

Reset testing checklist state, including `Failed:`, `Skipped:`, `Pending:`, and `Covered:` notes, for a fresh run. Release version is filled from `.version` without its `-dev.N` suffix:

- `pwsh ~/.claude/skills/tracker/scripts/reset-checklist.ps1`
- `pwsh ~/.claude/skills/tracker/scripts/reset-checklist.ps1 -KeepMetadata`

### Milestone checks

Check `MILESTONES.md` and `docs/history.md` against the tracker skill's format and upkeep rules. The checker only reads, so it can run at any time:

- `pwsh ~/.claude/skills/tracker/scripts/check-milestones.ps1`, run from the repo or a worktree, checks `MILESTONES.md` and `docs/history.md` against the tracker skill's rules: the release sections and the milestones' IDs in them, the entries' format and references, and the history's layout of dated sections, newest first, with one to eight one-line bullets per entry.
- `-BaseRef <ref>` also checks that the history only grew at the top since `<ref>`, that each newly completed milestone was in `MILESTONES.md` there, and that each milestone started there kept its ID and left only by completing. On a branch, pass its merge base with main, `$(git merge-base main HEAD)`; on main, `HEAD`.
- `-BaseRef <previous release tag> -Release` does the same across a release, allowing completed milestones that were planned after the tag.
- A base from before the project kept `docs/history.md` is refused, so run without `-BaseRef` when comparing against one, as the tracker skill describes.

### Doc checks

- `pwsh ~/.claude/skills/tracker/scripts/check-docs.ps1`, run from the repo or a worktree, checks every tracked Markdown file but the planning and history docs for lines over 800 characters, outside fenced code and tables, and `docs/architecture.md` for its 50,000-character budget. It only reads.

## Troubleshooting

- WebUI changes not appearing:
  - `run-server.ps1` rebuilds the WebUI on every run, so stop it and run it again. A server started with `dotnet run` serves the WebUI only when `ServerApp__WebUiStaticRootPath` points at a WebUI build, such as the WebUI's `dist` or the copy `run-server.ps1` makes.
- Velopack release workflow failures:
  - confirm `.version` matches the tag; inspect the failing matrix leg log (Windows ffprobe gate, FFmpeg license gate, or pack/upload steps).
- Packaged Linux server smoke failures:
  - re-run `./tools/scripts/verify-linux-packaged-server-smoke.sh` and inspect server stdout/stderr from the script.

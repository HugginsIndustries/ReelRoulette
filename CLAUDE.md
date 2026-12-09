# ReelRoulette rules

This file holds only what ReelRoulette needs. The developer's standard rules apply on top of it: `~/.claude/CLAUDE.md`, `~/.claude/rules/`, and the user-level skills. Where this file says so, it overrides them. `AGENTS.md` is a symlink to this file, for agents other than Claude.

## Project

- ReelRoulette is a media server with one client, the WebUI, on every device.
- The developer is its only known user.
- Because the WebUI is the only client, the OpenAPI contract can add, rename, or remove fields and routes, as long as the WebUI and its generated types change in the same commit.
  - Contract changes get their own slices.
  - The server needs no refusal matching a nonsense combination the WebUI already blocks.
- **One schema version per release.** A release that changes the catalog gets one new schema version, with one upgrade step from the last release's version. Each milestone in the release that changes the catalog extends that step in place until the release ships, since only a released build opens the developer's library. A planned milestone says it extends its release's upgrade step, and may name a version already in the code.

## Docs

Each doc has one job. Move text found in the wrong doc.

- `README.md`: installing and using ReelRoulette on Windows and Linux, for end users, with troubleshooting.
- `CONTEXT.md`: current implemented capabilities across the server and the WebUI.
- `MILESTONES.md`, `ISSUES.md`, and `TODO.md`: the tracker, in the tracker skill's format, with `TODO.md` holding anything too small for a milestone.
- `docs/history.md`: what landed on main, by date, newest first, in the tracker skill's format.
- `docs/design.md`: the product's lasting design decisions: what it does and why.
- `CHANGELOG.md`, `RELEASE-NOTES.md`, and `docs/checklists/testing-checklist.md`: the release records and the release pass.
- `docs/architecture.md`: the architecture and its rationale.
- `docs/api.md` and `shared/api/openapi.yaml`: API behavior, and the contract's source of truth.
- `docs/domain-inventory.md`: the implementation surface, and who owns each part.
- `docs/dev-setup.md`: development setup, every script and command, verification, and release details.

Keep these current-state docs in sync, in the same change:
- `CONTEXT.md`, `README.md`, `docs/architecture.md`, `docs/api.md`, `docs/dev-setup.md`, and `docs/domain-inventory.md`;
- the testing checklist's Smoke and Release Flow items, when the workflows they check change.

## Commands

These run without approval:

- `dotnet build ReelRoulette.sln` and `dotnet test ReelRoulette.sln`. Stop if the build fails.
- `dotnet run --project src/core/ReelRoulette.Core.SystemChecks -- --verbose`. The solution build compiles SystemChecks, but its checks run only when it's started, so check it for anything renamed or removed.
- `npm run generate:contracts`, `npm run verify`, and the scripts `verify` runs, in `src/clients/web/ReelRoulette.WebUI`.
- `pwsh ./tools/scripts/tests/test-scripts.ps1`. It:
  - checks `webui-packages.ps1`'s install decision;
  - runs `copy-live-data.sh` and `set-release-version.ps1` against folders and small repos it creates;
  - runs `run-server.ps1` with stand-in tools;
  - checks that `docs/dev-setup.md` lists every script and npm script and has the version example `set-release-version.ps1` rewrites.
- `./tools/scripts/copy-live-data.sh`, with `--thumbnails` or `--logs` when needed. It copies the developer's live data folder into a new `artifacts/scratch/live-copy-<timestamp>/` folder in the main checkout, even when run from a worktree, and prints its path.
- `./tools/scripts/verify-linux-packaged-server-smoke.sh`, which runs an isolated packaged server, and `pwsh ./tools/scripts/verify-web-deploy.ps1`.
  - Each runs `npm ci` first when the WebUI's packages are missing or older than `package-lock.json`. For the smoke test, that's only when it builds its own AppImage.
  - When it would, ask before running it.
- `pwsh ./tools/scripts/set-release-version.ps1 -Version {VERSION} -NoRunVerify`, when asked to set the version.
- `sqlite3 -readonly`, against a copy in `artifacts/scratch/`.
- `pwsh ~/.claude/skills/tracker/scripts/check-docs.ps1`: the current-state docs' line limit and the architecture doc's size.

Checks for a change:
- the build and tests, for code;
- `npm run verify`, for WebUI or contract changes;
- SystemChecks, for Core changes;
- `check-docs.ps1`, for docs changes.

## Data safety

- **Live data:** never open, write to, or run anything against the developer's live config, library, or settings folders, except `copy-live-data.sh`, which only reads them. To measure or inspect their data, work on the copy it makes, and isolate tests and experiments from real settings.
- **Only a released build opens the real data.** The developer's library runs on the installed release until the next one ships, since main and every branch can hold an upgrade step that's still changing. Main, branches, and dev builds run only on a copy of the data, except the release pass's last dev build, right before the release, which counts as released: the developer installs it on their real library for the manual pass, after backing the library up. `run-server.ps1` always runs on a fresh copy, from the main checkout and from a worktree.
- **Verification and smoke scripts** under `tools/scripts/` that start a server:
  - Isolate application data in a fresh temporary directory per run, and remove it afterward, including on failure. Set `REELROULETTE_DATA_DIR` to it on every OS, and on Linux also `XDG_CONFIG_HOME` and `XDG_DATA_HOME`, since desktop integration such as autostart and menu entries uses those.
  - Stop the server they started, by its handle or PID, before removing the directory, including on failure and interrupt: a graceful shutdown with a short timeout, then a forced kill.
  - Never point them at the developer's real settings tree.
- **Tests never read or write the developer's real settings, or send logs to a running server.** The Core tests get this from `TestIsolation`'s module initializer, which the ServerApp tests also compile. A new test project needs the same.
- **Test paths:** a test that resolves a path with `Path.GetFullPath`, or remaps it, roots it under the test's temp directory with `Path.Combine`, never a hard-coded Unix root like `/media`, since CI runs on Windows. Literals only stored and compared as text are fine.
- **Test waits:** a Core test that waits for something uses `TestWait.Limit`, directly or through `TestWait`'s other waits, never a shorter limit, since CI's Windows disk can stall for seconds.
- **Checking a server stopped:** when validating process-lifecycle or smoke-script changes, check liveness and cleanup only in ways that change nothing, such as `kill -0` or a port query scoped to the verification port. Never signal the developer's own server.

## Testing a branch

A branch the developer tests, by the rule in `~/.claude/CLAUDE.md`, runs from its worktree on a copy of their data:
1. Stop the installed server.
2. Run `pwsh <worktree>/tools/scripts/run-server.ps1`, with the worktree's full path. It runs the branch's server on a fresh copy of the live data, on the usual port, so the phone and iPad connect as usual, and deletes the copy when it stops.
3. Start the installed server again afterward.

What to know while testing:
- Only the catalog, the settings, and the thumbnails, posters included, are copied. The media files are the real ones, so moving or deleting files acts on them.
- Each device's browser storage is shared with the installed server.
- Restart in the app only stops the server.

## Code and product rules

- **Layers:**
  - The WebUI orchestrates and renders; domain logic lives in `ReelRoulette.Core` and the server's services.
  - Server-backed flows stay API-first, with no client-local changes or fallback authority.
  - The server decides random selection and what can play.
- **Shared rules:** when a rule must behave identically in C# and the WebUI, implement it in each next to its counterpart, and lock both to one shared fixture under `shared/fixtures/`.
- **Logging:** add `last.log`-based logging where appropriate.
- **Names:** "WebUI" is an internal name, for code, comments, logs, developer docs, and commit messages. Text users see says "ReelRoulette", the changelog and release notes included.
- **Styling:** controls take the shared classes in the WebUI's `styles.css`, such as `.btn`, `.icon-btn`, and `.ctl`, and their shared variants.
  - A new button is an icon button (`.icon-btn`) with a tooltip, as the tabs' Discard changes and Apply are, unless its design says otherwise.
- **Failures:** a failure users see is worded with `requestFailure` and the helpers beside it in `api/serverRequest.ts`. Status codes go only to `last.log`. The server's `error` reasons that a user can meet are full sentences written for users.
- **Blocked settings:** settings that can't work together use the validation pattern, as Favorites only with Blacklisted only does.

## Worktrees

- **Packages:** when a session starts in a new worktree, a hook copies the WebUI's `node_modules` from the main checkout. If it says it couldn't, or a merge changed the WebUI's `package-lock.json`, ask before running `npm ci` in `src/clients/web/ReelRoulette.WebUI`.
- **Contracts:** after resolving `shared/api/openapi.yaml`, run `npm run generate:contracts`.

## Release

- **Version:** `.version`, set with `set-release-version.ps1 -Version v{VERSION} -NoRunVerify`, or `v{VERSION}-dev.N` for a dev build. It changes the server's code, its tests, and the API contract, so then run `dotnet test ReelRoulette.sln` and `npm run verify`.
- **Standard test environment:**
  - the CachyOS desktop, running the server, with the WebUI in Firefox;
  - the Pixel 8 Pro, with the WebUI installed from Chrome, over Tailscale;
  - the iPad Pro, with the WebUI installed from Safari, over Tailscale;
  - a Windows 11 VM, for the server's Setup.exe install and the in-app update from the previous release. Windows is best effort: one quick VM check per release, and nothing that also works on Linux needs the VM.
- **Publishing:**
  - `release.yml` builds the Windows and Linux servers with Velopack, for the dev and stable channels. It uploads them to B2, and mirrors a stable release to GitHub, where the only attached files are the AppImage and the Setup.exe.
  - After the squash merge, CI must pass on Linux and Windows.
  - The developer then creates the GitHub release on that commit: tag `v{VERSION}`, title `v{VERSION} — {Release Name}`, and the release notes entry as its body. Creating it tags the commit and runs `release.yml`.
- **History:** `docs/history.md`'s older entries describe tooling and a desktop client that have since been retired. Treat them as history, not instructions. Packaging is Velopack through `release.yml`. The Inno, AppImage, portable, and install scripts no longer exist, and the WebUI is the only client.

## For the advisor

- These areas are risky by default, so a read-only report comes before any change: the OpenAPI contract, Core filtering and randomization, library scanning, fingerprints and path remapping, SSE event flow, auth, logging privacy, audio, and packaging and CI. Changes that cross the server and the WebUI count as wide-reaching.
- For each change, note whether it needs a Windows VM check at release, and if so, that it's in the testing checklist's Manual checks.

## Overrides

- **No compatibility code** (`~/.claude/rules/code-and-tests.md`): add or keep no code, contract fields, tests, or docs for old clients or leftover old data, such as retired fields in saved presets, and never give them as a reason for a design. The exception is upgrades for the developer's own catalog and server settings, which still run.

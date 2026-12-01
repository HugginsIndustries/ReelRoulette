# ReelRoulette Testing Checklist

This checklist is the pre-release pass: automated checks, a short smoke test, checks for this release's changes, and the release flow. Regression coverage comes from automated tests.

**Rule:** Every item is a check that passes or fails. Roadmap text and future work go in `MILESTONES.md`, and known issues in `ISSUES.md`, not here.

**Rule:** One line per check. Do not repeat implementation details, file paths, or platform notes that other docs already cover.

**Rule:** A manual check describes something a person can see or do in the apps. An agent check is something an agent can confirm from the repo, its docs, or the release workflow's runs. Other behavior that is only visible in code, logs, or API responses belongs in automated tests, not in this list.

**Rule:** A failed or skipped check stays unticked and gets a `Failed:` or `Skipped:` sub-bullet that says what happened and names the issue in `ISSUES.md` or the backlog item in `MILESTONES.md` that tracks it.

**Rule:** An agent check that can't be verified yet during the pass, for example because this version has no release run, stays unticked and gets a `Pending:` sub-bullet that says why. It is verified when finishing the release, and the note is removed.

Run `pwsh ./tools/scripts/reset-checklist.ps1` to clear check states and `Failed:`, `Skipped:`, and `Pending:` notes, and fill in the date and version, before a new pass.

## Test Run Metadata

- Test date/time: 2026-12-01 03:35:35
- Tester: Christian Huggins
- Release version: v0.15.0
- Environment (OS + device(s) + browser(s)): CachyOS desktop (server, WebUI in Firefox); CachyOS laptop on home LAN (WebUI in Firefox via .local); Pixel 8 Pro (WebUI installed from Chrome, over Tailscale); iPad Pro 13-inch M4 (WebUI installed from Safari, over Tailscale); Windows 11 VM (server, quick check after the in-app update from the previous release)

---

## Automated Checks

An agent runs these and ticks them.

- [x] `dotnet build ReelRoulette.sln` passes.
- [x] `dotnet test ReelRoulette.sln` passes.
- [x] `dotnet run --project src/core/ReelRoulette.Core.SystemChecks -- --verbose` passes.
- [x] `npm run verify` passes in `src/clients/web/ReelRoulette.WebUI`.
- [x] `./tools/scripts/verify-linux-packaged-server-smoke.sh` passes.
- [x] `pwsh ./tools/scripts/verify-web-deploy.ps1` passes.
- [x] `pwsh ./tools/scripts/tests/test-scripts.ps1` passes.
- [x] `pwsh ./tools/scripts/check-milestones.ps1 -BaseRef {previous release tag} -Release` passes.
- [x] Workflow YAML files in `.github/workflows` are valid, and default CI runs build, test, and web verify.
- [x] `release.yml` runs on a tag and on `workflow_dispatch`, and publishes Velopack feeds.
- [x] Docs review: `AGENTS.md`, `README.md`, `CONTEXT.md`, `MILESTONES.md`, `docs/api.md`, `docs/architecture.md`, `docs/dev-setup.md`, and `docs/domain-inventory.md` match current behavior.
- [x] Docs review: the changelog section being released follows the style note at the top of `CHANGELOG.md`, and the `RELEASE-NOTES.md` entry follows its style guide.
- [x] Docs review: this checklist matches current features and workflows.

## Smoke

A quick pass over the basics no automated test covers end to end.

- [ ] The WebUI loads, browses the library, and plays a video in a desktop browser.
- [ ] The WebUI loads, browses the library, and plays a video on a phone.
- [ ] The server starts with its tray icon, and tray **Restart Server** and **Stop Server / Exit** work.
- [ ] The WebUI's admin section opens and shows the server's version and how long it has been running.

## Release Specific

> Add checks for features or changes in the current release. They are cleared when the next release is promoted. A check that should run every release becomes an automated test.

### Agent checks

An agent verifies these from the repo, its docs, or the release workflow's runs during the pass, and ticks them.

- [ ] On Linux and Windows, the release publishes only the server, and the Windows package carries FFmpeg's license text, checked in a dev-channel release run of `release.yml`.
  - Pending: needs a new dev release, since the only v0.15.0 run, v0.15.0-dev.1 on 2026-10-07, still built the desktop app.

- [ ] The Linux and Windows publish steps of a dev-channel release run of `release.yml` succeed without `ErrorOnDuplicatePublishOutputFiles=false`.
  - Pending: needs a new dev release, since the only v0.15.0 run, v0.15.0-dev.1 on 2026-10-07, came before that setting was removed.

- [x] The v0.15.0 release notes say the desktop app is no longer released and that ReelRoulette in the browser replaces it.

- [x] The v0.15.0 release notes tell users to reload any open ReelRoulette page after updating the server, since an open page keeps the old API version until it's reloaded.

### Manual checks

These need a person, real devices, or the Windows VM.

- [x] On the Linux desktop, a library kept since the first version has come through every update.
- [x] On the Linux desktop, adding a source brings in its files, and removing it leaves them on disk.
- [x] On the Linux desktop, duplicate review keeps the chosen copy and deletes only the others.
- [x] On the Linux desktop, an exported library imports, and restoring the backup marked "(before import)" brings back the earlier library.
- [x] In Firefox on the desktop, several library items can be tagged and rated together, and Delete files… deletes only the selected files.
- [x] Installing from Chrome on the Pixel and Safari on the iPad adds ReelRoulette with its new icon and no browser bars, and nothing is cut off, upright or on its side.
- [x] In both installed apps, double-tapping seeks, pinching resizes the library grid, dragging a tag category by its handle reorders it, and a long press opens the app's menu, with no page zoom or selected text.
- [x] On the iPad, the volume slider and a two-finger drag change the volume without crackles.
- [x] On the iPad, a half-star rating set by tapping or dragging shows on the desktop.
- [x] On the iPad, Delete file… asks for the control token, then deletes only that file.
- [x] On the desktop, the Pixel, and the iPad, loud and quiet videos play at about the same volume without distortion.
- [x] Presets saved or updated on the desktop or the Pixel show on the other without a reload.
- [x] With a different profile on the desktop and the iPad, each shows only its own sources, and each keeps its own filter and settings after a reload.
- [ ] On the Windows VM, after the in-app update to the dev release, a quick look shows the new logo on the tray icon and the shortcut, a video plays, and Show in File Manager opens Explorer with the file selected.

## Release Flow

During the pass, on the release's dev build:

- [ ] Server in-app update from the previous release: the check finds the new version without downloading, Download reaches ready, and Apply & Restart relaunches on it, on Linux and Windows; on Linux, menu entries still launch the updated AppImage.

When finishing the release, an agent ticks these:

- [ ] Version set with `pwsh ./tools/scripts/set-release-version.ps1 -Version {VERSION}`, and `.version` matches the tag you will push.
- [ ] `CHANGELOG.md` `[Unreleased]` is cut into the new release section titled with the release name, and a fresh `[Unreleased]` with empty headings is above it.
- [ ] `CHANGELOG.md` footer links: `[Unreleased]` compares the new version with `HEAD`, and a new line for this version compares the previous version with it.
- [ ] `RELEASE-NOTES.md` has the new release entry, it follows the style guide at the top of that file, and its Verification section is filled in from this pass.

After committing the release, before tagging:

- CI passes on that commit, on both Linux and Windows.

After tagging, keep an eye on:

- `release.yml` finishing on Windows and Linux for the server.
- The GitHub release having only `Setup.exe` and `.AppImage`, plus source archives.
- An installed previous release finding and applying this update in-app.

## Sign-Off

- Overall result:
  - [ ] PASS
  - [ ] FAIL
- [ ] All failures and skipped checks documented.
- [ ] Ready to tag.

# ReelRoulette Testing Checklist

The release pass: automated checks, a short smoke test, checks for this release's changes, and the release flow. Regression coverage comes from automated tests. Its rules are in the tracker skill, and `pwsh ~/.claude/skills/tracker/scripts/reset-checklist.ps1` resets it before a new pass.

## Test Run Metadata

- Test date/time: 2026-12-16 01:13:01
- Tester: Christian Huggins
- Release version: v0.17.0
- Environment (OS + device(s) + browser(s)): CachyOS desktop (server, WebUI in Firefox); Pixel 8 Pro (WebUI installed from Chrome, over Tailscale); iPad Pro 13-inch M4 (WebUI installed from Safari, over Tailscale)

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
- [x] `pwsh ~/.claude/skills/tracker/scripts/check-milestones.ps1 -BaseRef v0.16.0 -Release` passes.
- [x] Workflow YAML files in `.github/workflows` are valid, and default CI runs build, test, and web verify.
- [x] `release.yml` runs on a tag and on `workflow_dispatch`, and publishes Velopack feeds.
- [x] Docs review: `CLAUDE.md`, `README.md`, `CONTEXT.md`, `MILESTONES.md`, `docs/api.md`, `docs/architecture.md`, `docs/dev-setup.md`, and `docs/domain-inventory.md` match current behavior.
- [x] Docs review: the changelog section being released follows the tracker skill's changelog style, and the `RELEASE-NOTES.md` entry follows the release skill's format and style.
- [x] Docs review: this checklist matches current features and workflows.

## Smoke

A quick pass over the basics no automated test covers end to end.

- [x] The WebUI loads, browses the library, and plays a video in a desktop browser.
  - Covered: in normal use (the developer, 2026-12-16).
- [x] The WebUI loads, browses the library, and plays a video on a phone.
  - Covered: in normal use (the developer, 2026-12-16).
- [x] The server starts with its tray icon, and tray **Restart Server** and **Stop Server / Exit** work.
  - Covered: in normal use (the developer, 2026-12-16).
- [x] The WebUI's admin section opens and shows the server's version and how long it has been running.
  - Covered: in normal use (the developer, 2026-12-16).

## Release Specific

> Add checks for features or changes in the current release. They are cleared when the next release starts. A check that should run every release becomes an automated test.

### Agent checks

An agent verifies these from the repo, its docs, or the release workflow's runs during the pass, and ticks them.

- [ ] The final build upgrades a fresh copy of the developer's live catalog from schema 14 to 15, keeping every item, tag, preset, and play count, and each profile's Repeat one stops autoplay choice, after writing its `library.db.backup.*.before-upgrade` backup at schema 14.
  - Pending: it needs the final build, which Part 2 sets.

### Manual checks

These need a person or real devices.

- [ ] Play and seek a video during the first refresh after installing, and it plays as usual.
- [ ] On the iPad, a video paused for over an hour plays on from its place, its picture staying on screen while it reconnects.
- [x] A full movie plays through, with a few seeks, on the desktop, the phone, and the iPad.
  - Covered: in normal use (the developer, 2026-12-16).
- [ ] On the iPad, a YouTube VP9 MP4 that Safari rejects plays through the server's transcode.
- [x] On the iPad, a film in an MKV with AC-3 or E-AC-3 audio plays through the server's remux.
  - Covered: in normal use (the developer, 2026-12-16).
- [ ] Two devices playing converted videos at once both play smoothly.
- [x] In Firefox on Linux, with Enhanced audio on, a film with 7.1 sound plays with its dialogue, and a film and a TV episode muxed by mkvmerge play smoothly, through a seek partway.
  - Covered: in normal use (the developer, 2026-12-16).
- [ ] On the phone and the iPad, a Library tile rested on for a moment drags onto the Queue tab's icon, the Queue tab shows, and the tile drops between two tiles of the queue's grid, while a quick swipe still scrolls the Library.
- [ ] On the phone and the iPad, queue tiles glide apart smoothly as a tile drags over the grid, and a tile dragged off the grid leaves the queue.
- [ ] On the desktop, Ctrl+wheel over the queue's grid zooms it and leaves the Library's zoom as it was.
- [ ] With Autoplay on, picks fill the queue's end, before and while a file plays, on the desktop, the phone, and the iPad.

## Release Flow

During the pass, on the release's dev build:

- [ ] Server in-app update from the previous release: the check finds the new version without downloading, Download reaches ready, and Apply & Restart relaunches on it, on Linux, where menu entries still launch the updated AppImage.

When finishing the release, an agent ticks these:

- [ ] Version set with `pwsh ./tools/scripts/set-release-version.ps1 -Version v{VERSION} -NoRunVerify`, and `.version` matches the release's tag.
- [ ] `CHANGELOG.md` `[Unreleased]` is cut into the new release section titled with the release name, and a fresh `[Unreleased]` with empty headings is above it.
- [ ] `CHANGELOG.md` footer links: `[Unreleased]` compares the new version with `HEAD`, and a new line for this version compares the previous version with it.
- [ ] `RELEASE-NOTES.md` has the new release entry, it follows the release skill's format and style, and its Verification section is filled in from this pass.

After the squash merge:

- CI passes on the merge commit, on both Linux and Windows.

After publishing the release, keep an eye on:

- `release.yml` finishing on Windows and Linux for the server.
- The GitHub release having only `Setup.exe` and `.AppImage`, plus source archives.
- An installed previous release finding and applying this update in-app.

## Sign-Off

- Overall result:
  - [ ] PASS
  - [ ] FAIL
- [ ] All failures and skipped checks documented.
- [ ] Ready to publish.

# ReelRoulette Testing Checklist

The release pass: automated checks, a short smoke test, checks for this release's changes, and the release flow. Regression coverage comes from automated tests. Its rules are in the tracker skill, and `pwsh ~/.claude/skills/tracker/scripts/reset-checklist.ps1` resets it before a new pass.

## Test Run Metadata

- Test date/time: 2026-12-31 21:13:16
- Tester: Christian Huggins
- Release version: v0.19.0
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
- [x] `pwsh ~/.claude/skills/tracker/scripts/check-milestones.ps1 -BaseRef v0.18.0 -Release` passes.
- [x] Workflow YAML files in `.github/workflows` are valid, and default CI runs build, test, and web verify.
- [x] `release.yml` runs on a tag and on `workflow_dispatch`, and publishes Velopack feeds.
- [x] Docs review: `CLAUDE.md`, `README.md`, `CONTEXT.md`, `MILESTONES.md`, `docs/api.md`, `docs/architecture.md`, `docs/dev-setup.md`, and `docs/domain-inventory.md` match current behavior.
- [x] Docs review: the changelog section being released follows the tracker skill's changelog style, and the `RELEASE-NOTES.md` entry follows the release skill's format and style.
- [x] Docs review: this checklist matches current features and workflows.

## Smoke

A quick pass over the basics no automated test covers end to end.

- [ ] The WebUI loads, browses the library, and plays a video in a desktop browser.
- [ ] The WebUI loads, browses the library, and plays a video on a phone.
- [ ] The server starts with its tray icon, and tray **Restart Server** and **Stop Server / Exit** work.
- [ ] The WebUI's admin section opens and shows the server's version and how long it has been running.

## Release Specific

> Add checks for features or changes in the current release. They are cleared when the next release starts. A check that should run every release becomes an automated test.

### Agent checks

An agent verifies these from the repo, its docs, or the release workflow's runs during the pass, and ticks them.

- [x] CI passes on Linux and Windows on the commit with both of this release's changes.
  - It passed on its second attempt (run 53089184440). On the first, one Windows test failed, `TmdbPosterTests.Refresh_RemovesThePosters…(token: False)`, which kept a poster it should have removed. It hasn't been reproduced.

### Manual checks

These need a person or real devices.

- [ ] A refresh of the real library finishes, and the **Library refresh** card shows nothing removed that you didn't remove yourself.
- [ ] After the server is stopped and started again, the library is as it was, with a change made just before the stop.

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

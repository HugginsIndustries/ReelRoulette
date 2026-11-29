# ReelRoulette Testing Checklist

This checklist is the pre-release pass: automated checks, a short smoke test, checks for this release's changes, and the release flow. Regression coverage comes from automated tests.

**Rule:** Every item is a check that passes or fails. Roadmap text and future work go in `MILESTONES.md`, and known issues in `ISSUES.md`, not here.

**Rule:** One line per check. Do not repeat implementation details, file paths, or platform notes that other docs already cover.

**Rule:** A manual check describes something a person can see or do in the apps. An agent check is something an agent can confirm from the repo, its docs, or the release workflow's runs. Other behavior that is only visible in code, logs, or API responses belongs in automated tests, not in this list.

**Rule:** A failed or skipped check stays unticked and gets a `Failed:` or `Skipped:` sub-bullet that says what happened and names the issue in `ISSUES.md` or the backlog item in `MILESTONES.md` that tracks it.

**Rule:** An agent check that can't be verified yet during the pass, for example because this version has no release run, stays unticked and gets a `Pending:` sub-bullet that says why. It is verified when finishing the release, and the note is removed.

Run `pwsh ./tools/scripts/reset-checklist.ps1` to clear check states and `Failed:`, `Skipped:`, and `Pending:` notes, and fill in the date and version, before a new pass.

## Test Run Metadata

- Test date/time: 2026-10-06 15:35:45
- Tester: Christian Huggins
- Release version: v0.14.1
- Environment (OS + device(s) + browser(s)): CachyOS desktop (server, WebUI in Firefox); CachyOS laptop on home LAN (WebUI in Firefox via .local); Pixel 8 Pro (WebUI in Firefox over Tailscale); iPad Pro 13-inch M4 (WebUI installed from Safari, over Tailscale); Windows 11 VM (server, Setup.exe install and in-app update from the previous release)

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

- [x] The WebUI loads, browses the library, and plays a video in a desktop browser.
- [x] The WebUI loads, browses the library, and plays a video on a phone.
- [x] The server starts with its tray icon, and tray **Restart Server** and **Stop Server / Exit** work.
- [ ] The WebUI's admin section opens and shows the server's version and how long it has been running.

## Release Specific

> Add checks for features or changes in the current release. They are cleared when the next release is promoted. A check that should run every release becomes an automated test.

### Agent checks

An agent verifies these from the repo, its docs, or the release workflow's runs during the pass, and ticks them.

- [ ] Mockup gap audit: every screen in `docs/mockups/reelroulette/` matches the release's WebUI, admin section, and recovery page, and each difference found is fixed in the mockup or recorded as a backlog item in `MILESTONES.md`.

- [ ] On Linux and Windows, the release publishes only the server, and the Windows package carries FFmpeg's license text, checked in a dev-channel release run of `release.yml`.

- [ ] The Linux and Windows publish steps of a dev-channel release run of `release.yml` succeed without `ErrorOnDuplicatePublishOutputFiles=false`.

- [ ] The v0.15.0 release notes say the desktop app is no longer released and that ReelRoulette in the browser replaces it.

- [ ] The v0.15.0 release notes tell users to reload any open ReelRoulette page after updating the server, since an open page keeps the old API version until it's reloaded.

### Manual checks

These need a person, real devices, or the Windows VM.

- [ ] Mockup side by side: with `docs/mockups/reelroulette/` and the release's app open side by side on a desktop browser and on a phone, each screen looks as the mockup shows it, and each difference found is fixed in the mockup or recorded as a backlog item in `MILESTONES.md`.

- [ ] Behind `tailscale serve` and one other HTTPS proxy, the WebUI and its admin section connect, pair, browse, and play, and the server treats them as remote.
- [ ] On Android Chrome over HTTPS through each proxy, with the default auth mode, choosing Install (not Create shortcut) adds the WebUI to Settings → Apps and opens it standalone with its icon; iOS Add to Home Screen and desktop browser install still open standalone.
- [ ] After the Preact migration, the player, the library, filter, presets, and tag editor in the side panel's tabs, and Auto Tag work as in the previous release apart from the side panel's, its Library, Filter, and Tags tabs', and Auto Tag's own changes and the player's Auto-Pause, scrub bar, time, and Mute changes, in and out of fullscreen, on a desktop browser, the iPad in Safari, an Android phone, and as an installed app.
- [ ] With the dev release installed on Windows and Linux, the server's executable, shortcut, tray, and Linux menu icons show the new logo, and the WebUI's tab icon and its installed app icon on Android and iOS show it too. On Windows, check the server executable's icon in Explorer at small, medium, large, and extra large icon views, and the tray icon, since `app.ico` stores every size as PNG.
- [ ] In the WebUI, Favorites excluded and Blacklisted only each limit browse and random play as named.
- [ ] In the WebUI's Filter tab, on a desktop browser and a phone in both themes, a flagged duration's tooltip shows beside its red icon and inside the screen while the pointer is on the icon, after a tap on it, and while the field has focus.
- [ ] Every in-app dialog matches the WebUI's theme and works in an installed web app on desktop and on mobile, including in fullscreen.
- [ ] From the admin section, start a refresh, change refresh and backup settings, scan and apply duplicates with Keep All and with a chosen file, and clear all playback stats, and the library updates.
- [ ] In the installed app on Android and iOS, dragging a tag category and a preset by its handle reorders them, and a drag that starts elsewhere on a row scrolls.
- [ ] On Linux and Windows, from the admin section, add a source by its server path, then rename, disable, refresh, and remove it, and other open WebUI sessions update without a reload.
- [ ] On a phone, a tablet, and a desktop browser, and as an installed app on Android and iOS, the panel opens beside the player or as an overlay by width, and a phone on its side fills the screen with the player.
- [ ] As an installed app on the iPad and an Android phone, the header (upright) and the panel and the player's controls (upright, on its side, and on Android in fullscreen) stay clear of the notch, the status bar, and the home indicator; with the phone on its side, stopping the server shows the reconnecting indicator on the player.
- [ ] As an installed app on an iPad, launched in landscape and in portrait, the page and pseudo-fullscreen reach the bottom of the screen, and still do after turning it.
- [ ] In the WebUI's Library tab on a phone, a tablet, and a desktop browser, the preset dropdown and search share a row in a panel about 546 px wide or wider and stack in a narrower one, the preset and search take the first row and sort the second on a phone on its side, and the tiles' favorite, blacklist, and playing icons show solid, with no gap between outline and fill.
- [ ] On a phone and a desktop browser, in both themes, the WebUI's Filter and Tags tabs look as the mockup shows them, Auto Tag covers the whole page, in fullscreen too, its count columns line up under their headers, and tapping a tag category's header toggles it.
- [ ] On a phone and a desktop browser, with Auto-Pause on Responsive, playback keeps going on every tab beside the player, and the overlay and Auto Tag pause it and resume it on close.
- [ ] In both themes on a phone and a desktop browser, the scrub bar and checkboxes are orange, the player's time is white, and the scrub bar moves smoothly on a video and fills smoothly on a photo with Autoplay on.
- [ ] With the WebUI files removed, opening ReelRoulette lands on the recovery page, which restarts, stops, shows logs, and applies an update, on Linux and Windows.
- [ ] With the server stopped, unavailable, or mismatched, and during a refresh, the player's indicator settles on one state.
- [ ] On a phone and an iPad, popups, the bell, and its list show and work in the browser, in fullscreen, and on a phone on its side.
- [ ] On a desktop browser and a phone, and as an installed app, every remembered setting is kept after a refresh and a browser restart, and the library search starts empty.
- [ ] As an installed app on iOS and Android, in the light and the dark theme, the status bar's text reads against the page.
- [ ] On a phone and an iPad, the field validation pattern's red icons, its tooltip, and a setting's saved check fade in and out, and with Reduce Motion on they show and hide at once.
- [ ] On a phone and an iPad, the sample popup shows at each of the six positions, clear of the player's controls and the indicator.
- [ ] While the loudness rescan runs, a video from the NAS plays on the iPad without stalling, and starts and seeks without a noticeable wait.
- [ ] After the loudness rescan, the Stats tab shows a peak for a video with audio.
- [ ] On the iPad, in Safari and Firefox, with ambient mode on, the player's corners stay rounded.
- [ ] On the iPad, with ambient mode on, a video playing for an hour or more doesn't make it run noticeably warm or drain its battery noticeably faster than with ambient mode off, and playback stays smooth.
- [ ] On the iPad in Safari and on a desktop browser, with Autoplay and Loop on and Loop stops autoplay off, a video shorter than Advance after repeats and advances once Advance after has passed, and pausing it holds the timer.
- [ ] On the iPad in Safari and on a desktop browser, in Timer mode with Autoplay and Loop on and Loop stops autoplay on, a video longer than Advance after repeats a stretch of Advance after seconds from its start and from where a seek lands, and the stretch shows faintly on the scrub bar, lined up with the thumb.
- [ ] On the iPad and a desktop browser, a photo with Loop on stays on screen with no flicker each time its timer starts over.
- [ ] On a phone and the iPad, pressing a held Apply with a minimum that is not valid brings the Min field above the keyboard.
- [ ] On the Pixel, a flagged section's tab shows its badge whole, without the tab changing width or its row wrapping.
- [ ] On two devices, saving, renaming, reordering, and deleting a preset on one shows on the other without a reload, a save, rename, or delete with its Other devices popup and a reorder with none, and neither overwrites the other's changes.
- [ ] On two devices, updating on one the preset the other has applied changes the other's filter and library, with its popup.
- [ ] With Enhanced audio on, videos play with sound in Firefox on the desktop and in the Pixel's and the iPad's installed apps, and turning it off plays sound directly.
- [ ] In the iPad's installed app, the volume slider shows from the start, and the slider and a two-finger drag change the video's volume relative to the system volume, without crackles, and play and pause don't pop.
- [ ] With loudness normalization on, a loud and a quiet video play at similar loudness in Firefox on the desktop and in the Pixel's and the iPad's installed apps.
- [ ] A quiet video with loud moments, boosted with Allow limiting on, plays without distortion in Firefox on the desktop and in the Pixel's and the iPad's installed apps.
- [ ] With compression on, quiet and loud moments within a video come closer without audible pumping, in Firefox on the desktop and in the Pixel's and the iPad's installed apps.
- [ ] On a desktop browser and the Pixel's installed app, the player's controls hide about 3 seconds after the last activity while a video plays, a mouse move or a tap shows them, and autoplay or a swipe moving to another item leaves them hidden; on the Pixel, a tap where a hidden button sits only shows the controls.
- [ ] On a desktop browser and the Pixel's installed app, with Play behavior on Insert, the default, Random from the middle of the history plays a new item right after the current one, after which Next plays the item that came after it, and the fullscreen button shows the exit icon in fullscreen.
- [ ] In Firefox on the desktop, K, Space, J and L, M, the left and right arrows, and [ and ] work, and H opens the shortcut reference, in normal view and in fullscreen.
- [ ] On the iPad and an Android phone, double-tapping either side of a playing video seeks by the seek step with the seek indicator, a single tap still shows the controls, and the page doesn't zoom or flash a tap highlight.
- [ ] On the server machine at `http://localhost`, Show in File Manager in the player's menu opens the file manager with the playing file selected on Linux and Windows, for a file whose path has spaces; from another device, Copy path in the player's menu copies it, at the LAN address and through an HTTPS proxy.
- [ ] With the browser-playable filter on, browse and random play show no mkv, avi, or wmv files; with it off, choosing one in the library says its format isn't supported in this browser.
- [ ] With a source on a network share that is disconnected while a video from it plays, the player says it couldn't load the file, not that it is missing.
- [ ] Restarting the server while a video plays on the phone keeps it playing from where it was, with no message, and so does a second restart in the same video.
- [ ] On the iPad and an Android phone, setting half-star ratings by tapping each half and by dragging, and clearing one by tapping the first star's left edge, works, and a second device shows each change with its Other devices popup.
- [ ] In a desktop browser, hovering the stars previews the rating in place of the set one, which shows again when the pointer leaves, and a click sets it.
- [ ] On the iPad and an Android phone in both orientations, and in a desktop browser, the player's star shows the playing item's rating in its badge, and its popover sets one by touch or click and closes.
- [ ] In the WebUI, Only unrated and a Min Rating each limit browse and random play, the rating sort orders the library, and a preset saved with a Min Rating keeps it.
- [ ] In the WebUI, Added and Created limit browse and random play, a preset saved with Last 30 days keeps it rolling, and Date added and Date created order the library.
- [ ] On a desktop browser, the iPad, and an Android phone, the Randomization tab's options change the picks at once, the Random line names them and opens the tab, and they're kept after a page refresh.
- [ ] In Firefox on the Linux desktop, after a click on Next, Space pauses instead of pressing Next again, after a click on the seek bar, → plays the next item, and after a preset is picked, → plays the next item.
- [ ] On the iPad and an Android phone, picking from a dropdown, such as the preset, still picks, now that a dropdown gives up focus after a pick.
- [ ] On an iPad with the WebUI installed as an app, scrolling the library grid a screen height in landscape shows no flicker.
- [ ] In a desktop browser, after a hard refresh (Ctrl+F5), opening the library and scrolling the grid shows no flicker.
- [ ] In a desktop browser, Ctrl+scroll over the library grid scales it smoothly, then settles into the new row height with the tiles moving to their places and the tile under the pointer keeping its vertical place, without zooming the page.
- [ ] On the iPad and an Android phone, a pinch over the library grid scales it smoothly and settles into the new row height without zooming the page.
- [ ] In the WebUI on a desktop browser and a phone, select several items, and every matching item with Select all, apply each bulk action but the delete action, Edit tags… included, and the tiles update, and items an action takes out of the results, such as blacklisted ones, leave the selection.
- [ ] Copy two throwaway videos into a source folder and refresh the library. In Firefox on the desktop, select one's tile and delete it with Delete files…, which asks for no control token; on the iPad, delete the other, which asks for the control token once first. Each file is gone from the folder and its tile from the grid.
- [ ] On the iPad and the Android phone, a long press on a library tile opens its menu, whose Select starts selecting, with no menu or text highlight of the browser's own.
- [ ] On Firefox on the desktop, the iPad, and the Android phone, every gap in the library grid looks the same, unselected and selected, the grid's scrollbar sits in the tab's right margin, and the preset dropdown reads "Preset: {name}" with its arrow.
- [ ] In Firefox on the desktop, right-clicking a library tile opens the app's menu at the pointer, never Firefox's own, with only the items that apply, and its actions reach the selection or that tile alone.
- [ ] In Firefox on the desktop, with Don't record plays on, a random pick and a library play leave the file's play count in the Stats tab unchanged, and Counts disabled shows and hides with the controls, on the player and in fullscreen.
- [ ] On the iPad, with Show layout measurements on, the figures show at their elements and follow a rotation.
- [ ] On the iPad and the Android phone, the panel beside the player, the overlay panel, and a field's tooltip in the Settings tab look and sit as before.
- [ ] In Firefox on the desktop, right-clicking the player, a tag, a preset, and a notification opens the app's menu, and right-clicking in the library search opens Firefox's own.
- [ ] On the iPad and the Android phone, a long press on the player's picture and on a tag opens the app's menu with no callout or menu of the browser's own.
- [ ] On the iPad, a long press on a file in Auto Tag's results opens its menu over Auto Tag, and Copy path copies the path and says so over Auto Tag.
- [ ] In Firefox on the desktop, a refresh started from the tray shows its stage's progress in the bell's list, and when it finishes pops up "No changes" or what it changed.
- [ ] After an in-app update between two dev releases that both have the update notice, a page left open in Firefox on the desktop, in the iPad's installed app, and in the Android phone's installed app shows the notice, and a tap reloads it onto the new version with the bell's messages still listed.
- [ ] On the iPad and a desktop browser, setting, moving, and clearing the markers on the scrub bar works by touch and by mouse, and a video repeats between them.
- [ ] On the iPad, the Android phone, and a desktop browser, the scrub bar and the volume slider grow under a finger or the mouse and show the value above it.
- [ ] On two devices on two profiles, each one's library, random picks, and Stats tab show only its profile's sources, and an Other devices popup for an item in a source one profile hides doesn't show there.
- [ ] On the iPad and an Android phone, the picker opens, switches profiles, and adds and edits a profile.
- [ ] In a profile that hides a tag and a preset, neither shows in any tab, a preset updated there keeps its condition on the hidden tag in the default profile, and a tag created "Only this profile" doesn't show in another profile.
- [ ] From another machine, the admin section asks for the control token and works after it is entered.
- [ ] On the iPad, Edit Layout moves a card after a short hold, and a quick swipe over the cards scrolls.
- [ ] In Firefox on the Linux desktop, admin's Activity tab shows the Log Viewer on the left; Filters narrows it to warnings, and scrolling down shows Paused until Resume.
- [ ] On the Linux desktop, saving admin's Web access card keeps the server's other settings, and they are still there after the server restarts.
- [ ] Export the library from the admin section and import it into a fresh server, on Linux and Windows.
- [ ] In Firefox on the Linux desktop, after an import, restore the backup listed first in the Backups card as "(before import)", and the library is back as it was.

## Release Flow

During the pass, on the release's dev build:

- [x] Server in-app update from the previous release: the check finds the new version without downloading, Download reaches ready, and Apply & Restart relaunches on it, on Linux and Windows; on Linux, menu entries still launch the updated AppImage.

When finishing the release, an agent ticks these:

- [x] Version set with `pwsh ./tools/scripts/set-release-version.ps1 -Version {VERSION}`, and `.version` matches the tag you will push.
- [x] `CHANGELOG.md` `[Unreleased]` is cut into the new release section titled with the release name, and a fresh `[Unreleased]` with empty headings is above it.
- [x] `CHANGELOG.md` footer links: `[Unreleased]` compares the new version with `HEAD`, and a new line for this version compares the previous version with it.
- [x] `RELEASE-NOTES.md` has the new release entry, it follows the style guide at the top of that file, and its Verification section is filled in from this pass.

After committing the release, before tagging:

- CI passes on that commit, on both Linux and Windows.

After tagging, keep an eye on:

- `release.yml` finishing on Windows and Linux for the server.
- The GitHub release having only `Setup.exe` and `.AppImage`, plus source archives.
- An installed previous release finding and applying this update in-app.

## Sign-Off

- Overall result:
  - [x] PASS
  - [ ] FAIL
- [x] All failures and skipped checks documented.
- [x] Ready to tag.

# ReelRoulette History

What landed on main, by date, newest first: what changed and why, the decisions made, and the numbers worth keeping. Its format is in the tracker skill. The entries from M0 to M13h were converted from the completed milestones' full entries, which are in `git show 87e2515d:MILESTONES-COMPLETED.md`, and mark a decision as the developer's only where that record or its commit named them.

## 2027-01-01

### Chore: Start v0.20.0 at v0.20.0-dev.1

- v0.19.0 is published from `a29ebe0c`. Its package build passed on Linux and Windows, and only the AppImage and the Setup.exe are attached.
- Its release-specific checks leave the testing checklist, the milestone checker compares against the v0.19.0 tag, and the version moves to v0.20.0-dev.1 for v0.20.0, Subtitles.

## 2026-12-31

### Chore: Release v0.19.0, Clean Sweep

- The developer's manual pass ran on v0.19.0-dev.1, on their real library through the in-app update from v0.18.0. They reported "All passed", and signed the release off: "It's ready to publish. It's good."
- It was the first run of both changes on the real library: a refresh over the NAS removed nothing it shouldn't have, and a change made just before a stop was still there after the start.
- No fix was needed during the pass, so dev.1 was the only test build.
- Nothing was tested by hand on Windows or the iPad.

### Chore: Prepare v0.19.0, Clean Sweep, for its manual pass

- Every automated and agent check passed on the CachyOS desktop, the packaged Linux smoke test included. The developer reviewed the release notes and took the proposed name.
- The pass found that the changelog promised too much: changing many items at once already saved everything in one write, so only adding files gets noticeably faster.
- It also found that a file moved into a folder the server can't read, which then leaves the library with its tags and plays, was missing from the changelog. The notes and the README say it too.
- The README now says to stop the server before copying the data folder by hand, since the newest changes can be in the files beside the library while it runs.
- Two manual checks cover what hasn't run on the developer's real library yet: a refresh over the NAS, and a stop and start of the server.

### Docs: Plan an index for faster adding in v0.20.0

- The index was dropped from Catalog Write Speed when it was thought to save only seconds. That milestone then measured that finding the last position is most of the time an add still takes, about 35 s on a refresh that adds 2,190 files, and the developer agreed to add it to v0.20.0.
- It's part of Subtitle Timing Nudge's Server slice, since that adds v0.20.0's one catalog upgrade. A milestone of its own would have nothing to do with the release's theme.
- v0.19.0's three commits passed CI, after one Windows test about removing posters failed once and passed when run again on the same commit.

### Catalog Write Speed

- The server now keeps one connection to the library open while it runs. Before, each write opened and closed the last connection, and that close emptied SQLite's log into the library and waited for the disk.
- On a copy of the developer's 55,560-item library, on the CachyOS desktop, changing one item went from about 26 ms to 0.3 ms, and adding one from about 48 ms to 20 ms. A refresh adding 2,190 files should spend about 50 s on writes instead of 7.5 minutes (estimated).
- About 16 ms of each add is the search for the last position. An index would save about 35 s on 2,190 files, more than the "only seconds" given when it was dropped from this milestone. It stays out, since it needs a new catalog version.
- An import or a restore closes the connection before it renames the library's files, and a server that stops leaves only `library.db`. A power cut can now lose the last few changes, though by SQLite's design it doesn't damage the library.
- `copy-live-data.sh` used to wait for the library to be closed, which now never happens while the server runs, so it copies from the open library.
- The advisor's review found that the new script stopped with "database is locked" when it met a closing connection: 130 of 237 copies failed against a library opened and closed in a loop. It now tries again, and all 88 copies in the same test succeeded.
- About 50 test files now close their library before deleting its folder, as Windows needs. That was checked on Linux with locks that imitate Windows, and not on Windows yet.
- It landed on its tests and the advisor's check, without a test by the developer.

### Refresh Past Hidden, Unreadable, and Renamed Files

- A refresh now leaves out hidden files and the folders a NAS or a desktop keeps deleted files, indexes, and snapshots in, carries on past a folder it has no permission to read, and follows a file or folder renamed only by case on Linux.
- Before, one unreadable folder anywhere made every refresh fail for every source. Now its items stay, the log gets one warning, and the other files are refreshed. A share that stops answering still fails the refresh, which changes nothing.
- The session found that the old check for a missing file also said "gone" when permission was refused, so an item is now removed only when the system says its file isn't there.
- Moving a file into a hidden or recycle folder now removes its item, with its tags and plays. Before, the item followed the file there.
- The advisor's review found one new way to lose an item's data, left as it is: a file moved into a folder the server can't read counts as gone. Keeping such items would stop all removals for as long as any unreadable folder stays.
- The old and new walks made the same file-system calls on a made tree of 60,000 files, so a network share is asked for nothing more. They were counted on the CachyOS desktop, and no share was timed.
- It landed on its tests and the advisor's check, without a test by the developer. The tests haven't run on Windows yet.

### Docs: Cut v0.19.0 down to two smaller milestones

- The developer dropped Sharper Thumbnails: "I've been using it for a while, and I think the thumbnails overall look fine, even at the highest, like the largest zoom level. So I don't think it's really worth doing that."
- The advisor then checked the release's other milestones against the code and a copy of the developer's library and log, and proposed dropping most of them. The developer agreed: "Yes, cut it down".
- Catalog Write Speed keeps only its keeper connection. With it, a commit takes 0.18 ms instead of 26 ms, so one commit per item and an index on `items.position` would save only seconds. Without the index, v0.19.0 needs no new catalog version.
- Refresh Past Hidden, Unreadable, and Renamed Files takes two storage findings from Server Robustness Findings, and a small fix in place of Ordinal Path Identity on Linux. The fix needs no schema change and no check on Windows.
- Dropped Failed Thumbnail Memory: none of the library's 55,560 items is missing its thumbnail.
- Dropped Catalog Corruption Detection Off the Startup Path: the best-effort rule leaves storage corruption out.
- Dropped the rest of Ordinal Path Identity on Linux: no two items' paths differ only by case.
- Dropped the rest of Server Robustness Findings: the telemetry and session list speedups nobody would notice, the second check of each file, since an hourly refresh now takes about 30 seconds, and giving up on a stalled source, which is complex to build and which the log now shows.

### Docs: Start dev builds and publish releases with commands

- v0.18.0's two dev builds and its release were started with commands instead of on GitHub's pages, and the developer preferred it: "I really like triggering the release workflow for the dev builds with the commands. It's nice to not have to jump over to GitHub to do that."
- The commands, and the Full Changelog line that ends each release's notes, are in the release skill rather than here, since the developer wants them "for every project that has a similar release flow". `CLAUDE.md` keeps only ReelRoulette's own values for them.

### Chore: Start v0.19.0 at v0.19.0-dev.1

- v0.18.0 is published from `81200dfc`. Its package build passed on Linux and Windows, and only the AppImage and the Setup.exe are attached.
- It's the first release the developer created with a command instead of on GitHub's page. The command takes the notes straight from `RELEASE-NOTES.md`.

### Docs: End every release's notes with its Full Changelog link

- The developer asked for the line in every entry of `RELEASE-NOTES.md`, and for it to be pushed before v0.18.0 is released, so the release has the right file: "All of the releases on GitHub have that line in it, and I just never bothered putting it into the file."
- The links for v0.12.0 to v0.17.0 match the ones on GitHub. The GitHub releases for v0.9.0, v0.10.0, and v0.11.0 don't have the line, so those three are new here. v0.9.0 has no release before it, so its link lists its commits.

### Docs: End v0.18.0's release notes with its Full Changelog link

- The developer usually adds this line on GitHub, with its generated release notes. They're trying out creating the release with a command that reads the notes from `RELEASE-NOTES.md`, so the line has to be in the file: "we could go ahead and just add those to the release notes file itself."
- Earlier releases' entries stay as they are.

### Chore: Release v0.18.0, Behind the Scenes

- The developer's manual pass ran on v0.18.0-dev.1, on their real library through the in-app update from v0.17.0, and on v0.18.0-dev.2 for Find related entries. All seven checks passed, and they signed the release off.
- On Find related entries, the developer said: "Yeah, looks like it's working. It's a very nice feature to have".
- The entries they pasted also showed the page holding a log entry for about 40 minutes before the server wrote it, which fits the server having been stopped meanwhile. It's the first sign of the log queue getting through an outage in a real browser.
- The release workflow's first two runs on .NET 11, for the two dev builds, built, packed, and uploaded the Linux and Windows servers.
- Nothing was tested by hand on Windows or the iPad.

### Improvement: Find a play's other entries from any one of them in the Log Viewer

- The v0.18.0 pass asked for one play's entries to be found by their trace id, and the developer found no easy way to do it: "I don't think there's an easy way for me to copy the trace ID unless I'm missing something." Text in the app can't be selected, and Copy line copies the whole entry.
- Find related entries does it in one step instead of copying the id. The advisor suggested adding it after the release, since nothing was broken, and the developer chose to add it during the pass: "I would just go ahead and add that now."
- It sets Time to All, since the default of the last 24 hours would hide an older play, even when it's chosen from one of that play's own entries.
- It needs a new dev build, v0.18.0-dev.2. On v0.18.0-dev.1, the developer reported the pass's other six manual checks passing.
- It hasn't been tried in a real browser yet: the pass's last manual check covers it.

### Chore: Prepare the v0.18.0 release, Behind the Scenes, for its testing pass

- The release is named Behind the Scenes, since most of it is about what happens where users don't see it. Flight Recorder and Paper Trail were the other ideas.
- The release notes invite users to share their log, so the advisor's review added that new entries still include devices' network addresses and browsers.
- The docs review found lines in three docs still saying that popup texts and a refresh's summary go to the log, left over from before the logging milestones, and corrected them.
- All automated checks pass on the CachyOS desktop, with 1,719 Core, 73 ServerApp, and 4,246 WebUI tests.
- The release workflow hasn't run since the move to .NET 11, so the checklist has a check for it, which waits for the first dev build.

### Client Log Relay Reliability

- The WebUI's log entries go to the server one at a time from a queue in memory, each with a 10 s limit. Before, each was a request of its own with no limit, so slow ones could use up the browser's connections to the server, and a failed one was lost.
- Entries logged while the server can't be reached wait and go once it's back, in order, with the time they happened, so a dropped connection shows in the log. Any other failure gets five tries, and the queue holds 200 entries.
- Review found that the first version took only an outright failed request as an outage. A phone that lost its route, or a server restarting behind `tailscale serve`, would still have lost the oldest entries, the ones saying the connection dropped. Both now count as outages, and simulations of each lose nothing.
- Entries still waiting when a page closes during an outage are lost. Keeping them in the browser's storage was passed over as more code than logs are worth.
- The manual release check with a failing log endpoint was dropped, since tests cover it.
- It landed on its tests and review, without a developer test, since the app behaves the same: 4,246 WebUI, 1,719 Core, and 73 ServerApp tests pass on the CachyOS desktop. It wasn't tried in a real browser or behind a real `tailscale serve`.
- It was the last milestone planned for v0.18.0.

### Chore: Move the C# tests to xUnit.net v3

- xUnit 2.9.3 is marked legacy, and the package updates had left it as the one still behind, since moving to v3 is more than a version change.
- The tests keep VSTest, through `xunit.v3.mtp-off`, so every documented and CI command works as before. Microsoft Testing Platform was tried and worked, but CI's Linux command would have had to change. xunit.net expects to retire the VSTest package one day, without a date.
- The analyzer rule xUnit1051 is off: it flagged about 180 calls that could take the test's cancellation token, which only matters when a run is canceled or a test has a timeout, and none has one.
- The same 1,718 Core and 73 ServerApp tests pass before and after, in five runs on the CachyOS desktop. The Core median went from 36.3 to 37.5 s, within the spread between runs. Windows waits for CI.

### Bugfix: Open links from the development server in the default browser

- While testing the package updates, the developer clicked Open ReelRoulette in the test server's tray, and it opened in the ChatGPT app instead of Firefox. `run-server.ps1` gives the server its own settings folders, and the desktop looked for the default browser there.
- The script now puts its own `xdg-open` in front of the desktop's, which gives back the session's variables first. Copying only the browser setting into the server's folders was passed over, since a browser the link starts would still have run on those folders.
- The app's code didn't change, and the installed server never had the fault, since only this script sets those folders.
- It landed on the script tests, 31 passing on the CachyOS desktop, with stand-ins for `xdg-open`. The real click waits for the developer's next test server.

### Chore: Update the server's packages, SkiaSharp 4 and Avalonia 12.2 among them

- The move to .NET 11 found five sets of packages behind, and the developer had them all updated, following their preference for the latest version of everything.
- SkiaSharp 4 was the risk, since it makes the photo thumbnails. Old and new builds gave byte-identical files for 15 generated test images, among them a 6000x4000 photo, rotated ones, and one with transparency.
- SkiaSharp 4 no longer decodes camera RAW files. The recommendation was to accept RAW photos without thumbnails; the developer went further and took them out of the library: "I don't think it really makes sense to have raw files in ReelRoulette anyway." Their library had none, of 56,560 items.
- RAW items already in a library stay listed but don't open, since removing them would have taken refresh code only for old data.
- SkiaSharp 4 also accepts a progressive JPEG cut short, which the poster check used to refuse. A check for the file's end was considered and left out, since a download that stops early already fails before it.
- Avalonia doesn't test its 12.2.2 with SkiaSharp 4, so every member it uses was checked to exist, and the developer tried the tray on their desktop: "everything looks fine."
- 1,718 Core and 73 ServerApp tests pass on the CachyOS desktop, and the packaged Linux server's smoke test passed before the RAW change. The AppImage grew from 70.0 to 70.5 MB. The Windows build and tests wait for CI.
- The same test showed the tray's link opening the ChatGPT app instead of Firefox, a fault in `run-server.ps1`'s isolation rather than in the packages, left to its own change.

### WebUI Instrumentation

- The WebUI's log lines were copies of its popup and status texts, which the Log Viewer couldn't filter or tie together. Each is now an entry with a component, an operation, a category, and a fixed message, and a guard test keeps text lines from coming back.
- API requests carry the standard `traceparent` header, so the WebUI's entries and the server's for one play or change share a trace id. A video's own stream and the event stream can't carry it.
- A failed request logs one entry, and the same failure again within a minute logs nothing, without a count of the repeats.
- A video or photo that fails to play logs what the server answered about its file, so a missing file and an unreadable one can be told apart.
- Success popups the server already covers are no longer logged by the WebUI. Review found that Clear resume points and refused update and settings changes were then logged by neither side, so the server's part, which landed first, took them on.
- Review also found failures that logged nothing, such as a connection lost while a library export downloads, and they were fixed.
- One change in playback: when a playing video's stream is refused while an item chosen in the Library is starting, and that item fails, the page asks the server why at once instead of trying a fresh session first, as it does for every other refusal.
- It landed on its tests, without a developer test, since popups, notices, and playback otherwise behave the same: 4,219 WebUI tests pass on the CachyOS desktop.

### Server Instrumentation

- Every log line the server writes is now a structured entry with a category, a component, and an operation, so the Log Viewer can filter it, and it carries its request's trace id. Before, most were hand-written text without them.
- A refresh logs how long each stage and each source's walk took, and warns about a walk over 30 s, a file check over 10 s, and a walk that fails, with the source's id, since a struggling share left no trace of which source it was. A walk that never returns still logs nothing.
- Entries name things by id and hold no names, paths, or raw error text. Review found the server's own network name still in one, and it was taken out.
- Requests that stop arriving partway, wrong pairing tokens, library exports, cleared resume points, and refused update and startup changes are logged for the first time.
- Single resume-position saves and play counts stay out, as repetitive noise. The addresses of refused requests stay in, as before.
- The move to .NET 11 landed partway through, and about 1 in 5 full Core test runs then hung on two thumbnail tests that blocked their own thread. The tests were fixed, and review found the app can't hang that way, since only tests set what they waited on.
- It landed on its tests, without a developer test, since the app behaves the same: 1,717 Core and 73 ServerApp tests pass on the CachyOS desktop.

### Chore: Move to .NET 11

- A system update on 2026-12-18 replaced the developer's .NET 10 SDK with .NET 11, so the repo, pinned to .NET 10, no longer built there. Of installing .NET 10 beside it, the recommendation, and moving, the developer chose moving: "I'd rather just go ahead and move to .NET 11. Generally, my preference is to just use whatever's the latest."
- Microsoft supports .NET 10 and 11 until the same day, 2028-11-14 (https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core), so the move gives up no support time.
- Microsoft's lists of breaking changes were read against the code. One reaches the app: HttpClient drops a response whose request is canceled as it arrives, so a poster canceled then is downloaded at the next refresh instead. A background service that fails unexpectedly now also ends the server with a non-zero exit code, and a restart still brings up the replacement.
- vpk 1.2.161, its newest, has no .NET 11 build, so the packaging steps let it roll forward.
- Review found that a canceled update download left updating stuck until the server restarted, an older bug, fixed with it. It also found that Arch needs `aspnet-targeting-pack` to restore, which had been installed by hand on the developer's desktop.
- It landed on its tests, with the packaged Linux server built and smoke-tested on .NET 11. The Windows build and tests wait for CI.

### Chore: Keep live data copies where they're cleaned up, and copy backups when asked

- `copy-live-data.sh` puts its copies in `artifacts/scratch/live-copies/.work/`, since the developer's scratch folder rules now clean up only `.work/` folders, after 3 days without a change, and its copies were never cleaned up. All copies share the one folder, so a new copy keeps the older ones until all have been still that long.
- `--backups` came in with it from `TODO.md`, so a check on a backup, such as the one an upgrade takes, works on a copy.
- `CLAUDE.md`'s line on the script names the new place and the flag.

### Docs: Name the planned milestones by their titles alone

- The 40 planned milestones lose the numbers in front of their titles, since the tracker's format now knows a milestone by its title. Nothing else in the plan changed, and the finished milestones keep the headings they have here.

## 2026-12-29

### Docs: Record a cloud standby server as work to plan

- `TODO.md` gains planning a hosted second server that keeps the library reachable when the PC and the NAS are down, after a power outage of over 100 hours left the developer without it. The idea is the developer's to host ("could it at all be possible to run this from a hosted server?"), and planning waits: "just record it in the to-do as like something that's needs to be planned."

## 2026-12-17

### Chore: Start v0.18.0 at v0.18.0-dev.1

- v0.17.0 is published from 67785261 (the developer's: "Release created"), so its release checks leave the testing checklist, the milestone checker compares against the `v0.17.0` tag, and the version moves to v0.18.0-dev.1 for v0.18.0 — Structured Log Migration.

### Chore: Release v0.17.0, Play On

- v0.17.0 is set as the version, its changelog cut, and its section gone from MILESTONES.md, with every milestone landed: server-chosen playback per session with conversion for videos a browser can't play, plays counted once watched with every play kept, resume points, Repeat and Loop, a queue shown as the Library's tile grid with random picks ahead, and playlists.
- The developer's manual pass on v0.17.0-dev.1, installed on their own library through the in-app update from v0.16.0 on Linux, passed except the iPad's hour-long pause, which froze about two and a half minutes after playing on (the developer's: "i almost said it was good, but it just froze after about 2 and a half minutes after resuming."). The fix went into v0.17.0-dev.2, built from main once the queue work had landed, where the pause passed ("check 2 passed, it played on fine after the hour") and so did the four queue checks ("1 - passed", "2 - passed", "3 - passed", "4 - passed").
- The upgrade check on the developer's schema 14 catalog, copied by the developer from dev.1's before-upgrade backup, kept all 51,662 items, 519 tags, 25 presets, 7 sources, and 18,067 plays, and each profile's Repeat one choice under its new name, with the upgrade taking 59 ms after its backup (measured, 2026-12-17).
- Before the cut, the queue work's changelog bullets were corrected against the code and shortened to the length of the rest (the developer's: "they should be closer to the rest of the bullets that were written in part one before those changes."), and the release notes gained the queue's tiles, picks ahead, and the duplicates question.
- The developer signed off the pass ("Yes, sign off").

### Test: Expect the platform's own folder keys in the tests of recording picks ahead

- CI's Windows job failed on M15n's landing: three new tests spelled a pick's expected folder with forward slashes, while folder keys come from the platform's paths, which use backslashes on Windows. Each now makes its expected folder the way the app does, and the app is unchanged; no other test M15n added had the same problem.

## 2026-12-16

### M15n - Pick Ahead

- With Autoplay on, random picks fill the queue's end ahead of time as a tail marked with the dice, up to Pick ahead, 13 by default and 0 for off, counted from the playing file, so they can be removed, moved, or played before their turn; they give way to the files the user queues, and a file the user adds or plays takes out its own pick, R's and the Random button's picks included ("2 - a").
- The developer widened it so picks fill with nothing playing too, previewing the filter and randomization as they change: "then the picks (when enabled) could always show in the queue so you could preview your filter/randomize options as you change them."
- Counting picks in the shuffle cycle moved in from v0.18.0, whose milestone for giving unplayed picks back was dropped: "maybe it would be best to just handle that now. it interacts badly with the shuffle queue and wouldn't be fixed until v0.18.0 is released." Of giving dropped picks back, counting a pick when it plays, and working the cycle out from the playback history, the developer chose a fourth: "how about b, but every way of moving into the queue counts as a pick? essentially the same thing as a without counting ahead of time. so it's not when it's played, but when it transitions into the queue." and "it avoids the problems of option a and the change to how the shuffle cycle works of option c."
- Working the cycle out from the plays, the developer's own idea, was set aside: it changed how the shuffle works and needed a catalog change, while the developer's library already ran v0.17.0's 14 to 15 step from the release pass's dev build. Its counts measured 0.5 to 0.7 ms per pick in a 30-day window over a year of rebuilt plays, on 2026-12-16 on the developer's desktop.
- Every random pick avoids the files already queued, repeating one only when the filter leaves nothing else: "random picks should still avoid playing any duplicates (already in the queue) unless it runs out of files to play on a narrow filter." A file another device on the profile counts leaves this device's waiting picks ("3 - a").
- With only picks queued, Save playlist and the playlist actions still say "The queue is empty.": "i'd leave the tooltip since the picks aren't really part of the queue."
- Review found a Library drop at the queue's end landing among played entries or at the queue's front once the first pick joined or left, picks not following an edit to the profile's sources or hidden tags, and a record saving each pick in its own commit under the lock every profile shares. Working the folders and tags out once per look-ahead cut 13 picks over 49,693 synthetic items from 148.6 ms to 39.6 ms, and from 318.9 ms to 54.4 ms with Spread by tags, on 2026-12-16 on the developer's desktop.
- The developer's test on their devices, picks filling while the cycle card held still and the card moving as a pick joined, passed: "looks good". One manual check joins v0.17.0's testing checklist: picks filling before and while a file plays, on the desktop, the phone, and the iPad.

### M15m - Queue Tile Grid

- The Queue subtab shows the queue as the Library's justified tile grid, zooming on its own row height, with queue tiles dragging to move through a gap that glides open where they'll land, Library tiles dropping in at the gap, and a drop off the grid removing tiles.
- The developer chose to build all four slices on one branch for one test at the end ("1 - b"), over a look after the Grid and Zoom slices.
- The Library grid's parts moved to `src/grid/` as `tileGrid*`, shared by both grids, and the queue-only parts of `Reorder.tsx` and `ItemPicture.tsx` went with the queue's list; the Drag hold hint says "a tile", since queue tiles take it too.
- Review found Auto scroll centering again after a change that moved entries, the gap anchoring the glide so it ran ahead of the pointer, a wheel scroll leaving the landing behind, and every queue change laying out the whole grid and cutting running glides short; a second review found a drag carrying every entry couldn't land back on the grid.
- The developer's test on their devices passed the glide, so the orange bar fallback wasn't needed: "otherwise it feels pretty good. the consistency between the two tabs — especially when you have both open with two panels — is really nice."
- The drag-off remove icon moved from the copy's middle into its orange badge at the top right, at the developer's word ("the current middle of tile version is usually hidden when dragging the tile."), and they approved it: "Looks good".
- Three manual checks join v0.17.0's testing checklist: the glide and drag off on the phone and the iPad, the queue's own zoom on the desktop, and a Library tile dropped from the Queue tab's icon between two tiles, in place of the old list's.

### Docs: Plan the queue as a tile grid and random picks ahead for v0.17.0, and giving unplayed picks back for v0.18.0

- The developer asked for both from using the queue during the v0.17.0 release pass, to land before the release ships: "redesign queue to match the library panel justified tile grid layout. keep the autoscroll, center the row that has the playing item. allow zooming the same way. allow dragging tiles to move and remove from queue by dragging off it." and "pre-pick randoms towards the end of the queue when autoplay is enabled so they fill out the queue grid and you can remove them before they play. probably have a setting to set how many it can pick ahead."
- The grid zooms on its own row height, "it has the same zoom level range and default", and tiles glide apart where a drag lands rather than showing an insertion bar: "i think i'd prefer option b if we can get it to work smoothly. it would be the most intuitive to use." Laying out the whole grid again with a gap takes 0.065 ms for 1,000 tiles in Node 24 on the developer's desktop, while laying out only the gap's row shrinks it to a median 0.51 of its height on a phone, so the whole grid is laid out again.
- Pick ahead is counted from the playing file, 13 by default, 0 turning it off: "the number of picks ahead should always be counted from the playing file so a queue doesn't pick anything until it gets towards the end. with a reasonable default setting like 13. setting 0 turns it off so we don't need a separate toggle to turn it on/off."
- Picks are marked with the dice icon, the developer's design, and edit like queue entries: a pick's Play next and Add to queue move it, picks select and drag with other tiles "so everything works consistently and you can remove/add/move multiple picks at once", and a tapped pick plays in place: "it should probably keep it's position and move all the picks before it into the queue. then the picks fill in past it."
- Picks count toward Max queue size "just as they would normally. you get less picks ahead towards the end of a maxed out queue until the last one plays, then you get the dialog as normal."
- Picks follow the queue edits that landed first: the duplicate question counts none, and Clear queue empties them. Playing a Library file that's a pick takes the pick out as adding one does, and Remove duplicates removes a pick of a file already queued; the developer landed the plan with both named.
- Giving unplayed picks back to the shuffle cycle waits for v0.18.0, the next release that changes server code: "probably a for now to avoid changing the server, but add option b as a possible improvement for the next release that changes server code." A pick costs the server about 97 ms, so filling 13 takes about 1.3 s of its time.

### Improvement: Remove and clear the playing file from the queue, remove duplicates, and ask before queueing a file twice

- The developer asked for it from using the queue during the v0.17.0 release pass, adding it before the release ships: "you should be able to clear a playing file from the queue and completely clear the queue when one is playing as well. the playing file stops. just like pressing stop and then clear queue without having to press stop first."
- Removing the playing file keeps the queue's place, so Play goes on with the entry that followed rather than replaying what was already watched ("1 - a").
- The duplicate question was the developer's: "warn when adding duplicates to the queue. name the number of duplicates." It covers every add of Library files but the queue's own copies, a tile's play, and random picks ("8 - a"), and counts played entries as queued, so a playlist built in the queue never holds a file twice by accident ("9 - a").
- Remove duplicates was the developer's addition: "add an option in the context menu on playlists and in the queues menu to "Remove duplicates"." It keeps each file's first copy, the playing file keeping the copy that's playing ("2 - a"), and shows only while there are duplicates, in place of the "No duplicates to remove." dialog they first described: "if b is possible that would be better. then the absence of the option shows there are no duplicates."
- A playlist's removal saves through the route that replaces every entry, so with no server change its question names the files the profile hides that the save drops, as Update from queue's does ("3 - a").
- The Queue is full dialog was reworded, since Clear queue no longer keeps anything playing ("5 - a").
- The developer's test on the phone passed ("yes the rest of it all worked fine."), after shortening the third button to Add without so the three fit one row ("probably drop the word "duplicates" from the button so they fit on one row."), which they did "with room to spare"; Cancel stays first, as in every other dialog ("Keep Cancel first").

### Bugfix: Reconnect a video whose stream was lost without an error, and set v0.17.0-dev.2

- The release pass's check 2 failed on v0.17.0-dev.1: a video paused over an hour on the iPad froze 2.5 minutes after play ("i almost said it was good, but it just froze after about 2 and a half minutes after resuming."), since its stream had expired after this release's hour unused and Safari played out its buffer and stalled with no error, so the player's recovery never started.
- The developer chose to fix it before shipping, with both a check while the video stalls and a check as it plays again ("1a 2c").
- Review found the stall check asking every 10 s for as long as a slow stream stalled; it now waits longer between asks while the server keeps the stream, but not while the server can't be reached, so a restart's lost stream reconnects soon after the server is back.
- Review also found a stream renewed while paused never counted as loaded, so it went unasked on play and a later failure read as a missing file.
- The changelog gets no line: the hour's expiry is new in this release, and a server restart during direct play on Safari may have frozen v0.16.0 the same way, but the developer hadn't met it: "i didn't notice it if it did."
- The version is now v0.17.0-dev.2, for a new dev build to re-run check 2 with.
- The developer's test on the iPad, restarting the branch server while a video was paused, passed: "looks good, seems like it reconnected automatically right when i pressed play. paused for 1-2 seconds then resumed fine and played for a few minutes without stopping."

### Chore: Prepare the v0.17.0 release, Play On, for its testing pass

- v0.17.0 is named Play On ("1 - a"), its changelog condensed from about 2,000 words to about 1,100 at the developer's note ("some bullets that don't belong in the changelog and some with way too much detail"), and its release notes drafted; the developer's review reworded the Enhanced audio and queue limit lines ("the rest looks fine.").
- The changelog drops its Library upgrade bullet, since the developer asked whether it "actually changed or just saying the library will upgrade which only belongs in release notes" ("Drop it, 1a"), and the tracker skill now keeps a release's upgrade in the release notes' Notes.
- Review found the reload-onto-update and reload-place features can't work for this update, since pages left open run v0.16.0's code, which saves no place and plays through a route this version removes; the records say they start with the next update, and the notes ask users to reload open pages once.
- Windows takes no manual checks from now on, recorded in `CLAUDE.md` (the developer's: "i'm generally not going to be doing VM checks for windows going forward. windows support is best-effort only."), so the checklist drops its two VM checks and the in-app update's Windows half.
- The developer had already covered the smoke checks and four manual checks in normal use ("3 - S1-4, 4, 6, 9, 10"), ticked with `Covered:` notes that the tracker's reset script now clears, and an agent check that the final build upgrades a copy of the live catalog from schema 14 to 15 waits for Part 2 ("4 - a").
- The build, tests, SystemChecks, WebUI verify, the packaged-server smoke test, the web deploy check, the script tests, and the docs and milestone checks passed (2026-12-16).

### Improvement: Resume a random pick where the video was left, as every play does

- Every play of a video now resumes where it was left, random picks included, from the developer's reading of v0.17.0's changelog before its release pass: "if a random pick lands on something you haven't finished watching your progress is cleared. i would just make every way to play a video resume if it has progress."
- This reverses Resume Position and Play Recording's rule that a random pick starts from the beginning, kept since "a pick that lands mid-video would be odd": a pick at the start overwrote the saved place once watched past the start window, and only videos over the minimum length left between the two windows keep a place at all.
- The server already sent each video's place on every session start, so only the WebUI's player changed, dropping its flag for plays that don't resume; the contract's description of `resumePosition` was reworded, with no field or route change.
- The developer's test passed ("Looks good"), with the branch server's log holding only info lines.

### M15l - Repeat and Loop

- The player's Loop button becomes Repeat, stepping through off, Repeat all, and Repeat one, kept per device, and the marker loop turns on and off on its own from the player's menu, the scrub bar's menu, I, O, and X, holding autoplay and Timer mode while it's on.
- Repeat all sends everything that would pick at random at the queue's end back to its first entry, and Previous at the first entry to its last; the Queue is full dialog offers it before Clear queue.
- The developer's test of the whole milestone passed ("otherwise it works great"), but for one change they asked for: with one file queued, Repeat all wrapped by reloading the file, flashing and counting a play each pass, so "i do sometimes just play one file on repeat so if i ever forgot to tap twice for repeat one it'd keep counting plays."
- From that, with exactly one file queued, Repeat all acts and shows as Repeat one, looping in the browser with no new play, and the button steps between off and Repeat one, both with Repeat one's icon, the developer's design: "`repeat_one` (white - disabled "Repeat off") <-> `repeat_one` (orange - enabled "Repeat one")"; a device's Repeat all stays kept for longer queues, and an empty queue keeps all three states, so Repeat all can be set before loading a playlist.
- Review found a skip on from a failed file could wrap onto that same file and retry it to the skip limit; a random pick whose file fails now picks again whatever Repeat says, and a skip never goes onto the file that failed.
- Loop stops autoplay became Repeat one stops autoplay, its stored key renamed in profiles and Settings presets by v0.17.0's 14 to 15 catalog upgrade step, keeping each choice and each profile's match with its preset.
- Loop in the player's menu gives a video whose length the browser can't know its own disabled reason, rather than saying it's still loading for as long as it plays.
- The developer's look at the one-file Repeat passed ("Looks good"); both branch servers' logs held only info lines but for one audio-baseline warning while the server restarted.

## 2026-12-15

### M15k - Drag Library Tiles into the Queue

- Library tiles drag into the Queue tab's list by mouse, finger, or pen, joining where they drop without playing, and a tile held over the Queue tab's icon shows the Queue tab after half a second, so a file can be queued at any place straight from the Library.
- A touch try on the phone and the iPad showed a finger can lift a tile once the long press opens its menu, and the developer then asked for a shorter hold that drags before the menu opens: "make the hold to drag timer lower so you could drag them before the menu opens, but high enough to allow scrolling the list."
- Trying adjustable holds, the developer made them settings, the Settings tab's Touch section with Drag hold and Menu hold, kept in the profile: "50 ms drag hold and 300 ms menu hold feels much more responsive while still allowing swipes to scroll"; Drag hold starts at 20 ms ("anything below that starts to prevent normal scrolling with swipes"), may equal Menu hold at their word, and Menu hold's default became 400 ms ("i'd increase the default menu hold to 400 ms").
- Queue rows follow Show movie posters, from the developer's test: "the queue doesn't abide by the "Show movie posters" setting and shows the thumbnail for movies even though the dragging properly shows the movie poster."
- Menus, lists, and tooltips the page places keep clear of the safe-area insets, from the developer's report of menus under the phone's camera cutout in fullscreen and the iPad's status bar; the iPad installed app's top, hidden under iOS 27's top blur, needed no code, since iPadOS 27.3, released 2026-12-14, fixed it, as the developer confirmed: "27.3 fixed it, the top is clear now."
- The developer's test also found every pinch on the Library lifting a tile, since an armed drag followed only its own finger; a second finger now ends a drag that hasn't started, on Library tiles and Edit Layout's cards alike.
- The Queue icon's open delay stays its own half second rather than following Menu hold, and while a drag's files don't fit, the icon neither outlines nor opens, as the list opens no gap.
- Four review rounds fixed, among others, queue rows keeping a movie's old poster after a TMDB fetch, and the developer's last test passed: "looks and feels good."; the branch servers' logs held only info lines but for one audio-baseline warning while the server restarted.

### M15j - Playlists

- Saved playlists, kept in the library for every device, are played, loaded, and saved from the Queue tab's new Playlists subtab, each with its own filter preset and hidden per profile as presets are, so a queue worth keeping can be played again anywhere; v0.17.0's 14 to 15 upgrade step adds their tables.
- A playlist longer than the queue's limit loses its last files when played or loaded, the developer's call: "dropping the end of the list down to the limit would be better for UX. then the playlist starts the same and just looses the files over the limit."
- The developer's first test brought "None to choose" in Choose Playlist's own box, the heading Create New Playlist From Queue ("there's only 1 queue so it makes no sense"), and Load leaving the overlay open with nothing playing ("if load playlist in the playlists subtab can not start playing that'd be better").
- Stop now forgets the queue's place, so Play starts from the queue's first file, the developer's choice over the recommendation to keep the queue's earlier rule: "that's the difference between pause and stop. most media players handle it the same way."
- Save Playlist's Filter Preset stays on the Library's preset when saving over another playlist, the developer's choice over a review's fix: "it's part of updating the playlist. most of the time they'll be the same anyway."
- A profile switch stops playback and empties the queue, asking first as Clear queue does, the developer's design over the recommended server listing of a playlist's hidden files: "when you switch a profile generally it's because you want to switch what you're playing anyway"; a source turned off while a loaded playlist holds its files is left in `ISSUES.md`.
- A refresh now tells every device which files it removed, as a delete does, so each device's queue and playlists drop them; the shared parts of the preset tabs' Presets sections now build the Playlists subtab too.
- Five review rounds fixed, among others, a reload making a profile switch ask about an unchanged playlist, and the developer's last test passed: "Looks good"; the branch servers' logs held only info lines but for one audio-baseline warning while the server restarted.

### Bugfix: Stop a photo's play count once the player goes, so screen tests no longer see an earlier test's play

- A photo's play count kept running after the player left the page, though its Advance after timer stopped, so a screen test that ended with a photo still counting recorded that play 10 seconds later into whichever test was running then, failing most `npm run verify` runs on the Playlists branch; the player now stops it with its other timers.
- In real use the player leaves the page only if its screen fails to render, so users notice no change, and the fix landed on the advisor's check.
- Measured on 2026-12-15 on the Linux desktop, in alternating runs of the four test files that reproduced it: the stray play reached a later test in 10 of 10 runs without the fix and none of 10 with it, on main and on the Playlists branch alike; with the whole suite running alongside, 1 of 8 runs failed without the fix and none with it.

### Docs: Plan dragging Library tiles into the queue

- v0.17.0 gains M15k - Drag Library Tiles into the Queue, planned from a report, between Playlists and Repeat and Loop: Library tiles drag into the Queue tab's list, or onto its icon, which shows the tab after half a second, the developer's idea from testing the queue.
- A finger lifts a tile by moving on after the long press opens its menu. The touch slice tries this on the phone and the iPad first, and if neither can do it, tiles drag by mouse only, the developer's choice over the report's drag handle: "1 - a with d as the fallback. i'd probably use it mostly on desktop, but if it can work on touch too that's good"; if only one can, the slice asks the developer.
- The report's other recommendations were taken: drops land between any two rows, a selected tile carries the selection in the Library's order, a full queue refuses the drag quietly with its reason, a drop on the Queue icon adds at the queue's end with Add to queue's popup, and the Queue tab stays shown after a drop.
- The drag builds on the app's own pointer drags rather than the browser's drag and drop, in the WebUI alone, with no contract or catalog change.

### Docs: Plan Repeat and the loop

- v0.17.0 gains M15l - Repeat and Loop, planned from a report, which splits Loop into a three-state Repeat button and a marker loop in three slices, leaving M15k for dragging Library tiles into the queue, planned next.
- Previous at the queue's first entry with Repeat all on goes to its last entry, the developer's choice ("2 - b") over the report's recommendation to leave Previous there as it is.
- The report's other recommendations were taken: the button's tooltip names its state, Loop in the player's menu shows a check and turns the loop off, as Turn off loop and X do, every path that would pick at random at the queue's end goes back to its first entry, and the full queue's Repeat all works from any Repeat state.
- Loop stops autoplay becomes Repeat one stops autoplay, its stored key renamed in profiles and Settings presets by v0.17.0's 14 to 15 catalog upgrade step, which this milestone extends.
- The design names the middle state Repeat all throughout, matching the tooltip and the dialog's button.
- Measured on a copy of the live data on 2026-12-15, on the Linux desktop: the setting is stored in 3 of the 8 profiles and in the one Settings preset, all at its default, on.

## 2026-12-14

### M15i - Queue

- The Next and Previous history became a queue that a new Queue tab shows and edits, that the Library's Play next and Add to queue add to without playing, and that Stop and reloads keep, so a run of picks can be seen, stepped back through, and reordered.
- The developer's first test ("overall looks decent") brought whole thumbnails rather than cropped ones ("can the thumbnails show their full image instead of cropped? like with a min/max height maybe?"), the tab second in the starting order with the `playlist_play` icon, and the `remove_from_queue` icon, since "it matches the menu icons and what the tooltip says"; it also found the panels' tab icons always shrunk, which this fixes.
- Each row's menu, Select, and dragging a selection as one block are the developer's design ("tapping/clicking on any row while selecting would toggle selection instead of playing that item"), with the Library's selection code made shared; the selection bar always shows, without Select all ("keep it there all the time since we'll need the bar for the buttons anyway").
- A queue limit was the developer's idea ("would it be easier if the queue (and playlists) were limited to 999 items?"), made an Admin playback setting from 100 to 9,999, default 999, at their request ("could we make "Max queue/playlist size" an admin setting here?"), which every device follows live through a new server event; the hint's ending is their wording ("…unless the "Drop oldest files automatically" setting makes room").
- A full queue follows the developer's design: Drop oldest files automatically, off by default, "would allow continuous play"; with it off, a full queue opens a dialog with Clear queue, Close, and a link to the setting, leaving room for Repeat all, while Next at the queue's end and Random are disabled with "Queue is full" ("everything else gets the dialog").
- Auto scroll, the developer's idea, keeps the playing row centered, and is on by default, their choice over the recommended off: "auto scroll gives a better default experience so you can always see whats playing, what just played, and whats about to play."
- Five review rounds fixed, among others, Stop after a step back replaying the wrong file, a drag cancelled when Drop oldest removed played rows, and Previous after Stop scrolling the list.
- A later test found a random pick's row left half out of view once its thumbnail's size arrived, now centered again as the row grows, and the developer's last test passed: "Looks good, land it"; the branch servers' logs held only info lines, but for one warning from an audio load while the server restarted.

### Docs: Settle Repeat and the marker loop

- `docs/design.md` gains Repeat and loop, the developer's idea from testing the queue, which splits Loop into a Repeat button and a marker loop ("change the loop toggle to be able to switch between repeat and repeat one. perhaps separating it from the loop (with markers)?").
- Repeat steps through off, Repeat, and Repeat one, as the developer laid out ("normal repeat icon -> repeat orange -> repeat one orange -> back to normal repeat icon for disabled"); Repeat repeats the queue, and Repeat one keeps everything Loop does today.
- The marker loop turns on from the player's menu with its markers at the video's ends, or by setting a marker as today, and holds the video on its stretch whatever Repeat and Autoplay say, so, as the developer noted, its ending when another file plays matters little: "the video wouldn't move on with the markers set".
- A full queue's dialog will offer Repeat all, the developer's ("which would turn on repeat all and go back to the first item in the queue").
- Repeat, and dragging Library tiles into the queue, the developer's other idea from that test, each get a milestone of their own in v0.17.0 after Playlists, planned once a report on each is done.

### Docs: Plan the queue and playlists

- v0.17.0 gains M15i - Queue and M15j - Playlists, the developer's addition to the release, so a queue built by playing files and stepping back can be seen and edited, and saved.
- The queue is the Next and Previous history itself, shown and edited in a new Queue tab, added to from the Library's menus with Play next and Add to queue, and kept through reloads and Stop, with only Clear emptying it.
- Play behavior's Insert and Jump stay, since they match Play next and Add to queue ("the difference is whether they play immediately or not basically").
- The Queue tab is the developer's design: Queue and Playlists subtabs, with Playlists laid out as the preset tabs' Presets ("just using the word "Playlist" in place of "Preset""), a "Playlist: {name}" heading, or Unsaved, and Play and Add to queue on each playlist's row; a device whose kept layout predates the tab gets it on the side holding the Library tab, so it never opens a panel of its own.
- A playlist is edited as a preset is ("you load the playlist then make changes and resave it"), so the Library has no Add to playlist…; Discard changes and Save playlist sit in the tab's bottom bar, and Save playlist opens a dialog to name a new playlist or pick one to save over, "then you wouldn't have to switch to the playlists subtab to save a playlist".
- Playlists are kept in the catalog, extending v0.17.0's catalog upgrade, with Show in as presets have it ("i wouldn't want my movies playlists in my other profiles") on a profile dialog page of their own (the developer's).
- Each playlist keeps a filter preset, which playing it applies, so autoplay's random picks after its end follow it ("so it continues with related items"), falling back to the profile's default filter where the profile doesn't show that preset (the developer's).
- Saving over a playlist that holds files the profile doesn't show drops them, after a confirmation naming how many, the developer's choice over a disabled save, since playlists will "most likely be profile specific most of the time".

### M15g - Play Recording by Share Watched

- A video's play counts once it reaches its end window, the resume setting where its saved place clears, by playing, a seek, or Loop repeating it, so skipping through random picks records nothing; short videos and plays with resuming off count by the same window.
- A photo's play counts once its Advance after time has run, with autoplay on or off, and its count waits while Auto-Pause holds playback but not while the user pauses its timer, since the photo still shows.
- The WebUI reads the end window from the resume settings as each video starts, and both sides check it with one rule, locked to a shared fixture; a reload's kept place says whether its play counted, so a reopen goes on with the play.
- Reviews found that the browser repeating a video under Loop fires no `ended`, so at a 0% end window, or before the first read answered, a looping video never counted; it now counts as its position wraps from the end. A failed read or play record now leaves a `last.log` warning, since nothing sends the play again.
- In Timer mode, a long video the timer advances before its end window records no play, as the rule says.
- The developer's test passed, with both settings' hints approved as worded: "Works, hints fine". The branch server's log held 24 play starts, of which one video and four photos counted.

### M15h - Playback History

- The catalog keeps every recorded play with its time in `playback_history`, added empty by v0.17.0's 14 to 15 upgrade step, so plays counted before it have no rows and an item's play count can be higher than its history.
- `POST /api/record-playback` takes an optional `playedAtUtc`, for the developer's script that brings their Plex watch history over: one more play at that time, with last played moving only forward, so plays can arrive in any order.
- A time with no offset, one that doesn't read as a time, or one more than 5 minutes ahead of the server's clock is refused with a plain-worded 400 that records nothing, rather than taken as now; the route reads the field as text, so a time without an offset is never taken as the server's local time.
- Clearing playback stats, named items' or every item's, and every item removal delete the items' rows in the same write, so the movies can be cleared before the import.
- Reviews moved an undated play's time to the route's clock, which the future check uses too, and made the M15f lacing time-out test deterministic after it failed once under load, its zero limit's timer losing to a small file's read.
- No developer test, since nothing changes in the app; it landed on its tests (1,678 C# and 3,752 WebUI) and the advisor's check.

## 2026-12-13

### Docs: Settle when a play counts

- Play Recording by Share Watched's open question is settled: a video counts once it reaches its end window, where resuming already counts it finished, so one setting decides both ("option 1 i think makes sense, then it's consistent").
- The developer extended it to short videos, which keep no place ("ignoring the minimum duration for storing progress"), and to photos with autoplay off, which count once shown for the Advance after time.
- Advance after gets a hint that it decides when a photo counts (the developer's: "maybe that should be noted next to the setting"), and End window, in the admin section's Resume settings, one that it decides when a video counts.

### Docs: Pull play recording and history into v0.17.0

- The developer's own script, outside the repo, brings Plex ratings and plays over through the API, and is ready to send each Plex play with the date it was played; the catalog kept only a play count and last played per item, with no per-play history.
- Play Recording by Share Watched and the history half of Playback History and Analytics move from v0.26.0 into v0.17.0, now Playback Sessions and History, as M15g and M15h (the developer's: "it'd probably be good to do it now so i can start getting accurate play counting and history now that i'll likely be doing all my watching within ReelRoulette").
- `POST /api/record-playback` gains an optional `playedAtUtc` in M15h: one more play at that time, with last played moving only forward and a plain-worded 400 for a value with no offset, one that doesn't parse, or one more than 5 minutes ahead.
- The charts, summaries, and export stay in v0.26.0, now Playback Analytics; every play is kept, with no retention setting, and clearing playback stats clears the items' history too, so the movies can be cleared before the Plex import.

### M15f - Enhanced Audio for Surround Sound

- The choppy sound wasn't surround sound. Sound captured while the developer watched The Hobbit in Firefox with Enhanced audio on reached the audio server as one burst every third of a second, 89% silent, with no underruns (measured 2026-12-13).
- Firefox's source showed why. Its WebM demuxer gives every frame of a laced Matroska block the block's time, and the path a captured element's sound takes into Web Audio keeps only the first, so one frame in eight played, while normal playback plays them all.
- mkvmerge laces by default, ffmpeg and HandBrake don't: 472 of the library's 540 MKVs were laced, and 287 of those played directly in Firefox, so they chopped with Enhanced audio on (scanned 2026-12-13 from a catalog copy).
- The server fix joined this milestone, rather than the recommended landing of the fold alone with a report on the fix to follow (the developer's: "most of the reason for this milestone was to fix the audio, so it should happen in the current milestone").
- The WebUI's hints say Firefox doesn't play laced sound whole, by its user agent, and the server streams a laced MKV there, whether Enhanced audio is on or not, since a stream's fragmented MP4 times each frame; the probe reads the lacing from the file's first audio block, since ffprobe doesn't report it.
- In headless Firefox, 7.1 test clips folded into stereo with the center and both surround pairs at −3 dB on their sides, and five laced clips played through a stream with no silences in any of 15 plays (measured 2026-12-13).
- The fold runs only in a secure context. In Firefox, none of the library's four 7.1 films reaches it now, since each streams and ffmpeg's stereo downmix keeps the dialogue, so the fold serves 7.1 files that play directly.
- The developer's test in Firefox passed, with The Nun II's dialogue and The Hobbit, Blade Runner, and a TV episode smooth through a seek: "ok everything plays fine now. and everything still loads/seeks almost immediately". Of the library's 145 movies, 63 still play directly in Firefox.

### Docs: Plan a Subtitles release before Accounts

- The developer asked how hard subtitles for movies would be, downloading missing ones from a service such as OpenSubtitles or Wyzie Subs, since "many of my movies already have .srt files beside them, but not all."
- A read-only report measured at least 47 of the 138 movies with a sidecar subtitle (exact names checked, no folder listed), 37 more with a text track inside the file, 17 with only picture tracks, and 37 with none; reading a text track out of an MKV reads the whole file, 1.8 GB in 6.2 s from the NAS.
- v0.20.0 — Subtitles comes after v0.19.0: sidecar files and the app's own cue overlay first, then text tracks inside files, a half-second timing nudge, and on-demand OpenSubtitles downloads last, so they can be dropped. Accounts through Playback History moved up one version, to v0.21.0–v0.26.0, with their milestones renumbered M19–M24.
- The app draws cues over the picture itself rather than through `<track>`, so subtitles look and time the same on every device, in fullscreen and in streams; Wyzie Subs was passed over since its terms rule out one key serving several accounts.
- Whether downloads belong in ReelRoulette at all is an open question in the design doc, from the developer: "i might change some of the details like whether i fill in the missing subtitles myself outside of ReelRoulette or not."
- Source Access Policy's item paths gained the poster and stream routes the report found missing, with the subtitle routes.

### Chore: Clear the WebUI's npm audit findings in its dev tools

- `ws`, which happy-dom brings in for the tests, moved from 8.22.0 to 8.23.2, past GHSA-37g9-w4hg-h9qr; only the lock file changed.
- The `minimatch` override moved from `^10.2.5` to `^11.0.8` (11.0.13 installed), since no fixed 10.x exists for GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4; the `brace-expansion` override went, since minimatch 11 requires the same version, and the `js-yaml` override stays, since without it openapi-core's pinned js-yaml 4.2.0 returns with three high-severity advisories.
- @redocly/openapi-core 1.x calls `minimatch` only when it fetches a spec from a URL, which the contract generator never does, so the generated types are unchanged; `npm audit` reports 0, and the built WebUI is the same.

### Test: Read ffprobe's output as JSON in the Core tests, so the Dolby audio remux test passes on CI's ffmpeg

- After WebUI Playback Cutover and Format Resilience landed, CI failed on Linux and Windows in the AC-3 and E-AC-3 remux test: ffprobe 8.0's and 9.0's CSV writer leaves a trailing comma where a stream or packet has side data, which the desktop's 9.1 doesn't, so every ffprobe read in the tests now reads JSON, as the server's probe already did.

## 2026-12-12

### M15e1 - WebUI Playback Cutover and Format Resilience

- The WebUI starts a fresh playback session for every play, history step, recovery, recheck, retry, and reload's reopen, through `POST /api/playback/sessions`, which answers the session and the item together; `POST /api/play/{itemId}` is gone, and media tokens are issued only for sessions.
- A video the browser can't play, or says it plays and then rejects, retries once through a session marked `playbackFailed`, which the server transcodes from where it stopped; a direct play with no metadata after 10 s, or a copied stream not playing at its place after 10 s, retries the same way, and only a failed retry shows the format notice or is skipped.
- Remux and transcode sessions play their HLS playlists natively where the browser plays HLS, and through hls.js's light build, loaded on demand, elsewhere.
- The developer's full pass on the iPad found films failing to start or resume ("so roughly 15% of my movie library had some kind of issue"), from the streams: copy runs now restart at a seek's keyframe and pause 5 minutes ahead, copy only the audio Apple's HLS specification lists, and leave out chapter and VobSub tracks, and every playlist is marked as independent segments.
- In the retest, 11 of 16 resumes of copied streams on the iPad stalled for 6–156 s while seeks during playback all played (measured 2026-12-11, from the server's log), so on Safari's native HLS a copied stream that starts partway plays hidden and silent from its start and jumps to its place once it plays; after that, every film rechecked loaded and resumed.
- Two of 11 resume jumps, deep into a 10 s GOP, fall back to an encode because Safari re-fetches the segment until the start limit retries it; `fastSeek` is an open question in the design doc. Ex Machina's AV1 marks no keyframes and falls back the same way, and the Star Wars and Cloverfield failures were damage in the files themselves.
- Reviews found and fixed a busy encode limit ending as "format isn't supported", a slow older session start ending the newer one, a pause during the jump falling back to an encode, and the bar showing the hidden play's time.
- Tested together with Playback Concurrency, Diagnostics, and Hardening; the developer's final test passed on the phone, the desktop, and the iPad: "desktop and ipad done, all good. movies resumed across all devices fine." Its log held 37 sessions and no failed streams.

### M15e2 - Playback Concurrency, Diagnostics, and Hardening

- Stream runs that encode the video share a limit, `maxConcurrentVideoEncodes`, 2 by default, set from the admin section's new Playback card; a request past it waits its turn, and after a minute the play stops on the server's reason without retrying.
- A page's new session ends its earlier remux and transcode sessions in the order the starts arrived, by a ticket each start takes on arrival, so skipping through videos keeps one conversion going.
- `GET /control/playback/diagnostics` lists the live sessions and the encode slots, shown in the Activity tab's new Playback sessions card.
- Ending a page's conversion when it stops playback or closes, rather than at its next start, is an open question in the design doc, for slow servers such as a NAS.
- Tested together with WebUI Playback Cutover and Format Resilience, and passed in the same final test.

### Docs: Add 5.1 HE-AAC to the choppy surround sound issue

- The final test of WebUI Playback Cutover and Format Resilience found The Hobbit: The Desolation of Smaug's 5.1 HE-AAC sound choppy in Firefox with Enhanced audio on, played directly, so the known issue and Enhanced Audio for Surround Sound's test now cover 5.1 HE-AAC, cut from that film since ffmpeg here can't encode HE-AAC.

## 2026-12-11

### Docs: Plan surround sound fixes for Enhanced audio

- The early look at WebUI Playback Cutover and Format Resilience found two Enhanced audio bugs older than this release, now known issues: 7.1 AAC and 5.1 Opus sound plays choppy in Firefox, and 7.1 sound loses its center channel, and with it the dialogue, to Web Audio's discrete fold.
- Enhanced Audio for Surround Sound joins v0.17.0 after the playback group, rather than the recommended start of v0.18.0 (the developer's: "1b: v0.17.0 milestone").
- The choppiness has no known cause, so a headless Firefox test finds it before its fix is built; 7.1 gets a fold of its own at the head of the gain stage.

### Docs: The server can run on a NAS as a Docker container

- `docs/design.md` gains "The server runs on a desktop or a NAS": the server also runs as a Docker container on a NAS, such as the developer's QNAP TS-464 through Container Station, beside the Windows and Linux desktop installs, so the library plays without the PC on (the developer's: "i would like to get it working on my NAS if possible so it'll be able to run without my PC on and that's where my media library is anyway.", then "2 - a" for a container and "4 - a" for keeping the desktop installs).
- Encoding video on the NAS's low-power CPU through its hardware encoder joins the open questions, as a milestone of its own in the NAS work (the developer's: "3 - b, leave it for that release."), and the work waits for a read-only report before it's planned, as a release after the last planned one for now (the developer's: "at the end of the planned releases for now. might move it up later.").

### M15d1 - Remux/Transcode and Segmented Streaming (HLS fMP4 Baseline)

- A playback session that needs a remux or a transcode gets an HLS stream of fMP4 segments under its media URL (`/api/media/{token}/index.m3u8`, `/init.mp4`, `/{index}.m4s`), served from one fragmented MP4 per run that the server indexes as ffmpeg writes it, in `streams/` beside the thumbnails, cleaned up when the session expires.
- A remux lists its segments from the file's own keyframe index, MKV Cues or the MP4 sample table, read by the server, and a file without a readable index has its video encoded instead; an encoded video is H.264 through libx264 within 1080p with AAC stereo, and without libx264 the stream fails with a reason (the developer's: "all recommended sound fine.").
- A stream that encodes the video starts where the player asks and restarts at a seek past what it has encoded, while one that copies the video runs once from the start; a copied HEVC stream is tagged `hvc1`, and open-GOP copies aren't marked as independent segments.
- ffmpeg's HLS muxer moved each segment's first keyframe in copied open-GOP video (measured 2026-12-11, ffmpeg n9.1 on the developer's desktop), so every run writes one fragmented MP4 through the MP4 muxer, one fragment per keyframe, instead.
- Reviews found and fixed restarts racing between requests, a seek restarting a run that had already written its segment, a resume encoding segment 0 first, and a failed encoder check cached for good.
- Ending a device's abandoned runs went to Playback Concurrency, Diagnostics, and Hardening, and the release checks gain a transcode playing in the Windows VM.
- Landed with Event Stream Heartbeat on their tests and the advisor's reviews, without a developer test, since the WebUI starts no remux or transcode sessions yet.

### M15d2 - Event Stream Heartbeat

- The server writes a `ping` on each event stream 20 seconds after its last write, outside the event envelope, and ends a stream whose ping fails, so Connected clients drops a device that went away after a while; the WebUI reopens a stream after 45 seconds with nothing on it, with its last event ID, without showing Reconnecting… or reloading.
- The WebUI's event map is a value, so the stream listens for every server event type and any of them keeps it from looking quiet.
- The Core tests' `TestClock` gains timers, so code waiting on a `TimeProvider` can be tested without a package.
- Landed with Remux/Transcode and Segmented Streaming on their tests and the advisor's reviews, without a developer test.

## 2026-12-09

### M15c - Media Token Lifetime and Direct-Stream Sessions

- Media tokens from plays, random picks, and playback sessions share one store with a lifetime: a token lasts while a response on it is open and for an hour after its last use, so a playing video never loses its stream, and an expired token answers as an unknown one (the developer's: "1 - a 2 - option a should be fine with option a for #1 yeah?"). `docs/design.md` gains "A video's stream lasts an hour unused".
- At most 1,000 tokens are kept, dropping the one unused the longest with no response open, with a `last.log` entry when the cap drops one, and a playback session's id is its media token, so a session lasts as long as its stream.
- When the player reconnects a video to a fresh media URL, after an expired token or a server restart, it holds the last picture on screen until the new source plays, rather than going black, and lets it go if the fresh source fails too, under "A video reconnects without going black".
- The release checks gain a video paused for over an hour on the iPad playing on with its picture held.
- The developer tested the branch on a copy of their data through `run-server.ps1`, a video picking up with its picture held while the server restarted under it ("Test passed").

### Docs: Move playback history to a release of its own, with counting a play by share watched

- Playback History and Analytics leaves v0.17.0 for a new last release, v0.25.0 — Playback History, as M23b, joined by M23a Play Recording by Share Watched from `TODO.md`, whose rule is `docs/design.md`'s open question When a skipped play counts, and the `TODO.md` line goes (the developer's: "i think we actually move M15c2 out of this release and put it in it's own release at the end of the milestones for now. we can add the playback recording based on percentage TODO item as another milestone in that release since they're related. then remove the TODO.").
- Media Token Lifetime and Direct-Stream Sessions, left alone in its group, becomes M15c, and Per-Account Library Data no longer moves a playback history that won't exist yet, while the history keeps its rows per account from the start.

### M15b1 - Event Contract Fixes

- The event envelope's payload `oneOf` lists every event payload, `ItemMetadataChangedPayload` included, and a Core contract test checks that every `*Payload` schema is in it; that payload's description names TMDB's fetch as a publisher, with a null `clientId` for a refresh's.
- Built at the same time as Server Playback Decision Engine and Resume Position and Play Recording, as one group tested and landed together (the developer's: "running together is fine, but they should be renamed to M15b1, M15b2, and M15b3 then."), and the developer's test of the merged group on a copy of their data passed ("Test passed").

### M15b2 - Server Playback Decision Engine

- The server chooses direct, remux, or transcode for each playback session from the video's probe result kept in the catalog, its extension, and the browser's hints, through `POST /api/playback/sessions`, which records no play; a request saying direct playback failed always transcodes, nothing remembers the failure, and each decision is a `last.log` entry without file names or paths. `docs/design.md` gains "The server chooses how each video plays" (the developer's: "2 - ok").
- An HEVC stream tagged `hev1` in an MP4 or MOV decides remux, since Apple's devices want `hvc1`, and the container is read by extension, with `.mov` its own key; an `.mkv` goes out untyped, so the cutover can't build its hint from `video/x-matroska` alone.
- The refresh's durations stage becomes the probe stage, which the WebUI calls Probing videos (the developer's: "1 - fine"), probing each new or changed video and every video once after the upgrade, about 11 minutes on the developer's library, with a release check that playing and seeking during that first refresh works as usual (the developer's: "3 - ok").
- A video replaced at the same path gets its new duration and its thumbnail's frames from across its new length, so `ISSUES.md`'s issue narrows to its loudness.
- Part of the M15b group, tested together on a copy of the developer's data ("Test passed").

### M15b3 - Resume Position and Play Recording

- The server keeps where each video was left, shared by every device: Library plays and Next and Previous steps resume there, random picks start from the beginning, and Stop keeps the place as a pause does. Places in a video's first 5% or of a video under 5 minutes aren't kept, the last 10% clears it as finished, as Jellyfin's defaults do, and places last 365 days, all in the admin Resume card (the developer's: "2 - a sounds good").
- The player saves the place every 10 s of playback, one save at a time with a time limit, and as playback settles; a looping video follows the same rules with no special case (the developer's: "the looping thing sounds weird, wouldn't it just save wherever it was when you pause/stop or play another item based on the normal rules without any special case needed?").
- Clear resume points… is its own action beside Clear playback stats…, which leaves places alone (the developer's: "4 - add as it's own option, i likely would want to be able to clear it but not at the same time as clearing the playback stats."), and Don't record plays in this profile saves no places either.
- A Library tile shows its video's place as a progress bar, orange over a dark gray track in the scrub bar's gray (the developer's: "it should have a dark grey bar going all the way across kind of like how the scrub bar is. orange up to the resume point and dark grey past it.").
- A play counts once its media starts, so `POST /api/play/{itemId}` records none and a file that fails to load counts nothing; `TODO.md` and `docs/design.md`'s open question When a skipped play counts hold counting a play only after a share is watched (the developer's: "i definitely want to stop skipping through random plays recording playbacks for every skipped video").
- Part of the M15b group, which the developer tested on a copy of their data through `run-server.ps1`: resuming a paused movie from its tile on another device, Clear resume points…, the first refresh's probe pass, and the tile's track ("Test passed").

### Docs: Group v0.17.0's next three milestones as M15b1 to M15b3

- Event Contract Fixes, Server Playback Decision Engine, and Resume Position and Play Recording are built at the same time, so they become the group M15b1, M15b2, and M15b3, to be tested and landed together, and the milestones after them move up a letter, from M15c1 to M15e2 (the developer's: "running together is fine, but they should be renamed to M15b1, M15b2, and M15b3 then. slices that run together should be grouped. the rest move up a letter.").

### M15a - Seamless Reloads with Stop and Clear Selection

- Stop ends playback from the playing item's menus and an icon button on the Info tab's Current file card, putting the player back as a fresh page has it, and Current file then says "Nothing is playing.", on a fresh page too (the developer's: "Nothing is playing.").
- Selected file follows the Library's selection, with Clear selection on its card, and Show info or Edit metadata… on a tile makes that tile the selection: a selection of one shows and edits as that file, and after Show info a tap on another tile adds it to the selection (the developer's: "Both as built").
- A reload in the same tab or app window reopens what was playing at its place, counting no play, and the admin section on its page. A video Auto-Pause held stays held until what covers the player goes, and the place is read once and kept as the tab hides, so a restored Android tab doesn't reopen an old place.
- A page reloads itself onto a new server build once a reload would lose nothing, a playing video included, and shows the update notice while unsaved changes, typed text, an open dialog, or a request on its way hold it.
- The WebUI's bundle passed Vite's 500 kB chunk-size warning, 499.33 kB on main and 504.61 kB after (measured 2026-12-09 on the CachyOS desktop), and `TODO.md` records splitting it.
- The developer tested the branch on a copy of their data through `run-server.ps1`: Stop, the selection with Show info, reloading mid-video on the desktop and the iPad, and the page's own reload onto the installed build ("Test passed").

### Docs: Rework v0.17.0's plan: seamless reloads first, session routes with the decision engine, resume positions on tiles, and a probe stage

- A check of v0.17.0's plan against the code reworked the release. Seamless Reloads with Stop and Clear Selection moves to the front as M15a, since its traps describe today's play request, which later milestones change (the developer's: "1 - First"), and drops its release check, since its spot check on a copy covers a page reloading across an update (the developer's: "1 - Drop the check"). The rest renumber after it, from M15b to M15f2.
- Playback Session Contracts becomes M15b Event Contract Fixes, and the session routes move into M15c1 Server Playback Decision Engine's Contract slice, since the route test refuses a route that isn't served (the developer's: "1 - With M15b1").
- The decision engine keeps each video's probe result in the catalog, filled by the refresh's durations stage, which becomes a probe stage renamed through the code, the contract, and the WebUI (the developer's: "option 1. and if it's added to the existing probe (which makes sense) then the name of that stage should probably reflect that"), and it fixes the duration half of a video replaced at the same path.
- Measured on 2026-12-09 on the developer's desktop with the media on the NAS: a cold probe takes a median of 93 ms and at worst 490 ms, a first pass over the library's 20,319 videos about 11 minutes at 8 at a time, a refresh that finds no changes 25.6 s with its durations stage 0.17 s, and the probe results about 8 MB of the 121 MB catalog.
- M15c2 Resume Position and Play Recording, renamed from Resume Position and Session Continuity, resumes Library plays and Next and Previous steps on any device, starts random picks from the beginning, and shows a saved position as an orange bar along a Library tile's bottom (the developer's: "i guess option 1, but something to add here would be that the tiles should probably show which videos have a saved position. kind of like how YouTube does it with the small progress bar at the bottom of the tile. ours would use the apps orange instead of red."). Its Play recording slice counts a play once its media starts, a new design entry.
- M15f1 WebUI Playback Cutover and Format Resilience fixes the mid-file recovery loop, so such a video reaches the transcode retry (the developer's: "1 - Fix it"), and ISSUES.md names both intended fixes.
- TODO.md gains an option to show a video's length on Library tiles (the developer's: "the time showing on the tiles could be a nice option to add. we could add that to the TODO list since it's relatively small.") and revisiting the Browser-Playable Filter.
- Missing Depends on lines, acceptance, and Contract slices are added, stale citations fixed, release checks no longer ask for Windows apart from Remux/Transcode's one VM check, and two Open questions cover the probe stage's words in the WebUI and how Firefox plays the HLS stream.

### Docs: Plan v0.16.0's follow-ups: seamless reloads with Stop and Clear selection, event contract fixes, and a backups copy

- M15f Seamless Reloads with Stop and Clear Selection joins v0.17.0: a page reloads itself when the server's build changes and nothing unsaved would be lost, even while a video plays (the developer's: "since updating is a user triggered action, i think reloading is fine even if a video is playing"), and every reload reopens what was playing at its place and the admin section, kept per tab or window (the developer's: "yeah, i'd reopen it", then "Yes, both").
- Stop ends playback from the playing item's menus and an icon button on the Info tab's Current file card, and the Selected file card shows the Library's selection with Clear selection beside it, each left of Edit and disabled with "Nothing playing" or "Nothing selected" (the developer's: "menu item works, i'd probably also add it as an icon button on the current file card in the info tab"), while Show info or Edit metadata on a tile makes it the selection (the developer's: "1 - Select that tile").
- M15a Playback Session Contracts gains the event envelope's missing `ItemMetadataChangedPayload` and the TMDB fetch as one of its publishers.
- `TODO.md` returns, as the home for work too small for a milestone (the developer's: "yes, bring it back. it's the home for anything too small for a full milestone."), with a `--backups` flag for `copy-live-data.sh`, and the project's `CLAUDE.md` names it again.

### Bugfix: Rotate the backups after an import or a restore only while backups are on

- After an import or a restore, the server runs the scheduled backups' rotation only while backups are on; while they're off it trims only the backups taken before an import, a restore, or an upgrade, as v0.16.0's upgrade does, so turning backups off never loses scheduled ones (the developer's: "Yes, all four", on the follow-ups from v0.16.0's release).
- The tests with backups off and daily retention on failed with the fix undone, and those with backups on failed with the replace always trimming only the safety backups.

### Chore: Start v0.17.0 at v0.17.0-dev.1

- v0.16.0 is published from d130649c (the developer's: "Release created"), so its release checks leave the testing checklist, the milestone checker compares against the `v0.16.0` tag, and the version moves to v0.17.0-dev.1 for v0.17.0 — Playback Sessions.

### Chore: Release v0.16.0, Double Feature

- v0.16.0 is set as the version, its changelog cut, and its section gone from MILESTONES.md, with every milestone landed: titles and release dates, two side panels, tag ids with names unique within a category, the Add/Edit Source dialog and changing a source's folder, movie metadata and posters from TMDB, and a backup before an upgrade.
- The developer's manual pass on v0.16.0-dev.1, installed on their own library after a backup, passed (the developer's: "All passed"), and the Windows 11 VM sat this release out, as the Verification says in the developer's wording.
- The upgrade check on the developer's schema 13 catalog, copied by the developer from its before-upgrade backup, kept all 49,319 items, 340 tags, 25 presets, and 7 sources, with the upgrade taking 294 ms after its backup (measured, 2026-12-09).
- The developer signed off the pass ("Sign off").

### Chore: Prepare the v0.16.0 release, Double Feature, for its testing pass

- v0.16.0 is named Double Feature, for movies and the tabs' two side panels (the developer's: "Double Feature is good, works on multiple levels. i like it."), its changelog is condensed, and its release notes are drafted and approved (the developer's: "otherwise it looks alright."), with the upgrade note rewritten around the backup taken before an upgrade ("Looks good").
- The testing checklist is reset without the Windows 11 VM this time (the developer's: "drop the windows VM this time."), with manual checks added for the release date sort and filter and a tag category's search, which the developer reports passing, and an agent check, for the final build, that a fresh copy of the live catalog upgrades from schema 13 to 14 after its backup (the developer's: "ok to do").
- The developer runs the manual pass, the in-app update from v0.15.1 included, on the last dev build on their own library after backing it up (the developer's: "i'll just do one quick smoke check trying out each thing on the dev build on my real library.").
- The build, tests, SystemChecks, WebUI verify, the packaged-server smoke test, the web deploy check, the script tests, and the docs and milestone checks passed on the merged tree (2026-12-09).

### Improvement: Back up the library before the server upgrades it

- A start that finds an older `library.db` first writes `library.db.backup.{stamp}.before-upgrade` at the old version, synced to disk, then upgrades, so going back to the release before needs no backup the user made before updating (the developer's: "why is this like that? seems a bit strange.", on the release notes' advice to copy the data folder by hand, then "yeah, let's fix that.").
- It's kept apart from the backup count and the time between backups like the backups taken before an import or a restore, the Backups card marks it "(before upgrade)", and only that safety pool is trimmed after the upgrade, so turning backups off never loses scheduled ones.
- If it can't be written, the library stays as it was and the server runs without one, saying the library couldn't be backed up before its upgrade.
- On a copy of the developer's 112 MB schema 13 catalog it took about 0.2 s, and the upgrade 233 ms (measured, 2026-12-09); the developer's spot check passed ("Test passed").

### Docs: Let the release pass's last dev build open the real library

- `CLAUDE.md`'s rule that only a released build opens the real data counts the release pass's last dev build as released, since its upgrade step no longer changes, so the developer runs the manual pass and the update from the last release on their own library, after backing it up (the developer's: "the dev release right before the actual release counts as a released build for that rule. i still backup my library beforehand just in case.").
- Testing a branch says the copy holds the thumbnails and posters as well as the catalog and settings, as `run-server.ps1` copies them.

### M14f - TMDB Movie Posters

- Each fetch of a movie downloads its TMDB poster at `w342`, without the token, into the thumbnails folder's `movie-posters/`, and movies keep their frame thumbnails, so a tile can switch between the two at once (the developer's: "the movies should still generate their thumbnails so you can easily switch between posters and thumbnails, and the posters download as long as you have the TMDB token saved").
- Appearance's Show movie posters, on by default and kept in the profile like the rest of Appearance (the developer's: "1 - Per profile"), shows a movie's Library tile as its poster; the Info tab shows no image and duplicate review keeps the frame (the developer's: "the info tab shows neither. as-is for everything else.").
- An `itemPostersChanged` event shows new posters on every device as each fetch ends (the developer's: "yes, add the event"), and a poster is kept six months at most, as TMDB's terms allow.
- Admin's TMDB card shows a token's worth of dots while one is saved, without the token ever being sent back (the developer's: "could it show like the shared token field?", then "could we increase the length of the placeholder so it's believable?").
- The developer's spot checks passed on the posters ("works btw, looks much nicer browsing with the posters.") and on the token field ("looks good, now it matches how it looks after typing before saving it.").

### M14e - Movie Metadata from TMDB

- A source can hold movies, and each refresh fills its movies' titles and release dates from TMDB with their genres, directors, collection, and edition as tags in Genre, Director, Collection, and Edition, matched by the `{tmdb-N}` the developer's renaming script writes into their folder names, and Fetch from TMDB does it on demand (the developer's: "basically something to automatically handle adding the metadata to my movie collection without having to do it by hand").
- A fetched name matches a tag only within its own category, TMDB's values replace the movie's tags in those four categories, a movie is fetched when new, renamed, or six months old, only in enabled sources, and a failed fetch waits for the next refresh without failing it.
- Admin's TMDB card takes the owner's own API Read Access Token, sent only as a Bearer header, never logged or returned, and credits TMDB with its logo, downloaded unchanged (the developer's: "Download it").
- Admin's Sources card adds and edits a source in one dialog, a new source can be named as it's added, and Edit Source changes a source's folder, keeping every item, by the rule an import's remap uses (the developer's: "you'd be able to change a sources path without having to import an exported copy").
- The developer's spot checks passed on the Sources card ("looks good. the sources card looks much cleaner too."), on moving a source's folder ("seems fine, the refresh after had no changes so it worked correctly."), and on fetching their movies from TMDB with their own token ("Test passed").

## 2026-12-08

### M14e: Let Edit Source change a source's folder

- Edit Source changes a source's folder for when its files have moved, keeping every item with its tags, plays, ratings, and metadata at the same place inside the new folder, through one helper that an import's remap uses too, which also fixes the stale recent-pick folder keys an import left (the developer's: "you'd be able to change a sources path without having to import an exported copy").
- A folder is refused as adding one is, and when none of up to 20 of the source's files, spread through it, is in it (the developer's: "only if it's simple, option 1 - refuse it"); a running refresh, import, or restore refuses the move, which the dialog shows by disabling Save while a refresh runs.
- A move publishes `resyncRequired` with reason `sourceMoved`, so every device reads paths again, the player's included, and an open Edit Source follows another device's move.
- Moving the developer's 23,457-item source took 342 to 420 ms on copies of their catalog (measured, 2026-12-08), and their spot check, moving Movies to a link to the same NAS folder on a copy, passed with the refresh after finding no changes ("seems fine, the refresh after had no changes so it worked correctly.").

### M14e: Let a source hold movies

- Each source says whether it holds movies, through schema 14's step, v0.16.0's one upgrade step, which also adds each item's TMDB columns for the fetch to come; the step took 244 to 277 ms on copies of the developer's catalog (measured, 2026-12-08), and a change to a source's contents restarts the refresh.
- Admin's Sources card adds and edits a source in one dialog, opened from icon buttons in the card's heading, in place of the add row that cut off its selects on the phone (the developer's: "the add source should probably become a dialog… then both add and edit can become one shared dialog"), and a new source can be named as it's added, its folder's name showing as the placeholder (the developer's: "add source should gain a name field so you can name it immediately if you want").
- One shared submit field serves every dialog field that saves on Enter, which gave the Tags tab's New tag name the guard against an IME's Enter that it lacked.
- Changing a source's folder is planned as three slices of this milestone, reusing import's rule of keeping each item's place inside the folder (the developer's: "we'll insert source remapping as a slice in this milestone since i think it'll be small if we can reuse whatever importing a backup does"), and a folder holding none of a sample of the source's files is refused (the developer's: "only if it's simple, option 1 - refuse it").
- The developer's look at the Sources card and its dialog passed ("looks good. the sources card looks much cleaner too.").

### M14d - Tag Ids

- Every tag has an id, through the catalog, the server, the API, its events, and the app, so a rename changes one row, a delete or merge is one transaction across items, visibility, presets, and profile filters, and each device follows a merge or drops a deleted tag as the tag catalog changes (the developer's: "tags and categories should probably just get id's").
- A tag's name is unique only within its category, so the same name can mean different things in different categories (the developer's: "i've already ran into certain times when i'd want to use the same tag name in more than one category for different things"); a rename or move onto a name the category has merges, the surviving tag keeping its own Show in (the developer's: "Its own"), and deleting a category merges its tags into Uncategorized's namesakes.
- The Info tab and Auto Tag group tags under category headings (the developer's: "i was already thinking of doing option 3 anyway so let's do that"), and text names a tag's category only when another category shares its name.
- The Tags tab holds its changes, category deletes included, in one order that Save keeps, so a new tag can take a name a rename or delete freed without saving first.
- Tag names compare by one fold in C# and the app, locked to a shared fixture; schema 14's step, v0.16.0's one upgrade step, took 239 to 268 ms on copies of the developer's catalog (measured, 2026-12-08).
- The developer's spot checks passed on the storage slice ("Test passed") and on the category grouping ("Test passed"), and the contract slice landed on its tests and reviews, since nothing in it shows in normal use.

### M14d: Carry tag ids through the API, its events, and the app

- Every tag in the API is an id, through the tag catalog, items, filters, presets, profiles, visibility, and Auto Tag, and the interim name adapter is gone; tags are created, updated, and deleted by id, with the app making a new tag's id.
- A rename or move publishes only `tagCatalogChanged`, which lists a merge's ids, and each device moves a merged tag's id and drops deleted tags' and categories' ids everywhere it holds them, re-querying the Library when its filter is touched; after a resync it drops ids the catalog lacks once that resync's presets reload has ended.
- The Tags tab holds its creates, renames, and deletes in one order that Save keeps, so a new tag can take a name a rename or delete freed without saving first.
- It landed on its tests and three review rounds, which fixed a merge not re-querying another device's Library and a resync's timing, with no spot check, since nothing in it shows in normal use (the developer's: "yes, i only spot check when there's something i'd notice during normal usage").

### Docs: Point branch testing at the standard's rule

- Testing a branch cites the standard's rule that the developer tests only a branch whose change they'd notice in normal use, rather than saying every branch is tested (the developer's: "yes, i only spot check when there's something i'd notice during normal usage", then "record it, but don't duplicate it, just reference the one rule where needed").

### M14d: Store tags by id, with each tag's delete and merge in one transaction

- Schema 14's step from 13, extended in place as v0.16.0's one upgrade step, gives each tag a GUID id, keys item tags and tag visibility by it with a unique name within each category, and rewrites stored preset and profile filters from tag names to ids, dropping names that are no tag and deleted categories' leftover ids.
- Core and the server work by tag id, while one interim adapter keeps the API's tag names in every route and event until the Contract slice, so the WebUI and its tests are unchanged.
- A rename changes one row; a delete and a merge each run in one transaction across items, visibility, presets, and profile filters, so the preset rewrite no longer runs after and outside the profile write, and a merge keeps the surviving tag's own Show in (the developer's: "Its own").
- The whole step took 239 to 268 ms on fresh copies of the developer's catalog, leaving 340 tags with ids, 27,856 item tags, every preset reference an id, and no two presets made equal (measured, 2026-12-08).
- The developer's spot check on a copy, applying a tag preset and renaming one of its tags, passed ("Test passed").

### Chore: Always run run-server.ps1's server on a fresh copy of the live data

- `run-server.ps1` always runs the server on a fresh copy made by `copy-live-data.sh`, from the main checkout as from a worktree, and deletes it when the server stops, so main's source can never open or upgrade the developer's library while its release's upgrade step is still changing (the developer's: "Make them").
- `-OnCopy`, the worktree refusal, and `-Framework`, whose other value only served Windows, go, and the script runs on Linux only, like the copier; `docs/dev-setup.md` says plain `dotnet run` uses the real data unless pointed at a copy.
- The script tests' 5 new or changed cases failed against the old script, with the server given the live data from the main checkout and refused from a worktree, and all 25 pass with the change (2026-12-08).

### Docs: One catalog schema version per release, and only released builds on the real library

- A release that changes the catalog gets one schema version, whose upgrade step from the last release's each of its milestones extends in place, since the developer's library runs only on the installed release (the developer's: "now that i always test on copies of my data every release can get 1 schema upgrade when needed. i'll only use the previous installed version on my real library until the next release").
- Main, branches, and dev builds run only on copies, branch tests stop and restart the installed server, and the rule against building in main while the developer's server runs goes, since that server no longer runs from main.
- Tag Ids and Movie Metadata from TMDB extend schema 14's step rather than adding 15 and 16, and v0.19.0's Failed Thumbnail Memory and Catalog Write Speed share one step; the developer's live catalog was still at schema 13 (measured on a copy, 2026-12-08).

### Docs: Plan tag ids, with tag names unique within a category

- Tag Ids joins v0.16.0 as M14d, ahead of TMDB, which moves to M14e and its posters to M14f (the developer's: "it becomes the new M14d and the rest move down"), since a tag name has to be usable in more than one category (the developer's: "i've already ran into certain times when i'd want to use the same tag name in more than one category for different things") and tags get ids (the developer's: "tags and categories should probably just get id's").
- With ids a rename changes one row, where today renaming the most-used tag rewrites 3,212 item rows, every preset, and every device's filters (measured on a copy, 2026-12-08), so Tag Rename and Delete Events is retired (the developer's: "makes sense") and Failed Thumbnail Memory takes M17b2.
- Ids are made by whichever side creates a tag, the app or the server (the developer's: "Whoever creates"), after asking "doesn't the server have to hand out ids for tags/categories it creates for movies anyway?".
- Renaming onto a name the category has merges the two (the developer's: "Merge"), and the tag that stays keeps its own Show in (the developer's: "Its own"); a deleted tag leaves every stored filter (the developer's: "ok, not sure why you'd leave it in place").
- The Info tab and Auto Tag group tags under their categories (the developer's: "i was already thinking of doing option 3 anyway so let's do that"), and text names a tag's category only when another category shares its name.
- Movie Metadata from TMDB matches a fetched name only within its own category, and the upgrade step's core SQL took 237 to 293 ms on copies of the developer's catalog, whose 13 presets naming tags it converts (measured, 2026-12-08).

### Docs: Put movies' collections in a Collection tag category

- A movie's TMDB collection becomes a tag in Collection rather than Series (the developer's: "series for movies should be collection"), while a TV show's name stays in Series, so the design entry on what tags hold becomes **Genres, directors, collections, series, and editions are tags**, and Movie Metadata from TMDB's fetch, its added categories, and its spot check name Collection.
- The developer's catalog has no category named Collection and no tag holding "collection" (measured on a copy, 2026-12-08).

### Docs: Name directors, not creators, in the tags design entry

- The design entry **Genres, creators, series, and editions are tags** becomes **Genres, directors, series, and editions are tags**, since Creator was dropped for a Director tag category, and Movie Metadata from TMDB's Goal names the Series tag rather than TMDB's collection, so the milestone reads one way throughout (the developer's: "m14d has inconsistency within it. one line says "genres, directors, collection, and edition as tags" then the next still says "Genres, creators, series, and editions are tags"").

### Docs: Say live data copies go to the main checkout

- `CLAUDE.md`'s line on `copy-live-data.sh` says the copy lands in the main checkout's scratch folder, even when run from a worktree, as the script now does (the developer's: "Push both").

### Chore: Keep live data copies in the main checkout when copying from a worktree

- `copy-live-data.sh` copies into the main checkout's `artifacts/scratch/`, even from a session's worktree, so a copy and the measurements saved beside it no longer go when the worktree is removed, while the standard still has sessions delete a data copy once its result is recorded (the developer's: "we could do that as long as the standard rules cover removing the copied data and leaving the measurements. which i think they do").
- `run-server.ps1 -OnCopy` expects its copy there too, so a branch test from its worktree still runs on a fresh copy and deletes it when the server stops; a copy left by closing the terminal now stays in the main checkout's scratch.
- The script tests failed against the old scripts, 3 cases with the copy landing under the worktree, and pass with the fix, 26 cases (2026-12-08).

### M14c1 - Title and Release Date

- Item metadata narrows to a title and a release date: Genre, Creator or artist, Album or series, and Comment leave the catalog, the server, the contract, and the Info tab, since genres, creators, series, and editions are kept as tags.
- The year becomes a release date, a whole day written YYYY-MM-DD and typed as text, read by one rule in C# and the WebUI locked to a shared fixture, and the Library's Year sort becomes Release date.
- Schema 14's upgrade step from 13 is rewritten in place rather than followed by another version, since schema 14 never shipped and the developer's catalog was still at 13 (the developer's: "technically if i don't start my real server before title and release date we could just redo the schema 14 migration and save a schema version, yeah?"). The rewritten step took 138 to 145 ms on copies of the developer's 49,319-item catalog, and a fresh copy still read schema 13 before landing (measured, 2026-12-08).
- Released is a date filter like Added and Created, with This year, Last year, Last 5 years, and Last 10 years, in place of the range of years (the developer's: "would prefer if the release date filter was the same as the "Added" and "Created" filters"), and every date filter's custom range reaches back to 1800, so older films can be filtered.
- An untitled item shows its file's name without the extension, and the editor starts its Title there, storing nothing unless it's changed (the developer's: "title should automatically be set to the filename instead of null", then "prefill works", and on finding the stem couldn't be saved, "Show the stem").
- Copy title, the shown name, sits beside Copy name, the whole file name, in every menu that names an item (the developer's: "should add a "Copy title" option then"), the Library tile's included (the developer's: "add both to the library tile menu too").
- Each tag category in the Filter tab has a Search… field, ported from the dropped Genre and Creator Values branch's saved patches.
- The developer's retest of the group on a copy of their data passed ("Test passed").

### M14c2 - No Profile Question

- Creating a tag, a category, or a preset asks nothing about profiles, and what's new shows in every profile, profiles added later included, while Show in in the edit dialogs still hides it from chosen profiles (the developer's: "we can keep those because it's already built and not annoying like the popup after adding").
- `onlyProfileId` leaves the three create requests, the create routes no longer publish `profilesChanged`, and the in-app dialogs lose the two-answer choice, which only the question used.
- The developer's test passed with M14c1's, on the same testing branch ("Test passed").

### Docs: Point Title and Release Date's tag search at the saved patches

- The dropped Genre and Creator Values branch's commits and its uncommitted Filter by this tag fix are saved as patches in its scratch folder, and Title and Release Date's Tag search slice points there, so the branch and its worktree could go (the developer's: "what about the two other nested sessions? they can be cleaned up, yeah?").

### M14b - Two Side Panels

- The tabs sit in up to two side panels, one on each side of the player, arranged by dragging tab icons between rows or to the far side of the player and by a grip that swaps the panels' sides, with each device keeping its own layout and no setting (the developer's: "this brings back the ability to have the panel on the left if desired, but in a smooth way that needs no setting").
- Below 1,200 px the panels merge into one, which follows the two panels' side and width, and below 800 px it becomes the overlay as before; P hides or shows every panel.
- A drop's outline sits beside the player where the panel will go (the developer's: "the drop zone would probably be better if it was instead beside the player where the panel will actually go").
- The app gives Escape no job and the number-key tab shortcuts are gone (the developer's: "remove all escape"), while Android's back gesture still closes a dialog.
- One drag controller now serves tab icons, panel grips, the resize handles, admin's Edit Layout, and row reordering, so a cancelled pointer puts any drag back.
- The developer's test of the branch on a copy passed ("otherwise it works exactly how i wanted"), and so did their look at the outlines ("the outlines look right").

### Docs: Say where Title and Release Date's tag search fix waits

- Title and Release Date's Tag search slice says the Filter by this tag fix it ports is uncommitted in the dropped Genre and Creator Values worktree, which stays until the slice is ported.

### Docs: Narrow metadata to a title and release date with genres, directors, series, and editions as tags, and plan removing the profile question

- Genre and Creator Values left the plan without landing: genres and directors become tags in tag categories rather than metadata fields (the developer's: "yes, both as tags. solves the problem without creating a split system and unneeded complexity"), since the developer keeps a tag category per kind of content so creators don't mix (the developer's: "a plain creator tag doesn't really fit with how i organize my library").
- Item metadata narrows to a title and a release date (the developer's: "let's narrow the metadata to just title and release date (instead of year) since those can apply to pretty much everything"), and series and edition become tag categories added when needed (the developer's: "series can become a tag category that's added automatically when needed").
- Title and Release Date removes Genre, Creator, Album, and Comment, turns the year into a whole release date filtered by a range of years, and brings a Search box to each of the Filter tab's tag categories; No Profile Question removes the creation question while Show in stays (the developer's: "we can keep those because it's already built and not annoying like the popup after adding").
- Movie Metadata from TMDB fills the title and release date and adds Genre, Director, Series, and Edition tags; Two Side Panels became M14b, as a group left with one milestone takes the plain letter.

### Docs: Plan movie metadata and posters from TMDB in v0.16.0 and TV shows in v0.24.0, and record their design

- Movie Metadata from TMDB joins v0.16.0 after group M14b, filling a movie source's metadata from TMDB with no work by hand, in place of File Metadata Sync (the developer's: "basically something to automatically handle adding the metadata to my movie collection without having to do it by hand").
- A movie matches exactly by the `{tmdb-N}` in its file or folder name, which the developer's renaming script writes, and TMDB's values replace the fields on each fetch (the developer's: "b is probably simpler, i doubt i'd ever edit the metadata for movies anyway").
- Edition becomes a seventh metadata field, which a movie's `{edition-…}` fills (the developer's: "i spent a good amount of time getting all of them labeled properly so i always know which edition i have").
- TMDB Movie Posters follows it in v0.16.0 (the developer's: "would make browsing movies a lot better considering i'll hopefully be able to use ReelRoulette for my movie watching soon"), and TV Show Metadata from TMDB opens a new last release, v0.24.0 — TV Shows.
- The report counted 145 items carrying a TMDB id in the developer's catalog, 138 movies and 7 extras in one movie's subfolder, with 10 edition values, one covering 115 movies, and no movie in two editions.

### Docs: Drop File Metadata Sync

- File Metadata Sync left the plan without being built (the developer's: "i feel like maybe file metadata sync is going to be a hassle to implement correctly", then "yeah, drop it"): writing tags into the real media files needed per-format work, a merge policy, and rating conversion, and a file changed and then moved before a refresh could lose its item's data, since moves match on the whole file's fingerprint, for little everyday gain while everything that uses the metadata is in the app.
- Metadata stays in the catalog: editing it never touches the media files, and genres and creators stay plain text joined with ", " for the editor and the filter.

### Docs: Plan Genre and Creator Values in v0.16.0 beside Two Side Panels, and record their design

- Genre and Creator Values joins v0.16.0 in group M14b beside Two Side Panels, filtering by genre and creator and editing them as values, since tags stood in for them (the developer's: "there needs to be a way to filter by Genre & Creator. i currently have to use tags for this, but it'd be much better to filter the metadata"); File Metadata Sync moved after it, as M14c.
- Genre and Creator each hold several values, split on commas and semicolons (the developer's: "split both fields on commas and semicolons"), with an include list and an exclude list for each in the Filter tab (the developer's: "i'd implement it as two filter lists, both an include and exclude list").
- They're edited as values, like tags, across a selection too, while the field stays plain text joined with ", " (the developer's: "values, like tags. but it should probably still be stored in plain text so it can be synced easily to the files").
- The report measured, on a synthetic 49,000-item catalog, two folded value columns on items at 0.36 s and 4.9 MB to upgrade, with filtered counts in 12 to 21 ms, against 1.3 to 1.4 s and 30 MB for a table of values.

### Bugfix: Keep the Log Viewer's most-rows test well inside its time limit in CI

- The admin screen test of the Log Viewer's most held rows timed out in CI on two pushes in a row after drifting up (4,298 and 3,499 ms on green runs, then 5,223 and 5,052 ms against the 5-second limit), since it drew 5,000 rows and CI runs it about twice as slowly as the desktop.
- The viewer takes its most held rows as a value the app passes, 5,000 as before, and the test checks the same rule with 250, taking 89 ms in place of 2,443 ms on the desktop (measured 2026-12-07); the next slowest tests are bound by real-time waits, not CPU, so they don't drift (the developer's: "Fix it now").

### Docs: The scratch folder's cleanup moves into the standard

- `CLAUDE.md` drops its scratch override, since the user-level standard now lets every project's sessions delete their data copies and generated test data once they've served (the developer's: "record that into the standard in a way that makes sense for any project").

### Docs: Delete scratch data copies and test data once they've served

- `CLAUDE.md` overrides the standard's rule that nothing in `artifacts/scratch/` is deleted without asking: copies of the developer's data and generated test data, such as live copies and synthetic catalogs, are deleted once their figures are recorded, while notes, plans, reports, scripts, and measurement output stay (the developer's: "record an override to the rules: automatically remove things like that from the scratch folder").

### Docs: Record that a Log Viewer test can time out in CI

- `ISSUES.md` records the admin screen test that mounts 5,000 log rows and timed out once in CI, to be made lighter alongside the next Log Viewer work (the developer's: "Record it in ISSUES").

## 2026-12-07

### M14a - Extended Metadata

- Each item can have a title, year, genre, creator or artist, album or series, and comment, edited in the app; the WebUI slice landed here, after the developer's test of the branch on a copy of their data passed.
- Metadata is edited in the Info tab rather than a dialog, for the playing file or the selected files (the developer's: "the metadata editor could also maybe be built directly into the info tab since i think it fits there. the selected item would need to support multiple items."), opened by a pencil or by Edit metadata… in the tile, selection, and player menus.
- A bulk edit changes only the fields typed in or cleared, each marked as changed with an undo (the developer's: "i preferred b keep current"), and the editor's Discard changes and Save are icon buttons, as the other tabs' are.
- Selected files shows a selection together, with each field's shared value or "Mixed" and totals (the developer's: "first one: agreed, combined summary"), from `POST /api/library/item-summary`'s new `details`, which took about 86 ms for a whole-library selection on a copy of the developer's 49,319-item catalog; Show info opens it too (the developer's: "show info should work on a selection now").
- Titles name items in tiles, the header, the Info tab, the Tags tab, and popups, with the play answers and item events carrying the title and `displayName` renamed `fileName`, while file places keep the file's name; the tile setting became "Show names on tiles".
- The Filter tab gained a year range, kept and matched in presets on both sides of the shared fixtures, and the Info tab's rows alternate shades.
- The design was judged in the app rather than a sketch (the developer's: "i think we won't use them anymore and just have the designs built into the real app for me to judge there from now on").
- Review fixes made a bulk edit save only to the selection on screen, reload the grid on a title change under every sort, and compare a large selection's text exactly, so letter case can't make different values look shared.

### Docs: New buttons are icon buttons unless their design says otherwise

- `CLAUDE.md`'s Styling rule makes a new button an icon button with a tooltip, as the tabs' Discard changes and Apply are (the developer's: "the edit cancel and save should be icon buttons matching the other tabs. this should be the default for new buttons going forward, unless otherwise specified").

### Docs: Group the planned milestones that can be built in parallel, and renumber them in build order

- Milestones that can be built at the same time in separate sessions now share a letter as a group, each numbered within it, so a round can run up to three at once (the developer's: "go through the milestones doc and get any milestones that can run together grouped").
- Two stay apart when one builds on the other, both add a catalog schema step, both rewrite the same code, or both add server settings, and at most one member of a group changes the API contract, except three pairs on separate routes.
- v0.16.0 to v0.21.0 went from 42 rounds to 23; Resume Position, Playback History, Event Stream Heartbeat, Sharper Thumbnails, Failed Thumbnail Memory, Self-Service PIN Change, and WebUI Volume Boost moved within their releases to make that possible.
- Every entry moved whole, with only its heading's ID changed, and every Depends on still names milestones earlier in the file.

### Docs: Plan Two Side Panels in v0.16.0, renamed Extended Metadata & Panels, and record the panels' design

- Two Side Panels joined v0.16.0 right after Extended Metadata (the developer's: "i want it as the next milestone in v0.16.0 since this release is currently small anyway"), and File Metadata Sync took the next ID.
- The release was renamed Extended Metadata & Panels (the developer's: "the release title can probably change to 'Extended Metadata & Panels'"), with a second sentence for the panels, and every release heading took title case, as the tracker now asks.
- The tabs sit in up to two side panels, laid out by dragging tab icons and panels, with each device keeping its own layout and no setting, which brings back a panel on the left (the developer's: "this brings back the ability to have the panel on the left if desired, but in a smooth way that needs no setting").
- The app gives Escape no job (the developer's: "i'd remove the esc keybinds too. i never use them. they only complicate things.", then "remove all escape"), and the number-key tab shortcuts go (the developer's: "the number-key shortcuts can be removed, i never use them anyway"); Android's back gesture still closes a dialog, and T and S stay.
- The report put the milestone at about 1,200 to 1,600 lines of WebUI code and 1,500 to 2,000 of tests, with two panels needing about 1,200 px, so the iPad shows both in landscape and merges them in portrait.

### M14a: Keep each item's metadata in the catalog, with the title in name order and search, a year filter and sort, and metadata writes

- The Server and Contract slices landed together, since tests tie every route, filter field, sort name, and item field the server sends to `openapi.yaml`; the WebUI slice, with editing and where titles show, is still to come.
- The catalog moved to schema version 14, adding each item's title, year, genre, creator, album, and comment with the year sort's indexes, and renaming `file_name_sort_key` to `name_sort_key`, since it now holds the title's key or else the file name's.
- The upgrade took 143 to 156 ms over three runs on copies of the developer's 49,319-item catalog, on the CachyOS desktop on 2026-12-07, and grew it by 2.9 MB, from 111.7 to 114.6 MB, the two year indexes taking 2.69 MB each.
- Name order uses the title, or else the file's name, and search matches the title as well as the file's name and path.
- A year range, either end open, leaves out items without a year, as a date range leaves out files without a date, and the Year sort puts them first from oldest.
- `POST /api/metadata` and `POST /api/bulk/metadata` change only the fields they name and publish one `itemMetadataChanged`, or `resyncRequired` past 1,000 items.
- The Library tab already lists the Year sort, since the WebUI needs a label for every sort the contract offers.

### Chore: Start v0.16.0 at v0.16.0-dev.1

- v0.16.0, Extended metadata, starts at v0.16.0-dev.1, after v0.15.1 was published on 2026-12-02.
- The testing checklist's v0.15.1 agent check is cleared, and its milestone checker line compares with the v0.15.1 tag.

## 2026-12-06

### Docs: Check the docs' line limit, and split domain-inventory's three longest bullets

- The standard now keeps every line of a current-state doc within 800 characters and the architecture doc within 50,000, checked by the user-level `check-docs.ps1`, which `CLAUDE.md` lists for docs changes and `docs/dev-setup.md` describes.
- Its first run found three bullets over the limit in `docs/domain-inventory.md`, catalog backups, admin's cards, and the admin service, now split into sub-bullets with the same content.
- ReelRoulette's architecture doc is 30,307 characters, within the budget.

### Docs: Take landed milestones out of Depends on, with conditions on starting in Starts when

- Removed every landed milestone from the Depends on bullets, so an entry with one still waits on a milestone, and one without waits on none (the developer's: "so then milestones are clear whether they are ready to go or not without having to look through history and other milestones").
- 19 of the 26 bullets named landed milestones, and 13 bullets remain; the dropped explanations' facts were already in their entries' Scope or Traps.
- WebUI Volume Boost's and Desktop App Shell's conditions on starting moved to Starts when bullets, since every milestone their Depends on named had landed.

### Docs: Group the planned milestones by release, each with an ID in build order

- `MILESTONES.md` moved to the standard's layout of one section per planned release, v0.16.0 to v0.23.0, each with its sentence and then its milestones in build order, in place of the Planned Releases outline and the Active and Planned Milestones lists.
- Each release has its own series, following M13, and letters its milestones in build order, so the 45 planned milestones' P IDs became M14a to M21a (the developer's: "each planned release gets it's own first number").
- Promotion went: the session that starts a milestone checks its entry against the code, and the renamed release skill starts the next release after publishing (the developer's: "it becomes the last step in the `pre-release` skill after release is shipped").
- The entries moved unchanged apart from their headings, the "(measured before promotion" marks, and one Traps line that named promotion; the testing checklist, the release notes' introduction, and dev-setup's release pass and milestone checks were reworded to match.

## 2026-12-05

### Docs: Drop the design doc's statuses and marks of who decided

- `docs/design.md`'s entries no longer end with a status and a mark of whose decision it was, since the standard's design docs dropped them: an entry's current text is the decision, and this history keeps whose it was.

### Docs: Start the design doc with the bell and Ctrl+wheel decisions

- Started `docs/design.md` for the product's lasting design decisions, as every project now has one, and moved its two product decisions there from `CLAUDE.md`: server problems go to the bell, and Ctrl+wheel is reserved for the app's zoom.
- Both are marked as the developer's: the bell came from the developer's design preferences, and the Ctrl+wheel rule from a review finding the developer declined.
- The rest of `CLAUDE.md`'s code and product rules stay there, since they say how to build the app rather than what it does.

### Docs: Convert the completed milestones into a dated history

- Converted the 141 completed milestones, M0 to M13h, into condensed entries in this history, and deleted the 15,590-line `MILESTONES-COMPLETED.md`, whose full entries stay at `87e2515d:MILESTONES-COMPLETED.md`.
- Converting them, rather than moving the archive over unchanged, was the developer's call (the developer's: "otherwise we're immediately adding 15k lines to ReelRoulette history").
- Each milestone is dated by the last commit on main that landed it. M0 to M5 are dated by early commits that name them without the ID prefix, and M12c by the commit that recorded its completion.
- A converted entry names the machine behind a number only where the old record did, after the M13 sample's review (the developer's: "Yes, with that change").
- `CLAUDE.md`'s doc map names the history, and its note on retired tooling now covers the history's older entries.

## 2026-12-02

### M13h - End-User README and Contributor Dev Documentation

- Made `README.md` a guide for people installing and using ReelRoulette on Windows and Linux, with a user manual and troubleshooting, and moved every developer section into `docs/dev-setup.md`, which now opens with every script and command.
- Text for end users says ReelRoulette, never WebUI, and the v0.11.0 notes on replacing Inno, portable, and older AppImage installs went.
- `set-release-version.ps1` stopped reading and editing `README.md`, since it failed after already changing the version files whenever the README lacked its command.
- `test-scripts.ps1` checks that dev-setup lists every script and WebUI npm script, and holds exactly one example for `set-release-version.ps1` to rewrite (the developer's).
- `run-server.ps1` dropped `-RequireAuth`, which the saved Authentication setting always overrode.
- Account setup and login were left out, since the accounts release replaces pairing and updates the manual then.
- The developer's spot check on main passed: a read of the README as someone installing ReelRoulette, and a look at dev-setup's Scripts and commands.

### M13g - WebUI Typed Contract Reads

- The compiler checks every response and event the WebUI reads against the generated contract, so a field the contract drops or renames fails the typecheck where it's read. Before, renaming an item's `isFavorite` gave 0 errors.
- The contract requires the fields the server always sends, as null when they have no value, so the WebUI's fallbacks for them went (the developer's).
- Measured before the change: 26 response reads outside admin and 28 in it, none tied to its route, and 7 of the 17 event handlers with a payload typed `any`.
- Request helpers take the route's literal and build its path, and one map from each event to its payload schema types every listener, failing the typecheck while a `*Payload` schema is missing from it.
- Hand-written shape guards, 12 PascalCase fallback reads, and `serverVersion.ts` went. Parsers that convert values stayed, taking the generated types.
- Preset create's read stayed the one untyped exception, since Apply's write queue decides on each write's response, and the Log Viewer's entries stayed a cast so copies keep the stored lines exactly.
- `ProfileValues` stays open on purpose, since only the WebUI knows its fields and the server only stores them.
- No spot check, since nothing changed for any answer or event the server sends.

### M13f - Structured Log API and Privacy Rules

- The WebUI gained a typed log API, `api.log`, with a method per level taking an explicit `comp` and `op` and optional `evt`, `data`, `cat`, and context, so privacy-safe entries are the only kind it can send outside the temporary relay.
- Privacy is by construction: the types take text only as written in the source, and fixed checks refuse names, paths, and secrets in the shapes `docs/architecture.md` lists, replacing a breaking entry with one that names only the rule.
- A client sends an error one way, as `ex` with only its type and code, and the server refuses a client's `data.error`. `messageSafe` and `fingerprint` left the client's contract, since no client sends them (the developer's).
- Each level's method takes one entry object rather than positional arguments, since TypeScript can't put the optional `evt` before the required `msg`.
- Entries from loggers outside the app, ASP.NET Core's and Avalonia's, keep only their unfilled message template, since ASP.NET Core's request entries carried the media token in the URL and the static file middleware's the served file's path.
- `relayLog` stayed the only path with `comp` `legacy`, sending each line at its own level without the privacy checks, until WebUI Instrumentation migrates its call sites.
- No spot check, since no app code called the new API yet.

## 2026-12-01

### M13e - Admin Log Viewer

- `GET /control/log-viewer` replaced `GET /control/logs/server` with no alias, since admin is its only caller and ships in the same binary. It pages structured entries newest first across `last.log` and its archives, with cursors that survive rotation.
- The Log Viewer filters by level, category, source, component, search text across the whole entry, and time, loads older entries as the list nears its end, and expands rows to pretty-printed JSON.
- The route answers with the stored lines as strings, so Copy copies them exactly. As objects, `JSON.stringify` rewrote emoji and control-character escapes differently.
- Built right after Structured Log Schema, Writer, and Ingestion and shipped with it, since the Log Viewer's default view would be empty with only that one in.
- Read cost on a generated 275 MB log of 927,135 entries, release build: a first page that matches nothing took 25 ms with Last 24 hours and 114 ms with All, an unfiltered page 0.2 ms, and an empty live poll under 0.1 ms. Before, the route read only `last.log`, 12.5 MB, in 7–9 ms.
- Reading only the fields the filters need, and checking whole only the lines answered, kept an empty first page with All at 113 ms against 245 ms for reading every line whole.
- A rotation that replaces `last.log.10` during a Windows read can drop the entries written meanwhile, for a fraction of a second. It was left as it is, since Windows is best effort.
- The developer's spot check on main, shared with the log writer, passed: after a restart from admin, entries in the device's time, filters, older entries loading on scroll, a row expanded, and a copy.

### M13d - Structured Log Schema, Writer, and Ingestion

- `last.log` became JSON Lines, written by one server writer for the server's `ILogger` output, hand-written appends, and `POST /api/logs/client` alike, with required fields in a fixed order, a category (`cat`), and a writer-assigned `ingestReqId`.
- Startup stopped emptying `last.log`, since a restart erased what led up to it, such as a Wi-Fi drop and share reconnects shortly before one. Rotation at 25 MB with ten archives bounds it instead.
- `logging.minimumLevel` in `core-settings.json` sets the lowest level written, `info` by default. Loggers outside the app write only `warn` and above, since ASP.NET Core logged 3 to 6 entries per request.
- Exceptions are written as `data.error`, with type, code, and a `fingerprint` naming the class and method of the nearest ReelRoulette frame, never a message, path, or stack trace. The `ILogger` calls that put a path or error text in their message no longer do.
- Each run starts with a `lifecycle` entry giving its version, process id, and listen URL, and the console shows only lifecycle entries, warnings, and errors.
- A restart's replacement starts through a shell with `/dev/null` for its input and output, since the old run's pipes, once closed, made its children fail or block (measured with a throwaway program).
- Cost, release build on btrfs: one append took 9.6–9.7 µs (median) against 6.5–6.7 µs before, and 32 threads writing 100 entries each took 40–46 ms against 23–26 ms.
- The developer's spot check on main, shared with Admin Log Viewer, passed: normal use, a restart from admin, the Log Viewer showing entries from before and after it, and opening ReelRoulette from the tray.

### M13c - WebUI Module Split

- Filter retargeting and Auto Tag moved out of `tagEditor.ts` into modules of their own, and favorite and blacklist handling out of `player.ts` into an item-flags model beside the ratings, splitting files that each mixed several jobs.
- Retargeting gives `store.presets` a new list instead of changing presets in place, which had updated neither the signal nor anything following it. Users never saw an old name, since everything reads a preset's filter when it needs it.
- The player creates the item-flags model itself, so the player's API and tests stayed as they were.
- `tagEditor.ts` went from 1,460 lines to 1,231, and `player.ts` from 2,030 to 1,922.
- Nothing users see changed. The developer's spot check on main passed: renaming a tag a preset uses, an Auto Tag scan and apply, and playing files while toggling favorites and blacklist.

### M13b - Server and WebUI Cleanup

- The tag retarget rule became one rule in C# and the WebUI, comparing names trimmed and folded as the catalog does, locked by `shared/fixtures/filter-tag-retarget.json`. A merge leaves the new name once, which fixed that part of the known issue about tag deletes and renames.
- The random and cycle requests lost `presetId`, which the WebUI's filter always overrode. Without a filter, both use the built-in default filter in the profile's sources.
- The WebUI stopped checking the server's API version and required capabilities, since the server always serves the WebUI it talks to and the update notice covers a page left open. `/api/capabilities` and every fixed capability but `api.showInFileManager` went.
- The built-in recovery page went. Without the WebUI's files, opening ReelRoulette gives a plain 404, and the README says to install a working release.
- Catalog backups read their settings from `CoreSettingsService`, so a hand edit to them needs a restart, and the tray and Show in File Manager share one Linux desktop check, so a headless server no longer warns on each start.
- Repeated helpers on each side became one, and gathered reloads stop with the connection, so none from one screen test reaches the next test's page.
- Removing the compatibility check cut 160 lines of WebUI app code and 59 of server code.
- The developer's spot check on main passed: picking a preset, changing the Filter tab, playing a few files, opening the Info tab, and Diagnostics without the API versions.

### M13a - Release Workflow Cleanup

- `release.yml`'s matrix step dropped the component loop, the `stage_webui` and `native_component` flags, and the unread `component` and `tier` fields left from the desktop client.
- Run by itself, the part that builds the matrix gives the same 2 legs for a dev version and 4 for a stable one, with every remaining value the same. Only a release run can show that the workflow still builds and publishes, so that became a release check.
- No spot check, since nothing in the app changed.

## 2026-11-30

### M12y - Source Media Types

- Each source takes videos only, photos only, or both, so files that don't belong in it, such as the posters in a movies folder, never enter the library. The catalog moved to schema version 13, whose upgrade sets every source to `all`.
- A refresh still lists every media file in a source, so a source on an unmounted drive keeps its items, and one holding only files it doesn't take doesn't count as listing none. Such files are never added or matched as a move, so a file moved into a source that doesn't take its type leaves the library and loses its data, while staying on disk.
- A refresh removes a listed item its source doesn't take, with its tags, flags, rating, and plays, only while its file is there, since a file gone since the listing may have moved or lost its drive. A missing item is matched before it's removed, whatever its type, so a poster moved to a source that takes photos keeps its data.
- `POST /api/sources/{sourceId}/update` replaced `rename`, saving the name and media types in one write, and `sourceUpdated` replaced `sourceRenamed`. Changing the media types starts or restarts a refresh, so switching back to All stops a running one before its next removal.
- Edit Source asks before a save that would remove items, naming how many photos or videos go, and any other change saves without asking.
- Left out: excluding files by name, folder, or pattern; hiding untaken files instead of removing their items, or keeping their data for later; and faster removal of many items at once, which is Catalog Write Speed, since a refresh deletes each item in a write of its own.
- The developer's spot check on main passed: setting every source they wanted to Videos only took a few hundred photos out of the library, with their files unaffected.

### M12x - Tag Multi-Select

- Several tags can be selected in the Tags tab and then filtered by, edited, or deleted together from a selected tag's menu. There is no selection bar, since the context menu is enough.
- While selecting, a check takes the place of each tag's Add to item and Remove from item buttons, so a press can't change an item's tags by accident.
- A tag with neither button, as while nothing plays, shows the same check outside selecting too, so starting a selection or playing a file no longer changes its width, and a click on it starts a selection (the developer's).
- `POST /api/profiles/visibility` takes a list of changes, made in one write with one `profilesChanged`, since each event makes every device on the profile start its library over, which a request per tag would repeat once per tag.
- A tag's move to another category stays a `rename-tag` to the same name, and `RenameTag` now skips the item rows, so a move writes none. Sending moves as `upsert-tag` was tried first and dropped, since it needed several special cases, such as a tag moved and moved back before Save.
- Renaming a tag in a later edit before Save now keeps the move already held for it, which it used to drop.
- Left out: Select all and Copy name for several tags, selecting tags in the Info and Filter tabs, deleting several tags in one request, and the rest of `tagEditor.ts`'s split, which is WebUI Module Split.
- The developer's spot check on main passed with one request, the check on a tag with no button, and their check of that change passed too.

### M12t - Testing Suite Removal

- Admin's Testing suite card went, with its routes, `OperatorTestingService`, and the server's fault checks in the version, capabilities, play, media, and event stream routes. It was only useful while there were two clients, and automated tests cover each kind of failure it simulated.
- A layout saved on a device that names the card still loads with its other cards as arranged, since the layout code already drops cards it doesn't know.
- The removal cut 329 lines of app code and 132 of test code, without comments, blank lines, OpenAPI, generated types, and scripts.
- The developer's spot check on main passed: admin looked right without the card.

### M12w - Moves Between Sources

- A file moved from one source to another keeps its item, with its tags, flags, rating, plays, thumbnail, and place in each shuffle cycle, so a folder can be split into a source of its own without losing anything. Before, it was removed and added again as a new item.
- A refresh lists every source, matches missing items with new files, within a source first and then between sources, and only then adds and removes, so the order sources were added in doesn't matter and a refresh stopped while it matches adds and removes nothing. Before removing anything, it lists the sources again and keeps a missing item that a file appeared since could be.
- A match takes the same type, size, and whole-file fingerprint either way. Items of a disabled source, or of one whose folder is missing or lists no media files, never match, since the drive may be offline and the new files may be copies.
- A copy isn't a move, and nothing protects a move between drives while refreshes run, since a refresh can add the copies before the originals go. Admin's Library refresh card says to turn automatic refresh off while moving files around.
- A first version let a missing item take a copy's place, and it was dropped for the simpler design, since the developer's sources share one NAS share, where a move renames each file, and they turn automatic refresh off before reorganizing.
- Measured on a copy of the live catalog: 49,693 items in 5 enabled sources, 1,550 of them (3.1%) sharing a type and size with another, and the largest source 48,183 items and 910 GiB. Listing that source on its CIFS mount normally took 8.5–15 s, and 17 min 48 s while the share answered slowly.
- Saving up to 1,000 moves in one commit took a moved 22,472-file folder from 15.5 min to 3.5 s, on made-up files on a local disk with the catalog's folders and sizes. With nothing moved, the source stage's median went from 233–242 ms to 253–259 ms.
- The developer's spot check on main passed: a few small folders moved between sources counted as moved and kept their data, and the note showed under Refresh sources automatically.

## 2026-11-29

### M12v - Profile Settings and Presets

- Each profile keeps its settings, randomization options, current filter, and shuffle cycle in the catalog, in place of on each device, so switching devices or restarting the server keeps them, and export, import, backups, and restore carry them. The catalog moved to schema version 12, and each profile started on the defaults, with nothing carried over from the devices.
- The panel's width, the Library's row height, admin's layout, open groups, volume and mute, Loop and Autoplay, and the active profile stay on each device. The panel's Side setting and Reset this device's settings went, and the panel always sits on the right, as most media sites place it.
- The Settings and Randomization tabs work like the Filter tab, with library-wide presets of their own kind and changes that wait for Apply. Settings previews its changes on the page and Randomization doesn't, and each kind has a built-in Default that is never stored, a name the filter presets' None took too.
- A page reads its profile's values only when it loads or switches profile, and a save names only the values that changed, which the server merges, so two pages changing different values both keep their change. The server keeps the values untyped, since only the WebUI reads them, and `shared/fixtures/profile-values.json` locks merging and comparing in both languages.
- No play goes out until the page holds its profile's values, and a play counts only while it does, so defaults never stand in for the profile's.
- The shuffle cycle belongs to the profile, so its devices share it and a restart keeps it. Picks on one profile run one at a time, none is dropped for being past the window, and the event history grew from 256 to 512, since each pick publishes an event.
- On a copy of the developer's live catalog of 49,693 items, saving a pick took 26 ms at the median, a whole pick about 97 ms against about 73 ms before, and a full cycle 4.7 MiB. The cache of folders and tags went, since its signature cost as much as it saved.
- The developer's spot check on main passed: the live library opening after its upgrade, the cycle carrying on after a restart, both tabs on the desktop, iPad, and phone, a preset updated in another profile followed without a star, settings shared by the desktop and iPad, and the iPad's cycle count following the desktop's picks.

### M12u - Mockup Retirement

- The design mockup in `docs/mockups/reelroulette/` went, with the rules, commands, and release checks that kept it matching the app, so no second copy of the app has to be maintained.
- A new or changed look or behavior is described in the milestone's or task's plan, built straight into the app, and reviewed in the developer's spot check on main. The advisor holds for the developer any look a worker's plan is the first to propose, unless it follows a pattern the app already has.
- A big new screen can first get a throwaway sketch of made-up data in its own folder under `artifacts/scratch/`, for one review on the developer's devices. Only that folder is served, since the scratch folder can hold copies of the developer's data, and what the sketch settled goes into the milestone's entry before it's deleted.
- The mockup's 177 numbered notes were compared with the code and the current docs, and `CONTEXT.md` gained the 11 rules and reasons that still held but were recorded nowhere current, such as the 425 px minimum width and when a player control may hide.
- Animations was reshaped so both player resize styles are built first behind a temporary Developer switch, for the developer to choose one on main.
- The mockup skills in the developer's own Claude settings stayed, since other projects use the mockup format in their early stages.
- No spot check, since nothing the app shows or does changed.

### M12s - Admin Library Catalog Transfer

- Admin exports, imports, and restores the library while the server runs, also without a library. Presets, profiles, and thumbnail revisions travel in `library.db`, while settings, backups, and the thumbnail JPEGs stay, and a refresh makes the missing JPEGs again.
- Before an import or a restore replaces the library, the server backs up the current one, even with backups off, so a mistake can be undone. That backup heads the Backups card's restore list as "(before import)" or "(before restore)", kept apart from the backup count and gap.
- A gate every catalog request passes holds new requests while those in flight finish, and catalog connections are unpooled, so no handle is open during the renames on Windows. An import refuses while a refresh runs, since a refresh can run for hours and writes back by item id.
- The upload streams to `library.db.upload` beside the catalog, not to the store's incoming file, whose recovery would make an unconfirmed upload the library after a restart. It has its own 1 GiB limit, since the developer's `library.db` was 92.5 MB, past ASP.NET Core's default of about 30 MB.
- The export's copy is written beside the catalog, not in the temp folder, which is held in memory on the developer's machine, and is named `library-{date}.db` by the server's local date.
- On a copy of the developer's live catalog of 110 MB and 49,693 items, a SQLite backup took 0.23–0.24 s and rewriting every item's path 0.48 s, so a replace holds requests for about a second.
- The import's remap dialog shows each source's name above its field, with its old folder as the field's placeholder, so an empty field plainly keeps that folder (the developer's).
- The developer's spot check on main passed: Export Library downloaded `library-2026-11-29.db`, importing it with every field left empty replaced the library, and restoring the "(before import)" backup worked.

### M12q - Admin Refresh, Backup, and Duplicate Review

- Admin gained Library refresh, Backups, and Duplicates cards, so a refresh, the refresh and backup settings, duplicate review, and clearing the whole library's playback stats work from any device.
- The settings cards save only the fields that changed, and a finished refresh reads the refresh settings again, so a forced rescan the server cleared unticks.
- Daily backup retention, `dailyBackupDays`, keeps the newest backup of each date for that many days, so older-version backups age out. Its default of 0 keeps the rotation as it was, and a backup's date comes from the instant in its file name, since copying a backups folder changes file times.
- Duplicate apply never deletes an item on the kept item's path, since overlapping sources could give one file two rows, and deletes nothing in a group whose kept file isn't on disk, which would have left no copy.
- Select Best keeps the highest-rated file, then the most played, then the newest, where the desktop's had used only plays and age. Each group starts at Keep All or Select Best by a per-device default, Keep All at first, and Delete asks plainly, without the desktop's typing of DELETE.
- The developer's first spot check on main found Refresh Now answering 404: the start route bound an unused body, so routing passed over admin's body-less post. Its spot check after the fix passed: a refresh from both admin buttons, a settings save, the Backups card with daily retention at 0, and a whole-library scan reviewed with nothing deleted.

### M12o3 - Recovery Page and Operator Retirement

- The server gained a recovery page at `/recovery` for when the WebUI's files are missing or broken, with the server's facts, Restart and Stop, updates, and the newest `last.log` lines.
- It loads none of the WebUI's files: the server builds the WebUI's `styles.css`, without its icon font, and the logo into it from embedded resources. It takes the control token as admin does and writes no text as markup, and without the WebUI's files other pages redirect to it, with a startup warning naming what's missing.
- The Operator page and `/operator` went with no redirect, since admin offered everything it did, and the tray's Open Operator UI became Open ReelRoulette.
- The server always serves the WebUI, and the web runtime settings' `enabled` field went, since turning it off from admin would have removed admin itself, with no way back from the recovery page.
- Server tests call the handlers and gating as functions over `DefaultHttpContext`, and no HTTP test host was added.
- The developer's spot check on main passed: `/recovery` on the Linux desktop showed the server's facts, the update line, and the newest log lines, the tray's Open ReelRoulette opened the app, and the server served ReelRoulette after a restart.

### M12r - Admin Source Management

- Admin's Sources card lists the sources with their statistics, adds a folder by its path on the server, renames, removes, enables, and disables them, and starts one refresh for all, and every open WebUI follows source changes without a reload.
- A path is typed, with no folder browser, since a browser's picker gives paths on its own machine. The server checks it as it's typed and refuses a folder that is a source, inside one, or holding one, since a refresh compared a file only with its own source's files and would give shared files a second row.
- Adding a source only adds it and starts a refresh, so files enter the library only through the refresh, and `POST /api/sources/import`'s direct insert went. The create routes for presets and profiles became `add`, so the API uses one verb for adding.
- Adding or removing a source cancels a running refresh and starts a new one, since a run reads the sources at its start and would add a removed folder's files back as items of no source. Each run got a cancellation of its own, and a refresh inserts a file only while its source still exists.
- Removing a source deletes its items and its place in every profile's chosen sources in one write, leaving the files on disk, so Edit Source says Remove, not Delete.
- Source events reload each open WebUI's library once per burst, one reload at a time, but a resync still replaces a reload in flight, since library queries have no time limit and a reconnect must recover from one that stalled.
- The developer approved the Sources card's design on their devices before it was built, with a source row's menu putting Enable or Disable first, then Edit… and Remove… (the developer's).
- The developer's spot check on main passed: the Sources card listed the sources with their counts, and unticking a source on the Linux desktop took its items out of the iPad's open library without a reload. Adding and removing a real source were left to the tests.

### M12p - Server Settings Robustness

- The refresh, backup, and web runtime settings saves change only the fields they send. Before, a field left out was written back at its default, such as fingerprint parallelism back to 4, and clearing the shared token now takes a blank value rather than null.
- A save writes a temporary file and renames it over `core-settings.json`, so a crash part way leaves the old file or the new one, never a cut-short one.
- A `core-settings.json` the server can't read is moved aside to `core-settings.json.unreadable` before anything is written, where it used to be overwritten with defaults. That run takes no settings backups, so the saved settings' backups stay to restore from.
- The server loads its settings once, after `last.log` is reset, since two instances loaded them at startup and the first one's warning was lost.
- The bell's Now list reports Running with default settings, with a popup as the page connects, and stays off the player's indicator, which it would hold for the whole server run. The bell was chosen over a first proposal, a Settings line in admin's Server card that would almost always say nothing (the developer's).
- The developer's spot check on main passed: saving admin's Web access card kept the server's other settings, and they were still there after a restart.

### M12o2 - Log Viewer Redesign

- The Operator's Server Logs became the Log Viewer on admin's Activity tab, filtering the log by level, source, message text, and time, in the design Admin Log Viewer later moved to structured entries.
- The route kept its name and got no paging, since `ServerLogService.Read` walked the whole file on each request. The Log Viewer reads the newest 5000 matching lines once per filter change and shows older ones from them as the list scrolls.
- While it shows the newest lines it asks for the newest 200 every 3 seconds, and scrolled away it pauses until Resume.
- The server reads each line's time in its own local time and answers the window's start as the lines write it, so a device in another time zone gets the right window. `shared/fixtures/log-lines.json` locks the server's and the WebUI's line parsers together.
- Each row's menu holds Copy line (the developer's).
- The developer's spot check on main passed: in Firefox on the Linux desktop, the Log Viewer sat on Activity's left, Filters narrowed it to warnings, scrolling down showed Paused until Resume, and Copy line copied a row.

### M12o1 - WebUI Admin Section

- The WebUI gained an admin section with everything the Operator page did but its logs: server status and updates, web access, control settings, the testing suite, connected clients, and API events. From another machine it asks for the control token first.
- Every card always shows the same lines and controls, disabling a control with its reason as the tooltip, so a card's size changes only with the window.
- The cards stack in as many columns of at least 360 px as fit, and Edit Layout moves them between columns and resizes list cards, kept on the device. It builds on the app's drag reordering, and a touch lifts a card only after a short hold, so scrolling never moves one.
- The Operator's update download seemed to need two attempts, but the first did download, with nothing showing it under way. Admin's Download Update stays disabled with the line saying it's downloading until the download finishes or fails.
- The control token shows hidden with Show and Copy, and changing it asks first, where the Operator showed it plainly and saved a change without asking. Connected clients dropped the session id.
- The one contract change added `startedUtc` to `/control/status`, for Running for.
- The developer approved the admin design on their devices before it was built. Their first spot check on main asked for admin as an overlay over the whole window like Auto Tag, Manage renamed Admin, and a bar with Close and no back arrow, title, bell, or jump links (the developer's).
- The developer's spot check of that change on main passed: admin opened over the player and closed with Close and Escape, a popup shown in it waited in the bell afterwards, a Control setting saved, and Edit Layout moved a card to another column.

## 2026-11-28

### M12n7 - Profile Tag and Preset Visibility

- Each tag, category, and preset shows either in every profile ("All profiles") or only in the profiles chosen for it, stored as whether new profiles show it plus the profiles that differ, so one unchecked in a single profile still shows in profiles added later. The catalog moved to schema version 11 for it, and the default profile shows everything.
- In a profile, a filter or preset leaves out its conditions on the tags the profile hides, one rule in C# and the WebUI locked by `shared/fixtures/profile-filter-projection.json`. Sources are never left out this way, since dropping hidden source ids would turn a list of only hidden sources into every source.
- Presets stayed account-wide: an update made in a profile keeps the preset's stored conditions on what that profile hides. The applied filter keeps them too, so a tag shown again brings its condition back, which the advisor approved as the better behavior.
- Creating a tag, category, or preset asks "Only this profile" or "All profiles" once a second profile exists, sent as `onlyProfileId`, named apart from `profileId` so a client sending its active profile never makes a creation profile-only. Anything created without the question, such as by Auto Tag or a rename merge, counts as "All profiles", so it shows everywhere rather than vanishing.
- Reordering categories or presets in a profile moves only the dragged item within the full order, and hidden items keep their places (the developer's).
- The first spot check asked for follow-ups: Select all and Select none buttons on the profile dialog's Tags and Presets tabs, and a check and an X icon button after each category's name that set only its tags (the developer's).
- The spot checks also found two bugs. Deleting a category or tag that Save hadn't created yet sent a delete the server refused, as v0.14.1 already did, and now only drops it. Dialogs styled bare buttons, fields, and dropdowns with copies of `.btn`'s and `.ctl`'s values, which outranked `.icon-btn` and boxed the category buttons, so every dialog control now carries a shared class instead.
- The developer's spot check on main passed after the follow-ups: on the phone, tags and presets unchecked in a profile showed in no tab, a tag created "Only this profile" didn't show in Main, and the category buttons showed as plain icons.

### M12n6 - Library Profiles

- Each device picks a profile from a picker in the header, a named view of the library that shows all sources, following new ones, or a chosen list. Favorites, the blacklist, ratings, history, tags, and presets stay shared, so a change made in any profile shows in every one.
- The default profile, Main, always shows everything and can't be deleted. Each profile has its own default filter, which None and Clear all load, and a new profile starts from the default profile's.
- Profiles live in `library.db`, which moved to schema version 10, since they name source ids, tag names, and preset ids that mean something only in one catalog, so they travel with catalog export, import, and backups.
- Requests that list, count, or pick items name the active profile in an optional `profileId`, and none or an unknown id means the default profile, so a device that was offline when its profile was deleted keeps working. Item reads, play, media, and thumbnails name no profile, so the playing item and history carry on across a switch.
- The event stream names no profile, since every event goes to every subscriber through one shared history and a stream per profile would reconnect on every switch. Item events carry each item's `sourceId` instead, so the WebUI leaves out items in sources its profile hides.
- Library stats' totals and the baseline loudness stopped counting disabled sources. With a profile, the totals follow its sources, but the baseline stays library-wide, since it's loudness normalization's target rather than a count.
- A random color for a new profile is any hex value at least 0.12 apart in OKLab, whose distance follows how different colors look, from the other profiles' colors and the one shown; at that threshold 83% of random colors passed beside three seeded profiles' colors. The app draws its own color picker, the same on every device, in place of the palette's circles, which the developer's second mockup review asked for (the developer's).
- The developer approved the mockup after four reviews on their devices. The developer's spot check on main passed: on the phone, a profile added with one source and a color limited the library and the Filter tab to that source, switching back to the default profile worked, and the header matched the mockup.

### M12n5 - WebUI Loop Range

- With Loop on, start and end markers on a video's scrub bar make it repeat between them. They're set from the scrub bar's right-click or long-press menu or with I and O, dragged, and cleared from the menu, with X, or by turning Loop off, and setting one turns Loop on.
- While set, the markers take the place of Timer mode's stretch, and a repeat between them only moves the position: nothing loads again, shows Loading…, or records another play.
- Markers stay at least a second apart and are never kept: another item, the same item played again, and a page refresh all start without them. Markers on a photo, whose scrub bar is its timer, were left out.
- The page draws the scrub bar and the volume slider itself, since Chrome styles a range input's track only through its pseudo-elements. The thumb grows under a pointer around a center that never moves, and a label shows the value at the pointer, so the volume slider dropped its tooltip, which would cover it.
- The developer's spot checks on main passed: the sliders grew under a mouse or a finger with the time or volume above, and markers set from the menu and with I and O made the video repeat between them, with a marker's drag leaving the video playing where it was.

### M12n2 - WebUI Update Notice

- A page left open while the server moves to a newer build shows "ReelRoulette updated · Tap to reload" on the player's indicator and in the bell's Now section, and a tap reloads it, asking "Discard changes?" first while the Filter or Tags tab holds unsaved changes. The page never reloads on its own, since that would cut off playback.
- The notice is off while Reconnecting… shows, since a reload while the server can't be reached lands on the browser's error page, which an installed iOS app can't leave.
- Nothing identified a WebUI build, since `assetsVersion` is fixed and `.version` is the same on every dev build, so after each answered version check the page compares the `/assets/` names of its module script and stylesheets with a fresh `index.html`'s. Vite names them by their content (measured), and a change only to `index.html`'s inline script or a file under `public/` goes unnoticed.
- `run-server.ps1` serves a copy of the WebUI build from `artifacts/run-server/webui/`, since the server reads its static root on every request and a later build in the checkout reached the running server at once: the developer's server, started at 20:00:08 on 2026-10-25, had `dist/index.html` rewritten at 20:24:26. Each run copies about 11 MB.
- Every time the app shows reads in 24-hour time, and every date shown as a value as YYYY-MM-DD or MM-DD, through shared formatters. Dates worded into a summary, the browser's date pickers, and relative times such as "3 hours ago" stay as they were.
- The bell's times became "HH:MM" for today and "MM-DD HH:MM" otherwise, in place of "Just now" and 12-hour times, with a Show seconds setting.
- The bell's Recent list is kept per device across reloads, up to 50 messages with their read state, about 10.5 KB, and the badge counts the kept unread ones. Reset this device's settings keeps it, since messages aren't settings, and the Now section isn't kept.
- The developer's spot checks on main passed: a page left open across a server restart showed the notice and reloaded on a tap, the bell's times and Show seconds read as designed, and a message kept its time and its unread count across a reload.

### M12n4 - WebUI Context Menus

- A right-click, or a long press on a touch screen or with a pen, opens the app's own menu on the player, the now-playing name, tags, categories, presets, sources, notifications, Auto Tag's file rows, and the Diagnostics IDs. The browser's own menu stays only in text fields, for copy, paste, and spell check.
- A long press skips buttons, drag handles, the rating stars, and the panel's resize handle, leaving buttons free for WebUI Tooltips' long press, and uses up the click it ends with. On a library tile it opens the tile's menu, whose Select starts selecting, in place of selecting the tile.
- Menus hold actions on their item, never playback controls, and show only the items that apply. Copy items stand in for the browser's Copy on selected text, which went with its menu.
- Tags, category headers, and preset rows lost their edit buttons to their menus' Edit…, Filter by this tag adds the tag to the Filter tab's filter until Apply, and a tag shows only the Add or Remove button that would change something (the developer's).
- Left out: a preset's Duplicate, since no preset may hold another preset's filter, Add to item and Remove from item in a tag's menu, since the tag's own buttons do it in one tap, and Clear and Notification settings in a bell entry's menu, since they don't act on the entry.
- A delete that removes the playing item, from any menu, moves the player on as Next does.
- Popups render inside Auto Tag while it's open, at the window's edge, since its modal in the browser's top layer hid every popup, Auto Tag Apply's own included. This differs from the mockup, which kept them over the player column, and the advisor approved it.
- The developer's spot checks on main passed: the player's menu opened on a right-click and Copy path copied, Filter by this tag opened the Filter tab with the tag included, a preset's Apply applied it, a long press on a source offered Only this source, and a bell message's Dismiss removed only that message.

### M12n3 - Library Refresh Progress and Summary

- While a library refresh runs, the bell's Now entry shows its stage's progress as a second line, such as "Checking 12,000 of 49,455 files", and a finished refresh says only what changed, such as "12 added, 3 removed · 2 thumbnails failed", or "No changes". The player's indicator stayed as it was.
- The server sends one typed object per stage with plain counts and no wording, and the WebUI, the only client, words them. `lastError` became `failed`, since the exception's message could name a file: the failed popup names the stage from `currentStage`, so stage labels live only in the WebUI, and the server writes the exception to `last.log`.
- An automatic refresh whose summary names no library change, "No changes" or only problems such as a missing ffmpeg, goes to the bell's list without a popup or an unread count, since such problems come back on every refresh until fixed (the developer's).
- The duration and loudness stages count only the videos they still scan. A missing ffmpeg or ffprobe is named once, only when a stage had work for it, in place of a failed thumbnail for every video, and a forced rescan it stopped stays pending until the tool is there.
- The thumbnail cleanup had sent one status per removed thumbnail, which could push a reconnecting device past the 256-event replay history into `resyncRequired`. It now throttles at 500 ms, and each stage publishes itself as the current stage when it starts, so a failure on its first file names the right stage.
- The developer's catalog held 17,840 videos and 31,615 photos, 49,455 files, with no video missing a duration or a thumbnail and every fingerprint ready (measured), so a refresh with no changes had nothing else to report.
- Naming the files that failed and rescanning a replaced file's duration and loudness were left out, and the admin view's Library refresh card was left to Admin Refresh, Backup, and Duplicate Review.
- The developer approved the mockup as first built. The developer's spot check on main passed: a refresh they started showed its progress line in the bell's Now entry and popped up a plain-words summary when it finished.

## 2026-11-25

### M12n1 - WebUI Developer Settings

- The Settings tab gained a Developer section at its end, with Don't record plays on this device, Show layout measurements, and Reset this device's settings, and Diagnostics gained the event stream's state, the last event number, the resyncs, the server address, and the WebUI's API version.
- Don't record plays stops every play on the device from counting, with no server change: a random pick posts no `record-playback`, and history steps and library plays send `recordPlayback: false`. A random pick still moves the device's Shuffle cycle and writes the server's "Random pick" line, since the random route has no flag.
- While it's on, the player shows a Counts disabled pill, which shows and hides with the player's controls (the developer's).
- Reset clears every device setting except the Developer ones, so testing after a reset still counts no plays, and keeps the client and session ids, which are identity that Diagnostics shows for matching `last.log` lines. It then reloads the page, since each module reads its settings once at start.
- Show layout measurements shows live figures over the page that let taps through, observing only while it's on. The pill and the figures share a developer style taken from the mockup's magenta, dashed notes. They take the window's size from the page, since Safari and Chrome on Android report only the visible part as the window's size during a pinch.
- A mouse wheel notch zooms the Library grid 10%, where it zoomed 15%, while trackpad and touch pinches zoom as before (the developer's).
- The developer approved the mockup after two review rounds on their devices. The developer's spot checks on main in Firefox on the desktop passed: the figures sat at their elements with the panel and a field's tooltip looking as before, and Diagnostics showed the event stream open, Last event 1, the server address, and the API version on the ReelRoulette row.

## 2026-10-25

### M12m - WebUI Multi-Select and Bulk Actions

- The library gained multi-select: a tile's check icon, a long press on a touch screen, or a Shift, Ctrl, or Cmd+click selects tiles, Select all selects every item that matches the search and filters, loaded or not, and selected items that leave the results leave the selection.
- The Selection actions menu, and a tile's right-click menu, favorite, blacklist, rate, tag, clear the playback stats of, or delete the files of every selected item in one request each, showing only the add and remove actions that apply.
- Removing items always deletes their files, since a refresh adds back every file in a source folder the catalog doesn't hold, as a new item with no tags, favorite, or play stats. Blacklisting covers hiding a file and keeping it, and Delete files asks for the control token from another machine.
- Item ids match exactly, so lookups read the primary key index instead of scanning it, and item-tag writes find their rows by primary key with statements prepared once per write. On a copy of the developer's catalog of about 49,500 items, reading every item's tags went from 27.2 s to 0.34 s, and adding a tag to every item from 78.7 s to 0.6–0.7 s.
- An event that would list more than 1,000 items publishes `resyncRequired` in its place, since a change to all 49,466 items would send each device 7.2 MB, and the server keeps its last 256 events in memory for replay.
- Each event takes its revision and reaches every stream under one lock, since two events published at once could reach a stream out of order and have the lower one skipped. A throwaway run of 8 threads publishing 20,000 events each got 1,716 to 45,401 out of order in each of 10 runs before the fix and none after.
- The Library tab took the other tabs' shared header, field, button, and icon button styles in place of its own copies, as the mockup did (the developer's).
- The developer approved the mockup's Library tab, Selection actions menu, Rate dialog, control-token prompt, delete wording, and tile menu in reviews on their devices.

## 2026-10-24

### M12l - WebUI Grid Row Reuse and Zoom

- The library grid keeps its rows and tiles by item and updates them in place, instead of rebuilding the rows in view through `innerHTML`, which fixed the grid flickering while scrolling in the iPad's installed app and, after a hard refresh, in desktop browsers.
- Ctrl+scroll, a trackpad pinch, and a two-finger pinch zoom the grid's row height from 100 to 300 px, kept per device: the grid scales as one picture during the gesture and reflows once as it settles, with the tile under the pointer keeping its vertical place. Ctrl+scroll never zooms the page anywhere in the app.
- The developer approved the mockup after two review rounds, keeping its starting feel: a wheel notch zooms 15%, a gesture settles 200 ms after the wheel stops, and tiles move to their new places over 220 ms. The review added even 1 px gaps and keeping the row height on the device.
- Scrolling, content, and width changes that come during a gesture wait for its settle, since a row coming or going under the scaled layer would move the picture. The mockup was made to do the same (the developer's).
- A thumbnail that fails to load stays blank until its tile leaves the view or its thumbnail changes, with no retry (the developer's).
- In headless Firefox 157 with 10,000 items in a 420 × 800 px panel, scrolling a screen height went from about 17 ms to 7–8 ms and a favorite patch from about 2.4 ms to 0.8–1.1 ms. A zoom's settle took about 6 ms for 49,000 items, the slowest 10 ms.
- Extending the layout for appended pages was left out, since a full rebuild took 2.7 to 7.8 ms for 49,000 items in Node 24 on the development machine. A trackpad pinch in Safari on a Mac was left out, since no Mac is among the devices checked.
- The developer's spot checks passed: no flicker scrolling the grid in the iPad's installed app or in the desktop browser after a hard refresh, Ctrl+scroll zooming smoothly in the desktop browser with the row height kept after a reload, and a pinch zooming on the iPad without zooming the page.

## 2026-10-23

### M12k7 - WebUI Keyboard Navigation and Screen Reader Code Removal

- The keyboard now serves only the app's shortcuts: the WebUI and its mockup lost their tab stops, the keys inside controls, focus moves after actions, focus tracking, focus rings, and their screen-reader-only markup.
- Outside text fields, dropdowns, and editable text, a plain key does only what a shortcut binds it to and otherwise nothing, so every plain key stays free for custom shortcuts later. Keys with Ctrl, Alt, or Meta, F1 to F12, and Escape stay as they were, and an open in-app dialog takes every key.
- Only Space, ←, and → had conflicted. The focused control loses focus before a shortcut runs, so Space's release can't press a button, and a dropdown gives up focus after a pick, so → after picking a preset plays the next item.
- Since every pick gives up focus, a pick that flags the Favorites and Blacklisted pair shows only the red icon until the pointer, a tap, or a held action brings its tooltip, which was accepted.
- Only markup that names a control or says what kind it is stayed: labels, tooltips, `alt`, the tab and dialog roles, and `aria-hidden` on icons inside controls. Accessible names were left as they were, those whose words differ from their tooltips included.
- In-app dialogs keep the control they focus on opening and give focus back nowhere when they close.
- The developer approved the mockup on a desktop browser, the iPad, and an Android phone, and their spot check passed in Firefox on the Linux desktop: Space after a click on Next, → after a click on the seek bar and after a preset pick, and Tab and Page Down doing nothing.

### M12k6 - Random Pick Options

- One Random whose options combine, Shuffle, Spread by folder, Spread by tags, and Favor less played, newly added, newly created, and higher rated, replaced the five randomization modes, each old mode becoming a combination. The defaults are Shuffle and Spread by folder, set per device in a new Randomization tab rather than in presets, and the server decides the picks.
- Shuffle remembers each device's picks by `clientId` for a rolling window, 30 days by default, in memory, so a server restart clears it. Keeping state per device instead of per client and session fixed shuffle states piling up for every session.
- The strengths were settled from simulations on a copy of the developer's catalog, 49,402 eligible files in 863 folders at 47 picks a day. New files take one fixed 20% share for 14 days, shared by Favor newly added and newly created, since a ×4 multiplier gave the 184 new files 1.3% of picks but a 5,000-file import 28%, and a share each would have sent 40% of picks to the same 166 files.
- Spread by tags counts only a tag's appearances beyond its share of the eligible set: counting every appearance cut the most common tag from 45.6% to 27.5% of picks, while counting the excess kept it at 44.6% and cut a rare tag's return within 16 picks from 1.41% to 0.27%.
- Tag spread's share counts the recent picks that are in the eligible set, so a common tag holds its share from the first picks after a server restart, on a new device, or after a filter change (the developer's).
- The panel's tabs became Library, Tags, Stats, Filter, Randomization, and Settings, with 1 to 6 opening them in order, and the new tab is named Randomization (the developer's).
- Reset now is disabled, with its reason as the tooltip, while the server fails the compatibility check, runs without a library, or asks for pairing, where the mockup had it do nothing (the developer's).
- The developer approved the mockup on their devices, and their spot check on the Android phone passed: the dice tab between Filter and Settings, the Random line opening it and following Favor higher rated, Picked this cycle rising with each Random, and the option kept after a page refresh.

## 2026-10-22

### M12k5 - Date Added and Date Filters

- The catalog records each file's date added, in schema version 9's upgrade step, as the time the source stage of the refresh that first found it started, so the files one refresh adds share it. Files already in the catalog took their modified time.
- A file's date created is its modified time, which is what "created" usually means for media files. A real creation time from the file system or the file's metadata was left out.
- Added and Created filters, each Any time, Last 7, 30, or 90 days, This year, or a custom range from the device's date picker, limit browse and random play, beside Date added and Date created sorts and Added and Created rows in the Stats tab.
- A filter stores the choice, never resolved dates, so a preset with Last 30 days stays rolling, and the server resolves it to whole days in its own time zone. Ranges in the device's own time zone were left out.
- A custom range takes days from 1970 to 2099, since the server can't resolve a range at the calendar's ends (the developer's).
- A date condition is written on its sort index's expression, `COALESCE(column, 0)`: on the developer's catalog a 30-day count took 0.1 ms that way and 10.8 ms on the plain column, which scans the table.
- The upgrade took 613 ms on a copy of the developer's 49,451-item catalog and grew it by 7.1 MB, from 100.1 to 107.1 MB.
- The developer approved the mockup in their review, and their spot check on the Android phone passed: From opened the phone's date picker, the Filters line named the chosen dates after Apply, and the Stats tab's Added and Created rows and Show exact times worked.

### M12k4 - Rating Filter and Sort

- Browse and random play can be limited to unrated files with Only unrated, which is how files to rate are found, or to files rated at or above a Min Rating of ½ to 5 stars, and the Library tab sorts by rating.
- Only unrated with a minimum rating matches nothing, so the Filter tab flags the pair with the field validation pattern and holds Apply and the preset saves, as Favorites only with Blacklisted only does. The server applies both as sent, with no refusal of its own.
- Unrated files sort as 0 stars, first in Lowest → Highest and last in Highest → Lowest, as the other sorts treat a missing value. The mockup review changed this from unrated files last in both directions.
- The rating sort's two indexes came with catalog schema version 8. On a synthetic 49,000-item catalog they took about 55 ms to build and about 2.4 MB each.
- The Library tab follows `itemRatingChanged`, patching a loaded tile, or reloading the window under Only unrated, a minimum, or the rating sort when the change can alter what it shows or its order.
- Weighting random picks by rating was left to Random Pick Options.
- The developer approved the mockup in their review on their devices.

## 2026-10-21

### M12k3 - WebUI Player Rating

- A star beside the player's favorite heart shows the playing item's rating, orange with the rating in a badge, and opens the Stats tab's five stars in a popover at the player's center.
- The popover closes when a rating is set, on a press elsewhere or Escape, or when another item plays, so a rating goes only to the item it was opened for. A volume change closes it too, since the volume indicator shows in the same place.
- Shift+1 to Shift+5 set a rating, Shift+0 clears it, and - and = step it by half a star, sent once the keys pause for 500 ms. Shift and a digit are matched by the key's position, since Shift changes the character a digit key gives.
- The random and play responses carry the item's rating, as they carry its favorite flag, so the player shows it without a read of its own.
- A rating the server confirms for the playing item becomes its read, so the star keeps it through a resync, and the popover's stars are built anew on each open, so a mouse's leftover preview never shows (the developer's).
- The mockup review took three rounds: Safari on the iPad drew a drop shadow filter as a shadowed rectangle behind the stars, so each star's glyph took a text shadow instead, placed without a transform, and the badges moved 2 px in after Chrome on the Pixel clipped them.
- The bell turns orange while it has unread notifications.
- The developer approved the mockup on a desktop browser, the iPad, and an Android phone, and their spot check passed: on the phone, tapping the star and then the third star rated the item 3 stars with its badge and popup, and in the desktop browser Shift+3 rated it 3 stars.

### M12k2 - Item Ratings

- Library items gained a 5-star rating with half stars, set from the Stats tab's Current file section, shared by every device until accounts exist, and independent of favorite and blacklist.
- The catalog stores a rating as 1 to 10 half stars, with no value for none and never 0, so "0 stars" and "not rated" can't both exist. The API gives it in stars.
- A rating change publishes its own `itemRatingChanged`, since reusing `itemStateChanged` would show it as a favorite change on other devices.
- The rating column took its own schema step, to version 7, and the shipped 2→3 step got its own frozen copy of the sort indexes, so a later change to a new catalog's indexes can't change a shipped step. Rating every item of a synthetic 49,000-item catalog added about 0.3 MB.
- The mockup review took four rounds, which settled stars 36 px wide and 30 px tall, the first star's left 8 px as the clear edge in place of a zone left of the stars, a half star orange only on its filled half, and a touch on the stars that never scrolls the tab.
- A rating on the player, filtering and sorting by rating, and weighting random picks by it were left to WebUI Player Rating, Rating Filter and Sort, and Random Pick Options.
- The developer approved the mockup on a desktop browser, the iPad, and an Android phone, and their spot check passed: on the phone, taps on a star's halves, a drag along the stars without scrolling the tab, and a tap on the clear edge, each with its popup, and in the desktop browser, → playing the next file after a click on a star.

## 2026-10-20

### M12k1 - Browser-Playable Filter

- Browse and random play can be limited to files a browser can play, which the server decides from one container list, mp4, m4v, and webm, with photos always playable, so browse, random play, and counts agree. The scan also started adding .m4v and .webm files.
- mkv was left out, since a container list can't see a file's audio codec and mkv didn't play reliably on the developer's devices: not at all on the iPad, with broken audio in desktop Firefox, and well only in Chrome on the Pixel. A copy of the developer's catalog held 533 mkv files among 17,423 videos.
- A file that fails to play now says why: the WebUI asks the server with a one-byte range request, where a success means this browser can't play the format, a 404 means the file is missing, and anything else shows a couldn't-load message. Deciding by the container instead would call a file in a listed container with a codec the browser can't play missing.
- The media and play routes answer 503 for a file that can't be read, such as on a stalled drive or share, and 404 only for a missing one, decided by opening the file, since `File.Exists` returns false on any I/O error.
- Autoplay, Next, Previous, and random picks skip a file this browser can't play or a missing one with a Skipped files popup, up to ten in a row. A couldn't-load stops the player instead, since its cause probably affects the next file too, and a file chosen from the library shows its message.
- A video that had played recovers from a media failure, such as a server restart, which drops every media token, with a fresh media URL at the position it had reached. Before, a restart showed "Video file not found." on reconnect.
- The panel's tabs and the Filter tab's sub-tabs share one tab rule, the Filter tab's Refresh went, the Tags tab's Refresh became Discard changes, and both tabs reload on tag and source events.
- The developer approved the mockup on their devices, and their spot checks passed: on the phone and the desktop browser, the tabs and Discard changes after fixes for three layout issues the phone check found, and on the phone, a video playing on through two server restarts, with a brief cut to black each time, which Media Token Lifetime and Direct-Stream Sessions took on.

### M12j - Show in File Manager from the WebUI

- The Stats tab gained Show in File Manager beside the playing file's path, which opens the server machine's file manager with the file selected, and Copy Path everywhere the server doesn't offer it.
- The server opens the file manager, since a browser can't, and accepts the request only from the server machine: a direct connection from loopback or the server's own address. A request through a reverse proxy isn't localhost, so the action isn't offered there, even on the server machine.
- `api.showInFileManager` is listed only for a caller the route would accept, while the server has a desktop session. On Linux that means `DISPLAY` or `WAYLAND_DISPLAY`, since a session bus alone also comes with an SSH login.
- Windows runs `explorer.exe /select,"<path>"` as one argument string, since `ArgumentList` quotes the whole token. Linux uses the FileManager1 `ShowItems` D-Bus call through the already referenced `Tmds.DBus.Protocol`, falling back to `xdg-open` on the folder. Nothing starts through a shell.
- The file URI escapes each path segment with `Uri.EscapeDataString`, since `new Uri(path).AbsoluteUri` named the wrong file for a name holding `%XX` (measured).
- Copy Path falls back to copying from a hidden text field with `execCommand('copy')`, since the Clipboard API exists only in a secure context and the server serves plain HTTP on the LAN.
- The developer's spot check passed: on KDE Plasma at `http://localhost`, Show in File Manager opened Dolphin in front with the playing file selected, and the popup showed. When the folder was already open, Dolphin selected the file in that window, which stayed behind the browser.

## 2026-10-19

### M12i10 - WebUI Keyboard Shortcuts

- The WebUI gained the desktop's keyboard shortcuts wherever a browser allows them, plus seek-step and frame-step keys, double-tap seeking on touch screens with a seek indicator, and a shortcut reference in the Settings tab.
- Ctrl+Q, Ctrl+O, and F11 stay unbound, since the browser keeps them, and quit and import folder have no WebUI equivalent. Shift+F toggles fullscreen, since F stays Favorite, and comma and period, the desktop's volume keys, step frames, with [ and ] taking the volume.
- J, L, a double-tap, and a frame step go through the player's `seek`, so Timer mode's repeating stretch starts where they land. They seek a video only, by a Seek step of 1, 5, or 10 seconds, the desktop's steps, kept per device.
- A frame step takes its length from the browser's frame timings (`requestVideoFrameCallback`), or assumes 30 frames a second without them, replacing the desktop's LibVLC frame seek.
- The bindings and the reference come from one table, so they can't differ. H opens the reference in place of `?`, since the developer's spot check found Firefox taking `?` for its quick find.
- A held key repeats only J, L, comma, period, [, and ], and the others' repeats are kept from the browser, so holding Space doesn't scroll. A focused slider keeps only its own keys, so shortcuts work at once after dragging the scrub bar.
- A single tap on a video waits 300 ms to rule out a double-tap, and the volume indicator took the seek indicator's look, reading Muted while muted and shown by M. The developer's review of the mockup on the iPad and the Pixel moved the seek indicator in to 24 px from each side and turned off the tap highlight Chrome on Android flashed over the player.
- The developer's spot checks passed: in Firefox on the desktop, K, J and L, frame steps on a paused video, [ and ], 2 opening and closing Filter, K after dragging the scrub bar, and H opening the reference; on the iPad, a double-tap on the right side showed "+ 5 ›" and seeked 5 seconds ahead.

### M12i9 - WebUI Player Controls

- The player's controls can hide after a time with no activity, through Hide player controls (Timeout by default, after 3 seconds, or On click/tap, or Never), and a Random button between Next and Loop picks a new item from anywhere in the history.
- Hidden controls can't be pressed, so the first tap only shows them. A tap shows them through the click that follows it, since Chrome on Android sent the click to whatever was under the finger once the touch ended, so a tap where Next sat changed the video (measured on the Pixel).
- Keyboard focus on a control keeps the controls shown, but focus a tap leaves doesn't, since the mockup's first version then kept them up after a tap on Play until the next tap elsewhere (measured).
- Keep visible while paused follows Play and leaves out the pause the browser sends at a video's end, so the controls don't flash up at each autoplay advance.
- Every random pick now goes at the end of the history, keeping every entry, as the desktop's Random did. A file chosen from the library still drops the entries ahead. Where a Random pick goes is left to Random Pick Options.
- The developer's spot check, in the iPad's installed app, passed: the controls hid about 3 seconds into a video, a tap where a hidden button sits only showed them, autoplay moving on left them hidden, Random from the middle of the history added its pick at the end, and fullscreen showed the exit icon.

### M12i8 - WebUI Loudness Normalization

- The WebUI evens out loudness between videos toward a chosen target, without clipping, and its compression evens out loudness within a video, through Enhanced audio's gain stage in every supported browser. It didn't follow the desktop's normalization, whose formula on a linear gain stage leaves 58% of audible videos at its 5 dB boost limit (measured).
- The gain rule lives only in the WebUI, locked to a WebUI-only fixture: a cut applies in full, and a boost is held to the boost limit and the video's headroom below −1 dBTP, plus 6 dB with Allow limiting, never below 0 dB.
- Random picks and library plays carry each video's loudness and peak, so the gain is set before the sound fades in. A video picked before the scan measured it plays unadjusted until its next pick, which the developer accepted (the developer's).
- The limiter and the gain that takes back its makeup stay in the chain whenever the gain stage runs, and that makeup is Web Audio's formula, 0.57 dB, left unmeasured since a fraction of a dB isn't audible (the developer's).
- Automatic, the default target, is the 75th percentile of the library's audible videos, chosen from candidates measured on a copy of the developer's catalog: −27.8 LUFS, putting 60% within 3 dB of it, against 34% for Standard's −18 and a median of −40.5 (the developer's).
- Digitally silent tracks, at ffmpeg's −70 LUFS floor with no peak, count as no audio: 884 of 10,647 videos on that copy. The catalog moved to schema version 6, whose step updates them without a rescan.
- Listening with the first build, Night mode, made most videos noticeably louder, so compression cancels Web Audio's own makeup gain, by Blink's knee curve, and each preset applies the lift that makeup gave it. The developer renamed Night mode to Compression with Compression settings, and settled the defaults by listening: normalization on, Automatic, a 15 dB boost limit, Allow limiting on, and compression off with Medium (the developer's).
- The developer's spot checks passed: in Firefox on the desktop a loud and a quiet video came out about even, and in the iPad's installed app Compression glided on without a click and brought quiet moments up.

## 2026-10-18

### M12i7 - WebUI Volume and Enhanced Audio

- The WebUI gained a volume control on every device, by slider, scroll wheel, and two-finger drag, through Enhanced audio, a Web Audio gain stage on by default, which also gives iOS an in-app volume. Every device goes through it, so all behave the same and loudness normalization joins a path already in use everywhere.
- An audio spike came first, since the change moves every device's audio at once. The gain stage worked in Firefox on Linux, Firefox and Chrome on the Pixel, and the iPad's Safari and installed app, with output latencies of 55, 15, 24, and 11 ms. Only Firefox on the Pixel added random pops that direct playback didn't have.
- A touch's `pointerdown` carried no user activation in Firefox on the Pixel or Safari on the iPad, so the gain stage starts on `pointerup` or a key.
- The planned server work for cross-origin media went, since media is same-origin in every served setup. Only the Vite dev server may play silent, and turning off Enhanced audio is the workaround.
- The gain only glides, play fades in, and pause fades out before pausing, since a jump in level is a click. A gain stage that can't start shows a notice offering to turn Enhanced audio off, and turning it off hands the video to a new element at its position.
- Nothing narrower than about 425 px is supported, so the volume slider always sits in the seek row, with Mute moved there. On the iPad in iPadOS 26.6, a media element's volume turned out settable, contrary to Apple's documentation (measured), so the slider hides only where a probe finds it read-only.
- In the mockup review the developer added 10% to the volume steps and approved the muted-volume rules: raising the volume while muted unmutes from 0, and lowering it to 0 mutes (the developer's).
- The developer's spot checks passed in the iPad's installed app: the slider from the start, no crackles or pops, Mute in the seek row, Enhanced audio turned off mid-video, a two-finger drag with its indicator, and Mute restoring a drag's starting volume. The Pixel's installed app played through the gain stage without audio issues.

## 2026-10-17

### M12i6 - Per-Preset Preset Writes

- Saving, renaming, reordering, or deleting a preset writes only that preset, by a stable id, so two devices editing presets no longer overwrite each other. A two-device test written first failed against the whole-list save, which then went.
- The catalog moved to schema version 5, with its own step from 4, since a development catalog already at 4 would otherwise be moved aside as damaged. It gives each preset an id and rewrites the old `favoritesOnly` and `excludeBlacklisted` into the Favorites and Blacklisted modes, after which neither side reads the old fields. On a copy of the developer's catalog it upgraded 29 presets in 36 ms.
- No preset may hold the default filter or another preset's filter: the Filter tab blocks both and the routes refuse them, by one comparison in Core and the WebUI, locked by `shared/fixtures/preset-filter-equality.json`. A source list naming every source differs from all sources, which also takes in sources added later.
- Apply writes deletes, renames, updates, new presets, then one reorder, each after the one that frees its name or filter. A fresh preset list merges into unsaved changes field by field, and a preset another device deleted leaves the tab.
- Changes that trade names or filters in a loop block Apply, whose press shows the reason in a notice, since a phone or tablet shows no tooltip. The server refused every order of loops of two, three, and four renames, and one ordering walk finds a loop of any size, so the block covers every loop, not only swaps (the developer's).
- Choose Preset only chooses the preset that new Load and Update icon buttons act on, from the developer's three review rounds of the mockup.
- Every open WebUI follows preset changes from other devices with popups, and a page whose applied preset another device changes takes the new filter and reloads the library.
- A preset left holding the default filter or another's by a tag delete or rename stays a known issue that no milestone takes.

## 2026-10-16

### M12i5 - Dev Script Cleanup

- `run-server.ps1` became the one dev-run command: it installs the WebUI's packages when they're out of date, rebuilds the WebUI, and serves that build, and `run-server-rebuild.ps1`, which built without installing, went.
- It installs with `npm ci` when `node_modules` or npm's hidden lockfile is missing, or `package-lock.json` is newer than the hidden lockfile, so a dev run never rewrites a tracked file.
- `check-milestones.ps1`, `cut-changelog.ps1`, `reset-checklist.ps1`, `run-server.ps1`, and `verify-web-deploy.ps1` gained `[CmdletBinding()]`, so a switch they don't take stops them instead of being ignored.
- The server dropped its fallback to the repo's WebUI `dist`, which it never found once its content root was pinned to its build folder.
- The developer's spot check passed over three runs: the first skipped the install and served the rebuilt WebUI, the second installed after `package-lock.json` was touched, and the third skipped again, the install adding no noticeable time.

### M12i4 - Desktop Client Removal

- The desktop client, its packaging, its tests, and the Core code only it used went, leaving the WebUI as the only client: 107 tracked files and 31,740 lines of C# and AXAML, plus 3.6 GB of untracked build output.
- It went before the WebUI could do everything it did. Volume, loudness normalization, Random, keyboard shortcuts, Show in File Manager, multi-select, and the library management screens each went to a planned milestone, and no UI for library management until the admin milestones was an accepted gap.
- Features a browser can't offer were dropped, such as always-on-top, desktop self-update, and locking the window to the video's aspect ratio, and so were settings the WebUI doesn't need.
- Routes and fields only the desktop called stayed where a planned milestone uses them, and so did `LibraryCatalogStore`'s import API, for Admin Library Catalog Transfer.
- Requests name an item only by its catalog id, the media route streams only issued tokens, and clear playback stats clears everything only with `allItems: true`. The API version became 2, so an installed desktop refuses the server rather than sending path-named requests, an old `itemPaths` clear that would wipe the whole library's stats among them.
- The release builds only the server. The Windows package now ships the GPL-3.0 text its bundled FFmpeg build needs, configured with `--enable-gpl --enable-version3` (measured), which it had lacked, and the LibVLC-only LGPL text and the old icons went.
- Every fixture left in `shared/fixtures/` has a Core reader and a WebUI reader, and the WebUI-only ones moved to its tests.

### M12i3 - WebUI Tweaks

- The modified marker and the Filter tab's unsaved-changes dot clear when changes are undone, and the count line, held actions, tag category headers, and the Filter tab's footer read better, from daily use of the new UI.
- The Filter tab compares itself with the applied filter and a saved copy of the preset list rather than tracking edits, and ALL (AND) match modes are no longer stored, so a mode set back or sources checked as they were match the preset again.
- No preset may hold exactly the default filter, so None always stands for it and the None hold went (the developer's).
- The Tags tab's unsaved-changes dot keeps tracking edits rather than comparing with what's saved (the developer's).
- A held action's red icon became a badge on its corner, so the button never changes width, and the count line reads "{matching} / {total}".
- The Filter tab's footer became icon buttons, and Cancel became Discard changes, which discards at once and never closes the panel (the developer's).
- A held action focuses its field within the press, as a tap does, so the field comes above the on-screen keyboard. Scrolling it to the middle first and focusing with `preventScroll` left it under the keyboard on the developer's phone and iPad (measured).
- The developer approved the mockup on a desktop browser, the iPad, and a phone after five review rounds, and the spot check passed on a phone and the iPad: the badges show whole without a row changing, a held Apply brings Min above the keyboard, and Discard changes leaves the panel open. Erasing a duration on the iPad still counting as a change became a known issue.

## 2026-10-14

### M12i2 - WebUI Autoplay Modes

- Autoplay gained two modes in place of the desktop's Keep Playing: Normal, where videos play to the end, and Timer, where every item advances after Advance after and pausing a video holds its timer.
- Advance after widened from 1–300 to the desktop's 1–3600 seconds, so a Keep Playing interval over five minutes still fits.
- Loop stops autoplay, on by default, keeps a looping item repeating. In Timer mode a video then repeats a stretch of Advance after seconds from where a seek lands, shown faintly behind the scrub bar.
- Loop stops autoplay, the stretch that a seek moves, Normal mode finishing a short video's repeat, and the WebUI Loop Range milestone came from the developer's two mockup review rounds on the desktop and the iPad.
- A repeat only restarts a photo's timer or a video's position, so a looping photo no longer reloads, flickers, or counts another play.
- A video's timer counts from its first `playing`, so loading doesn't count, and a stretch ending at the video's end starts over from `ended`, since the browser's own loop would go back to 0.
- The developer's spot check passed: the Playback settings, Timer mode moving on after 5 seconds and holding while paused, a 10-second stretch with its band lined up with the thumb and moved by a drag, and a looping photo without a flicker.

### M12i1 - WebUI Ambient Mode

- Ambient mode fills the black space around the picture with a heavily blurred, dimmed copy of its colors, as YouTube's does, on by default with its settings in the Settings tab's Appearance section.
- The glow blends toward each new sample from what's on screen, since two layers crossfading by opacity flickered in the mockup (measured) when a sample arrived mid-fade and let the black through.
- It never reads the canvas's pixels back, so a tainted canvas still shows.
- The player is also clipped by a rounded `clip-path`, since its corners turned square in Safari and Firefox on iOS once ambient mode drew (measured). After trying both in the mockup on the iPad, the phone, and the desktop, the developer chose rounded corners in every view, fullscreen and a phone on its side included (the developer's).
- The developer's spot check passed on the desktop, the iPad, and the phone: the glow drifting and holding while paused, full color in the light theme, the settings applying and kept, a photo glowing, rounded corners in Safari on the iPad, and smooth playback on the phone.

## 2026-10-13

### M12h - WebUI Stats Panel

- The side panel gained a Stats tab, between Tags and Settings, showing the playing file's name, path, and stats first and the library's cards below, as the desktop's stats panel did. The header's file name opens it.
- The loudness scan measures true peak instead of storing a stand-in: of the developer catalog's 10,528 videos with audio, 10,510 had a stored peak of exactly −5.0. On 20 of the developer's videos, true peak read 0.0 to 0.8 dB above sample peak, the headroom WebUI Loudness Normalization needs so a boost doesn't clip.
- True peak took about three times the CPU of sample peak (2.4 s against 0.8 s for a 23-minute video read from a local copy), still under the time a video takes to read over the NAS, so the rescan takes no longer.
- Catalog upgrades became a chain, one step per schema version from the oldest shipped one, 2, so a schema bump can't quarantine an older catalog. Schema version 4 added each video's loudness analysis version, and its upgrade clears every peak so the next refresh rescans only the videos with audio, estimated at 2.8 hours on the developer's library over the NAS. A copy of the developer's catalog, 49,109 items, upgraded in 432 ms.
- The loudness stage runs one ffmpeg at a time instead of up to four, since each scan slowed playback starts over the NAS: an 8 MB cold read took a median 0.13 s with no scan, 0.31 s with one, and about 1.4 s with four, while scan throughput only rose from about 130 MB/s with one to 150–176 MB/s from two.
- A failed first load of the tab shows as one message in the Library section, as the server's own no-library message does (the developer's).
- Show in File Manager and Copy Path beside the path were left to Show in File Manager from the WebUI, the Adjustment row to WebUI Loudness Normalization, and playback history charts to Playback History and Analytics. Videos of 60 minutes or more are still measured over 10 minutes from 20% in.
- The developer's spot check passed: opening Stats from the header's file name, a favorite turning Favorite to Yes, and Next moving the section to the new file with its last played time.

### M12g - WebUI Settings Panel

- The side panel gained a Settings tab for per-device preferences and diagnostics. Settings apply as they change and are kept on the device, with no Save and no option to stop remembering.
- The tab's full section layout was settled from the mockup. This milestone filled Advance after, Appearance, Notifications, Panel, and Diagnostics, and each other setting arrives with the milestone that builds it, in its section.
- Advance after replaced the header's photo duration, starting at 10 seconds in place of 15, the value the developer always sets, with nothing carried over from the old `rr_photoDuration` key. A change gives a showing photo's timer the new length instead of showing the photo again, which would have recorded a play per valid keystroke.
- The field validation pattern gained a setting's field, which saves only on Enter or on leaving the field, so a value passed through while typing, such as the "1" of "120", is never saved. A field that must always hold a value is flagged when emptied; only one that may sit empty never is.
- Diagnostics shows on every browser, since in the v0.13.0 regression pass the old diagnostics line appeared only on the phone in Firefox. It shows the ids in full for matching `last.log`, the server's release version (`assetsVersion`, since `appVersion` is the 4-part assembly version), and the app's version from `.version`.
- Theme offers System, Dark, and Light, and the installed app's status bar style and `theme-color` follow it, applied by an inline script before the page paints and before iOS reads the status bar style. The installed iOS app's status bar followed a theme change at once, with no relaunch (measured on the developer's iPad).
- Loop, Autoplay, and Mute stay player buttons only, kept per device, and randomization mode stays in the Library tab.
- The developer's spot checks on main passed: on a phone, Advance after and the panel's side kept after a refresh, the saved check and the fades, Theme and file names on tiles, and the popup settings with the bell's Notification settings link; and on the iPad's installed app in Light, readable status bar text after a relaunch.

### M12f8 - WebUI Notifications

- The status line went, replaced by one message rule: a lasting state shows on the player's indicator, a one-off message pops up briefly and the bell's list keeps it, what a user must act on shows in the in-app notice, and a field problem shows in its field. Each change took its own messages off the status line, so none went unshown in between.
- The indicator shows one lasting state at a time in a fixed order, so it never alternates as the status line did, which the v0.14.1 release notes listed as a known issue: Reconnecting…, Server not compatible, Running without a library, Loading…, then a library refresh. Each state is logged once when it starts, where "SSE reconnecting..." was logged every second.
- `/api/version` reports the library state, since a server without a library refuses the event stream and the WebUI read that as a lost connection. Favorite and blacklist requests carry the device's `clientId` into `itemStateChanged`, so a device's own change no longer pops up twice, once as another device's.
- A stream failure counts toward Reconnecting… only once a version check has answered, since a server without a library or asking for pairing can refuse the stream first, and a successful pairing clears the stream's failures, so pairing no longer flashes Reconnecting… (the developer's).
- A 401 on any request shows only the pairing prompt, handled once in the shared request helper. A server that can't be reached reads "Couldn't reach the server." in every browser, a body that isn't JSON names its type instead of failing to parse, and a library load answered 408 or 504 gets its own timeout message, since a server stalled on its storage showed "Library load failed: HTTP 408".
- A refresh that keeps a source's items because its folder listed no media files names the folders in one notice, once per folder per page load, since auto-refresh runs every 15 minutes. The refresh status lists kept sources by id, never by folder, since the event goes to every client.
- The mobile diagnostics line went too, since the mockup doesn't show it and the Settings tab takes its information (the developer's). A desktop counterpart of the precedence rule, keeping the list across a page refresh, and Loading… while a video buffers again partway through were left out.
- The developer's spot checks on main passed: with the server stopped, the player said "Reconnecting…" and cleared once it came back; a favorite popped up at the bottom center, the list opened under the bell, and a favorite on the phone popped up as another device's on the computer.

## 2026-10-12

### M12f7 - WebUI Auto-Pause and Photo Scrub Bar

- Auto-Pause replaced the tag editor's own pause: under Responsive, the default and the only mode until the Settings tab, opening the panel pauses playback only while the panel covers the player, as the overlay and Auto Tag do. Closing resumes only what Auto-Pause paused, so a user's own play or pause stands.
- A paused photo holds its timer and resumes with the time it had left, without loading it again or recording a second play, as the tag editor's resume had done.
- On a photo with Autoplay on and Loop off, the scrub bar shows the photo's timer, which Play/Pause holds and a drag moves. Otherwise Play and the bar are disabled on a photo, and the seek row shows 0:00 / 0:00 with no timer running, so the controls keep their place and look (the developer's).
- Mute is never disabled and always shows whether sound is muted, before anything plays and on a photo, where a press applies to the next video (the developer's).
- The scrub bar moves every animation frame instead of stepping by whole seconds (the developer's).
- Every duration shows h:mm:ss from an hour, where the seek row counted minutes past 59 as 108:37, and the elapsed time takes the total's shape with digits of one width, so it never changes width or jitters within an item (the developer's).
- Native controls take the orange accent, and the player's time stays white in the light theme, since the player stays dark.
- The developer's spot check passed on a desktop browser: playback kept going beside the player, paused as the window narrowed below 800 px and for Auto Tag, and a photo's bar filled, paused, and moved. The smooth bar and the review's fixes came after it.

### M12f6 - WebUI Tags and Filter Tabs

- The Tags tab follows the playing item, holding its item with an "Editing tags for" line while it has unsaved adds or removes, since beside the player Next and swipes changed the item while the tab kept editing the one that was playing when it opened.
- Unsaved Tags and Filter changes survive switching tabs and closing the panel without asking "Discard changes?", and an orange dot on the tab and on the panel button marks them so they aren't forgotten. Save leaves the panel open.
- Tag categories in both tabs collapse from their header, start collapsed, are remembered per device, expand when a tag lands in them, and show a count of tags in use and the unsaved dot while collapsed, so the dot keeps one meaning throughout the app.
- Auto Tag opens over the whole page as an in-app dialog with its own Apply, Cancel, and X, so its file list keeps its width. With View all matches, files that already have the tag show checked and disabled, since checking one sent the file again.
- A tag renamed or deleted, here or by another client when a file has it, reaches the Tags tab's held changes, the Filter tab's changes and preset list, and Auto Tag's kept scan, so Save or Apply doesn't send the old name back.
- The tabs and Auto Tag took the mockup's look with the shared `.btn`, `.ctl`, and `.icon-btn` controls, which WebUI Responsive Layout and Panels had left to this milestone (the developer's).
- Editing several selected items was left to WebUI Multi-Select and Bulk Actions.
- The developer's spot check passed on a desktop browser and a phone in both themes: the "Editing tags for" line and Save leaving the panel open, Filter changes and the panel button's dot surviving a closed panel, a category toggle kept across a reload, and Auto Tag covering the page.

## 2026-10-11

### M12f5 - WebUI Library Tab

- The preset dropdown and randomization mode moved from the header into the Library tab, laid out like the desktop's library panel: preset, randomization mode, sort, then search. The two dropdowns share a row from a panel about 440 px wide, and the controls collapse together with the Filters line.
- A Filters line above the controls names the applied filters, like the desktop's summary line but in the Filter tab's wording, and opens the Filter tab. Blacklisted excluded, the default, isn't named.
- Tiles became smaller, rows 100–240 px high aiming for 160, from 200–400 aiming for 300. Their badges became filled icons with a drop shadow at optical size 20, since at the optical size 48 the WebUI's other icons use, a filled glyph showed a gap between its outline and fill (measured), and the playing tile shows a filled play icon.
- Each device remembers whether the controls are collapsed, the sort, and the applied filter with its preset, but not the search. Presets stay on the server, and a remembered preset whose own filter applied comes back as the server has it, so renames made elsewhere follow.
- A remembered filter changed from its preset keeps its tags as remembered, so a tag renamed elsewhere before the page loaded keeps its old name there. That was accepted as a partial miss of the criterion, since nothing tells the page of a rename made before it loaded.
- Nothing is queried before the server passes the compatibility check, and a check that fails to reach the server runs again when the event stream opens, so the tab loads without a page reload.
- Turning off file names on tiles was left to WebUI Settings Panel, and the tiles' check icons to WebUI Multi-Select and Bulk Actions.
- The developer's spot check passed on a desktop browser and a phone.

### M12f4 - WebUI Responsive Layout and Panels

- The library overlay, filter dialog, and tag editor moved, as they were, into one side panel's Library, Filter, and Tags tabs, which sits beside the player from 800 px of viewport width so the video stays in view, and is a full-screen overlay below that or on a touch screen under 500 px tall. The breakpoints go by the viewport and pointer, not the user agent.
- One panel button replaced the three, and a handle sets the panel's width from 360 px to whatever leaves the player 400 px. A per-device store, which every later per-device setting uses, remembers whether the panel is open, its tab, side, and width.
- The panel opens even while the server fails the compatibility check, with the message in the Library tab, and Play's failure moved to the in-app notice.
- On a phone on its side, the header and status line hide and the player fills the screen without the browser's fullscreen mode, while the header still shows when the server asks for pairing. Pairing failures moved to the in-app notice and a "Reconnecting…" indicator shows on the player, since the status line is hidden there.
- The page draws edge to edge and keeps clear of the safe-area insets, so the installed app's header no longer sits under the status bar.
- In the installed app the page takes the large viewport's height (`100lvh`), since on the iPad, at launch, `100dvh` and the root element read the screen's height less the 32 px status bar, leaving a gap at the bottom until the iPad turned (measured on the iPad).
- Browser storage is kept per address, so one device remembers separate panel state at `localhost`, at the LAN address, and through an HTTPS proxy (inferred). Reworking each tab, and the Stats and Settings tabs, were left to the milestones that build them.
- The developer's spot checks passed on a phone and a desktop browser, and on the iPad's installed app, where the page and pseudo-fullscreen reached the bottom of the screen at launch in both orientations and after turning it.

## 2026-10-10

### M12f3 - WebUI Drag Reordering

- Tag categories and presets reorder by a drag handle at the start of each row, in place of up and down icons. A drag starts only on the handle and only after a few pixels, so a drag elsewhere on a row still scrolls on a touch screen, and the arrow keys on a focused handle move its row.
- A dragged category hides its tags until it is dropped, so only its header moves however many tags it has, and the dragged row stays within the list, since browsers count a moved row in how far the list scrolls.
- After a drop the list keeps where it was scrolled to. The developer found it scrolling after a drop in a real browser, and since happy-dom does no layout, the fix covered each suspected cause.
- Uncategorized stays last, with its handle dimmed and disabled so its name lines up with the other categories'.
- The developer's spot check passed: dragging tag categories and presets by their handles on a touch screen with a drag elsewhere scrolling, and after the drop fix, on desktop and a phone, the list staying where it was scrolled with focus on the dropped handle.

### M12f2 - WebUI In-App Dialogs

- One themed in-app dialog replaced the browser's `alert`, `confirm`, and `prompt` in all nine places the WebUI used them, since the native prompt didn't match the WebUI's style or suit an installed web app. It opens in the browser's top layer inside the fullscreen stage, so it works in fullscreen and iOS pseudo-fullscreen.
- Dialogs stack, Escape or a click outside closes only the top one, and a confirmation opens with Cancel focused, so Enter never confirms by default.
- Tag chips and category and preset rows got one Edit button, whose dialog renames or deletes, with Delete asking first in a dialog stacked above in the same wording as before.
- The message rule's dialog side: anything a user must notice or act on shows in the in-app dialog, field problems in their fields, and the status line keeps only background information. A notice relays its text to `last.log` as a status message did.
- The field validation pattern changed so an empty required field is never flagged and disables its action, replacing the rule that flagged an emptied field once typed in. An action beside its field or in its dialog is disabled for any problem, and only one using a field elsewhere is held.
- A category or preset name another one has, ignoring case and Uncategorized included, is flagged. Edit Tag can still take another tag's name, since the server merges the two tags.
- Add tag only creates the tag, since putting it on the playing item meant a tag meant only for the catalog had to be taken off again. Focus moves to the new chip's add icon, so one more press puts it on.
- The developer's spot check passed in an installed web app in fullscreen: a delete confirmation stacked above Edit Tag with Escape closing only the top one, Discard changes?, focus after a rename and a delete, and a taken preset name disabling Save.

### M12f1 - WebUI Field Validation Pattern

- One field validation pattern for the WebUI: a value that isn't valid is flagged as it is typed by a red icon inside the field, whose tooltip says what the field expects, and the actions that would use it are held. Before, a bad duration showed only at Apply, on a status line the open dialog covered.
- A held action dims, and pressing it moves to the field that holds it. A filter section with a flagged field shows the icon after its name, so the field can be found from another section.
- Typed durations are parsed strictly, since the old parser read "1:7x" as 67 seconds, "12abc" as 12, and "1e3" as 1000. Durations from the server are still read leniently, so the desktop's fractional seconds load as before.
- The No minimum and No maximum boxes went: an empty duration field means no limit and is never flagged. The desktop kept its boxes.
- Favorites only with Blacklisted only is flagged as a pair and holds Apply, Add Preset, and Update Preset, since nothing is both a favorite and blacklisted. The server doesn't refuse the pairing.
- The filter dialog's Refresh keeps an unsaved preset list with Apply's star, where it used to drop the list while Apply still posted the server's.
- The developer's spot check passed: on the developer's phone, a typed duration that isn't valid showed its tooltip beside its red icon after a tap on the icon.

### M12e - Favorite and Blacklist Filter Modes

- The Favorites and Blacklisted filters each choose only or excluded, as a checkbox with a dropdown, in the server and both clients, so a filter such as Favorites excluded or Blacklisted only works the same in browse, random picks, and presets. Both clients offer the same options, so a preset behaves the same in each.
- The new fields, `favoritesMode` and `blacklistedMode`, are one three-value field per filter, so two settings that filter alike can't differ in a preset. They sit beside the old `favoritesOnly` and `excludeBlacklisted`, so the contract change only adds: a known new value decides, and otherwise the old field does, locked by `filter-mode-resolution.json` with one C# copy of the rule in Core.
- Both clients write the old fields beside the new ones, projected so a reader that knows only the old fields sees a wider set of files, never a narrower one. A desktop older than this milestone drops the new fields from every preset it posts, so the desktop and server were updated together for v0.15.0.
- Favorites only with Blacklisted only can't be chosen, since nothing is both: the server matches nothing for it, the desktop dialog won't apply or save it, and the WebUI flags it through WebUI Field Validation Pattern, so no release allows the pairing.
- The desktop's header preset pick posted its cached preset list, which replaced the server's whole catalog and deleted presets the WebUI had added. Picks no longer post, and Apply posts only when the dialog changed the list.
- An OpenAPI FilterState schema names the 14 filter fields the server reads, with a Core test that the schema and the parser agree, and the WebUI reads enum values as names as well as integers, locked by `filter-enum-values.json`.
- The developer's spot checks passed: in the desktop, Blacklisted only applied with its summary, the refused pairing didn't apply, and a WebUI preset survived a desktop preset pick; in the WebUI, Favorites excluded applied, showed no favorites, and reopened showing excluded.

## 2026-10-09

### M12d - New Logo and Icons

- The server and the WebUI took the new logo and icons from `assets/logo/` wherever they show the app's mark, while the desktop client kept its old icons until Desktop Client Removal. It landed right after the mockup, so later milestones built on the new marks and dev releases carried them.
- The WebUI header shows the logo lockup for the theme, or the icon alone on a phone, in place of the app name, and the page title, manifest name, and startup error heading say ReelRoulette instead of ReelRoulette WebUI.
- The new icons come at their sizes, so `sharp`, used only to resize the old ones, left the dev dependencies. The build output check now validates `runtime-config.json` with the app's own parser, where it only checked that `apiBaseUrl` wasn't empty.
- Linux menu registration installs the 256 px PNG and the scalable SVG and removes an old 512 px icon, which a desktop environment might prefer to the scalable one. Each Velopack leg got its own icon, the desktop's keeping the old ones.
- The release check of the installed icons also covers the Windows executable's icon at each Explorer view size and the tray icon, since `app.ico` stores every size as PNG (the developer's).

## 2026-10-08

### M12c - WebUI Design Mockup

- Every visible part of v0.15.0 was designed in one interactive mockup in `docs/mockups/webui-panels/`, self-contained pages at phone, tablet, and desktop widths in both themes, approved before the milestone that builds each part, so the release's UI was designed as a whole.
- Each approved decision was recorded in the milestone that builds it, and the UX questions later milestones had left open were decided in the mockup, where they could be seen.
- The panel is an overlay below 800 px of viewport width or on a touch screen under 500 px tall. The 800 px breakpoint is the panel's 360 px minimum and the player's 400 px plus the resize handle and the page's padding, and library tiles shrank to rows of 100–240 px.
- "WebUI" became an internal name: text users see says ReelRoulette, a rule added to `AGENTS.md`, while the changelog kept "WebUI" through v0.15.x.
- Loudness normalization was declined for v0.15.0 and given its own milestone, WebUI Loudness Normalization.
- The developer approved every screen over the mockup's review rounds, the last covering the volume slider at the end of the seek row, the tab and panel keys and Esc's order, the Stats tab, the browser-playable option off by default, the admin view, the desktop retirement notice, and the control token hidden with Show and Copy.

## 2026-10-07

### M12b - WebUI Preact Migration

- The WebUI's screens moved from `app.js`, 3,624 lines with one untyped function holding 139 nested functions and no tests, to Preact components with tests, one screen at a time with no visible change, and `app.js` was deleted.
- Preact was chosen over React, Lit, Svelte, Solid, and plain TypeScript, since it adds about 4–5 KB gzipped against React's about 45 KB (inferred), TypeScript checks its JSX, and it adds listeners per element as `app.js` did, so events behaved the same while both ran.
- Each screen's move started with happy-dom behavior tests written against `app.js`, which then had to pass against the migrated screen. `styles.css` stayed frozen for the whole milestone.
- State several screens use moved into a `@preact/signals` store, logic that renders nothing into typed services with node tests, and each screen got an error boundary that relays only the error's type, never its message, which can hold a file name.
- The bundle went from 119.33 KB (32.87 KB gzipped) to 141.10 KB (43.01 KB gzipped); Preact with its hooks and `@preact/signals` measured 8.0 KB gzipped of that.
- Panels stopped being rebuilt on each change, so focus and scroll positions stay where they were left. Three wrong tag editor messages were kept as they were and locked by tests, for WebUI Notifications to fix.
- The spot check from a local dev run passed after each screen moved: the page looked and worked as before, in and out of fullscreen.

### M12a - Reverse Proxy and HTTPS Access

- The server works behind an HTTPS reverse proxy on the server machine, such as `tailscale serve`, and the docs show Tailscale Serve, Caddy, and nginx at the host root on port 443. The server doesn't serve HTTPS itself.
- It moved into v0.15.0 from the accounts release, since installing the WebUI as an app on phones needs HTTPS, and it lands before PIN login so logins and the pairing token stop crossing the LAN in clear text.
- On the Pixel 8 Pro, Add to Home Screen had only created a shortcut that opens in Chrome. Through `tailscale serve` over HTTPS on port 443, Install opened the WebUI standalone, while over plain HTTP on port 45123 it kept the browser UI even with Chrome's insecure-origin flag.
- Pairing covers only `/api` routes, since a browser fetches the manifest without cookies, so it got 401 even on a paired device and Chrome couldn't install. A device that isn't paired loads the WebUI and reaches the pairing prompt, and `/runtime-config.json` withholds the token from it.
- Forwarded headers are trusted only from loopback, one hop, with no setting for other proxies. A proxied request is never local, even from the server machine, and a missing remote address isn't either, both through one localhost check that replaced two copies.
- Bind on LAN became Allow remote connections, with `bindOnLan` unchanged: off refuses every request from another device, directly or through a proxy, and the dev scripts' `-BindOnLan` flag went so the saved setting alone decides.
- Server tests call the middleware over `DefaultHttpContext`, since no test project had an HTTP test host and `Microsoft.AspNetCore.TestHost` wasn't added.
- The developer's spot check passed through `tailscale serve`: the runtime config showed the HTTPS address, the phone loaded, browsed, and played with live updates, the Operator asked for the control token through the proxy but not at localhost, and Android Install added a standalone app.

## 2026-10-06

### M11f - Item IDs in the Contract

- Every event and response that refers to a library item gained its catalog item id, and the WebUI matched tiles, the playing item, its item-state cache, and pending tag saves by id instead of by a path folded for case and slashes. Fields were only added, so the frozen desktop kept matching by path.
- The random and play responses gained `itemId` beside `id`, which stayed the full path the desktop read. `itemTagsChanged` gained `resolvedItemIds` beside `itemIds`, since the desktop recognized its own tag saves by comparing `itemIds` with the paths it sent.
- Before, a tag apply echoed whatever identifiers the request sent, full paths from the desktop and for the WebUI's playing item, so the WebUI's grid missed those events.
- Item-state events gained the previous favorite and blacklist values, so a favorite on an item outside the loaded window patches the window under the default filter and reloads only when the item enters the filter.
- Library items gained `durationSeconds`, and `playbackRecorded.path` became the catalog's path rather than whatever the request named.
- `npm run verify` gained a check that fails on an undeclared name in the untyped `app.js`, which the typecheck, tests, and build all let through.
- Left out: treating paths that differ only by case as one path on Linux, which is Ordinal Path Identity on Linux. Matching by id removed the WebUI's part of that problem.

### M11e - Thumbnail Caching

- Thumbnails became cacheable until they change: list query items carry a `thumbnailVersion` built from the JPEG's write time and size, and the thumbnail route serves the current version as `private, max-age=31536000, immutable` and no version or an old one as `no-cache`, always with an ETag and `Last-Modified`.
- Before, with the route called directly in a test, it sent only `Last-Modified`, no `Cache-Control` or ETag, and answered `If-None-Match` with a full 200.
- The version comes from the file rather than the stored source revision, so a regenerated missing JPEG changes it too.
- A browser network panel check before the change was skipped, since explicit headers and a versioned URL decide the outcome whatever browsers did before.
- The WebUI reloads its loaded window once per finished refresh run, as the desktop did, so rewritten thumbnails and new items reach the grid without reloading the page. The desktop sent no version and was unchanged.
- The desktop's own thumbnail problems stayed, since it was frozen to bug fixes: decoded bitmaps kept after scrolling away (about 645 KB each at the measured average of 370×436, so about 3 GB for 5,000 tiles, inferred), full-size decoding, and overlapping fetch loops. WebUI grid rendering was left to WebUI Grid Rendering.

### M11d - Dependency Updates

- Moved dependencies to their latest safe versions: Avalonia 12.0.0 to 12.1.3, SkiaSharp 3.119.4 everywhere, Velopack and `vpk` 1.2.0 to 1.2.161, Vite 7 to 8.3.3 with Vitest 3 to 5.0.3, xunit.runner.visualstudio 3.1.5 to 4.0.0, and the CI actions to checkout v7, setup-dotnet v6, and setup-node v7.
- ServerApp had resolved a SkiaSharp 3.119.3 preview through Avalonia beside the Server's 3.119.2 NoDependencies natives, so the Server's tests didn't run what shipped. It now resolves one 3.119.4 with `SkiaSharp.NativeAssets.Linux`, and a linux-x64 publish ships one `libSkiaSharp.so`.
- `global.json` pins SDK 10.0.112 with `latestPatch`, since CI's `10.0.x` had resolved to 10.0.401, another feature band, and distro-built SDKs ship only the 1xx band. CI and release moved from Node 22 to Node 24 to match local.
- The Windows server bundles a pinned BtbN month-end FFmpeg build, checked by SHA-256 and by its `ffprobe -version`, replacing setup-ffmpeg's daily build, which shipped `n9.0.2-22-g46d8f462ee-20261005` in v0.14.0. BtbN builds only branch heads and keeps month-end builds long term, and gyan.dev builds weren't used, since they caused dependency problems before.
- Velopack 1.2.158's removal of the bsdiff delta fallback was harmless, since the updater only ever applied zstd patches. Packs pass `--runtime` from the leg's RID, which made the Windows Setup.exe 64-bit, and the Linux smoke installs the pinned `vpk`, since its global install had failed silently and it packed with whatever was on the path.
- Vite 8 stopped bringing Node types into the app typecheck, so tests typecheck under their own `tsconfig.test.json`. `npm audit` went from 9 findings, 2 of them critical, to 0.
- Left out: SkiaSharp 4, which Avalonia 12.1.3 doesn't support; TypeScript 7, which `openapi-typescript` doesn't accept; Microsoft.Data.Sqlite 11 and .NET 11, still release candidates; replacing the unmaintained but working mDNS package; and xUnit v3.

### M11c - Random Selection Performance

- A random pick read only each eligible item's id, path, play count, and last played instead of all 28 columns, then read the picked item by its exact id without taking the write lock.
- The eligible-set signature hashed item ids instead of lowercasing and sorting every path, once per rebuild instead of twice, and the smart shuffle bag holds item ids, so a changed path keeps its place in the cycle. Caching the signature by catalog revision was ruled out, since the play after every pick raises the revision.
- Candidates are read unordered and sorted by id in C#, since `ORDER BY items.id` walked the id index and took 90 ms against 52 ms.
- On a copy of a 49,053-item catalog, release build, default filter: a pick went from 221–246 ms and 106–120 MB to 54–66 ms and 19–32 MB in every mode, and smart shuffle over videos only from 89–90 ms to 26–27 ms.
- A harness running the old and new engines on the same candidates and seeds matched all 30,000 picks across the five modes. In the server, candidates arriving in id order rather than table order changed which item a draw lands on, not any item's odds.
- Left out: the spread modes' per-pick folder keys, about 6 ms and 13 MB per pick.

## 2026-10-05

### M11b - Library Query Performance

- Library browse pages became about as cheap at any scroll depth, and a reload of the loaded window became one request, with the query limit raised to 10,000.
- On a copy of a 49,053-item catalog, release build: a page at offset 40,000 went from 157–320 ms to 36–43 ms with its counts cached, a 5,000-tile reload from 25 requests and 2,683 ms to one of 85 ms, and library stats from 144 ms to 48 ms.
- The cause: name order used a managed `OrdinalIgnoreCase` collation with no index, so every page sorted the whole filtered set, and every page ran two `COUNT(*)` queries of about 13.5 ms each.
- The catalog moved to schema version 3, with a stored file name sort key and one index per sort mode and direction, and dropped an item tag index that duplicated its primary key and a file name fold index no query used. The migration took about 600 ms and grew the file from 70.5 MB to 92.3 MB.
- The key reproduces `OrdinalIgnoreCase` exactly. A lowercase key would sort `_`, `[`, `\`, `]`, `^`, and backtick before letters and moved 120 of the catalog's names, and `ToUpperInvariant` differs at U+017F.
- An interrupted migration never leaves a schema version 2 `library.db.previous` beside a version 3 `library.db`, since a build without Catalog Open and Backup Safety deleted the newer catalog in that case.
- Counts are cached by catalog revision, search, and filter, and every page still returns them, since both clients stop a reload once they hold `totalCount` items.
- Offset paging stayed, with no keyset cursor, since a deep page cost close to a new query's first page once the indexes were in.

### M11a - Catalog Open and Backup Safety

- A build that finds a catalog it can't use, saved by a newer version or damaged, leaves it and its backups untouched and keeps running without a library, so the schema version 3 move in Library Query Performance could ship safely.
- Measured before, with throwaway tests: a newer catalog was moved to `library.db.refused` and the server failed to start, the next start created an empty catalog and deleted the newer backups, replace recovery deleted a newer live catalog for an older `library.db.previous`, and rotation deleted every backup at another version or not SQLite.
- The version is read from the file header, since a read-only SQLite open leaves `-shm` and `-wal` files behind.
- A file that can't be opened or read at the moment, such as a locked one, is unreadable and left alone. Only a file that isn't a database, is corrupt, or lacks the schema is damaged and moved aside, and an empty catalog is created only on a fresh install with no catalog, refused file, or backup.
- Without a library, library routes answer 503 with the reason and a `library_*` code, backups and refresh don't run, and `/control/status` and the Operator page show the message.
- Rotation trims only valid current-version backups and keeps every other file uncounted. Aging out older-version backups was left to daily retention in Admin Refresh, Backup, and Duplicate Review.
- Left out: showing the message in the WebUI, which is WebUI Status Line Overhaul, and corruption the startup check can't see, which is Catalog Corruption Detection Off the Startup Path.
- `AGENTS.md` gained a best-effort rule: handle what can realistically happen in normal use, and leave improbable cases such as storage corruption out of code, tests, and reviews.

### M10j12 - Drop the Old Milestones Layout From the Checker

- `check-milestones.ps1` stopped reading a base's completed history from the Completed Milestones section of its `MILESTONES.md`, and refuses a base without `MILESTONES-COMPLETED.md`, since v0.13.0 was the last release with the old layout.
- It landed only after the v0.14.0 pre-release pass's release-wide check against v0.13.0 had passed, since that base now gets refused.

## 2026-10-04

### M10j11 - Server Shutdown Fixes

- Stopping the server with clients connected waited for the host's 30-second shutdown timeout, held by any open event stream or by a media download the player had stopped reading. Event streams now end and media responses are cut as soon as the server starts stopping.
- Measured on Linux, headless server, from `POST /control/stop` to exit: 30.4 s with an open event stream or a throttled media download before, and 0.4 s in every case after.
- The Windows tray had never worked since it moved to Avalonia: its menu is a window that closes itself, and with the default last-window shutdown and no main window, closing it ended the tray's UI loop and removed the icon. The tray now starts with explicit shutdown, and a UI loop that ends unrequested writes to `last.log`.
- The tray shuts down only on its UI thread, dropping an off-thread `Shutdown()` fallback that could hang Operator Stop, Restart, and update apply. No hang had been seen; the risk came from code reading.
- If the Windows menu still closed at once, the fallback named was a Windows-only native menu such as the earlier WinForms tray.
- The developer's Linux spot check passed: with the WebUI and desktop connected, tray and Operator Stop and Restart took 1–2 seconds, both clients reconnected, and the tray menu survived repeated right-clicks.

### M10j10 - Desktop Sound on Video Start

- Desktop videos sometimes started silent after random, next, or previous while the mute button showed unmuted, since volume and mute were set before LibVLC created the new audio output. The desktop reapplies them when a new video starts playing and again when its time first advances, once per media and not on resume from pause.
- Mute is set without reading it first, since the player reports unmuted until its audio output exists, and LibVLC's mute and volume events go to `last.log`.
- Left unfixed, since the desktop was frozen to bug fixes: keyboard shortcuts stopping while the pointer is over the video, a leftover divider line in player view, and the video not always filling the screen in fullscreen.
- The developer's Linux spot check passed: random, next, and previous switches started with sound, and a muted switch stayed silent with the button showing muted.

### M10j9 - Client Event Efficiency

- Both clients reload their loaded library window only when a field an event changed can alter what it shows or its order, and patch the tile otherwise, locked to `shared/fixtures/library-tile-effect.json`.
- Measured before on a copy of a 48,938-item catalog: reloading 5,000 tiles sorted by last played took 2.45 s and 1.1 GB on the server per event and client, and 31 WebUI plays in one minute caused 37 library queries.
- An item that isn't loaded and leaves the result doesn't reload, so the header total stays one too high until the next query. A favorite on an unloaded item still reloaded under the default filter until Item IDs in the Contract sent the previous values.
- The WebUI moved to one event stream client that resumes with the last event ID, dropping the duplicate stream code in `app.js` and the 30-second idle watchdog, since the server sends no keepalive and a keepalive comment never reaches the page.
- The server sends `resyncRequired` for a last event ID ahead of its revision, as after a restart, and clients take a resync's revision. A stream opened without one starts with a new `streamOpened` event carrying the current revision, since an `id:` line alone never reaches the page.
- The desktop coalesced its library stats fetches, each about 138 ms of server time under the catalog lock: 116 fetches for 31 plays in one minute before, about one per play after.
- Duration and loudness progress was throttled to one event per 500 ms, since a forced rescan of 17,307 videos sent about 17,000 events per stage and overflowed the 256-event replay history.
- The developer's spot check passed: after a server stop and start, a favorite changed on the desktop showed in the WebUI without a page reload.

## 2026-10-03

### M10j8 - Post-Migration Fixes

- Fixed defects left from the move to the server-owned catalog, each with a test that failed first: an imported source missing from the source list until a restart, refresh settings saves that didn't reschedule auto-refresh, and a forced rescan resetting fingerprint parallelism to 4.
- Every non-localhost `/control/*` request needs the control token, since with LAN binding on, the admin auth mode defaulted to `Off` and any LAN caller could stop, update, or reconfigure the server. A server without a token generates one, a saved `Off` is rewritten, localhost stays trusted, and a remote Operator shows only a token prompt until paired.
- The control token is accepted as a cookie or bearer header, never a query parameter. Removing the read-only `adminAuthMode`, the API pairing token in queries, and the open web runtime settings were left to Auth Cutover for API and Operator.
- The desktop took the server's media type instead of its own extension list, the WebUI's sort direction labels, locked by a shared fixture, and numeric preset durations as seconds.
- The recorded Update Preset bug didn't reproduce. The real one was that deleting another preset, or moving or renaming the active one, loaded its saved filter over unsaved changes; the rename case turned up in the developer's spot check.
- The Scan Durations and Scan Loudness handlers were dead code, their menu items long gone, so they were removed rather than fixed.
- `AttachTags` sets tags in place instead of copying every item field by hand, a copy that had dropped thumbnail fields for tagged items.
- Left open: the server and desktop read a duration string such as `"75"` as days and `"1:30"` as hours, where the WebUI reads seconds. Both clients write only `HH:MM:SS`.

### M10j7 - Scrub library.json From the Product

- Product code, comments, user-facing copy, tests, and current-state docs stopped mentioning `library.json`, a flat tag list, the catalog document, schema 1, `presets.json`, and the thumbnail index, so they read as if those never existed. Released changelog sections, completed milestones, and the historical audit notes stayed as written.
- The empty-catalog temp file became `library.db.creating`. A leftover `library.db.migrating` isn't cleaned up, so the old name stays out of the code.
- Tests that remap source roots build them under the test's temp folder, since on Windows an unrooted `/to` resolves onto the current drive, and `AGENTS.md` gained that rule.
- `CONTEXT.md` was corrected: installing on Android needs HTTPS, since the service worker registers only in a secure context, and only the desktop resumed its event stream with the last event ID.
- `docs/feature-migration.md` was brought up to date with the WebUI, the Operator page, and the current routes, and `docs/domain-inventory.md` listed the desktop flows still running locally, apart from those local by design.

### M10j6 - Remove library.json Library Support

- `library.json` stopped being a library format: startup no longer converts it, and a missing `library.db` is created empty with SQL, leaving `library.json`, `presets.json`, and the thumbnail index in place unread. Desktop import stopped counting or renaming `library.json`.
- The schema 1 migration and side-file copy went too, overriding the earlier decision to keep them, since no release ever wrote a schema 1 catalog. A schema 1 database is refused like any other unrecognized one.
- The side-file copy had held the only row read on open, which was what caught corrupt row pages, so open reads the revision row after the schema check. Stronger detection was left to Catalog Corruption Detection Off the Startup Path.
- Users on v0.12.0 or earlier had to start v0.13.0 once before updating, and the v0.14.0 release notes gave recovery steps for an empty library after a direct update.

### M10j5 - Seed Tests Through SQL

- Tests build their catalog in `library.db` through a `CatalogSeed` SQL helper instead of writing `library.json`, so removing `library.json` support wouldn't touch what they check. Nothing changed in the product.
- With startup migration switched off, 83 tests had failed. Afterward only the 15 whose subject was `library.json` migration or recognition did.
- A dump of every test's first-open catalog before and after the move matched across 160 snapshots, apart from one file time read at run time. The helper's schema is checked against a catalog the store creates, so it can't drift.
- Services stopped falling back to opening their own catalog from a data folder: tests pass the catalog they seed, and the server already passed its own.

### M10j4 - Document Unlisted Server Routes in OpenAPI

- Seven operations the server served but `shared/api/openapi.yaml` lacked were added: backup settings, library stats, web runtime settings, and Launch Server on Startup. The refresh settings force rescan fields the server already returned were added too.
- A test compares the spec's paths with the server's route mappings, so an unlisted route fails it. `/`, `/runtime-config.json`, and the Operator page stay out of the spec.
- Found in passing: a forced rescan reset the fingerprint parallelism setting, fixed in Post-Migration Fixes.

### M10j3 - Remove the Preset Match Route

- `POST /api/presets/match`, which no client called, went with its contract types and the server-side preset equality only it used. `POST /api/random` still resolves `presetId` by name.
- Measured before with throwaway tests: the clients agreed on 15 of 18 saved-filter pairs. The desktop alone treated a null tag list and an empty category mode map as different from none, and threw on a numeric duration.
- Both clients compare tags as case-insensitive sets, sources as sets, and category modes by key in any order, locked to `shared/fixtures/preset-filter-equality.json`. Key order is ignored since an older preset can list categories in another order after they were reordered.
- Tag matching agrees only for ASCII names, since JavaScript's `toUpperCase` and .NET's `ToUpperInvariant` differ on letters such as `ß`.

## 2026-10-02

### M10j2 - Dead Code Removal Without Contract Changes

- Removed code nothing called at runtime across the desktop, Core, server, WebUI, and scripts, found with the Roslyn unused-member analyzers, TypeScript's unused-locals check, and caller searches, repeated until they reported nothing. The contract didn't change.
- Catalog open stopped reading the whole catalog, which only tests used: on a synthetic 50,000-item catalog, open went from 150 ms and 44.5 MB to 0.8 ms. Planning had measured 360–450 ms and about 100 MB at each server start on a 48,938-item catalog.
- The desktop hid Manage Sources Rename and Remove and the grid's Remove from Library, which only reported that the server had no route, until Operator Source and Item Management adds the routes. Their handlers and dialogs stayed.
- The desktop Auto Tag dialog's local matching fallback and client-side list sort went, along with `publish-web.ps1` and `verify-web.ps1`.
- `sseClient.ts` stayed though only its tests called it, since Client Event Efficiency was to wire it in. The services' fallbacks to opening their own catalog stayed, since about 35 tests relied on them.
- The developer's spot check of the desktop passed: Remove from Library hidden from the grid menu, and Manage Sources without Rename or Remove.

### M10j1 - Server Data Folder Override

- `REELROULETTE_DATA_DIR` points the server's settings, catalog, backups, `last.log`, and thumbnails at one folder on every OS, through one `ServerDataPaths` helper, so tests and verification scripts never touch the developer's real data.
- Before, `verify-web-deploy.ps1` set `APPDATA`, which doesn't redirect `Environment.GetFolderPath` on Windows, so it ran against real settings there, and on Linux its thumbnails still went to the real folder.
- Core and server tests set the override, and on Linux the XDG folders, in a module initializer, creating the XDG folders first, since `GetFolderPath` returns an empty path for one that doesn't exist.
- Verification scripts keep both XDG folders beside the override on Linux, so desktop integration such as autostart stays isolated. One Linux run of `verify-web-deploy.ps1` left the 48,973 entries under the real folders unchanged.
- `AGENTS.md` then allowed `verify-web-deploy.ps1` without approval and dropped the ban on `set-release-version.ps1` without `-NoRunVerify`.
- Desktop data folder resolution stayed out of scope, so desktop library import didn't follow a server started with the override.

## 2026-10-01

### M10i20 - Remove Client-Authority Sync Routes

- `POST /api/tag-editor/sync-catalog` and `sync-item-tags` went with their contract, client methods, and session methods. A check at the `v0.12.0` tag found that a v0.12.0 client could still connect but no v0.12.0 desktop or WebUI posted to either route.
- `tagMatchMode` left every filter model, since filtering no longer read it. Preset matching ignores it in saved text, so desktop and WebUI presets with the same OR filter match, and saved presets weren't rewritten.
- Preset matching on the server, desktop, and WebUI treats an unset global match mode as AND, as filtering does, so switching it away and back clears the `*`. The mismatch predated this milestone and turned up during manual verification.
- The desktop filter dialog enables Update Preset from the same comparison as its `Preset:` heading, since a flag only control changes set left Update off when reopening on a starred preset. Both filter dialogs compare Apply with their opening filter through the preset comparison instead of raw JSON.
- The desktop filter summary says "all" or "any" from the global match mode, where it had always said "all".
- Desktop tests got a test-only settings folder and no log relay, since `APPDATA` doesn't redirect the settings path on Windows, and drive the real filter dialog with `Avalonia.Headless`.

## 2026-09-30

### M10i19 - Drop the Unread Server Tag and Item Cache

- Server startup stopped loading categories, tags, item tags, favorites, and blacklist into a cache no route read, and loads only sources and presets.
- The list query's no-categories tag path and its category-count check in browse and random eligibility went, since every catalog the app writes keeps Uncategorized. A hand-edited catalog without categories groups tags by their stored category id like any other.
- Tests lock that every catalog write path keeps Uncategorized, and that the list query and random eligibility agree on every tag filter shape.
- Removing `tagMatchMode` was left to the sync-route removal, since both change the contract. Until then, desktop and WebUI presets that differed only in it didn't match.

### M10i18 - JSON-Era Leftovers That Do Not Serve Migration

- Removed JSON-era code that didn't read `library.json`: the unused library-index file store, the verification-only tag mutator, `FilterSetBuilder`, the throw-only server state methods, the empty desktop sync methods, the desktop library model's flat tag list and fingerprint index, and its unused display filter.
- The unused `LibraryGridViewEnabled` desktop setting went.
- Startup still migrated a leftover `library.json` and import still rejected one, until their removal planned for v0.14.0. Renaming `LibraryProjectionItem` and the WebUI's `libraryProjection*` modules wasn't planned.

### M10i17 - Catalog Document Removal

- Tag catalog sync, item-tag sync, and server startup read and write catalog rows instead of loading or diffing the full catalog document, and the document builder, the full-document save, and the unused library reload went.
- The tag table is the catalog's tag list, though an item can still hold a name not in it. A spelling change such as `Night` to `NIGHT` updates the item assignments that share the folded name.
- Startup still migrated a leftover `library.json` once, and Import Library still rejected that archive. Removing the two sync routes was left for its own contract decision.

### M10i16 - Catalog Schema Version 2

- The catalog moved to schema version 2 in one migration: presets and thumbnail revision, width, and height moved into it, and the legacy available-tags list went. The version is SQLite's `user_version`, with no second key.
- Opening a schema 1 database migrates it in place, copying `presets.json` and the thumbnail index in the same transaction that sets the version, then renaming them `.migrated`, so a crash before the renames doesn't copy them again. A missing or unreadable side file leaves those columns empty rather than refusing the catalog.
- Core and desktop settings stayed JSON, and JPEG files stayed in the local thumbnail folder, outside export and import.
- The thumbnail stage writes each item's columns as it finishes, keeping favorites, tags, and plays committed meanwhile, and at its end deletes JPEGs whose item isn't in the catalog. Opening the catalog never scans the thumbnail folder.
- A refresh after import is recommended, so thumbnails get generated and the previous catalog's JPEGs removed.

## 2026-09-29

### M10i15 - Refresh Column Updates

- The source, fingerprint, duration, and loudness refresh stages write their own columns as each file finishes instead of loading a full catalog snapshot and diffing it back, so a favorite, tag, or play committed during a stage stays, and a shutdown keeps what the stage already wrote.
- The thumbnail stage trusts a stored revision that still matches the fingerprint, size, and write time without checking the source file. The thumbnail file-count and byte caps went, so every item in the library keeps its thumbnail.
- A refresh's catalog backup is taken after the refresh finishes.
- Tag catalog sync, item-tag sync, and startup still used the catalog document, until Catalog Document Removal.

### M10i14 - Library Catalog Export and Import Cutover

- Library export, import, and server catalog backups came back on SQLite, disabled since the store went live. Export saves a server-made checkpoint of `library.db`, and import replaces the live catalog after the server-stopped acknowledgment, remapping sources.
- Only `library.db` moves: not a zip, not a raw copy of an open WAL file, and not `library.json`. Presets, settings, thumbnails, and backups stay in their own files.
- The replacement is written to a temporary file, checkpointed so it needs no WAL sidecar, and published by rename, with the previous catalog kept aside until the new one opens, so a crash leaves one whole catalog.
- v0.13.0 deprecated `library.json` as a library format, keeping startup migration of a leftover one until its removal in v0.14.0. A successful import renames a leftover `library.json` aside.
- Running-server import and Operator export and import were left to Operator Library Catalog Transfer.

## 2026-09-28

### M10i13 - Source Folder Import Row Updates

- Adding or refreshing a source folder walks the disk before taking the catalog lock, then inserts and updates rows in one transaction without loading the full catalog document, so browse keeps answering during the scan.
- Existing paths keep their id, tags, favorite, blacklist, and play stats, and missing files stay, since removing them is refresh's job.
- The desktop waits for a long folder import instead of failing after 8 seconds.
- The developer's manual check passed: importing a 902-file folder from the NAS kept browse answering during the scan, and the new total showed afterward.

### M10i12 - Desktop Full-Catalog Projection Removal

- The desktop stopped downloading the full catalog at connect and resync: header counts come from library stats, sources and tags from their own routes, and now-playing reads one item when it isn't on screen. The full-catalog projection endpoint went once nothing called it.
- The loudness baseline comes from library stats, as a server aggregate that keeps the baseline the desktop had computed.
- The current-file stats section updates when that file starts, not when an earlier playback event arrives.
- The developer's manual check passed: desktop startup and resync on a large library didn't download the full catalog, and header counts, now-playing tags, and loudness normalization still matched.

### M10i11 - Auto-Tag and Duplicate Scans

- Auto-tag scan, duplicate scan, and duplicate apply run from catalog rows without loading the full catalog document, keeping the full-library, enabled-source, and explicit-path scan rules.
- Duplicate groups use only ready fingerprints. Pending, failed, stale, and a missing status stay out.

### M10i10 - Catalog Stats and Item-State Reads

- Library stats became SQL aggregates with the same global and per-source figures, and item-state reads return only the requested paths, neither loading the full catalog document.
- WebUI resync stopped posting an item-state read with an empty path list and discarding the answer.
- The loudness baseline stayed on the desktop's full-catalog download until that download went.

## 2026-09-27

### M10i9 - Random Selection from the Catalog Query

- Random selection loads its eligible set through the library list query's filter instead of a full-catalog cache rebuilt on every catalog revision, with the same weighting. Direct play and media lookup read only that item and its source.
- Eligibility stays on the server, with no client replica.
- The developer's manual check passed: a random draw on a large library right after a playback came back at once.

### M10i8 - Favorite, Blacklist, and Playback Row Updates

- Favorite, blacklist, record-playback, and clear-stats became catalog row updates, so they don't stall on a full-catalog load. Favorite and blacklist stay mutually exclusive, and clear-stats without a path list clears every played item.
- The WebUI service worker stopped proxying API calls and the event stream, so Firefox can reload the page.
- The developer's manual check on a large library passed: favorite, blacklist, a play, and clear-stats for a selection, with browse not stalling and the other client updating. Clear-all wasn't run on the real library.

### M10i7 - Responsive Tag Apply

- Tag-editor reads and writes and auto-tag apply became catalog row updates, so a save doesn't load the full library.
- Both clients close the tag editor on Save and show the new tags on the current file and loaded tiles at once, with the request running in the background. The local change is the same delta the server applies, not a second catalog.
- A failed save puts back only that save's tags and keeps tags that arrived meanwhile.
- The save's own echoed event is skipped. When a tag filter can change which files show, a rename or delete updates the live filter and cached presets first, then reloads the loaded window once.
- The WebUI sends only pending edits and uses the catalog the mutation returns instead of fetching the model again.
- No manual check was run, either of a save on a large library or of a forced failure.

## 2026-09-26

### M10i6 - WebUI Library Query Cutover

- The WebUI library overlay browses through the server list query, as the desktop did, instead of filtering a full in-memory projection, and loads its first window after connect even before the overlay opens.
- The loaded window is kept across hide and show, with no query and the scroll position kept, and favorite, blacklist, playback, tag, and resync updates keep it current while hidden.
- Choosing None in the header preset list restores the default filter and stays on None until the filter changes, even when a saved preset has the same filter. A filter matching neither shows a starred base, and the desktop got the same, kept across restarts.
- Scoped auto-tag scans stopped fetching the full catalog to build a path list.
- No manual check was run in the browser of instant hide and show, fill-on-scroll, or browse parity with the desktop.

## 2026-09-25

### M10i5 - Desktop Library Query Cutover

- The desktop library grid browses through `POST /api/library/query` with fill-on-scroll instead of filtering a full local replica, and treats the last loaded row as provisional until the query is exhausted.
- Favorite, blacklist, playback, and tag events patch a loaded tile when they can't change membership or order, and otherwise reload the loaded window, keeping the scroll position.
- The startup full-catalog snapshot stayed for readers outside browse, such as header counts and now-playing tags, until its own removal.
- Shift-click range selection covers loaded items only, and the scrollbar can't jump to the middle without loading what comes before.
- Server shutdown cancels a running refresh without recording a failure or a completion, and a forced rescan stays pending if shutdown cancels its stage.
- The developer's manual check on a large library passed: fill-on-scroll, filter, search, sort, and in-place favorite updates, before the membership reload rules were added.

## 2026-09-24

### M10i4 - Library List Query API

- Added a server library list query, `POST /api/library/query`, paging the SQLite catalog in the desktop library panel's order: enabled sources, then a filename and relative-path search, then the filter, then the sort. Missing files stay in the result.
- Pages return `totalCount` and `searchBaselineCount`, so clients keep "Showing N of M", and thumbnail layout fields for that page only, without checking thumbnail files for the whole catalog.
- Search is an accent-sensitive invariant-lowercase substring match, and name sort uses `OrdinalIgnoreCase`, as the desktop did. Ties break by filename, then item id ascending even under a descending sort, so offset pages don't skip or repeat rows.
- The full-catalog projection stayed until both clients cut over, and export and import stayed disabled, a gap accepted since the store and query series shipped as one release.

### M10i3 - SQLite Library Catalog Cutover

- `library.db` became the live library store: startup opens it, migrating `library.json` when it's missing, and stops when the database is refused. Every live reader and writer moved to row updates in transactions instead of rewriting the whole document.
- Playback's catalog cache is invalidated by the catalog revision instead of `library.json`'s write time.
- A leftover `library.json` is never read, written, exported, or backed up after migration, so library export, import, and catalog backups were disabled with a message until their own cutover rather than copying a stale snapshot.
- Auto-tag scan scope became the server's: with no path list, it scans enabled sources only.
- `GET /api/library/projection` kept its JSON shape, read from SQLite, so both clients kept working unchanged.

### M10i2 - SQLite Library Catalog Session

- Added a Core catalog session whose writes are row updates, each on its own connection with WAL and a short busy timeout, since a shared connection isn't safe across the refresh pipeline and request threads. The running server still used `library.json`.
- Each commit raises a `catalog_meta` revision, so the cutover could drop playback's file-timestamp cache.
- Adding a tag to an item inserts a missing catalog tag as Uncategorized without changing an existing one, an upsert never renames, and a rename or sync that collapses two names keeps the earlier category unless it's Uncategorized.
- `loudnessError` joined the schema version 1 item columns rather than starting a second schema version.
- The session builds the current library document from SQLite, with integer enums and `hh:mm:ss` durations, which both clients already parsed.

### M10i1 - SQLite Library Catalog Store

- Added a SQLite catalog, `library.db` beside `library.json`, versioned by `user_version` and in WAL mode, with a migration from `library.json`. The running server didn't open it yet.
- Paths, file names, and tag names got invariant-lowercase fold columns for search and matching, but name sort doesn't use them. Thumbnails, presets, and settings stayed in their files, and `fingerprintIndex` wasn't stored.
- The migration writes a temporary file, commits and syncs it, publishes it by rename, syncs the folder, and only then renames `library.json` to `library.json.migrated`, so a crash leaves either the JSON or a healthy database.
- A partial, unversioned, or corrupt database is quarantined without consuming `library.json`. With only `library.json.migrated` left, the open refuses rather than creating an empty catalog, and a locked database fails within about a second and stays in place.
- The importer matched the server's loader: it skips a source without an id or root path and an item without a path, forces Uncategorized, and keeps the last tag when names collide ignoring case.

## 2026-06-14

### M10h - WebUI Library Click-to-Play and Responsive Sign-off

- Clicking a WebUI library tile, or pressing Enter or Space on it, plays it through `POST /api/play/{itemId}` and closes the overlay, and the client skips its own `record-playback`, since the server records the play. Errors map to messages with no local fallback selection.
- Finished the library browser's responsive and theme polish: tile focus and active styles, the sort cluster wrapping on phones, and Escape closing the overlay.
- The developer's manual check passed: tile play with no duplicate play record, the error messages, the keyboard, desktop and mobile widths, both themes, cross-client playback updates, and fullscreen.
- Offline library browsing and advanced library actions were left for later.

### M10g - WebUI Library SSE State Sync

- The open WebUI library overlay patches favorite, blacklist, and play stats on its in-memory projection from existing events, re-browses when a play can change the sort or filter, and refetches on `resyncRequired`. It still refetched on every open.
- Live updates keep the scroll position, and a play under Duration sort doesn't re-sort, since it can't change a duration.
- WebUI and desktop tile hover opacity aligned at 0.79.
- Left out: new event types, a refetch when a refresh completes, which the desktop did, and merging the WebUI's two event stream implementations.
- The developer's manual cross-client check passed: favorite and blacklist on visible and scrolled-off tiles, play count and last played re-sorts, a resync, and playback continuing with the overlay open.

## 2026-06-13

### M10f - WebUI Virtual Thumbnail Grid

- Replaced the library overlay's interim filename list with a row-virtualized justified thumbnail grid, so the tiles mounted stay bounded by the viewport rather than the library's size.
- The WebUI ported Core's `LibraryGridLayout`, with parity tests for aspect ratios and row packing, using the full scrollport width without Avalonia's 8 px right gutter.
- Tile chrome matched the desktop's as closely as the browser allows: square edges, the filename bar, the favorite and blacklist badge pill, and a placeholder for a missing thumbnail. Play-count badges were left out.
- Multi-select, the selection overlay, the bulk menu, and click-to-play were left to later WebUI library work, which may differ from the desktop to suit touch.
- The developer's manual check passed: scrolling a large library, thumbnails from the API, mixed-aspect reflow, both themes, side-by-side parity with the desktop grid, and the toolbar at mobile and desktop widths.

### M10e2 - API-Backed Library Thumbnail Metadata and Desktop Grid Cutover

- `GET /api/library/projection` items gained `hasThumbnail`, `thumbnailWidth`, and `thumbnailHeight`, added at serve time from the server's thumbnail index rather than stored in `library.json`.
- The justified-row grid layout moved into Core with golden-vector tests, so the WebUI could match it.
- The desktop grid takes thumbnails only through that metadata and `GET /api/thumbnail/{itemId}`, no longer reading the local `thumbnails/` folder, and new thumbnails show after a refresh without a restart.
- The developer's manual check on the Linux desktop passed: the grid looked and behaved as before, thumbnails loaded from the API after a refresh, and resizing reflowed as before.

### M10e - WebUI Library Projection Search and Sort

- The WebUI library overlay gained an in-memory projection model narrowed by the active playback filter, matching the desktop's display filter, free-text search over file name and relative path, and the desktop's five sorts with its defaults.
- Results showed as an interim filename list. Search and sort persist across close and reopen and re-browse in memory without a refetch, while the projection still refetched on every open.
- Server-side search was left out unless the projection's size proved untenable after virtual scrolling.
- The developer's manual check passed: filter narrowing, search and sort without a refetch, re-browse on filter Apply with the overlay open, persistence across reopen, fullscreen, and both themes.

### M10d - WebUI Library Overlay Shell

- The WebUI gained a Library control left of Filter, opening a full-screen overlay inside the player stage, built like the filter and tag dialogs, that fetches the library projection on every open with loading, empty, and error states. Playback continues while it's open.
- Its content stayed a summary, to check the shell before grid, search, and sort work.
- The developer's manual check on the Linux desktop in the dark theme passed: open and close, a refetch on reopen, and native fullscreen. The light theme wasn't re-tested, since it uses the same overlay pattern as the filter and tag dialogs.

### M10c - Desktop Grid-Only Library Panel Cleanup

- The desktop library panel became grid-only: the list view, the grid and list toggle, and list scroll restore went, and `LibraryGridViewEnabled` stopped being saved.
- Added a Date added sort from `lastWriteTimeUtc`, defaulting to newest first, with no contract change, since the projection already carried it.
- Duplicate detection stayed in the desktop until Operator Source Management.
- The developer's manual check on the Linux desktop passed: grid only, Date added in both directions, play from the grid, multi-select with the bulk menu, and a settings file saved with list view opening the grid.

### M10b - Desktop Click-to-Play API Cutover

- Desktop library activation plays through `POST /api/play/{itemId}` instead of choosing the media locally, with LibVLC still rendering on the desktop, and skips its own `record-playback`, since the server records the play. Errors map to desktop messages with no path-first fallback.
- Fixed along the way: Force API playback on Linux, by resolving `/api/media/...` against the core base URL, Force API photo playback, and spurious favorite and blacklist status messages on play.
- Other entry points, such as favorites, blacklist, recently played, and the timeline, stayed on path play with `record-playback`.
- The developer's manual check on the Linux desktop passed: grid and list click-to-play for videos and photos with Force API playback, no spurious status messages, and random playback and the timeline unchanged.

## 2026-04-26

### M10a - Server-Authoritative Play Endpoint Foundation

- Added `POST /api/play/{itemId}`, a server-owned way for any client to play a specific library item by its persisted id. It returns the same `RandomResponse` as random playback and records the play with the same event as `record-playback`.
- Failures carry a machine-readable `code` on `ErrorResponse`: 404 for an unknown id or missing media, 409 for a disabled source, and 415 for an unsupported extension. Direct play doesn't refuse blacklisted items.
- Playable extensions come from one allowlist shared with library import, and items' source enabled state was fixed for a catalog that marks its sources disabled.
- Playback sessions, direct streaming, transcoding, and resume were left to later playback work.

## 2026-04-13

### M9i - WebUI Auto Tag Parity

- The WebUI's tag overlay gained Edit Tags and Auto Tag tabs, built like the filter overlay's, so Auto Tag's scan, selection, and apply ran through the same API as the Desktop client's Auto Tag dialog.
- Both tabs share one header and footer: Save commits manual tag edits and Auto Tag selections together, in order (tag structure, then item tags, then `POST /api/autotag/apply`), and stops at the first failure.
- Close and Refresh ask to discard pending work from either tab, while switching tabs never asks, so work can span both tabs until Save.
- With Scan full library off, both clients scan only the items in enabled sources. The Desktop client stopped narrowing the scan by the current filter, tag filter, or library search.
- The WebUI keeps the Scan full library choice in `localStorage`. A server-owned preference was left for later, if wanted.
- The developer's spot check passed: Auto Tag in both clients with Scan full library on and off, a disabled source excluded while filters and search excluded nothing, and Save, Close, and Refresh with combined pending work.

### M9h - WebUI Filter Dialog Parity

- The WebUI's preset-only filtering became a full-screen filter overlay with General, Tags, and Presets tabs, matching the Desktop client's Filter Media dialog, opened from a `filter_alt` control left of the tag control. The quick preset combobox stayed where it was.
- Every new random pick sends either a `presetId` or the full serialized `filterState`, including with no named preset, so ad-hoc filters pick the same items as on the Desktop client.
- The server stores no active preset per session: the WebUI holds the active preset's name and filter locally and resolves it with `POST /api/presets/match`.
- The preset list refetches when the overlay opens, after each preset save, and on `resyncRequired`, so another client's changes can't leave it silently stale.
- Durations go in `filterState` as `HH:MM:SS`, with the Desktop client's text format and "no min / no max" checkboxes, so the server's `TimeSpan` parsing matches.
- Keyboard parity was best effort and not required, and left for a later polish pass.

## 2026-04-12

### M9g - Linux Release Readiness and Sign-off

- Ran the full Linux sign-off deferred by the earlier Linux milestones on CachyOS `linux-x64`: Release build and tests, WebUI verify, the web deploy smoke, portable and AppImage packaging, the packaged-server smoke, and the local install script under a throwaway `HOME`.
- The testing checklist's sign-off passed. Windows-only installer and packaging rows were waived, since the pass had no Windows desktop session, and the live GitHub install script waited for a tagged release.
- Windows tray status was reviewed rather than blocking the sign-off: any remaining Avalonia Win32 tray flakiness became a known follow-up.
- Fixed Linux login autostart: the server's content root became its own folder, and the autostart entry points at a stable path (the AppImage itself, not its temporary mount), so `appsettings` and `wwwroot` resolve at login.
- Moved to Avalonia 12 and dropped Avalonia.Diagnostics, which had no 12.x release, and bumped Tmds.DBus.Protocol for a security advisory.
- The Desktop client was left unusable at runtime until LibVLCSharp ships an Avalonia 12 compatible `LibVLCSharp.Avalonia`.

## 2026-03-29

### M9f - WebUI UX/UI Polish

- The WebUI's refresh status line matched the Desktop client's, including the compact `Core refresh complete | Source | Duration | Loudness | Thumbnails` summary.
- The WebUI follows the device's light or dark theme at runtime, with tag editor surfaces matching the Desktop client's in both, and tag chips keeping white text and icons with drop shadows.
- Moving a tag category up or down started counting as a change, so Apply enabled and saved the new order.
- A mute control replaced Edit Tags at the bottom center, shown for videos only, and Edit Tags moved to the top right beside Favorite. Shadows went on the controls only, never darkening the whole media area.
- The pairing strip stayed hidden until an API call got a 401, and hid again once `/api/version` succeeded, so a server with auth off or an existing session never asked for a token.
- Remembering mute in `localStorage` was left as optional later work.

## 2026-03-28

### M9e - Cross-Platform Library Migration

- The Desktop client gained Export Library and Import Library, moving a library between installs, Windows and Linux in either direction, as one zip with the library, settings, presets, and a manifest of the source OS, version, and source folders.
- Import lists each source folder from the manifest to remap to a folder on this system or skip, and a skipped source loads as missing, as missing sources already did.
- Paths are stored as-is at export and remapped in memory at import, so the library's data model didn't change.
- Thumbnails and backups are optional in the export and off by default, keeping the zip small, since thumbnails regenerate.
- A first version did the export and import through server routes, `POST /api/library/export` and `/import`. It was replaced in the same milestone by local disk work in the Desktop client, through a new `ReelRoulette.LibraryArchive` library, with the server routes, capability, and contract removed.
- Import asks for confirmation that the server is stopped, and again before overwriting an existing library.

### M9d - CI Linux Distribution Gates

- Added `package-linux.yml` as a peer of `package-windows.yml`, building the Linux portable and AppImage packages for the server and Desktop client, keeping them as run artifacts, and uploading them to the GitHub release on a tag.
- A headless smoke checks the packaged server's `/health`, `/api/version`, `/control/status`, and `/operator`, with the display and D-Bus session variables unset, so CI never depends on a desktop session.
- Tray checks were left out of CI, since runners without a status notifier would make it flaky.
- The full manual and packaged-artifact matrix stayed with Linux Release Readiness and Sign-off.

### M9c - Linux Installation UX

- Added AppImages for the server and Desktop client, built from the portable tarballs, with an embedded desktop entry and icon and a `--install` option for menu registration.
- Added `install-linux-from-github.sh`, which fetches the latest release (the AppImage, or the tarball as a fallback), installs it for the current user without `sudo`, and registers it in the application menu.
- Native prerequisites, ffmpeg and LibVLC, stayed unbundled and are listed in the AppImage's `--help`.
- `full-release.ps1` built the AppImages on Linux after the portable packages.
- The full smoke matrix stayed with Linux Release Readiness and Sign-off.

## 2026-03-27

### M9b - Linux Packaging (Server + Desktop)

- Added portable Linux packages for the server, with the WebUI's assets, and the Desktop client: self-contained `linux-x64` tarballs, so the target needs no .NET install.
- Symbols are stripped, with no `.pdb` files, and each package carries a launcher script and a README naming the unbundled prerequisites, ffmpeg and LibVLC.
- `full-release.ps1` ran the Linux packaging on Linux and kept the Inno steps for Windows, and every script under `tools/scripts/` got its executable bit in git.
- The full packaged smoke matrix stayed with Linux Release Readiness and Sign-off, and AppImages, the install script, and menu registration went to Linux Installation UX.

### M9a - Avalonia Server Tray + Linux Runtime Baseline

- Replaced the server's Windows-only WinForms tray with an Avalonia tray on Windows and Linux, keeping its actions, and with a deterministic headless fallback when there's no display or status notifier.
- Launch Server on Startup works on Linux through an XDG autostart entry, beside the Windows registry entry.
- Renamed the Windows client to the cross-platform Desktop client, `src/clients/windows` to `src/clients/desktop`, across the solution, scripts, and docs, and moved the repo to .NET 10.
- Consolidated `tools/scripts` to PowerShell only, removing the `.sh` copies, so Linux needs PowerShell Core.
- Added a fingerprint scan stage to the refresh, with a setting for its parallelism, and the Desktop grid loads thumbnails as the visible window changes instead of rebuilding the library.
- The developer's informal smoke check passed: the server and Desktop client ran their core workflows on a Linux desktop. The full cross-platform matrix went to Linux Release Readiness and Sign-off.

## 2026-03-19

### M8i - Desktop App UX/UI Polish

- The Desktop client's duplicates dialog shows each file's thumbnail above its row, from the server's thumbnail route, for a quick visual check before deleting.
- Each duplicate group can be kept whole or narrowed to one file, with a saved default of Keep All, and Select Best kept as the older behavior. Confirmation shows the groups and files affected and is skipped when nothing is deleted.
- Tag editor and filter Tags surfaces share theme-aware styles in light and dark, with chips keeping white text and icons and WebUI-like shadows, while the filter's chips keep only add and remove.
- The refresh completion line became the compact `Core refresh complete | Source | Duration | Loudness | Thumbnails` summary.
- No spot check, since the light and dark screenshots and pass/fail notes were left for the next validation run.

## 2026-03-16

### M8h - Tray Theme Parity and Material Symbols Icon Standardization

- The Windows tray menu follows the system's light or dark theme at runtime, with its actions unchanged.
- Desktop and WebUI icons moved to the Material Symbols font, through shared icon styles, so icons tint from the theme's colors.
- The emoji and text indicators in the Desktop main window and Manage Sources dialog stayed on purpose.
- Tray menu item icons were deferred until the theme work settled, and Linux tray theming stayed best effort.
- The library grid gained row-window virtualization with justified thumbnails, keeping its place on deep scrolls, and favorite and blacklist marks on thumbnails.
- The library panel's Respect filters toggle went: the panel always applies the active filter.

## 2026-03-11

### M8g - Windows ServerApp System Tray Baseline (Single Binary, No Console)

- The Windows server starts without a console window, as a `net9.0-windows` `WinExe`, and shows a tray icon from `assets/HI.ico` with Open Operator UI, Refresh Library, Restart Server, and Stop Server / Exit.
- A host UI abstraction let other systems keep running headless, so tray support there could come later without server changes.
- Tray teardown on restart and stop runs on the WinForms UI thread, so the process exits deterministically.
- Released as v0.10.0, with the Desktop installer and portable package launching `ReelRoulette.WindowsApp.exe`.
- Startup on login, notifications, and richer tray menus were left out.
- The developer's manual check passed: launching without a console, the shared icon, all four tray actions, and the tray in the packaged portable and installed builds.

## 2026-03-09

### M8f - Hardening, Packaging, and Release Readiness

- The operator page gained connected client and session details, a Server Logs workbench for `last.log`, and a Testing Suite whose fault simulations (version mismatch, reconnects, SSE resync, missing media) run only in Testing Mode and under the existing admin auth.
- Added Windows packaging for the server and Desktop client, as portable zips and Inno installers, a `full-release.ps1` release runner, and GitHub Actions for CI and Windows packaging.
- `docs/checklists/testing-checklist.md` became the repo-wide manual testing checklist, mapped to the Testing Suite's sections.
- Manual testing found reliability gaps, fixed in the milestone: duplicate and Auto Tag scans gave clear guidance when the API was down, and the Desktop client enforced version and capability checks.
- The Desktop client's locate and remove dialog for missing files went, keeping missing media the server's to handle.
- The checklist's remaining untested items were accepted as passed or deferred (the developer's).
- Tag editor apply latency and WebUI refresh status detail went to the UX/UI polish milestones.

## 2026-03-08

### M8e - WebUI and Mobile Thin-Client Contract Standardization

- Set one identity and reconnect contract for every client: a persistent per-device `clientId`, an optional per-run `sessionId`, and SSE reconnects that replay missed revisions or refetch state.
- The Desktop client and WebUI send both on random, playback, requery, and SSE calls, and the WebUI requires the `identity.sessionId` capability.
- Playback session contracts were left to Playback Session Contracts and Capability Surface.

### M8d - Desktop Playback Policy Compromise (Local-First with API Fallback)

- The Desktop client plays a file locally when it can read its path, such as from a NAS share, and streams it from the server otherwise, keeping local playback fast while the server stays in charge.
- `ForceApiPlayback`, off by default and saved in `desktop-settings.json`, always streams from the server, so API-only playback could be forced while testing the playback session work.
- Playing from the library panel resolves the item's server identity first, so playback stats stay the server's, and an item it can't map fails with guidance rather than playing something else.
- The Desktop client still reads and writes only its own settings, reading local media only to play it.

## 2026-03-07

### M8c - Desktop Client Thin-Client Cutover

- The Desktop client became a strict client of the server: it stopped starting or supervising the server, defaulted to `http://localhost:51234`, and shows connect guidance with retries when the server is down.
- Folder import, duplicate scan and apply, Auto Tag scan and apply, and clearing playback stats moved to server routes, so every client can use the same logic.
- The Desktop client writes only `desktop-settings.json`, and its local library fallback went, so state needs a reachable server.
- The server took over `last.log`, clearing it at startup, and clients send their entries through `POST /api/logs/client`.

### M8b - Control-Plane UI + API for Runtime Operations

- Added `/control/*` routes for status, settings, pairing, restart, and stop, kept apart from the media and client API.
- Control access is always allowed from localhost on the shared listener, and from the LAN only when enabled in the runtime settings, with an optional admin token.
- Applying settings returns whether they were accepted and whether a restart is needed, with errors.
- The operator page became a responsive dark layout with runtime status, lifecycle controls, API traffic panels, and connected clients.
- Fixed the server's mDNS `.local` advertising for the LAN WebUI, and made restart and stop single-flight so they couldn't leave two server processes. This took on the runtime stabilization left from Controlled Cutover and Legacy Bridge Retirement.

## 2026-03-06

### M8a - ReelRoulette Server App Consolidation (Single Process, Single Origin)

- Added `ReelRoulette.ServerApp`, one process serving the API, SSE, media, the WebUI, and the operator page on one origin and port, so the WebUI needs no CORS.
- The separate WebHost process and its manifest-based version switching left the runtime path, and the server serves the current web assets directly.
- Turning the WebUI off makes its routes answer 404 after a restart, while the API, SSE, media, and operator page stay up.
- Applying runtime settings saves them, and a separate restart applies them, with the operator page showing the next URL.
- The default port stayed `51234`, and `/api/capabilities` was added for clients and diagnostics.

### M7e - Contract Compatibility and Final M7 Verification Gate

- The WebUI generates its TypeScript types from `shared/api/openapi.yaml`, with the generated file committed, and its verify fails when they go stale.
- `/api/version` reports the minimum compatible and supported API versions and capabilities, and the WebUI refuses an unsupported server before starting, allowing the current and previous API versions.

### M7d - Controlled Cutover and Legacy Bridge Retirement

- Moved the web remote's experience into `ReelRoulette.WebUI`, matching its main media page, controls, and tag editor, on direct API and SSE paths through the independent WebHost.
- The cutover ran in two phases behind time-bounded flags, and removal waited on gates: automated checks, the developer's manual parity check, and the developer's approval.
- The developer ran the manual parity checklist and approved removing the legacy bridge (the developer's), and the embedded `source/WebRemote` stack and its bridge contracts went.
- The server took over preset, filter, and random selection for both clients, and the old filter session behavior went.
- The Desktop client's web settings drive the server's web runtime settings through the API, with the WebHost serving a host-aware runtime config for localhost, `*.local`, and LAN addresses, with mDNS and a CORS allowlist following those settings.
- Runtime stabilization issues, such as reopening settings and orphaned processes on shutdown, went to Control-Plane UI + API for Runtime Operations.

## 2026-03-04

### M7c - Zero-Restart Web Deployment, Caching, and Rollback

- Added `ReelRoulette.WebHost`, serving immutable versioned web bundles, so a web release needed no Desktop client or server restart.
- Activation and rollback switch an `active-manifest.json` pointer atomically, through publish, activate, and rollback scripts.
- `index.html` and the runtime config are served `no-store`, and hashed assets as immutable, so clients pick up a new shell at once while keeping cached assets.
- A smoke script publishes two versions, switches between them without restarting the host, checks the cache headers, and rolls back.

### M7b - Direct Web-to-Core Auth and SSE Reliability

- The WebUI pairs with a token once and then authenticates with an HTTP-only, `SameSite=Lax` session cookie on the API and SSE, talking to the server directly rather than through the Desktop client.
- SSE reconnects send `Last-Event-ID` and replay missed events, refetching state when the replay has a gap.
- The WebUI's status line shows refresh progress straight from the server's `refreshStatusChanged` events and status route.
- CORS and cookie policies became configurable, with a matrix for localhost, LAN with a dev certificate, and production.

### M7a - Web Client Foundation and Independent Host Bootstrap

- Set up `ReelRoulette.WebUI` as a Vite and TypeScript project that builds and runs without the Desktop client.
- The WebUI reads its API and SSE addresses from a runtime config at startup, never from build-time constants, and shows a startup failure when the config is invalid.

## 2026-03-03

### M6b - Feature Alignment Through API (Grid/Thumbnails + Unified Refresh Pipeline)

- The server took over the refresh: one staged run of source refresh, duration scan, loudness scan, and thumbnail generation, for both manual and automatic runs.
- The loudness stage scans only new and unscanned files, and the standalone duration and loudness actions went.
- Only one refresh runs at a time, with `409` for an overlapping start, and a manual refresh resets the automatic interval.
- Auto refresh stays on by default, every 15 minutes, and its idle-only settings went.
- The Desktop client gained a saved list/grid toggle and a justified grid of aspect-preserving thumbnails, generated for photos and videos and stored under `%LOCALAPPDATA%\ReelRoulette\thumbnails` with cache limits.
- Refresh status for the WebUI waited for Direct Web-to-Core Auth and SSE Reliability.

## 2026-03-02

### M6a - Feature Alignment Through API (Web Tag Editing)

- The Desktop client and web remote share one tag editor flow through `/api/tag-editor/*`, with the server as the only writer and SSE keeping both in sync.
- Edits are staged until Apply, and the Desktop client's staged edits stopped touching the live library objects.
- The Desktop client's Manage Tags dialog went, leaving the item tags dialog as its one tag editor, which also opens with no items selected.
- Deleting a category moves its tags to a fixed `uncategorized` category, which is hidden while empty, and duplicate category names are refused.

### M5 - Desktop as API Client (State Flows)

- The Desktop client's favorites, blacklist, playback stats, random selection, and filter session went through the server's API, with SSE keeping its view in sync.
- Its local fallback for those flows went, so changes need a reachable server, with a clear message otherwise, and it tries to start the server at launch.
- The server refuses an item being both a favorite and blacklisted.
- Media playback itself stayed local in the Desktop client.

## 2026-03-01

### M4 - Worker Runtime (Headless Host)

- Added `ReelRoulette.Worker`, a console host running the server's API, SSE, and background jobs without the Desktop client, with health and graceful shutdown. Packaging it as a service was deferred.
- Added pairing and auth: auth can be required, localhost can be trusted for development, and LAN clients pair for a token or cookie.
- The Desktop client detects a missing server and offers Start Core Runtime, or starts it itself.
- `run-core.ps1` and `run-core.sh` launch the worker.

### M3 - Server API Skeleton + Contract First

- Made the API the main boundary: `shared/api/openapi.yaml` defines the first query and command routes, served by thin handlers in `ReelRoulette.Server`.
- SSE events carry a fixed envelope of `revision`, `eventType`, timestamp, and payload.
- A reconnect sends `Last-Event-ID` to replay from bounded history, gets `resyncRequired` when the gap is too old, and refetches state through `POST /api/library-states`.
- The Desktop client called `/api/version` locally to prove the seam.

### M2 - Storage and State Service Layer

- Moved library and settings persistence behind Core storage and state services with atomic writes, keeping the existing `library.json` and `settings.json` formats.
- `dotnet test` became the main gate, on xUnit, and the `ReelRoulette.Core.SystemChecks` console harness runs the same shared checks with verbose and performance options.

### M1 - Core Domain Extraction (Pure Library)

- Moved randomization, filter evaluation, tag and preset changes, and fingerprint helpers out of the desktop client's code-behind into `ReelRoulette.Core`, with no Avalonia references.
- The desktop client called them through adapters, with its behavior unchanged.

### M0 - Repo and Solution Foundation

- Set up the target layout, `src/core`, `src/clients`, `shared`, `docs`, and `tools`, with stub projects for Core, Server, Worker, the Windows client, and the WebUI, without changing how the app ran.
- Added the first architecture, API, and dev setup docs, describing the current and target architecture.

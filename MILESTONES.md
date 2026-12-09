# ReelRoulette Milestones

Planned work, release by release, with each milestone's scope, acceptance criteria, and evidence. Its format and upkeep rules are in the tracker skill.

## v0.17.0 — Playback Sessions

Let the server choose direct, remux, or transcode playback per session, and keep playback history and stream health with it.

### M15a - Seamless Reloads with Stop and Clear Selection

- **Status**: ⏳ Planned
- **Goal**: A reload, the page's own for a new build or one the user starts, picks up where the page was, and stopping playback and clearing Selected file get controls of their own rather than a reload.
- **Design**: A reload picks up where the page was, An open page follows the server's build, Stop ends playback, and Selected file is the Library's selection.

#### Decisions

- The page keeps its place for a reload in the tab's `sessionStorage`, so a reload in the same tab or app window picks up where it was, while a new tab or a fresh start of the installed app starts as before.
- Reopening keeps its own place, saved as the page goes, so it needs neither Resume Position and Play Recording nor its resume settings, and it reopens at the exact place.
- Stop puts the player back as a fresh page has it and clears what a reload would reopen, so a reload after a stop opens empty.
- The Info tab's Current file card offers Stop, and its Selected file card offers Clear selection, each an icon button left of the card's Edit, disabled when it doesn't apply, with Nothing playing or Nothing selected as its tooltip.
- Nothing here changes the API: Stop needs no request, and reopening uses the play request the player's recovery uses.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Stop | ⏳ Planned | Stop in the playing item's menus and Current file's card, which puts the player back as a fresh page has it. |
| Selection | ⏳ Planned | Selected file shows the Library tab's selection, and its card offers Clear selection. |
| Reopen | ⏳ Planned | A reload reopens the item that was playing, at its place, and the admin section. |
| Self-reload | ⏳ Planned | A page reloads itself for a new build once a reload would lose nothing. |

#### Stop slice

**Scope**

- The player's menu offers Stop, as its own group at the top, and so does the now-playing line's menu (`src/playback/playingItemMenus.ts`).
- The Info tab's Current file card offers a Stop icon button left of its Edit, disabled while nothing plays, with Nothing playing as its tooltip (`src/ui/InfoTab.tsx`).
- Stop, from any of them, asks Discard changes? first while Current file's editor holds changes.
- Stop unloads the playing item as a new play unloads the last one, without holding Loading… or recording a play, and empties the Next and Previous history (`src/playback/player.ts`, `src/state/appStore.ts`).
- So the player shows Tap to play…, the now-playing line hides, and the Info tab's Current file says nothing is playing.
- A random pick or history step still waiting when Stop is chosen plays nothing.
- After a stop, Play, a tap on the player, and Next pick at random, as on a fresh page.
- `CONTEXT.md`, `docs/domain-inventory.md`, and `README.md` describe Stop.

**Traps**

- No code path clears the player: nothing sets `store.current` to null, and only `beginAttempt` in `src/playback/player.ts` touches the empty state, to hide it.
- `beginAttempt` holds the whole unload of the last item, but it also holds Loading… and records the play, so Stop needs the unload apart from it.
- The store writes `current`, `history`, and `historyIndex` only through `appendHistory`, `insertHistory`, and `stepHistory` (`src/state/appStore.ts`), and a `historyIndex` of -1 means nothing has played.
- A pick's or history step's answer plays when it arrives unless `isStale` or the pick's `userPlays` check drops it, and Loading…'s media and pick holds must be released.
- Ambient mode, the library tile's playing mark, the favorite and blacklist flags, the rating popover, the playing item's menus, loudness normalization, the Tags tab, and the Info tab follow `store.current`, and their code handles null (inferred).
- Fullscreen and Enhanced audio's stage don't follow `store.current`, so a stop leaves them as they are.
- With nothing playing, the player's menu doesn't open and the now-playing line's `nameGroups` is null, so the menus offer Stop only while something plays.
- Current file's and Selected file's heading rows are one component, `SectionHead` in `src/ui/InfoTab.tsx`, holding one button, Edit (`#info-edit-current-btn` and `#info-edit-selected-btn`, `.icon-btn icon-btn-small`), whose title is its disabled reason while it's disabled.
- With nothing playing, Current file shows "Nothing is playing yet." and its Edit is disabled with `NOTHING_TO_EDIT_REASON`.
- `mayLeave` in `src/info/infoTab.ts` asks Discard changes? before an Info tab editor holding changes leaves what it edits.
- The server doesn't know what a device plays: `POST /api/record-playback` only counts a play, so Stop sends no request.

**Acceptance**

- Stop puts the player back to Tap to play…, with no item, history, timers, loop markers, or Loading…, in player screen tests.
- A pick or history step answered after Stop plays nothing, in player screen tests.
- The player's and the now-playing line's menus offer Stop while something plays, in player and header screen tests.
- Current file's Stop stops what plays, and is disabled with its reason while nothing plays, in info screen tests.
- Stop asks Discard changes? first while Current file's editor holds changes, and stops nothing when the user keeps them, in info screen tests.
- After Stop, Current file says nothing is playing and the now-playing line hides, in info and header screen tests.
- After Stop, Play picks at random, in player screen tests.
- `npm run verify` passes.
- Spot check: Stop a video from the player's menu, and another from Current file's Stop.

#### Selection slice

**Scope**

- Selected file shows the Library tab's selection while it holds items, following it as it changes, with or without Show info, and shows nothing once it ends (`src/info/infoTab.ts`).
- Show info and Edit metadata… on a tile make that tile the Library's selection, so the card and the Library agree (`src/library/library.ts`).
- Selected file's card offers Clear selection, an icon button with the Library's `deselect` icon left of its Edit, which clears the Library's selection and so the card, and is disabled while nothing is selected, with Nothing selected as its tooltip (`src/ui/InfoTab.tsx`).
- It asks Discard changes? first while the card's editor holds changes.
- `CONTEXT.md` and `docs/domain-inventory.md` describe it.

**Traps**

- Selected file is the Info tab's own `selected` signal in `src/info/infoTab.ts`, set only by Show info and Edit metadata…, from a tile's menu or the Selection actions menu (`src/library/library.ts`).
- Show info on one tile shows a copy of that item that never follows the selection, and Show info on the selection follows it only while selecting lasts, then keeps its last items (`live: false`).
- The card clears only on a profile switch or once its one item has left the library: the Info tab has no clear.
- The Library's Clear selection, in its selection bar (`src/ui/LibraryOverlay.tsx`), is an `.icon-btn` with the `deselect` icon and the title Clear selection, and calls `selection.clear`.
- A new search or filter, a profile switch, and Delete files on the selection also end the Library's selection.
- A followed selection follows whether or not the Info tab shows, but its summary loads only while it shows (`load` returns early when it's closed).
- The card's heading row is `SectionHead` in `src/ui/InfoTab.tsx`, which Current file's shares, and to which the Stop slice adds Stop.
- Leaving the card's editor already asks first through `mayLeave` in `src/info/infoTab.ts`.

**Acceptance**

- Selecting tiles shows them in Selected file, following each change, and ending the selection empties it, in info screen tests.
- Show info and Edit metadata… on a tile make it the Library's selection, in library and info screen tests.
- Clear selection in the card clears the Library's selection and the card, asking Discard changes? first while the card's editor holds changes, in info screen tests.
- Clear selection is disabled with its reason while nothing is selected, in info screen tests.
- `npm run verify` passes.
- Spot check: with the Library and Info tabs in different panels, select a few tiles and clear them from the card.

#### Reopen slice

**Scope**

- As the page goes (`pagehide`), and before it reloads itself, it keeps in the tab's `sessionStorage` the playing item, its place, and whether it played, and whether the admin section is open, and on which page.
- On start, once the server is ready and the profile's values have loaded, the page reopens that item at its place through a play request that counts no play, playing on when it played and the browser allows it, or else paused there until a tap (`src/playback/player.ts`).
- The reopened item starts the Next and Previous history.
- An item that can't be reopened, such as one gone from the library, leaves the player empty, with a `last.log` line and no notice.
- The admin section opens again, on the page it showed, once the page has started, asking for the control token as opening it does when the server needs one (`src/admin/admin.ts`).
- `CONTEXT.md`, `docs/domain-inventory.md`, `docs/architecture.md`, and `README.md` describe what a reload keeps.

**Traps**

- The store's `current`, `history`, and `historyIndex`, and the admin section's `open` and `page`, live only in memory.
- The page keeps Loop, Autoplay, the volume, mute, the panel layout with its open panels, and the admin cards' layout in `localStorage` under `rr_device.`, so they come back on every load, unlike what this slice keeps.
- `sessionStorage` holds only the session id (`getSessionId` in `src/api/coreApi.ts`), through `browserStorage`, which gives null where the browser blocks it (`src/state/deviceStore.ts`).
- The player's recovery already plays an item on from a position with a fresh media URL that counts no second play (`recover` and `playFreshUrl` in `src/playback/player.ts`, through `resumeAt`).
- A play request records a play unless it sends `recordPlayback: false`, until Resume Position and Play Recording moves play recording to `POST /api/record-playback` once media starts, so the reopen skips whichever records it.
- A history step waits for the profile's values before it plays (`playFresh`), as a reopen must.
- The player starts nothing on its own when the page loads: it doesn't listen for `serverReady`.
- Browsers may refuse to play a video with sound before the page's first tap, and `playRefused` in `src/playback/player.ts` already leaves such a video waiting for the user (inferred).
- Enhanced audio's stage starts only on a tap or key, since Web Audio needs one (`src/playback/audioStage.ts`), so a reopened video plays without it until then (inferred).
- Opening the admin section asks `GET /control/access` first and shows the control token prompt on a `401` (`src/api/controlAccess.ts`), and control sessions live in the server's memory, so after a server restart a device other than the server's machine is asked for the token again (inferred).
- `App` closes the admin section when it unmounts (`src/ui/App.tsx`), so reopening it waits until the page has mounted (inferred).

**Acceptance**

- A reload reopens the playing video at its place, playing or paused as it was, and a photo, counting no play, in player screen tests with a stand-in session storage.
- A reload after Stop, or with nothing playing, opens empty, in player screen tests.
- An item that can't be reopened leaves the player empty without a notice, in player screen tests.
- A reload reopens the admin section on the page it showed, and one with it closed doesn't, in admin screen tests.
- `npm run verify` passes.
- Spot check: reload the page mid-video, on the desktop and on the iPad.

#### Self-reload slice

**Scope**

- After the build check finds a different build, the page reloads itself through `reloadPage` once nothing holds it and Reconnecting… doesn't show, at once or as soon as the last thing holding it goes, such as on Apply, Discard changes, or a dialog closing (`src/state/appServices.ts`, `src/state/serverConnection.ts`).
- A video playing doesn't hold it, since the reload reopens it.
- One signal beside `unsaved` in `src/state/appServices.ts` says whether a reload would lose anything, gathering:
  - `anyUnsaved`, the tabs' unsaved changes;
  - text typed and not yet added or taken: the Tags tab's new tag name, the Filter, Settings, and Randomization tabs' new preset names, and a Settings or Randomization field holding text it refuses;
  - an open dialog or overlay, whatever it holds: the in-app dialogs, the Tags tab's tag and category dialogs, Edit Preset, the profile dialog, Edit Tags, the bulk Rate dialog, the control-token prompt, the admin section, Auto Tag, and Duplicate Review;
  - a write on its way: any write request the page has sent and not seen answered, Fetch from TMDB, a library import or restore, and an update download included, and a profile save queued behind another.
- The library's search text, selection, and scroll position don't hold it, since they're how the library is being viewed.
- While the page is held, the update notice shows as it does today, and its tap still asks Discard changes? first.
- One `last.log` line says the page reloads for the server's build.
- `CONTEXT.md` and `docs/domain-inventory.md` describe the reload, and `README.md`'s update notice bullet says the page reloads itself, and when the notice shows instead.

**Traps**

- The build check (`checkBuild` in `src/state/serverConnection.ts`) runs after each version check that reaches the server, and a version check runs on start, on each stream open, and on focus, `visibilitychange` to visible, `pageshow`, and `online`.
- So a new build is found as a restarted server comes back, while a desktop video often plays on after the player's recovery, and as an installed app returns to the foreground (inferred).
- `store.differentBuild` stays on while Reconnecting… shows: only `activeLastingStates` in `src/state/lastingStates.ts` hides the notice then, so the reload checks `store.reconnecting` itself, as it reloads.
- `reloadForUpdate` in `src/state/appServices.ts` asks Discard changes? only for `anyUnsaved`, which gathers the five tab flags in `UnsavedTabs` and nothing else.
- The Tags tab clears its changes before its save starts, so its `savePending` is false while the save is on its way, and `savesInFlight` in `src/tags/tagEditor.ts` is a plain count with no signal.
- Profile saves queue behind the one being sent, and only that one has `keepalive` (`src/state/profileSaves.ts`), so a reload drops the queued ones, and `settled()` there is a promise, not a signal.
- A count of requests in flight can find none in the moment between two queued profile saves (inferred).
- A field's `typed` in `src/validation/fieldValidation.ts` counts only valid text, so text a Settings or Randomization field refuses isn't an unsaved change there, while the Filter tab counts it.
- The Tags tab's new tag name and its tag and category dialogs are outside its `hasChanges` (`src/tags/tagEditor.ts`), and the preset tabs' new preset name and Edit Preset are outside `presetsChanged` (`src/presets/presetDrafts.ts`), which the Filter tab, through `src/filter/filterDialog.ts`, and the Settings and Randomization tabs, through `src/presets/valuesTab.ts`, share.
- The profile dialog's, the admin cards', and the import remap dialog's fields are component state (`src/ui/ProfileDialog.tsx`, `src/ui/AdminCards.tsx`, `src/ui/AdminLibraryCards.tsx`, `src/ui/ImportDialog.tsx`), so only the signals saying they're open can hold the reload.
- Fetch from TMDB is one `POST /api/library/tmdb-fetch`, whose handler passes the request's cancellation token to the fetch, so a reload cancels it partway (inferred).
- Client log lines go out as `POST`s without `keepalive` (`src/state/appApi.ts`, which sends `src/logging/log.ts`'s lines), so the reload's own line can be cut off unless the reload waits for it (inferred).
- `index.html` is served `no-store` (`WebUiStaticServing.cs`), and `public/sw.js` passes navigations to the network, so a reload loads the build the check found (inferred).
- Only a page already running a build with this slice reloads itself, so pages open on an older build keep showing only the notice, and the first update it acts on is the one after the release that ships it (inferred).

**Acceptance**

- With a different build found and nothing holding it, the page reloads, at once and while a video plays, in screen tests with the page harness's stand-in reload.
- Each hold in Scope keeps the page from reloading while the update notice shows, and the page reloads once it goes, in screen tests for each hold.
- The page doesn't reload while Reconnecting… shows, and reloads once the connection is back, in screen tests.
- The update notice's tap still asks Discard changes? while a tab holds unsaved changes, in the notifications screen tests.
- The reload's `last.log` line is sent before the page reloads, in screen tests.
- `npm run verify` passes.
- Spot check: with the branch's server running and a video playing, restarting the server on a rebuilt WebUI reloads the page and reopens the video.

#### Not included

- Keeping the library's search text, selection, and scroll position across a reload.
- Keeping the Next and Previous history across a reload.

### M15b - Event Contract Fixes

- **Status**: ⏳ Planned
- **Goal**: The event envelope's contract lists every event payload, and each payload's description names its publishers.

#### Scope

- The event envelope's `payload` `oneOf` lists every event payload, `ItemMetadataChangedPayload` included.
- `ItemMetadataChangedPayload`'s description names a TMDB fetch, a refresh's or Fetch from TMDB's, as one of its publishers, beside `POST /api/metadata` and `POST /api/bulk/metadata`.
- The WebUI types are regenerated.

#### Traps

- `ServerEventEnvelope.payload`'s `oneOf` in `shared/api/openapi.yaml` lists every `*Payload` schema but `ItemMetadataChangedPayload`, and no test compares the two.
- `ItemMetadataChangedPayload`'s description in `shared/api/openapi.yaml` names only `POST /api/metadata` and `POST /api/bulk/metadata`, while `TmdbMetadataService.cs` also publishes `itemMetadataChanged` for each movie a fetch changes, through `LibraryChangeEvents.PublishMetadataChanges`.
- `docs/api.md`'s eventing section already names TMDB's fetch as a publisher of `itemMetadataChanged`, so only OpenAPI's description lags.
- The WebUI maps each event type to its payload by hand in `src/types/serverContracts.ts` and drops the envelope's generated `payload` union, so the missing entry breaks no WebUI type.
- `OpenApiSpec` (`src/core/ReelRoulette.Core.Tests/OpenApiSpec.cs`) reads a schema's lines through a private `ReadSchemaLines`, and has no reader for a `oneOf`.
- Only event payload schemas end in `Payload`: `UnmappedPayloads` in `src/types/serverContracts.ts` fails the WebUI's typecheck for a `*Payload` schema no event names.

#### Acceptance

- Every `*Payload` schema in OpenAPI is in the event envelope's `payload` `oneOf`, in a Core.Tests contract test over the spec.
- `ItemMetadataChangedPayload`'s description names each of its publishers, checked by reading it.
- Generated WebUI types match OpenAPI, and `npm run verify:contracts` passes.

### M15c1 - Server Playback Decision Engine

- **Status**: ⏳ Planned
- **Goal**: Make the server the only place that chooses direct, remux, or transcode playback, through playback sessions.

#### Decisions

- Each video's probe result is kept in the catalog with its item, as only the fields a decision needs, which extends v0.17.0's one catalog upgrade step, which the release's first milestone to change the catalog adds.
- The refresh's durations stage becomes a general probe stage, since its one ffprobe call reads a video's streams and format as well as its duration.
- The stage is renamed as a probe stage through the server's code, the contract's stage name (`durationScan`) and its rescan setting (`forceRescanDuration`), the WebUI's words for it, and the docs, since a forced rescan now probes every video again.

#### Open questions

- The probe stage's words in the WebUI: its progress label in place of Scanning durations, the Library refresh card's Rescan durations on the next refresh, and the refresh summary's Durations rescanned and duration scan failures.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Decision | ⏳ Planned | A decision service that chooses the playback mode, delivery type, and reason from client hints and probe results kept in the catalog, which the refresh's probe stage fills. |
| Contract | ⏳ Planned | Playback-session create and read in OpenAPI, served from an in-memory session store, and the probe stage's names in the contract, with the generated WebUI types and the docs. |

#### Decision slice

**Scope**

- A playback-session decision service that decides from a video's stored probe result and the client's capability hints.
- Decision output: playback mode (`direct`, `remux`, `transcode`), delivery type (`progressive` or `hls-fmp4`), and a reason for troubleshooting.
- A session request that says direct playback failed decides `transcode`, never `remux`, whatever the probe metadata and client hints say, since a file the browser rejected has a container like one it plays.
- A decision is made for its request alone: nothing remembers that a file failed direct playback, so each play of it tries direct playback again before its transcode, which costs under a second.
- Each decision is logged through `ILogger` in a `ServerLogFields` scope, with `comp` and `op`, and the mode and reason in `data`, without file names or paths.
- A probe result keeps the format's name, bit rate, and duration, and each video and audio stream's codec, tag, profile, level, pixel format, size, bit depth, transfer, channels, and sample rate, never ffprobe's whole output.
- The catalog upgrade step adds the probe result's columns and fills none.
- The probe stage reads each video without a probe result, and a video whose file changed since its result was read counts as having none, so a refresh probes each new or changed video, and the first refresh after the upgrade probes every video once.
- The probe stage's one ffprobe call returns a video's streams and format, and the stage stores the duration from it as the durations stage did.
- Fixes the duration half of "A video replaced at the same path keeps its old duration and loudness": the probe stage probes a changed video again, and that call reads its duration. Its loudness and its thumbnail's frame stay as the issue says.
- A video without a probe result, such as one added or changed since the last refresh, is probed when it plays, and its result is stored.
- The server's code and tests take the probe stage's name, such as `RunDurationStageAsync` in `RefreshPipelineService.cs`, apart from the contract's names, which the Contract slice renames.
- `docs/architecture.md` and `CONTEXT.md` describe the decision service and the probe results.

**Traps**

- A YouTube VP9 MP4 that Safari on the iPad rejects and one it plays have the same codec string, a byte-identical `vpcC` box, and matching sample tables, and both decode without errors in ffmpeg and libvpx (measured 2026-10-22), so probe metadata can't tell which files a browser will reject.
- On iOS and iPadOS, WebKit plays VP9 only through a hardware decoder, with no software fallback, so the iPad's capability hints will say it plays VP9 in MP4 (inferred).
- Safari on the iPad rejects such a file 0.15–0.7 s after its play starts (measured 2026-10-22).
- `MediaFileProbe` (`src/core/ReelRoulette.Server/MediaFileProbe.cs`) already names the server's file readability check, and `probeMedia` (`src/playback/mediaFailure.ts`) the WebUI's range-request check.
- ffprobe runs today only in refresh, through `GetVideoDurationAsync` in `RefreshPipelineService.cs`, for the durations stage and for the thumbnail stage's videos without a stored duration.
- `ResolveTool` in `RefreshPipelineService.cs`, which finds ffprobe, is private and static, so a probe at play time needs the lookup shared.
- Refresh runs ffprobe at up to `Math.Clamp(ProcessorCount / 2, 2, 8)` at a time through a static semaphore, so a probe at play time mustn't queue behind a refresh's.
- The durations stage probes only videos without a stored duration (`RunDurationStageAsync`), and the fingerprint stage marks a changed file's fingerprint stale without clearing its duration, as `ISSUES.md`'s "A video replaced at the same path keeps its old duration and loudness" describes, so finding a changed video needs a check of its own.
- The catalog keeps each item's `last_write_time_utc` and `duration_ticks` (`LibraryCatalogStore.cs`).
- Resume Position and Play Recording, built at the same time in this milestone's group, may add v0.17.0's catalog upgrade step first, so whichever merges second folds its changes into that one step.
- Measured on 2026-12-09 on the developer's desktop, a Ryzen 9 7950X with 32 threads running CachyOS, with the media read from the NAS over SMB 3.0 on wired 2.5 GbE, and the scripts and raw timings kept in the main checkout's `artifacts/scratch/v017-plan-check/`:
  - A probe of streams and format reads what the duration probe reads: cold, the two took a median of 93 and 99 ms, and warm, 36 and 35 ms (measured).
  - A cold probe, what a play without a stored result waits for, took a median of 93 ms, a 90th percentile of 131 ms, and at worst 490 ms, for a two-hour movie MP4 (measured).
  - About 35 ms of every probe is ffprobe starting up (measured).
  - A first pass over the library's 20,319 videos takes about 11 minutes at 8 at a time, and about 30 minutes one at a time (inferred from measured rates).
  - At 8 at a time each probe takes a median of 197 ms and at worst 779 ms, since they share the NAS (measured).
  - A play during the first pass shares the NAS with it (inferred).
  - A refresh that finds no changes takes a median of 25.6 s, with its durations stage a median of 0.17 s, over 124 refreshes in `last.log` (measured).
  - About 10 videos are added a day, from the catalog's added dates over 58 days (measured).
  - The fields a decision needs take a median of 386 bytes per video as compact JSON, and at most 586, about 8 MB for the library on its 121 MB catalog, while ffprobe's whole output averages 7 KB a video (measured).

**Acceptance**

- The server chooses `direct`, `remux`, or `transcode` for each decision request, and the same inputs give the same decision, in decision tests over a fixture of probe results and client hints.
- A request that says direct playback failed decides `transcode` for a file that would otherwise play directly, in decision tests over the same fixture.
- Each decision includes the delivery type and a reason, in decision tests over the same fixture.
- Each decision is a structured `last.log` entry without file names or paths, in decision tests with a captured log.
- A refresh stores each new or changed video's probe result and duration from one ffprobe call, and leaves alone an unchanged video that already has a result, in refresh tests of the probe stage.
- A refresh probes an unchanged video that has no probe result, as every video after the upgrade, and a forced rescan probes every video, in refresh tests of the probe stage.
- A video replaced at the same path gets its new duration from the next refresh, in refresh tests of the probe stage.
- A video without a probe result, or whose file changed since its result was read, is probed when it plays and its result is stored, in decision tests.
- An upgraded catalog has the probe result's columns, empty, in the catalog upgrade tests (`LibraryCatalogMigrationTests.cs`).
- `dotnet test ReelRoulette.sln` and SystemChecks pass.

#### Contract slice

**Scope**

- OpenAPI defines playback-session create and read and the session's stream URL, and the server serves them from an in-memory session store through the decision service.
- The session-create request can say that direct playback of the item failed in this browser.
- A playback session's id is `playbackSessionId`.
- Session create records no play.
- The refresh status's stage `durationScan` and the refresh setting `forceRescanDuration` take the probe stage's name in OpenAPI, the server's contract models, and the WebUI (`src/events/refreshStatusProjection.ts`, `src/admin/adminModel.ts`, `src/ui/AdminLibraryCards.tsx`), with the WebUI's words this milestone settles.
- The WebUI types are regenerated, and `docs/api.md` and `CONTEXT.md` describe the routes and the probe stage.

**Traps**

- `Spec_ListsEveryMappedApiAndControlRoute` (`src/core/ReelRoulette.Core.Tests/OpenApiRouteContractTests.cs`) fails for a route in `openapi.yaml` that isn't served, so each route enters OpenAPI with its handler.
- "Session" already names `/api/events`' `sessionId`, a runtime session id that playback-originated events carry, `last.log`'s `sessionId`, and the pairing sessions in `src/core/ReelRoulette.Server/Auth/ServerSessionStore.cs`.
- Only event payload schemas end in `Payload`: `UnmappedPayloads` in `src/types/serverContracts.ts` fails the WebUI's typecheck for a `*Payload` schema no event names.
- No OpenAPI validator is in the repo: contract tests read the spec as text (`OpenApiSpec.cs`) and check answers with `AssertMatchesSchema`.
- The stage names are in OpenAPI's `currentStage` enum and its stages object, and `RefreshPipelineServiceTests.cs` checks their order.
- The developer's `core-settings.json` holds `forceRescanDuration`, and the first refresh after the upgrade probes every video anyway, so a pending rescan under the old name loses nothing (inferred).

**Acceptance**

- Session create and read answer as OpenAPI describes, in route tests with `AssertMatchesSchema`.
- A create request saying direct playback failed decides `transcode`, in route tests.
- Session create records no play, in route tests.
- The refresh status and the refresh settings use the probe stage's names, in the server's refresh and settings tests and the WebUI's refresh status tests.
- Generated WebUI types match OpenAPI, and `npm run verify:contracts` and `npm run verify` pass.
- `dotnet test ReelRoulette.sln` passes.
- Spot check: run a refresh from admin's Library refresh card and watch its progress and summary name the probe stage.

#### Not included

- Remembering per file or browser that direct playback failed.
- Checking each stream session against the user's sources once accounts exist, which is Per-User Source Permissions.

### M15c2 - Resume Position and Play Recording

- **Status**: ⏳ Planned
- **Goal**: The server remembers where each video was left, so playing it again from the Library or through Next and Previous on any device resumes there, and counts only plays that start.
- **Depends on**: Seamless Reloads with Stop and Clear Selection, whose reopen this milestone keeps at its own place and records no play for.
- **Design**: A video played again resumes where it was left, Library tiles show where a video was left, and A play counts once its media starts.

#### Decisions

- Resume positions are kept in the catalog by item id, shared by every device until accounts exist, which extends v0.17.0's one catalog upgrade step, which the release's first milestone to change the catalog adds.
- Plays count as A play counts once its media starts decides: the WebUI records each through `POST /api/record-playback` once the video first fires `playing` or the photo loads, and no playback start request records a play.
- `recordPlayback` leaves the contract in the Play recording slice, not the Contract slice, since the server stops recording at start in the same change as the WebUI starts recording once media starts, so no build counts a play twice or not at all.
- Clearing a position publishes an event, and so does a position that settles, as when a video is paused or left or the page goes, so every device's Library tiles follow, while the throttled writes as a video plays publish nothing, so they don't crowd the shared replay history.

#### Open questions

- Whether Stop keeps the position, as a pause does, or clears it.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Server | ⏳ Planned | Resume positions in the catalog, with throttled writes, completion and reset rules, and the resume settings. |
| Contract | ⏳ Planned | The resume-position and resume settings routes, the position events, and the Library's items carrying their position. |
| Play recording | ⏳ Planned | Start requests that record no play, without `recordPlayback`, and the WebUI recording each play once its media starts. |
| WebUI | ⏳ Planned | Library plays and history steps resuming, position saves, the resume settings' admin card, and the tile bar. |

#### Server slice

**Scope**

- Resume positions are kept in the catalog by item id, with the time each was saved, in a table the upgrade step adds.
- Writes are throttled, with clear completion and reset rules: a position near the end counts as finished and clears, and one near the start saves nothing, by the resume settings' threshold windows.
- Resume settings (on or off, threshold windows, retention) are a server settings group in `core-settings.json`, and retention removes positions older than it.
- An item's removal removes its position.
- `docs/architecture.md` and `CONTEXT.md` describe resume positions.

**Traps**

- Server settings live in `core-settings.json` (`src/core/ReelRoulette.Server/Services/CoreSettingsService.cs`), each group with its own GET and POST route pair (`ServerHostComposition.cs`).
- `Open_OlderCatalog_UpgradesToTheCurrentSchemaAndKeepsItsItems` (`src/core/ReelRoulette.Core.Tests/LibraryCatalogMigrationTests.cs`) runs for every older version, and `CatalogSeed.cs` has a seed of v0.16.0's schema.
- Server Playback Decision Engine, built at the same time in this milestone's group, may add v0.17.0's catalog upgrade step first, so whichever merges second folds its changes into that one step.

**Acceptance**

- A saved position survives a server restart, in catalog tests of resume positions.
- Finished, near-start, and expired positions follow the resume settings, in resume position tests for each rule.
- An item's removal removes its position, in catalog tests of resume positions.
- An upgraded catalog has the resume positions' table, in the catalog upgrade tests (`LibraryCatalogMigrationTests.cs`).
- Resume settings are stored and read back, in `CoreSettingsServiceTests.cs`.
- `dotnet test ReelRoulette.sln` and SystemChecks pass.

#### Contract slice

**Scope**

- OpenAPI defines resume-position query, save, and clear routes, which the server serves from the Server slice's store.
- A save says whether its position settles, and only a settling save publishes an event.
- Clearing a position and a settling save publish events listed in the event envelope's `payload` `oneOf`.
- The resume settings get their own GET and POST route pair, as the other settings groups do.
- The Library's items (`LibraryQueryResponse`, from `POST /api/library/query`) carry each video's saved position, for the tile bar.
- The WebUI types are regenerated, and `docs/api.md` describes the routes, the settings, and the events.

**Traps**

- `Spec_ListsEveryMappedApiAndControlRoute` fails for a route in `openapi.yaml` that isn't served, so each route enters OpenAPI with its handler.
- Every event goes to every subscriber through one shared history of 512 events (`ServerStateService.cs`), so saves that each published an event would crowd it (inferred).
- Only event payload schemas end in `Payload`, and every one belongs in the envelope's `oneOf`, which Event Contract Fixes checks once it lands.

**Acceptance**

- Query, save, and clear answer as OpenAPI describes, in route tests with `AssertMatchesSchema`.
- A settling save and a clear each publish one event, and any other save publishes none, in route tests.
- The resume settings' routes store and return them, in route tests.
- The Library's items carry their saved position, in library query tests.
- Generated WebUI types match OpenAPI, and `npm run verify:contracts` passes.

#### Play recording slice

**Scope**

- No playback start request records a play, so `recordPlayback` leaves the play request in OpenAPI and the server's contracts (`ApiContracts.cs`).
- The WebUI records each play through `POST /api/record-playback` once the video first fires `playing` or the photo loads, for a library play, a history step, and a random pick (`src/playback/player.ts`).
- Recovery, the recheck after a `404`, and a reload's reopen record no play, and the retry after direct playback fails, which WebUI Playback Cutover and Format Resilience adds, records none either.
- Loop iterations record no play.
- Don't record plays in this profile keeps working: while it is on, the WebUI posts no `POST /api/record-playback`.
- `CONTEXT.md` and `docs/api.md` describe when a play counts.

**Traps**

- `POST /api/play/{itemId}` records a play before the browser loads anything, for a library play and a history step.
- A random pick records its play through `POST /api/record-playback` as its attempt starts (`beginAttempt` in `src/playback/player.ts`).
- Apart from Don't record plays in this profile, only the recovery of a video that had played and the recheck after a `404` send `recordPlayback: false`, and Seamless Reloads with Stop and Clear Selection, earlier in this release, adds a reload's reopen.
- Don't record plays in this profile skips `POST /api/record-playback` for a random pick and sends `recordPlayback: false` for a library play and a history step, so with every play recorded through `POST /api/record-playback`, its one check moves there.
- `recordsPlays` (`src/state/appStore.ts`) is also false until the profile's values load, and nothing records while the server runs without a library (`src/playback/player.ts`).
- A video loops through its own `loop` (`src/playback/player.ts`), so the server never sees a loop, and `src/test/player.test.ts` already checks that a looping photo records no play again.
- A file Safari rejected at load still counted a play: one file's only recorded play was its failed attempt (measured 2026-10-22).

**Acceptance**

- No playback start request records a play, in server tests of the start routes (`PlayItemOrchestrationTests.cs`, `LibraryPlaybackServiceTests.cs`).
- A video or photo that fails before it plays or shows records no play, and one that plays or shows records one, in WebUI tests of play recording for a library play, a history step, and a random pick.
- Recovery, the recheck after a `404`, and a reload's reopen record no play, in WebUI tests of play recording.
- With Don't record plays in this profile on, a library play, a history step, and a random pick record no play, in WebUI tests of play recording.
- A loop records no play, in WebUI player tests.
- Generated WebUI types match OpenAPI, and `dotnet test ReelRoulette.sln` and `npm run verify` pass.

#### WebUI slice

**Scope**

- A library play and a history step of a video resume from its saved position, on any device, and a random pick starts from the beginning (`src/library/library.ts`, `src/playback/player.ts`).
- A reload's reopen keeps its own place, as A reload picks up where the page was decides, and the server's position doesn't apply to it.
- The player saves a video's position as it plays, throttled, and once as it settles.
- Loop iterations create no resume point.
- A Library tile of a video with a saved position shows a thin bar along its bottom, in the app's orange (`--huggins-orange`), whose length is how far through the video the saved place is, and follows the position events (`src/library/libraryGridTile.ts`).
- The admin section has a card for the resume settings, as the other server settings groups have.
- `CONTEXT.md`, `docs/domain-inventory.md`, and `README.md` describe resuming and the tile bar.

**Traps**

- The player's recovery already plays an item on from a position (`resumeAt` in `src/playback/player.ts`), and Seamless Reloads with Stop and Clear Selection's reopen uses it too.
- A Library tile's playing mark is set by `setPlaying` in `src/library/libraryGridTile.ts`.

**Acceptance**

- A library play and a history step resume from the saved position, and a random pick starts from the beginning, in WebUI player tests.
- A reload's reopen resumes at its own place, not the server's, in player screen tests.
- A loop creates no resume point, in WebUI player tests.
- A tile shows the bar for a video with a saved position, its length the saved place's share of the video, and none without one, and follows a position event, in library screen tests.
- The resume settings' card stores them, in admin screen tests.
- `npm run verify` passes.
- Spot check: watch part of a movie on the desktop, then find its tile's bar in the Library on the iPad and play it there from where it was left.

#### Not included

- Deciding whether resume positions become per account, which is Per-Account Library Data.

### M15d1 - Media Token Lifetime and Direct-Stream Sessions

- **Status**: ⏳ Planned
- **Goal**: Direct-stream URLs are session tokens with a lifetime, and an expired or unknown token cannot stream anything.
- **Depends on**: Server Playback Decision Engine, whose playback sessions the tokens are tied to.

#### Open questions

- Whether a token's lifetime runs from when it's issued or from its last request, and how long it is, since a fixed lifetime from issue would end a long movie's token while it plays, on its next range request (inferred).

#### Scope

- Media tokens get a time to live and a size cap, and are tied to the playback session.
- Tokens from `POST /api/random` and `POST /api/play/{itemId}` get the same lifetime and cap.
- Expired sessions are cleaned up.
- When the WebUI swaps the playing video to a fresh media URL, as its recovery from a lost token does and expiring tokens will make it do while a video plays, it keeps the last frame on screen until the new source plays, so the picture doesn't cut to black.

#### Traps

- `POST /api/random` and `POST /api/play/{itemId}` already issue a media token, and `GET /api/media/{token}` streams it with range requests.
- `ServerMediaTokenStore` has no expiry or eviction: every play adds a token that is never removed and stays valid until the server stops.
- `GET /api/media/{token}` takes only tokens since Desktop Client Removal.
- The WebUI's history steps, Next and Previous through its history, get a fresh media token through `POST /api/play/{itemId}` before playing, and the player gets one the same way at once when a video that has played fails, and for any other failed media once its range request answers `404`, so an expired token is recovered rather than read as a missing file.
- While the server runs without a library, a history step plays its kept media URL with no request (`src/playback/player.ts`), so an expired token can't be refreshed then (inferred).
- After a server restart, the WebUI's recovery cuts the picture to black for about half a second while the fresh source loads, 400 to 800 ms by the developer's estimate, not measured.

#### Acceptance

- Direct-stream URLs are issued and validated through playback sessions, in a range-request test on a session URL.
- An expired or unknown token returns the same not-found result, and expired sessions are removed, in token expiry and eviction tests.
- The token store size stays bounded under repeated plays, from sessions and from `POST /api/random` and `POST /api/play/{itemId}`, in size-cap tests.
- When the WebUI swaps the playing video to a fresh media URL, the last frame stays on screen until the new source plays, in WebUI tests of the swap.

### M15d2 - Playback History and Analytics

- **Status**: ⏳ Planned
- **Goal**: Record playback history on the server and show analytics from it in the WebUI.

#### Decisions

- A server-owned playback events table, written where the server records a play, extends v0.17.0's one catalog upgrade step, which the release's first milestone to change the catalog adds.
- The server computes analytics; clients only render.
- Analytics cover the active profile's sources, as the Info tab's library cards do.
- Days and times of day are counted in the server's local time, so every device shows the same.
- History is kept per account once accounts exist, as Per-Account Library Data sets out.

#### Open questions

- Whether the charts and summary panels go in the Info tab or a tab of their own.
- Whether Clear All Playback Stats (`POST /api/playback/clear-stats`) and an item's removal clear its history rows.
- How the charts are drawn: a chart library, which is a new dependency, or the WebUI's own SVG.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Server | ⏳ Planned | The playback events table, written where a play is recorded, with retention, and the analytics queries. |
| Contract | ⏳ Planned | The analytics routes, the retention setting's route pair, and the extended library stats. |
| WebUI | ⏳ Planned | Charts and summary panels, a date-range selector, export, and the retention setting's control. |

#### Server slice

**Scope**

- A playback events table in the catalog gets a row for each play the server records, and the upgrade step adds it.
- History retention is a server setting in `core-settings.json`, and rows older than it are removed.
- Server analytics queries over that history and library stats: plays per day, week, and month; top-played items; favorites ratio; duration, source, and time-of-day distributions; tag usage.
- Date ranges (`7d`, `30d`, `90d`, `1y`, `all`) and optional grouping.
- `docs/architecture.md` and `CONTEXT.md` describe the history.

**Traps**

- The catalog keeps only a play count and last-played time per item (`items.play_count` and `last_played_utc` in `LibraryCatalogStore.cs`), and `profile_recent_picks` keeps each profile's recent random picks without times, so there is no history to chart yet.
- Resume Position and Play Recording, earlier in this release, records every play through `POST /api/record-playback` once media starts, so history rows are written there.
- Server settings live in `core-settings.json` (`CoreSettingsService.cs`), each group with its own GET and POST route pair (`ServerHostComposition.cs`).

**Acceptance**

- Each recorded play adds a history row, and retention removes old rows, in history write and retention tests.
- Date ranges change the aggregates correctly, in aggregate tests per range.
- Days and times of day count in the server's local time, in aggregate tests with a fixed time zone.
- An upgraded catalog has the playback events table, in the catalog upgrade tests (`LibraryCatalogMigrationTests.cs`).
- `dotnet test ReelRoulette.sln` and SystemChecks pass.

#### Contract slice

**Scope**

- OpenAPI defines the analytics routes, for a date range and the active profile's sources, which the server serves from the Server slice's queries.
- Library stats extend `GET /api/library/stats`, which already gives favorites, totals, plays, unique played, and never played for the profile's enabled sources.
- The retention setting gets a route pair, as the other settings groups do.
- The WebUI types are regenerated, and `docs/api.md` describes the routes.

**Traps**

- `Spec_ListsEveryMappedApiAndControlRoute` fails for a route in `openapi.yaml` that isn't served, so each route enters OpenAPI with its handler.
- The Info tab's library cards fetch `GET /api/library/stats?profileId=` (`src/info/infoTab.ts`), scoped to the profile's enabled sources.

**Acceptance**

- The analytics routes and the extended library stats answer as OpenAPI describes, in route tests with `AssertMatchesSchema`.
- The retention setting's routes store and return it, in route tests.
- Generated WebUI types match OpenAPI, and `npm run verify:contracts` passes.

#### WebUI slice

**Scope**

- Charts and summary panels, where this milestone's open question places them, with a date-range selector, and image and CSV or JSON export.
- The admin section sets history retention, as it sets the other server settings.
- `CONTEXT.md`, `docs/domain-inventory.md`, and `README.md` describe the analytics.

**Traps**

- A new tab joins the end of the right side in each device's saved layout (`readLayout` in `src/panel/panelLayout.ts`).
- The WebUI has no chart dependency: `package.json`'s only dependencies are `preact` and `@preact/signals`.

**Acceptance**

- The charts and panels show the server's aggregates for the chosen range, in WebUI tests of the analytics.
- Exports match the current query, in WebUI export tests.
- The retention setting's control stores it, in admin screen tests.
- `npm run verify` passes.
- Spot check: open the analytics on the desktop and on the phone for the same range.

### M15e1 - Remux/Transcode and Segmented Streaming (HLS fMP4 Baseline)

- **Status**: ⏳ Planned
- **Goal**: Add compatibility streaming for unsupported formats and long-form playback.
- **Depends on**: Server Playback Decision Engine, whose decision picks remux and transcode, and Media Token Lifetime and Direct-Stream Sessions, whose session expiry ends a session's workers.

#### Open questions

- The transcode's target codec, and what a transcode does when the server's ffmpeg has no encoder for it.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Server | ⏳ Planned | Remux and transcode workers with ffmpeg, HLS fMP4 segmenting, and their cleanup. |
| Contract | ⏳ Planned | The HLS playlist and segment routes, and a session's stream URL serving its remux or transcode. |

#### Server slice

**Scope**

- Remux and transcode with ffmpeg, as the session's decision says.
- Segmented streaming uses HLS with fMP4 segments as the single baseline profile.
- ffmpeg workers and temporary segment and transcode files are cleaned up when their session expires and when the server stops.
- `docs/architecture.md` and `CONTEXT.md` describe remux and transcode.

**Traps**

- On Linux the server runs the system's ffmpeg (`README.md`), so which encoders a transcode has depends on the distribution's build, and Fedora's `ffmpeg-free` can't read HEVC, while Windows bundles BtbN's `win64-gpl` build (`release.yml`).
- `ResolveTool` in `RefreshPipelineService.cs`, which finds ffmpeg and ffprobe, is private and static.
- CI installs ffmpeg on Linux and Windows (`.github/workflows/ci.yml`).
- No media fixtures are tracked, so tests make theirs with ffmpeg (inferred).

**Acceptance**

- Incompatible media is remuxed or transcoded, in remux and transcode tests on a small media fixture set the tests make with ffmpeg.
- Segmented output is HLS with fMP4 segments, in the same remux and transcode tests.
- No ffmpeg process or segment or transcode file is left after a session expires or the server stops, in a cleanup test after session expiry and after shutdown.
- `dotnet test ReelRoulette.sln` passes.

#### Contract slice

**Scope**

- OpenAPI defines the HLS playlist and segment routes, which the server serves from the session's workers.
- A session's stream URL serves its remux or transcode.
- The WebUI types are regenerated, and `docs/api.md` describes the routes.

**Traps**

- `Spec_ListsEveryMappedApiAndControlRoute` fails for a route in `openapi.yaml` that isn't served, so each route enters OpenAPI with its handler.
- `GET /api/media/{token}` takes only tokens, with range processing (`ServerHostComposition.cs`).

**Acceptance**

- With API playback, incompatible media is served through remux or transcode, with no client-side format workarounds, in route tests on the same fixture set.
- The playlist and segment routes answer as OpenAPI describes, in route tests.
- Generated WebUI types match OpenAPI, and `npm run verify:contracts` passes.

#### Release checks

- Manual: In the Windows VM, a video that needs a transcode plays.

### M15e2 - Event Stream Heartbeat

- **Status**: ⏳ Planned
- **Goal**: The server notices a device whose event stream died without closing, and a device notices when its stream has gone quiet, so neither waits for the next event or a visibility change to find out.

#### Decisions

- The server sends a ping on each event stream every 20 seconds.
- The ping is a named `ping` event with a `data:` line and no `id`, outside the event envelope: it takes no revision, so it moves no client's last event ID, stays out of the replay history, and isn't one of the envelope's payloads.
- The WebUI listens for the ping apart from its envelope handlers, and reconnects its stream when nothing, event or ping, has arrived for 45 seconds.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Server | ⏳ Planned | A ping on each stream every 20 seconds, and a stream whose ping fails to write ended. |
| Contract | ⏳ Planned | The ping in OpenAPI's event stream description and `docs/api.md`. |
| WebUI | ⏳ Planned | A reconnect after 45 seconds with nothing on the stream. |

#### Server slice

**Scope**

- The event stream loop writes a ping every 20 seconds while no event arrives (`ServerHostComposition.cs`).
- A ping that fails to write ends the stream, which unsubscribes it and drops it from Connected clients.
- `CONTEXT.md` describes the ping.

**Traps**

- The stream loop writes only when an event arrives (`ServerHostComposition.cs`).
- Each stream's channel is unbounded (`ServerStateService.cs`), so a stream whose device went away keeps its events until the socket's buffer fills (inferred).
- An iPad that sleeps without closing its socket stays subscribed, and listed under Connected clients, until a write to it fails (inferred).
- `GET /api/events` sends `X-Accel-Buffering: no`, so nginx passes events through without buffering.
- `ServerStateService.CreateEnvelope` takes a revision, so the ping isn't built with it.
- `WriteSseEnvelopeAsync` (`ServerHostComposition.cs`) records each event in `ApiTelemetryService`'s bounded list behind admin's API events, so the ping is written apart from it, or a ping from each device every 20 seconds would push real events out of that list (inferred).
- A write to a half-open socket succeeds into the kernel's send buffer, so the server finds such a stream dead only once TCP stops retransmitting, about 15 minutes with Linux defaults (inferred).
- `StreamEventsAsync` is static and takes no clock, while `TimeProvider.System` is registered (`ServerHostComposition.cs`), so the 20 seconds come from `TimeProvider` for tests to advance.

**Acceptance**

- A stream with no events gets a ping every 20 seconds, and one whose write fails is unsubscribed, in server tests of the event stream with a fake `TimeProvider`.
- A ping adds nothing to admin's API events, in server tests of the event stream.
- `dotnet test ReelRoulette.sln` passes.

#### Contract slice

**Scope**

- OpenAPI's `/api/events` description and `docs/api.md`'s eventing section describe the ping, its interval, its `data:` line, and that it carries no `id` and no envelope.

**Traps**

- OpenAPI describes the event stream's reconnect and resync rules in `/api/events`' description, and `docs/api.md` lists every event.

**Acceptance**

- OpenAPI and `docs/api.md` describe the ping, checked by reading them, and `npm run verify:contracts` passes.

#### WebUI slice

**Scope**

- The WebUI listens for the ping and reopens its stream after 45 seconds with nothing on it, as a visibility change does (`src/state/serverConnection.ts`, `src/events/sseClient.ts`).
- `CONTEXT.md` and `docs/domain-inventory.md` describe the reconnect.

**Traps**

- The WebUI reads the stream through the browser's `EventSource`, which never passes comment lines to the page and fires only the named events it listens for (`src/events/sseClient.ts`), so a `: ping` comment would reach no WebUI code.
- Every named listener parses an envelope through `parseEventEnvelope` (`src/events/eventEnvelope.ts`), which throws without a numeric `revision`, and the listener drops it (`src/events/sseClient.ts`), and the listeners are typed by `ServerEventType`.
- An event with no `data:` line is never dispatched: the WHATWG HTML spec's dispatch step returns while the data buffer is empty ([§9.2.6](https://html.spec.whatwg.org/multipage/server-sent-events.html#dispatchMessage), read 2026-12-09).
- The WebUI reopens its stream on focus, `visibilitychange`, `pageshow`, and `online` (`src/state/serverConnection.ts`).
- A phone that stays visible through a Wi-Fi drop can't tell its stream died until it next changes visibility or focus (inferred).

**Acceptance**

- With no event or ping for 45 seconds, the WebUI reopens its stream, and each ping restarts the wait, in server connection tests with fake timers.
- `npm run verify` passes.

#### Not included

- Fixing `ISSUES.md`'s "A restarted server can replay events without a resync".
- Fixing `ISSUES.md`'s "Devices reload everything on each wake after a server restart", which a 45-second reconnect makes happen more often after a restart (inferred).

### M15f1 - WebUI Playback Cutover and Format Resilience

- **Status**: ⏳ Planned
- **Goal**: WebUI playback starts through playback sessions and handles files the browser cannot play, including ones it claims to support.
- **Depends on**: Server Playback Decision Engine, Media Token Lifetime and Direct-Stream Sessions, Remux/Transcode and Segmented Streaming (HLS fMP4 Baseline), and Resume Position and Play Recording, whose play recording once media starts lets a session start and its retry count no play.

#### Open questions

- How the WebUI plays the HLS fMP4 stream in a browser without native HLS, such as Firefox: through an MSE library such as hls.js, which is a new dependency, or its own MSE code.

#### Scope

- WebUI playback start goes through the playback-session API.
- Direct playback is preferred when supported, with a fallback to the HLS fMP4 stream when needed.
- When direct playback fails on a file the server can read, the player retries it once from where it failed, through a new session whose request says direct playback failed.
- The retry takes the place of today's format failure: it follows the range-request probe's `200` or `206`, so a video that had played still gets its fresh media URL first.
- Fixes "A video that fails at the same point mid-file may recover without end": a video that fails again at the place it recovered from goes to the probe, and so to the retry.
- A retry that fails too shows today's format notice, or skips the file during autoplay, Next, Previous, and random picks.
- The developer's YouTube downloads need no re-encoding: this retry is what makes the VP9 MP4 files the iPad rejects play there.
- The WebUI's seamless loop stays on both progressive and HLS playback.
- Decides whether failure recovery moves out of `src/playback/player.ts` into a module of its own, since this milestone changes how plays start and retries some failures.
- Checks long-form buffering, seek, reconnect, and format edge cases.

#### Traps

- Safari on the iPad rejected 7 of 15 YouTube VP9 MP4 downloads in one session, each 0.15–0.7 s after its play started, before any `playing` event (measured 2026-10-22).
- A file it rejects plays in Chrome on Android and Firefox on Linux (measured 2026-10-22).
- `videoFailed` in `src/playback/player.ts` doesn't read `video.error`, and `probeMedia` in `src/playback/mediaFailure.ts` reads any `200` or `206` as a format the browser can't play, so a decode failure and a source the browser refused look the same.
- `recover` in `src/playback/player.ts` sets `recovered`, and every `playing` clears it, so a video that fails at the same point mid-file gets fresh media URLs without end and never reaches the probe, as `ISSUES.md`'s "A video that fails at the same point mid-file may recover without end" describes (inferred).
- Failure recovery in `src/playback/player.ts` is about 225 lines, or 299 with the play request code it shares (`PlayAnswer`, `requestPlay`, and `playRequestFailed`), of the file's 1,926, tangled into the player's timer and loop state (measured 2026-12-09).
- Play, history steps, and the video's own events also use failure recovery's state.
- Seamless Reloads with Stop and Clear Selection, earlier in this release, also uses the play request, `resumeAt`, and the attempt state, for its Reopen and Stop.
- The WebUI has no HLS player: `package.json`'s only dependencies are `preact` and `@preact/signals`, Firefox plays HLS only through MSE, and the video's `loop` over MSE needs its own check (inferred).

#### Acceptance

- WebUI playback starts from server-issued playback sessions, in WebUI tests of session start.
- Formats the browser cannot play are handled by the server pipeline, in WebUI tests of fallback.
- A file whose direct playback fails while the server can read it plays on through a transcode session from where it failed, in WebUI tests of the retry before and after the video has played.
- A video that fails again at the place it recovered from goes to the probe and the retry, in WebUI tests of the retry.
- A retry that fails too shows the format notice, or skips the file during autoplay, in WebUI tests of the retry.
- A session start and the retry after direct playback fails record no play, in WebUI tests of play recording.
- Looping behaves the same on progressive and HLS playback, in WebUI tests.
- `npm run verify` passes.

#### Release checks

- Manual: A full movie plays through, with a few seeks, on the desktop, the phone, and the iPad.
- Manual: On the iPad, a YouTube VP9 MP4 that Safari rejects plays through the server's transcode.

### M15f2 - Playback Concurrency, Diagnostics, and Hardening

- **Status**: ⏳ Planned
- **Goal**: Keep the playback pipeline stable with several clients and make failures diagnosable from the admin section.
- **Depends on**: Remux/Transcode and Segmented Streaming (HLS fMP4 Baseline), whose transcodes it limits.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Server | ⏳ Planned | A limit on concurrent transcodes, with a queue, as a server setting. |
| Contract | ⏳ Planned | The transcode limit setting's route pair and a diagnostics route for active sessions and the transcode queue. |
| WebUI | ⏳ Planned | Admin diagnostics for active sessions and the transcode queue, and the limit's control. |

#### Server slice

**Scope**

- A limit on concurrent transcodes, with a queueing policy, as a server setting in `core-settings.json` with a safe default.
- `docs/architecture.md` and `CONTEXT.md` describe the limit.

**Traps**

- Server settings live in `core-settings.json` (`CoreSettingsService.cs`), each group with its own GET and POST route pair (`ServerHostComposition.cs`).

**Acceptance**

- Playback from several clients stays stable when transcode capacity is limited, in concurrency-limit and queueing tests.
- A queued transcode that's cancelled leaves no worker or file, in queueing tests.
- `dotnet test ReelRoulette.sln` passes.

#### Contract slice

**Scope**

- The transcode limit gets a route pair, as the other settings groups do.
- OpenAPI defines a diagnostics route for active sessions and the transcode queue.
- The WebUI types are regenerated, and `docs/api.md` describes the routes.

**Traps**

- `Spec_ListsEveryMappedApiAndControlRoute` fails for a route in `openapi.yaml` that isn't served, so each route enters OpenAPI with its handler.

**Acceptance**

- The limit's routes and the diagnostics route answer as OpenAPI describes, in route tests with `AssertMatchesSchema`.
- Generated WebUI types match OpenAPI, and `npm run verify:contracts` passes.

#### WebUI slice

**Scope**

- Admin section diagnostics for active sessions and the transcode queue, beside the Log Viewer's decision entries.
- The admin section sets the transcode limit.
- `CONTEXT.md` and `docs/domain-inventory.md` describe the diagnostics.

**Traps**

- Admin's Activity tab already has the Log Viewer, filterable by Component, beside Connected clients and API events, and Server Playback Decision Engine logs each decision there.

**Acceptance**

- The diagnostics show the server's active sessions and transcode queue, in admin screen tests.
- The limit's control stores it, in admin screen tests.
- `npm run verify` passes.

#### Release checks

- Manual: With two or three devices playing at once on Linux, playback stays stable while transcode capacity is limited.

## v0.18.0 — Structured Log Migration

Move every server and WebUI log to the structured API.

### M16a1 - Server Instrumentation

- **Status**: ⏳ Planned
- **Goal**: The server logs its meaningful decisions and failures as structured entries, not only transport events.

#### Scope

- Structured logs for:
  - Shutdown.
  - API handlers.
  - Event stream connect and disconnect.
  - Refresh pipeline stages and outcomes: each run's start and end, each stage's duration, and each source's walk time.
  - Catalog open, import, backup, and replace.
  - Settings changes and their errors.
  - Each request the pairing middleware rejects, with its method and route.
- A warning when a source's walk or a single file check takes longer than a threshold. Decides the threshold.
- Kestrel's request headers and request body timeouts, as warnings.
- Sources are identified by id, since the privacy rules allow no paths or source names, including in the refresh warning for a folder that lists no media files.
- Favor state changes, decisions, degradations, and failures over repetitive noise.
- Move the remaining hand-built server log lines to `ILogger` with structured fields.
- Each entry gets its `cat` from the schema's list, and a real `comp` and `op`.
- No entry holds a path, a name the privacy rules list, or raw error text, such as an exception's message.

#### Traps

- The source stage lists the sources a second time before it removes missing files' items (`ListSources` in `RefreshPipelineService.cs`). Both listings' walks are timed, each entry says which listing it's from, and a slow walk in either logs the warning.
- Refresh writes to `last.log` only its warning for a source whose folder lists no media files, an info line when a source change cancels a run, "Refresh pipeline canceled." when a run is canceled, a warning when "Failed to clear one-shot refresh rescan flags", and for a run that fails one error entry, `Library refresh failed stage={stage}.`, with the error's type, code, and location in `data.error` and no message; its progress, and how a run ended, reach the log otherwise only as `status=` lines relayed by connected WebUI clients, once per client, and not at all when none is connected.
- On a 49,100-item library, a refresh run takes 3.5–6.5 min, the largest source's walk 8.5–15 s, and the file checks 3.4–4.6 min (measured).
- Kestrel answers `408` only when a request's headers don't finish within 30 s (`RequestHeadersTimeout`) or its body arrives slower than 240 bytes a second after a 5 s grace (`MinRequestBodyDataRate`), in ASP.NET Core 10.0.12's source.
- A body timeout makes a minimal API answer `408` without running its handler, so the request writes no line of its own, in ASP.NET Core 10.0.12's source.
- Kestrel logs both timeouts at Debug, below the writer's default minimum of `info`, in ASP.NET Core 10.0.12's source.
- ServerApp's `appsettings.json` sets `Microsoft.AspNetCore`, which includes Kestrel's categories, to `Warning`, and the writer takes entries from loggers outside the app only at `warn` and above, so Kestrel's Debug timeout entries reach neither the console nor `last.log`.
- Raising or turning off those timeouts would turn a `408` into a request that hangs (inferred).
- The refresh warning for a source whose folder lists no media files names the folder in `last.log`.
- Adding a source writes its root path and name to `last.log`, renaming one writes its new name, and removing one writes its root path.
- A written catalog backup writes the backup's path to `last.log`.
- A request the pairing middleware rejects writes no line today, and the WebUI's relay of its 401 line is refused too, since `/api/logs/client` needs pairing as every route but `/api/pair` does (`ServerPairingAuthMiddleware.cs`).

#### Acceptance

- Each listed area emits structured entries with their `cat`, `comp`, `op`, and fitting levels, shown by a captured entry per listed area.
- Request-scoped entries carry trace fields when trace context is active, and every entry carries `ingestReqId`; `clientOpId` appears only when a client sent one, shown by correlation checks.
- Server entries contain no file names, paths, tag names, secrets, or raw error text, shown by a scan of a captured `last.log` for paths, names, secrets, and raw error text.
- A refresh run's entries give each stage's duration and each source's walk time, and a source walk or a single file check over the threshold logs a warning, in refresh tests with a slow source and a slow file check.
- A request whose headers or body stop arriving logs a warning, shown by a captured entry for each.
- Per-request entries, such as library queries and random picks, are written to `last.log` and not shown on the console, in console provider tests.

#### Not included

- Logging playback decisions, which is Server Playback Decision Engine.
- Logging login and session outcomes, which is PIN Login API and Sessions.

### M16a2 - WebUI Instrumentation

- **Status**: ⏳ Planned
- **Goal**: The WebUI logs its key flows as structured entries instead of relaying notification text.

#### Scope

- Structured logs for app startup, event stream connect and retry, API request failures, and major user actions and error states.
- Four flows with stable operation names:
  - `BootstrapSession`: startup.
  - `SseLifecycle`.
  - `RandomPickAndPlay`.
  - `MutateItemState`: favorite, blacklist, and tag-edit apply.
- Each entry gets its `cat` from the schema's list, and a real `comp` and `op`.
- Video error entries carry the media element's error code, and video and photo error entries carry the server's answer when the WebUI asked.
- Remove the notification relay and the `legacy` path in the WebUI.
- A guard test fails if string-only logging or message parsing comes back.

#### Traps

- The WebUI logs mainly by relaying each status-line message as free text.
- WebUI Notifications keeps that relay for its popups, lasting states, and notices.
- `videoFailed` in `src/playback/player.ts` relays `playback=video-onerror` with no error code or status, so a missing file, a format the browser can't play, and a server that can't read the file log the same line.

#### Acceptance

- The four flows emit structured entries with their `cat`, with trace linkage on request-scoped steps, shown by one captured entry per flow.
- `MutateItemState` covers favorite, blacklist, and tag-edit apply, shown by one captured entry per `MutateItemState` case.
- No WebUI string-only logging or `legacy` entry remains, in the guard test.
- WebUI entries contain no file names, paths, tag names, or search text, shown by the captured entries.
- A video error's entry carries its error code, and the server's answer when there was one, shown by a captured entry for a missing file and for one the server can't read.
- `npm run verify` passes.

#### Not included

- Logging the login flow, which is WebUI Login Gate.

### M16b - Client Log Relay Reliability

- **Status**: ⏳ Planned
- **Goal**: Client log relay never blocks or interrupts user actions, and its retries are bounded and predictable.

#### Scope

- The WebUI relays asynchronously with bounded retries and a bounded queue.
- A failing log endpoint drops entries after the bound instead of slowing the WebUI.

#### Acceptance

- A failing or slow `POST /api/logs/client` does not delay or interrupt any user action in the WebUI, in WebUI relay tests with a failing and a slow endpoint.
- Retry and drop behavior matches its documented bounds, in WebUI relay tests.
- `last.log` holds server and WebUI entries through the same writer, in server tests.
- `dotnet test ReelRoulette.sln` and `npm run verify` pass.

#### Release checks

- Manual: One end-to-end flow shows a combined trace across the server and the WebUI.
- Manual: A simulated log endpoint failure during normal use does not delay or interrupt any user action in the WebUI.

## v0.19.0 — Library Robustness and Speed

Keep refreshes, thumbnails, and the catalog fast and dependable on a large library over a network share.

### M17a1 - Ordinal Path Identity on Linux

- **Status**: ⏳ Planned
- **Goal**: On Linux, treat paths that differ only by case as different paths in refresh, and keep the ignore-case path compare on Windows.

#### Scope

- Refresh uses ordinal path identity on Linux. Windows keeps the ignore-case compare, since an ordinal compare there risks removing and re-adding items.
- A case-only rename on Linux rewrites the stored full path, relative path, and file name together.
- Two files that differ only by case stay two items.
- Decides source-root casing in the same change, including two directories that differ only by case on Linux.
- Ordinal lookups on Linux get matching indexes on the stored paths, or fold columns that keep case on Linux, so this is a catalog schema change with its own migration.

#### Traps

- Windows enumeration casing hasn't been measured, so the session that starts it measures it on the Windows VM first: add a source typed in a casing that differs from its folder on disk, rename a file by case only, and refresh.
- An ordinal compare on Windows may treat an operating-system casing difference as a removed file plus a new file (inferred).
- Path identity is built into the catalog: source and item paths are matched on lowercase `root_path_fold`, `full_path_fold`, and `relative_path_fold` columns, and only those columns are indexed.
- Source roots have the same case problem: `/Media` and `/media` can be different directories on Linux and are still compared ignoring case.
- On Linux, refresh after `Clip.mp4` is renamed to `clip.mp4` reported 0 added, 0 removed, 0 renamed, and 0 moved, and the thumbnail stage 1 missing source (measured after a folder import of the rename, before Moves Between Sources and the import's removal).
- An ignore-case set of a folder that contains both `clip.mp4` and `Clip.mp4` keeps one path; an ordinal set keeps both (measured).
- A query of a real 48,938-item catalog found no case-only path collisions (measured).

#### Acceptance

- On Linux, refresh of a case-only rename of an existing file reports the rename and stores the new full path, relative path, and file name, and that stored full path exists, in Linux refresh tests of the rename.
- On Linux, two files in one folder that differ only by case both remain in the catalog, in Linux tests of the two files.
- On Windows, a casing difference between the stored path and the enumerated path does not remove the item or add a second one, in tests of the Windows ignore-case compare.
- Source-root casing is decided in the same change, including two directories that differ only by case on Linux.
- Path lookups stay indexed after the change.
- The catalog schema change migrates an existing catalog, in schema migration tests.

#### Release checks

- Manual: On the Windows VM, a casing difference between the stored path and the enumerated path does not remove the item or add a second one, in refresh.

### M17a2 - Catalog Corruption Detection Off the Startup Path

- **Status**: ⏳ Planned
- **Goal**: Detect a corrupt `library.db` anywhere in the file without adding to startup time.

#### Scope

- Candidate: run a full integrity check when a catalog backup is made, and on failure keep the last good backup, log it, and report it on the admin section's status.
- Decides whether a failed check also refuses the next startup. If it does, the server runs without a library, as it does for a damaged catalog (Catalog Open and Backup Safety).
- Startup keeps its revision-row read.
- The integrity check also decides how rotation and the restore list treat a backup that fails it, so rotation never deletes the last good backup while it keeps a bad one.

#### Traps

- Startup reads only the schema and the catalog's `revision` row, so corruption confined to item, tag, or preset pages passes the open and surfaces at the first query that reads those pages.
- A full check on every open reads the whole file and slows startup on large catalogs.
- Admin Refresh, Backup, and Duplicate Review adds daily retention, which decides which backups rotation deletes without knowing whether they are good.
- Admin Library Catalog Transfer can restore any listed backup.

#### Acceptance

- A catalog with corrupt item pages is reported without opening it in full at startup, in a corrupt-item-page test.
- Startup time does not grow with catalog size because of the check, in a startup timing comparison on a large catalog.
- A corrupt catalog is not written over the last good backup.

### M17a3 - Sharper Thumbnails

- **Status**: ⏳ Planned
- **Goal**: Library tiles stay sharp at every zoom level on high-density screens, through larger thumbnails, a sharper photo resize, and one rebuild of every thumbnail.

#### Scope

- Raise the thumbnails' long edge from 480 px (`ThumbnailMaxEdge` in `src/core/ReelRoulette.Server/Services/RefreshPipelineService.cs`) to a size chosen when this milestone is planned, from the measured options in Traps.
- Photo thumbnails are scaled with a sharper resize filter than today's linear one.
- A video smaller than the thumbnail size keeps its own size instead of being enlarged.
- A marker in the catalog's meta table makes the next refresh rebuild every thumbnail once, and is set only when the thumbnail stage finishes, so an interrupted rebuild carries on at the next refresh.
- The larger size, the photo filter, and the small-video rule share that one rebuild, so the library is rebuilt only once.

#### Traps

- Thumbnails are made one at a time, as the last stage of a refresh, and only when one is missing or its source's revision changed, so raising the size alone leaves existing thumbnails at 480 px (`RefreshPipelineService.cs`).
- Nothing rebuilds existing thumbnails: no admin action, size marker, or migration does it (measured).
- The catalog's meta table already holds a version marker that rebuilds every item's name sort key when it differs (`SetNameSortKeyVersion` in `src/core/ReelRoulette.Core/Library/LibraryCatalogSession.cs`, `NameSortKeyVersionKey` in `LibraryCatalogStore.cs`), which a thumbnail marker can follow.
- Videos are made with ffmpeg's `scale=480:480:force_original_aspect_ratio=decrease:flags=lanczos`, which enlarges a smaller source, so a 320×240 video gets a 480×360 thumbnail (measured).
- Photos are decoded whole by SkiaSharp, scaled with linear filtering and linear mipmaps without being enlarged, and saved as JPEG at quality 85 (`RefreshPipelineService.cs`).
- At 100 to 160 px tiles, Skia's linear filter keeps 65 to 90% of a photo's fine detail, where a Lanczos resize to the same 480 px keeps about all of it, for 4 to 10% more bytes (measured).
- A thumbnail's `thumbnailVersion` comes from its file's write time and length, and the WebUI puts it in the thumbnail's URL, so browsers fetch a rebuilt thumbnail without further work.
- A movie's thumbnail is its TMDB poster once TMDB Movie Posters lands, downloaded at a TMDB size rather than scaled from its file, so the size choice and the rebuild treat posters on their own (inferred).
- While the thumbnail stage rebuilds, its refresh runs long and the next refresh waits for it (inferred).
- The library's 49,466 thumbnails take 1.24 GB as 480 px JPEGs: 430 MB for 17,839 videos and 814 MB for 31,627 photos (measured).
- About 76% of videos and 66% of photos are portrait, and on a 2× screen a portrait tile needs about 2× its height in pixels along its long edge, where a landscape tile needs about 3.6× (measured).
- On an iPad, with the library panel at each width it can have and the grid's layout over the real catalog, these shares of tiles stretch their thumbnail more than 1.1×, slightly soft, and more than 1.3×, clearly soft with under half the fine detail kept (measured):
  - At 480 px: 0 to 6% and none at 160 px rows, 2 to 9% and 0 to 7% at 200, 8 to 27% and 2 to 8% at 240, and 33 to 63% and 8 to 27% at 300.
  - At 720 px: none up to 200 px rows, 0 to 1% and none at 240, and 0 to 8% and 0 to 1% at 300.
  - At 960 px: none up to 300 px rows.
- A larger size adds 0 to 10 ms per video thumbnail and 5 to 15% per photo thumbnail, since seeking and decoding the source take most of the time (measured).
- Thumbnail files grow about 1.8× for videos and 2.0× for photos at 720 px, and 2.6× and 3.4× at 960 px (measured on 18 samples).
- At those rates the library's thumbnails would take about 2.4 GB at 720 px and 3.9 GB at 960 px (inferred).
- A tile's download grows with its file, and at the default 160 px rows a 960 px thumbnail has up to three times the pixels a tile needs along its long edge on a 2× screen (inferred).
- One video thumbnail reads a median of 1.7 MB of its file, and a photo reads its whole file, a median of 2.8 MB (measured).
- A rebuild of every thumbnail takes about 2 to 3 hours, at about 0.2 s per video over the NAS, from six videos in one refresh, and about 0.2 s per photo (inferred).

#### Acceptance

- Thumbnails come out at the chosen long edge, and a smaller video keeps its own size, in thumbnail generation tests.
- Photo thumbnails keep more fine detail than with the linear filter, in thumbnail generation tests.
- The first refresh after the update rebuilds every thumbnail once and carries on after an interruption, and later refreshes rebuild none, in refresh pipeline tests.
- `dotnet build ReelRoulette.sln` and `dotnet test ReelRoulette.sln` pass.

#### Release checks

- Manual: On the iPad, library tiles at the largest zoom look sharp after the first refresh following the update.
- Agent: The release notes say that the first refresh after updating rebuilds every thumbnail and takes a few hours.

### M17b1 - Server Robustness Findings

- **Status**: ⏳ Planned
- **Goal**: Close the server robustness findings that no other milestone owns, so a stalled or unreadable drive or share cannot stall or fail a refresh, deleted and system files never become items, and the server does no needless work.

#### Scope

- Storage:
  - Stalled source: the refresh stops working on a source whose storage stops responding, keeps that source's items as they are, and logs a warning, instead of crawling on. Decides the threshold and whether the rest of the run continues.
  - Two stats per file: the fingerprint stage's check loop stats each file once, or takes each file's size and write time from the walk.
  - Unreadable folder: a subfolder the server can't read no longer fails the refresh. The walk goes folder by folder, keeps the items under a folder it can't read as they are, and logs a warning.
  - Hidden and recycled files: the walk skips hidden files and folders, AppleDouble `._` files, and the NAS recycle and index folders `#recycle`, `@eaDir`, and `.Trash-*`, so files deleted to a recycle bin and system files never become items.
- Needless work:
  - Telemetry reads: `ApiTelemetryService` keeps a ring buffer that reads newest first.
  - Session list under lock: `ServerSessionStore.GetActiveSessions` copies the records under the lock and sorts outside it.

#### Traps

- Storage:
  - Stalled source: the source walk (`EnumerateMediaFiles`, which calls `Directory.EnumerateFiles` with `AllDirectories`) and the fingerprint stage's check loop have no timeout and run synchronously on one thread pool thread.
  - With the media on a soft CIFS mount whose server answered slowly, the largest source's walk took 17 min 48 s against 8.5–15 s normally, the check loop advanced one file every 50–65 s, and the run took 48.5 min against 3.5–6.5 min (measured).
  - `Directory.EnumerateFiles` with `AllDirectories` throws on an I/O error rather than returning a partial list.
  - A source whose folder lists no media files while the library holds items from it already keeps them, with a `last.log` warning.
  - Two stats per file: the check loop calls `File.Exists` and then `new FileInfo` for every item, and on a 49,100-item library on a CIFS share it takes 3.4–4.6 min (measured).
  - On a CIFS mount with a 1 s attribute cache (`actimeo=1`), the second stat is answered from the client's cache, so the share sees about one request per item, about 49,500 a run at 4.2–5.6 ms each (inferred, from the kernel's CIFS operation counters).
  - So statting each file once saves few share requests on such a mount, while reading size and write time in the walk, right after each folder is listed, is answered from the attribute cache the listing fills and spares about one share request per item (inferred).
  - The walk (`EnumerateMediaFiles`) returns only paths and reads no size or write time.
  - Unreadable folder: a subfolder with permissions `000` makes the walk throw `UnauthorizedAccessException` (measured), and nothing catches it, so every refresh fails at "Refreshing sources failed." and no later stage runs for any source.
  - Setting `IgnoreInaccessible = true` alone would make the unreadable folder's items look missing, so refresh would remove them.
  - Unreadable folder: the source stage can list the sources twice, and it can move a missing item to another source, not only remove it. So items under a folder that can't be read in either listing must stay out of matching as well as removal. Until then, a folder that can't be read only in the second listing also fails the refresh, before it saves anything.
  - The tests also run on Windows in CI, where a folder can't be made unreadable with Unix permissions (inferred).
  - Hidden and recycled files: the walk skips no folders. A walk returned `._d.mp4`, `.hidden/b.mp4`, `#recycle/c.mp4`, and `a.mp4` (measured).
  - A file deleted through the app, or on a NAS whose recycle bin is on, can come back from `#recycle` as a new or moved item, and an AppleDouble `._` file becomes a video that can't play (inferred).
  - On Linux, .NET reports a name starting with a dot as hidden, and `EnumerationOptions` skips hidden and system entries by default, while the `SearchOption` overload the walk uses skips nothing (inferred).
  - On Windows, an AppleDouble `._` file written over SMB isn't marked hidden, so skipping it takes a name rule (inferred).
  - No item in the user's catalog sits in `#recycle`, `.Trash-*`, `@eaDir`, a dot-folder, or a `._` file: 0 of 49,778 (measured), so skipping them removes nothing today.
- Needless work:
  - Telemetry reads: `ApiTelemetryService.GetIncoming` and `GetOutgoing` call `Reverse()` over the whole queue on every control status poll.
  - Session list under lock: `ServerSessionStore.GetActiveSessions` filters, sorts, and projects inside the session lock.

#### Acceptance

- A refresh stops working on a source whose storage stops responding, keeps that source's items, and logs a warning, in its finding's tests with a source whose walk stalls and one whose file checks stall.
- The refresh stats each file once, in the walk or in the check loop, in its finding's test.
- A refresh with an unreadable subfolder refreshes the rest of the source, keeps that folder's items, and logs a warning, in refresh pipeline tests with an unreadable folder.
- The walk skips hidden entries, `._` files, and `#recycle`, `@eaDir`, and `.Trash-*` folders, in refresh pipeline tests of each.
- Each finding above is fixed or explicitly declined with a reason in this entry.
- Each fixed finding has a test.
- `dotnet test ReelRoulette.sln` passes.

#### Not included

- The server's own settings findings (partial posts, the non-atomic write, and the silent load failure), which is Server Settings Robustness, since the admin section saves server settings from any device.
- Logging slow sources and refresh durations, which is Server Instrumentation.
- The server's known bugs, which `ISSUES.md` lists.

### M17b2 - Failed Thumbnail Memory

- **Status**: ⏳ Planned
- **Goal**: A thumbnail that fails isn't made again on every refresh until its file changes, so a file that can't be thumbnailed isn't read from the share again at each refresh.

#### Scope

- The catalog remembers a failed thumbnail with its file's size and write time, and the refresh tries it again only once either changes.
- A thumbnail remembered as failed still counts as failed in each refresh's summary, as Library Refresh Progress and Summary shows a failure that happens again on every refresh in every summary.
- `CONTEXT.md` describes when a failed thumbnail is tried again.

#### Traps

- A failed thumbnail stores no revision, so the next refresh tries it again (`RefreshPipelineService.cs`).
- A photo SkiaSharp can't decode is read whole from the share each time, and a video that fails runs ffmpeg up to six times, with up to 30 s each (inferred).
- Remembering a failure takes columns the items table doesn't have, so it extends v0.19.0's one catalog upgrade step, which the release's first milestone to change the catalog adds (inferred).

#### Acceptance

- A failed thumbnail isn't tried again until its file's size or write time changes, in refresh pipeline tests.
- A thumbnail remembered as failed still counts as failed in the refresh's counts, in refresh pipeline tests.
- `dotnet test ReelRoulette.sln` passes.

### M17c - Catalog Write Speed

- **Status**: ⏳ Planned
- **Goal**: A catalog write no longer pays a flush to disk each, so bulk changes such as adding thousands of files or a metadata backfill spend seconds on writes rather than minutes.

#### Decisions

- The catalog session holds one connection open for its life, a keeper connection, rather than turning on connection pooling, since a running-server import or restore has to release every connection before it renames files, and the global pool is harder to release on Windows.
- Each refresh stage writes an item's changes in one commit.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Keeper connection | ⏳ Planned | One connection the catalog session holds open, so closing a call's own connection no longer flushes the log to disk. |
| One commit per item | ⏳ Planned | Each refresh stage's writes for an item in one commit. |
| Position index | ⏳ Planned | An index on `items.position` in a new catalog schema step, so adding an item no longer reads every row. |

#### Keeper connection slice

**Scope**

- `LibraryCatalogSession` opens one connection when it starts and holds it until it is disposed, so no call's own connection is ever the last one open.
- A running-server library import or backup restore releases the keeper before it renames the database files and opens it again afterwards.
- `tools/scripts/copy-live-data.sh` copies the catalog with a read-only `.backup` while the server's `-wal` and `-shm` already exist, through SQLite's own locks, instead of waiting for no `-wal`, keeps its immutable copy for a catalog with no `-wal`, as when the server is stopped, and still creates no file in the data folder.

**Traps**

- `ConnectionString` sets `Pooling = false` (`LibraryCatalogStore.cs`), every session call opens and closes its own connection, and nothing holds the database open between calls.
- Closing the last connection makes SQLite checkpoint the log into the database, flush it to disk, and delete `-wal` and `-shm`.
- Pooling has been off since the catalog's first commit (f7e0028), with no recorded reason, likely so Windows tests can delete their temp folders (inferred).
- On a 49,001-item catalog, 300 `SetFileSize` calls took 25.8–26.2 ms each with no other connection open, and 0.18 ms each with one read-only connection held open (measured).
- 200 `InsertItem` calls took 28.9–29.3 ms each with no other connection open, and 3.7–5.2 ms each with one held open (measured).
- A user's single clicks each pay the 26 ms, which nobody notices.
- Admin Library Catalog Transfer's Report slice lists the catalog session and its SQLite connections among the holders its running-server import stops before a replace, including how the connections close before the rename on Windows.
- `tools/scripts/copy-live-data.sh` backs up the catalog from an immutable open, which takes no locks, so it copies only while no `-wal` file exists and fails after waiting 30 s.
- With the keeper holding the catalog open, `-wal` always exists, so every run of that script would wait its 30 s and fail (inferred).
- It avoids a read-only open because one creates `-wal` and `-shm` beside a catalog that has none and leaves them there (measured).
- While another connection holds the catalog open, a read-only `.backup` creates no new files and copies that connection's committed writes, and once that connection closes only `library.db` is left (measured).
- `test-scripts.ps1`'s case "waits while a connection holds the catalog open, and copies what it wrote" expects that wait, so it changes with the script.

**Acceptance**

- The session keeps one connection open between calls, so the log file stays after a write, in catalog session tests.
- Import or restore releases the keeper before it renames files and opens it again afterwards, in server tests of running-server import and restore.
- The copy script copies a catalog that a connection holds open without waiting, with that connection's committed writes and no new file beside the catalog, in a `test-scripts.ps1` case run with a held-open connection.
- Each test still deletes its temp folder, in the Core tests on the Windows CI run.
- `dotnet test ReelRoulette.sln` passes.

#### One commit per item slice

**Scope**

- Each refresh stage writes an item's changes in one commit: a hashed fingerprint's, a new or removed file's, and each later stage's result.
- Each commit still bumps the catalog's revision once, and each stage still writes only its own columns.

**Traps**

- `PersistHashedFingerprint` makes 3 commits per item (`RefreshPipelineService.cs`).
- Moved items are already saved up to 1,000 in one commit, through `LibraryCatalogSession.MoveItems`.
- Each new file, removed file, thumbnail, duration, and loudness result is its own commit.
- At 26 ms a commit, adding files costs about 1.5 min of commits per 1,000 files on top of hashing, and a metadata backfill of every item about 21 min at 49,000 items (inferred, from the measured cost).
- A normal refresh changes few items, and Server Robustness Findings measured normal runs at 3.5–6.5 min, mostly the walk and the file checks on the share.
- Stage writes touch only their own columns, so a user's favorite, tag, or rating made mid-stage stays, which refresh pipeline tests check.
- Every write bumps `catalog_meta.revision` in its own transaction, which keeps the list counts' cache correct.
- Admin Source Management relies on a canceled run keeping what it wrote, since every refresh write commits per item, or per 1,000 moved items or name sort keys.

**Acceptance**

- The catalog revision rises once per item in each stage that changes it, since the thumbnail, duration, and loudness stages each still write their own commit, in refresh pipeline tests of a hashed, a new, and a removed file.
- A user's favorite, tag, or rating made mid-stage still stays, in the existing refresh pipeline tests.
- `dotnet test ReelRoulette.sln` passes.

#### Position index slice

**Scope**

- v0.19.0's one catalog upgrade step adds `idx_items_position` on `items(position)`, extending the step if Failed Thumbnail Memory added it first.
- `WriteEmptyDatabase` creates the same index.

**Traps**

- `InsertItem` calls `NextPosition`, which runs `SELECT MAX(position) FROM items` (`LibraryCatalogSession.cs`), and `items.position` has no index.
- That query took 2.3–3.3 ms on 49,000 items, reading the table with no index, and is most of an insert's 3.7–5.2 ms with a connection held open (measured).
- The schema-equality test compares an upgraded catalog's indexes and their SQL with a new one's (`Open_OlderCatalog_UpgradesToTheCurrentSchemaAndKeepsItsItems`).

**Acceptance**

- An upgraded catalog and a new one both have `idx_items_position`, in the schema-equality test.
- `NextPosition`'s query uses the index, in a catalog test of its query plan.
- `dotnet test ReelRoulette.sln` passes.

## v0.20.0 — Accounts

Require an account PIN from other devices, with per-user source access and each account's own library data.

### M18a1 - Source Access Policy

- **Status**: ⏳ Planned
- **Goal**: Every path that reads or serves library items asks one server-side source access policy, which allows everything until per-user permissions exist.

#### Scope

- One policy takes the request's session context and returns the sources it may see.
- It is applied on every item path: library list query, `/api/library/query-ids`, `/api/library/item-summary`, random selection, `/api/random/cycle`, item play, `GET /api/media/{token}`, `GET /api/thumbnail/{itemId}`, `POST /api/library/item`, the tag-editor model, auto-tag and duplicate scans, library stats, the TMDB fetch, and `GET /api/sources`.
- The default policy allows every enabled source, so behavior does not change.
- A request's sources are those the policy allows and its profile shows, so a profile can only narrow what the policy allows.

#### Traps

- Source enabled state is applied by separate SQL conditions in list query, random selection, and item play.
- Library Profiles adds the active profile's sources as one condition in `BuildWhere`, outside the filter, which the list query, its counts, and random selection share, and Auto Tag's scan has a copy of it.

#### Acceptance

- Every listed path goes through the policy, and a test policy that denies a source hides that source's items on every one of them, in a denying-policy test per listed path.
- Current behavior is unchanged with the default policy, in the existing tests of each listed path.
- Docs separate implemented source state from future per-user access, checked by reading them.
- `dotnet test ReelRoulette.sln` passes.

#### Not included

- Accounts, which is Account Store.
- Per-user grants and their admin UI, which is Per-User Source Permissions.

### M18a2 - Account Store

- **Status**: ⏳ Planned
- **Goal**: Accounts live in their own server store, separate from the library catalog.

#### Scope

- Accounts are not stored in `library.db`, since catalog export, import, and backups copy or replace that whole file, so accounts there would ship PIN hashes inside every export and be replaced by every import.
- Accounts are stored in their own SQLite database in the server data folder (for example `accounts.db`), resolved through the server data folder helper.
- What catalog transfer does with accounts:
  - Catalog export and the catalog checkpoint do not contain accounts.
  - Catalog import replaces the catalog and leaves accounts as they are.
  - Catalog backups do not contain accounts.
  - The account store keeps its own backup copies on the catalog backup schedule, in separate files that a catalog restore does not touch.
- The catalog refers to accounts by id, since Per-Account Library Data keeps each account's library data in `library.db`, while account records and PIN hashes stay in this store.
- Account records: stable id, name, color, level (admin or user), and a bcrypt or Argon2 PIN hash.
- No custom, fast, or reversible PIN storage.
- Multiple admins are allowed.
- No default account is seeded. A store with no accounts is the first-run setup state.
- Per-account, per-device failed attempts, with a one-hour lockout after 10 failures.
- There is no guest account.
- The schema keeps account identity stable across name and PIN changes, since source permissions will reference account ids here and source ids in the catalog, and the catalog's per-account data will reference account ids.

#### Acceptance

- Accounts persist in their own store with stable id, name, color, level, and a bcrypt or Argon2 hash, and no plaintext PIN, in store tests for creation, hashing, and levels.
- A new store has no accounts, and no default account or PIN exists, in a store test of an empty new store.
- Catalog export contains no account data, catalog import leaves accounts unchanged, and catalog backups contain no account data, in tests that a catalog export, import, and backup neither contain nor change accounts.
- The account store has its own backups, and a catalog restore does not touch them, in store tests for backups.
- Failed attempts are tracked per account and device, with a deterministic lockout end, in store tests for lockout.
- The docs describe account storage, backups, and the empty first-run state without describing login flows as implemented, checked by reading them.

#### Not included

- Handling the first-run setup state, which is Admin First-Run Setup.
- Trusting localhost connections as admin without an account session, which is PIN Login API and Sessions.

### M18b - PIN Login API and Sessions

- **Status**: ⏳ Planned
- **Goal**: LAN and remote clients log in with an account PIN and get a session; localhost stays trusted.
- **Depends on**: Account Store.

#### Scope

- A login route: the client sends account id, device id, and PIN, and gets a per-client session token on success.
- Sessions are not persisted; clients log in again after a restart.
- The server enforces lockout and returns lockout state and remaining time.
- Defines logout, session invalidation, and how account identity reaches HTTP and event stream handlers.
- Localhost trust: a direct localhost connection is trusted as admin and needs no PIN.
- A request through a reverse proxy is not localhost.
- There is no general auth-off mode once accounts exist: the API `AuthMode` `Off` setting and running without a shared token no longer open the API to LAN clients.
- Remove pairing and the shared pairing token, with no migration; old pairing cookies and tokens fail.
- Remove query-string tokens.
- Compare session tokens in constant time.
- Login, lockout, logout, and session outcomes are logged as structured entries, without the PIN or session token.

#### Traps

- `AllowLegacyTokenAuth` defaults to `true`, accepting tokens via query string.
- Secrets are compared in non-constant time.

#### Acceptance

- A correct PIN returns a session tied to the account, client, and device, in server tests for login.
- Failed PINs count per account and device, lock out for one hour after 10 failures, and return lockout details, in server tests for wrong PIN, lockout, and its expiry.
- Sessions do not survive a server restart, in server tests for restart.
- Direct localhost requests work without a session; LAN, remote, and proxied requests need one, in server tests for localhost and proxied requests.
- No setting turns authentication off for LAN or remote clients, in server tests.
- Pairing, the shared pairing token, and query-string tokens are no longer accepted, in server tests that reject old pairing tokens.
- Logout ends the session, in server tests for logout.
- Login, lockout, logout, and session outcomes each write a structured entry with no PIN or session token, shown by a captured entry for each.
- OpenAPI and `docs/api.md` describe the login and session payloads and the lockout error, checked by reading them.

### M18c - Auth Cutover for API and Admin

- **Status**: ⏳ Planned
- **Goal**: Every API route, the event stream, and the admin section require an account session from LAN and remote clients, and the separate control token is gone.
- **Depends on**: PIN Login API and Sessions.

#### Scope

- Require a session on every API and control route and on the event stream for non-localhost requests.
- The WebUI's files stay open without a session, as Reverse Proxy and HTTPS Access left them, so WebUI Login Gate can load before login.
- The admin section uses admin account sessions and no longer accepts the control token added in v0.14.0.
- Remove the control token, its setting, and its prompt, including the `adminAuthMode` field on `/control/settings` and in `core-settings.json`.
- No session or token is accepted as a query parameter.
- `GET` and `POST /api/web-runtime/settings` become admin-only.
- Admin-only operations (control plane, source and item management, catalog transfer, account administration) reject user-level accounts.
- Settings reads no longer return secrets.
- Remove pairing and control-token flows from clients, docs, and contracts. The pairing and control-token problems listed in Traps go with them.
- The `reelroulette-dev-token` default leaves `appsettings.json` and the `-PairingToken` parameter of `run-server.ps1`.
- Session secrets that replace the pairing token must not be passed to a restarted server as an environment variable.
- Remove `/runtime-config.json`, which without `pairToken` returns only the page's own address: the WebUI calls the API and the event stream on its own origin. The server's endpoint and `WebRuntimeConfig`, the WebUI's `src/config/runtimeConfig.ts`, the startup error screen that reports a config that didn't load, and their tests, docs, the WebUI `README.md`'s example, and `verify-web-deploy.ps1`'s check of the route go with it.
- The login flow that replaces the WebUI's pairing request returns a typed result on every failure.
- Localhost trust holds only for a request whose `Host` is `localhost`, a loopback or literal IP address, the mDNS name, or the machine's name. The check applies only to that trust, so a Tailscale or proxy name still reaches the server as another device.
- A request that changes state is refused when its `Origin` names another site.
- Every page is sent with `frame-ancestors 'none'`, so no other site can frame it.
- `/control/status` stops sending each session's cookie value: `MapSessionSnapshot` drops `SessionId`, since nothing reads the session lists: the WebUI never reads `apiSessions` or `controlSessions`, and admin's Connected clients shows only their counts.

#### Traps

- v0.14.0 kept the `adminAuthMode` field read-only (always `TokenRequired`, posted values ignored) so the contract changes only once.
- `/api` routes still accept the API pairing token as a `token` query, and `GET /api/pair?token=` pairs with it, which puts the token in URLs and in the default request log.
- v0.14.0 stopped accepting the control token in a query and made `/control/pair` POST-only, but left `/api` for this cutover.
- `/api/web-runtime/settings` is on the API plane, so any LAN caller with the API pairing token, which `/runtime-config.json` gives to every device pairing already accepts, can turn WebUI auth off, change the port or remote connections, and read the shared token.
- `/api/web-runtime/settings` stayed on the API plane because the desktop called it from other machines, and Desktop Client Removal removed the desktop.
- `/runtime-config.json` builds `apiBaseUrl` and `sseUrl` from the scheme and host the caller used, which are always the page's own origin, directly or through a proxy, and adds `pairToken` only for a caller that pairing already accepts.
- Auth and secret fields in settings DTOs encourage credential leakage; `GET /control/settings` returns the admin token.
- `LocalRequest.IsLocal` (`Hosting/LocalRequest.cs`) trusts any direct loopback connection with no check of `Origin`, `Sec-Fetch-Site`, or `Host`, `AllowedHosts` isn't set, and no CORS, CSP, or `X-Frame-Options` header is sent (measured).
- So a hostile page open in the server PC's browser can send body-less `no-cors` POSTs to `/control/stop`, `/control/restart`, `/control/update/*`, and `/api/show-in-file-manager/{id}`, while routes that need a JSON body answer it 415 (inferred).
- Through DNS rebinding, such a page could read `/control/settings`, token included, and post to `/api/library/delete-files`, and it could frame the admin section (inferred).
- `MapSessionSnapshot` (`ServerHostComposition.cs`) copies each API and control session's `SessionId`, which is its `rr_paired` or `rr_admin` cookie value (`ServerSessionStore.cs`), into `/control/status` (measured), and those cookies stay valid for 720 hours.
- Pairing and control-token problems that go with those flows:
  - Two pairing secrets drift apart: `/api/pair` checks `ServerRuntimeOptions.PairingToken`, while the admin section saves `WebRuntimeSettings.SharedToken`, `src/core/ReelRoulette.ServerApp/Hosting/ServerAppHost.cs` starts with `SharedToken ?? PairingToken`, and `RestartCoordinator.LaunchReplacement` in `RestartCoordinator.cs` passes that to a restarted server. Editing the shared token has no effect until a restart, then silently changes the pairing token.
  - `WebRuntimeSettings.AuthMode` is saved by `CoreSettingsService.UpdateWebRuntimeSettings`, but `ServerPairingAuthMiddleware` reads only `RequireAuth`, which the server sets from `AuthMode` only at startup, so setting it to `Off` changes nothing until a restart.
  - `RestartCoordinator.LaunchReplacement` in `src/core/ReelRoulette.ServerApp/Hosting/RestartCoordinator.cs` passes the token to the child as the `CoreServer__PairingToken` environment variable, which other local users can read from `/proc/<pid>/environ` on Linux.
  - The same `reelroulette-dev-token` default is in `src/core/ReelRoulette.ServerApp/appsettings.json` and the `-PairingToken` parameter of `tools/scripts/run-server.ps1`.

#### Acceptance

- LAN and remote requests without a valid session get a deterministic auth error on every API and control route and on the event stream, in authorization tests across library, playback, source, event stream, and admin routes for localhost, admin, user, and no session.
- The admin section uses account sessions, and no control token is accepted anywhere, in the authorization tests for admin routes.
- User-level accounts are refused on admin-only operations, in the authorization tests for user sessions.
- LAN and remote requests to web runtime settings without an admin session are refused, in the authorization tests.
- No settings response contains a secret, and `/control/status` carries no session's cookie value, in server tests.
- Localhost trust holds only for the local Host names, a Tailscale or proxy name still reaches the server as another device, and a state-changing request from another site's `Origin` is refused, in authorization tests of the Host and Origin checks.
- Every page carries `frame-ancestors 'none'`, in server tests of the response headers.
- Active docs no longer describe pairing or control tokens, checked by reading them.
- The WebUI loads and reaches the API and the event stream on its own origin, and the server no longer serves `/runtime-config.json`, in WebUI tests and a server test for the route.

#### Not included

- External programmatic API access.

### M18d - Admin First-Run Setup

- **Status**: ⏳ Planned
- **Goal**: The first admin account is created in the admin section, from localhost directly or from another machine with a one-time setup code, before any LAN or remote client can log in.
- **Depends on**: Auth Cutover for API and Admin.

#### Scope

- There is no default account and no default PIN.
- First-run setup state is an account store with no accounts.
- In that state, the server generates a random one-time setup code from a cryptographic random source on start, writes it to the server log, and shows it in the admin section opened on localhost.
- Each start without accounts makes a new code, and the previous one stops working.
- The setup code is the only secret the server writes to its log, and only while no account exists. The structured log privacy rules carry it as their one documented exception.
- From localhost, the admin section opens straight into setup and needs no code.
- From another machine, the admin section shows only a setup code prompt, and only the setup route accepts LAN or remote requests until setup finishes.
- Setup creates the first admin account with a name and a PIN.
- The code stops working as soon as the first admin account exists, and the server no longer generates or logs one.
- Failed code attempts count per device, with the same one-hour lockout after 10 failures as PIN login.
- The code is compared in constant time, and it never appears in a URL.
- WebUI login from LAN or remote devices is blocked until setup is done, with a message pointing to setup in the admin section. Localhost keeps working.

#### Acceptance

- Setup state is detected from the account store and ends when the first admin account exists, in server tests.
- On start with no accounts, a new setup code is written to the server log and shown in the admin section on localhost, and the previous code is refused, in server tests of code generation, logging, and replacement on restart, and the admin section UI test for setup from localhost.
- Localhost setup needs no code. Setup from another machine needs the current code, and wrong codes lock that device out after 10 failures, in admin section UI tests for setup from localhost and from another machine with the code, and server tests of constant-time comparison and lockout.
- Once the first admin exists, the code is refused and no new code is generated or logged, in server tests of refusal after the first admin exists.
- LAN and remote WebUI logins report setup-incomplete and are refused until setup finishes, in server tests of setup-only access before setup.

#### Release checks

- Manual: On a fresh install, LAN login is blocked until the first admin is created: from localhost without a code, and from another machine only with the setup code from the server log; the code is refused afterwards.

### M18e1 - Per-Account Library Data

- **Status**: ⏳ Planned
- **Goal**: Each account has its own favorites, blacklist, ratings, play history, tags, categories, presets, and profiles, and the library's data from before accounts belongs to the first account.
- **Depends on**: Account Store, Auth Cutover for API and Admin, so every request and event stream names its account, and Admin First-Run Setup, whose first admin account takes the existing data.

#### Scope

- A catalog schema step moves the library's existing favorites, blacklist, ratings, play counts and last played, playback history, item tags, tags, categories, presets, and profiles, with their sources and visibility, to the first account.
- Favorites, the blacklist, ratings, play counts, and last played move out of `items` into rows per account and item.
- No global tags or presets remain: each account has its own.
- Settings and randomization presets become each account's own, as filter presets do, and each profile keeps its settings, randomization options, current filter, and shuffle cycle as it moves to its account.
- The catalog refers to accounts by id, and account records and PIN hashes stay in the account store, as Account Store keeps them.
- The step gives the existing data a reserved first-account id, since a catalog upgrades when the server starts, before setup has created any account, and the first admin account that setup creates takes that id.
- The first account is always an admin, and a direct localhost connection, which PIN Login API and Sessions trusts as admin, uses it.
- The first account takes the default profile's name and color, and from then on each account's default profile has the account's name and color.
- A new account starts with no favorites, ratings, history, tags, categories, or presets, and with one default profile.
- Item-state, rating, playback, tag, preset, and profile events, and Other devices popups, go only to the same account's devices.
- Random picks, with every option, library stats, and Auto Tag use the account's own data.
- A profile's sources come from those its account may see.
- Decides what a catalog import or a backup restore does with data for account ids the account store doesn't have.
- Decides whose favorites, ratings, plays, and tags duplicate review shows and Select Best compares.
- Decides whether resume positions, which Resume Position and Play Recording keeps per server, become per account.

#### Traps

- Favorite, blacklist, play count, and last played are columns of `items`, and Item Ratings adds the rating there too.
- `item_tags`, tag visibility, and stored filters are keyed by tag id, so each account's tags need no keys by folded name (inferred).
- Every event goes to every subscriber through one shared history of 512 events (`ServerStateService.cs`), so sending events per account needs a filter per subscriber.
- Each profile's shuffle cycle is in the catalog, keyed by its profile's id (`profile_picks` and `profile_recent_picks`), so it moves to an account with its profile.
- Account Store keeps accounts out of `library.db`, so catalog export carries no PIN hashes and import doesn't replace accounts.

#### Acceptance

- A catalog from before accounts opens upgraded with all its data under the reserved first-account id, and the first admin account setup creates owns it, in catalog upgrade tests and server tests of setup.
- Two accounts' favorites, blacklist, ratings, history, tags, categories, presets, and profiles stay apart, in server tests for each kind of data.
- A new account starts with only a default profile, in server tests of account creation.
- A direct localhost connection uses the first account, in server tests of localhost requests.
- Events and Other devices popups reach only the same account's devices, in server tests of the event stream and WebUI tests of the popups.
- Random picks and library stats use the account's own play history and ratings, in server tests of random selection and library stats.
- A catalog import or a backup restore handles data for unknown account ids as this entry decides, in server tests of import and restore.
- `dotnet test ReelRoulette.sln` and `npm run verify` pass.

#### Not included

- Switching accounts from the header, which is Account and Profile Picker.

### M18e2 - WebUI Login Gate

- **Status**: ⏳ Planned
- **Goal**: The WebUI asks for a PIN before any library or player surface when it is not opened from the server machine.
- **Depends on**: PIN Login API and Sessions, whose login route, sessions, and lockout it uses, and Admin First-Run Setup, whose setup-incomplete answer it shows.

#### Scope

- Opened from localhost, the WebUI is trusted and shows no login.
- Otherwise, an account tile grid shows before the shell, library, player, or random controls.
- Each tile shows the account's colored circle with its first letter, in white or dark, whichever stays readable, as the profile picker shows a profile, with the account's name below.
- Selecting a tile shows a PIN prompt.
- Server-unavailable messages offer a retry.
- The gate also has a setup-incomplete message.
- No session is persisted: the user logs in on every open or reload.
- API and event stream calls carry the session after login.
- The login flow logs through the structured log API with the stable operation name `LoginSession`: account tile, PIN, and session start, never the PIN itself.
- `README.md`'s user manual covers account setup and login in place of pairing.

#### Acceptance

- From another device, no library, random, or player surface is reachable before login; from localhost, no login is shown, in WebUI tests for gating.
- Tiles show each account's colored circle, first letter, and name, in WebUI tests for login.
- Failed PINs and lockouts show clear errors, including the remaining lockout time, in WebUI tests for wrong PIN and lockout.
- Before first-run setup is done, the gate shows the setup-incomplete message, in WebUI tests for setup incomplete.
- Reloading or reopening needs a new login, in WebUI tests for reload.
- API and event stream traffic uses the logged-in session, in WebUI tests for session use.
- The login flow writes structured `LoginSession` entries with no PIN, shown by a captured entry for a login.
- `README.md`'s user manual covers first-run account setup and login, and no longer describes pairing, checked by reading it.
- `npm run verify` passes.

#### Release checks

- Manual: The WebUI from another device needs a PIN on every open and reload, on desktop and phone browsers; from the server machine it does not.

#### Not included

- Offline PWA login.
- Remember-me sessions.
- Remembered accounts.
- Biometrics.
- Switching accounts and signing out from the header, which is Account and Profile Picker.

### M18f1 - Account Administration

- **Status**: ⏳ Planned
- **Goal**: Admins create and maintain accounts in the admin section.
- **Depends on**: Admin First-Run Setup and Per-Account Library Data, whose first account it protects.

#### Scope

- An admin-only Access Control section in the admin section:
  - lists accounts with name and level,
  - adds accounts with name, level, and initial PIN,
  - edits name and level,
  - resets a PIN,
  - removes accounts.
- The last admin cannot be removed or demoted.
- The first account, which owns the library's data from before accounts and which a direct localhost connection uses, cannot be removed or demoted.
- A new account gets a random color.
- Admins change their own PIN through Self-Service PIN Change, and their own name and color through Account and Profile Picker, as users do.

#### Acceptance

- Admins can list, add, edit, reset PINs for, and remove accounts, in server tests of account changes and PIN resets, and admin section UI tests for the section.
- User-level accounts cannot reach account administration, in server tests.
- The last admin cannot be deleted or demoted, in server tests of last-admin protection, and admin section UI tests for its errors.
- The first account cannot be deleted or demoted, in server tests of first-account protection.
- Changes persist across restart and apply to later logins, in server tests of account changes and level changes.

### M18f2 - Client Robustness Findings

- **Status**: ⏳ Planned
- **Goal**: The WebUI's client and session ids never become an auth secret once login sessions exist.

#### Scope

- Client and session ids: once login sessions exist, decides whether the server derives them from the session instead, and keeps them from ever becoming an auth secret.

#### Traps

- `src/api/coreApi.ts` keeps the client id in `localStorage` and the session id in `sessionStorage`, and `sseClient.ts` puts both in the event stream URL, where proxy access logs record them.
- Neither id is a credential today, and random picks are kept by profile, not by client id.

#### Acceptance

- The finding above is fixed or explicitly declined with a reason in this entry.
- A fix has a test.
- `npm run verify` passes.

#### Not included

- The startup error markup finding, which is WebUI Preact Migration.
- Overlapping resyncs, which is Admin Source Management, since it already changes that code.
- Unchecked JSON, which is WebUI Notifications, since it already changes that code.
- Favorite and blacklist after Next, which is WebUI Multi-Select and Bulk Actions, since it already changes that code.
- The weak build check, which is New Logo and Icons, since it already changes that code.
- Known bugs in the WebUI and the dev scripts, which `ISSUES.md` lists.

### M18g1 - Account and Profile Picker

- **Status**: ⏳ Planned
- **Goal**: The header's profile picker also switches accounts, opening another account with its PIN.
- **Depends on**: Per-Account Library Data and WebUI Login Gate, whose PIN prompt it opens.

#### Scope

- The picker shows the active account at the top with its profiles below, set apart visually, then every other account alphabetically.
- Another account opens with its PIN, at the profile it last used on that device, and its profiles stay hidden until then.
- Sign out sits under the active account.
- The default profile's name and color are the account's, and its Edit Profile's General tab changes them.
- Each device remembers each account's last-used profile.
- This milestone's plan describes how the picker looks.

#### Traps

- Library Profiles' picker lists the default profile first and the others alphabetically, with Add Profile at the bottom.
- WebUI Login Gate keeps no session, so the user logs in on every open and reload.

#### Acceptance

- The picker shows the active account with its profiles, then the other accounts alphabetically, in Header screen tests.
- Choosing another account asks for its PIN and opens it at its last-used profile on that device, and a wrong PIN or a lockout shows as WebUI Login Gate's do, in WebUI tests of switching accounts.
- Sign out ends the session and shows the login gate, in WebUI tests of signing out.
- The default profile's General tab changes the account's name and color, in profile dialog tests and server tests of the account's name and color.
- The picker looks as this milestone's plan describes, checked in a spot check on a desktop browser, the iPad, and an Android phone.
- `npm run verify` passes.

#### Release checks

- Manual: On two devices, switching between two accounts from the picker asks for each PIN and shows only that account's library data and profiles.

### M18g2 - Per-User Source Permissions

- **Status**: ⏳ Planned
- **Goal**: Admins choose which sources each user sees, and the source access policy enforces it.
- **Depends on**: Source Access Policy and Account Administration.

#### Scope

- Per-source, per-user access in the admin section's Manage Sources.
- Grants are stored in the account store against account ids and catalog source ids.
- A grant for a source id that is not in the catalog (for example after a catalog import) is ignored and shown as stale in the admin section.
- Denied sources are enforced through the source access policy on every path it covers, including `GET /api/media/{token}`, `GET /api/thumbnail/{itemId}`, and `POST /api/play/{itemId}`.
- The check extends to playback sessions, so a session for an item from a denied source is refused.
- WebUI Notifications' kept-source notice leaves out sources the session's source list doesn't include.
- Admins and localhost connections see every source.
- A profile's sources are cut to the sources its account may see: a source the account loses stays in the profile's chosen list, and the policy hides it.

#### Acceptance

- Admins can grant or deny each user each source in the admin section, in admin section UI tests for permission editing.
- Denied sources and their items are invisible to that user on every policy path, in policy tests for every path with a denied source.
- A denied item cannot be streamed, played, opened in a playback session, or have its thumbnail read, even by a client that knows its id, in direct-id bypass tests.
- The kept-source notice leaves out a kept source missing from the session's source list, in a WebUI test of the notice.
- Permission changes reach active sessions through events or requery, in server tests.
- Grants survive account and source renames, and a catalog import leaves grants for missing sources inert, in server tests, including a catalog-import test for stale grants.
- A profile's library, counts, and random picks leave out a source its account may not see, even when the profile lists it, in policy tests with a profile.

#### Not included

- Groups.
- Invitations.
- Audit reporting.

### M18h1 - Self-Service PIN Change

- **Status**: ⏳ Planned
- **Goal**: Logged-in users change their own PIN from the WebUI.
- **Depends on**: PIN Login API and Sessions, whose sessions and lockout the PIN change uses.

#### Scope

- A PIN change route that needs the old PIN, the new PIN, and a confirmation.
- The flow in the WebUI Settings tab, for admins and users.
- The route reuses server hashing, validation, and lockout.
- The route never returns a PIN.
- Defines what happens to the current session after a change.

#### Acceptance

- Admins and users can change their own PIN with the old PIN, a new PIN, and a matching confirmation, in server tests of each success path.
- Wrong old PIN, mismatched confirmation, invalid new PIN, and lockout return clear errors, in server tests of each failure path and client tests for the validation messages.
- The next login needs the new PIN, in server tests.
- The flow is available in the WebUI without admin rights, in client tests.

#### Not included

- Changing the account's own name and color, which is Account and Profile Picker.

### M18h2 - Permission-Aware WebUI

- **Status**: ⏳ Planned
- **Goal**: The WebUI shows only what the server allows the logged-in user, with clear empty and denied states.
- **Depends on**: Per-User Source Permissions.

#### Scope

- WebUI source lists, library browse, random playback, and item playback rely only on what the server returns for the session.
- The profile dialog's Sources tab lists only the sources the server returns for the session.
- The header's admin icon, always visible before accounts, shows only to admins, including localhost, which is trusted as admin.
- The admin section is reachable only by admins.
- Messages for a user with no visible sources and for an item that becomes inaccessible.
- Docs and the testing checklist are updated for per-user source visibility.

#### Acceptance

- The WebUI never shows denied sources or plays denied items, and the profile dialog's Sources tab lists only the session's sources, in WebUI tests for hidden sources and inaccessible items.
- Permission changes made in the admin section reach open WebUI sessions through events or requery, in WebUI tests.
- Client filtering cannot widen what the server returns, in WebUI tests.
- Users without admin rights do not see the admin icon and cannot open the admin section, in WebUI tests for the admin icon's and admin section's visibility.

#### Release checks

- Manual: An admin and a user account in the WebUI on two devices see only their allowed sources, and a permission change in the admin section reaches both without a reload.

#### Not included

- Client requests for source access.
- Approval workflows.
- External sharing.

## v0.21.0 — Interface Polish

A UI cleanup, themed tooltips, animations, custom shortcuts, player zoom, and smaller touches across the WebUI.

### M19a - WebUI Cleanup and Tooltips

- **Status**: ⏳ Planned
- **Goal**: The app's screens are tidier and show less text, with explanations moved into tooltips that the app draws in its own theme and also shows on a long press, so icon names, explanations, and disabled buttons' reasons can be read without a mouse.

#### Scope

- The general UI cleanup the user wants, whose list, with its acceptance criteria, is settled with the user and added here before this milestone starts.
- The app draws every tooltip itself, in the app's theme, so desktop hover tooltips follow the theme instead of the browser's, and a long press on a touch screen shows the same tip.
- On a touch screen, long-pressing any element with a tooltip shows it as a tip beside the element, icon names, explanations, and disabled buttons' reasons alike.
- Explanations across the app, such as each setting's hint and each choice's description, move into the tooltip of the control or choice they explain: in the Settings, Filter, and Randomization tabs, profiles, Auto Tag, and admin.
- Warnings, such as admin's "Turn this off while moving files around.", instructions, such as Edit Layout's, empty messages, and errors stay visible.
- This milestone's plan lists which explanations move and which stay, and where one that belongs to no one control goes, such as "Shortcuts do nothing while you type in a text field."
- No explanation moves onto an element whose long press opens a context menu, so every one can be read on a touch screen.
- The tip shows while the press is held and for about 1.5 seconds after release.
- A long press that shows a tip never also presses, checks, or chooses what it's on.
- Elements that already use holding, a long press, or a drag keep their behavior:
  - Dragging presets and tag categories.
  - Moving and resizing cards in admin's Edit Layout.
  - Resizing the panels.
  - Dragging tab icons and panels.
  - The rating stars, the sliders, the loop markers, and the color picker.
  - Swiping a popup away.
  - The player's taps and swipes.
  - Opening context menus.
- The blocked Apply keeps its press-to-show notice.
- This milestone's plan describes how the tip looks.

#### Traps

- Tooltips are `title` attributes, which a phone or tablet doesn't show, so the blocked Apply shows its reason in a notice when pressed instead (`blockedReason` on `HeldButton` in `src/ui/FieldValidation.tsx`).
- `HeldButton` gives a disabled or held action's reason as its `title`.
- The app's tooltips are `title` attributes in most of the components under `src/ui/`, and two the library grid sets itself: a tile's file name and its check icon's "Select" or "Deselect" (`libraryGridTile.ts`).
- `title` is also a heading's text on `Section` and `NameDialog`, and a choice's name on `Choice` (`SettingControls.tsx`), so a search for `title` finds more than tooltips.
- A `title` is also an element's accessible name when it has no other, and the UI rules keep controls' accessible names, so an element named only by its `title` needs its name kept another way.
- Tests read tooltips through `title` in many files under `src/test/`, most in `screens/`, with Testing Library's `getByTitle` and its variants, `getAttribute("title")`, `.title`, and `[title='…']` selectors.
- The Settings and Randomization tabs share the controls that show a setting's `hint` as text under it and a choice's `description` as text under its label (`src/ui/SettingControls.tsx`).
- Most other explanations are `setting-hint` and `filter-hint` paragraphs of their own, but both classes also show text that stays: `setting-hint` shows warnings, and `filter-hint` empty messages and errors.
- While Enhanced audio is off, Compression's and Loudness normalization's hints give the reason their checkboxes are disabled, "Needs Enhanced audio.", instead of their explanations (`src/ui/SettingsTab.tsx`).
- The loudness target's choices describe their LUFS values, and Automatic its measured baseline, rather than explaining the choice (`src/ui/SettingsTab.tsx`).
- A disabled button gets no pointer or click events in some browsers, so its long press has to be caught around it (inferred).
- Outside text fields, the app already stops the browser's own menu (`src/ui/menuOpener.ts`) and text selection (`styles.css`) on a long press.
- Safari's callout on a long press is turned off only on context menus' surfaces, drag handles, and the cards in admin's Edit Layout (`-webkit-touch-callout` in `styles.css`), so it may show on other elements (inferred).
- Reordering presets and tag categories starts a drag on pointer down on a row's handle (`src/ui/Reorder.tsx`).
- Dragging a tab icon starts once the pointer moves, with no hold, so a long press held still on a tab is free for its tip.
- The drag handles, the loop markers, the color picker's square and hue bar, and admin's resize handles have both a tooltip and a drag.
- The player's taps and swipes are handled in `src/playback/mediaGestures.ts`, which ignores the click the browser sends after a swipe or a handled tap.
- A long press on a context menu's surface opens its menu, except on buttons, drag handles, the rating stars, the panels' resize handles, and the loop markers (`LONG_PRESS_SKIPS` in `src/ui/menuOpener.ts`).
- A surface can count a button as part of itself (`pressOn`), so a long press on a tag category's name, a profile's name in the profile picker, or a Log Viewer line opens its menu, even when the button has a tooltip.
- Some elements with a tooltip are on a menu's surface, so a long press opens their menu instead, such as a library tile, the header's now-playing name, Auto Tag's file rows, the update status in admin, and a turned-off source in the Filter tab.
- A turned-off source's reason is also the tooltip of its menu's disabled Only this source, so it can be read on a touch screen there.
- The click a long press ends with is stopped by the context menus' opener, in the document's capture phase (`src/ui/menuOpener.ts`), while the long-press helper only reports it (`takeClick` in `src/ui/longPress.ts`), so a second long press would have to copy that stop; it should move into `listenForLongPress` when this milestone adds its own long press.

#### Acceptance

- On a touch screen, a long press on an element with a tooltip shows its tip beside it while held and for about 1.5 seconds after release, without pressing, checking, or choosing it, in WebUI tests of long-press tips with touch pointers.
- A long press on a disabled button shows its reason, in WebUI tests of long-press tips on disabled buttons.
- Each explanation the plan moves shows as the tooltip of what it explains, in its screen's tests.
- Each explanation, warning, and instruction the plan keeps visible shows as text, in its screen's tests.
- What Scope lists as keeping its behavior, and the blocked Apply's notice, work as before, in their existing tests and WebUI tests of a long press where one shares an element with a tooltip.
- A mouse shows no tip on a long press, in WebUI tests with a mouse pointer.
- On a desktop, hovering an element with a tooltip shows the app's tip in the app's theme, and the browser shows none of its own, in WebUI tests of hover tips.
- The cleanup meets the criteria added with its list, in the tests or the spot check each one names.
- The tip looks as this milestone's plan describes, checked in the spot check.
- `npm run verify` passes, and a spot check in Firefox on the desktop, on the iPad, and on an Android phone.

#### Release checks

- Manual: In Firefox on the desktop, hovering an icon button shows the app's tip in the dark and light themes, and on the iPad and an Android phone, long-pressing an icon button and a disabled button shows the same tip without pressing it.

### M19b1 - Animations

- **Status**: ⏳ Planned
- **Goal**: The side panels, dialogs, the phone's full-screen overlays, and the bell's list open and close with short animations in one style across devices.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Animations | ⏳ Planned | The animations, with a smooth player resize and a snap behind a temporary switch for the user to choose between. |
| Resize choice | ⏳ Planned | Only the player resize the user chose, with the switch gone. |

#### Animations slice

**Scope**

- Animations for the side panels opening and closing, dialogs, the phone's full-screen overlays, and the bell's list.
- One style across devices, each animation about 150 to 250 ms.
- The app has both a smooth player resize and a snap beside the panels, behind a temporary Developer switch, for the user to choose between in the spot check.
- The switch is kept on the device, not in the profile, so it adds no profile setting and doesn't change the API contract.
- The system's reduced-motion setting turns the animations off.
- Closing has a timeout, so nothing stays open in a background tab.
- The slice's plan describes each animation.

**Traps**

- The side panels, dialogs, the phone's full-screen overlays, and the bell's list have no transition or animation in `src/styles.css`, so they open and close at once.
- Opening the second panel narrows the first when the room beside the player is short, so a smooth resize can move both panels' edges (inferred).
- Popups fade and slide in over 160 ms and field marks fade over 250 ms, and `prefers-reduced-motion` turns both off (`src/styles.css`).
- `useFadeOut` keeps a fading element rendered for `FADE_MS`, 250 ms, on a timer rather than waiting for the animation to end, and removes it at once with reduced motion (`src/ui/FieldValidation.tsx`).
- Browsers hold back animations, and the events that end them, in a background tab, so a close that waits for one can leave the element open (inferred).
- A smooth player resize changes the video's size on every frame, which may stutter on a phone or tablet (inferred).
- A phone shows the panel as a full-screen overlay, so it can't compare the two resizes.

**Acceptance**

- The side panels, dialogs, the phone's full-screen overlays, and the bell's list open and close animated, and at once with reduced motion, in WebUI tests of each with and without reduced motion.
- The animations look as the slice's plan describes, checked in the spot check.
- The user compares the two resizes on the desktop, in Firefox, and on the iPad, and chooses one, in the spot check.
- A close finishes at its timeout when its animation never ends, in WebUI tests of a close whose animation doesn't end.
- `npm run verify` passes, and a spot check in Firefox on the desktop, on the iPad, and on an Android phone.

#### Resize choice slice

**Scope**

- The resize the user didn't choose and the Developer switch go, with the code and tests only they use.

**Acceptance**

- Only the chosen resize remains and the switch is gone, checked by searching the WebUI's `src/`, not by a test.
- `npm run verify` passes.

#### Not included

- Animations for other surfaces, such as collapsing sections and tab switches, which is Animation Settings and More Surfaces.
- Settings that turn animations on or off or adjust them, which is Animation Settings and More Surfaces.
- The motion of dragging tab icons and panels, which is Two Side Panels.

### M19b2 - Customizable Keyboard Shortcuts

- **Status**: ⏳ Planned
- **Goal**: Let WebUI users rebind keyboard shortcuts in each profile while keeping the defaults.

#### Scope

- A shortcut editor in the WebUI Settings tab: it lists actions and bindings, captures keys with `Ctrl`, `Shift`, and `Alt`, detects conflicts, and resets one or all bindings.
- Bindings are kept in the profile with the other settings, and settings presets include them.
- A changed binding previews on the page and is saved with the Settings tab's Apply.
- Keys resolve through a binding map instead of fixed checks.
- Keys the browser keeps for itself cannot be bound.
- A combination with Ctrl, Alt, or Meta runs its shortcut once bound, and one bound to nothing stays the browser's.

#### Acceptance

- Rebound actions work on the page before Apply, and after Apply on every device that loads the profile, in binding-map tests.
- Discard changes puts the saved bindings back, and a settings preset keeps and loads its bindings, in Settings tab tests.
- Conflicts cannot leave two actions on one binding, in conflict tests.
- Defaults can be restored, in reset tests.
- Browser-reserved keys cannot be bound.
- `npm run verify` passes.

### M19b3 - WebUI Ratings on Tiles

- **Status**: ⏳ Planned
- **Goal**: Library tiles show each item's rating. Low priority, since the rating filters and sorts already find files by their rating, and rating badges would clutter the tiles.

#### Scope

- Each tile shows its item's rating, and an unrated item's tile shows none.
- How a tile shows its rating is settled in this milestone's plan, such as a badge beside the favorite and blacklist badges or the rating in the name bar.
- A rating change updates the tile in place when the tile effect rule says patch.

#### Traps

- Tiles show favorite and blacklist as filled icon badges with a soft drop shadow (`.library-grid-tile .material-symbol-icon.is-filled` in `src/styles.css`).
- The name bar, which shows a file's title or else its file name, shows only while the Settings tab's Show names on tiles is on, through a class on the Library tab, without rendering the tiles again.
- Query pages carry each item's `rating` from Item Ratings.

#### Acceptance

- Tiles show their item's rating, and an unrated item's tile shows none, in Library screen tests.
- A rating change updates only that tile when the rule says patch, in WebUI tests for tile patching.
- The tile rating looks as this milestone's plan describes, checked in the spot check.
- `npm run verify` passes, and a spot check on a desktop browser, the iPad, and an Android phone.

### M19c1 - Animation Settings and More Surfaces

- **Status**: ⏳ Planned
- **Goal**: Most other surfaces animate in the style Animations sets, and a Settings section turns animations on or off and adjusts them in each profile.
- **Depends on**: Animations, whose style these animations follow.

#### Scope

- Animations for most other surfaces, such as collapsing sections and tab switches.
- A Settings section turns animations on or off and adjusts them. Its choices are kept in the profile with the other settings, and settings presets include them.
- A changed choice previews on the page and is saved with the Settings tab's Apply.
- A device whose system asks for reduced motion still shows no animations, whatever the profile says.
- Animations' temporary Developer switch stays on the device, as its entry says.
- This milestone's plan describes how the Settings section looks.

#### Traps

- The profile's settings are kept through `createProfileValues` (`src/state/profileValues.ts`), not `createDeviceStore`, which keeps what stays on the device.
- A setting's More chevron already turns over 150 ms, and reduced motion turns that off (`.setting-more-chevron` in `src/styles.css`).

#### Acceptance

- The surfaces it covers animate, and with animations off they change at once, in WebUI tests of each.
- The surfaces animate in the style Animations sets, checked in a spot check on the user's phone and iPad.
- The new Settings section looks as this milestone's plan describes, checked in a spot check on the user's phone and iPad.
- The Settings section's choices preview on the page, are kept in the profile by Apply, and are put back by Discard changes, and a settings preset keeps and loads them, in Settings tab tests.
- With the system's reduce-motion setting on, nothing animates whatever the profile's choice, and with it off, the choice decides, in WebUI tests of each combination.
- `npm run verify` passes.

### M19c2 - Player Zoom and Pan

- **Status**: ⏳ Planned
- **Goal**: The playing photo or video can be zoomed into and the zoomed view panned, by Ctrl+scroll or a trackpad pinch on a desktop and a pinch on touch screens.

#### Scope

- Ctrl+scroll or a trackpad pinch on a desktop, and a two-finger pinch on touch screens, zoom into the playing photo or video.
- The zoomed view can be panned.
- This milestone's plan describes how zooming and panning behave, and settles when the zoom resets.

#### Traps

- Two fingers dragged up or down over the player change the volume a step per 30 px (`src/playback/mediaGestures.ts`), so a pinch must be told apart from that drag.
- Ctrl+scroll and a trackpad pinch over the player change the volume, since the player's wheel handler passes every wheel event to the volume, Ctrl held or not (`onWheel` in `src/ui/Player.tsx`).
- A swipe left or right over the player plays the next or previous item (`src/playback/mediaGestures.ts`), so panning must not be taken for one.
- WebUI Keyboard Shortcuts adds double-tap seeking on either half of the player, so panning must not clash with it.
- When the zoom resets, such as on the next item, isn't settled.
- The player claims its touches (`touch-action: none` on `.media-container` in `src/styles.css`) and turns away Safari's pinch by cancelling `gesturestart` (`src/ui/Player.tsx`), so a pinch over it never zooms the page.
- WebUI Context Menus opens the player's menu on a long press on its picture, so a pan that starts by holding still would open it (inferred).

#### Acceptance

- Ctrl+scroll, a trackpad pinch, and a touch pinch zoom into the playing photo and video, in WebUI tests of player zoom.
- Panning moves the zoomed view, in WebUI tests of player zoom.
- A pinch is told apart from a two-finger volume drag, and panning from a swipe and a double-tap, in gesture tests.
- The zoom resets when this milestone's plan says, in WebUI tests of player zoom.
- `npm run verify` passes, and a spot check in a desktop browser, on the iPad, and on an Android phone.

#### Release checks

- Manual: In a desktop browser with Ctrl+scroll and on the iPad with a pinch, zooming into a playing video and panning it works, and a swipe outside a zoomed view still plays the next item.

### M19c3 - WebUI Grid Scrollbar Seek

- **Status**: ⏳ Planned
- **Goal**: Dragging the library grid's scrollbar, or an optional timeline rail of the results' dates, letters, or ratings, reaches any part of the results without loading every page before it. Low priority, since filters, sorts, and search already find files without scrolling far down the grid.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Design note | ⏳ Planned | A reviewed design note on how the query session and grid work with pages loaded at the scroll position. |
| Scrollbar seek | ⏳ Planned | A grid sized to the full result count with placeholder tiles, loading the page at the scroll position. |
| Timeline rail | ⏳ Planned | An optional Google Photos-style timeline rail in the grid's right margin, with labels that follow the sort, and a custom-drawn scrollbar thumb while it is off. |

#### Design note slice

**Scope**

- A design note that settles how the query session tracks the pages it has loaded.
- It settles what a reload, a patch-or-reload decision, and a resync request do with scattered pages.
- It settles how the grid keeps the tile in view when a page's real thumbnail ratios replace its placeholders' fallback ratios.

**Traps**

- The WebUI's query session holds one contiguous window from the first page. It reloads that window in one request for up to 10,000 tiles, fill-on-scroll appends to it, the patch-or-reload rule (`library-tile-effect.json`) decides for the tiles in it, and `resyncRequired` reloads it. Pages loaded at the scroll position break each of these.
- The row layout depends on each item's thumbnail aspect ratio, so placeholder tiles for items not loaded yet use fallback ratios, and rows can change when their page arrives and shift what is on screen (inferred).

**Acceptance**

- The design note is written and reviewed before the Scrollbar seek slice starts, and names how the session tracks its loaded pages, what a reload, a patch-or-reload decision, and a resync request do with scattered pages, and how the grid keeps the tile in view when a page's real ratios arrive.

#### Scrollbar seek slice

**Scope**

- Size the grid to the full result count with placeholder tiles, and load the page at the scroll position, so dragging the scrollbar far down works without scrolling through every page.
- The slice's plan describes how the placeholder tiles look, starting from the look approved earlier: plain tiles with nothing on them, gently pulsing.
- A reload, a patch-or-reload decision, and a resync request work with scattered loaded pages as the design note sets out.
- No contract change: the library query already takes an offset.
- Apart from placeholder tiles and loading the page at the scroll position, grid layout, scrolling, and tile behavior stay as they are.

**Traps**

- The row layout depends on each item's thumbnail aspect ratio, so placeholder tiles for items not loaded yet use fallback ratios, and rows can change when their page arrives and shift what is on screen (inferred).
- `LibraryQueryRequest.offset` is in OpenAPI.

**Acceptance**

- The grid is sized to the full result count, with placeholder tiles for items not loaded yet, in WebUI tests for loading the page at a scrollbar position.
- Dragging the scrollbar far down loads the page at that position without loading the pages before it, in WebUI tests for loading the page at a scrollbar position.
- A reload, a patch-or-reload decision, and a resync request work with scattered loaded pages as the design note sets out, in WebUI tests for each with scattered pages.
- When a page's real thumbnail ratios replace the fallback ratios, the tile in view stays in view, in WebUI tests for keeping the tile in view when a page arrives.
- The placeholder tiles look as the slice's plan describes, checked in the spot check.
- `npm run verify` passes, and one quick spot check.

#### Timeline rail slice

**Scope**

- An option turns on a timeline rail, as Google Photos has, in place of the scrollbar, down the grid's right margin and with no thumb.
- The rail shows major labels, such as years, and minor dots, such as months, each placed by where its first item falls in the whole filtered set, loaded or not.
- A server read answers where each group starts in the whole filtered set for the current search, filter, and sort, as a new library route or an addition to one, in OpenAPI and the generated WebUI types.
- With the pointer over the rail, a floating label with a line at the pointer names the point, such as "Apr 2026", and a click or drag there jumps the grid to it, loading the page at that position.
- The rail's groups follow the current sort: years and months for Date added, Date created, and Last played, letters for Name, star levels for Rating, and fitting groups for Play count and Duration, which the slice's plan settles.
- With the rail off, the grid's scrollbar is a custom-drawn thumb centered in the right margin, about 3 px wide while the pointer is over the grid and 6 px with the pointer over the scrollbar itself, which seeks as the Scrollbar seek slice's scrollbar does.
- Where the option lives, and the rail's look, are settled in the slice's plan.

**Traps**

- WebUI Multi-Select and Bulk Actions' Library look slice makes the grid's scrollbar the browser's thin one, placed in the Library tab's right margin, so the tiles keep their width as it comes and goes.
- The WebUI loads only some pages of the results, so where each group starts in the whole filtered set needs a read from the server for the current search, filter, and sort (inferred).
- Browsers draw their own scrollbars differently: some take room and some fade over the content, and a fading one's width isn't reported, so a custom-drawn thumb looks the same everywhere and the native one has to be hidden (inferred).

**Acceptance**

- The server read answers where each group starts in the filtered set, for each sort, in server tests for the read.
- The read is in OpenAPI, and `npm run verify:contracts` passes, in contract tests.
- The rail places each group's label or dot where its first item falls in the filtered set, for each sort, in WebUI tests of the timeline rail.
- The pointer's floating label names the point under it, and a click or drag jumps the grid there, loading the page at that position, in WebUI tests of the timeline rail.
- With the rail off, dragging the custom thumb seeks, and it is wider with the pointer over the scrollbar than over the grid, in WebUI tests of the custom thumb.
- The rail looks as the slice's plan describes, checked in a spot check in a desktop browser and, if it shows on touch screens, on the iPad and an Android phone.
- The custom thumb sits centered in the right margin, about 3 px wide, and 6 px with the pointer over the scrollbar, checked in a spot check in a desktop browser.
- `dotnet test ReelRoulette.sln` and `npm run verify` pass.

#### Release checks

- Manual: In a desktop browser and on a phone, dragging the library grid's scrollbar to the end of a large library shows its last tiles without loading every page before them.
- Manual: In a desktop browser, the timeline rail's labels follow the sort, and dragging along it jumps the grid to that point.

### M19d - WebUI Volume Boost

- **Status**: ⏳ Planned
- **Goal**: With Enhanced audio on, the volume slider goes above 100%, so a quiet video can play louder than the device's own volume allows.
- **Starts when**: Once the user has used loudness normalization and Enhanced audio for a while and decides a boost is still needed.

#### Scope

- With Enhanced audio on, the volume slider goes above 100%, through WebUI Volume and Enhanced Audio's gain stage.
- How far it goes is settled in this milestone's plan.
- While the volume is above 100%, WebUI Loudness Normalization's limiter is in the chain, so a boost doesn't clip.
- With Enhanced audio off, the slider stops at 100%.
- The volume steps, the scroll wheel, a two-finger drag, and the [ and ] keys go as far as the slider does.

#### Traps

- The desktop's volume slider went to 200% (`MainWindow.axaml`) (measured).
- WebUI Volume and Enhanced Audio's slider stops at 100%.
- A media element's own volume stops at 100%, so only the gain stage can go above it (inferred).
- A gain above 1 can clip a loud video (inferred).
- WebUI Loudness Normalization keeps its limiter in the chain whenever the gain stage runs, before the volume's gain, so a volume above 100% comes after the limiter.

#### Acceptance

- With Enhanced audio on, the slider sets a volume above 100% through the gain stage, up to the planned maximum, and with it off the slider stops at 100%, in WebUI tests of the volume above 100%.
- While the volume is above 100%, the limiter is in the chain, in WebUI tests of the audio chain.
- `npm run verify` passes, and a spot check on the user's own devices.

#### Release checks

- Manual: With Enhanced audio on, a quiet video played above 100% is louder without distortion, in Chrome, Firefox, and Safari on a desktop and on Android and iOS.

## v0.22.0 — Face Detection

Detect faces in photos, then in videos.

### M20a - Photo Face Detection Baseline

- **Status**: ⏳ Planned
- **Goal**: Deliver reliable face detection for photos with practical UX and performance controls.

#### Scope

- The face-analysis baseline in core and server: detection jobs, stored results, and API queries for clients.
- Clients display results and start server jobs; they do not detect locally.
- Chooses a .NET-compatible detection stack (OpenCV, ML.NET, or other) for photos.
- Import-time and on-demand scans.
- Bounding boxes, confidence, and a metadata version stored per item (catalog schema change).
- Optional bounding box overlays in preview and face-aware filter entry points.
- Off by default, run in the background, and reuse cached results with a clear invalidation rule.

#### Acceptance

- Face detection results are produced and owned by the server, in detection job and storage tests on a photo fixture set.
- The WebUI reads face metadata through APIs, in query tests on the photo fixture set.
- Photo detection runs in the background and does not block playback or import.
- Overlays and filters work for detected photo faces.
- Performance impact is bounded and documented.

#### Not included

- Video face detection, which is Video Face Detection Expansion.

### M20b - Video Face Detection Expansion

- **Status**: ⏳ Planned
- **Goal**: Extend face detection to video with sampling suited to long media.

#### Scope

- Builds on the photo detection of Photo Face Detection Baseline.
- Defines frame sampling (interval, keyframe, or scene-aware).
- Detection runs as background jobs with queueing and concurrency limits.
- Timeline-aware results are stored for video items.
- Timeline overlays or markers and filter hooks matching photo behavior where practical.

#### Acceptance

- Video detection runs within its resource limits and does not disturb playback or transcodes, in resource-limit tests.
- Results come through server APIs in the same shape as photo results where possible.
- Long media processing can resume and retry, in resume tests, and is visible in the admin section.
- Frames are sampled as the sampling rule defines, in sampling tests.

#### Not included

- Recognition or identity, only after the detection baseline is stable, and only if separately approved.

## v0.23.0 — Desktop App

Wrap the WebUI in an optional desktop app for native folder browsing and Save as.

### M21a - Desktop App Shell

- **Status**: ⏳ Planned
- **Goal**: An optional desktop app wraps the WebUI as-is and adds the native features a browser can't offer: browsing for a source folder and saving the library export with Save as.
- **Starts when**: Once the new UI has been in daily use.

#### Scope

- An Electron app that loads the WebUI from the server, unchanged.
- On launch it starts the server on this machine when it isn't already running, or connects to a server on another machine.
- Electron, not Tauri: Electron ships one Chromium engine on every platform, matching what's tested in Chrome. Tauri renders in each OS's own webview (WebKitGTK on Linux, WebView2 on Windows), so the app would render and play media differently on each platform.
- Bridge: a preload script exposes a small API the WebUI detects.
- In a plain browser the bridge is absent and the WebUI works as it does today; each native feature shows only when the bridge offers it.
- Browse for a source folder: a Browse button beside the admin section's add-folder path field opens the OS folder picker and fills in the picked path, which the server then checks as it does a typed one.
- Browse shows only when the app and the server run on the same machine, since a picked path is only meaningful there.
- Save as for exporting the library: in the app, Export Library opens a save dialog that suggests `library-{date}.db` and saves where the user picks.
- Save as works with a server on this machine or another, since the file is saved on the app's machine.
- In the app the Export Library button opens a dialog, so it gets an ellipsis.
- Decides whether the app bundles the server or starts an installed one, and how it is packaged and updated beside the server's Velopack releases.

#### Traps

- Since Desktop Client Removal, `release.yml` builds and publishes only the server.
- Desktops installed before Desktop Client Removal still poll the old desktop feed (`reelroulette/desktop{-dev}` on B2, channel `{os}-desktop{-dev}`, package `ReelRoulette.Desktop`), so an app published under them would reach those installs as an update (inferred).

#### Acceptance

- Launching the app with no server running starts one and opens the WebUI; with a server already running, it opens that one without starting another, in tests of the app.
- The app connects to a server at another address and opens its WebUI, in tests of the app.
- With the app and the server on the same machine, Browse fills the add-folder path with the picked folder; with a server on another machine, or in a plain browser, Browse does not show, in WebUI tests with and without the bridge.
- In the app, Export Library saves to the path picked in its save dialog, with a server on this machine or another; in a plain browser it stays a download, in WebUI tests with and without the bridge.
- In a plain browser the WebUI is unchanged, in WebUI tests without the bridge.
- `npm run verify` passes.

#### Release checks

- Manual: On Linux and Windows, the packaged app starts its own server when none is running, and connects to a server on another machine and works as a browser does.

#### Not included

- Other native features the desktop client had, such as always-on-top; the bridge can offer them later.

## v0.24.0 — TV Shows

Fill TV episodes' metadata from TMDB, as movies' is.

### M22a - TV Show Metadata from TMDB

- **Status**: ⏳ Planned
- **Goal**: Episodes in a source marked as holding TV shows take their metadata from TMDB, as movies do.
- **Starts when**: Once the developer's TV shows are named with their TMDB ids, as their movies are.

#### Decisions

- Holds gains TV shows, stored as `tvShows` in the source's contents.
- An episode is a video in a source of TV shows whose show's folder carries `{tmdb-N}`, matched by the season and episode numbers in its path.
- One request per season, `GET https://api.themoviedb.org/3/tv/{series_id}/season/{season_number}`, fills its episodes.
- The mapping: the episode's name as Title, its air date as Release date, and tags as movies' are: the show's genres in Genre, the episode's directors in Director, and the show's name in Series.
- Episodes are fetched as movies are: at each refresh when not yet fetched, renamed, or fetched more than six months ago, and on demand with Fetch from TMDB.

#### Open questions

- How a path names an episode, such as `s01e02` in its file name, and what a file holding two episodes takes.
- Whether specials, TMDB's season 0, are fetched.
- Whether an episode's tags name its own directors, in Director, or the show's creators, in a category of their own.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Server | ⏳ Planned | Matching episodes by their paths, the season request, the mapping, and episodes in the refresh stage and the fetch on demand. |
| Contract | ⏳ Planned | `tvShows` in the source's contents, the generated WebUI types, and `docs/api.md`. |
| WebUI | ⏳ Planned | TV shows in admin's Holds choice, and Fetch from TMDB for episodes. |

#### Server slice

**Scope**

- Matching an episode's path to its show's TMDB id and its season and episode numbers, beside the movies' matching in `src/core/ReelRoulette.Core/Library/`.
- The season request, and the mapping from its answer to each episode's fields, as Decisions says.
- The refresh stage and the fetch on demand fetch episodes as they fetch movies, sharing the one fetcher.

**Traps**

- No source's items but the movies carry `{tmdb-N}`, on a copy of the developer's catalog (measured).
- The items' `tmdb_id` and `tmdb_fetched_utc` can hold a show's id and an episode's fetch, with the season and the episode read from the path (inferred).
- A show's details carry `name`, `first_air_date`, `genres`, `created_by`, and `overview`, and no directors, while an episode's `crew` carries its directors ([series details](https://developer.themoviedb.org/reference/tv-series-details), [episode details](https://developer.themoviedb.org/reference/tv-episode-details)).
- A season's details carry each episode's `name`, `air_date`, `overview`, `episode_number`, and `crew` ([season details](https://developer.themoviedb.org/reference/tv-season-details)).
- `GET /3/find/{id}` maps TVDB ids to shows, seasons, and episodes, and IMDb ids to shows and episodes ([find](https://developer.themoviedb.org/reference/find-by-id)).

**Acceptance**

- An episode's path is matched to its show, season, and episode, in Core tests of the matching.
- A refresh fills episodes' metadata with one request per season, in refresh pipeline tests with a stub TMDB.
- `dotnet test ReelRoulette.sln` passes, and SystemChecks passes.

#### Contract slice

**Scope**

- `tvShows` in the source's contents, in OpenAPI and the server's reading of them.
- The generated WebUI types, from `npm run generate:contracts`.
- `docs/api.md` documents the new value beside the others.

**Acceptance**

- OpenAPI and the generated WebUI types carry the value, and the source routes take it, in contract and source route tests.
- `docs/api.md` documents it, checked by reading it.
- `npm run verify` and `dotnet test ReelRoulette.sln` pass.

#### WebUI slice

**Scope**

- Admin's Holds choice offers TV shows (`ui/AdminCards.tsx`).
- Fetch from TMDB is offered for items in sources of TV shows too (`library/bulkActions.ts`, `playback/playingItemMenus.ts`).
- `CONTEXT.md`, `README.md`, `docs/architecture.md`, and `docs/domain-inventory.md` describe TV shows' metadata, and `CHANGELOG.md`'s `[Unreleased]` has a line for it.

**Acceptance**

- Admin's Holds choice sets a source to TV shows, and Fetch from TMDB shows for an episode, in admin and library screen tests.
- `npm run verify` passes, and a spot check on the desktop, the iPad, and the phone.

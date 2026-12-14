# Architecture

This document describes the current architecture of ReelRoulette and the boundaries contributors should preserve.
It is intentionally current-state only and does not track milestone chronology.

## Architecture Direction

ReelRoulette is an API-first, thin-client system:

- Core/server owns business logic and authoritative state.
- The WebUI is the only client, an orchestration and rendering layer over API plus SSE.
- Shared contracts in `shared/api/openapi.yaml` define the API the WebUI calls and the types it checks its requests against.

## High-Level Runtime Topology

```mermaid
flowchart LR
    web[WebUI Client]
    host[ServerApp Host]
    transport[Server Transport Layer]
    domain[Core Domain Services]
    data[Storage and Media Services]

    web --> host

    host --> transport
    transport --> domain
    domain --> data
```

## Runtime Ownership

### ServerApp Host

`src/core/ReelRoulette.ServerApp` is the default runtime entrypoint.

- Hosts API, SSE, media, and static WebUI surfaces on a consolidated runtime path.
- Serves the control-plane endpoints.
- Owns runtime lifecycle and settings apply/restart orchestration.
- Uses a thin host-UI abstraction:
  - An Avalonia tray provides shortcuts, Open ReelRoulette among them, on Windows and on Linux desktop sessions.
  - Without a tray, the host runs headless.
- Owns host-level startup-launch registration behavior:
  - Windows path uses per-user startup registration and exposes immediate toggle control via the tray and the WebUI's admin section.
  - Linux path uses XDG autostart (`*.desktop`) with `Exec=`/`Path=` aimed at the stable binary (AppImage: **`APPIMAGE`** on-disk path, not the `/tmp/.mount_*` process path); the host pins ASP.NET content root to `AppContext.BaseDirectory` so autostart works when the session manager uses a non-install cwd.
  - Other non-Windows hosts without Linux XDG use a no-op startup-launch service without affecting server-core behavior.
- Provides the desktop file manager launcher behind `ReelRoulette.Server`'s `IFileManagerLauncher`: Explorer on Windows, and on Linux the FileManager1 `ShowItems` D-Bus call with `xdg-open` on the folder as the fallback, available only with a desktop session. A host without a launcher doesn't offer Show in File Manager.

### Server Transport Layer

`src/core/ReelRoulette.Server` is a thin composition boundary.

- Handles endpoint routing, auth middleware wiring, SSE/media transport, and DTO shaping.
- Exposes `POST /api/playback/sessions` for every play: it answers the session and the same item a random pick carries, and records no play, since `POST /api/record-playback`, which the WebUI posts once the media starts, is the one place a play counts.
- Maps transport contracts to domain services.
- Must not become the owner of business rules that belong in core services.

### Core Domain Layer

`src/core/ReelRoulette.Core` and server-side domain services are authoritative for behavior and state semantics.

- Own domain mutation rules, projection inputs, and persistence semantics.
- Execute library operations, refresh pipeline behavior, and randomization/filter logic. Random eligibility is the library list filter, and each profile's random picks are kept in the catalog, which every device on the profile shares. A playback session's start reads one item and its source.
- Each item's metadata is kept in its catalog row and never written to its file. The stored name sort key is the title's, or else the file name's, so name order reads one index whether or not an item has a title, and a file rename keeps a titled item's key.
- A tag is known by its id in the catalog, the API, its events, and the WebUI, in items, visibility, presets, and profiles' filters, so a rename or a move changes only the tag's row, and a delete or a merge changes what holds the tag in one write. A name is used only to show a tag, to find a name already taken within its category, and in Auto Tag's matching.
  - A name is unique only within its category, held by a unique index on the category and the name's fold, since one name can mean different things in different categories. A rename, a move, or a category's delete that leaves two tags of one name in a category merges them, so the index never refuses a write.
  - Names compare by one fold, trimmed and lower-cased one character at a time, which .NET's `ToLowerInvariant` does and the WebUI's `tagNameFold` does by code point, since `toLowerCase` on a whole name folds a final sigma by context and gives "İ" two code points (`TagNameFold` in `ReelRoulette.Core/Tags`, `src/tags/tagNameFold.ts`, locked to `shared/fixtures/tag-name-fold.json`).
  - Lists that show tags group them under their categories, and text that names a tag outside a list adds its category only for a name another category shares (`src/tags/tagNameText.ts`), so a library without shared names reads with names alone.
  - The server tells devices of a catalog change only by `tagCatalogChanged`, the catalog with the ids of the tags a merge moved, and each device applies it to what it holds, as the server applied it to what it stores: a merge moves the merged id to the tag merged into, and an id the catalog lacks, a deleted tag's or category's, goes (`src/tags/tagCatalogChange.ts`, shared by each handler). So a rename publishes no item list, and a delete reaches every device, whether or not a file held the tag.
  - The WebUI names the tags items hold from the tag catalog it keeps (`src/tags/tagCatalog.ts`), which loads whenever something showing tag names needs it.
- Expose deterministic APIs for every client flow.

### Client Layers

- The WebUI (`src/clients/web/ReelRoulette.WebUI`) is the orchestration/render layer.
- WebUI ships a small **PWA** surface (`manifest.webmanifest`, `index.html` install meta, `public/icons/*`, root `public/sw.js` registered in secure contexts for Chromium installability).
  - The worker intercepts document navigations only.
  - Build-time sync copies the logo and icons from `assets/logo/` at their sizes (see `scripts/sync-shared-icon.mjs`), and the build output check confirms the manifest's declared sizes match the PNGs.
- Playback filtering and preset catalogs are edited through the WebUI's API-backed UI (no client-authoritative filter catalogs).
- Each profile keeps its settings, randomization options, and current filter with its preset in the catalog, and the WebUI reads them as a page loads and as it switches profile. It saves the current filter as it changes, and the settings and options when their tab's Apply is pressed. Each device keeps only what belongs to it, such as the volume, the panels' layout, and the active profile.
  - No play goes out, and none is counted, until the page holds its active profile's values.
  - A page doesn't follow another page's change to them until it reloads or switches profile.
  - A preset's update, and a tag's delete or merge, reaches the current filters that use it in the catalog, so the next page load has it.
  - While the page is open, a preset event or a resync reloads the presets, and when another device changes the filter of the preset the page has applied unchanged, the page applies the new filter.
- Clients issue command/query calls through APIs and project state from API plus SSE.
- WebUI side panels: the tabs sit in up to two panels, one on each side of the player, merged into one below 1,200 px of viewport width and the full-screen overlay below 800 px.
  - The layout's rules are pure functions over one record (`src/panel/panelLayout.ts`): each side's tabs in order, whether it is open, its shown tab and width, the merged panel's side and width, and the side shown last, which the merged panel shows; while one side holds every tab, the merged panel's side and width are that side's, kept so by every change. The device keeps the record as `panel.layout`, read field by field, so one field that can't be read leaves the rest.
  - The panel host (`src/panel/panelHost.ts`) applies the layout to two panel frames, each holding one side's tab pages. A frame's side is its CSS order on the stage, so merging, splitting, and swapping sides show and hide frames and pages without moving a page, and a tab's page renders in the other frame only when the tab moves to the other side.
  - The host shows a page before its tab's `enter` and hides it with its `leave`, so a tab measures itself shown, and two tabs run at once while two panels show; no tab can refuse to hide, so showing and closing are synchronous.
  - Dragging tab icons and panel grips (`src/ui/panelDrag.ts`) measures the rows once as a drag starts, slides icons by transforms, and changes the layout only on the drop, through the host.
- WebUI drags share one pointer controller (`src/ui/drag.ts`): the panels' tabs, grips, and handles, admin's Edit Layout, and the reordered rows. It starts a drag past 5 px, after a hold, or at once, captures the pointer, puts the dragged thing back on a cancelled pointer, and uses up the click a drop sends. The reorder geometry (`src/reorder/reorder.ts`) works on spans along either axis.
- WebUI reloads (`src/state/reloadPlace.ts`): the page keeps its place in one `sessionStorage` entry as it goes (`pagehide`) and as its tab hides, the playing item's id, its position, whether it played, and whether Auto-Pause held it, and the admin section's page, so a reload in the same tab picks it up while a new tab or a fresh start of the installed app doesn't.
  - The page reads the entry once and drops it, so a tab the browser discards and restores without `pagehide` reopens the place it kept as it hid, never an older one.
  - The same moments settle the playing video's place on the server (`settlePlace`), sent with `keepalive`, so where a video was left survives the page going.
  - Once the server is ready, the player reopens the item through a fresh playback session, counting no play, placed by the `resumeAt` the player's recovery uses, and held for Auto-Resume while Auto-Pause wants playback paused.
  - Admin reopens from `App`'s mount, since `App` closes it as it unmounts.
  - The page reloads itself onto a new server build (`src/state/serverBuildReload.ts`), while `App` is mounted, once Reconnecting… doesn't show and a reload would lose nothing, sending its `last.log` line first, and both its reload and the update notice's keep the place before reloading.
  - What a reload would lose is one signal, `reloadLoses` in `src/state/appServices.ts`, which gathers the tabs' unsaved changes, each module's own `holdsReload` (the tag editor's, and the Filter, Settings, and Randomization tabs' through their preset drafts), the open dialogs and overlays, and the requests on their way.
    - `postsInFlight` counts the POSTs sent through `AppApi`, leaving out the `last.log` lines, so every write holds a reload, as do reads that send a body.
    - Anything that goes around `AppApi` joins `reloadLoses` itself, as the import upload's `XMLHttpRequest` does through `transfer.busy`.
- WebUI Auto Tag's matching runs only on the server: a tag matches a file whose name, or path inside its source, contains the tag's name.
  - The web client sends `scanFullLibrary` and applies selected suggestions via API without client-local tag-matching authority.
- Auto-tag scan and duplicate scan read catalog rows. A full-library auto-tag scan reads every item in the profile's sources, and any other only those in enabled ones. A duplicate scan reads one source, every enabled source, or every item.
- Duplicate groups are ready fingerprints, and duplicate apply deletes the other files and catalog rows and leaves the kept item, never deleting the kept file's path or any copy of a group whose kept file is gone.
- WebUI Library tab grid lays out its own justified rows (`libraryGridLayout.ts`) and scrolls them virtually, a row at a time.
  - Browse is `POST /api/library/query`, in 200-item pages, and a reload of the loaded window is one request for up to 10,000 tiles.
  - Tile JPEGs load from `GET /api/thumbnail/{itemId}` using that page's thumbnail fields, with the page's thumbnail version in the URL so the browser caches each JPEG until it is written again.
  - A movie's tile shows its poster from `GET /api/poster/{itemId}` instead, at the poster's shape, while Show movie posters is on and the item carries one: one rule (`shownPoster` in `libraryGridLayout.ts`) picks the shape the rows are laid out at and the image the tile shows, so they always agree. The setting lays the rows out again with no request, since the page already carries both pictures, keeping the first item in view at the top, as a zoom keeps the tile under the pointer, since tiles change shape.
  - A finished refresh run reloads the loaded window once. The first page loads after connect and stays loaded across hide and show. Header counts stay the current query totals after a change that finishes while the tab is hidden.
  - Tile activation is server-authoritative: the player's `startChoice` starts the tile's session while the playing item goes on (the side panels close on success only as the full-screen overlay), and the play counts once its media starts, as every play does.
  - Favorite, blacklist, playback, tag, rating, and metadata events patch or reload the loaded window whether the tab is shown or hidden, and the WebUI matches them to tiles and the playing item by item id. `resyncRequired` reloads that window and does not fetch the full catalog.
  - The WebUI names an item by its title, or else its file name without the extension, wherever it names one, and keeps the whole file name for Copy name, the other file items, and messages about the file, while Copy title copies the name shown; the playing item's title comes with its session's start and `itemMetadataChanged`, kept in place as its favorite and rating are.
  - Selecting tiles is the WebUI's own state; Select all asks `POST /api/library/query-ids` for every id the window's search and filter match, so a selection reaches items no tile shows.
  - Every change that can take an item out of the results reloads the window, and after each reload while selecting the WebUI sends the selected ids to the same route, which answers the ones that still match, and drops the rest from the selection.
  - The Selection actions menu and a tile's right-click menu (`src/ui/Menu.tsx`, with their actions in `src/library/bulkActions.ts`) send each action on every selected id, or on the one tile's, in one request, to `POST /api/bulk/item-state`, `POST /api/bulk/rating`, `POST /api/playback/clear-stats`, or `POST /api/library/delete-files`, and the tiles follow the device's own event, as another device's do.
  - On one item the menus also have Copy path and Show in File Manager, and a delete that removes the playing item moves the player on, as Next does.
  - Edit tags… points the Tags tab's tag editor at the selection or the one tile's item, and the editor reads its items' tags as counts (`POST /api/tag-editor/model`), for one item too, and saves the adds and removes for every item in one `POST /api/tag-editor/apply-item-tags`.
  - The menus show only the add and remove actions that apply, from the loaded tiles, or, as they open, for one item not loaded from `POST /api/library/item`, and for several that reach items not loaded from `POST /api/library/item-summary`.
  - Fetch from TMDB shows only while the items include one in an enabled source of movies, which the menus tell from the source list the store keeps, loading it as a menu opens when it hasn't, since an item carries only its source's id, or from the item summary's count for items not loaded.
  - The app has one context menu at a time (`src/ui/menuModel.ts`), drawn in the fullscreen stage so a panel never clips it.
- WebUI Info tab reads library stats from `GET /api/library/stats`, the playing item and a selection of one item from `POST /api/library/item`, and the time before this play from the `playbackRecorded` event's `previousLastPlayedUtc`.
  - Selected file is the Library's selection, which the Info tab follows rather than copying, so the two never disagree; Show info on a tile selects it with `Selection.only`, one change, since the Tags tab follows the selection too.
  - It loads only while it shows, coalescing a burst of events into one load, and loads again as the selection changes, as it can beside the Library.
  - Each file's name and path have menus whose Show in File Manager sends `POST /api/show-in-file-manager/{itemId}` while the server lists `api.showInFileManager`, and whose Copy title, Copy name, and Copy path copy on the device everywhere.
  - Each file's stars set its rating with `POST /api/rating`, a key's change to the playing file's once the keys pause or another file is rated, and show another device's change from `itemRatingChanged`, which also loads the tab again.
  - The player's star, the stars it opens, and the rating keys set the playing file's rating the same way, sharing the Info tab's one change waiting to be sent.
  - Selected files, for a selection, reads its figures together from `POST /api/library/item-summary` with `details`, since a selection can hold items the device hasn't loaded; the server reads them with the menus' counts, in chunks of ids.
  - Current file and Selected file each have a metadata editor (`src/info/metadataEditor.ts`), which holds the items it opened on and its typed fields apart from the tab's loads, and saves only the fields it changes, with `POST /api/metadata` for one item or `POST /api/bulk/metadata` for a selection, following the device's own `itemMetadataChanged` as the tiles do.
- The WebUI must not add local authoritative mutation fallbacks for server-owned domains.
- `GET /api/library/catalog-checkpoint` writes a standalone copy of the live `library.db`, which admin's Export Library downloads.
- An import replaces the catalog while the server runs (`LibraryCatalogTransferService`), through `LibraryCatalogStore`'s replace, which keeps the old `library.db` aside until the new one is in place; `Open` recovers an interrupted replace on every start.
  - Nothing reads the catalog during the renames: requests pass `LibraryCatalogGate`, which the import holds while new requests wait, refreshes are held back, and backups are deferred. Catalog connections are unpooled and last one call, so none is then open, as Windows needs to rename the file.
  - The catalog host then holds a new session on the new file, the presets are read again, and `resyncRequired` makes every client read the library again.
  - Only then does the import rotate the backups (`LibraryCatalogBackup.RotateAfterReplace`), so a failed restore never loses the backup it read. While backups are off it runs only the trim of the backups taken before an import, a restore, or an upgrade that the server's start runs after an upgrade (`TrimSafetyBackupsOnly`), since only rotation trims the scheduled backups, and never while backups are off.
- An upgrade of the live catalog runs in Core's `LibraryCatalogStore.Open`, which takes the caller's backup as a hook it runs first, since the backups and their names are the server's (`LibraryCatalogBackup`). The server's start passes its safety backup, so the release before can open the library as it was, and a backup that fails stops the upgrade. An import's or a restore's file is upgraded on its own path and takes none, since it's a copy of the upload or the backup, not the live library.
- Moving a source's folder (`LibrarySourceService.Update`) and an import's remap rewrite paths through one helper, `LibraryCatalogStore.MoveSourceRoot`, so one rule joins an item's kept relative path to a new folder, and the folder keys of its last picks follow. A move is refused while a refresh runs and holds refreshes back while it writes (`RefreshPipelineService.TryHoldRuns`), since a run writes back the items it read, old paths included.

## Contracts

- OpenAPI (`shared/api/openapi.yaml`) is the source of truth for endpoint and schema contracts.
- `/api/version` gives the server's version, its library state, and its capabilities. The WebUI doesn't compare versions, since the server always serves the WebUI that talks to it, and a page left open while the server is updated reloads itself onto the new build, showing the update notice only while a reload would lose something.
- Capabilities are worked out per request: `api.showInFileManager`, the only one, is listed only for a direct request from the server machine while the server has a desktop session, so the list can't be cached or shared between callers.
- Generated client contracts should stay in sync with OpenAPI and be verified in normal gates.
- The WebUI's requests name their route as the generated `paths` type names it, such as `/api/profiles/{profileId}/state`, with the values that fill its path and query, and `src/api/routes.ts` builds the path they request from it.
  - `getJson`, `postJson`, and admin's control requests answer with the route's generated response type, so the typecheck checks every field the WebUI reads.
  - `src/types/serverContracts.ts` maps each event the server sends to its payload schema's name in the contract, and through it to the generated type, which the event stream's handlers and every listener take. The map is a value, so the event stream listens for every event it names, handled or not. The typecheck fails, naming the schema, while the contract has a `*Payload` schema the map doesn't name.
  - A hand-written reader stays only where it converts values, such as an item's times into milliseconds, and takes the generated type.

## Eventing and Projection

`GET /api/events` provides revisioned SSE envelopes used for client projection updates.

Envelope fields:

- `revision`
- `eventType`
- `timestamp`
- `payload`

Reconnect and recovery:

- Clients reconnect with revision continuity hints (`Last-Event-ID` and fallback query semantics where applicable). The WebUI resumes with the last event ID, and takes the revision of a `resyncRequired` it receives. A stream opened without a last event ID starts with `streamOpened`, which gives the client the server's current revision to resume from.
- Server replays retained events when available.
- Each stream gets a `ping` after 20 seconds with nothing written, and the WebUI reopens a stream with nothing on it for 45 seconds, so each side finds a dead connection without waiting for an event or a visibility change. The ping has no `id` or envelope and skips `WriteSseEnvelopeAsync`, so it takes no revision and stays out of the replay history and `ApiTelemetryService`'s bounded list.
- Each event takes its revision and goes into the replay history and to every open stream under one lock (`ServerStateService`), so every stream gets events in revision order.
- On replay gaps, and for a last event ID ahead of the current revision (as after a server restart), server emits `resyncRequired`.
  - On it, the WebUI reloads the loaded library list, and the presets, the Filter tab while it shows, and the Tags tab while it shows without unsaved changes load again.
  - The Tags tab's save session stops waiting for item-tag events the resync may have replaced.
  - The player reads the playing item again (`POST /api/library/item`) for its favorite, blacklist, and rating.
- The server publishes `resyncRequired` too, to every stream and into the replay history, after clear-stats, after an import or a restore replaces the library, after a source's folder moves, and in place of an event that would list more than 1,000 items (`bulkItemStateChanged`, `bulkItemRatingChanged`, `itemMetadataChanged`, `itemsRemoved`, `itemPostersChanged`, `resumePositionsCleared`, or tag apply's or Auto Tag apply's `itemTagsChanged`), so no event lists more than 1,000 items, which keeps each but `itemMetadataChanged` under about 150 KB for every device and the history; that event's items carry the metadata's free text.
  - `ServerStateService` takes its revision and its `lastEventId` and `currentRevision` together.

## Auth and Access Model

- Pairing and auth are enforced on the server boundary.
- Session continuity is cookie-based for browser clients.
- Runtime policy controls cookie behavior.
- Localhost-friendly development access is supported by policy; other devices are served only with **Allow remote connections** on, and then need pairing for `/api` routes when authentication is on.
- One check decides what counts as localhost: a direct connection from the server machine. A request through a reverse proxy never counts, even from a proxy on the server machine, and the server takes the client's address, scheme, and host only from a proxy that connects from loopback.
- Pairing covers `/api` routes only, so the WebUI's files and runtime config load before a device is paired.
- The control plane trusts localhost and requires the control token from every other address. The token is generated on first start and kept in `core-settings.json`. A control session also authorizes API requests, so the WebUI's admin section works from another machine once the token is entered.
- The `/api` routes for admin actions also take the control plane's check, after pairing: the two that delete files (`POST /api/library/delete-files` and `POST /api/duplicates/apply`), every source route but `GET /api/sources`, the library export (`GET /api/library/catalog-checkpoint`), the import routes under `/api/library/import`, and the backup list (`GET /api/library/backups`). A caller it refuses gets 403 with `control_token_required`, not 401, since the WebUI reads every 401 as a device that needs pairing.
- `GET /control/access` answers 204 to a caller the control check accepts, so the WebUI asks for the control token, in its control-token prompt on `POST /control/pair`, only when the server wants it, before an admin action such as Delete files…. Its requests to `/control` routes, and pairing's, go around the reading of a 401 as pairing (`requestAroundPairing` in `appApi.ts`).

## Control Plane and Admin Surfaces

Control-plane endpoints under `/control/*` provide:

- runtime status and settings operations,
- pairing and lifecycle operations,
- server log retrieval for diagnostics.

- The WebUI's admin section, an overlay over the whole page opened from the header's admin button, calls the control routes and the library and settings routes its cards need, as [`docs/domain-inventory.md`](domain-inventory.md)'s `admin/admin.ts` entry lists, and owns no domain logic.
  - It opens behind `GET /control/access`, asking for the control token from another machine, and reads the server's status while it shows.

## Media, Playback, and Missing Media Behavior

- Clients request random/playback targets through server-authoritative APIs.
- Media fetch paths and missing-media error semantics are contract-defined.
- The server keeps where each video was left in the catalog's `resume_positions` table, one row per video by item id, so every device resumes from the same place (`ResumePositionService`).
  - The WebUI throttles its saves, since it knows when a video plays, so each save is one catalog write: positions held in memory wouldn't show in the Library's query.
  - The resume settings, in `core-settings.json` with the other server settings, judge each save before it reaches the catalog.
  - Retention needs no timer: reads skip a place saved longer ago than it, and each save that writes removes those in the same write.
  - A save keeps the player's duration with the place, so the resume settings' windows and minimum length, and a share of the video, don't need the catalog's duration, which a video added since the last refresh lacks.
  - An item's removal deletes its place in the same write, as it does its tags and picks (`DeleteItemRows`).
- Each recorded play is also a `playback_history` row, by item id with its time, written with the item's count and last played, which the Library sorts and filters by.
  - Clearing stats and `DeleteItemRows` delete its rows.
- Playback decisions choose how an item plays in a browser: a mode (`direct`, `remux`, or `transcode`), a delivery (`progressive` or `hls-fmp4`), and a reason for troubleshooting. The [playback README](../src/core/ReelRoulette.Core/Playback/README.md) has the rules, the hints' keys, and how remux and transcode streams are written, served, and limited.
  - `PlaybackDecisionEngine` (Core's `Playback/`) decides from the item's media type, its probe result, the browser's hints, whether the browser failed to play the item's last session, and whether the file's keyframe index can be read, and nothing else, so the same inputs always decide the same.
  - `PlaybackDecisionService` reads the item's stored probe result, or probes the video at once and stores the result when it has none or its file changed, reads the keyframe index when a decision copies the video, and logs each decision at Info in a `ServerLogFields` scope (`Action`, `playback.decision`, `Decide`), with the item id, the decision, and the format and codec names, never a file name, path, or stream tag.
- Playback sessions (`PlaybackSessionService`) start through `POST /api/playback/sessions`, each with its decision and stream. The session start checks its item with `LibraryPlaybackService.TryReadPlayableItem`.
  - The WebUI starts a fresh session for every play (`src/playback/playbackSessions.ts`), with hints it reads once a page from `canPlayType` and the user agent (`src/playback/playbackHints.ts`). Where the browser doesn't play HLS, a playlist plays through hls.js's light build (`src/playback/videoSource.ts`), a chunk loaded only then.
  - A session is a media token in `ServerMediaTokenStore`, its id the token, so it lasts exactly as long as its stream. A remux or transcode session's HLS playlist and segments sit beneath the media route.
- Remux and transcode streams (`PlaybackStreamService`): an ffmpeg run writes one fragmented MP4 into the session's folder in `streams/`, beside the thumbnails in the local data folder or under `REELROULETTE_DATA_DIR`, never the system temp folder, often in memory, and the server answers the playlist, the init segment, and each segment from it, each segment as a byte range of the run's file (`FileRangeStream`).
  - Their routes are under the media route, outside the catalog gate, and hold the session's token while a response is open, as the media route does.
  - Each route logs its request once its response ends, aborted included, as the [playback README](../src/core/ReelRoulette.Core/Playback/README.md) describes.
  - An ffmpeg without libx264, for a stream that encodes the video, or a failed run, fails the stream with a reason, logged as `playback.stream` `Fail` without a path.
  - A session's run stops and its files go when the token store removes its media token, as when its page starts another, or the server stops, and a crash's leftovers go at start.
- Media tokens (`ServerMediaTokenStore`) are the only way to stream a file: each playback session is one, and `GET /api/media/{token}` streams a direct session's file with range requests.
  - A token lasts while a response on it is open and for an hour after its last use: a request on it, a response on it ending, or a read of its session. So a player reading a long video through one response never loses its token, and a video paused past the hour gets a fresh session through the player's recovery.
  - The media route holds its token through a lease it registers for disposal when its response ends, aborted included.
  - The store keeps at most 1,000 tokens in memory, all lost when the server stops. Issuing one first removes the expired ones, then, at the cap, drops the one unused the longest that has no response open.
  - An expired token answers as one never issued, `404`, from the moment it expires. `PlaybackStreamService` also sweeps them each minute, so a stream's run stops soon after it expires.
- A video's probe result (`VideoProbe`) is kept in `items.probe` as compact JSON, with the size and write time of the file it was read from in `probe_file_size_bytes` and `probe_last_write_time_utc`.
  - A result is current while the file has that size and write time.
  - Storing a result also stores its duration in `duration_ticks`, so the duration is always the stored result's, and a probe that reads no duration stores nothing.
  - It keeps only the fields a decision reads, and no stream's tags, which can name files, nor attached pictures such as cover art.
- `VideoProbeService` runs ffprobe for a video's format and streams, then reads whether an MKV's or WebM's sound is laced, which ffprobe doesn't report (`MatroskaReader`), each within 10 s, and either failing stores nothing. A refresh's probes wait on its gate, `Math.Clamp(ProcessorCount / 2, 2, 8)` at a time, and a play's run at once, so plays never wait on refreshes. `MediaTools` finds ffmpeg and ffprobe for every stage and service.

## Refresh, Thumbnail, and Processing Pipeline

- Refresh orchestration and scheduling are core/server-owned.
- Refresh state is exposed through API and SSE projection updates.
- The refresh pipeline includes a `nameSortKeys` stage after source refresh, which fills missing name sort keys and recomputes every key when the key version changes.
  - A `fingerprintScan` stage (server-side full-file SHA-256 for items that need hashing) runs before probe/loudness/thumbnail work; fingerprint parallelism is configurable via core refresh settings.
  - The probe stage, `videoProbe`, probes each video without a current probe result, by the size and write time the fingerprint stage has just read, or every video in a forced rescan. The thumbnail stage after it picks a video's frames from the stored duration.
  - The loudness stage scans one video at a time and scans a video with audio again when it was scanned under an older loudness analysis version.
  - Each stage after the source stage writes the columns it owns as each file finishes.
  - The source stage saves nothing until it has matched every file. Then it saves the moves, up to 1,000 in one commit, adds each new file, and removes each missing item and each listed one of a type its source doesn't take.
  - A catalog backup for that refresh is taken after the refresh finishes and still follows the backup gap. A shorter backup gap applies on the next catalog save.
- Thumbnail generation is pipeline-owned and retrieval is API-served.
  - Revision, width, and height are stored on the item, and the stage writes those columns as the item finishes.
  - A thumbnail whose stored revision still matches the item's fingerprint, size, and write time is reused without walking that source file.
  - When the thumbnail stage completes, a JPEG at the thumbnails folder's top whose item is not in the catalog is deleted. Opening the catalog does not delete those files. Movies' posters, in its `movie-posters/` folder, are the TMDB stage's.
  - Refresh does not delete thumbnails for items still in the library to stay under a file-count or byte cap. JPEG files stay in the local thumbnail directory.
- Clients render status and results; they do not own processing authority.

## Movie Metadata from TMDB

- `TmdbMetadataService` owns fetching movies' metadata from TMDB, for the refresh's TMDB stage, between `nameSortKeys` and `fingerprintScan`, and for a fetch of named items. One server has one, and each movie's request and write hold its gate, so the two send one request at a time between them and never write one movie twice at once, whatever locks the refresh's and the library operations' other writes take.
- A movie is a video in an enabled source of movies whose path names a TMDB id, read by Core's `TmdbMoviePath`, so the server needs no matching table: the id it was last fetched for, its edition, and when are item columns, which a refresh compares with the path to tell the movies due.
- `TmdbClient` is the server's only outgoing HTTP besides the update check: the named `tmdb` client from `AddHttpClient`, registered without its loggers, so no log holds a request's URL.
  - The token goes only in `Authorization: Bearer` on API requests, never in a URL, and never to TMDB's image host, which needs none.
  - Each request has its own time limit, linked to the caller's cancel, so a time out counts as TMDB unreachable while a refresh's cancel still stops it.
  - It answers TMDB's statuses as outcomes and throws only for the caller's cancel, so TMDB failing never fails a refresh.
- A fetched movie is written in one transaction (`LibraryCatalogSession.WriteTmdbMovie`), creating the categories and tags it needs with server-made ids, since **A tag is known by its id**, and its events go out after it: the tag catalog first, so every device knows the tags the movie's own events name.
- The token lives in `core-settings.json`'s `tmdb` section. Its own control routes answer only whether one is set, since the settings snapshots pair each read with its update, and no route returns it.
- The stage's counts and the problem that stopped it are in the refresh status, as every stage's are; a problem completes the stage and never fails the run.
- Posters are files, one JPEG for each movie in the thumbnails folder's `movie-posters/`, named by its item's id and kept as TMDB sends it, so the catalog holds only each movie's poster path, and a poster can't disagree with a record of it.
  - `MoviePosterStore` owns the folder and keeps an index of each poster's version, size, and write time, built from the folder on first use, so serving items reads no poster's file.
  - Each fetch downloads a movie's poster after the movie's write, each holding the gate in turn. The refresh's stage then downloads the posters missing for its other movies, and last removes the posters it no longer keeps while holding the gate, so a fetch meanwhile can't save one it then removes.
  - A poster's request answers as a movie's does, so TMDB unreachable or limiting requests stops the fetch the same way, while a poster TMDB doesn't find, or one that isn't a JPEG, fails alone.
  - A list query adds each item's poster fields from the index beside its thumbnail fields, and `GET /api/poster/{itemId}` serves a poster through the thumbnail route's own code, so both cache by version alike.
  - Each fetch publishes one `itemPostersChanged` as it ends, so a refresh's posters reach every device when its TMDB stage ends, and Fetch from TMDB's, with no refresh, at all.

## Logging and Diagnostics

- `last.log` in the data folder holds structured entries, one JSON object per line. `docs/api.md` describes their fields, and what `POST /api/logs/client` takes.
- One writer, `ServerLogService`, writes them all, and every service shares it:
  - the server's `ILogger` output, through `ServerLogProvider`;
  - clients' entries, which `POST /api/logs/client` checks first;
  - the server's hand-written entries and Avalonia's warnings and errors.
- The writer sets each entry's time and id, and drops one below the minimum level, `logging.minimumLevel` in `core-settings.json`.
  - The minimum level is `trace`, `debug`, `info`, `warn`, `error`, or `fatal`, and `info` by default or for an unknown name. The server reads it as it starts, so a change applies after a restart.
  - From loggers outside the app, such as ASP.NET Core's, `ServerLogProvider` takes only warnings and errors. Its filter rules are its own, so the console's levels don't change what it takes, and it doesn't change what the console shows.
  - An exception logged through `ILogger` is written only as its root cause's type, its code, and where in the app's own code it happened, never its message or stack trace.
  - An entry from a logger outside the app keeps only its message template, its placeholders unfilled, since its values can hold a path or a URL with a token. `ServerLogProvider` decides that by the logger's category, so a scope that gives the entry another `comp` doesn't change it.
  - `AvaloniaLastLogSink` writes Avalonia's warnings and errors the same way, with their area and the sending object's type in `data`, and the first exception among their values as `data.error`, each once per run, by its area and template.
- A restart keeps the log, and rotation limits its size:
  - An entry that would take `last.log` past 25 MB (26,214,400 bytes) makes it `last.log.1` and starts a new `last.log`. The ten newest of those are kept, `last.log.1` the newest, so the log takes up to 275 MB.
  - The older ones move up one number only as far as the first unused one, or over `last.log.10` when there is none. So a rotation that fails part way, as while another program holds `last.log` open on Windows, loses no more of them when the next entry tries again.
  - Startup deletes any past `last.log.10`, before the first entry.
- One process-wide lock covers an entry's time, the size check, the rotation, and the append, so the file's order is the order of its times, and no append meets a rotation part way. Each append opens and closes the file.
- `ServerLogReader` reads the entries for admin's Log Viewer (`GET /control/log-viewer`):
  - It reads from `last.log`'s end back through the archives, one file at a time, and stops once a page is full, it reaches the time window's start, or it reaches a live poll's position, so a request reads only what its page needs.
  - The file's order is the entries' order, so nothing is sorted.
  - It names each file by a hash of its first 64 bytes, which a rename doesn't change, so a cursor finds its file after a rotation, and a file renamed while it reads is read once.
  - It opens each file letting the writer append to it, rename it, and delete it, as Windows otherwise wouldn't.
  - It reads only the fields its filters need from each line, and checks that each line it answers with is whole JSON. It answers with the lines as they are, so a client copies them exactly as the log holds them.
- A line is up to 16 KB. A server entry that would be longer has its message cut, ending in `…`, and a client's is refused.
- The writer reports its own failures on standard error, never through `ILogger`, whose entries come back to it, and drops the entry.
- Each run starts with a `lifecycle` entry giving its version, process id, and listen URL, before the library opens. A failure to start is logged as an error, by `ServerAppHost` before the .NET host runs and by the host after that, such as for a listen port already in use.
- The console has its own provider and levels, so of what's logged through `ILogger` it shows only `Microsoft.Hosting.Lifetime`, the server's lifecycle entries (`ServerLifecycleLog`), warnings, and errors. Hand-written, Avalonia, and client entries go only to `last.log`. A restart's replacement server has no console.
- The WebUI has a log API (`src/logging/log.ts`), `api.log`, which new code logs through, with a method for each level. Each takes an entry with `comp`, `op`, and `msg`, and optionally `evt`, `data`, `cat`, and `context`, and `error` and `fatal` also take the error as `ex`.
  - `cat` is sent only when given, and the server writes `general` for an entry without one.
  - `context`'s fields, `clientOpId`, `traceId`, `spanId`, `clientId`, `sessionId`, `ver`, `build`, and `clientTs`, are sent as the entry's own. The server adds `ingestReqId`, `srcIp`, and `userAgent`.
  - `ex` is sent as the entry's own field, with the error's type and its code, which is a failed request's status or the error's own number, never its message or stack, and the server writes it as `data.error`.
  - A failed send is ignored, so logging never breaks the app.
- The log API's privacy is by construction, so `last.log` never gets a file name or path, a tag, category, preset, profile, or source name, search text, a token, cookie, PIN, or other secret, or an id that can name an item:
  - Its types take `msg`, `op`, `evt`, and `data`'s keys and text only as written in the source, a literal or a union of them. The typecheck refuses text built at run time, such as a template string with a value in it, and a value typed `any`, such as a field of a response read without its type. An object in a conditional loses its literals' types, so it's written with `as const`.
  - `logRules.ts` checks each entry before it's sent, for what gets past the types, such as a value cast to another type.
  - `comp` is one of the WebUI's components, `op` a PascalCase name up to 64 characters, `evt` dot-delimited and lowercase up to 96, and `cat` one of the categories.
  - `msg` has up to 200 characters, with no line break, `/`, `\`, `=`, `@`, or dot between two letters or digits, so it holds no path, URL, file name, domain, or `key=value` pair.
  - `data` is a plain object of up to 16 fields, whose values are text, finite numbers, booleans, null, or a plain object of those, one level deep, and takes up to 2,048 bytes as JSON. Its keys are camelCase, up to 40 characters, and `error` is kept for `ex`.
  - Text in `data` is 1 to 64 letters, digits, `_`, and `-`, and is refused when it has 20 or more and mixes letters and digits, as a token or a generated id does.
  - A key's last camelCase word, without a plural `s`, says what its value is. Text is refused under one that names a title, label, tag, category, preset, profile, source, search, query, text, file, folder, directory, URL, or id, or ends in `name` or `path`, as `tagName`, `sourcePath`, `itemIds`, and `filename` do. Text and numbers are refused under one that names a token, cookie, PIN, password, passcode, secret, authorization, or credential, as `pin` and `controlToken` do.
  - Numbers under a name's key, booleans and null under any key, and text under a key whose last word names neither, such as `sourceType` or `pinAttempts`, are sent.
  - `context` has only its eight fields, each up to 128 letters, digits, and `.:_+-`.
  - An entry that breaks a rule is replaced by one at its level, with the message "Refused a log entry that broke the privacy rules." and the rule's name as `data.rule`, so nothing of it is sent. It keeps its `comp` and `op` once they've passed their checks, so the Log Viewer shows which code to fix.
- The WebUI's log relay (`relayLog`) sends the WebUI's text lines, many of which `relayLogLines.ts` builds, as they are, with `comp` `legacy` and `op` `unmigrated` and each line's own level, without the log API's checks, which can't tell every name in them.
- Connected-client/session diagnostics are exposed through control-plane APIs.

## Packaging and Delivery

- **Velopack** is the sole packaging path. **`.github/workflows/release.yml`** builds self-contained ServerApp outputs per OS, stages WebUI assets, bundles Windows FFmpeg and its license text in CI, packs with `vpk`, and publishes update feeds to Backblaze B2 under `reelroulette/server` with an optional `-dev` tier prefix.
  - Update channels are named `{os}-server` for stable (`win-server`, `linux-server`) and `{os}-server-dev` for dev builds; each prefix holds the feeds for its tier.
  - On Windows, Velopack produces a per-user `Setup.exe` (install under `%LocalAppData%`, no MSI, no elevation). Linux legs produce AppImage-style Velopack bundles.
  - Stable tag releases mirror those installers (`Setup.exe` / `.AppImage`) onto the existing GitHub release; update packages and feed JSON stay on B2; dev releases publish to B2 only.
  - **Velopack-installed** ServerApp runs `VelopackApp` hooks at startup and checks feeds in normal use: background **check-only** polling, with download and apply as confirmed actions in the WebUI's admin section (never auto-restart).
- **Linux AppImage hosts:** When the `APPIMAGE` environment variable is set, ServerApp reconciles its Freedesktop menu entry and hicolor icons under the user’s XDG data home on each launch (silent self-registration; `Exec=` tracks the current AppImage path). Dev/`dotnet run` sessions skip this path.
- ServerApp runtime uses an Avalonia-hosted tray when a compatible desktop session is available; otherwise it runs deterministically in a headless mode.
- CI workflow **`ci.yml`** validates build/test/contract/web checks. **`release.yml`** is the packaging and publish gate on tag / manual dispatch. Local **`verify-linux-packaged-server-smoke.sh`** exercises a Velopack Linux server AppImage headlessly.
- Release version metadata should remain aligned across contract, runtime, project, and package surfaces via **`set-release-version.ps1`** and repo-root **`.version`**.

## Repository Map

- `src/core/ReelRoulette.Core`: domain logic and the library catalog store.
- `src/core/ReelRoulette.Server`: transport/composition layer.
- `src/core/ReelRoulette.ServerApp`: default runtime host and tray.
- `src/clients/web/ReelRoulette.WebUI`: the client, orchestration and rendering.
- `shared/api/openapi.yaml`: canonical API contract source.

## Guardrails

- Keep server layer thin and move business rules into core services.
- Preserve API-authoritative behavior for server-owned flows.
- Keep the WebUI aligned with the server through shared contracts and SSE semantics.
- Avoid client-local authoritative fallback paths in server-owned domains.
- Keep this file current-state only; avoid historical/future narrative here.

## Related Documents

- `README.md`: installing and using ReelRoulette, for end users.
- `docs/api.md`: endpoint and integration contract baseline.
- `docs/dev-setup.md`: development setup, every script and command, local workflow, verification, and release details.
- `docs/domain-inventory.md`: ownership-first implementation map.
- `src/core/ReelRoulette.Core/Playback/README.md`: playback decisions, keyframe indexes, and remux and transcode streams.
- `CONTEXT.md`: concise capability and repository context.
- `MILESTONES.md`: planning, scope tracking, and acceptance evidence.
- `docs/history.md`: what landed on main, by date, with the decisions made and the numbers worth keeping.
- `ISSUES.md`: known bugs, until they are fixed.

# API Baseline

This document is the practical API integration baseline for ReelRoulette clients and contributors.
It describes current behavior and endpoint surfaces without roadmap/milestone history.

## Source of Truth

- Canonical contract: `shared/api/openapi.yaml`
- If this document and OpenAPI disagree, OpenAPI is authoritative.
- OpenAPI lists every `/api/*` and `/control/*` route the server maps, plus `/health`. Only the WebUI shell (`/`) and `/runtime-config.json` are left out. A test compares the spec's paths with the server's route mappings.
- Keep this file focused on integration semantics, not implementation history.

## Contract Principles

- Core/server owns authoritative domain logic and persisted state.
- The WebUI is the only client, an API/SSE orchestration and rendering layer.
- Server-owned flows must not gain client-local mutation fallbacks.

## Server Version

`GET /api/version` gives the server's version and what it can do now:

- `appVersion`, the 4-part assembly version
- `assetsVersion`, the release version, which the WebUI shows
- `capabilities[]`
- `libraryState` and `libraryMessage`, as `GET /control/status` reports them. The route answers without a library, so a client learns from it why library routes and the event stream answer 503.
- `settingsMessage`, while the server runs with default settings because it couldn't read `core-settings.json` as it started and kept the file aside: it says so and how to get the saved settings back. It is null otherwise, and lasts for that server run, since the next start reads the defaults saved in its place.

`capabilities` lists only `api.showInFileManager`, and whether it does depends on the caller. It is listed only for a localhost request, as Auth and Pairing defines it, while the server has a desktop session to open a file manager in, so it says whether `POST /api/show-in-file-manager/{itemId}` would be accepted from that caller. The WebUI treats it as optional and offers Show in File Manager only when it is listed.

## Auth and Pairing

Pairing endpoints:

- `GET /api/pair?token=...`
- `POST /api/pair` with `{ "token": "..." }`

Protected-route behavior:

- Pairing covers `/api` routes only. Unpaired `/api` requests return `401` when auth is required. The WebUI's files, `/runtime-config.json`, and `/health` load without a session.
- Localhost trust can be enabled for local development workflows. Localhost means a direct connection from the server machine: from loopback, or to the server's own LAN address from that address. A request through a reverse proxy is not localhost, even when the proxy runs on the server machine, and neither is a request with no remote address.
- Requests from other devices require valid pairing/session when auth is enabled.

Remote connections:

- With **Allow remote connections** (`bindOnLan`) off, every request from another device returns `403` on every path, directly or through a proxy. API and control routes answer with an `ErrorResponse`, other paths with plain text.

Reverse proxies:

- Forwarded headers (`X-Forwarded-For`, `X-Forwarded-Proto`, `X-Forwarded-Host`) are applied only from loopback, one hop. From such a proxy, the request takes the client's address, scheme, and host, so cookies and `/runtime-config.json` follow the proxy's HTTPS address. Forwarded headers from any other address are ignored, and the first such request from each address writes a warning to `last.log`.
- Any forwarding header, including `Forwarded` and `X-Real-IP`, makes a request non-local, whether or not it was applied.
- `GET /api/events` sends `X-Accel-Buffering: no` so nginx does not buffer events.

Session/cookie behavior:

- Server issues generated session-id cookies (not raw pairing token values).
- Cookie policy is runtime-configurable (same-site `Lax` or `Strict`, secure mode, session duration). In the default `Request` secure mode, a cookie is `Secure` when the client used HTTPS, including through a proxy.
- Auth middleware validates the session cookie first, and then, unless legacy token auth is turned off (it is on by default), the pairing token as a `Bearer` header or a `token` query parameter. A control session also authorizes `/api` requests.

Control-plane auth (`/control/*`):

- Localhost requests are trusted on every control route. A request to the server's own LAN address from the server machine counts as localhost. A request through a reverse proxy does not, even when the proxy runs on the server machine.
- A non-localhost request returns `403` while remote connections are off. Otherwise it needs a control session cookie (`rr_admin`) from `POST /control/pair`, or the control token as a `Bearer` header when legacy token auth is allowed, and returns `401` without one. A `token` query parameter is never accepted on control routes, so the control token stays out of URLs and request logs. There is no setting that turns this off.
- The server generates a control token on start when none is set and saves it as `controlRuntime.adminSharedToken` in `core-settings.json` in the server data folder. The WebUI's admin section shows it under Control.
- `POST /control/pair` with the token in its JSON body returns `200` and sets the admin cookie; there is no `GET` form. A wrong or missing token returns `401` with the reason "The control token is wrong." and logs a warning with the remote address to `last.log`, never the token.
- `GET /control/access` returns `204` with no body to a caller the control routes accept, and the control gate's `401` otherwise. It reads nothing, so the WebUI asks it before an admin action, such as Delete files…, and asks for the control token only on its `401`. Its requests to `/control` routes, and pairing's, go around its reading of a `401` as a device that needs pairing.
- Changing the token through `POST /control/settings` ends every control session. A non-localhost caller gets a fresh admin cookie in the same response, so the rest of its save goes through.
- A control session also authorizes `/api` requests.

## Cookie Runtime Policy

Runtime controls include the pairing cookie policy options.

Recommended profiles:

- Localhost dev: relaxed cookie policy appropriate for local HTTP.
- LAN/prod-style: HTTPS + secure cookie settings.

The WebUI and the API share one origin, directly or through a proxy, so the server has no CORS policy.

## Web Runtime Configuration (WebUI)

Web client bootstraps runtime config from `/runtime-config.json`.

Required keys:

- `apiBaseUrl` (absolute `http`/`https` API root)
- `sseUrl` (absolute `http`/`https` SSE URL, typically `/api/events`)

Optional keys:

- `pairToken` (sent only to a caller that pairing already accepts)

Served by the server, `/runtime-config.json` loads for every caller. `apiBaseUrl` and `sseUrl` use the scheme and host the caller used, which through a proxy on the server machine are the proxy's. `pairToken` is included only for a caller that `/api` pairing already accepts, so a device that is not paired gets the pairing prompt.

Validation behavior:

- Missing required keys or non-http(s) URLs fail startup with explicit config errors.
- URL normalization handles trailing slashes.

## Eventing Contract (SSE)

`GET /api/events` uses a stable envelope shape:

- `revision`
- `eventType`
- `timestamp`
- `payload`

Reconnect/resync behavior:

- A stream opened without a last event ID starts with `streamOpened` (payload `currentRevision`), whose envelope revision is the server's current revision and is not a new one. It is sent only on such a stream, before any other event.
- Client reconnects with `Last-Event-ID` (or `lastEventId` query fallback), including 0. The WebUI resumes with the last event ID, and takes the revision of a `resyncRequired` it receives. A client with no revision yet takes the `streamOpened` revision; `streamOpened` never moves a revision the client already holds.
- Optional `clientId` / `sessionId` hints support continuity and self-event suppression.
- Server replays buffered events newer than last revision when available.
- A stream with nothing written for 20 seconds gets `event: ping` with `data: {}` and no `id`, outside the envelope: it takes no revision, moves no client's last event ID, isn't replayed, and isn't listed in admin's API events. A stream whose ping fails to write ends.
  - The WebUI listens for `ping` apart from its envelope handlers, and reopens its stream with its last event ID after 45 seconds with nothing on it, event or ping.
- If replay gap exceeds retention, server emits `resyncRequired`. A last event ID ahead of the current revision, as after a server restart, also gets `resyncRequired` with reason `revisionGap`, carrying the client's last event ID as `lastEventId` and the server's revision as `currentRevision`.
- The server also publishes `resyncRequired` to every stream, and keeps it for replay: after clear-stats, with reason `playbackStatsCleared`, after an import replaces the library, with reason `libraryReplaced`, after a source's folder moves, with reason `sourceMoved`, and in place of a `bulkItemStateChanged`, `bulkItemRatingChanged`, `itemMetadataChanged`, `itemsRemoved`, `itemPostersChanged`, or `resumePositionsCleared`, or tag apply's or Auto Tag apply's `itemTagsChanged`, that would list more than 1,000 items, with that event's type as its reason and a `last.log` line saying so, one for all of an Auto Tag apply's.
  - A published one carries the revision before it as `lastEventId` and its own as `currentRevision`.
  - At about 147 bytes an item, a change to all of a 49,466-item catalog would otherwise send each device 7.2 MB and keep it in the replay history.
- WebUI player: on `resyncRequired`, it reads the playing item again with `POST /api/library/item`, taking its favorite, blacklist, and rating, and each session start of a queue step brings its item's flags and rating.
- Each refresh stage publishes `refreshStatusChanged` as it starts, as the run's `currentStage`, then its progress at most every 500 ms, the source stage's fingerprinting included. The source stage also publishes as it reaches each source, in each listing, and each stage's completion event is always published.
- WebUI Library tab: `resyncRequired` and the four source events reload the loaded list-query window whether the tab is shown or hidden, keeping its scroll position. The source events', a finished refresh's, `itemsRemoved`'s, and `itemPostersChanged`'s reloads go through one coalesced reload, one in flight at a time, and `resyncRequired` reloads at once, replacing a reload in flight, so a reconnect recovers from a request that stalled. Favorite, blacklist, playback, tag, metadata, and rating updates patch that window or reload it the same way, and an event for many items, such as `bulkItemStateChanged`, patches every loaded tile it names or reloads the window once. `itemsRemoved` reloads the window once.
- WebUI queue: every queued entry of an item takes `itemStateChanged`'s and `bulkItemStateChanged`'s favorite and blacklist, `resumePositionChanged`'s saved place, and `resumePositionsCleared`; `itemPostersChanged` reads the queued movies' pictures again, and `resyncRequired` reads every queued item again, both through `POST /api/library/items`, one read at a time; and `itemsRemoved` takes the removed items' entries out of the queue.
- WebUI presets: each `presetCatalogChanged`, the page's own changes included, and each `resyncRequired` reload the presets, a burst sharing one reload.
  - The WebUI tells another device's changes from its own by `clientId`, a null one counting as another device's, and what changed by comparing the reloaded list with each preset as it held it when the event came.
  - When another device changes the filter of the preset the page has applied unchanged, or a resync finds it changed, the page applies the new filter.
- WebUI Filter and Tags tabs: while it shows, the Filter tab loads its sources, tags, and presets again on `tagCatalogChanged`, `sourceAdded`, `sourceUpdated`, `sourceStateChanged`, `sourceRemoved`, and `resyncRequired`, and while it shows, the Tags tab loads its tags again on `tagCatalogChanged`, keeping its unsaved changes, and on `resyncRequired` while it has none, or, while it has some, once the catalog after the resync comes, keeping them, a burst sharing one load. A hidden tab loads when it next shows. The source list (`GET /api/sources`) loads again once for a burst of source events or a resync, once something has loaded it, so an open profile dialog's Sources tab follows them too.
- WebUI tag catalog: `tagCatalogChanged` carries the catalog, `categories` and `tags`, each tag with its `id`, and `merges`, each tag the change merged into another as `{ fromId, intoId }`.
  - On each, the page moves each merged tag's id to the tag it merged into, and drops the ids of tags and categories the catalog no longer has, in what it holds: its applied filter, the Filter tab's unsaved changes and presets, the presets and each profile's default filter it holds, the Tags tab's held changes and selection, its loaded tiles, and the Randomization tab's tag spread, as the server did in what it stores. It queries the library again when that changed the library's query, and while the query names any tag, since a merge or a move can change what its tags match, as the page's own tag save does.
  - A kept Auto Tag scan clears when one of its rows' tags left the catalog.
  - The Info tab, Auto Tag, and duplicate review name the tags items hold by id from the catalog, leaving out an id it no longer has, and duplicate review's cards take a merge too.
  - After a resync, which may have missed one, the page takes the catalog as a `tagCatalogChanged` without merges once the presets reload the resync asked for has ended, whether the presets loaded or not, loading it (`POST /api/tag-editor/model`) unless something has since: an id the catalog no longer has goes from what the page holds, while the presets and the profile list bring a missed merge's tag into the applied preset and Default first. It queries the library again only when that changed the query, which the resync reloaded already.
- WebUI profiles: the page reads the active profile's state once the server is ready, before its first query and before any play, and a reconnect or a resync loads only the profile list again. `profilesChanged` brings the profile list and `newProfiles`, and a change to the active profile's sources, or to the tags and categories it hides, starts the Library tab over and loads the Info tab and the Shuffle cycle again; a change to the presets it hides rebuilds the preset dropdown.
- WebUI playlists: once the Queue tab, Add Profile, or Edit Profile has asked for the playlist list, or a playlist is loaded, `playlistCatalogChanged`, `resyncRequired`, `profilesChanged`, the four source events, `itemsRemoved`, `serverReady`, and a profile switch read it again, a burst sharing one read.
  - The WebUI tells another device's changes from its own by `clientId`, a null one counting as another device's, and pops up another device's, though none after a resync, which can't tell whose they were.
- WebUI Info tab and loudness baseline: `sourceStateChanged` loads the Info tab again while it shows, and the library's loudness baseline, since the library totals and the baseline count only enabled sources.
- When the server starts stopping, it ends every open stream normally. Clients reconnect as after any dropped stream.
- `playbackRecorded` always includes `itemId`, `clientId`, `sessionId`, `playCount`, `lastPlayedUtc`, and `previousLastPlayedUtc`, with `clientId` and `sessionId` null when the play's request named none.
  - `playCount` and `lastPlayedUtc` are the play count and last-played time after this play, so a dated play older than the last played kept carries that one unchanged.
  - `previousLastPlayedUtc` is the last-played time from before this play, and is null when the file had never been played.
  - Clients copy `playCount` and `lastPlayedUtc` onto a loaded tile.
  - The WebUI's Info tab shows `previousLastPlayedUtc` on the current file from an event for the playing item; an event for another item changes nothing.
- `resumePositionChanged` includes `itemId` and `position`, where the video was left, `{ positionSeconds, durationSeconds }`, or null once its place was cleared.
  - `POST /api/resume/save` publishes it for a settling save that saved a place and for any save that cleared one, and not for the throttled saves while a video plays, so they don't crowd the shared replay history.
- `resumePositionsCleared` includes `itemIds`, the items whose places `POST /api/resume/clear` cleared, or `resyncRequired` comes in its place for more than 1,000 items.
- `itemStateChanged` includes `itemId`, `path`, `title`, present only once the item has one, `sourceId`, the source the item is in, `isFavorite`, `isBlacklisted`, and `previousIsFavorite` and `previousIsBlacklisted`, the values from before this change, and `clientId`, the client that made the change, from its favorite or blacklist request, or null when the request named none.
  - The event goes to every client, the one that made the change too.
  - The WebUI uses the previous values for an item outside the loaded window, which reloads that window only when the change brings the item into the filter or takes it out.
- `itemRatingChanged` includes `itemId`, `path`, `title`, present only once the item has one, `sourceId`, `rating`, and `previousRating`, the rating before this change, each in stars or null for none, and `clientId`, the client that made the change, from its rating request, or null when the request named none.
  - `POST /api/rating` publishes it only when the rating changed, and it goes to every client, the one that made the change too.
  - The WebUI's Info tab, and the player's star and the stars it opens, show the new rating at once, unless a change made on this device is still waiting or on its way, the Info tab loads again, and the WebUI pops up a change whose `clientId` isn't its own, one without a client id counting as another device's.
  - The Library tab puts the new rating on a loaded tile, and reloads its loaded window only when the change can alter what it shows, its order, or how many items match: under Only unrated or a minimum rating when `rating` takes a loaded tile out, or `rating` and `previousRating` show an item outside it comes in or goes out, and under the Rating sort for any change.
- `bulkItemStateChanged`, from `POST /api/bulk/item-state`, includes `flag` (`favorite` or `blacklist`) and `value`, what the request set, `count`, how many of the named items are in the library, `items`, the ones whose favorite or blacklist changed, each with `itemId`, `sourceId`, `isFavorite`, `isBlacklisted`, `previousIsFavorite`, and `previousIsBlacklisted`, and `clientId`, from the request, or null when it named none.
  - It is published once for the whole request, when `count` is above 0, in place of one `itemStateChanged` per item, and goes to every client.
  - The WebUI updates its loaded tiles and the playing item from `items`, and a client whose `clientId` isn't the event's pops up one message for the batch, such as "Added 3 items to favorites on another device".
- `bulkItemRatingChanged`, from `POST /api/bulk/rating`, includes `rating`, the rating the request set in stars or null for none, `count`, `items`, the ones whose rating changed, each with `itemId`, `sourceId`, `rating`, and `previousRating`, and `clientId`, published once for the request when `count` is above 0.
  - The WebUI applies it as it applies `itemRatingChanged` to each item, and another client pops up one message for the batch, such as "Rated 3 items 3.5 stars on another device".
- `itemMetadataChanged`, from `POST /api/metadata`, `POST /api/bulk/metadata`, and TMDB's fetch, in a refresh or from `POST /api/library/tmdb-fetch`, includes `items`, the ones the write changed, each with `itemId`, `sourceId`, and `metadata`, both fields after the change, each null when not set, and `clientId`, from the request, or null when it named none.
  - It is published once for the write, only when it changed an item, and goes to every client.
- The item events carry each item's `sourceId` so that a client can leave out changes to items in sources its profile hides, since every event goes to every client.
- `profilesChanged`, from each profile create, update, and delete, each visibility write, each tag, category, preset, or playlist write that changes what a profile hides, and each source removal that takes the source out of a profile's chosen sources, includes `profiles`, every profile after the change, and `newProfiles`, what a profile added later would hide, as `GET /api/profiles` gives them, and `clientId`, from the request, or null when it named none.
- `playlistCatalogChanged`, from each playlist create, update, rename, reorder, and delete, includes `playlistId`, the playlist changed, or null for a reorder, and `clientId`, from the request, or null when it named none. An item's removal takes it out of every playlist and publishes none.
- `playbackSettingsChanged`, from each `POST /api/playback/settings` that changes the playback settings, includes `settings`, the playback settings after the change, from which the WebUI takes the queue's limit.
- `randomCycleChanged`, from each `POST /api/random` that picks an item, each `POST /api/random/record` that counts any, and each `POST /api/random/reset`, includes `profileId`, the profile whose shuffle cycle changed, and `itemIds`, the items the pick or the record counted, in order, empty for a reset.
  - It carries no numbers, since they depend on each page's own filter and options, so a page on that profile reads its own again with `POST /api/random/cycle`.
- `itemsRemoved`, from `POST /api/library/delete-files`, `POST /api/duplicates/apply`, `POST /api/sources/{sourceId}/remove`, and each library refresh's source stage, includes `itemIds`, the items removed from the library, and is published only when it removed any. The WebUI reloads its loaded library window, its Info tab, and the library's loudness baseline once, drops the items from the queue, and reads the playlist list again once it has been asked for.
- `sourceAdded` and `sourceUpdated`, from changing a source's name, media types, contents, or more than one, include `source`, the source as `GET /api/sources` now lists it, and `sourceRemoved` includes `sourceId`; with `sourceStateChanged`, from enabling or disabling a source, one is published for each source change.
- A movie TMDB's fetch writes publishes `tagCatalogChanged` with reason `tmdbFetch` when it added a tag or a category, then `itemTagsChanged` with that movie's own added and removed tags, then `itemMetadataChanged`, each only for what changed, so every device knows the tags the movie's events name. The refresh's fetch names no client.
- `itemPostersChanged` includes `itemIds`, each once, the movies whose posters a TMDB fetch saved or removed, published once as Fetch from TMDB's fetch or a refresh's TMDB stage ends.
- `itemTagsChanged` includes `resolvedItemIds`, the catalog item ids of the files the change applies to, which the WebUI matches tiles and its own saves by, and `addedTagIds` and `removedTagIds`.
- The WebUI matches every item event to loaded tiles and the playing item by item id only, so two files whose paths differ only in case stay apart. It names items by id in favorite, blacklist, rating, record-playback, and tag-editor requests.

## Error Semantics

- Deterministic missing-media behavior returns:
  - `404 { "error": "Media not found" }` on `GET /api/media/{token}`.
- A file that is there but can't be read, such as on a stalled drive or share or one the server isn't allowed to read, returns `503 { "error": "Media can't be read" }` on `GET /api/media/{token}`, and `503` with code `play_media_unreadable` on `POST /api/playback/sessions`.
  - Both routes open the file to decide, so a `404` for a known token or id means the file is missing, and each writes a warning line to `last.log` naming the error's type, without the path.
  - A stalled share can hold the answer for as long as the open waits.
- A `GET /api/media/{token}` response still being sent when the server starts stopping is cut off, so a player that has stopped reading does not hold up shutdown.

### Running without a library

- When the server cannot use its catalog, every `/api` route answers **503** `ErrorResponse` with the reason in `error` and `code` set to:
  - `library_newer` (a newer version of ReelRoulette saved the catalog, and it was left unchanged).
  - `library_damaged` (the catalog is not a database, is corrupt, or has another schema, and was moved aside to `library.db.refused`, or a refused file from an earlier start is still there).
  - `library_missing` (there is no catalog, but catalog backups exist).
  - `library_unreadable` (a catalog file could not be opened or read at the moment, for example because another program has it locked, or the backup before its upgrade couldn't be written, and it was left unchanged).
- Routes that work without a library stay open: `/api/version`, `/api/pair`, `/api/web-runtime/settings`, `/api/backup/settings`, `/api/refresh/settings`, `/api/resume/settings`, `/api/playback/settings`, `/api/logs/client`, the library import routes under `/api/library/import` and `GET /api/library/backups`, since an import or a restore is how a library comes back, and `POST /api/sources/check-path`, which an import's source folders use.
- Events, sources, and presets are refused too.
- A caller that is not paired still gets **401** first.
- `GET /api/version` and `GET /control/status` report the same state, and `/control/*` routes, including restart, stop, and update, keep working.

## Current Endpoint Surface

### Health and pairing

- `GET /health`
- `GET /api/pair`
- `POST /api/pair`

### Version

- `GET /api/version`

### Library, playback, presets, playlists, sources

- `GET /api/presets`
- `POST /api/presets/add`
- `POST /api/presets/{presetId}/update`
- `POST /api/presets/{presetId}/rename`
- `POST /api/presets/reorder`
- `POST /api/presets/{presetId}/delete`
- `GET /api/playlists`
- `POST /api/playlists/add`
- `POST /api/playlists/{playlistId}/update`
- `POST /api/playlists/{playlistId}/rename`
- `POST /api/playlists/reorder`
- `POST /api/playlists/{playlistId}/delete`
- `GET /api/profiles`
- `POST /api/profiles/add`
- `POST /api/profiles/{profileId}/update`
- `POST /api/profiles/{profileId}/delete`
- `GET /api/profiles/{profileId}/state`
- `POST /api/profiles/{profileId}/values`
- `POST /api/profiles/{profileId}/filter`
- `POST /api/profiles/visibility`
- `POST /api/random`
- `POST /api/random/ahead`
- `POST /api/random/record`
- `POST /api/random/cycle`
- `POST /api/random/reset`
- `POST /api/resume/save`
- `POST /api/playback/sessions`
- `GET /api/playback/sessions/{playbackSessionId}`
- `POST /api/show-in-file-manager/{itemId}`
- `GET /api/sources`
- `POST /api/sources/check-path`
- `POST /api/sources/add`
- `POST /api/sources/{sourceId}/update`
- `POST /api/sources/{sourceId}/enabled`
- `POST /api/sources/{sourceId}/remove`
- `POST /api/library/import/upload`
- `POST /api/library/import`
- `POST /api/library/import/cancel`
- `GET /api/library/backups`

#### Sources

- Every source route but `GET /api/sources` is an admin action, accepted by the `/control` routes' check, so from another machine only with a control session or the control token; any other caller gets **403** with `control_token_required` and "Managing sources is an admin action, which needs the server's control token.", and `last.log` a warning naming the action and the address.
- `mediaTypes`, in every source's answer and its library stats, is `all`, `videos`, or `photos`, the files the source takes into the library. A file's type goes by its extension, so a GIF is a photo. Adding and updating a source take it, and answer **400** with "mediaTypes must be all, videos, or photos" when it's missing or unknown.
- `contents`, in every source's answer and its library stats, is `any` or `movies`, what the source holds. Adding and updating a source take it, and answer **400** with "contents must be any or movies" when it's missing or unknown.
- `POST /api/sources/check-path` (`{ rootPath }`) answers `{ message, defaultName }`: why the typed folder can't be added, as a sentence for the user, or no message when it can; and the name a source added there shows without one of its own, its folder's name or the whole path for a root such as `D:\`, or none for a path that isn't a full one.
  - The folder must be a full path, a folder on the server, and not a source already, inside one, or holding one, since a file in both sources would get two items.
  - Paths are trimmed and compared ignoring case and trailing separators, with `.` and `..` resolved, and on Windows either slash; Windows drive roots such as `D:\` stay a volume root.
  - A source whose folder is missing, such as an unmounted share, is still named as a source.
  - With `forImport`, it checks a folder an import points one of its source folders at: only that it is a full path to a folder on the server, since the import replaces the sources it would be compared with. It then works without a library.
  - With `sourceId`, it checks a new folder for that source, as the update route would move it there:
    - The same checks, with the source itself left out, so a folder inside or holding it can be.
    - And "None of this source's files are in that folder." when the folder holds none of up to 20 of the source's items' files, spread through them in path order, each at its relative path; a source without items skips this.
    - Its own folder, as adding would store it and compared exactly, has no message, and a source no longer in the library has "That source is no longer in the library."
- `POST /api/sources/add` (`{ rootPath, displayName, mediaTypes, contents }`) refuses a folder the check flags with **400** and its sentence; otherwise it adds the source, enabled, with `displayName`, trimmed, or else named after its folder when it's missing or blank, answers with it (`SourceResponse`), publishes `sourceAdded`, writes a `last.log` line with its id, media types, and contents, and starts a refresh, which is how the files it takes enter the library.
  - A refresh that runs is canceled and starts again once it has stopped, as the refresh pipeline section describes.
  - A new source joins only the profiles that follow all sources.
- `POST /api/sources/{sourceId}/update` (`{ rootPath, displayName, mediaTypes, contents }`) saves all four in one write, answers with the source, and publishes one `sourceUpdated` when any changed.
  - `rootPath` is the source's own folder, as adding would store the typed one and compared exactly, so a trailing separator is no change while a case-only rename on Linux is one; or another folder, which moves the source there.
  - An empty name clears the stored one, so the source shows its folder's name. A name another source has isn't refused, since the admin section's validation keeps it from being sent.
  - A change to the name writes a `last.log` line with the source's id, and a change to the media types or the contents one each with its id and the new value, and no name or path.
  - A change to the media types or the contents starts one refresh, or cancels a running one and starts it again once it has stopped. The refresh removes the source's items of a type it no longer takes, as the refresh pipeline section describes, and adds its files of a type it now takes.
  - A move keeps each item's id, tags, plays, rating, and metadata, at its relative path in the new folder, with the folder each profile's last picks of it keep, which Spread by folder reads.
    - It refuses a folder the path check with `sourceId` flags with **400** and its sentence, and answers **409** while a refresh runs ("A refresh is running. Change the folder once it finishes."), since the run would write the old folder's paths back, or an import or a restore runs ("The library is being replaced.").
    - It holds refreshes back while it writes, a refresh started meanwhile answering **409** "A source's folder is being changed.", then publishes `sourceUpdated`, then `resyncRequired` with reason `sourceMoved`, since every view holding an item's full path reads it again, and starts one refresh, whatever else changed with it.
    - It writes a `last.log` line with the source's id and its item count, beside the lines for the other values it changed.
- `POST /api/sources/{sourceId}/enabled` (`{ isEnabled }`) answers with the source and publishes `sourceStateChanged` when the state changed.
- `POST /api/sources/{sourceId}/remove` removes the source, its items with their tags, and the source from every profile's chosen sources, in one write; the files stay on disk, and a removed item's JPEG goes when the next thumbnail stage completes.
  - It publishes `itemsRemoved` for the items, or `resyncRequired` in its place past 1,000, `sourceRemoved`, and `profilesChanged` when a chosen list named the source, and writes a `last.log` line with the item and profile counts.
  - A refresh that runs is canceled and starts again without the source, since it read the source list at its start and would otherwise walk the removed folder and add its files back.
  - The refresh inserts a file it found only while its source still exists, checked in the same statement, so a file it was inserting as the source went gets no item.
  - A filter or preset naming the removed source keeps the id, so one naming only removed sources finds nothing.
- Update, enable, and remove answer **404** with "That source is no longer in the library." for an id no source has, matched ignoring case; each change that succeeds writes a `last.log` line.
- `GET /api/sources` and `GET /api/library/stats` return the folder name when the stored `displayName` is empty, or the whole path for a root such as `D:\`, which has no folder name; they do not write it into the catalog.
  - Both list the sources in the same order: by that name ignoring case, then by folder.

#### Library import

- The import routes and the backup list are admin actions, as the source routes are: any other caller gets **403** with `control_token_required` and "Replacing the library is an admin action, which needs the server's control token.". They work without a library.
- `POST /api/library/import/upload` takes the file as its body (`application/octet-stream`) and streams it to `library.db.upload` beside the catalog, not into memory. One upload is saved at a time, and one sent while another is saved, or while an import or a restore replaces the library, answers **409** "The library is being replaced.".
  - It has its own body limit, 1 GiB, in place of Kestrel's default of about 30 MB, and a larger file answers **413** "The file is larger than the 1 GB an import takes.".
  - A library, current or from an older version, answers its sources as `{ sources: [{ name, rootPath }] }` and waits for its import.
    - `name` is the source's stored name or, without one, its folder's name, or the whole path for a root, so each source has one.
    - `rootPath` is its folder on the machine the library came from, which a remap's `from` names; each folder comes once.
    - They are ordered by name ignoring case, then by folder, as the sources list is.
  - A file that isn't a ReelRoulette library answers **422** with `not_a_library`, and one a newer version saved **422** with `library_newer`; either is deleted.
  - A file the server can't save or read answers **500** "The server couldn't save the file.".
  - The upload stays until an import takes it, whether that import succeeds or fails, until it is canceled or replaced by the next upload, or until the server restarts, which deletes it.
  - The server isn't left with an unconfirmed library: the upload isn't the catalog store's incoming file, which the store's recovery would promote after a restart without a live library.
- `POST /api/library/import` (`{ remap: [{ from, to }] }`) replaces the library with the upload while the server runs, and answers **204**; with `{ backup }`, a file name the backup list gives, it replaces it with that backup instead, which is how admin restores one.
  - A restore takes no remap, since a backup's source folders are this server's, and a backup that is gone, isn't a backup's name, or is at a newer version answers **400** "That backup is no longer on the server.".
  - Each source folder named in `remap` points at its new folder, through the catalog store's remap, stored resolved as adding a source stores a folder, and every other one keeps its path; an entry whose folder isn't a full path is left out.
  - It refuses with **409** while a refresh runs ("A refresh is running."), another import or restore runs ("The library is being replaced."), or a source's folder is being changed ("A source's folder is being changed."), and with **400** when no upload waits ("There's no uploaded file to import. Upload it again.").
  - While it runs, no refresh starts, by hand (**409** "The library is being replaced."), automatically, or from the tray, and an upload answers **409** with the same sentence.
  - Requests that read or write the catalog finish first, up to a minute, after which it answers **409** "The library is busy. Try again in a moment.", and new ones wait until the new library opens. Events, media, thumbnails, and posters don't wait, and the export waits only while it writes its copy.
  - Backups are deferred, and a backup in flight finishes first.
  - It then backs up the current library, whatever the backup settings and the gap, as `library.db.backup.{stamp}.before-import`, or `.before-restore` for a restore, which is kept apart from the backup count and the time between backups, the newest two of them staying.
  - The catalog store moves `library.db` aside, puts the upload in its place, and deletes the one it replaced once the new one opens; a failure at any step leaves the library as it was and answers **500** with a sentence, and a crash between the renames leaves the previous library or the new one at the next start.
  - Once the new library opens, the server rotates the catalog backups as a scheduled backup does while backups are on. While they're off, it only trims the backups taken before an import, a restore, or an upgrade to the newest two, and the scheduled backups stay.
  - A library on the server that a newer version saved, or that can't be read at the moment, is left as it is, with **422**.
  - What each profile keeps, its shuffle cycle included, is the new library's.
  - Afterwards the server reads the presets again, starts the refresh status over as no refresh since the server started, publishing `refreshStatusChanged`, publishes `resyncRequired` with reason `libraryReplaced`, and writes a `last.log` line with the new library's item count and whether the one before it was backed up. A refused or failed upload or import writes one too, with a short reason or the error.
  - Settings, backups, and thumbnail JPEGs stay where they are; the next refresh makes the thumbnails the new library lacks and deletes the ones it doesn't use.
- `POST /api/library/import/cancel` deletes the upload, if one waits and no import is taking it, and answers **204**.
- `GET /api/library/backups` lists the catalog backups a restore can open, at this version or an older one, as `{ backups: [{ name, createdAt, takenBefore, daily }] }`.
  - The backups taken before an import, a restore, or an upgrade come first, then the others, each newest first.
  - `createdAt` is the instant in the backup's file name, with the server's UTC offset then, or its file time for a name without one.
  - `takenBefore` is `import` or `restore` for a backup an import or a restore took of the library it replaced, `upgrade` for one the server took before upgrading the library to this version, and is left out for any other.
  - `daily` marks a backup kept only by daily retention, by the same rule rotation keeps it by.

#### Random playback filter payload

- `POST /api/random`, `POST /api/random/ahead`, `POST /api/random/record`, and `POST /api/random/cycle` accept an optional inline `filterState` (JSON object). Omitted or null, it is the built-in default filter, not the profile's own.
- A filter state has the same fields in random requests, library queries, and presets, and OpenAPI's `FilterState` schema names them with their defaults.
- Fields the schema doesn't name are accepted and ignored by filtering and by the WebUI's preset matching.
- `favoritesMode` and `blacklistedMode` are each `off`, `only`, or `excluded`, read in any case.
- Any other value, including null or a number, counts as missing: a missing `favoritesMode` is `off`, and a missing `blacklistedMode` is `excluded`.
- The catalog's upgrade to schema version 5 wrote each stored preset's modes by the rule the server read them with before: a known mode wins, and otherwise `favoritesOnly` true is `only` and anything else is `off`, and `excludeBlacklisted` false is `off` and anything else, including a missing field, is `excluded`.
- `src/core/ReelRoulette.Core.Tests/Fixtures/filter-mode-resolution.json` locks that rule in the upgrade.
- `audioFilter`, `mediaTypeFilter`, and the values of `categoryLocalMatchModes` are an integer or a name in any case, and the server and the WebUI read them alike: an unknown name or null reads as the default, and a category entry with one is dropped.
- `shared/fixtures/filter-enum-values.json` locks that reading, and the server's and the WebUI's reading of the modes.
- An item is never both favorite and blacklisted, so `only` for both matches nothing; the server accepts that pairing rather than rejecting it.
- A `filterState` that isn't an object returns **400**.
- Eligibility is the library list filter for enabled sources and the sources of the request's `profileId`, plus the request's video and photo options.
- When nothing is eligible, the answer's `item` is null and its cycle numbers are all 0.
- A library with no items returns **503**, as does one the server can't read, each without a `code`.
- Clients send a full `filterState` on every random request.
- For `minDuration` / `maxDuration`, a JSON number is seconds and a string is .NET `TimeSpan` text, such as **`HH:MM:SS`** or `d.HH:MM:SS.fffffff`, so the string `"90"` is 90 days, not 90 seconds, and two-part `H:MM` strings are hours and minutes, not minutes and seconds.
- The WebUI decides which saved preset the applied filter equals, and Core's `FilterStateComparison` compares filters by the same rule.
- It compares the Favorites and Blacklisted modes, treats a missing or `null` `globalMatchMode` as `true` (AND) the same as filtering does, compares `includedTagIds`, `excludedTagIds`, and `includedSourceIds` as sets, compares `categoryLocalMatchModes` by key in any order, treats a missing tag or source list as empty, ignores empty tag and source ids, and treats an empty `categoryLocalMatchModes`, or a category's AND entry, as none.
- `shared/fixtures/preset-filter-equality.json`, which Core and the WebUI both read, locks that comparison.
- Both compare `onlyBrowserPlayable` and `onlyUnrated`, each missing equal to false, and `minRating`, missing equal to null, as is a value that isn't a rating.
- Both also compare `addedRange`, `createdRange`, and `releasedRange` by the choice, a preset's name or a custom range's days, so `last30Days` differs from a custom range of the same days, and the WebUI reads them as the server does, locked to `shared/fixtures/filter-date-ranges.json`.

#### Random pick options

- `POST /api/random` takes an optional `options` object.
- Each option takes its default when it is missing.
- `shuffle`, on by default, leaves out the items picked in the profile within the window until every eligible item has been, and then starts a new cycle whose first pick is never the last pick.
- `rememberPlaysForDays` is that window: 1, 7, 30, or 90 days, 30 by default, or null for until every eligible item has been picked; any other value reads as 30.
- `spreadByFolder`, on by default, leaves out the items in the folders of the profile's last 16 picks, or of half the eligible set's folder count, rounded down, when that is fewer, unless those folders hold every item left; a folder is the item's immediate parent.
- `spreadByTags` is `off` by default, or `allTags` or `byCategory`, read in any case, and null or any other value reads as `off`: it makes items whose tags came up in the profile's last 16 eligible picks beyond their share of the eligible set less likely, rarer tags more so, counting every tag, or under `byCategory` only the tags of the categories in `spreadCategoryIds`, where null counts as none and an id no category has is ignored.
- Having no tags counts as a tag of its own, and a tag an item holds that isn't in the tag list has no category.
- `favorLessPlayed` makes items with fewer plays, and those not played lately, more likely.
- `favorNewlyAdded` and `favorNewlyCreated` give the items added, or created, in the last 14 days one 20% share of the picks, newer ones more, and with both on an item counts from the later date.
- `favorHigherRated` makes higher-rated items more likely, an unrated item counting as 2.5 stars.
- Each is off by default, and with every option off picks are pure random.
- Every pick is kept in the catalog for the profile its `profileId` names, by item id and pick time, whatever the options, so every device on the profile shares one shuffle cycle.
  - No `profileId`, or one the library doesn't have, uses the default profile's.
  - A change to the filter or the options keeps it, and so do a server restart, an export, and a backup.
  - Only a new cycle and a reset clear picks. One past a request's window isn't counted but stays, so a request with a longer window counts it again.
  - Deleting a profile deletes its picks, and deleting an item deletes every profile's picks of it.
  - A pick the catalog doesn't save still plays, with a `last.log` warning, and isn't kept.
- Each pick publishes `randomCycleChanged`, and a pick that finds nothing publishes nothing.
- Every pick avoids the items in the request's optional `queueItemIds`, the device's queue in order, played entries and picks made ahead included, whatever `shuffle` says.
  - When that leaves nothing, the pick takes the eligible items not queued, setting `shuffle` aside, and it repeats a queued item only when every eligible item is queued.
  - The cycle numbers don't look at the queue, so `POST /api/random/cycle`'s body (`RandomCycleRequest`) is the pick's without it, and `POST /api/random/record`'s (`RandomRecordRequest`) adds the ids it counts.
- The answer's `cycle` holds the profile's Shuffle cycle numbers after the pick: `picked`, the eligible items picked within the window, `eligible`, and `remaining`, which with `picked` adds up to `eligible`.
- `POST /api/random/cycle` takes the same body without `queueItemIds` and answers those numbers as they stand, without picking or changing anything, with the same 400 and 503 answers as a pick.
- `POST /api/random/ahead` takes the pick's body with `count`, how many to pick, 1 to 50, a number outside that reading as the nearer end, and `waitingPicks`, how many of `queueItemIds`' last entries are picks made ahead still waiting, 0 by default and at most their count.
  - It answers `{ items, cycle }`: the picked items in order, each as a pick's `item`, none when nothing is eligible, and the cycle numbers as they stand.
  - The picks are made as `POST /api/random` would make them one after another, each avoiding the queue and the picks before it, and with Spread by folder and Spread by tags seeing the waiting picks as picked.
  - It keeps nothing and publishes nothing: a pick made ahead counts in the profile's cycle only once it joins the device's queue.
  - An item a refresh removes during the request is left out of `items`, and the answers for a bad filter and an empty or unreadable library are a pick's.
- `POST /api/random/record` takes the cycle's body with `itemIds`, the picks made ahead that joined the device's queue, in queue order. The WebUI sends it when a pick it asked for ahead joins its queue.
  - It counts each in the profile's cycle in order, as `POST /api/random` counts its pick, a new cycle included, and answers the cycle numbers after them.
  - An id no longer in the library is skipped, and an item the filter no longer leaves is still kept as a pick, outside the cycle numbers, starting no new cycle.
  - It publishes `randomCycleChanged` once with the ids it counted, and with none, or an empty `itemIds`, it publishes nothing and answers the numbers as they stand.
  - Its items are saved in one commit, so a record the catalog doesn't save keeps none of them, with one `last.log` warning.
- `POST /api/random/reset` (`{ "profileId"? }`) starts that profile's cycle over, publishes `randomCycleChanged`, and answers **`204`**, or **`500`** with the server's reason when the catalog doesn't take it; the last 16 picks that Spread by folder and Spread by tags look at stay, so the next pick still skips recent folders.
- A pick whose item a refresh removes before the server reads it isn't kept, and answers **`404`** with "The picked file is no longer in the library."
- Each pick writes one `last.log` line naming the options that are on and the window, such as `Random pick options=shuffle,spreadByFolder remember=30d eligible=812 elapsedMs=41.`, without ids or paths.
  - Each `POST /api/random/ahead` writes one the same way, starting `Random picks ahead count=3 picked=3`, the count asked for and the items answered, and each `POST /api/random/record` one starting `Random picks recorded count=2`, the items counted.

#### Browser-playable filter

- `onlyBrowserPlayable` true keeps photos and only the videos whose container a browser can play: a file name ending in `.mp4`, `.m4v`, or `.webm`, in any case (`BrowserPlayableContainers` in Core).
- Videos in any other container, such as `.mkv`, `.avi`, `.wmv`, or `.mov`, are left out of the library query, its counts, and random selection.
- The list goes by container alone and can't see a file's codecs, so `.mkv` is left out: its files didn't play on an iPad and played with broken audio in desktop Firefox.
- Missing or false applies no restriction, so a preset saved without the field filters as before.

#### Rating filter

- `onlyUnrated` true keeps only items with no rating.
- `minRating`, in stars from 0.5 to 5 in half-star steps, keeps items rated at or above it, so it leaves unrated items out, and with `onlyUnrated` true nothing matches; the server applies that pairing as sent rather than rejecting it.
- The library query, its counts, and random selection apply both.
- A `minRating` that isn't a rating, such as a string, 3.2, or 0, reads as no minimum, as `ItemRating` reads a rating, and `shared/fixtures/filter-min-rating.json` locks that reading.
- A missing or false `onlyUnrated` and a missing or null `minRating` apply no restriction, so a preset saved without the fields filters as before.

#### Date filter

- `addedRange` keeps items whose date added falls in a range, `createdRange` items whose date created, the file's modified time, does, and `releasedRange` items whose release date does; they can be used together.
- An item's date added is when the source stage of the refresh that found its file started, or its modified time for a file the library held before the catalog recorded dates added.
- Each field is a preset, `last7Days`, `last30Days`, `last90Days`, `thisYear`, `lastYear`, `last5Years`, or `last10Years`, read in any case, or a custom range, `{ "from": "YYYY-MM-DD", "to": "YYYY-MM-DD" }`.
- Each field takes any preset.
- A filter holds the choice, never resolved dates, so a preset holding `last30Days` always means the last 30 days.
- The server resolves a range each time it filters, in its own time zone and to whole days: `last7Days` is today and the 6 days before it, `last30Days` and `last90Days` likewise, `thisYear` is 1 January to 31 December, `lastYear` the year before's, `last5Years` and `last10Years` run from the same day 5 or 10 years ago to today, and a custom range covers its first and last days.
- The library query, its counts, and random selection apply each, and an item without that date is left out.
- An unknown preset, a date that isn't one, a custom range without both dates, and one that ends before it starts read as no limit, and `shared/fixtures/filter-date-ranges.json` locks that reading.
- A missing or null field applies no restriction, so a preset saved without the fields filters as before.

#### Presets

- There are three kinds of preset, `filter`, `settings`, and `randomization`. `GET /api/presets` returns every kind's, each kind's in its own order, each with its `kind` and its `filterState`, or for a settings or randomization preset its `values`.
- Default, which every kind has, isn't a preset: it isn't listed, and no route can change it.
- Each preset has an id of its own, kept across renames, which `GET /api/presets` returns, the per-preset routes take in their path, and `presetCatalogChanged` carries.
- `POST /api/presets/add` (`{ kind, name, filterState?, values?, clientId? }`) adds a preset after every other one of its kind, with a new id, `POST /api/presets/{presetId}/update` (`{ filterState?, values?, clientId? }`) replaces what it holds, and `POST /api/presets/{presetId}/rename` (`{ name, clientId? }`) renames it, each answering with the preset as written (`PresetResponse`).
- `POST /api/presets/reorder` (`{ kind, presetIds, clientId? }`) takes the id of every preset of the kind once, in the new order, and changes nothing else, and `POST /api/presets/{presetId}/delete` (an optional `{ clientId? }`) deletes one; both answer 200 with no body.
- A filter preset takes `filterState` and a settings or randomization preset `values`, and the other field is ignored.
- `values` holds the WebUI's settings or randomization options by its own names, where a missing one is at its default. Only the WebUI reads them, so the server takes any object, even one another preset holds.
- Names are trimmed, and no two presets of a kind may have the same one, ignoring case (**409**); a preset may take its own name in another case.
- No filter preset may hold the default filter (**400**) or another's by the comparison above (**409**, with `error` naming that preset); a preset keeps its own filter.
- A `kind` that isn't one, an empty name, or a filter state or values that aren't an object is **400**, an id no preset has is **404**, and an order that doesn't name every preset of the kind once is **409**.
- A write the catalog doesn't take, because it throws, as when another write holds the catalog past its busy timeout, or changes no row, as when the catalog lacks a preset the server holds after an earlier failed write, answers **500** with the server's reason, changes and publishes nothing, and writes a `last.log` warning.
- Each write publishes `presetCatalogChanged` with the preset's id, or a null `presetId` for a reorder, and the request's `clientId`, so a client can tell its own change from another device's.
- The WebUI's Filter, Settings, and Randomization tabs save each preset they changed with these routes, one at a time: deletes, then renames, then updates, then new presets, then one reorder, with each rename after the one that frees its name and each update after the one that frees what it holds, so none is refused for a name or a filter another of the tab's own changes gives up.
- Changes that would have presets take each other's names or what they hold, in a loop, can't be sent in any order, so the tab doesn't send them.
- `POST /api/presets/add` adds a preset shown in every profile.
- `POST /api/presets/{presetId}/update` takes an optional `profileId`, the profile a filter preset's update is made in: the preset keeps its stored conditions on each tag the profile hides, itself or through its category, each hidden category's match mode, and each source the profile hides, decided one at a time.
  - An empty source list, stored or posted, means every source, and a result naming every source in the catalog, turned on or off, is stored as an empty list; sources are stored as posted when the profile hides none.
  - The refusals above apply to the filter as it would be stored, so a filter that is the default one in the profile can still update a preset that keeps a hidden condition.
  - No `profileId`, the default profile's, or one the library doesn't have stores the filter as posted.
- A filter preset holds its tags by id, so a tag's rename or move changes no preset.
- A tag's merge and delete change the filter presets that hold the tag in the tag's own write, keeping their ids, are never refused for the filters they leave, and publish no `presetCatalogChanged`: each device applies `tagCatalogChanged`'s merges and drops the ids it no longer lists in the presets it holds.
  - Each tag list a merge changes keeps one entry for the tag merged into, where the first entry of either tag was, so a merge never leaves it twice.
  - `shared/fixtures/filter-tag-merge-delete.json` locks this rule, which the server's change to the filters it stores and the WebUI's change to the filters it holds both follow.
  - A merge or delete the catalog doesn't take changes nothing: the tag, its files, presets, and profiles' filters stay as they were.
- A category's delete removes its id from filter presets' `categoryLocalMatchModes` and randomization presets' `spreadCategoryIds` in the same write, publishing no `presetCatalogChanged`.
- Presets live in a catalog table, and core settings stay in `core-settings.json`.

#### Playlists

- A playlist is a saved list of library items in order, with a name and a filter preset. `GET /api/playlists` answers every playlist in order, those the profile hides included, each a `PlaylistResponse`: `id`, `name`, `filterPresetId`, the filter preset it keeps, or null for Default, `itemIds`, and `hiddenItemCount`.
- Each playlist route that answers a playlist takes a profile, as a `profileId` query parameter on the list and in the body of add, update, and rename, and answers each playlist as that profile shows it.
  - `itemIds` holds the entries whose items are in sources the profile shows that are turned on, in order, each as often as the playlist holds it, and `hiddenItemCount` counts the rest.
  - No `profileId`, or one the library doesn't have, is the default profile, which shows every source, so only turned-off sources hide entries.
- Each playlist has an id of its own, kept across renames, which the per-playlist routes take in their path and `playlistCatalogChanged` carries.
- `POST /api/playlists/add` (`{ name, itemIds, filterPresetId?, profileId?, clientId? }`) adds a playlist after every other one, with a new id, shown in every profile, and answers with it.
- `POST /api/playlists/{playlistId}/update` (`{ itemIds?, filterPreset?, profileId?, clientId? }`) replaces what it names and answers with the playlist.
  - New `itemIds` replace every old entry, those the profile doesn't show included.
  - `filterPreset` is `{ presetId }`, a null `presetId` being Default, so that Default differs from leaving the preset as it is.
  - An update that names neither changes and publishes nothing.
- `POST /api/playlists/{playlistId}/rename` (`{ name, profileId?, clientId? }`) renames it and answers with it.
- `POST /api/playlists/reorder` (`{ playlistIds, clientId? }`) takes the id of every playlist once, in the new order, and changes nothing else, and `POST /api/playlists/{playlistId}/delete` (an optional `{ clientId? }`) deletes one; both answer 200 with no body.
- Item ids the library doesn't have are left out as a playlist is stored, and an item may be in a playlist more than once.
- A filter preset id is stored as posted, a blank one as Default, and the server doesn't check it: the playlist keeps it when the preset is deleted, and the WebUI decides what a gone or hidden preset means.
- Names are trimmed, and no two playlists may have the same one, ignoring case (**409**, with `error` naming that playlist); a playlist may take its own name in another case.
- An empty name is **400**, an id no playlist has is **404**, and an order that doesn't name every playlist once is **409**.
- A write the catalog doesn't take answers **500** with the server's reason, changes and publishes nothing, and writes a `last.log` warning.
- Each write publishes `playlistCatalogChanged` with the playlist's id, or a null `playlistId` for a reorder, and the request's `clientId`, so a client can tell its own change from another device's.
- An item's removal from the library takes it out of every playlist in the same write, and publishes no `playlistCatalogChanged`.
- Playlists live in catalog tables, so they travel with catalog export, import, and backups.

#### Profiles

- A profile is a named view of the library that shows every source, following newly added ones, or a chosen list, with its own color and default filter.
- `GET /api/profiles` answers `ProfileListResponse`: `profiles`, each a `ProfileResponse`, in the order they were added, so the default profile comes first, and `newProfiles`, what a profile added later would hide (see Visibility below).
  - A `ProfileResponse` has `id`, `name`, `color` as lower-case `#rrggbb`, `isDefault`, `followsAllSources`, `sourceIds`, the chosen list, empty while it follows all sources, `defaultFilter`, a filter state, or null for the built-in default filter, and `hiddenTagIds`, `hiddenCategoryIds`, `hiddenPresetIds`, and `hiddenPlaylistIds`, what it hides.
- The default profile, `"Main"` in `#ef7f22` in a new library, always shows every source and can't be deleted; its name, color, and default filter change like any profile's.
- `POST /api/profiles/add` (`{ name, color, followsAllSources?, sourceIds?, hiddenTagIds?, hiddenCategoryIds?, hiddenPresetIds?, hiddenPlaylistIds?, clientId? }`) adds a profile after every other one, with a new id and the default profile's default filter, and answers with it.
- `POST /api/profiles/{profileId}/update` (`{ name?, color?, followsAllSources?, sourceIds?, defaultFilter?, hiddenTagIds?, hiddenCategoryIds?, hiddenPresetIds?, hiddenPlaylistIds?, clientId? }`) changes only the fields it names and answers with the profile; `sourceIds` replaces the chosen list whenever the profile has one after the update, and following all sources drops it.
- `POST /api/profiles/{profileId}/delete` (an optional `{ clientId? }`) deletes the profile with its chosen list, what it keeps for its devices, and its shuffle cycle, answering 200 with no body.
- Names are trimmed, a name another profile has, ignoring case, is **409** with `error` naming it, and a profile may take its own name in another case.
- An empty name, a color that isn't `#rrggbb`, a default filter that isn't an object, a chosen list or anything hidden for the default profile, and deleting the default profile are **400**, and an id no profile has is **404**.
- A write the catalog doesn't take answers **500**, changes and publishes nothing, and writes a `last.log` warning.
- Each write publishes `profilesChanged` with every profile and the request's `clientId`.
- A tag's merge and delete change each profile's default filter as they change presets, and a category's delete removes its id from it and from the profile's randomization options; each publishes one `profilesChanged`, with a null `clientId`, when what a profile shows of them changed. A tag's rename or move changes no profile, so it publishes none.
- Profiles live in catalog tables, so they travel with catalog export, import, and backups.
- Each profile keeps its settings, its randomization options, and its current filter for the devices that use it. Every profile starts with the defaults and no current filter.
  - `GET /api/profiles/{profileId}/state` answers `ProfileStateResponse`: `settings` and `randomization`, each `{ presetId, values, unchanged }`, and `filter`, `{ filterState, presetId, unchanged }`, or null for the profile's default filter.
    - `presetId` is the preset the values or the filter came from. For values, null is Default.
    - For values, `unchanged` says whether they are exactly the preset's as it is now, or for Default whether there are none. They aren't once the preset is gone.
    - For the filter, `unchanged` says whether it was the preset's own when it was saved.
  - `POST /api/profiles/{profileId}/values` (`{ kind, values, replacesAll?, presetId? }`, `kind` being `settings` or `randomization`) changes only the values it names, keeping the others and the preset they came from.
    - A value that is an object, where the stored one is too, changes only what it names within it. A list replaces the stored one, and null is a value.
    - So two pages that change different values each keep their change, and the last change to one value wins.
    - `shared/fixtures/profile-values.json`, which Core and the WebUI both read, locks how values merge and compare.
    - With `replacesAll` true, `values` replaces every one of the kind, and the profile remembers `presetId` as the preset they came from, even one that is gone, or Default for null. Otherwise `presetId` is ignored.
    - A preset's update gives its new values to each profile that remembers it and still has exactly its old ones, in the same write, and a profile that changed any keeps its own. A filter preset's update reaches each current filter that is `unchanged` the same way. No event says so, so an open page keeps its settings and options until it next loads or switches to the profile, while it follows a filter preset's update from `presetCatalogChanged`.
  - `POST /api/profiles/{profileId}/filter` (`{ filter }`) saves the current filter. One sent as `unchanged`, whose filter preset the library has, is stored as that preset has it now, so a page that hasn't heard of the preset's update, or that leaves out the conditions its profile hides, can't save another filter as the preset's own. Null puts the profile on its default filter, as it is whenever a page reads it.
  - The two saves answer 200 with no body.
  - None of these writes publishes an event, and neither `GET /api/profiles` nor `profilesChanged` carries what they write. A page reads the state only as it loads, as it switches profile, and after a read that failed, so it doesn't follow another page's change until then.
  - A profile the library doesn't have is **404**. A `kind` that isn't one of the two, values that aren't an object, or a filter whose `filterState` is missing or isn't one is **400**. A write the catalog doesn't take is **500**.
  - A tag's merge or delete changes each profile's current filter, as it changes presets, and publishes nothing for it.
- `POST /api/library/query`, `POST /api/library/query-ids`, `POST /api/random`, `POST /api/random/ahead`, `POST /api/random/record`, `POST /api/random/cycle`, and `POST /api/autotag/scan` take an optional `profileId` in their body, and `GET /api/library/stats` as a query parameter, and keep to that profile's sources, together with enabled sources and the filter.
  - A filter naming only sources the profile hides finds nothing.
  - No `profileId`, or one the library doesn't have, as for a profile another device deleted, is the default profile, which shows every source, and `last.log` gets one line the first time each such id comes.
  - Item reads, plays, media, thumbnails, and the event stream name no profile.

#### Visibility

- Each tag, category, preset, and playlist shows either in every profile or only in some, and the default profile shows them all.
- It is kept as whether new profiles show it and which profiles differ from that, so a profile added later shows what new profiles show, and hiding one that new profiles show in one profile leaves it shown in profiles added later.
- A profile hides a tag in a category it hides, and its `hiddenTagIds` lists only the tags it hides by their own visibility.
- A new tag, category, preset, or playlist shows in every profile, from `POST /api/tag-editor/create-tag`, `POST /api/tag-editor/upsert-category`, `POST /api/presets/add`, and `POST /api/playlists/add` alike, so a create publishes no `profilesChanged`.
- `POST /api/profiles/visibility` (`{ changes: [{ kind, id, showsInNewProfiles, profileIds? }], clientId? }`) sets the visibility of each change's tag, category, preset, or playlist: `kind` is `tag`, `category`, `preset`, or `playlist`, `id` the tag's, category's, preset's, or playlist's id, and `profileIds` the profiles besides the default that show it, every other one hiding it.
  - It makes every change in one write, skipping one the library doesn't have, answers 200 with no body, and publishes one `profilesChanged`.
  - It answers **404** when the library has none of them, with the reason for the first, **400** for no changes or any with another `kind`, which makes none of them, and **500** for a write the catalog doesn't take.
- A profile's create and update take `hiddenTagIds`, `hiddenCategoryIds`, `hiddenPresetIds`, and `hiddenPlaylistIds`, what it hides by each one's own visibility; a list left out keeps what the profile hid, or for a new profile hides what new profiles hide, and ids the library doesn't have are ignored.
- A tag rename keeps its visibility, a rename that merges a tag into another keeps that tag's own visibility, and deleting a tag, category, preset, playlist, or profile deletes its visibility, while a deleted category's tags keep their own.
  - The tag update and delete, category delete, preset delete, and playlist delete routes publish `profilesChanged` too when what a profile hides changed.
- In a profile, `POST /api/library/query` and both its counts, `POST /api/library/query-ids`, `POST /api/random`, `POST /api/random/ahead`, `POST /api/random/record`, and `POST /api/random/cycle` leave out a filter's included and excluded tags that the profile hides, itself or through their category, and the match modes of the categories it hides. They keep a tag the library doesn't have, the global match mode, and the sources.
  - `shared/fixtures/profile-filter-projection.json` locks this rule.
- In a profile, random picks' tag spread counts only the tags it shows, so a file whose tags are all hidden counts as having none, and `POST /api/autotag/scan` matches only the tags it shows.

#### Playback sessions

- `POST /api/playback/sessions` starts a playback session for `{ itemId, hints, playbackFailed?, clientId?, sessionId? }` and answers `PlaybackStartResponse`: `session`, the session as `PlaybackSessionResponse` (`playbackSessionId`, `itemId`, `mode`, `delivery`, `reason`, `streamUrl`, and `encodesVideo`), and `item`, the item it plays.
  - `itemId` is the persisted library **`id`**, never `fullPath`. The server reads that item and whether its source is enabled, and does not load the rest of the catalog.
  - A session records no play and publishes no event: a play counts once enough of it has been watched, when the WebUI posts `POST /api/record-playback`, so a skipped file, or one that fails to load, counts none.
  - Blacklist does **not** block it.
  - The WebUI starts a fresh session for every play: a random pick, a library tile, every step through its queue, by Next, Previous, autoplay, a skip, or a tap on an entry, a recovery after a failure, and a reload's reopen. It never reuses one.
- `item` is `PlaybackItemResponse`, the item a random pick's `item` carries: `id` is the full path, `itemId` the catalog item id, `fileName` the file's name, and `title` the item's title, present only once set, which the WebUI shows in place of the file's name.
  - `integratedLoudness` and `peakDb` are the loudness scan's integrated loudness in LUFS and true peak in dBTP, or null where it hasn't measured them, which the WebUI's loudness normalization reads.
  - `rating` is the item's rating in stars, from 0.5 to 5 in half-star steps, or null for none, which the WebUI's player shows.
- `hints` says what the browser plays, as three lists of fixed keys and the `playsLacedAudio` flag: `containers` it plays as one file (`mp4` for MP4 and M4V, `mov`, `webm`, `matroska` for MKV, `avi`, `asf` for WMV, and `mpeg` for MPEG program and transport streams, told apart by the file's extension where ffprobe names two alike), and the `videoCodecs` (`h264`, `hevc`, `vp8`, `vp9`, `av1`, each 4:2:0, and `h264-10bit`, `hevc-10bit`, `vp9-10bit`, `av1-10bit`) and `audioCodecs` (`aac`, `mp3`, `opus`, `vorbis`, `flac`, `ac3`, `eac3`) it decodes in MP4.
  - `playsLacedAudio` says whether the browser plays an MKV's or WebM's sound whole when its frames are laced, several to a block; when it's false, such a file plays as a stream, with the reason `lacedAudioNotPlayable`, or `audioNotCopyable` when its sound is encoded.
  - The WebUI reads them once a page, from the browser's `canPlayType`, and sends `playsLacedAudio` false in Firefox, by its user agent, since Firefox plays only each laced block's first frame through Web Audio.
- `clientId` and `sessionId` name the client's installation and its page, the WebUI's per browser and per tab, as the event stream's do. A page plays one video at a time, so a session from a page ends the remux and transcode sessions from that page's starts that arrived before it, stopping their conversions, and leaves its direct ones. A start that arrived before one of the page's live sessions, as a slow start that finishes after a newer one does, ends its own session at once, so its stream answers **404**. A session without a `sessionId` ends none.
- `mode` is `direct`, `remux`, or `transcode`, `delivery` is `progressive` for a direct session and `hls-fmp4` otherwise, and `reason` says why, for troubleshooting, by the rules in the playback README, `src/core/ReelRoulette.Core/Playback/README.md`.
  - `playbackFailed: true` says the browser failed to play the item's last session, so this one transcodes it. Nothing remembers it: the next session for the item decides again.
  - A video without a probe result, or whose file's size or write time changed since its result was read, is probed first, and its result and duration are kept.
  - `streamUrl` is the item's media URL, `/api/media/{playbackSessionId}`, which `GET /api/media/{token}` streams, for a direct session, and the session's HLS playlist, `/api/media/{playbackSessionId}/index.m3u8`, for a remux or transcode session.
  - `encodesVideo` says whether the session's stream encodes the video: false for a direct session, a remux, and a transcode of only the audio. The WebUI limits how long a stream that doesn't encode the video may take to start, since nothing should keep its first segment waiting.
  - Each decision is a `last.log` entry (`playback.decision`, `Decide`) with the item id, the decision, the format and codec names, and whether the first audio track is laced, never a file name or path.
- Errors use `ErrorResponse` with optional machine-readable `code` (for example `play_item_not_found`, `play_media_missing`, `play_source_disabled`, `play_unsupported_media`, `play_item_id_invalid`, `play_media_unreadable`) and HTTP statuses:
  - **`400`** (no item id).
  - **`404`** (unknown id or missing file).
  - **`409`** (disabled source).
  - **`415`** (extension not in the server's supported list, `SupportedMediaExtensions`).
  - **`503`** (the file is there but can't be read, with `play_media_unreadable`, or the server has no library).
- `GET /api/playback/sessions/{playbackSessionId}` answers the session as it started, which counts as a use of it, or **404** with `playback_session_not_found`.
  - A session's id is its media token, so it lasts as its token does, by the rules of `GET /api/media/{token}`: one unused for an hour, dropped when the server reached its cap of tokens, or given before the server last started, is no longer known, and neither is a remux or transcode session whose page has started another session.

#### Show in File Manager

- `POST /api/show-in-file-manager/{itemId}` opens the server machine's file manager with the item's file selected, by persisted library **`id`**, never a path, and answers **`204`**.
- It is accepted only from localhost, as Auth and Pairing defines it, so a request through a reverse proxy is refused even on the server machine.
- On Windows the server starts Explorer with `/select,"<path>"`.
- On Linux it calls `org.freedesktop.FileManager1.ShowItems` on the session bus, which selects the file in Dolphin, Nautilus, and other file managers that implement it, and when that call fails, or there is no session bus, it opens the file's folder with `xdg-open`.
- Neither goes through a shell.
- Errors use `ErrorResponse` with `code`:
  - **`403`** `file_manager_not_local` for any other caller.
  - **`409`** `file_manager_unavailable` when the server has no desktop session (on Linux, neither `DISPLAY` nor `WAYLAND_DISPLAY` is set) or runs on another system.
  - **`404`** `file_manager_item_not_found` for an unknown id and `file_manager_file_missing` when the file isn't on disk.
  - **`500`** `file_manager_failed` when the file manager couldn't be started.
- Each request writes one `Show in file manager` line to `last.log` with the outcome, without the path, and with the item id once the library has the item: a request refused before that has a null `itemId`.
- The WebUI's menus on a file offer it beside Copy path while `api.showInFileManager` is listed.

#### Library queries, items, ratings, and metadata

- `POST /api/library/query` — browse path for filter, search, sort, and paging.
  - Order is enabled sources and the sources of `profileId`, then a title, filename, or relative-path substring search, then `filterState`, then sort.
  - The body accepts:
    - `filterState` (omitted or null applies no filter predicates).
    - `search`.
    - `sortMode` (`Name`, `LastPlayed`, `PlayCount`, `Duration`, `DateAdded`, `DateCreated`, `Rating`, `ReleaseDate`; default `Name`, where `Name` sorts by the item's title, or else its file's name, `DateAdded` by the date added, and `DateCreated` by the file's modified time).
    - `sortDescending` (default false; direction applies only to the primary key).
    - `offset` (default 0).
    - `limit` (default 100, maximum 10,000, so a client can reload the window it has loaded in one request).
    - `profileId` (the device's active profile, as Profiles describes).
  - Search is an invariant-lowercase substring and stays accent-sensitive.
  - `includedTagIds` and `excludedTagIds` match an item's tags by id, and find each tag's category by its id; an id no tag has matches no item.
  - Name sort is accent-sensitive and ignores case.
  - Null last-played, duration, date added, date created, rating, and release date sort as the minimum.
  - Ties break by the name ascending, the title or else the filename, then item id ascending, including when the primary sort is descending.
  - The response has `items`, `totalCount` (after search and filter), and `searchBaselineCount` (after search, before filter), both within the profile's sources.
  - Every item carries `id`, `sourceId`, `fullPath`, `relativePath`, `fileName`, `mediaType`, `isFavorite`, `isBlacklisted`, `playCount`, `fingerprintAlgorithm`, `fingerprintVersion`, and `tagIds`, the ids of its tags, which OpenAPI's `LibraryProjectionItem` requires.
  - Items carry `duration` as `hh:mm:ss` in whole seconds and `durationSeconds` as a number when the catalog has a duration, `integratedLoudness` in LUFS when the loudness scan has measured it, `peakDb`, the true peak in dBTP, when the scan has measured it, `dateAddedUtc` and `dateCreatedUtc`, the date added and the file's modified time as ISO UTC strings, when the catalog has them, and `title` and `releaseDate`, `YYYY-MM-DD`, once each is set.
    - A missing value is left out rather than sent as null.
  - Listed items include `hasThumbnail`, `thumbnailVersion`, `thumbnailWidth`, and `thumbnailHeight` for that page only.
  - Dimensions come from the item row when both are positive.
  - `hasThumbnail` is whether that item's JPEG exists.
  - `thumbnailVersion` is present when it does, is opaque, and changes whenever the JPEG is written again.
  - A movie's item also has `posterVersion`, `posterWidth`, and `posterHeight` while its TMDB poster is kept, read from the posters' folder's index rather than the catalog; `posterVersion` is opaque and changes whenever the poster is written again.
  - A video's item also has `resumePosition`, `{ positionSeconds, durationSeconds }`, while it has a saved place and resume is on, for the Library tile's bar.
  - Missing files stay in the result.
  - Every page returns both counts.
  - The server caches them by catalog revision, search, the profile's sources, and filter, and every committed catalog write raises the revision, so a later page of the same query does not count again.
  - Each request writes one `Library query` line to `last.log` with its elapsed time.
  - Invalid sort, paging, or a non-object `filterState` returns **400** `{ error }`.
- `POST /api/library/query-ids` — the catalog id of every item that `POST /api/library/query` with the same `filterState`, `search`, and `profileId` matches, as `{ ids }`, for selecting all of them: no paging, no page cap, no order, and no thumbnail fields.
  - With `itemIds`, only those of them that match, each once, for checking which selected items still do; ids match exactly, and an empty list answers none.
  - Each request writes one `Library ids query` line to `last.log` with the count, how many ids `itemIds` named when the request has it, and its elapsed time.
  - A non-object `filterState` returns **400**.
- `POST /api/library/item-summary` — for `{ itemIds }`, how many of the named items are in the library, and how many of those are favorites, are blacklisted, have playback stats to clear, a play count or a last played time, as `POST /api/playback/clear-stats` counts them, are in enabled sources of movies, and have a resume point to clear, a saved place while resume is on, as `{ count, favoriteCount, blacklistedCount, playedCount, inMovieSourceCount, resumeCount, details }`.
  - With `details: true` it also answers `details`, the items' figures together, which the WebUI's Info tab shows for a selection: `playCount` added up, `lastPlayedUtc` the latest play, `videoCount`, `durationSeconds` the videos' known durations added up, `tagIds` the ids of the tags every one has, and for `dateAddedUtc`, `dateCreatedUtc`, `rating`, `hasAudio` (among the videos), `releaseDate`, and `title`, `{ mixed, value }`: the value every item has, null when none has one, or `mixed` with a null value when they differ, some having one and some not included.
  - Without it, `details` is null, and the menus' reads don't pay for the figures.
  - The WebUI's library menus ask it when they open on several items that reach items they haven't loaded, to show only the actions that would change something; a menu on one item reads that item with `POST /api/library/item` instead.
  - Ids match exactly and each counts once, an id no item has isn't counted, and an empty or missing list answers zeros.
  - It publishes no event.
  - Each request writes one `Library item summary` line to `last.log` with how many ids it named, the counts, and its elapsed time.
- `POST /api/library/tmdb-fetch` (`{ itemIds, clientId? }`) — fetches from TMDB each movie among the named items, whatever its fetch state, and answers `{ fetched, changed, failed, problem }` once every movie is done.
  - A movie is a video in an enabled source of movies whose file name or own folder's name carries `{tmdb-N}`; other items are skipped.
  - It writes each movie as the refresh's `tmdbMetadata` stage does, sending one request at a time, shared with that stage, and publishes each movie's `tagCatalogChanged`, `itemTagsChanged`, and `itemMetadataChanged`, the last naming the request's `clientId`.
  - Each written movie then downloads its poster, or removes it when TMDB has none, and the fetch publishes one `itemPostersChanged` for the posters it saved or removed as it ends. A poster TMDB doesn't find, or one that isn't a JPEG or can't be saved, isn't counted in `failed`; it's retried at the next refresh.
  - `fetched` counts the movies written, `changed` those whose title, release date, or tags in Genre, Director, Collection, or Edition changed, and `failed` those TMDB didn't find or whose fetch failed otherwise.
  - `problem` is what stopped it, leaving the movies after it unfetched, as the stage's `problem` is, or null.
  - No item ids answers **400**.
  - Each request writes one `TMDB fetch` line to `last.log` with how many movies it named, the counts, and its elapsed time, and a `TMDB fetch posters` line with the posters saved, failed, and removed when it did any of those.
- `POST /api/library/delete-files` (`{ itemIds }`) — deletes each named item's file from disk and then removes the item, with its tags, from the library, answering `{ deletedCount, failedItemIds }`.
  - The WebUI's Delete files… sends it for the selection, and Delete file… for one item from a tile's menu or the player's, after `GET /control/access` and, from another machine without a control session, the control token.
  - An item whose file isn't on disk, or can't be deleted, stays in the library and is listed in `failedItemIds`, and an id no item has is skipped.
  - The files are deleted outside the catalog's lock, so browsing goes on while a slow share deletes them, and the items whose files went are removed in one write.
  - It publishes one `itemsRemoved` for them, when it removed any, or `resyncRequired` in its place past 1,000.
  - It writes one `last.log` line with the counts, and when some files stay, a warning line with how many were missing and the errors' types, both with no paths.
  - It is an admin action, accepted as `/control` routes are, by the same check:
    - from localhost, and from another machine only with a control session from `POST /control/pair` or the control token as a bearer header.
    - any other caller gets **403** with code `control_token_required`, not 401, which the WebUI reads as a request to pair, and the refusal writes a warning line with the caller's address.
  - No itemIds returns **400**.
  - A removed item's thumbnail is deleted by the next refresh's thumbnail stage.
- `POST /api/library/item` — one catalog item by its catalog id.
  - A full path finds no item.
  - The body matches a list-query item (tag ids, favorite, blacklist, rating, play count, last played, duration, audio, loudness, and the dates added and created) and does not add thumbnail fields.
  - A rated item carries `rating` in stars, from 0.5 to 5 in half-star steps, and an unrated one leaves it out.
  - The WebUI's menus on one item it hasn't loaded read it: Selection actions on one selected item, and the player's menu while the playing item isn't a loaded tile.
  - A blank id returns **400**.
  - A missing item returns **404**.
- `POST /api/library/items` (`{ itemIds, sortMode?, sortDescending? }`) — the named items `POST /api/library/query` would list, each once, as `{ items }`, for the WebUI's queue: a selection's Play next and Add to queue, a selection's drop in the queue, the queue's restore after a reload, and the queued items' pictures and states, for an entry that joins without them, a movie whose poster changed, and a resync.
  - Ids match exactly, and an item named more than once comes back once; ids no item has, and items in disabled sources, are left out, and no profile or filter applies.
  - With `sortMode`, the items come in that sort and `sortDescending`, with the list query's ties; without it, in the order each was first named.
  - Each item is a list-query item, with its thumbnail and poster fields and its `resumePosition`.
  - No ids answer no items, and an invalid `sortMode` returns **400**.
  - It publishes no event.
  - Each request writes one `Library items` line to `last.log` with how many ids it named, how many items it found, and its elapsed time.
- `GET /api/library/catalog-checkpoint` — a standalone SQLite copy of the live catalog, produced while `library.db` is open, which admin's Export Library downloads.
  - It is an admin action, as the source routes are: any other caller gets **403** with `control_token_required` and "Exporting the library is an admin action, which needs the server's control token.".
  - The copy is written beside the catalog as `library.db.export-*.db`, not in the temp folder, and is deleted once the download ends; a start deletes one left behind.
  - The response is `application/octet-stream` and does not depend on a WAL sidecar.
  - Its `Content-Disposition` names it `library-{date}.db`, dated by the server's local date, such as `library-2026-10-08.db`.
  - A checkpoint the server can't write answers 500 with `error` "The server couldn't write the library's export.", and the error goes to `last.log`, as `data.error`.
- `GET /api/library/stats` — global totals and per-source totals from one SQL pass grouped by source id and media type, plus `baselineLoudnessLufs`.
  - The global totals count only enabled sources, as lists and random picks do, and with `?profileId=` only that profile's, and include `rated`, the items with a rating.
  - Each source's own totals count all its items, a disabled source's included.
  - The sources come in the order `GET /api/sources` lists them.
  - An item counts toward the source whose id it holds, ignoring case, and is a photo when its media type is photo and a video otherwise.
  - Durations are summed in whole seconds.
  - The baseline is the 75th percentile of integrated loudness for videos that have audio in enabled sources, whatever the profile, and is −18 LUFS when none qualify.
- `POST /api/favorite`, `POST /api/blacklist`, `POST /api/record-playback`, and `POST /api/playback/clear-stats` update SQLite catalog rows.
  - Favorite, blacklist, and record-playback name the item in `itemId`, and clear-stats names items in `itemIds`, each by catalog id only, matched exactly as the server sends it, so a full path or an id in other casing finds no item, and favorite, blacklist, and record-playback answer **404** for an unknown id.
  - Favorite and blacklist take an optional `clientId`, which the WebUI sends and `itemStateChanged` carries back.
  - A favorite clears blacklist, and a blacklist clears favorite.
  - `itemStateChanged` and `playbackRecorded` stay the same events.
  - `POST /api/record-playback` returns `accepted`, `itemId`, `revision`, `playCount`, and `lastPlayedUtc`.
  - Record-playback records one play: one more to the play count, saturating at the largest 32-bit integer, and the play's row in the playback history, and it moves last played to the play's time only when that's later than the one kept, so `lastPlayedUtc` is the item's last played after the call.
  - Record-playback takes an optional `playedAtUtc`, when the play was, for bringing another server's watch history over: a date and time such as `2024-05-02T21:00:00Z`, to the minute, the second, or up to seven fraction digits, then `Z` or an offset such as `+02:00`, which the server converts to UTC. Without it, the play is now.
  - A `playedAtUtc` that has no offset, isn't a time in one of those forms, or is more than 5 minutes ahead of the server's clock is refused with **400**, recording nothing, its `error` a sentence naming the field. Other ISO 8601 forms, such as more fraction digits, an offset of hours alone, or the basic format, are refused too.
  - Clear-stats with `allItems: true` clears every row that has a play count or a last-played time, and an `itemIds` list clears only those items, each deleting the items' plays from the playback history in the same write.
  - A request with neither, or with both, is refused with **400** and clears nothing.
  - It answers `{ count }`, how many of the named items are in the library whether or not they had stats to clear, or every item with `allItems`, as the bulk routes count them.
  - `resyncRequired` with reason `playbackStatsCleared` is published only when at least one row was cleared.
  - Each request writes one `Clear playback stats` line to `last.log` with its counts and elapsed time.
  - Favorite and blacklist answer with `LibraryStateResponse`: the item's id, path, favorite, blacklist, and the revision of the `itemStateChanged` event they published.
- `POST /api/rating` sets an item's rating, named in `itemId` by catalog id only, to `rating`, in stars, a multiple of 0.5 from 0.5 to 5, or clears it with null; a request without `rating` clears it too.
  - It takes an optional `clientId`, which `itemRatingChanged` carries back.
  - It answers **400** for an empty id or any other rating, and **404** for an unknown id.
  - It answers with the item's id, its rating, and the revision of the `itemRatingChanged` event it published, which it publishes only when the rating changed; the rating the item already has answers with the server's current revision.
  - A rating is independent of favorite and blacklist, so neither changes.
  - The catalog stores it as a whole number of half stars, from 1 to 10, with no value for none.
- `POST /api/bulk/item-state` (`{ itemIds, flag, value, clientId? }`) sets (`value` true) or clears `flag`, `favorite` or `blacklist`, on every named item in one write, with the single routes' rule that a favorite clears blacklist and a blacklist clears favorite, and `POST /api/bulk/rating` (`{ itemIds, rating, clientId? }`) sets one rating, in stars as `POST /api/rating` takes it, or clears it with null, on every named item in one write.
  - An id no item has is skipped.
  - Each answers `{ count }`, how many named items are in the library, and when that is above 0 publishes one `bulkItemStateChanged` or `bulkItemRatingChanged` for the whole request, in place of one event per item, or `resyncRequired` in its place when it would list more than 1,000 changed items.
  - No item ids, a flag that isn't `favorite` or `blacklist`, or a rating `POST /api/rating` refuses returns **400**.
  - Each request writes one `last.log` line with what it set, its counts, and its elapsed time.
  - The single favorite, blacklist, and rating routes write through the same code, one item at a time, and each writes one `last.log` line with the item's id, what it set, and whether it changed.
- `POST /api/metadata` (`{ itemId, metadata, clientId? }`) changes one item's metadata, named by catalog id only, and `POST /api/bulk/metadata` (`{ itemIds, metadata, clientId? }`) the same fields on every named item in one write, skipping ids no item has.
  - `metadata` names the fields to change, `title`, `releaseDate`, or both: a field it names is set, text trimmed, or cleared with null or blank text, and a field it leaves out keeps its value.
  - A release date is text holding a day written `YYYY-MM-DD`, from `0001-01-01` to `9999-12-31`, read after trimming its padding.
  - Each answers **400** for no item id, a `metadata` that isn't an object, a title that isn't text or null, or a release date that isn't a day, the last with "The release date must be a day written YYYY-MM-DD, such as 1977-05-25." as its `error`, and the single route **404** for an unknown id.
  - The single route answers with the item's id, its `metadata`, both fields, and the revision of the `itemMetadataChanged` it published, or the server's current revision when nothing changed; the bulk route answers `{ count }`, how many named items are in the library.
  - Each publishes one `itemMetadataChanged` for the items it changed, when it changed any, and the bulk route `resyncRequired` in its place when it would list more than 1,000 items.
  - Each writes one `last.log` line with the fields it named, never their values: the bulk route with its counts and elapsed time, and the single route with the item id and whether it changed.
  - Editing metadata never touches an item's file.
  - Name order uses the title, or else the file's name, and clearing the title goes back to the name; search matches the title as well as the file's name and path.

### Resume positions

- `POST /api/resume/save` (`{ itemId, positionSeconds, durationSeconds, settles }`) saves where a video was left, with the player's duration, and answers **204**; a blank `itemId` is **400**.
  - The resume settings judge it: a place in the video's start window, or of a video shorter than the minimum length, changes nothing, keeping any place already saved; one in its end window counts the video as finished and clears its place; any other replaces the video's place.
  - While resume is off, a save changes nothing, and so does one for a photo or an id no item has.
  - `settles` says the place settles, as when the video is paused or left or the page goes. A settling save that saved a place publishes `resumePositionChanged` with it, and any save that cleared one publishes it with none, while the throttled saves as a video plays publish nothing.
  - No route reads a place: the Library's items carry it, and a playback session start's answer carries it.
- `POST /api/resume/clear` (`{ itemIds }`), Clear resume points…, clears the named videos' places, apart from their playback stats, whatever the resume settings, and answers `{ count }`, how many of the named items are in the library, whether or not they had a place.
  - An id no item has is skipped, and no item ids is **400**.
  - It publishes `resumePositionsCleared` for the items whose place it cleared, when there are any, or `resyncRequired` in its place for more than 1,000.
  - `POST /api/playback/clear-stats` leaves places alone.
- A session's `item` carries `resumePosition`, where the video was left, or null for a photo or a video without a saved place, and a random pick's item always has null, since the session its play starts carries the place.
- A place saved longer ago than the retention isn't read, and each save that writes removes it; removing an item or its source removes its place.

### Resume settings

- `GET /api/resume/settings`
- `POST /api/resume/settings`
- Resume snapshot fields are `enabled` (default `true`), `startWindowPercent` (default 5, clamped to 0–50), `endWindowPercent` (default 10, clamped to 0–50), `minimumLengthMinutes` (default 5, clamped to 0–600, 0 keeping a place for every video), and `retentionDays` (default 365, clamped to 1–3650).
  - `POST` saves the fields its body sends, each field it leaves out or sends as null keeping its stored value, and returns the stored snapshot after clamping.
  - Settings persist in `core-settings.json`, and a change applies to the next save and read.
  - A change publishes nothing, so another device's Library tiles follow it on their next load.
  - The WebUI reads `endWindowPercent` as each video with a play to count starts, and counts the play once the video reaches its end window, whether resuming is on or off and however long the video is.
  - While off, a save changes nothing and no place is read, and the saved places stay for when it's back on.

### Playback settings

- `GET /api/playback/settings`
- `POST /api/playback/settings`
- The playback snapshot's fields:
  - `maxConcurrentVideoEncodes`, how many streams the server encodes the video of at once (default 2, clamped to 1–16).
  - `maxQueueSize`, the most files each device's queue holds (default 999, clamped to 100–9,999). The server keeps no queue and refuses nothing for it: the WebUI keeps its queue within it, and a queue already past it keeps its files and takes no more until it's under, unless Drop oldest files automatically drops played files down to it.
- `POST` saves the fields its body sends, each field it leaves out or sends as null keeping its stored value, and returns the stored snapshot after clamping.
- Settings persist in `core-settings.json`, and a new encode limit applies at once: a raised one starts streams waiting for a slot, and a lowered one stops none, so those past it go on until they end.
- A save that changes either publishes `playbackSettingsChanged`, and the WebUI reads the settings once the server is ready and after a resync, so every device follows the queue's limit.

### Web runtime settings

- `GET /api/web-runtime/settings`
- `POST /api/web-runtime/settings`
- Web runtime snapshot fields include `port`, `bindOnLan` (shown as **Allow remote connections**), `mdnsEnabled` (defaults to `true`; when `false`, remote connections still apply but the server does not advertise `{lanHostname}.local` on the network), `lanHostname`, `authMode`, and `sharedToken`.
  - `POST` saves the fields its body sends, and each field it leaves out or sends as null keeps its stored value; a blank `sharedToken` clears the token.
  - The server always serves the WebUI, so there is no setting that turns it off.

### Backup settings

- `GET /api/backup/settings`
- `POST /api/backup/settings`
- Backup snapshot fields are `enabled` (default `true`), `minimumBackupGapMinutes` (default 360, clamped to 1–10080), `numberOfBackups` (default 8, clamped to 1–100), and `dailyBackupDays` (default 0, clamped to 0–365).
  - `POST` saves the fields its body sends, each field it leaves out or sends as null keeping its stored value, and returns the stored snapshot after clamping.
  - Settings persist in `core-settings.json`. A change posted here applies at the next backup check, and a hand edit to the file needs a restart.
  - The same settings govern both catalog backups (`library.db.backup.*`) and settings backups (`core-settings.json.backup.*`), each kept in `backups/` with its own gap and count.
  - Catalog backup rotation counts and trims only valid backups at the current catalog schema version, oldest first.
  - Backups at another schema version and files it does not recognize stay in `backups/` and count toward neither the limit nor the gap.
  - With `dailyBackupDays` above 0, catalog rotation also keeps the newest catalog backup of each of the last that many dates, today included, at the current or an older schema version, and deletes every other current- or older-version catalog backup, so older-version backups age out with their dates.
    - A backup's date is the instant its file name records, in the server's time zone, or its file time where the name records none.
    - Newer-version backups and files rotation does not recognize stay.
    - Settings backups keep only their count limit.

### Tag editor

- Item/tag/category operations are API-driven.
- Batch-oriented contracts support multi-item updates.
- Tag-editor model reads, item-tag add and remove, category upsert, tag create, update, and delete, and `POST /api/autotag/apply` update SQLite catalog rows.
  - Tags are known by their `id` everywhere: items, filters, presets, profiles, and every tag route and event name a tag by it, and a name is used only to show the tag and to find a name already taken.
  - Tag-editor reads, item-tag edits, and Auto Tag apply match an item by catalog id only, matched exactly.
  - A model read (`{ itemIds }`) answers the categories and the tags, each `{ id, name, categoryId }`, `tagCounts`, each tag the named items hold, by `tagId`, with how many of them hold it, and `itemCount`, how many of the ids are items in the library, so editing many items' tags doesn't send each item's tags.
  - The WebUI's Tags tab reads it for one item too.
  - No item ids answer no counts and an `itemCount` of 0.
  - Categories are ordered by `sortOrder`, then by name.
  - Tags are ordered by name.
  - Names are compared by their fold, trimmed and lower-cased one character at a time, by character code, with an exact character-code comparison when they differ only in case, so `_` sorts after digits and before letters and `{|}~` sort after letters.
  - The WebUI sorts tag and category names, including tags still pending in the editor and auto-tag scan rows, with this same rule and the same fold, which `shared/fixtures/tag-name-fold.json` locks on both sides, so the two orders match for every name.
  - Uncategorized is included in that response when the table has no such row, and that read does not write one.
  - The tag table is the catalog's tag list, and every tag an item holds is in it.
  - A tag's name is unique within its category, by that fold, while tags in different categories can share a name.
- `POST /api/tag-editor/create-tag` (`{ id, name, categoryId? }`) creates a tag with the id the WebUI made for it, as a category's is, in its category or Uncategorized, and refuses an id that is already a tag's, or a name another tag in its category has, ignoring case, with "{Category} already has a tag named "{name}".".
- `POST /api/tag-editor/update-tag` (`{ id, name?, categoryId? }`) renames the tag, moves it to the category named, or both, changing only the tag; a null name or category keeps its own, so the WebUI sends a move with no name, which keeps a rename another device made meanwhile.
  - When another tag in the category it ends in has its name, ignoring case, it merges into that one, which keeps its id, its category, and its own visibility, and takes the new name of a rename, or keeps its own for a move: every item, preset, and profile filter that held the merged tag holds that one instead, in one write. A tag in another category with the name is left alone.
- `POST /api/tag-editor/delete-tag` (`{ id }`) deletes the tag from the catalog, every item, presets, and profile filters, in one write.
- `POST /api/tag-editor/delete-category` (`{ categoryId, newCategoryId? }`) moves the category's tags to the category named, or Uncategorized, merging each whose name a tag there has into that tag, as a move does, in the same write.
- Upsert category, create, update, and delete tag, and delete category publish `tagCatalogChanged`, which lists a merge in `merges`, and no `itemTagsChanged`, and answer 200 with no body.
- `POST /api/tag-editor/apply-item-tags` (`{ itemIds, addTagIds, removeTagIds }`) adds and removes the tags on every named item in one write, creating none, skipping item ids no item has, answers `{ count }`, how many named items are in the library, as the bulk routes do, and publishes one `itemTagsChanged` listing every named item in the library, or `resyncRequired` in its place past 1,000.
  - It writes one `last.log` line with its counts and elapsed time.
  - It answers **409** when nothing changed, and the WebUI disables Add on a tag every item it edits has and Remove on one none of them has.
  - Item-tag writes find an item's rows by its primary key, through statements prepared once per write, so an apply on every item of a 49,455-item catalog takes under a second.
  - The WebUI shows that same delta on the current file and loaded tiles while the request runs, and a failed request restores tags an event has not already confirmed.
  - The save's own exact `itemTagsChanged` event updates the tiles loaded now and does not apply that delta a second time.
- The WebUI's Tags tab Save sends the changed categories, then the tags' creates, updates, and deletes in the order they were made, so a new tag can take a name a rename or delete before it freed, then Show in, then the item tags.
- A new tag or category shows in every profile, as Visibility above describes.
- A change the catalog doesn't take is refused with **409** and a reason the WebUI shows after the step that failed: a new tag whose name or id another tag has, an update or delete of a tag the catalog doesn't have, an item-tag edit or Auto Tag apply naming a tag the catalog doesn't have, a delete of a category it doesn't have, or an item-tag edit that changes nothing. An item-tag edit naming no item still in the library is refused with **404**. A category upsert is refused only for a blank id or name, with **400**.

- `POST /api/tag-editor/model`
- `POST /api/tag-editor/apply-item-tags`
- `POST /api/tag-editor/upsert-category`
- `POST /api/tag-editor/create-tag`
- `POST /api/tag-editor/update-tag`
- `POST /api/tag-editor/delete-tag`
- `POST /api/tag-editor/delete-category`

### Refresh pipeline

- Refresh runs as a unified core-owned pipeline with ordered stages.
- The fingerprint, probe, and loudness stages write their own catalog columns as each file finishes.
- The source stage saves nothing until it has matched every file. Then it saves the moves, up to 1,000 in one commit, adds each new file, and removes each missing item and each listed one of a type its source doesn't take.
  - A favorite, tag, blacklist, or playback change that commits during a stage stays.
  - The source stage adds, removes, moves, and renames items, except that a disabled source, a source whose folder is missing, and a source whose folder lists no media files while the catalog holds items from it, such as a drive or share that isn't mounted, lose none of their items.
  - In that last case, `last.log` gets a warning with the source's id and the items kept, and the refresh status's `keptSources` lists the source by its id with the number of items kept, without the folder, since the status goes to every client.
  - The list starts empty with each run and covers only the stage's first listing. The items kept after the second one count as unmatched instead.
  - A folder the server has no permission to read loses none of its items either: the refresh leaves the folder out and carries on, and `last.log` gets a warning with the source's id and how many such folders it has.
- The loudness stage measures each video's integrated loudness and true peak with ffmpeg's `ebur128` filter, one video at a time, so a scan over a network share leaves room for playback from it.
  - A value the scan doesn't measure is stored as none, and a track it measures as digital silence, at the −70 LUFS floor with a `-inf` peak, counts as no audio, the same as a file without an audio track, in the audio filter, the library stats, and the baseline.
  - A scan that fails keeps the stored loudness and peak and records its error, and the next refresh scans that video again.
  - Each result records the loudness analysis version it was scanned under, and a video with audio scanned under an older version is scanned again, so after an upgrade that changes the analysis the next refresh scans every video with audio.
- The thumbnail stage reads catalog rows.
  - A stored revision that matches the item's fingerprint, size, and write time is reused without walking that source file.
  - A new item, a changed revision, or a missing JPEG is generated.
  - The stage writes that item's revision, width, and height as the item finishes, including a dimension fill when the revision already matches.
  - A favorite, tag, blacklist, or playback change that commits during the stage stays.
  - A cancel leaves thumbnail columns already written.
  - When the stage completes, a JPEG whose item id is not in the catalog is deleted, with its progress counted over those JPEGs only.
  - Opening the catalog does not delete those files.
  - A cancel during cleanup leaves the remaining files for the next thumbnail stage that completes.
  - An item that source refresh removes loses its thumbnail metadata, and its JPEG is removed when that cleanup runs.
  - There is no thumbnail file-count or byte cap.
  - JPEG files stay in the local thumbnail directory.
- A catalog backup for a refresh is taken after that refresh finishes and still follows the backup gap. A shorter backup gap applies on the next catalog save.
- A run that fails sets `failed` and `completedUtc`, and keeps `currentStage` at the stage it stopped in, which the WebUI names in its failed line. The status leaves the error out, since it can name a file. The server logs it instead, as one error entry with the run's id, the stage, and how long the run took, which `last.log` gets with the error as `data.error` and the console with the full exception. A cancelled run, such as one that shutdown stops, sets neither `failed` nor `completedUtc`.
- Each run has a cancellation of its own, linked to the server's shutdown.
  - Adding or removing a source, or changing its media types or its contents, cancels a running run and starts a `manual` run once the canceled one has stopped, on the same task, so the canceled run's end never writes over the new run's status; `last.log` gets "Library refresh run={runId} canceled: a source was added. A new run starts once it stops.", with "a source was removed", "a source's media types changed", "a source's contents changed", or "a source's media types and contents changed" for those.
  - Adding a source and changing its media types or its contents start a run when none runs.
  - A canceled run keeps what it already wrote, and ends as shutdown's cancel does.
  - A run notices a cancel between files and stages, so it can lag by a source's folder walk or one file's hash.
- `POST /api/refresh/start` takes no body, and rejects overlap with `409` and "A refresh is already running.", or, while an import or a source's move holds refreshes back, "The library is being replaced." or "A source's folder is being changed.".
- `GET /api/refresh/status` + SSE events provide projection state.
- The refresh status (`RefreshStatusSnapshot`) sends every field on every status:
  - `isRunning`, `runId`, `trigger` (`manual` or `auto`), `startedUtc`, `completedUtc`, `failed`, and `keptSources`.
  - `currentStage`, the id of the stage the run is in, null before its first stage and once it finishes or is cancelled.
  - `ffmpegNotFound` and `ffprobeNotFound`, set once for the run when a stage had work for that tool and didn't find it.
  - `stages`, one object per stage, `sourceRefresh`, `nameSortKeys`, `tmdbMetadata`, `fingerprintScan`, `videoProbe`, `loudnessScan`, and `thumbnailGeneration`, each with its `percent` and `isComplete` and the counts below, as plain numbers with no wording, which the WebUI words. Every run starts them at 0.
- The source stage lists every enabled source, matches missing files with new ones, within a source and between sources, and only then saves what changed.
  - It counts `source`, the source it is listing from 1, or the last one once it has listed them all, of `sourceCount`, and its percent follows them.
  - It counts `newFilesFingerprinted` of `newFilesToFingerprint`, every source's new files that could be missing files moved or renamed, and its percent starts again at 0 and follows them. The counts stay at N of N until it lists the sources again or the stage ends.
  - Before it removes a missing file's item, it lists the sources again, and `source` and the percent start again.
  - It lists every media file in a source, whatever the source takes, except hidden files and those in system folders, such as a NAS's recycle bin. A file moved into one of those counts as missing, so its item is removed. It never adds or matches a file of a type its source doesn't take, and such a file never keeps a missing item.
  - It removes a listed item of a type its source doesn't take while its file is there, leaving the file on disk. If the file has gone since it was listed, the item waits for the next refresh, and isn't counted as `unmatched`.
  - It publishes one `itemsRemoved` for every item it removed, when it removed any, even when the run is canceled after removing some, or `resyncRequired` in its place past 1,000.
  - It counts `added`, `removed`, which includes the items their source doesn't take, `renamed`, which includes a file or folder renamed only by case, `moved`, which counts a file now in another folder, in its source or another, and `unmatched`, what's left for the next refresh:
    - missing files kept because an unmatched new file could be them by type and size, even one with other content, which is added,
    - missing files kept because, when the sources were listed again, a file that could be them had appeared, or their source's folder was missing or listed no media files,
    - and new files left out because they couldn't be read or might be files that were just moved.
- The other stages count `processed` of `total` in the phase they're in, with `percent` following that count:
  - `nameSortKeys` counts the files whose key it writes.
  - `tmdbMetadata` counts the movies it fetches from TMDB: each video in an enabled source of movies, named by the `{tmdb-N}` in its file name or own folder's name, that was never fetched, whose path now names another TMDB id or edition, or that was fetched more than six months ago. It publishes its count before the first movie.
    - It counts `changed`, movies whose title, release date, or tags in Genre, Director, Collection, or Edition changed, and `failed`, movies TMDB didn't find (404) or whose fetch failed otherwise, which the next refresh fetches again.
    - `problem` is what stopped it, or null: `noToken` (no TMDB token while a movie needed fetching), `tokenRefused` (401), `unreachable` (no connection, a request past 15 seconds, or three server errors in a row, each before the third failing its movie), or `rateLimited` (a 429 three times for one movie, each after a 10-second wait). The movies it didn't reach wait for the next refresh, and the run goes on.
    - With no movie to fetch it completes at once, and it writes one `TMDB refresh stage` line to `last.log` with the counts and its elapsed time, and a warning naming the problem, with its status code or error type, when one stopped it.
  - `fingerprintScan` has `phase` `checking`, over every file, then `hashing`, over the files to hash, starting again at 0, and counts `changed`, files hashed again because their size or write time changed, apart from new files, and `failed` hashes.
  - `videoProbe` and `loudnessScan` count only the videos they still have to scan, or every video in a forced rescan, which `forced` marks once the stage's tool is found, and count `changed`, a stored value the scan changed apart from a first measurement, and `failed` scans, which the next refresh tries again.
    - `videoProbe` reads each video's formats and duration with one ffprobe call, and an MKV's or WebM's audio lacing from the file itself, for each video without a probe result or whose file's size or write time changed since its result was read, and its `changed` counts a video whose stored result changed, its duration included.
  - `thumbnailGeneration` has `phase` `generating`, over every file, then `cleanup`, over the thumbnails it removes, starting again at 0, and counts `failed` thumbnails, not counting videos while ffmpeg isn't found.
- The probe stage checks for ffprobe and the loudness stage for ffmpeg only when they have a video to scan, and the thumbnail stage for ffmpeg when a video needs a thumbnail. A tool that isn't found sets its flag, and the stage skips that work without counting failures for it.
- Thumbnails are generated by the server pipeline and served via API paths.

- `POST /api/refresh/start`
- `GET /api/refresh/status`
- `GET /api/refresh/settings`
- `POST /api/refresh/settings`
- Refresh settings fields are `autoRefreshEnabled`, `autoRefreshIntervalMinutes` (clamped to 5–1440), `forceRescanLoudness`, `forceReprobeVideos`, and `fingerprintScanMaxDegreeOfParallelism` (clamped to 1–16).
  - `POST /api/refresh/settings` saves the fields its body sends, and each field it leaves out or sends as null keeps its stored value.
  - Each force flag makes the next refresh rescan, or reprobe, every video in that stage, and the server clears it once that stage ends, unless the refresh is canceled or the stage's tool isn't found.
  - Clearing a force flag leaves the other settings as saved.
  - `POST /api/refresh/settings` schedules the next automatic refresh one interval from when the settings are saved.

### Duplicates and auto-tag

- Each duplicate scan item carries its `itemId`, `fullPath`, `sourceId`, favorite and blacklist flags, `playCount`, and `tagIds`, the ids of its tags, for the keep or delete review.
  - It carries `rating`, in stars, only for a rated item, `dateCreatedUtc`, the file's modified time, and `fileSizeBytes` when the catalog has them.
- `POST /api/duplicates/scan` reads catalog rows. Groups are items whose fingerprint status is ready and whose fingerprint is set. Pending, failed, and stale fingerprints stay excluded. Scope is the current source, all enabled sources, or every item.
- `POST /api/duplicates/apply` deletes the non-kept files and catalog rows through the same code as `POST /api/library/delete-files`, and leaves the kept item.
  - It never deletes an item whose path is the kept item's, ignoring case, such as a second row for one file under overlapping sources, and deletes nothing in a selection whose kept file isn't on disk or can't be read, checked outside the operations lock, so it never deletes the kept file or every copy.
  - Each item it didn't delete is a failure whose `reason` is a sentence for the user: the same file as the one to keep, the file to keep missing or unreadable, the file not on disk, or the file couldn't be deleted.
  - Skipped items get one `last.log` warning with their counts, without paths.
  - A missing file is reported with its `itemId` and `fullPath`, and that row stays.
  - It publishes one `itemsRemoved` for the items it removed, when it removed any, or `resyncRequired` in its place past 1,000, writes delete files' `last.log` lines named `Duplicate apply`, and takes delete files' admin check, with the same **403** and warning line for any other caller.
- `POST /api/autotag/scan` — body `scanFullLibrary` and an optional `profileId`. The scan reads catalog rows. `scanFullLibrary: true` scans every item in the profile's sources, and `false` only those in enabled sources (zero enabled sources scans nothing). Each matched file carries its `itemId` beside `fullPath`.
  - A tag matches a file whose name, or path inside its source, contains the tag's name, by the tags' fold. The source's own folder isn't matched, so a tag named after it doesn't match every file in that source.
  - Each row names its tag by `tagId`, one row per tag, so two tags of one name in different categories each get a row matching the same files.
- `POST /api/autotag/apply` (`{ assignments: [{ tagId, itemIds }] }`) adds each assignment's tag to its items, by item id, skipping an id no item has, and returns `applied`, one entry per tag that was newly written, by `tagId`, with only the files that gained that tag by item id in `changedItemIds`.
  - It creates no tag: an assignment whose tag the catalog no longer has, as after another device deleted it, refuses the whole apply with **409**, applying nothing.
  - When any file gains a tag, it publishes one `itemTagsChanged` event per tag that was newly applied, listing only the files that gained that tag in `resolvedItemIds`, except that one `resyncRequired`, published after them, stands in for every tag's event that would list more than 1,000.

### Media, thumbnail, events, client logs

- `GET /api/media/{token}` — streams the file a media token names, with range requests, from a direct playback session's `streamUrl`. A catalog item id or a full path is not a token and returns **404**. A missing file returns **404**, and one that is there but can't be read **503**.
  - A token lasts while a response on it is open and for an hour after its last use: a request on it, a response on it ending, or a read of its session. An expired token returns **404**, as an unknown one does.
  - The server keeps at most 1,000 tokens, only in its memory, so none outlasts a restart. Past that, issuing one drops the token unused the longest that has no response open.
- `GET /api/media/{token}/index.m3u8`, `GET /api/media/{token}/init.mp4`, and `GET /api/media/{token}/{index}.m4s` — a remux or transcode playback session's HLS stream, by its id: its playlist, its init segment, and its segments, counted from 0. `GET /api/media/{token}` streams nothing for such a session.
  - The playlist (`application/vnd.apple.mpegurl`) is an HLS VOD playlist that lists every segment up front with its length, and names the init segment and segments relative to itself.
  - The init segment (`video/mp4`) and each segment (`video/iso.segment`) are fragmented MP4, answered once all of it is written, with range requests.
  - The init segment starts making the stream, from its start, when nothing has yet, and is answered as soon as any run has written it, never starting a run in place of another.
  - A stream starts making it at the first segment asked for, and again at one before where it started or more than 3 segments past the one it's writing, but never for a request older than the one its run was started for. Such an older request waits on the run when its segment is within reach and otherwise returns **404**.
  - A segment that would start the stream again elsewhere waits 100 ms first, and the segments asked for meanwhile that would too start it once between them, at the lowest of them that reaches the newest one's.
  - A stream that copies the video starts from the start until it has written the video's first keyframe, which its segments' listed starts count from, and a segment more than 3 past the start asked for before then waits for it before the stream starts making it there. The segments that waited start it once, at the lowest of them that reaches the newest one's.
  - A segment answered stays readable after a later request starts the stream again elsewhere.
  - A segment name that isn't a whole number returns **400**.
  - Each request counts as a use of the session's token and holds it while its response is open, as `GET /api/media/{token}` does, and a response still being sent when the server starts stopping is cut off.
  - Each request is one `last.log` entry (`playback.stream`, `Request`) once its response ends, with the item id, the part and its `Range` header, the outcome, the bytes sent, whether the response went out whole, and how long the answer and the request took, never a file name or path. A request the player gives up on before its answer gets an empty response.
  - An unknown or expired token, a direct session's, or a segment the playlist doesn't list returns **404** `{ "error": "Media not found" }`.
  - A stream the server can't make, such as with an ffmpeg without libx264, or a request that waits more than a minute for an encode slot or its segment, returns **503** with code `playback_stream_failed` and an `error` that says why.
  - After a request waits more than a minute, the playlist returns its **503** too, until a later request on the stream is answered, so a player that gives up on the segment learns why.
- `GET /api/thumbnail/{itemId}` — the item's thumbnail JPEG, or **404**. Every 200 and 304 response has an ETag and `Last-Modified`, and a matching `If-None-Match` or `If-Modified-Since` returns **304**. With `v` equal to the item's current `thumbnailVersion`, the response is `Cache-Control: private, max-age=31536000, immutable`. Without `v`, or with an older one, it is `no-cache`.
- `GET /api/poster/{itemId}` — a movie's TMDB poster JPEG, or **404** when the item has none, cached as a thumbnail is, by its `posterVersion` as `v`.
- `GET /api/events`
- `POST /api/logs/client` — writes one entry (`ClientLogRequest`) to `last.log` and answers `{ "accepted": true }`. Below the server's minimum log level, it accepts the entry and doesn't write it.
  - It takes only valid entries, and keeps each field as sent, without working out `lvl`, `cat`, `comp`, or `op` from the message.
    - `lvl`, `svc`, `comp`, `op`, and `msg` are required, and `comp`, `op`, and `msg` can't be blank.
    - `svc` is `webui`, so a client's entry can't pass as the server's.
    - `cat`, `evt`, `data`, `ex`, `clientOpId`, `traceId`, `spanId`, `clientId`, `sessionId`, `ver`, `build`, and `clientTs` are optional.
    - The server writes `ts` and `ingestReqId`, and adds `srcIp` and `userAgent`, up to 256 characters of it, from the request. A client can't send any of them, or any other field.
  - `data` is a JSON object whose values are text up to 256 characters, numbers, `true`, `false`, `null`, or objects that hold only those. A list, or an object inside one of those objects, is refused.
  - `ex` is the one way a client sends an error, and the server moves it to `data.error`. It takes `type`, which is required, and `code`, each text up to 256 characters. Any other field, such as a raw message or stack trace, is refused as an unknown field.
  - `data` can't have `error`, which is refused with a reason that says to send it as `ex`.
  - `data` and `ex` together can take up to 4 KB of JSON. The entry can take up to 16 KB as a line, which is checked once its fields are valid.
  - A refused entry isn't written, and gets **400** with `errors` (`ClientLogRejection`), one for everything wrong with it: `code`, `field`, and `reason`. A body that isn't JSON gets **400** with no body.
    - `code` is `required`, `invalid_type`, `invalid_value`, `unknown_field`, or `too_large`.
    - `field` is a dotted path, such as `ex.code`, or blank for the whole entry.

#### `last.log` entries

- Each line is one JSON object, from the server or a client, with its fields always in this order:
  - `ts`: when the server wrote it, in UTC, which decides the order.
  - `lvl`: `trace`, `debug`, `info`, `warn`, `error`, or `fatal`.
  - `cat`: what it's about, `general` when the entry doesn't say.
    - `action`: user interactions, such as tag edits, preset changes, playback, favorite and blacklist changes, and settings changes.
    - `access`: pairing, control token, login, and permission outcomes.
    - `job`: refresh, scans, backups, and duplicate scans.
    - `lifecycle`: startup, shutdown, restart, updates, and the tray.
    - `connection`: event streams opening, closing, and resyncing.
    - `general`: everything else.
  - `svc`: `server` or `webui`.
  - `comp` and `op`: the component that logged it, and the operation it's about.
  - `evt`, optional: a stable event name, dot-delimited and lowercase, when it adds something `op` doesn't.
  - `msg`: the text.
  - `data`, optional: values that describe the event, and an error as `data.error`, which never holds its message or stack trace:
    - `type` and `code`. A server error's are its root cause's, with SQLite's extended error code, the socket error's name, such as `AddressAlreadyInUse`, the HTTP status, or otherwise .NET's `HRESULT`, such as `0x80131620`. A client's are its `ex` as sent.
    - `fingerprint`, a server error's only, when there is one: where in the code it happened, the class and method of the root cause's nearest frame in ReelRoulette's own code, such as `RefreshPipelineService.ListSources`, up to 128 characters, with no path, line number, or argument.
  - `ingestReqId`: the entry's own id, which the server gives it and which sorts by time to the millisecond.
  - `clientOpId`, `traceId`, `spanId`, `clientId`, `sessionId`, `ver`, `build`, and `clientTs`, optional: what ties an entry to others, the client's version, and when the event happened there. A client's are kept as sent. A server entry written during a request, its event stream included, has the request's W3C `traceId` and `spanId`.
  - `srcIp` and `userAgent`: a client entry's, from the request that sent it.
- Text can't start another line, since JSON escapes line breaks, line separators, and every other control character.
- A server entry over 16 KB as a line has its `msg` cut to fit, ending in `…`.
- Server entries get their `comp` and `op` in this order:
  - what the code that logs them gives, through a logging scope for `ILogger` (`ServerLogFields`, which can also give `cat` and `data`) or as arguments for other entries;
  - for `ILogger`, `comp` from the last part of the logger's category, the class that logged it, when the code gives none, or `framework` for a logger outside the app, such as ASP.NET Core's, and `op` from the event's name, if it has one;
  - otherwise `comp` `server` and `op` `Log`.
- Loggers outside the app, whose entries have `comp` `framework`, are written only at `warn` and above, or from the minimum level when that is higher, whatever the console's levels are. Avalonia's warnings and errors have that `comp` too.
- An entry from a logger outside the app has its message template as `msg`, with its placeholders unfilled and none of the values it logged, which can hold a path or a URL with a token. Its exception is `data.error`.
  - From ASP.NET Core and other `ILogger` loggers, `op` is the event's name, or `Log`. One whose state has no template has the `msg` "No message template.".
  - From Avalonia, `data` has its `area`, such as `Binding`, and `source`, the type of the object that logged it, and the first exception among its values as `error`.
  - Each Avalonia warning or error is written once per run, by its area and template, since every tray menu opening raises the same ones again.
- A server entry's `data` is the values its message names, in camelCase, such as `itemId` and `durationMs`, unless the code gives data of its own. Items, sources, tags, presets, playlists, and profiles are named by id.
- The components, which new code can add to:
  - Server:
    - `lifecycle`: the server's start, stop, and restart, its menu entry on Linux, and the WebUI's files missing.
    - `api`: routes, and changes to items, tags, presets, playlists, profiles, and visibility.
    - `auth`: rejected requests, refused admin actions, pairing, the control token, and ignored proxy headers.
    - `sse`: event streams.
    - `settings`: settings changes, and the settings file's errors.
    - `storage`: the catalog's opening, backups, imports, and exports, and sources.
    - `refresh.pipeline` and `tmdb`: refresh runs, and TMDB's fetches.
    - `playback`, `playback.decision`, `playback.stream`, `playback.tokens`, and `video.probe`: random picks and playing.
    - `tray`, `update`, and `mdns`: the tray, updates, and the server's name on the network.
    - `framework`: loggers outside the app.
  - WebUI: `web.app`, `web.player`, `web.library`, `web.api`, and `web.sse`, through its log API, whose privacy rules `docs/architecture.md` describes.
- What the server logs beside each route's own line, which the routes above describe:
  - Each request the pairing check rejects, as a warning (`auth`, `RejectRequest`) with its `method`, its `route` as a pattern, such as `/api/media/{token}`, the caller's `address`, and what it `needs`, `pairing` or `control`. The path and query are left out, since they can hold a token.
  - Each event stream's opening (`sse`, `OpenStream`), with whether it `resumed`, whether it missed events (`gap`), and how many it `replayed`, and the closing of one that opened (`CloseStream`), with the `reason`, `clientGone`, `serverStopping`, or `failed`, and its `durationMs`. Both have the stream's `connectionId` and the client's ids.
  - Each settings save that changes something (`settings`, `SaveSettings`), with the `section` and the names of the `fields` changed, never their values, and an error when it wasn't saved. Control settings posted without a token are a warning, with the `reason`.
  - A settings file the server can't read as it starts, as a warning (`settings`, `LoadSettings`, `lifecycle`) with the name the file was kept as, `keptAs`.
  - Each Launch Server on Startup change (`settings`, `SetStartupLaunch`), as a warning with the `reason` when it's refused.
  - A wrong or missing token on `/api/pair` and `/control/pair`, as a warning (`auth`, `Pair` and `PairControl`) with the caller's `address`, never the token.
  - Each Clear resume points… (`api`, `ClearResumePositions`), with the `count` of the items in the library and how many were `cleared`.
  - Each saved change to a preset, playlist, profile, tag, or category, and each item's rating, favorite, blacklist, and metadata change, with the ids and the kind of change.
  - Each backup of the catalog (`storage`, `BackUpCatalog`), with its size, or how many are kept.
  - Each library export (`storage`, `ExportLibrary`), with its `bytes`, written before it downloads, and each import canceled while its upload waited (`CancelImport`).
  - Each update check, download, and apply (`update`), a finished download included, as a warning with the `reason` when it's refused.
  - A request whose headers don't arrive within 30 seconds, or whose body stops arriving, as a warning (`api`, `ReceiveRequest`) with the `part`. Kestrel doesn't say which request it was, and a route that takes JSON never runs, so it logs nothing of its own.
- A refresh run's entries (`refresh.pipeline`) have its `runId`, or come between its start and end:
  - `StartRefresh` with the `trigger`, and `EndRefresh` with `durationMs`, as an error when it failed.
  - `StartStage` and `EndStage` for each stage, the end with its `durationMs` and `counts`, as a warning with `missingTool` when the stage needed ffmpeg or ffprobe and didn't find it.
  - `ListSource` for each source's walk, with the `sourceId`, `files`, `durationMs`, and which `listing` of the run it's in, `first` or `second`. It's a warning when the walk took over 30 seconds or failed, or the source has no folder. A failed one has the error as `data.error` and no `files`, and fails the run.
  - `CheckFile`, a warning, for the first file whose check took over 10 seconds, with its `itemId` and `sourceId`, and, when there was more than one, another once the checks end, or the run is canceled, with the `count` of slow checks and the slowest.

### Control plane (admin/runtime)

- `GET /control/settings` / `POST /control/settings` — `ControlRuntimeSettingsSnapshot` includes:
  - `adminAuthMode` (read-only: always `TokenRequired`, and a posted value is ignored).
  - `adminSharedToken` (the control token; `POST` rejects an empty value and `restartRequired` is always `false`).
  - optional `devChannelEnabled` (defaults to `false` / stable update channel; when toggled, the server runs an immediate Velopack **check** against the persisted value and continues periodic **check-only** background polls on schedule).

- `GET /control/tmdb-settings` / `POST /control/tmdb-settings` — the server owner's TMDB API Read Access Token, which TMDB's fetch sends as a bearer header and which no route ever returns.
  - `GET` answers `{ tokenSet }`.
  - `POST` takes `{ token }`, trimmed, and checks it with TMDB's `GET /3/authentication` before saving it, answering `{ tokenSet, checked }`. A token TMDB can't check, as when it can't be reached, is saved with `checked` false.
  - A token TMDB refuses isn't saved, keeping the one before, and answers **400** with "TMDB refused that token. Use the API Read Access Token from the API page of your TMDB account's settings." as its `error`.
  - A null or blank `token` clears it, answering `tokenSet` false. `token` is required, so a body without it answers **400** rather than clearing it.
  - Each save writes one `last.log` line saying it was saved, checked or not, refused, or cleared, never the token.

- `GET /control/startup` / `POST /control/startup` — Launch Server on Startup. `GET` returns `supported`, `launchServerOnStartup`, and `message`. `POST` takes `{ launchServerOnStartup }` and returns `accepted`, `supported`, `launchServerOnStartup`, and `message`, with **409** and the same body when the change is not applied (for example, an unsupported platform, or a server run through `dotnet` rather than its app binary on Linux).

- `GET /control/update/status` — current Velopack self-update phase (`notInstalled`, `idle`, `noReleases`, `checkFailed`, `upToDate`, `updateAvailable`, `downloading`, `updateReady`, `restarting`), running/target versions when relevant, and `velopackInstalled`.
- `POST /control/update/check` — query the configured feed; does not download or apply.
- `POST /control/update/download` — download the update from the last successful check; does not apply. A download that fails, or whose request is canceled, goes back to `updateAvailable`, so it can be started again.
- `POST /control/update/apply` — apply a downloaded update and restart the server process (the WebUI's admin section disconnects).
- A failed check, download, or apply, the background check's included, writes one `last.log` entry with its error as `data.error`.

- `GET /control/status` — `ControlStatusResponse`. `libraryState` is `ready`, `newer`, `damaged`, `missing`, or `unreadable`, with the same meanings as the `library_*` error codes, and `libraryMessage` says why there is no library and what to do, or is null when the state is `ready`. The WebUI's admin section names the state on its Library line, with that message as its tooltip. `isHealthy` does not change with the library state.
  - `startedUtc` is when the server process started, which the admin section shows as Running for; a restart, including one that applies an update, starts a new process.
- `GET /control/playback/diagnostics` answers `PlaybackDiagnosticsResponse`: the encode limit, `maxConcurrentVideoEncodes`, how many streams encoding the video run now, `videoEncodesRunning`, and how many requests wait for a slot, `videoEncodesWaiting`, with `sessions`, the live sessions, the most recently used first.
  - Each session has `itemId`, `fileName` and `title`, the item's as the session started, `mode`, `reason`, `clientId`, `sessionId`, `lastUsedUtc`, `conversion`, and `encodesVideo`, whether its runs take an encode slot. It leaves out the session's id, its media token.
  - `conversion` is `none` for a direct session or a stream not yet asked for, `waiting` while a request waits for an encode slot, `running` while ffmpeg writes segments, `paused` while a run copying the video has stopped far enough ahead of the player, until the player asks past what it wrote, `finished` once it wrote to the video's end, and `failed` for a stream that can't be served or whose ffmpeg ended with an error.
  - Reading it is no use of any session, so it keeps none alive.
  - It reads no library, so it answers without one.
- `GET /control/settings`
- `POST /control/settings`
- `GET /control/startup`
- `POST /control/startup`
- `GET /control/tmdb-settings`
- `POST /control/tmdb-settings`
- `POST /control/pair`
- `GET /control/access`
- `POST /control/restart`
- `POST /control/stop`
- `GET /control/log-viewer` — `LogViewerResponse`: a page of the entries in `last.log` and its archives that match every filter given, newest first.
  - The order is the order the server wrote them, which is the order of their `ts`.
  - A line that isn't an entry, such as one of v0.15.0's, is skipped.
  - `lvl`, `cat`, and `svc` each take several values as repeated keys, such as `lvl=warn&lvl=error`, and keep entries whose value is one of them, ignoring case; without one, every value is kept.
  - `comp` keeps the entries of that one component, its whole name, ignoring case.
  - `text` keeps entries whose line contains it anywhere, field names included, ignoring case. It is escaped as the server escapes text in `last.log`, so a quote, a backslash, or an emoji is found as typed.
  - `from` is an instant with its offset, such as `2026-11-29T09:00:00.000Z`, and keeps entries written at or after it.
  - `limit` is the most entries a page holds, 1–500, and 200 when not given.
  - `entries` are the matching entries, each a string holding its line exactly as `last.log` holds it, a JSON object with the fields `LogEntry` describes.
  - `older` is the cursor for the next, older page. A full page gives one, so the next page can be empty, and a page that reached the oldest archive, the time window's start, or `after` gives null.
  - `before` takes an earlier answer's `older` and starts the page at the entry before the one that ended that page.
  - `newest` is where `last.log` ended, after its last complete line, as the server read it. Every answer gives it, even one where nothing matches, and it is null only with no log at all.
  - `after` takes an earlier answer's `newest` and stops the page at the entries written after it, so a live poll reads only what is new. A page that fills before reaching it gives `older`, since more came than a page holds.
  - A position names its file by an id that a rotation's rename doesn't change, so a cursor still works after `last.log` becomes `last.log.1`. A cursor whose file has rotated out gives an empty page, and an `after` whose file is gone reads back as if it weren't given.
  - A `before` or `after` that isn't a position this server gives answers **400** with "The log position asked for isn't one this server gives."

## Maintenance Rules

Update this file when:

- endpoint surfaces change,
- request/response semantics change,
- runtime auth/config expectations change.

Keep this document concise and current-state only.
Do not add milestone references or implementation chronology.

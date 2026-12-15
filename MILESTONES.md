# ReelRoulette Milestones

Planned work, release by release, with each milestone's scope, acceptance criteria, and evidence. Its format and upkeep rules are in the tracker skill.

## v0.17.0 — Playback Sessions and History

Let the server choose how each video plays per session, count a play once enough is watched, keep every play, and queue and save playlists.

### M15j - Playlists

- **Status**: ⏳ Planned
- **Goal**: Saved playlists, kept in the catalog for every device, are played, loaded, and saved from the Queue tab's Playlists subtab, each with its own filter preset and Show in.
- **Design**: A playlist is a saved queue, The Queue tab holds the queue and the playlists, The Queue tab names its playlist, A playlist is edited through the queue, Playing a playlist replaces the queue, A playlist keeps a filter preset, A playlist leaves out what the profile hides, Something new shows in every profile, and Playlists have their own page in the profile dialog.

#### Decisions

- Playlists are kept in three catalog tables, added by v0.17.0's 14 to 15 upgrade step, which this milestone extends in place: `playlists` (position, id, name, folded name, filter preset id, and whether new profiles show it), `playlist_items` (playlist id, position, and item id, indexed by item id), and `playlist_differing_profiles`, as presets keep theirs.
- The routes and the event copy the presets': `GET /api/playlists`, its add, update, rename, reorder, and delete, and `playlistCatalogChanged` with the playlist's id, or none for a reorder, and the request's `clientId`.
- A playlist keeps its filter preset's id, or none for Default, and the WebUI resolves it each time the playlist plays or loads: the preset, when the active profile shows it, or else the profile's default filter. So a preset's delete changes no playlist, and the playlist follows the preset's later edits.
- Every playlist route takes the active profile and answers each playlist as that profile shows it: the entries in sources it shows that are turned on, and a count of the rest, worked out on the server from each item's source.
  - The WebUI loads a playlist's items from those entries through `POST /api/library/items`, and the heading's star compares the queue with them.
  - While a playlist's count isn't zero, saving the queue over it asks first, naming the count, and the save drops those entries, since the queue never held them, as A playlist leaves out what the profile hides says.
  - The WebUI reads the list again when the active profile changes, on `profilesChanged`, and on the source events (`sourceAdded`, `sourceUpdated`, `sourceStateChanged`, `sourceRemoved`), which can change what a profile shows.
- The loaded playlist is kept through a reload as its id, beside the queue, and found again in the playlist list, so its name and star are as the server has them, and one deleted meanwhile leaves the heading on Unsaved.
- Code names keep saved playlists apart from the HLS playlist the server already names (`PlaybackStreamService.cs`, `getMediaStreamPlaylist`).
- A playlist holds no more entries than the queue held when it was saved, since it's saved from the queue, so the server adds no refusal for its size: the WebUI only ever saves the queue. A Max queue size lowered since can leave a playlist bigger than the queue holds, which playing or loading fits, as `docs/design.md`'s A playlist is a saved queue says.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Contract | ⏳ Planned | The playlist routes with each profile's view, `playlistCatalogChanged`, profiles' hidden playlists, the playlist visibility kind, the generated WebUI types, and `docs/api.md`. |
| Server | ⏳ Planned | The tables in the 14 to 15 step, and the playlists' store, service, routes, event, visibility, and item removal. |
| Playlists subtab | ⏳ Planned | The Queue tab's subtabs and heading, and the Playlists subtab with its rows, menus, Edit Playlist, and popups. |
| Save and discard | ⏳ Planned | The selection bar's Discard changes and Save playlist, with its dialog. |
| Profile dialog | ⏳ Planned | The profile dialog's Playlists page. |

#### Contract slice

**Scope**

- `GET /api/playlists` answers every playlist in order, each a `PlaylistResponse`: `id`, `name`, `filterPresetId`, null for Default, `itemIds`, the entries the profile shows, in order, an item as often as the playlist holds it, and `hiddenItemCount`, the entries it doesn't show.
  - Every playlist route takes the profile, as a `profileId` query parameter on the list and in the body of each write, and answers playlists as it shows them, as Decisions describes. No `profileId`, or one the library doesn't have, is the default profile, as the library query takes it.
- `POST /api/playlists/add` (`{ name, itemIds, filterPresetId?, profileId?, clientId? }`) adds a playlist after every other one, with a new id, shown in every profile, and answers with it.
- `POST /api/playlists/{playlistId}/update` (`{ itemIds?, filterPreset?, profileId?, clientId? }`) replaces what it names and answers with the playlist, where `filterPreset` is `{ presetId }`, null for Default.
- `POST /api/playlists/{playlistId}/rename` (`{ name, clientId? }`), `POST /api/playlists/reorder` (`{ playlistIds, clientId? }`), and `POST /api/playlists/{playlistId}/delete` (an optional `{ clientId? }`), as presets' are.
- Refusals are as presets': a trimmed name another playlist has, ignoring case, is **409**, an empty name **400**, an id no playlist has **404**, a reorder that doesn't name each playlist once **409**, and a write the catalog doesn't take **500**.
- Item ids the library doesn't have are left out as a playlist is stored.
- `playlistCatalogChanged` (`{ playlistId, clientId }`) joins the event envelope.
- Profiles' `ProfileResponse`, `NewProfilesResponse`, and add and update requests gain `hiddenPlaylistIds`, and `VisibilityChange.kind` gains `playlist`.
- The generated WebUI types, and `docs/api.md`'s Playlists section, with Profiles and Visibility naming playlists.

**Traps**

- Request fields read a missing value and null alike: "each field left out or null keeps the profile's own" (`UpdateProfileRequest` in `ApiContracts.cs`). So Default needs the `filterPreset` wrapper to tell it from no change.
- The preset routes and schemas are the model (`/api/presets/*` and `PresetResponse` in `shared/api/openapi.yaml`).
- A new event needs a payload schema and a `oneOf` entry in `ServerEventEnvelope`, a C# payload, and a `SERVER_EVENT_SCHEMAS` entry (`types/serverContracts.ts`).
- `OpenApiRouteContractTests` fails on any mapped route missing from the spec.

**Acceptance**

- OpenAPI and the generated WebUI types carry the routes, the event, and the profile fields, in `OpenApiRouteContractTests` and the WebUI's contract checks.
- `docs/api.md` documents them, checked by reading it.
- `npm run verify` and `dotnet test ReelRoulette.sln` pass.

#### Server slice

**Scope**

- v0.17.0's 14 to 15 step gains the three tables as Decisions describes: SQL constants appended to `Schema15Tables`, run in `UpgradeSchema14To15` and `WriteEmptyDatabase`, and copied into `CatalogSeed`'s `Schema15`.
- A playlists service, modeled on `LibraryPresetService`, writes through to the catalog and publishes `playlistCatalogChanged`.
  - Its refusals are sentences written for users, as presets' are, such as "Another playlist is named "{name}"."
  - If it caches, it reloads after an import or a restore swaps the catalog, as `_presets.Reload()` does.
- A playlist read for a profile keeps to the entries whose items are in its sources and turned on, as the library query keeps to them (`AppendProfileSources` in `LibraryCatalogListQuery.cs`), and counts the rest, in one query over `playlist_items` for the whole list.
- The visibility code takes playlists as a kind of its own, with no default arm that would send a new kind to presets. Profiles' create and update take `hiddenPlaylistIds`, and the default profile's refusal names playlists.
- `DeleteItemRows` removes the items' playlist entries in the same write.
- Writes the catalog doesn't take leave a `last.log` warning, as presets' do.
- `docs/architecture.md` and `docs/domain-inventory.md` describe the tables and the service.

**Traps**

- Playback History's diff (457ccb0c) is the pattern for extending the step: a SQL constant, `Schema15Tables`, both runs, and the seed's `Schema15`.
- `CatalogSeedTests.Write_CreatesTheSameSchemaAsTheCatalogStore` compares the seed's schema with a new catalog's. `LibraryCatalogMigrationTests`' theories upgrade every version from 2 to 14 and compare the result with a new catalog, and `Open_NewCatalog_HasAnEmptyPlaybackHistory` is the template for starting empty.
- v0.17.0 dev builds already write schema 15. A file without the new tables fails `HasRequiredCatalogSchema` (`LibraryCatalogStore.cs`), but only the developer's copies ever ran them, so nothing handles it.
- `presets.position` is the key across every kind, so a reorder moves rows to negative positions first (`ReorderPresets` in `LibraryCatalogSession.cs`).
- Nothing in the catalog keeps preset names unique: the service does, and its `Reload` drops duplicates (`LibraryPresetService.cs`).
- The visibility code reads `id`, `position`, and `shows_in_new_profiles` from each kind's table (`ReadHidden` and `VisibilityTable` in `LibraryCatalogSession.cs`).
- Two `_ =>` arms send any other kind to presets without an error (`VisibilityTable.Of` in `LibraryCatalogSession.cs`, `VisibilityTargetMissing` in `LibraryProfileService.cs`).
- `DeleteItemRows` is the only `DELETE FROM items` (measured by grep), so refresh removal, Delete files…, duplicate apply, and source removal all go through it.
- A refresh removal publishes only refresh status (`RefreshPipelineService.cs`), so a page's copy of a playlist lists a removed item until it reads the list again (inferred harmless: the item is skipped when it plays).
- Profiles hide items only by source: a hidden tag leaves a filter's conditions out and never hides an item (`LibraryProfileView.cs`), while a disabled source hides its items in every profile (`LibraryCatalogListQuery.cs`).
- Export, backups, import, and restore copy the whole catalog file (`WriteCheckpoint`, `PrepareIncomingFromFile`, `LibraryCatalogTransferService.TrySwap`), so playlists travel with them.
- The preset feature measures about 1,100 server lines and 1,400 test lines (measured with `wc -l`), a guide to this slice's size.

**Acceptance**

- A new catalog, and one upgraded from each earlier version, have the playlist tables, empty and as the seed has them, in `CatalogSeedTests` and `LibraryCatalogMigrationTests`.
- Add, update, rename, reorder, and delete write playlists, refuse what Contract lists, and publish `playlistCatalogChanged`, in playlist catalog and route tests.
- An item's removal takes it out of every playlist, in catalog tests of refresh removal, Delete files…, and source removal.
- Show in hides a playlist in chosen profiles and in profiles added later, and a profile's create and update take `hiddenPlaylistIds`, in visibility route tests and profile visibility tests.
- The list read for a profile answers the entries it shows and counts the ones it hides, by the profile's sources and by turned-off sources, in route tests.
- An import and a restore bring the incoming library's playlists, in catalog transfer tests.
- `dotnet test ReelRoulette.sln` passes, and SystemChecks passes.

#### Playlists subtab slice

**Scope**

- The Queue tab gets the Queue and Playlists subtabs (`ui/TextTabs.tsx`) under its heading, as The Queue tab names its playlist says, with `presets/presetHeading.ts`'s prefix and fallback made parameters.
- The Playlists subtab is laid out as The Queue tab holds the queue and the playlists says, from the preset tabs' parts made general: `PresetTab`, `PresetsSection`, `PresetListRow`, `EditPresetDialog`, `presetMenus.ts`, and `presetNames.ts`, with their words as parameters, no Default among the playlists, and a slot for a row's buttons.
  - Update beside Choose Playlist saves the queue over the playlist chosen, as the preset tabs' Update saves over the preset chosen.
  - Create New Playlist From Current Queue is disabled while the queue is empty, and takes the filter preset the Library's dropdown shows.
  - Dragging rows saves the order at once, with `moveInFullOrder` keeping the playlists the profile hides in place.
  - Update and Update from queue ask first while the playlist's `hiddenItemCount` isn't zero, in an in-app confirmation with Save and Cancel, worded as the app's other confirmations are, such as `Saving over "{name}" drops {n} of its files that this profile doesn't show.`
- Edit Playlist holds the name, the filter preset, Default or one of the filter presets the profile shows, and Show in, saved at once. It sends the filter preset only when it changed, so a profile that hides the playlist's preset, where it shows Default, doesn't overwrite it.
- Play, Load Playlist, and Add to queue act as Playing a playlist replaces the queue says, and Play and Load apply the playlist's filter preset as Decisions resolves it, as `store.pickHeaderPreset` does.
  - Add to queue is disabled with `roomReason` when the playlist's entries don't fit the queue's room, and checks again with `queueFull.blocks` as it adds, as the Library's Add to queue does.
  - The developer's call for a playlist over the queue's limit: "dropping the end of the list down to the limit would be better for UX. then the playlist starts the same and just looses the files over the limit." Play and Load put the playlist's first files, up to the store's `queueLimit`, into the queue, with a popup saying how many were left out, and the saved playlist keeps them until it's saved over.
  - They ask first only when they'd throw away entries after the playing one while the queue isn't its loaded playlist unchanged.
- Another device's changes show as popups, as presets' do (`filter/presetEvents.ts`, made general).
  - A change to the loaded playlist leaves the queue as it is, starred, as The Queue tab names its playlist says, and its delete leaves the queue too, the heading going to Unsaved.
- The playlist list is read again as Decisions says.
- The loaded playlist is kept through a reload, as Decisions says.
- A failed write is worded with `requestFailure`.
- `CONTEXT.md`, `README.md`, `docs/architecture.md`, and `docs/domain-inventory.md` describe playlists, and `CHANGELOG.md`'s `[Unreleased]` has a line for them.

**Traps**

- The preset tabs' parts hard-code preset words and the preset draft types, and a test asserts a preset row's only button is its handle (`ui/PresetTab.tsx`, `screens/filter.test.ts`).
- `presets/presetDrafts.ts` and `presets/valuesTab.ts` hold changes until Apply, with planned writes, merged reloads, temporary ids, and held Show in, so playlists, which save at once, use none of it.
- `anchorOn` is the star's rule, and `Preset: ` and Default are hard-coded (`presets/presetHeading.ts`).
- `presetNames.ts` reserves the name Default and says "preset" in its messages.
- A filter preset the profile doesn't show, or one deleted, isn't found by `pickHeaderPreset`, which then keeps the current filter (`headerPresetListAfterPick` in `filter/filterStateModel.ts`), so the fallback picks Default itself.
- Today a deleted or hidden filter preset leaves its filter applied, shown as Default* (`activePresetId` in `state/appStore.ts`), a rule the Library keeps.
- Presets' popups compare the reloaded list with each preset as the page held it when its event came, told apart by `clientId` (`state/serverConnection.ts`, `filter/presetEvents.ts`).
- The preset tabs' screen tests guard their look while their parts become general: `screens/filter.test.ts`, `screens/valuesTabs.test.ts`, and `valuesTab.test.ts`.
- The app's confirmations are in-app dialogs through `dialogs.confirm`, with a confirming label and a red button for an action that drops something (`dialogs/dialogs.ts`).

**Acceptance**

- The heading names the loaded playlist, or Unsaved, and stars a changed queue, in Queue tab screen tests.
- Create New Playlist From Current Queue, Load Playlist, Update, Play, Add to queue, Update from queue, Edit Playlist, Copy name, Delete…, and dragging rows act and save at once, in Playlists screen tests.
- Playing a playlist applies its filter preset, or the profile's default filter when the profile hides the preset or it's gone, in store tests.
- Playing or loading asks first only when unplayed, unsaved entries would go, in Playlists screen tests.
- Playing or loading a playlist over the queue's limit puts its first files, up to the limit, into the queue, pops up how many were left out, and leaves the saved playlist whole, in Playlists screen tests.
- Update and Update from queue ask first, naming how many entries the save drops, only while the profile doesn't show some of the playlist's entries, and Cancel saves nothing, in Playlists screen tests.
- The list is read again when the profile changes, on `profilesChanged`, and on the source events, in playlist store tests.
- Another device's changes show as popups, and a change to the loaded playlist leaves the queue as it is, starred, in playlist event tests and Queue tab screen tests.
- The loaded playlist and its star come back after a reload, in screen tests of the reload.
- The preset tabs work as before, in their existing tests.
- `npm run verify` passes.

#### Save and discard slice

**Scope**

- The Queue subtab's selection bar holds Discard changes and Save playlist after Queue actions, where the preset tabs hold Discard changes and Apply, as A playlist is edited through the queue says, with `PresetTab`'s Apply made a prop for its label, icon, and enabling.
- Discard changes is disabled, with a tooltip, while no playlist is loaded or nothing changed, and keeps the filter as it is.
- Save playlist's dialog takes a new name or another playlist to save over, and a filter preset, and the saved playlist becomes the loaded one.
  - Saving over a playlist whose `hiddenItemCount` isn't zero asks first, with the confirmation Update asks, and saving as a new playlist asks nothing.
- Queue actions' Clear queue asks first only when it would throw away entries that haven't played and aren't the loaded playlist unchanged, as Play and Load ask.
- `CONTEXT.md` describes the bar's new buttons.

**Traps**

- `PresetTab`'s Apply is a `HeldButton` disabled while nothing is unsaved (`ui/PresetTab.tsx`).
- The tabs' unsaved changes feed the tab and panel dots, the profile switch's Discard changes? question, and the server-build reload's hold (`state/appServices.ts`), which the queue stays out of, as Queue's Decisions says.
- An open dialog already holds the server-build reload (`overlayOpen` in `state/appServices.ts`).
- `NameDialog` and `EditDialog` are in `ui/Dialog.tsx`.

**Acceptance**

- Discard changes is disabled without a loaded playlist or changes, puts the playlist back, and keeps what's playing when the playlist holds it, in Queue tab screen tests.
- Save playlist saves the queue as a new playlist or over another one, with its filter preset, and the heading names it afterwards, in Queue tab screen tests.
- Saving over a playlist the profile doesn't fully show asks first, naming how many entries it drops, while saving as a new playlist asks nothing, in Queue tab screen tests.
- Clear queue asks first only when it would throw away unplayed entries that aren't the loaded playlist unchanged, in Queue tab screen tests.
- `npm run verify` passes, and a spot check on the desktop, the phone, and the iPad: save the queue as a playlist, change the queue, discard the change, and play the playlist from another device.

#### Profile dialog slice

**Scope**

- Add Profile and Edit Profile get a Playlists page beside Presets (`ui/ProfileDialog.tsx`), as Playlists have their own page in the profile dialog says, laid out as the Presets page is: a checkbox for each playlist, Select all and Select none, and No playlists.
  - It starts from the profile's hidden playlists, or for Add Profile from what new profiles hide, and Save sends `hiddenPlaylistIds` only once the playlists have loaded.
- The default profile's dialog says it always shows every source, tag, preset, and playlist.
- `ShowIn` takes the playlist kind (`ui/ShowIn.tsx`, `profiles/profileVisibility.ts`).
- `CONTEXT.md` describes the page.

**Traps**

- The dialog's pages are `ProfileTab` (`ui/ProfileDialog.tsx`), and Save sends `hiddenPresetIds` only while `store.presetsListed`, so a list that hasn't loaded hides nothing.
- `ProfileHidden` and `hiddenList` hold what a profile hides by kind (`profiles/profileVisibility.ts`).

**Acceptance**

- The Playlists page shows and hides each playlist in the profile and saves it, Add Profile starts from what new profiles hide, and a list that hasn't loaded is left out of Save, in profile screen tests.
- `npm run verify` passes, and a spot check on the desktop: hide a playlist in a profile, and see it leave that profile's Playlists subtab.

#### Not included

- Adding to a playlist from the Library, since a playlist is edited through the queue.
- Each account's own playlists, which is Per-Account Library Data.

### M15k - Drag Library Tiles into the Queue

- **Status**: ⏳ Planned
- **Goal**: Library tiles drag into the Queue tab's list and land between the rows they're dropped between, straight from the other panel or after the Queue tab opens under a held tile, by mouse and, where the phone and the iPad allow it, by finger.
- **Depends on**: Playlists, whose Queue subtab the Queue tab opens on under a held tile.
- **Design**: Library tiles drag into the queue, The Queue tab opens under a held tile, Items join the queue from the Library, A full queue says so, and Dragging a tab moves it.

#### Decisions

- The tile drag is a new drag on `trackDrag` (`ui/drag.ts`), in its own file beside `ui/panelDrag.ts`, started by a press on a tile in `LibraryGrid` (`ui/LibraryOverlay.tsx`).
- On each move it finds what's under the pointer: the Queue list, which `ui/QueueTab.tsx` registers as a drop target, as a menu surface is registered (`contextMenu.addSurface` in `ui/menuModel.ts`); the Queue tab's icon; or nothing.
- A drop's place is kept as the key of the entry after the gap, or the queue's end, never as an index, so the queue changing under it, as an autoplay pick joining or the oldest entries dropping does, can't misplace it.
- A place whose entry has left the queue by the time the items join lands at the queue's front, where entries leave as room is made.
- `store.playNext` and `store.addToQueue` (`state/appStore.ts`) fold into one call that takes the place: next, end, or before an entry's key, making room as they do. The Library's menus, the Queue's menus, and the drop all use it, and their names follow.
- `queue` in `library/bulkActions.ts` takes that place in place of next or end, so a dropped selection is read in the Library's sort and checked for room again, as the menus' is, and a single tile joins from the item its tile loaded.
- The drag counts what it carries as the menus do, from the selection's ids or the one tile (`targetIds`), against `store.queueRoom`, and words a refusal with `roomReason` (`queue/queueFull.ts`).

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Drag by mouse | ⏳ Planned | A mouse drags a tile, or a selection, into a Queue list that shows, between any two rows, with its copy, the room rule, and the store's one join call. |
| Queue tab opens | ⏳ Planned | A tile held over the Queue tab's icon shows the Queue tab on its Queue subtab, and a drop on the icon adds the tiles at the queue's end. |
| Drag by touch | ⏳ Planned | A finger or a pen drags a tile by moving on after the long press, tried on the phone and the iPad first, or touch is left out. |

#### Drag by mouse slice

**Scope**

- A mouse press on a tile lifts it once the pointer moves `DRAG_START_DISTANCE` with the button held, as a tab icon lifts, and a click still plays or selects.
- A selected tile carries the whole selection, which joins in the Library's order, and an unselected tile carries itself, the selection staying as it is.
- The copy that follows the pointer is the tile's picture at a queue thumbnail's width (`QUEUE_THUMBNAIL_WIDTH`), with the count for a selection, appended to `.fullscreen-stage` above both panels. Its lifted shadow is one shared class with the tab icon's copy (`.panel-tab-ghost.is-lifted` in `styles.css`). The tile stays as it is.
- `useReorder` (`ui/Reorder.tsx`) takes a drag in from outside its list:
  - Entering opens a gap at the pointer, as tall as the row the tile's item would have (`queueThumbnailHeight` and the row's padding), and the rows after it slide by it (`insertIndex`, `insertShifts`).
  - The gap follows the pointer, the list scrolls near its edges (`autoScrollStep`), and rows that render or change mid-drag take their place.
  - Leaving closes the gap, and the drop answers the gap's place.
- `ui/QueueTab.tsx` registers its list as the drop target, and Auto scroll waits for a drag in from outside as it waits for a row's (`follow`), as Auto scroll follows the playing file says.
- A drop in the list adds the tiles at its place, without playing them and with no popup, and a drop anywhere else changes nothing, as Library tiles drag into the queue says.
- With more files than the queue has room for, no gap opens, the copy shows `roomReason`'s words, and a drop changes nothing, as A full queue says so says.
- The store's one join call replaces `playNext` and `addToQueue` through their callers (`library/bulkActions.ts`, `queue/queueTab.ts`) and their tests.
- `reorder/reorder.ts`'s opening comment names all its users: the tag editor's categories, the Filter, Randomization, and Settings tabs' presets, the Queue tab's rows, the panels' tabs, and Edit Layout's cards.
- `CONTEXT.md`, `README.md`, `docs/architecture.md`'s drags, and `docs/domain-inventory.md` describe the drag, and `CHANGELOG.md`'s `[Unreleased]` has a line for it.

**Traps**

- The grid draws its tiles itself (`library/libraryGridTile.ts`) and has no `pointerdown` handler, so a mouse press that moves does nothing today.
- Tile images are `draggable="false"` with `-webkit-user-drag: none`, and text in `.fullscreen-stage` can't be selected, so neither the browser's image drag nor a text selection starts from a tile.
- A click that slides 5 px or more before its release drags rather than plays, as a tab icon's does (inferred).
- `trackDrag` follows one pointer, captures it so nothing it crosses hears it, and uses up the click a drop sends, so a drop never also plays a tile.
- `insertIndex` and `insertShifts` were written for tab rows, and `ui/panelDrag.ts` is their only user.
- `insertIndex` searches the list in order, while `dropIndex` searches it by halves.
- `useReorder`'s `measure` places the rows from the dragged row's own top, which a drag in from outside doesn't have in the list, so it places them from the rows' container instead (inferred).
- `useReorder` ends a row drag whose rows change other than at their end or front (`leftFront`, `keptKeys`), while a drag in from outside can work out its gap from the rows as they are on each move (inferred).
- `follow` in `ui/QueueTab.tsx` holds Auto scroll's centering only while `reorder.dragging` is set.
- Making room drops the oldest played entries first (`makingRoom` in `state/appStore.ts`), which can take out the entry a place names.
- `queue` in `library/bulkActions.ts` reads a selection's items from the server (`readLibraryItems`) before they join.
- It then checks the room again with `queueFull.blocks`, which opens the Queue is full dialog if the room shrank during the read.
- A selection can hold the whole library, through Select all (`POST /api/library/query-ids`), so the drag counts its ids, as the menus do.
- Screen tests lay the panels and rows out by hand, since happy-dom doesn't: `screens/panel.test.ts`'s dragging block and `screens/queue.test.ts`'s row drags are the models.
- Playlists wraps the Queue tab's list in its Queue subtab, under a heading, so this slice builds on its landed code.
- The tab drag measures 263 lines in `ui/panelDrag.ts`, with about 270 lines of tests, a guide to this slice's size (measured, with `wc -l`).

**Acceptance**

- A mouse drag of a tile into the Queue list in the other panel adds it where it was dropped, above the playing row, just below it, and after the last row, without playing it and with no popup, in queue screen tests.
- A selected tile's drag adds the selection in the Library's order, and an unselected tile's adds it alone and leaves the selection, in queue screen tests.
- The list opens a gap where the tile would land, closes it when the tile leaves, and scrolls under a pointer near its edges, in queue screen tests.
- A drop outside the list changes nothing, and a click on a tile still plays it, in library screen tests.
- With more files than the queue has room for, no gap opens, the copy shows the reason, and a drop changes nothing, in queue screen tests.
- A drop lands at its place though an autoplay pick joins the end or the oldest entries drop mid-drag or during a selection's read, in queue screen tests and store tests.
- The one join call puts items next, at the end, and before an entry's key, making room as before, in `test/appStore.test.ts` and `test/playQueue.test.ts`.
- Auto scroll waits for the drop before centering the playing row, in queue screen tests.
- Row drags, tab drags, and Edit Layout work as before, in their existing tests.
- `npm run verify` passes.

#### Queue tab opens slice

**Scope**

- While a tile drags, the Queue tab's icon, on any tab row on screen, shows it's the target while the copy is over it, and after `LONG_PRESS_MS` shows the Queue tab on its Queue subtab, in the panel that holds it, through `panel.showTab`, as The Queue tab opens under a held tile says.
- The tile drag finds the tab rows as `measureRows` does, shared out of `ui/panelDrag.ts`.
- No other tab icon opens under a held tile.
- A drop on the Queue tab's icon adds the tiles at the queue's end, with Add to queue's popup, and with more files than fit it changes nothing.
- The Queue tab stays shown after a drop in its list, on its icon, or anywhere else.
- `CONTEXT.md` and `README.md` describe it.

**Traps**

- Panel pages stay mounted and hide by `hidden` (`panel/panelHost.ts`), so the Library and the dragged tile stay in the page while the Queue tab shows.
- The phone always has the overlay, and the iPad in portrait the merged panel (`panelModeFor` in `panel/panelLayout.ts`), so this is their only way to the list.
- A device starts with every tab in the right panel (`firstLayout`), so the Library and the Queue tab share a panel until the user moves one.
- A tab icon's own drag starts on its `pointerdown` (`dragTab`), which a tile drag's pointer never sends, since it went down on the tile (inferred).
- How the Queue tab chooses its subtab is in Playlists' landed code (`ui/TextTabs.tsx`).

**Acceptance**

- A tile held over the Queue tab's icon shows the Queue tab on its Queue subtab after `LONG_PRESS_MS` and not before, in the merged panel and the overlay, in panel screen tests.
- A drop in the list after the Queue tab opened adds the tile where it was dropped, in panel screen tests.
- A drop on the icon adds the tiles at the queue's end with Add to queue's popup, and nothing with more files than fit, in panel screen tests.
- Other tab icons don't open under a held tile, in panel screen tests.
- The Queue tab stays shown after a drop, in panel screen tests.
- `npm run verify` passes.

#### Drag by touch slice

**Scope**

- The slice starts with a dev build that the developer tries on the phone and the iPad: hold a Library tile until its menu opens, then move the finger. The rest of the slice waits on what they find.
  - It works on both: the slice goes on.
  - It works on neither: touch is left out, so tiles drag by mouse only, the developer's fallback ("1 - a with d as the fallback. i'd probably use it mostly on desktop, but if it can work on touch too that's good"). The slice takes the finger and the pen out of Library tiles drag into the queue and records why in its Evidence.
  - It works on only one: the slice stops and asks the developer, through the advisor, with what was found.
- A finger's or a pen's press on a tile arms the drag when the long press opens the tile's menu (`listenForLongPress` in `ui/longPress.ts`), so one timer decides both, and its next move lifts the tile, closing the menu or dropping its read still under way (`dropMenuRead` in `library/library.ts`).
- `trackDrag` gains that start: a hold, then a move.
- Before the long press, a move is a swipe, which scrolls, and a tap plays or selects, as now.
- The grid's `onTouchMove` (`library/libraryGridController.ts`) cancels the scroll while a tile is armed or dragging, as it does for a pinch.
- `CONTEXT.md` and `README.md` describe the drag by touch.

**Traps**

- Whether Chrome on Android and Safari on iPadOS keep sending a held finger's pointer events once the page cancels its `touchmove`, rather than cancelling the pointer as a scroll, is untried (inferred).
- Edit Layout's cards are the app's one touch drag over a scrolling page: a finger lifts a card after a 300 ms hold (`HOLD_TO_LIFT_MS`), and a non-passive `touchmove` listener cancels the scroll while it moves (`ui/Admin.tsx`).
- `docs/history.md` records Edit Layout's spot check without naming a device, so the cards' touch drag isn't known to have been tried on the phone or the iPad.
- Chrome on Android sends a `contextmenu` event on a long press, which the app cancels (`ui/menuOpener.ts`).
- A finger's touch events keep going to the element it went down on, and the tile stays in the page while the Queue tab shows, since pages hide rather than unmount, so the grid's listener still hears them (inferred).
- The tile's menu opens after a server read (`menuGroupsFor` in `library/library.ts`), so it can answer after the drag began.
- An open menu closes on a scroll outside it (`ui/Menu.tsx`), so today a finger that moves after the long press scrolls the grid and closes the menu (inferred).
- The long press uses up the click its press ends with (`takeClick`), and `trackDrag` uses up a drop's.
- Only the first finger down starts a long press, so the grid's two-finger pinch starts no drag.
- `trackDrag` has no tests of its own: the screens' drags test it.

**Acceptance**

- The developer's try on the phone and the iPad, and what the slice did with it, are in its Evidence.
- A long press arms the drag, a move after it closes the menu and lifts the tile, and a move before it scrolls, in long press tests and library screen tests with a touch pointer.
- A drag that starts before the menu's read answers keeps the menu from opening, in library screen tests.
- The grid's scroll is cancelled while a tile is armed or dragging and not otherwise, in grid controller tests.
- `trackDrag`'s new start lifts only on a move after the hold, and gives up on a move before it, in new `trackDrag` tests.
- `npm run verify` passes, and a spot check: on the phone, unless touch was left out, hold a Library tile, drag it onto the Queue tab's icon, wait for the queue to open, and drop the tile between two rows; on the desktop, with the Library and the Queue tab in different panels, drag a selection straight into the queue.

#### Not included

- Dropping a tile on a playlist, since a playlist is edited through the queue.
- Opening a closed panel under a held tile.
- A drag handle on tiles.

### M15l - Repeat and Loop

- **Status**: ⏳ Planned
- **Goal**: The player's Repeat button repeats the queue or the playing file, and a loop apart from it holds a video between its markers.
- **Design**: Repeat has three states, Repeat all repeats the queue, Repeat one repeats the playing file, The loop repeats a stretch between markers, and A full queue offers Repeat all.

#### Decisions

- The store keeps Repeat per device as `player.repeat`, `"off"`, `"all"`, or `"one"`, in place of `player.loop`, which isn't carried over, so each device starts at off once.
- Repeat one takes Loop's place in every rule the player keeps for it: the photo's timer, Timer mode's stretch, the video's own `loop`, and the short video that repeats until Advance after has run.
- The loop is on exactly while its markers are set, and both are set while it's on, so the player keeps a start and an end, or none, in place of a pair whose ends are each optional.
- While the loop is on, autoplay doesn't go on, Timer mode's timer doesn't run, and Timer mode's stretch steps aside.
- A wrap through Repeat all is a step through the queue, as Next's is: a fresh session, the entry resuming where it was left, a new play, and the skip limit for files that fail.
- `store.loop`, `toggleLoop`, and `#loop-btn` give way to Repeat's own names, and the "loop" names stay with the marker loop (`playback/loopMarks.ts`, `LoopMarkers`).
- The Repeat button and loop slice reads Loop stops autoplay under its current name, and the Repeat one stops autoplay slice renames it everywhere.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Repeat button and loop | ⏳ Planned | The three-state Repeat button with Repeat one doing all of Loop's work, and the loop apart from it, with its menus and keys. |
| Repeat the queue | ⏳ Planned | Repeat all's wrap at both ends of the queue, Next's reason, and Repeat all in the Queue is full dialog. |
| Repeat one stops autoplay | ⏳ Planned | The setting's new name, stored and shown, through v0.17.0's 14 to 15 upgrade step, which this milestone extends in place. |

#### Repeat button and loop slice

**Scope**

- The Loop button in `ui/Player.tsx` becomes the Repeat button in its place, `#repeat-btn`, an overlay toggle lit for Repeat all and Repeat one, stepping through the states with the icons and tooltips Repeat has three states gives, and named "Repeat".
- `state/appStore.ts` keeps `repeat` and `setRepeat`, under `player.repeat`, in place of `loop` and `setLoop`.
- The player's Loop rules in `playback/player.ts` (`autoplayGoesOn`, `photoTimerRuns`, `videoTimerApplies`, `stretchApplies`, `videoRepeats`, `videoLoops`, and `showPlayState`'s `movesOn`) read Repeat one where they read Loop, and the loop where they read the markers, as Decisions says. Repeat all changes nothing in this slice.
- `playback/loopMarks.ts` keeps both markers or none: a marker set alone puts the other at the video's end or start, keeping the stretch a lone marker makes now, in place of `setLoopMark`'s clearing of the other.
- A marker set from the scrub bar's menu or with I or O turns the loop on and leaves Repeat as it is.
- Loop in the player's menu (`playback/playingItemMenus.ts`) goes in Stop's group on a video, shows a check while the loop is on, and turns it on, with the markers at the video's start and end, or off.
  - It's disabled with its reason while the video failed or its length isn't known yet.
  - A photo's menu has none.
- The scrub bar's Clear loop markers becomes Turn off loop, disabled with "Loop is off" while it is, and X's help line becomes "Turn off the loop" (`keyboard/shortcuts.ts`).
- While the loop's markers are at the video's start and end, the browser's own `video.loop` repeats it, so the repeat has no seek.
- Turning Repeat one on or off leaves the loop as it is.
- `CONTEXT.md`, `README.md`, and `docs/domain-inventory.md` describe the Repeat button and the loop, and `CHANGELOG.md`'s `[Unreleased]` has a line for them.
- `ISSUES.md`'s The sound drifts out of sync on iOS with Enhanced audio on says Repeat one where its steps say Loop.

**Traps**

- The Loop rules are a handful of predicates in `playback/player.ts`, each reading `store.loop`, and the marker ones `marks`. Timer mode's stretch, the photo's timer, Auto-Pause's holds, and the paused state at a video's end all follow them.
- `markAt` turns Loop on through `setLoop(true)`, which writes the per-device key, so a marker leaves Loop on for the files after it, and `setLoop(false)` clears the markers.
- `videoLoops` is false whenever a marker is set. Timer mode's stretch already hands a whole-video repeat to the browser (`stretchIsWholeVideo`), and the play count reads the browser's own loop (`LOOP_WRAP_SECONDS`).
- `repeatMarkedStretch` calls `advance()` at the end marker while autoplay goes on, which the loop no longer allows.
- Menu items take a check (`checked` in `ui/menuModel.ts`), as Auto scroll's does.
- The scrub bar's menu opens only on a video that can play.
- I, O, and X do nothing on a photo or a video that can't play.
- The shipped icon font, `MaterialSymbolsOutlined.var.ttf`, has the `repeat` glyph and its ligature (measured, with fontTools).
- `test/player.test.ts` has 22 loop tests and 46 `toggleLoop` calls, and `test/screens/player.test.ts` has 9 loop tests (measured, by grep). They guard Timer mode's stretch and the photo's timer through the change.
- The marker test with Loop stops autoplay off, in which a stretch shorter than Advance after repeats until its timer has run and a longer one advances at its end marker, describes what the loop no longer does.
- The browser's own loop is where the iPad's sound drifts from its picture with Enhanced audio on, which The sound drifts out of sync on iOS with Enhanced audio on in `ISSUES.md` tracks, so the gapless loop meets it as Repeat one does.

**Acceptance**

- The Repeat button steps through off, Repeat all, and Repeat one, lit for both, with each state's icon and tooltip, and each device keeps its state through a reload, in player screen tests and store tests.
- Repeat one does all Loop did, with Autoplay off and on, Loop stops autoplay on and off, in Normal and Timer mode, for a video and a photo, in the loop tests moved to Repeat one.
- A marker set from the scrub bar's menu or with I or O turns the loop on with both markers shown and Repeat as it was, in player tests and player screen tests.
- Loop in the player's menu puts the markers at the video's start and end and shows its check while the loop is on, in player screen tests.
- Loop in the player's menu, Turn off loop, and X turn the loop off and leave Repeat as it is, in player screen tests and keyboard screen tests.
- Loop is in a video's menu, disabled with its reason while the video failed or its length isn't known, and not in a photo's, in player screen tests.
- While the loop is on, the video stays on its stretch with Autoplay on in Normal and Timer mode, with Repeat all or Repeat one on, and with Loop stops autoplay off, in player tests.
- Markers at the video's start and end repeat it through the browser's own loop, in player tests.
- Another file, and the same one played again, start without the loop, in player tests.
- `npm run verify` passes.

#### Repeat the queue slice

**Scope**

- With Repeat all on and entries queued, `advance()` in `playback/player.ts` plays the queue's first entry where it would pick at random, as a tap on a row plays one, so autoplay, Next, a skip on from a file that fails, and Play or Tap to play… after Stop all wrap. R and Random pick as before.
- `nextReason` is null at the queue's end while Repeat all would wrap there.
- With Repeat all on, Previous, where it would start nothing at the queue's start with entries queued, plays the queue's last entry, and a skip back from a file that fails there wraps the same way, up to the skip limit.
- A wrap target beside `stepTarget` in `state/playQueue.ts` holds the rule for both ends.
- `ui/QueueFullDialog.tsx` offers Repeat all before Clear queue, whatever Repeat is set to. It sets Repeat all, plays the queue's first entry, or leaves it playing when it's the one playing, and closes the dialog.
- `CONTEXT.md`, `README.md`, and `docs/domain-inventory.md` describe the wrap and Repeat all, and `CHANGELOG.md`'s line names them.

**Traps**

- Autoplay, Next, a skip on from a file that fails, and Play or Tap to play… after Stop reach the queue's end through `advance()`, while R and Random call `pick()` directly.
- `nextReason` disables Next at the queue's end only when a pick wouldn't fit.
- `stepTarget` answers null past either end, and `previous()` starts nothing then.
- `failed()`'s `atOldest` stops a skip back at the oldest entry.
- `SKIP_LIMIT` stops skips at ten in a row, so a queue whose every file fails wraps until the limit stops it (inferred).
- A wrap to the playing entry, as in a queue of one, restarts it with a fresh session through `store.playAt` and counts a new play (inferred).
- A tap on the playing row leaves it playing (`queue/queueTab.ts`), the rule Repeat all follows.
- After a wrap the queue's index is 0, so every other entry shows as still to play, and the ask-first rules of Clear queue, Play, and Load Playlist count them as unplayed (inferred).
- After a wrap, a full queue has no entry before the playing one to drop, so R and a Library tile's play open the dialog even with Drop oldest files automatically on (inferred).
- The dialog's Clear queue goes through `queueTab.clearQueue`, which asks first as playlists made it.

**Acceptance**

- With Repeat all on, autoplay, Next, a skip, and Play after Stop at the queue's end play its first entry, and R and Random still pick, while with it off they all pick as before, in player tests.
- Next isn't disabled at a full queue's end while Repeat all is on, in player tests.
- Previous at the first entry plays the last with Repeat all on, and starts nothing with it off, in player tests.
- The wrap target answers both ends, in `test/playQueue.test.ts`.
- A queue whose files all fail stops at the skip limit with Repeat all on, in player tests.
- Repeat all in the Queue is full dialog sets Repeat all from off and from Repeat one, plays the first entry, leaves it playing when it's the one playing, and closes the dialog, in queue screen tests.
- `npm run verify` passes, and a spot check on the desktop, the phone, and the iPad: step through the Repeat button's states, play a playlist with Repeat all on and let autoplay pass its end, and turn on Loop from the player's menu, drag a marker, and see the video hold its stretch with Autoplay on.

#### Repeat one stops autoplay slice

**Scope**

- v0.17.0's 14 to 15 upgrade step renames `playback.loopStopsAutoplay` to `playback.repeatOneStopsAutoplay` in each profile's settings and each Settings preset, keeping its value, through a settings arm of `LibraryCatalogStoredValues.Revise` that `UpgradeSchema14To15` calls.
- The WebUI keeps the setting under its new name (`state/appStore.ts`), and the code's `loopStopsAutoplay` names follow.
- The Settings tab's option becomes Repeat one stops autoplay, with the hint "With Autoplay and Repeat one on, the item repeats and nothing advances. Turned off, autoplay goes on, and a video shorter than Advance after repeats until it advances." (`ui/SettingsTab.tsx`).
- `CONTEXT.md`, `README.md`, and `docs/domain-inventory.md` name the setting.

**Traps**

- The developer's catalog stores the setting in 3 of its 8 profiles and in its one Settings preset, all `true`, the default (measured, on a copy of the live data, 2026-12-15).
- No server code, contract, or fixture names the setting (measured, by grep). The catalog keeps settings as a JSON object, a profile's in `profiles.settings` and a Settings preset's in `presets.content`.
- `LibraryProfileValues.Same` compares whole JSON, and `MergeProfileValues` keeps the keys a change doesn't name, so a key left under its old name would make a profile stop matching its Settings preset once the preset is saved again, and stop following its updates (inferred).
- `LibraryCatalogStoredValues.Revise` rewrites stored filters and randomization settings, in presets and profiles, and has no arm for settings.
- In SQL, `json_set` with `json_extract`'s answer stores a JSON `true` as `1`, which the WebUI's `readBoolean` doesn't take, while the `->` operator keeps `true` (measured, SQLite 3.54.1). The C# `JsonObject` path keeps it too.
- v0.17.0 dev builds already write schema 15, so a catalog that ran one keeps the old name, but only the developer's copies ever ran them, so nothing handles it.
- `LibraryCatalogMigrationTests`' theories upgrade every version from 2 to 14 and compare the result with a new catalog.

**Acceptance**

- A version 14 catalog's profiles and Settings presets come out with the setting under its new name, `true` and `false` kept as JSON booleans and their other values untouched, in `LibraryCatalogMigrationTests`.
- The Settings tab's Repeat one stops autoplay reads and saves the new name, and the player follows it, in settings screen tests and store tests.
- `dotnet test ReelRoulette.sln`, SystemChecks, and `npm run verify` pass.

#### Not included

- A key for the Repeat button, since Loop had none.
- Keeping the loop through a reload's reopen, which markers never survived.
- A sign in the Queue tab that Repeat all is on.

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

- Logging playback decisions, which `PlaybackDecisionService` already does.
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
- `videoFailed` in `src/playback/player.ts` relays `playback=video-onerror` with the media element's error code and message as free text, and no status, so a missing file and a server that can't read the file log the same line.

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

## v0.20.0 — Subtitles

Show subtitles from files beside a video and tracks inside it, over the picture on every device, and download missing ones for movies.

### M18a - Sidecar Subtitles

- **Status**: ⏳ Planned
- **Goal**: A video's subtitle files beside it show over the picture on every device, chosen in the player's menu or by the profile's default.
- **Design**: Subtitles come from beside the video and from inside it, Subtitles are drawn over the picture by the app, Subtitles are chosen in the player's menu, and The profile picks subtitles by default.

#### Decisions

- The server finds a video's subtitle files when its play starts and stores nothing about them, so the catalog and the refresh don't change, and a file added or renamed shows at the next play.
- The server parses every subtitle into cues and sends them as JSON through the contract, never as WebVTT, so there's one parser, in C#, and nothing to parse in the WebUI.
- A cue holds its start and end, its lines with their italic, bold, and underline spans, and whether it sits at the top or the bottom.
- Each subtitle has an id that stays the same from play to play, which the profile's choice and Subtitle Timing Nudge key on.
- The WebUI picks the current cue from `video.currentTime` in every play mode, with no offset, since the player already treats it as the film's time and streams keep the file's own times.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Contract | ⏳ Planned | The subtitle list in the playback start response, the cues route, the generated WebUI types, and `docs/api.md`. |
| Server | ⏳ Planned | Finding the subtitle files beside a video, decoding them, parsing them into cues, and serving them. |
| WebUI | ⏳ Planned | The cue overlay, the player menu's Subtitles items, `C`, and Settings → Playback's Subtitles and Preferred language. |

#### Contract slice

**Scope**

- The playback start response lists the video's subtitles: each one's id, language, label, whether it's forced or SDH, and where it comes from, a file beside the video for now.
- `GET /api/media/{token}/subtitles/{id}`, or a route like it under the session's media token, answers a subtitle's cues as JSON, as Decisions describes.
- The generated WebUI types, from `npm run generate:contracts`.
- `docs/api.md` documents the list and the route.

**Traps**

- `OpenApiRouteContractTests` fails on any mapped route missing from the spec.
- `PlaybackSessionResponse` holds `playbackSessionId`, `itemId`, `mode`, `delivery`, `reason`, `streamUrl`, and `encodesVideo`, and `PlaybackStartResponse` wraps the session and the item (`shared/api/openapi.yaml`).

**Acceptance**

- OpenAPI and the generated WebUI types carry the subtitle list and the cues route, in `OpenApiRouteContractTests` and the WebUI's contract checks.
- `docs/api.md` documents both, checked by reading it.
- `npm run verify` and `dotnet test ReelRoulette.sln` pass.

#### Server slice

**Scope**

- When a video's play starts, the server finds the subtitle files in the video's own folder whose names start with the video's name without its extension, ignoring case, followed by an optional language and optional flags, each after a dot.
  - A language is an ISO 639-1 code, an ISO 639-2 code, or an English language name, all read as one language. A file without one is labeled by its file name.
  - `forced` and `foreign` mark forced subtitles, `sdh` and `cc` mark SDH, `hi` marks SDH after a language, and `default` is ignored.
  - `.srt`, `.vtt`, `.ass`, and `.ssa` are listed. An ASS file keeps its text and drops its styling, except `{\an7}` to `{\an9}`, which put a cue at the top.
  - `.idx` with `.sub`, and `.sup`, are pictures and aren't listed.
- A file is decoded by its byte-order mark (UTF-8, UTF-16), else as strict UTF-8, else as Windows-1252, through .NET's code-page provider.
- A parser turns SubRip, WebVTT, and ASS text into cues. It keeps `<i>`, `<b>`, and `<u>`, reads `{\an7}` to `{\an9}` as the top, and drops `<font>`, other tags, and SubRip's coordinates after a cue's timing.
- The cues route serves a subtitle of the session's item, holding the session as the stream's routes do (`TryHoldSession`).
- `last.log` entries for finding and serving subtitles, with no file name or path.

**Traps**

- 47 of the developer's 138 movies have a subtitle file beside them at the names checked: `.en.srt` 45, `.en.sdh.srt` 5, `.en.forced.srt` 2, and `.en.idx` 2 (measured 2026-12-13, by exact paths, so a lower bound).
- 4 of those 52 text files aren't UTF-8, and hold only accented letters with no byte in 0x80–0x9F, so Windows-1252 reads them (measured).
- Of the 52, 15 start with a UTF-8 byte-order mark, 19 use `<i>`, 4 `<b>`, 3 `<font>`, and 2 `{\an8}` (measured).
- Two of them, named `.en.srt`, hold only a few cues, as forced subtitles do, so they'll read as broken until renamed `.en.forced.srt` (measured; their names are in the main checkout's `artifacts/scratch/subtitles-report/sidecar-details.tsv`).
- The share matches names ignoring case, and an exact-path check on it took 0.27 ms (measured).
- A movie's folder holds at most 3 videos, while the developer's other sources hold up to 2,980 videos in one folder, or 5,754 items with photos, and 5 folders hold over 1,000 videos (measured 2026-12-13 on a catalog copy).
  - Listing such a folder at each play may be slow (inferred), so measure a listing of the largest folder before choosing between listing the folder and checking exact names. Listing a folder on the NAS needs the developer's approval.
- The refresh lists every file and skips anything that isn't media by its extension (`EnumerateMediaFiles` in `RefreshPipelineService.cs`), and keeps nothing about subtitles.
- Only a direct session's token keeps the file's path (`PlaybackSessionService.cs`, `ServerMediaTokenStore.cs`), so the cues route finds the file by the session's item id.
- .NET decodes only ASCII, ISO-8859-1, and the UTF encodings until `Encoding.RegisterProvider(CodePagesEncodingProvider.Instance)` is called ([CodePagesEncodingProvider](https://learn.microsoft.com/en-us/dotnet/api/system.text.codepagesencodingprovider)).
- ffmpeg's SubRip-to-WebVTT conversion drops `{\an8}` placement, and a code-page file needs its encoding named in advance with `-sub_charenc` ([ffmpeg codecs](https://ffmpeg.org/ffmpeg-codecs.html)), so the server parses subtitles itself.
- The developer's files follow Jellyfin's naming, which also warns that `hi` alone reads as Hindi ([Jellyfin movies](https://jellyfin.org/docs/general/server/media/movies/)).

**Acceptance**

- Subtitle files beside a video are found by their names, with their language and flags, and picture formats are left out, in Core tests of the name matching.
- Files with a UTF-8 or UTF-16 byte-order mark, plain UTF-8, and Windows-1252 decode, in Core tests on fixture files.
- SubRip, WebVTT, and ASS text parse into cues with their spans and top placement, including CRLF line ends, broken numbering, and overlapping cues, in Core tests on fixture files.
- The playback start lists a video's subtitles, and the cues route serves them for a direct session and a stream session, in route tests.
- `last.log` entries name no file or path, in the route tests' captured entries.
- `dotnet test ReelRoulette.sln` passes, and SystemChecks passes.

#### WebUI slice

**Scope**

- An overlay over the video draws the current cue, picked from `video.currentTime` each frame through `requestVideoFrameCallback`, and again on each seek.
- It sits at the bottom of the picture's displayed rectangle, worked out from the stage's size and the video's `videoWidth` and `videoHeight`, and follows resizes. A top cue sits at the picture's top.
- Its text is sized to the picture's height, and it rises above the controls while they show, as popups do.
- It stays hidden while Loading… or the held picture shows, and through a copied stream's jump to its place, for which the player gains a signal that the picture is at its place.
- It keeps showing on the new video element that turning Enhanced audio off renders.
- The player's menu gains Subtitles items: Off and each of the playing video's subtitles, labeled by language, with forced and SDH marked. A choice lasts for that play.
- `C` turns subtitles on or off, as Settings → Playback's Subtitles does, and the shortcuts list shows it.
- Settings → Playback gains Subtitles, Off or On, and Preferred language, English at first, kept in the profile, as The profile picks subtitles by default says.
- A subtitle that fails to load is worded with `requestFailure`.
- `CONTEXT.md`, `README.md`, `docs/architecture.md`, and `docs/domain-inventory.md` describe subtitles, and `CHANGELOG.md`'s `[Unreleased]` has a line for them.

**Traps**

- Fullscreen keeps the stage, overlays included, on every device: `requestFullscreen` on `#fullscreen-stage` on the desktop and the Pixel, and pseudo-fullscreen always on the iPad (`stageFullscreen.ts`). Nothing uses the video element's own fullscreen, where only the browser's own cues would show.
- The video fills the stage with `object-fit: contain`, so its box isn't the picture, and nothing computes the picture's rectangle today (`styles.css`).
- The player's state for a copied stream's jump to its place is private (`jump` in `player.ts`), and during the jump `currentTime` runs from 0 while the player reports the resume place.
- `timeupdate` is too coarse for cues, and frame stepping already uses `requestVideoFrameCallback` where the browser has it (`frameStep.ts`).
- Turning Enhanced audio off renders a new keyed video element (`renewVideo` and `takeOverVideo` in `player.ts`).
- Stream runs keep the file's own times, `-copyts` with a fixed 1 s `-output_ts_offset` (`PlaybackStreamService.cs`), and hls.js anchors its timeline on the first fragment it loads, so `currentTime` matches the film's time to within its first frame's offset, about 0.02–0.1 s for a typical film (inferred).
- Safari's native HLS timeline hasn't been compared with direct play, so check a cue on the iPad played both ways first (inferred to match).
- Popups rise to `bottom: 112px` while the controls show (`.toasts` in `styles.css`).
- `C` is free among the shortcuts (`src/keyboard/shortcuts.ts`).
- The player turns off Picture-in-Picture (`disablepictureinpicture` in `Player.tsx`), and Picture-in-Picture doesn't work in an iPadOS home-screen web app anyway ([WebKit bug 303885](https://bugs.webkit.org/show_bug.cgi?id=303885)).
- happy-dom renders no cues and no layout, so the overlay's placement is checked by hand.

**Acceptance**

- The overlay shows the cue for the video's time, and none between cues, in player model tests with a fake video.
- It stays hidden while Loading… or the held picture shows and through a copied stream's jump, in player model tests.
- It keeps showing after Enhanced audio turns off, in player model tests of the takeover.
- The player's menu lists Off and the playing video's subtitles, and a choice shows that subtitle, in player screen tests.
- With Subtitles On, a play starts with a subtitle in the preferred language, one that isn't SDH when there is one, and with it Off, only a forced subtitle in that language shows, in model tests of the choice.
- `C` and Settings → Playback's Subtitles turn subtitles on and off, and the profile keeps the setting, in screen tests.
- A subtitle that fails to load shows its failure in plain words, in screen tests.
- `npm run verify` passes, and a spot check on the desktop, the iPad, and the phone: a film's subtitles show at the bottom of the picture, in fullscreen too.

#### Release checks

- Manual: On the iPad, a film that plays as a stream keeps its subtitles in time from the start and after a seek.

#### Not included

- Subtitle tracks inside files, which is Subtitle Tracks Inside Files.
- Moving a subtitle's timing, which is Subtitle Timing Nudge.
- Downloading subtitles, which is Subtitle Search and Download.
- Picture subtitles, PGS and VobSub, which would need OCR or an encode.
- ASS styling beyond a cue's top or bottom placement.

### M18b - Subtitle Tracks Inside Files

- **Status**: ⏳ Planned
- **Goal**: A video's text subtitle tracks inside its file show as its subtitle files do, each read out once and kept.
- **Depends on**: Sidecar Subtitles.
- **Design**: Subtitles come from beside the video and from inside it, and A track inside a file is read once.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Server | ⏳ Planned | The probe's subtitle fields, probing again, reading out a track, and keeping it. |
| Contract | ⏳ Planned | Tracks in the subtitle list, the cues route's answer while a track is read out, the generated WebUI types, and `docs/api.md`. |
| WebUI | ⏳ Planned | Preparing subtitles… while a track is read out. |

#### Server slice

**Scope**

- The probe keeps each subtitle track's language, title, and forced and hearing-impaired flags, from ffprobe's tags and dispositions.
- Videos already probed that have a subtitle track are probed again, once.
- A text track (`subrip`, `ass`, `ssa`, `mov_text`, `webvtt`) is read out with ffmpeg the first time it's asked for, in one pass that writes every text track of the file, and parsed by Sidecar Subtitles' parser.
- What's read out is kept in the local data folder by item id, with the file's size and write time, so a replaced file is read again, and it goes when its item leaves the library.
- One read-out runs at a time, and it holds no encode slot.
- Picture tracks (`hdmv_pgs_subtitle`, `dvd_subtitle`, `dvb_subtitle`) aren't listed.
- `last.log` entries for each read-out, with no file name or path.

**Traps**

- The probe keeps only a subtitle track's kind, codec, and tag, and its ffprobe call, `-show_format -show_streams -of json`, already returns the tags and dispositions (`VideoProbe.cs`, `VideoProbeService.cs`).
- The probe is JSON in the item's `probe` column, so new fields change no schema.
- Of the developer's 138 movies, 49 have a text track inside, `subrip` in 39, `mov_text` in 9, and `ass` in 2, and 37 of them have no subtitle file beside them (measured from the probes stored 2026-12-11, in the main checkout's `artifacts/scratch/playback-cutover/ipad-full-retest/items.tsv`).
- 16 movies have PGS tracks and 11 VobSub, and 17 have only picture tracks (measured, the same way).
- ffmpeg reads an MKV whole to read out a track: 1.80 GB of a 1.81 GB file in 6.2 s from the NAS, about 290 MB/s (measured 2026-12-13).
- An MP4's `mov_text` track read 58 MB of a 0.98 GB file in 2.2 s (measured 2026-12-13).
- The 40 MKVs with a text track are 5.3 GB at the median and 35.5 GB at most, so a first choice waits about 18 s at the median and 2 minutes at most (inferred from the measured rate).
- `ffmpeg -map 0:s:N` counts subtitle tracks in the order the probe lists them, unless a track had no codec name (inferred).
- `MediaTools.RunAsync` runs ffmpeg and reads its output to strings.
- Posters are kept in `thumbnails/movie-posters/` under the local data folder (`MoviePosterStore.cs`, `ServerDataPaths.cs`).

**Acceptance**

- The probe keeps a subtitle track's language, title, and flags, in probe tests on ffprobe fixtures.
- Videos probed before that have a subtitle track are probed again once, in refresh tests.
- A text track is read out once and served from what's kept after, and a replaced file is read again, in read-out tests with a short fixture video.
- Picture tracks aren't listed, in route tests.
- `dotnet test ReelRoulette.sln` passes, and SystemChecks passes.

#### Contract slice

**Scope**

- An entry in the subtitle list says when it's a track inside the file.
- While a track is read out, the cues route answers that it's being prepared, rather than its cues.
- The generated WebUI types, and `docs/api.md`.

**Acceptance**

- OpenAPI and the generated WebUI types carry the track entries and the preparing answer, in contract tests.
- `docs/api.md` documents them, checked by reading it.
- `npm run verify` and `dotnet test ReelRoulette.sln` pass.

#### WebUI slice

**Scope**

- While the cues route answers that a track is being prepared, the overlay shows Preparing subtitles… and asks again every few seconds until its cues come.
- `CONTEXT.md`, `README.md`, and `docs/architecture.md` describe tracks inside files, and `CHANGELOG.md`'s `[Unreleased]` has a line for them.

**Acceptance**

- Preparing subtitles… shows until the cues come, and then the cues show, in player model tests.
- `npm run verify` passes, and a spot check on the desktop: a film with a text track inside and no subtitle file beside it shows Preparing subtitles…, then its subtitles.

#### Not included

- Picture tracks, PGS, VobSub, and DVB, which would need OCR or an encode.
- Reading every track out in the background after a refresh.

### M18c - Subtitle Timing Nudge

- **Status**: ⏳ Planned
- **Goal**: A subtitle that runs early or late can be moved in half-second steps from the player's menu, kept for that video and subtitle on every device.
- **Depends on**: Sidecar Subtitles.
- **Design**: Subtitle timing is nudged in half seconds.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Server | ⏳ Planned | Each video's subtitle offsets in the catalog. |
| Contract | ⏳ Planned | Each subtitle's offset in the subtitle list, a route that saves it, the generated WebUI types, and `docs/api.md`. |
| WebUI | ⏳ Planned | Subtitle timing in the player's menu. |

#### Server slice

**Scope**

- The catalog keeps each subtitle's offset by item id and subtitle id, in a table of its own, which the next version's upgrade step adds. It's the release's one catalog change, so this milestone adds the release's upgrade step.
- An offset goes when its item leaves the library, and stays with an item that moves.

**Traps**

- `resume_positions` keeps per-item playback data in a table of its own, which the upgrade step to the current version added (`LibraryCatalogStore.cs`).
- `CLAUDE.md`'s One schema version per release rule applies.
- A subtitle file renamed beside its video gets a new id, so its offset doesn't follow it (inferred).

**Acceptance**

- Offsets are kept by item and subtitle, survive a restart, and go with their item, in catalog tests.
- A catalog from the previous version upgrades with the new table, in catalog upgrade tests.
- `dotnet test ReelRoulette.sln` passes, and SystemChecks passes.

#### Contract slice

**Scope**

- The subtitle list carries each subtitle's offset.
- A route saves a subtitle's offset for an item.
- The generated WebUI types, and `docs/api.md`.

**Acceptance**

- OpenAPI and the generated WebUI types carry the offset and the route, and the route saves an offset, in contract and route tests.
- `docs/api.md` documents them, checked by reading it.
- `npm run verify` and `dotnet test ReelRoulette.sln` pass.

#### WebUI slice

**Scope**

- The player's menu gains Subtitle timing, which moves the showing subtitle half a second earlier or later and shows its offset, applied to the cues at once and saved.
- `CONTEXT.md` and `README.md` describe it, and `CHANGELOG.md`'s `[Unreleased]` has a line for it.

**Acceptance**

- An offset moves which cue shows for the video's time, in player model tests.
- Subtitle timing saves the offset, and a later play of the video uses it, in screen tests.
- `npm run verify` passes, and a spot check on the desktop: nudging a film's subtitles moves them in half seconds.

#### Not included

- Syncing subtitles to the audio on their own, such as with ffsubsync.
- Stretching a downloaded subtitle made for another frame rate, which is Subtitle Search and Download.

### M18d - OpenSubtitles Account

- **Status**: ⏳ Planned
- **Goal**: Admin holds the server owner's OpenSubtitles login, checked as it's saved, so the server can download subtitles.
- **Starts when**: Once the developer has registered ReelRoulette's app key with OpenSubtitles and read its terms for API consumers.
- **Design**: Missing subtitles are downloaded from OpenSubtitles.

#### Open questions

- Whether subtitles are downloaded in ReelRoulette at all, or filled in outside it, which is `docs/design.md`'s open question Where missing subtitles come from.
- Whether OpenSubtitles' terms let ReelRoulette's app key sit in its open source code, as Kodi's add-on and Jellyfin's plugin keep theirs. Its terms page refused automated reads.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Contract | ⏳ Planned | A control route that saves the login and answers only whether one is set, the generated WebUI types, and `docs/api.md`. |
| Server | ⏳ Planned | The login kept beside the TMDB token, checked as it's saved, and the OpenSubtitles client. |
| WebUI | ⏳ Planned | Admin's OpenSubtitles card. |

#### Contract slice

**Scope**

- `GET` and `POST` on a control route, as `/control/tmdb-settings` does for TMDB: the POST saves or clears the login, and the GET answers only whether one is set.
- The generated WebUI types, and `docs/api.md`.

**Acceptance**

- OpenAPI and the generated WebUI types carry the route, in contract tests.
- `docs/api.md` documents it, checked by reading it.
- `npm run verify` and `dotnet test ReelRoulette.sln` pass.

#### Server slice

**Scope**

- The login is kept in `core-settings.json`, beside the TMDB token, and is never returned or logged.
- Saving logs in to check it: a login OpenSubtitles refuses isn't saved, and one saved while OpenSubtitles can't be reached is kept unchecked, as TMDB's token is.
- The OpenSubtitles client sends ReelRoulette's app key and a User-Agent with its name and version on every request, and logs no request.
- `docs/architecture.md` names OpenSubtitles among the server's outgoing requests.

**Traps**

- The TMDB token is kept in plain text in `core-settings.json`, read through `GetTmdbToken`, and only `HasTmdbToken` is exposed (`CoreSettingsService.cs`, `/control/tmdb-settings`).
- TMDB's token is checked on save by `TmdbClient.CheckTokenAsync`, refused when TMDB refuses it, and saved unchecked when TMDB can't be reached (`TmdbMetadataService.SaveTokenAsync`).
- `services.AddHttpClient("tmdb").RemoveAllLoggers()` keeps URLs out of the logs (`ServerHostComposition.cs`).
- `docs/architecture.md` says TMDB and the update check are the server's only outgoing requests.
- OpenSubtitles' `POST /login` takes a username and password and answers a token, a `base_url` that later requests must use, and the user's `allowed_downloads` ([OpenSubtitles API spec](https://stoplight.io/api/v1/projects/opensubtitles/opensubtitles-api/nodes/open_api.json)).
- Login is limited to 1 request a second, 10 a minute, and 30 an hour, and after a 401 the same login isn't tried again (the spec).
- Every request needs the `Api-Key` header, and a User-Agent naming the app and its version ([getting started](https://opensubtitles.tawk.help/article/getting-started)).
- How long the login's token lasts isn't in what was read, so whether the server keeps the password to log in again is to check (inferred).
- Auth Cutover for API and Admin requires that no settings response holds a secret.

**Acceptance**

- A login is checked as it's saved, refused when OpenSubtitles refuses it, kept unchecked when OpenSubtitles can't be reached, and never returned, in server tests with a stub OpenSubtitles.
- No `last.log` entry holds the login or a URL, in the server tests' captured entries.
- `dotnet test ReelRoulette.sln` passes.

#### WebUI slice

**Scope**

- Admin gains an OpenSubtitles card, beside TMDB's, that saves and clears the login and shows whether one is set.
- A refused login shows the server's reason in plain words.
- `CONTEXT.md` and `README.md` describe the card, and `CHANGELOG.md`'s `[Unreleased]` has a line for it.

**Acceptance**

- The card saves and clears the login and shows whether one is set, in admin screen tests.
- A refused login shows its reason, in admin screen tests.
- `npm run verify` passes, and a spot check on the desktop: saving the developer's login shows it as set.

#### Not included

- Searching and downloading, which is Subtitle Search and Download.

### M18e - Subtitle Search and Download

- **Status**: ⏳ Planned
- **Goal**: A movie missing subtitles gets them on demand from OpenSubtitles, picked from a list of results through the player's menu, and kept in the server's data folder.
- **Depends on**: Sidecar Subtitles and OpenSubtitles Account.
- **Design**: Missing subtitles are downloaded from OpenSubtitles, Downloaded subtitles stay in the server's data folder, and Only admins download subtitles.

#### Decisions

- A search asks by the movie's TMDB id, its file's hash, and the preferred language.
- Results are ranked with hash matches first, then those whose frame rate matches the file's, then those not machine- or AI-translated, then SDH only when nothing else is there, then the most downloaded.

#### Open questions

- Whether subtitles are downloaded in ReelRoulette at all, or filled in outside it, which is `docs/design.md`'s open question Where missing subtitles come from.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Contract | ⏳ Planned | The search and download routes, downloaded subtitles in the subtitle list, the generated WebUI types, and `docs/api.md`. |
| Server | ⏳ Planned | The file hash, search and its ranking, the download, and keeping it. |
| WebUI | ⏳ Planned | Search for subtitles… in the player's menu, and its list of results. |

#### Contract slice

**Scope**

- A route searches for a movie's subtitles and answers the ranked results: each one's language, release name, SDH, translation marks, downloads, frame rate, and whether it matches the file's hash.
- A route downloads a chosen result for the movie.
- An entry in the subtitle list says when it was downloaded.
- The generated WebUI types, and `docs/api.md`.

**Acceptance**

- OpenAPI and the generated WebUI types carry the routes and the downloaded entries, in contract tests.
- `docs/api.md` documents them, checked by reading it.
- `npm run verify` and `dotnet test ReelRoulette.sln` pass.

#### Server slice

**Scope**

- The file's hash, OpenSubtitles' moviehash, read from the movie's first and last 64 KiB.
- The search, ranked as Decisions says, only for a movie, an item in a source holding movies.
- The download asks for SubRip, parses it with Sidecar Subtitles' parser, and keeps it in the local data folder by item id. A result made for another frame rate is stretched to the file's.
- Downloads go when their item leaves the library.
- A used-up quota, a refused login, and OpenSubtitles being unreachable each answer the user's reason in plain words.
- `last.log` entries for each search and download, with no file name, path, or login.

**Traps**

- OpenSubtitles' `GET /subtitles` takes `tmdb_id`, `imdb_id`, `moviehash`, `languages`, and hearing-impaired and translation filters, lists hash matches first, flagged `moviehash_match`, and searching is unlimited ([OpenSubtitles API spec](https://stoplight.io/api/v1/projects/opensubtitles/opensubtitles-api/nodes/open_api.json)).
- A result carries `release`, `download_count`, `hearing_impaired`, `fps`, `ai_translated`, `machine_translated`, `foreign_parts_only`, and `files[].file_id` (the spec).
- `POST /download` with a `file_id` counts a download against the logged-in user, and answers a link that lasts 3 hours, `remaining`, and `reset_time_utc` (the spec).
- `sub_format` gives `srt` or `webvtt`, always in UTF-8, and `in_fps` and `out_fps` convert the frame rate (the spec).
- A free account downloads 20 a day by one help page and 10 by another, so the real figure is `allowed_downloads` ([about the API](https://opensubtitles.tawk.help/article/about-the-api)).
- The moviehash is the file's size plus the 64-bit sums of its first and last 64 KiB, so it reads 128 KiB, and the official repo has a C# version and test vectors ([oshash](https://github.com/opensubtitles/oshash)).
- Every movie's file name carries its IMDb id and its folder its TMDB id, but the files are renamed, so their original release names are gone and can't rank results (measured 2026-12-13).
- 37 of the developer's movies have no subtitles at all, and 17 have only picture tracks (measured).

**Acceptance**

- The hash matches the official test vectors, in Core tests.
- A search ranks results as Decisions says, in server tests with a stub OpenSubtitles.
- A download is kept by item id, listed among the movie's subtitles, and removed with its item, in server tests.
- A used-up quota, a refused login, and an unreachable OpenSubtitles each answer their reason, in server tests.
- `dotnet test ReelRoulette.sln` passes.

#### WebUI slice

**Scope**

- The player's menu gains Search for subtitles… for a movie, which opens a list of results, best first, with each one's language, release name, SDH, downloads, and a mark for a hash match.
- Choosing a result downloads it and shows it.
- A failed search or download shows its reason in plain words.
- `CONTEXT.md` and `README.md` describe downloading, and `CHANGELOG.md`'s `[Unreleased]` has a line for it.

**Acceptance**

- Search for subtitles… shows only for a movie, in player menu tests.
- The list shows the results, and choosing one shows its subtitle, in screen tests.
- A failed search or download shows its reason, in screen tests.
- `npm run verify` passes, and a spot check on the desktop: a movie without subtitles gets them from Search for subtitles….

#### Release checks

- Manual: On the desktop, Search for subtitles… for a movie without subtitles lists results, and the one chosen shows in time.

#### Not included

- Downloading in the background, for movies without subtitles in the preferred language.
- Downloads for videos other than movies.
- Syncing a download to the audio on its own.

## v0.21.0 — Accounts

Require an account PIN from other devices, with per-user source access and each account's own library data.

### M19a1 - Source Access Policy

- **Status**: ⏳ Planned
- **Goal**: Every path that reads or serves library items asks one server-side source access policy, which allows everything until per-user permissions exist.

#### Scope

- One policy takes the request's session context and returns the sources it may see.
- It is applied on every item path: library list query, `/api/library/query-ids`, `/api/library/item-summary`, random selection, `/api/random/cycle`, item play, `GET /api/media/{token}`, the stream's `/api/media/{token}/index.m3u8`, `init.mp4`, and `{index}.m4s`, `GET /api/thumbnail/{itemId}`, `GET /api/poster/{itemId}`, the subtitle routes for cues, timing, search, and download, `POST /api/library/item`, the tag-editor model, auto-tag and duplicate scans, library stats, the TMDB fetch, and `GET /api/sources`.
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

### M19a2 - Account Store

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

### M19b - PIN Login API and Sessions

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

### M19c - Auth Cutover for API and Admin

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
- Admin-only operations (control plane, source and item management, catalog transfer, account administration, subtitle search and download) reject user-level accounts.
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

### M19d - Admin First-Run Setup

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

### M19e1 - Per-Account Library Data

- **Status**: ⏳ Planned
- **Goal**: Each account has its own favorites, blacklist, ratings, play history, tags, categories, presets, playlists, and profiles, and the library's data from before accounts belongs to the first account.
- **Depends on**: Account Store, Auth Cutover for API and Admin, so every request and event stream names its account, and Admin First-Run Setup, whose first admin account takes the existing data.

#### Scope

- A catalog schema step moves the library's existing favorites, blacklist, ratings, play counts and last played, playback history, item tags, tags, categories, presets, playlists with their items, and profiles, with their sources and visibility, to the first account.
- Favorites, the blacklist, ratings, play counts, and last played move out of `items` into rows per account and item.
- Each playback history row names its account, so each account keeps its own plays, as it keeps its own play counts.
- No global tags, presets, or playlists remain: each account has its own.
- Settings and randomization presets become each account's own, as filter presets do, and each profile keeps its settings, randomization options, current filter, and shuffle cycle as it moves to its account.
- The catalog refers to accounts by id, and account records and PIN hashes stay in the account store, as Account Store keeps them.
- The step gives the existing data a reserved first-account id, since a catalog upgrades when the server starts, before setup has created any account, and the first admin account that setup creates takes that id.
- The first account is always an admin, and a direct localhost connection, which PIN Login API and Sessions trusts as admin, uses it.
- The first account takes the default profile's name and color, and from then on each account's default profile has the account's name and color.
- A new account starts with no favorites, ratings, history, tags, categories, presets, or playlists, and with one default profile.
- Item-state, rating, playback, tag, preset, playlist, and profile events, and Other devices popups, go only to the same account's devices.
- Random picks, with every option, library stats, and Auto Tag use the account's own data.
- A profile's sources come from those its account may see.
- Decides what a catalog import or a backup restore does with data for account ids the account store doesn't have.
- Decides whose favorites, ratings, plays, and tags duplicate review shows and Select Best compares.
- Decides whether resume positions, which the catalog keeps for the whole server, become per account.

#### Traps

- Favorite, blacklist, play count, and last played are columns of `items`, and Item Ratings adds the rating there too.
- The catalog's `playback_history` keys each row by its item alone, with no account (`LibraryCatalogStore.cs`).
- `item_tags`, tag visibility, and stored filters are keyed by tag id, so each account's tags need no keys by folded name (inferred).
- Every event goes to every subscriber through one shared history of 512 events (`ServerStateService.cs`), so sending events per account needs a filter per subscriber.
- Each profile's shuffle cycle is in the catalog, keyed by its profile's id (`profile_picks` and `profile_recent_picks`), so it moves to an account with its profile.
- Account Store keeps accounts out of `library.db`, so catalog export carries no PIN hashes and import doesn't replace accounts.
- `playlist_items` holds item ids, which stay the whole server's as `items` does, while a playlist's filter preset must be one of its own account's presets (inferred).
- A playlist's visibility, in `playlist_differing_profiles`, is keyed by its profiles' ids, so it moves to an account with its profiles (inferred).

#### Acceptance

- A catalog from before accounts opens upgraded with all its data under the reserved first-account id, and the first admin account setup creates owns it, in catalog upgrade tests and server tests of setup.
- Two accounts' favorites, blacklist, ratings, history, tags, categories, presets, playlists, and profiles stay apart, in server tests for each kind of data.
- A new account starts with only a default profile, in server tests of account creation.
- A direct localhost connection uses the first account, in server tests of localhost requests.
- Events and Other devices popups reach only the same account's devices, in server tests of the event stream and WebUI tests of the popups.
- Random picks and library stats use the account's own play history and ratings, in server tests of random selection and library stats.
- A catalog import or a backup restore handles data for unknown account ids as this entry decides, in server tests of import and restore.
- `dotnet test ReelRoulette.sln` and `npm run verify` pass.

#### Not included

- Switching accounts from the header, which is Account and Profile Picker.

### M19e2 - WebUI Login Gate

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

### M19f1 - Account Administration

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

### M19f2 - Client Robustness Findings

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

### M19g1 - Account and Profile Picker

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

### M19g2 - Per-User Source Permissions

- **Status**: ⏳ Planned
- **Goal**: Admins choose which sources each user sees, and the source access policy enforces it.
- **Depends on**: Source Access Policy and Account Administration.

#### Scope

- Per-source, per-user access in the admin section's Manage Sources.
- Grants are stored in the account store against account ids and catalog source ids.
- A grant for a source id that is not in the catalog (for example after a catalog import) is ignored and shown as stale in the admin section.
- Denied sources are enforced through the source access policy on every path it covers, including `GET /api/media/{token}`, `GET /api/thumbnail/{itemId}`, and `POST /api/playback/sessions`, which refuses a session for an item from a denied source.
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

### M19h1 - Self-Service PIN Change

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

### M19h2 - Permission-Aware WebUI

- **Status**: ⏳ Planned
- **Goal**: The WebUI shows only what the server allows the logged-in user, with clear empty and denied states.
- **Depends on**: Per-User Source Permissions.

#### Scope

- WebUI source lists, library browse, random playback, and item playback rely only on what the server returns for the session.
- The profile dialog's Sources tab lists only the sources the server returns for the session.
- The header's admin icon, always visible before accounts, shows only to admins, including localhost, which is trusted as admin.
- The admin section is reachable only by admins.
- The player menu's Search for subtitles… shows only to admins.
- Messages for a user with no visible sources and for an item that becomes inaccessible.
- Docs and the testing checklist are updated for per-user source visibility.

#### Acceptance

- The WebUI never shows denied sources or plays denied items, and the profile dialog's Sources tab lists only the session's sources, in WebUI tests for hidden sources and inaccessible items.
- Permission changes made in the admin section reach open WebUI sessions through events or requery, in WebUI tests.
- Client filtering cannot widen what the server returns, in WebUI tests.
- Users without admin rights do not see the admin icon and cannot open the admin section, in WebUI tests for the admin icon's and admin section's visibility.
- Users without admin rights don't see Search for subtitles… in the player's menu, in player menu tests.

#### Release checks

- Manual: An admin and a user account in the WebUI on two devices see only their allowed sources, and a permission change in the admin section reaches both without a reload.

#### Not included

- Client requests for source access.
- Approval workflows.
- External sharing.

## v0.22.0 — Interface Polish

A UI cleanup, themed tooltips, animations, custom shortcuts, player zoom, and smaller touches across the WebUI.

### M20a - WebUI Cleanup and Tooltips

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

### M20b1 - Animations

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

### M20b2 - Customizable Keyboard Shortcuts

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

### M20b3 - WebUI Ratings on Tiles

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

### M20c1 - Animation Settings and More Surfaces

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

### M20c2 - Player Zoom and Pan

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
- Sidecar Subtitles draws subtitles inside the picture's displayed rectangle, so this milestone's plan also says where they sit while the picture is zoomed.

#### Acceptance

- Ctrl+scroll, a trackpad pinch, and a touch pinch zoom into the playing photo and video, in WebUI tests of player zoom.
- Panning moves the zoomed view, in WebUI tests of player zoom.
- A pinch is told apart from a two-finger volume drag, and panning from a swipe and a double-tap, in gesture tests.
- The zoom resets when this milestone's plan says, in WebUI tests of player zoom.
- `npm run verify` passes, and a spot check in a desktop browser, on the iPad, and on an Android phone.

#### Release checks

- Manual: In a desktop browser with Ctrl+scroll and on the iPad with a pinch, zooming into a playing video and panning it works, and a swipe outside a zoomed view still plays the next item.

### M20c3 - WebUI Grid Scrollbar Seek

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

### M20d - WebUI Volume Boost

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

## v0.23.0 — Face Detection

Detect faces in photos, then in videos.

### M21a - Photo Face Detection Baseline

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

### M21b - Video Face Detection Expansion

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

## v0.24.0 — Desktop App

Wrap the WebUI in an optional desktop app for native folder browsing and Save as.

### M22a - Desktop App Shell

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

## v0.25.0 — TV Shows

Fill TV episodes' metadata from TMDB, as movies' is.

### M23a - TV Show Metadata from TMDB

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

## v0.26.0 — Playback Analytics

Show charts and summaries of what's been played, from the server's playback history.

### M24a - Playback Analytics

- **Status**: ⏳ Planned
- **Goal**: Show analytics from the server's playback history in the WebUI.

#### Decisions

- The server computes analytics; clients only render.
- Analytics cover the active profile's sources, as the Info tab's library cards do.
- Days and times of day are counted in the server's local time, so every device shows the same.
- Analytics count the account's own plays, since Per-Account Library Data makes playback history per account.

#### Open questions

- Whether the charts and summary panels go in the Info tab or a tab of their own.
- How the charts are drawn: a chart library, which is a new dependency, or the WebUI's own SVG.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Server | ⏳ Planned | The analytics queries over playback history and library stats. |
| Contract | ⏳ Planned | The analytics routes and the extended library stats. |
| WebUI | ⏳ Planned | Charts and summary panels, a date-range selector, and export. |

#### Server slice

**Scope**

- Server analytics queries over playback history and library stats: plays per day, week, and month; top-played items; favorites ratio; duration, source, and time-of-day distributions; tag usage.
- Date ranges (`7d`, `30d`, `90d`, `1y`, `all`) and optional grouping.
- `docs/architecture.md` and `CONTEXT.md` describe the analytics.

**Traps**

- `playback_history` keeps one row per play with its UTC time, for the plays recorded since v0.17.0 and those brought over with their dates, so an item's play count can be higher than its history rows.
- `playback_history` is indexed by item only, so date-range queries over the whole history may need an index on the play time, which would extend its release's catalog upgrade step (inferred).

**Acceptance**

- Date ranges change the aggregates correctly, in aggregate tests per range.
- Days and times of day count in the server's local time, in aggregate tests with a fixed time zone.
- `dotnet test ReelRoulette.sln` and SystemChecks pass.

#### Contract slice

**Scope**

- OpenAPI defines the analytics routes, for a date range and the active profile's sources, which the server serves from the Server slice's queries.
- Library stats extend `GET /api/library/stats`, which already gives favorites, totals, plays, unique played, and never played for the profile's enabled sources.
- The WebUI types are regenerated, and `docs/api.md` describes the routes.

**Traps**

- `Spec_ListsEveryMappedApiAndControlRoute` fails for a route in `openapi.yaml` that isn't served, so each route enters OpenAPI with its handler.
- The Info tab's library cards fetch `GET /api/library/stats?profileId=` (`src/info/infoTab.ts`), scoped to the profile's enabled sources.

**Acceptance**

- The analytics routes and the extended library stats answer as OpenAPI describes, in route tests with `AssertMatchesSchema`.
- Generated WebUI types match OpenAPI, and `npm run verify:contracts` passes.

#### WebUI slice

**Scope**

- Charts and summary panels, where this milestone's open question places them, with a date-range selector, and image and CSV or JSON export.
- `CONTEXT.md`, `docs/domain-inventory.md`, and `README.md` describe the analytics.

**Traps**

- A new tab joins the end of the right side in each device's saved layout (`readLayout` in `src/panel/panelLayout.ts`).
- The WebUI has no chart dependency.

**Acceptance**

- The charts and panels show the server's aggregates for the chosen range, in WebUI tests of the analytics.
- Exports match the current query, in WebUI export tests.
- `npm run verify` passes.
- Spot check: open the analytics on the desktop and on the phone for the same range.

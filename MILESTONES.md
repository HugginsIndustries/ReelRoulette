# ReelRoulette Milestones

Planned work, release by release, with each milestone's scope, acceptance criteria, and evidence. Its format and upkeep rules are in the tracker skill.

## v0.16.0 — Extended Metadata & Panels

Give each item metadata to edit and filter by, filled from TMDB for movies, with their posters, and lay the tabs out in two side panels.

### M14b1 - Two Side Panels

- **Status**: ⏳ Planned
- **Goal**: The tabs sit in up to two side panels, one on each side of the player, laid out by dragging tab icons and panels, with each device keeping its own layout.
- **Design**: **Tabs sit in up to two side panels**, **Dragging a tab moves it**, **Dragging a panel moves it to the other side**, **A tab shows in its own panel**, **Each panel opens on its own**, **P hides or shows every panel**, **The player keeps its minimum width**, **Narrow screens merge the panels**, **Each device keeps its own layout**, and **Escape is the browser's**, in `docs/design.md`.

#### Decisions

- Two panels show from 1,200 px of viewport width, with a mouse or a touch screen, since two 360 px panels, two handles, the 400 px player, and the page's padding need 1,168 px with a mouse and 1,184 px on a touch screen.
- From 800 to 1,199 px of viewport width the panels merge.
- Below 800 px of viewport width, or on a touch screen under 500 px tall, the merged panel is the full-screen overlay, as the one panel is today.
- The stage renders two panel frames, each holding its own tabs' pages, and a frame's side is its order on the stage, so swapping the panels moves no page.
- Merged and as the overlay, only the frame holding the shown tab shows, with a tab row listing every tab, so merging and splitting move no page either.
- Only a tab dragged to the other side moves its page to the other frame.
- The layout is one device store record, read field by field: each side's tabs in order, whether it's open, its shown tab, and its width, and the merged panel's side and width.
- The `panel.open`, `panel.tab`, and `panel.width` keys are no longer read.
- The first layout keeps today's tab order, with the panel closed.
- A tab a saved layout doesn't list joins the end of the right panel.
- The merged panel has its own side and width, so moving or resizing it leaves the two panels' sides and widths as they were.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Two panels | ⏳ Planned | The layout and its memory, two panel frames with their handles and player buttons, the merged panel, every caller of the one panel moved onto them, and Escape and the number-key shortcuts gone, with the first layout looking as today. |
| Dragging | ⏳ Planned | Dragging tab icons within a row and to the other side, dragging a panel by its grip to the other side, and dragging across the merged row's divider, by mouse and by touch. |

#### Two panels slice

**Scope**

- A panel layout module in `src/panel/` holds the layout and its rules as pure functions:
  - the mode for the viewport;
  - showing a tab, and opening and closing a panel;
  - reordering a side's tabs, moving a tab to the other side, swapping the panels' sides, and hiding a panel left without tabs;
  - the widths.
- The panel host (`src/panel/panelHost.ts`) keeps the layout on the device, and shows, hides, and measures the two frames from it, in place of one panel's state.
- The host's async leave goes: the tab hooks' `leave`, `leaveShown`, and the `leaving` guard become a plain hide, since every tab's `leave` returns `true` (`src/state/appServices.ts`).
- Two panel frames, each with its tab row, its Close, and a resize handle on its player-facing edge (`src/ui/Panel.tsx`, `src/ui/Stage.tsx`, `src/styles.css`).
- While both panels show, a handle widens its panel until the player is at 400 px and then shrinks the other panel, down to 360 px, and both widths are remembered when the drag ends.
- When the window narrows, both shown widths shrink by the same share of their width above 360 px, and the remembered widths stay, so widening brings them back.
- The merged panel's tab row lists the left panel's tabs, a thin divider, and the right panel's tabs, each in its order. The divider's look is tried in the app.
- A player button for each panel that has tabs (`src/ui/Player.tsx`):
  - the right panel's where the panel button sits now;
  - the left panel's at the top left, right of the bell, with the `left_panel_open` and `left_panel_close` icons;
  - in merged and overlay modes, one button on the merged panel's side.
- Each button's unsaved-changes dot covers its own panel's tabs (`src/state/appServices.ts`).
- These callers keep working by **A tab shows in its own panel**:
  - every `showTab` caller and `closeIfOverlay`;
  - the Settings tab's shortcut list, which checks that Settings shows;
  - the profile picker closing for the overlay;
  - T, S, and P (`src/keyboard/shortcuts.ts`).
- Auto-Pause's Always pauses while any panel is open, and Responsive while the overlay covers the player (`src/playback/autoPause.ts`).
- Show layout measurements shows each panel's width and the mode (`src/ui/LayoutMeasurements.tsx`).
- The app handles no Escape, as **Escape is the browser's** says:
  - The stage's Escape goes: ending a selection, closing the panel, and leaving pseudo-fullscreen (`src/ui/Stage.tsx`).
  - The Escape of the context menu (`src/ui/Menu.tsx`), the color picker (`src/ui/ColorPicker.tsx`), and `useLightDismiss` (`src/ui/LightDismiss.ts`) goes. `useLightDismiss` serves the profile picker, the bell's list, the rating's popover, the Selection actions menu, and the Log Viewer's filters.
  - The in-app dialogs' Escape goes (`src/ui/Dialog.tsx`), and they keep the browser's own Escape from closing them, while Android's back gesture still closes them.
- The number-key shortcuts that show each tab go, with their row in the shortcut list, and T, S, and P stay (`src/keyboard/shortcuts.ts`).
- Until the Dragging slice, a device keeps the first layout, and tests seed the others.
- `CONTEXT.md`, `README.md`, `docs/architecture.md`, and `docs/domain-inventory.md` describe the two panels, Escape, and the shortcuts, and `CHANGELOG.md`'s `[Unreleased]` has a line for the panels, one for Escape, and one for the number keys.

**Traps**

- The host has one open state, one tab, one mode, and one remembered width, kept under `panel.open`, `panel.tab`, and `panel.width` in the device store (`src/panel/panelHost.ts`, `src/state/deviceStore.ts`).
- One panel beside the player needs 24 px of page padding, the 360 px panel, a 12 px handle with a mouse or 20 px on a touch screen, and the 400 px player: 796 or 804 px against the 800 px breakpoint.
- The overlay is `position: fixed; inset: 0` on the panel (`src/styles.css`), so two panels in the overlay would stack.
- The tab pages are rendered once and shown by `hidden`, so switching tabs renders no page again (`src/ui/Panel.tsx`).
- The Library tab recreates its grid when its page remounts (`src/ui/LibraryOverlay.tsx`, `attachGrid` in `src/library/library.ts`), and its scroll position doesn't survive that (inferred).
- The resize handle's drag measures from the stage's right edge (`PanelHandle` in `src/ui/Panel.tsx`).
- The Tags tab follows the Library's selection live after Edit tags… on a selection (`src/tags/tagEditor.ts`), so it shows beside the Library as it changes.
- The Info tab loads only while it shows, so a selection that changes is summed up again only as the Info tab shows (`src/info/infoTab.ts`), and Selected files needs to load again when the selection changes while the Library and Info tabs show together.
- The panel button sits at `right: 168px`, and the bell holds `left: 12px` (`src/styles.css`).
- The panel button's dot covers the Filter, Tags, Randomization, and Settings tabs (`anyUnsaved` in `src/state/appServices.ts`).
- The bundled Material Symbols font is the whole variable font, so `left_panel_open` and `left_panel_close` are there (`scripts/sync-shared-icon.mjs`).
- The panel, its pages, its tabs, its Close, and its handle have single ids (`#panel`, `#panel-page-*`, `#panel-tab-*`, `#panel-close-btn`, `#panel-handle`), which Show layout measurements and about ten screen test files use, `test/screens/pageHarness.ts`'s helpers among them.
- `test/panelHost.test.ts` has 20 tests and `test/screens/panel.test.ts` 40, and about 14 and 20 of them pin the one panel (inferred).
- The page harness sets the viewport (`setViewport`), a touch pointer (`stubCoarsePointer`), which reaches only `matchMedia`, and the stylesheet (`useStylesheet`) (`test/screens/pageHarness.ts`).
- The Library grid measures its own container, not the panel's width, and its scrollbar sits in the Library tab's own right padding (`src/library/libraryGridController.ts`), so it works on either side (inferred).
- The number keys' bindings follow `PANEL_TABS`' order, and T and S open Tags and Settings (`src/keyboard/shortcuts.ts`).
- The page already leaves Escape to the browser as a shortcut key (`isShortcutPress` in `src/keyboard/shortcuts.ts`).
- The in-app dialog hears both Escape and the browser's `cancel` (`src/ui/Dialog.tsx`), and the color picker cancels its dialog's `cancel` after its own Escape (`src/ui/ColorPicker.tsx`).
- Escape and Android's back gesture both reach a dialog as its `cancel` event, which the page can cancel to keep the dialog open (https://developer.mozilla.org/en-US/docs/Web/API/HTMLDialogElement/cancel_event).
- Chromium can skip a dialog's `cancel` and close it anyway when no user activation came between the dialog opening and the close request (https://groups.google.com/a/chromium.org/g/blink-dev/c/jM5au7yYzHM/m/5SWuXPMdAgAJ), so keeping a dialog open on Escape needs checking in Firefox, Chrome, and Safari (inferred).
- On the iPad in landscape, 1,376 px wide, two panels share up to 912 px, so the player gets 472 px with both at 420 px and 592 px with both at 360 px, always under 600 px and narrow while both show (inferred, from the stylesheet's values).
- On the iPad in portrait, 1,032 px wide, the panels merge, at 360 to 588 px (inferred).
- The phone, 448 px wide in portrait, shows only the overlay in both orientations (inferred).
- The desktop's monitors are 2,560 × 1,440 and 1,920 × 1,080 (measured: their display modes).
- At 1,920 px the player gets 1,032 px beside two 420 px panels (inferred, at 100% scaling).

**Acceptance**

- The mode follows the viewport: two panels from 1,200 px, merged from 800 px, and the overlay below 800 px or on a touch screen under 500 px tall, in panel layout unit tests and panel screen tests.
- Showing a tab, reordering, moving a tab to the other side, swapping the sides, and hiding a panel left without tabs give the layouts **Tabs sit in up to two side panels** and **A tab shows in its own panel** describe, in panel layout unit tests.
- Both handles resize their panels within the player's minimum width, widening one shrinks the other, and a narrower window shrinks both and gives the remembered widths back when it widens, in panel layout unit tests and panel screen tests.
- Merged, the tab row lists the left panel's tabs, the divider, and the right panel's tabs, each side in its order, and widening the window brings both panels back as they were, in panel screen tests.
- Merging, splitting, and swapping keep each tab's page element, so no page remounts, in panel screen tests.
- The device remembers the layout across a reload, and a saved layout without a tab shows it at the end of the right panel, in panel host tests.
- Each panel's button opens and closes its own panel and shows while the panel has tabs, and its dot covers its own panel's tabs, in panel screen tests.
- A menu, a link, or a shortcut that shows a tab shows it in its own panel and leaves the other as it is, in panel and keyboard screen tests.
- P closes every open panel, and with none open opens every panel that has tabs, in keyboard screen tests.
- Auto-Pause's Always pauses while either panel is open, in Auto-Pause tests.
- Escape keeps an in-app dialog open, and a `cancel` without Escape, as Android's back gesture sends, still closes it, in dialog screen tests.
- Show layout measurements shows each panel's width, in layout measurements screen tests.
- `npm run verify` passes, and a spot check on the desktop, the iPad, and the phone shows the panel looking and working as before.

#### Dragging slice

**Scope**

- A drag controller in `src/ui/`, which admin's Edit Layout uses too, taken out of `track()` in `src/ui/Admin.tsx`: pointer capture, a start once the pointer moves past the start distance, a `pointercancel` that puts the dragged thing back, and swallowing the click that ends a drag.
- The drop geometry in `src/reorder/reorder.ts` takes either axis, and the tag categories' and presets' reordering use it as before.
- A tab icon drags by mouse and by touch, starting once the pointer moves, with no hold:
  - It follows the pointer, lifted above its panel once it leaves its row, and the icons it passes slide aside.
  - Dropped in its own row, it reorders the row, and dropped on the other panel's row, it moves there.
  - Dropped on a zone along the other side of the player while that side has no panel, it opens a panel there with it.
- Merged, a tab dragged across the divider moves to the other side's group.
- A thin grip, about 12 px tall, along each panel's top edge drags the panel to the other side of the player, swapping with a panel there, and merged it moves the merged panel. The grip's look is tried in the app.
- The tab rows and grips take `touch-action: none` and `-webkit-touch-callout: none`.
- With reduced motion, the icons jump to their places, with no slide.
- `CONTEXT.md`, `README.md`, `docs/architecture.md`, and `docs/domain-inventory.md` describe dragging, and `CHANGELOG.md`'s panels line says how the layout is dragged.

**Traps**

- The reordering geometry (`dropIndex`, `rowShifts`, `draggedRowTop`) works on vertical boxes (`RowBox` in `src/reorder/reorder.ts`).
- A reorder drag starts past `DRAG_START_DISTANCE`, 5 px (`src/reorder/reorder.ts`).
- Admin's `track()` (`src/ui/Admin.tsx`) is the app's one 2-D drag loop, private to admin.
- A touch lifts an admin card after `HOLD_TO_LIFT_MS`, 300 ms, which would beat WebUI Cleanup and Tooltips' 500 ms long-press tip on a tab.
- With six tabs and Close in a 360 px panel, the tab row has 8 px to spare: 358 px inside the border, less the padding, the 44 px tabs and Close, and the gaps (`src/styles.css`), so neither a grip nor a wide divider fits in the row.
- The tab row never scrolls, so `touch-action: none` on it takes nothing from the user.
- No drag in the app swallows the click after it.
- A tab is a button with `onClick`, so a mouse drag that ends on the tab it lifted would click it (inferred).
- A long press acts on no tab, since `LONG_PRESS_SKIPS` includes `button` (`src/ui/menuOpener.ts`), and the panel has no menu surface.
- The panel clips its contents (`overflow: hidden` on `.panel`), so a dragged icon has to lift out of it.
- A touch drag started on a tab row keeps its target across the player, so the player's touch gestures on `#media-container` can't fire (inferred).
- A mouse crossing the player shows its controls unless the drag captures the pointer (inferred).
- The iPad's system edge gestures can cancel a pointer mid-drag (inferred).
- happy-dom lays nothing out, so screen tests stub elements' boxes, as admin's tests do.
- Nothing in `src/` uses `elementFromPoint`, which the stubs couldn't answer.
- The library grid's tile animation uses the Web Animations API and `prefersReducedMotion` (`src/library/libraryGridController.ts`, `src/ui/reducedMotion.ts`).

**Acceptance**

- The drop geometry places a dragged item along either axis, in reorder unit tests.
- Dragging a tab icon by mouse and by touch reorders its row and moves it to the other panel, in panel screen tests with mouse and touch pointers.
- Dropping a tab on a side without a panel opens a panel there, and dragging out a panel's last tab hides that panel, in panel screen tests.
- Merged, dragging a tab across the divider moves it to the other side's group, in panel screen tests.
- A tap still switches tabs, and a drag doesn't click the tab it drops, in panel screen tests.
- A cancelled pointer puts the tab back, in panel screen tests.
- Dragging a panel's grip moves it to the other side, or swaps it with the panel there, and merged it moves the merged panel, in panel screen tests.
- Admin's Edit Layout moves cards as before on the shared controller, and the tag categories and presets reorder as before, in their existing tests.
- With reduced motion, nothing slides, in panel screen tests with reduced motion.
- Dragging feels smooth by mouse on the desktop and by touch on the iPad and the phone, and the grip and the divider look right, checked in the spot check.
- `npm run verify` passes, and a spot check in Firefox on the desktop, on the iPad in both orientations, and on the phone.

#### Release checks

- Manual: On the iPad, with the Library dragged to the left and Tags on the right, turning to portrait merges them into one panel, and turning back brings both back as they were.

#### Not included

- Animating the panels as they open and close, which is Animations.
- Long-press tips on the tab icons, which is WebUI Cleanup and Tooltips.
- The Info tab following a tile that's only selected or clicked for its menu.

### M14b2 - Genre and Creator Values

- **Status**: ⏳ Planned
- **Goal**: Genre and creator each hold several values, which the Filter tab filters the library by, with an include list and an exclude list for each, and which the Info tab edits as the Tags tab edits tags.
- **Design**: **Genre and creator hold several values**, **Genre and creator filter by include and exclude lists**, and **Genre and creator are edited as values**, in `docs/design.md`.

#### Decisions

- Core splits a field into its values and joins them back as **Genre and creator hold several values** says, and folds them with `LibraryCatalogStore.Fold`.
- The splitting and joining are locked to `shared/fixtures/metadata-values.json`, which the WebUI's splitting of typed values reads too.
- The filter's lists are `includedGenres`, `excludedGenres`, `includedCreators`, and `excludedCreators`, each a list of values matched ignoring case, as `selectedTags` and `excludedTags` are.
- Presets compare the four lists as sets ignoring case, as they compare tags.
- `GET /api/library/metadata-values?profileId=` answers `{ genres, creators }`: the values the profile's enabled sources hold, each once, in tag name order.
- A value's spelling is the one **Genre and creator hold several values** gives, and a tie between spellings goes to the ordinal-first.
- A metadata write's `metadata` adds and removes values with `addGenres`, `removeGenres`, `addCreators`, and `removeCreators`, each a list of values matched ignoring case, while `genre` and `creator` still set or clear the field whole.
- `POST /api/library/item-summary`'s details gain `genreValues` and `creatorValues`: each value the items hold, with how many of them hold it, as `POST /api/tag-editor/model` counts tags across items.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Filter server | ⏳ Planned | The values' rules with their shared fixture, each item's folded values in the next schema step, kept by every metadata write, the four lists in the filter, its SQL, and preset comparison, and a read of the values a profile's sources hold. |
| Filter contract | ⏳ Planned | The four lists in the FilterState schema and its parser, the values read's route, the generated WebUI types, and `docs/api.md`. |
| Filter WebUI | ⏳ Planned | Genre and Creator in the Filter tab with their include and exclude lists, presets matching them, the Filters line, the values kept current, and the Library reloading for a genre or creator change under them. |
| Editing server | ⏳ Planned | Adding and removing genre and creator values in a metadata write, keeping each item's other values, and the item summary's details counting each value across the items. |
| Editing contract | ⏳ Planned | The value lists in a metadata write, the value counts in the item summary's details, the generated WebUI types, and `docs/api.md`. |
| Editing WebUI | ⏳ Planned | Genre and Creator in the Info tab's editor as chips with Add and Remove, for one item and for a selection, with typing suggesting the values the library holds. |

#### Filter server slice

**Scope**

- `ItemMetadataValues` in `src/core/ReelRoulette.Core/Library/` splits, folds, and joins as Decisions says, with Core tests reading `shared/fixtures/metadata-values.json`.
- Two columns on `items`, `genre_value_folds` and `creator_value_folds`, as the catalog moves to the next schema version, with its own upgrade step from the version before that fills them from `genre` and `creator` (`LibraryCatalogStore.cs`):
  - each is null while its field holds no value;
  - otherwise it holds the field's folded values between semicolons, such as `;science fiction;horror;`.
- `SetItemsMetadata` and `InsertItem` set the columns in the same statement as the text (`LibraryCatalogSession.cs`).
- `FilterStateModel` gains `IncludedGenres`, `ExcludedGenres`, `IncludedCreators`, and `ExcludedCreators` (`FilteringContracts.cs`).
- `AppendFilter` keeps an item holding any value on a non-empty include list, and leaves out an item holding any value on an exclude list, by `instr` on the field's column (`LibraryCatalogListQuery.cs`).
- `FilterStateComparison` compares the four lists as sets ignoring case.
- `LibraryCatalogSession` reads the values the profile's enabled sources hold by reading `genre` and `creator` and splitting them, with each value's spelling as Decisions says, and `LibraryOperationsService` serves the read.

**Traps**

- The catalog was at schema version 14.
- A side table of values like `item_tags` measured worse than the columns in every case, on a synthetic 49,000-item catalog where every item held a genre and a creator (measured):
  - its upgrade took 1.3–1.4 s and grew the catalog by 30 MB (+43%), against 0.36 s and 4.9 MB for the columns;
  - its counts took 24–42 ms, against 16–21 ms;
  - a bulk genre write to 1,000 items took 77 ms, against 4–5 ms for the text alone.
- The tag filter's `+items.id IN (...)` keeps the page on the sort index, which checks each item, so a set of item ids gains nothing over checking a column (measured: its query plan).
- With the columns, a count took 12–21 ms against 11 ms with no filter, and the first page took under 1.1 ms for common values (measured).
- A combined filter matching 170 items took 32 ms for its first page, which walks most of the name index, as any selective filter does (measured).
- `instr` on a null column is null, so an exclude list needs `COALESCE`, or it leaves out every item without values (measured).
- A value can't hold a comma or semicolon, which split it, so a semicolon can delimit the column.
- `ALTER TABLE` adds the columns last, and the upgrade chain's tests compare an upgraded catalog's columns with a new one's (`LibraryCatalogMigrationTests`, `CatalogSeedTests.DescribeSchema`), so a new catalog lists them last too.
- `RequirementsBySchemaVersion`, `UpgradeSteps`, and `CatalogSeed`'s schema arms each need the next version, as schema 14's did.
- The step took 21 ms on a synthetic 49,000-item catalog with no genre or creator, and 278 ms with 40% holding a genre and 30% a creator (measured).
- `SetItemsMetadata` holds the only `UPDATE` of `genre` and `creator`, and `InsertItem` the only insert.
- No path changes an item's id, and catalog transfer and backups copy the whole file.
- Every filtered read goes through `LibraryCatalogListSql.BuildWhere`: the page, both counts, select-all, and random selection's candidates.
- Counts are cached by the catalog's revision, which every committed write raises.
- The tag lists aren't scoped to the profile's sources: the tag-editor model returns the whole catalog, and the WebUI drops what the profile hides (`ServerHostComposition.cs`, `tags/tagCatalog.ts`).
- Reading and splitting the values took 47–66 ms with every item holding them, and 28–35 ms with 40% holding a genre and 30% a creator; the same read from a side table joined to items took 425–506 ms (measured).
- `LibraryCatalogStore.Fold` doesn't trim.
- `preset-filter-equality.json` is shared with the WebUI's comparison, so its cases for the lists come with the Filter WebUI slice, and Core's comparison is tested on its own until then, as the year range's was.

**Acceptance**

- Splitting, folding, and joining follow the shared fixture, in Core tests of the values.
- A catalog at the version before opens and imports upgraded through the new step, with each item's columns filled from its genre and creator, in the upgrade chain's catalog upgrade tests.
- Writes to one item and to several, and a new item, keep the columns matching the text, in server tests of the writes.
- Include and exclude lists filter the list query, its counts, select-all, and random selection, matching values ignoring case, in server tests of the genre and creator filters.
- An item without the field matches no include list and stays through every exclude list, in server tests of the genre and creator filters.
- Preset comparison tells filters apart by the four lists, as sets ignoring case, in `FilterStateTests`.
- The values read lists each value of the profile's enabled sources once, in its spelling and in tag name order, in server tests of the read.
- `dotnet test ReelRoulette.sln` passes, and SystemChecks passes.

#### Filter contract slice

**Scope**

- `includedGenres`, `excludedGenres`, `includedCreators`, and `excludedCreators` in the FilterState schema, read by `LibraryListFilterParser` (`shared/api/openapi.yaml`, `LibraryListFilterParser.cs`).
- `GET /api/library/metadata-values` and its response, in OpenAPI and `ServerHostComposition.cs`.
- The generated WebUI types, from `npm run generate:contracts`.
- `docs/api.md` documents the lists beside the year filter, and the read beside the library's other reads.

**Traps**

- `OpenApiRouteContractTests.FilterStateSchema_NamesEveryFieldTheParserReads` matches the schema's fields to the parser's `(element, "name"` reads, in both directions, so the parser's lists land with this slice.
- The parser's `Strings` keeps non-blank strings without trimming (`LibraryListFilterParser.cs`).
- `npm run verify` fails while the generated types are stale.
- Source Access Policy lists every route that reads items, this read among them.

**Acceptance**

- OpenAPI and the generated WebUI types carry the four lists and the read, in contract tests.
- The parser reads the four lists, in `OpenApiRouteContractTests` and `FilterStateTests`' parser tests.
- The read answers a profile's values, checked against its schema, in route tests.
- `docs/api.md` documents them, checked by reading it.
- `npm run verify` and `dotnet test ReelRoulette.sln` pass.

#### Filter WebUI slice

**Scope**

- The four lists in the filter's model: their default, copy, writing, lenient reading, and preset comparison as sets ignoring case, with their cases in `preset-filter-equality.json` (`filter/filterStateModel.ts`).
- Genre and Creator sections in the Filter tab after Tags, each collapsible as a tag category is, with a field narrowing its chips (`filter/filterDialogModel.ts`, `ui/FilterDialog.tsx`):
  - every value the read returns shows as a chip with Include and Exclude buttons, as a tag chip has;
  - a chosen value the read doesn't return still shows, so it can be removed.
- The tag chips' toggle, which adds a value to one list, takes it off the other, and clears it on a second tap, works on any pair of lists, and the tags and both new sections use it.
- The values load when the Filter tab shows, and reload once for a burst of `itemMetadataChanged`, `resyncRequired`, source events, or a profile switch.
- The Library's Filters line counts included and excluded genres and creators, as it counts tags (`filter/filterSummaryModel.ts`).
- The Library reloads for a genre or creator change while a list of that field holds a value, with its cases in `library-tile-effect.json` (`library/libraryQuerySession.ts`).
- `CONTEXT.md`, `README.md`, `docs/architecture.md`, and `docs/domain-inventory.md` describe the filter, and `CHANGELOG.md`'s `[Unreleased]` has a line for it.

**Traps**

- The tag filter has no counts and no search, and nothing in the WebUI searches within a list or suggests values.
- A synthetic 49,000-item library held 3,000 creators, so a chip list without a narrowing field gets long (measured: the harness's values). The developer's own count is unknown.
- `toggleFilterTag` names `selectedTags` and `excludedTags` (`filter/filterDialogModel.ts`).
- A chosen tag the catalog no longer has shows in the last Uncategorized row (`filterTagCategories` in `filter/filterDialogModel.ts`).
- The Filter tab reloads its tags once per burst of `tagCatalogChanged`, source events, and `resyncRequired` (`filter/filterDialog.ts`).
- The year range added to `filterStateModel.ts`, `filterDialogModel.ts`, `filterDialog.ts`, `ui/FilterDialog.tsx`, `filterSummaryModel.ts`, `libraryQuerySession.ts`, `preset-filter-equality.json`, and `test/fixtures/filter-state-written.json`, and their tests.
- The Library's reload rule for `itemMetadataChanged`, `metadataChangeReloads`, records only whether the title and the year changed, and counts an item that isn't loaded as changed (`library/libraryQuerySession.ts`).
- Two Side Panels, built at the same time, changes the panel's ids and the page harness's helpers that the Filter screen tests use (inferred).

**Acceptance**

- The lists are written, read, and compared in preset matching as the shared fixture's cases say, in filter model tests and `presetFilterEquality.test.ts`.
- Include and Exclude on a genre or creator chip add, move, and clear it, in Filter screen tests.
- The narrowing field narrows the chips, and a chosen value the library no longer holds still shows, in Filter screen tests.
- Applying the filter sends the lists, in Filter screen tests.
- The values reload for a metadata change, a resync, and a profile switch, in Filter screen tests.
- The Filters line counts the lists, in filter summary tests.
- The Library reloads for a genre or creator change under a list and patches otherwise, in the reload rule's tests and `library-tile-effect.json`.
- The Genre and Creator sections look right beside Tags, checked in the spot check.
- `npm run verify` passes, and a spot check on the desktop, the iPad, and the phone.

#### Editing server slice

**Scope**

- `ItemMetadataUpdate` gains values to add to Genre and to Creator and values to remove from them, which it applies to each item's own field (`ItemMetadata.cs`, `ItemMetadataValues.cs`):
  - it removes every value matching one to remove, ignoring case;
  - it adds each value to add that the field doesn't hold, after the values it keeps, which stay in their order;
  - it joins the values as Decisions says, and clears the field when none is left;
  - an item whose values come out as they were keeps its text as it was, and counts as unchanged.
- `SetItemsMetadata` applies them to each item in its one write, setting the folded columns with the text, as the Filter server slice's writes do (`LibraryCatalogSession.cs`).
- `SummarizeItemsWithDetails` counts the items holding each genre and creator value, with each value in the spelling most of them use, and `LibraryOperationsService` answers the counts in the details.

**Traps**

- `SetItemsMetadata` already reads each named item's metadata in its write and applies the change to each item's own.
- A write publishes `itemMetadataChanged` only for the items it changed, and nothing when it changes none.
- A bulk write's `last.log` line names the fields it changes, never their values (`LibraryOperationsService.cs`).
- The summary reads its figures chunk by chunk with aggregates, and the tags' counts with a `GROUP BY`, so the values need each item's fields read and split.
- The Info tab reads the details for every selection it shows, so the values' cost lands on each of those reads (inferred).
- Select all can name every item the search and filters match, loaded or not, so the write and the summary can cover the whole library.
- Reading and splitting every item's values took 47–66 ms on a synthetic 49,000-item catalog where every item held them (measured).
- A bulk write of a text field to 1,000 items took 4–5 ms with the folded columns (measured).

**Acceptance**

- Adding and removing values keeps each item's other values in their order, matches values ignoring case, adds a value once, and clears a field left without values, in Core tests of the values.
- Writes to one item and to several add and remove values, keep the folded columns matching the text, and leave an item whose values come out as they were unchanged, publishing nothing for it, in server tests of the writes.
- The item summary's details count each value across the items, in its spelling, in server tests of the item summary.
- `dotnet test ReelRoulette.sln` passes, and SystemChecks passes.

#### Editing contract slice

**Scope**

- `addGenres`, `removeGenres`, `addCreators`, and `removeCreators` in `ItemMetadataEdit`, for `POST /api/metadata` and `POST /api/bulk/metadata`, in OpenAPI and the server's reading of them (`shared/api/openapi.yaml`, `ApiContracts.cs`, `ItemMetadataEdit.cs`).
- `genreValues` and `creatorValues` in `LibraryItemSummaryDetails`, in OpenAPI and `ApiContracts.cs`.
- The generated WebUI types, from `npm run generate:contracts`.
- `docs/api.md` documents the value lists beside the metadata writes, and the counts beside the item summary's other details.

**Traps**

- A field of the wrong kind refuses the whole write (`ItemMetadataEdit.cs`).
- The server needs no refusal for a write that names `genre` and adds or removes genres too, which the WebUI never sends.
- `npm run verify` fails while the generated types are stale.

**Acceptance**

- OpenAPI and the generated WebUI types carry the value lists and the counts, in contract tests.
- The writes add and remove values, and refuse a value list of the wrong kind, checked against their schemas, in route tests.
- The item summary answers the items' value counts, checked against its schema, in route tests.
- `docs/api.md` documents them, checked by reading it.
- `npm run verify` and `dotnet test ReelRoulette.sln` pass.

#### Editing WebUI slice

**Scope**

- The Info tab's editor shows Genre and Creator as chips, for one item and for a selection, from the item summary's value counts, read when it opens (`info/metadataEditor.ts`, `info/metadataEdit.ts`, `ui/MetadataFields.tsx`):
  - a value every edited item holds offers Remove, and one only some of them hold offers Add and Remove, as a tag chip does;
  - a press holds the change for Save, and a second press undoes it, as on a tag chip;
  - a field after the chips adds a value: typing suggests the values the profile's sources hold, from `GET /api/library/metadata-values`, and a comma or semicolon ends a value;
  - a typed value matching one the library holds, ignoring case, takes the library's spelling;
  - for a selection, X clears the field on every item, as the other fields' X does.
- Save sends the held adds and removes with the other fields it changes, and the orange dot and Save's state count them.
- The WebUI's splitting of typed values, with its tests reading `shared/fixtures/metadata-values.json`.
- `CONTEXT.md`, `README.md`, `docs/architecture.md`, and `docs/domain-inventory.md` describe the editing, and `CHANGELOG.md`'s `[Unreleased]` has a line for it.

**Traps**

- The tag chips' states across a selection, their Add and Remove, and held changes are in `tags/tagEditorModel.ts` (`chipState`, `tagCategoryRows`) and `ui/TagEditor.tsx`, and name tags.
- The editor for several items starts every field at Keep current and saves only the fields typed in or cleared, and the editor for one item saves only the fields changed, so a field another device changed meanwhile keeps that change (`info/metadataEdit.ts`).
- Nothing in the WebUI suggests values as the user types.
- A synthetic 49,000-item library held 3,000 creators, so suggestions narrow to what's typed (measured: the harness's values).
- Two Side Panels, built at the same time, changes the panel's ids and the page harness's helpers that the Info screen tests use (inferred).

**Acceptance**

- Splitting typed values follows the shared fixture, in WebUI tests of the values.
- The editor shows one item's values and a selection's, with Add and Remove as the counts say, in Info screen tests.
- Add, Remove, a second press, and a typed or suggested value hold and undo changes, and Save sends them, in metadata edit tests and Info screen tests.
- Typing suggests the library's values, a comma or semicolon ends a value, and a typed value takes a matching value's spelling, in Info screen tests.
- X clears the field on every item of a selection, in Info screen tests.
- The chips look right in the Info tab, checked in the spot check.
- `npm run verify` passes, and a spot check on the desktop, the iPad, and the phone.

#### Not included

- Counts in the Filter tab of the items holding each value.
- Renaming a value across the items that hold it.
- Moving existing genre and creator tags into the metadata.

### M14c - Movie Metadata from TMDB

- **Status**: ⏳ Planned
- **Goal**: Movies in a source marked as holding them take their metadata from TMDB, matched by the TMDB id in their paths, at each refresh and on demand, and every item gains an edition.
- **Depends on**: Genre and Creator Values, whose schema step comes before this one's and whose folded columns every metadata write keeps.
- **Design**: **Edition is metadata**, **A source can hold movies**, **Movies take their metadata from TMDB**, **TMDB's values win**, **A movie is fetched when it's new, renamed, or six months old**, **A failed fetch waits for the next refresh**, **The TMDB token is the server owner's own**, **TMDB is credited**, and **People stay tags**, in `docs/design.md`.

#### Decisions

- A movie is a video in a source whose contents are `movies`, with `{tmdb-N}` in its file name or its own folder's name, and its edition is the `{edition-X}` in its file name, as **A source can hold movies** says.
- The catalog moves to the next schema version, with its own upgrade step from the version before, which adds:
  - `items.edition`, the seventh metadata field;
  - `items.tmdb_id`, the TMDB id the item's metadata was last fetched for, null until then;
  - `items.tmdb_fetched_utc`, when that fetch was;
  - `items.tmdb_poster_path`, the movie's `poster_path` from that fetch, which TMDB Movie Posters uses;
  - `sources.contents`, `any` or `movies`, `any` by default.
- `tmdb_id`, `tmdb_fetched_utc`, and `tmdb_poster_path` stay out of the contract, since only the server reads them.
- The source's Holds choice is `contents` in the contract, `any` or `movies`.
- One request fetches a movie: `GET https://api.themoviedb.org/3/movie/{id}?append_to_response=credits&language=en-US`, with the token as `Authorization: Bearer`, never in a URL.
- A fetch maps TMDB's answer to the seven fields:
  - Title from `title`, and Year from `release_date`'s year, or none when it isn't a `YYYY-MM-DD` date;
  - Genre from `genres[].name`, and Creator from the names of `credits.crew` entries whose `job` is `Director`, each once ignoring case, in TMDB's order, joined with ", " as **Genre and creator hold several values** joins them, with a comma or semicolon inside a name made a space;
  - Album or series from `belongs_to_collection.name`, Comment from `overview`, and Edition from the path;
  - a field TMDB leaves null, missing, or blank is cleared.
- A refresh fetches a movie whose `tmdb_id` is null, whose path names another id than its `tmdb_id` or another edition than its Edition, or whose `tmdb_fetched_utc` is more than six months old.
- One fetcher serves the refresh stage and Fetch from TMDB, sending one request at a time between them, so the two never double the request rate or write one movie twice at once.
- Each fetched movie is one write of its seven fields and its TMDB columns, which keeps the title's fold, the name sort key, and the folded genre and creator columns as `SetItemsMetadata` does, and publishes `itemMetadataChanged` when its fields changed, from the refresh stage too.
- Problems that stop fetching leave the rest for the next refresh:
  - no token;
  - the token refused (401);
  - TMDB unreachable: no connection, a 15-second timeout, or three 5xx answers in a row;
  - rate limited: a 429 three times for one movie, each after a 10-second wait.
- A movie TMDB doesn't find (404), or another failure for one movie, counts as failed, and fetching goes on.
- Nothing about a failed fetch is stored: the next refresh tries the movie again.
- The token lives in a `tmdb` section of `core-settings.json` and is never returned: `GET /control/tmdb-settings` answers whether one is set, and `POST /control/tmdb-settings` sets or clears it.
- TMDB work writes counts, status codes, exception types, and elapsed times to `last.log`, never the token, a URL, an item's or a movie's id, or a title.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Storage server | ⏳ Planned | The schema step, Edition through Core's metadata, writes, reads, and summary, and the source's contents, which restart the refresh when they change. |
| Storage contract | ⏳ Planned | Edition and the source's contents in OpenAPI and the server's reading of them, the generated WebUI types, and `docs/api.md`. |
| Storage WebUI | ⏳ Planned | Edition in the Info tab's rows, a selection's summary, and the editor, and the Holds choice in admin's Sources card. |
| TMDB server | ⏳ Planned | Matching movies by their paths, the TMDB client, the mapping, the refresh stage, the token's storage and check, the on-demand fetch, the item summary's count of items in sources of movies, and their `last.log` lines. |
| TMDB contract | ⏳ Planned | The stage in the refresh status, the token's routes, the fetch route, the item summary's count, the generated WebUI types, and `docs/api.md`. |
| TMDB WebUI | ⏳ Planned | Admin's TMDB card with the token and TMDB's credit, the stage in the refresh's progress and summary, and Fetch from TMDB in the library's and the player's menus. |

#### Storage server slice

**Scope**

- The schema step adds the columns Decisions lists, and a new catalog has them too (`LibraryCatalogStore.cs`).
- `ItemMetadata` gains `Edition`, and `ItemMetadataFields` gains `Edition`, which `All` includes (`ItemMetadata.cs`).
- `SetItemsMetadata` and `InsertItem` write the edition, item reads carry it once set, and the item summary's details give it as one shared value or Mixed, as they give the album (`LibraryCatalogSession.cs`).
- `SourceContents` beside `SourceMediaTypes` checks and names the source's contents, and the session's source reads and writes carry them (`src/core/ReelRoulette.Core/Library/`, `LibraryCatalogSession.cs`).
- `LibrarySourceService` takes the contents when a source is added or updated, logs a change to them with the source's id and the new value, and starts a refresh, or restarts a running one, as a change to the media types does (`LibrarySourceService.cs`).

**Traps**

- The catalog was at schema version 14, and Genre and Creator Values takes the next version.
- `RequirementsBySchemaVersion`, `UpgradeSteps`, and `CatalogSeed`'s schema arms each need the next version, as schema 14's did, and `WriteEmptyDatabase` writes a new catalog's tables apart from the steps.
- `ALTER TABLE` adds the columns last, and the upgrade chain's tests compare an upgraded catalog's columns with a new one's (`LibraryCatalogMigrationTests`, `CatalogSeedTests.DescribeSchema`), so a new catalog lists them last too.
- `SchemaRequirements` checks only tables and item columns, so `sources.contents` isn't checked as a catalog opens, as `media_types` wasn't.
- Adding a column with a null default rewrites no rows (inferred).
- Schema 14's step, with its indexes, took about 150 ms on a copy of the developer's 49,319-item catalog (measured).
- `SetItemsMetadata` holds the only `UPDATE` of the metadata columns, and `InsertItem` the only insert.
- The item summary reads each text field with `MIN`, `MAX`, and `COUNT` to tell one shared value from Mixed.
- A source's columns are read by four queries, among them `ReadRefreshSources`, `ReadSources`, and `BuildSourceStats`, and written by `InsertSource` and `UpdateSource`.
- `LibrarySourceService.Update` tells a change by record equality, and a change to the media types calls `RestartForSourceChange`.
- Letting each source take videos only, photos only, or both changed 41 files, +1,043/−284 lines, end to end, the closest model for the source's contents.

**Acceptance**

- A catalog at the version before opens and imports upgraded through the new step, with every source's contents `any` and every item's new columns null, in the upgrade chain's catalog upgrade tests.
- Writes to one item and to several set and clear the edition, and keep it when they don't name it, in server tests of the writes.
- Item reads carry the edition once set, and the item summary's details give a shared edition or Mixed, in server tests of the reads and the item summary.
- Adding and updating a source keeps its contents, and a change to them starts a refresh, in source service tests.
- `dotnet test ReelRoulette.sln` passes, and SystemChecks passes.

#### Storage contract slice

**Scope**

- `edition` in `ItemMetadata`, in `ItemMetadataEdit` for `POST /api/metadata` and `POST /api/bulk/metadata`, in the item reads, in the item summary's details, and in `itemMetadataChanged`'s payload, in OpenAPI and the server's reading and mapping of them (`shared/api/openapi.yaml`, `ApiContracts.cs`, `ItemMetadataEdit.cs`, `ApiContractMapper.cs`).
- `contents` in `SourceResponse`, `SourceStatsResponse`, `AddSourceRequest`, and `UpdateSourceRequest`, refused with **400** and a sentence when missing or unknown, as `mediaTypes` is (`LibrarySourceService.cs`).
- The WebUI's source requests send each source's contents as they are, until the Storage WebUI slice offers the choice (`admin/admin.ts`).
- The generated WebUI types, from `npm run generate:contracts`.
- `docs/api.md` documents the edition beside the other metadata fields, and the contents beside the media types.

**Traps**

- A field of the wrong kind refuses the whole metadata write (`ItemMetadataEdit.cs`).
- The album appears in nine places in `openapi.yaml`, a guide to where the edition goes.
- A missing or unknown `mediaTypes` is refused with "mediaTypes must be all, videos, or photos" (`LibrarySourceService.cs`).
- `npm run verify` fails while the generated types are stale.

**Acceptance**

- OpenAPI and the generated WebUI types carry the edition and the contents, in contract tests.
- The metadata writes set the edition and refuse one of the wrong kind, and the item reads, the item summary, and `itemMetadataChanged` carry it, checked against their schemas, in route tests.
- The source routes take and answer the contents, and refuse missing or unknown ones with their sentence, in source route tests.
- `docs/api.md` documents them, checked by reading it.
- `npm run verify` and `dotnet test ReelRoulette.sln` pass.

#### Storage WebUI slice

**Scope**

- Edition joins the metadata fields after Album or series, as a first pass for the spot check (`library/itemMetadata.ts`):
  - one item's rows in the Info tab show it while it's set, and a selection's rows show it shared or Mixed (`info/infoModel.ts`);
  - the editor gives it a field like the others, Keep current and X included, for one item and for a selection (`ui/MetadataFields.tsx`, `info/metadataEdit.ts`);
  - the Library's tiles take an edition change without reloading, since it moves no tile (`library/libraryQuerySession.ts`).
- Admin's Sources card and its add and edit dialogs offer Holds, Any files or Movies, beside Media types, saved with them (`ui/AdminCards.tsx`, `admin/admin.ts`, `admin/adminModel.ts`).
- `CONTEXT.md`, `README.md`, `docs/architecture.md`, and `docs/domain-inventory.md` describe the edition and the Holds choice, and `CHANGELOG.md`'s `[Unreleased]` has a line for the edition.

**Traps**

- The WebUI's metadata fields are one table, `METADATA_FIELDS`, in the order the Info tab shows them (`library/itemMetadata.ts`).
- The Library's reload rule for `itemMetadataChanged`, `metadataChangeReloads`, records only whether the title and the year changed, with its cases in `library-tile-effect.json` (`library/libraryQuerySession.ts`).
- The editor for several items starts every field at Keep current and saves only the fields typed in or cleared (`info/metadataEdit.ts`).
- The media types choice is `MediaTypeSelect`, in the Sources card's add form and in `EditSourceDialog` (`ui/AdminCards.tsx`).

**Acceptance**

- The Info tab shows one item's edition, and a selection's shared edition or Mixed, in Info screen tests.
- The editor sets, clears, and keeps the edition for one item and for a selection, in metadata edit tests and Info screen tests.
- Tiles take an edition change without reloading, in the reload rule's tests and `library-tile-effect.json`.
- Admin's Sources card adds and edits a source's Holds, in admin screen tests.
- Edition and Holds look right beside the fields around them, checked in the spot check.
- `npm run verify` passes, and a spot check on the desktop, the iPad, and the phone.

#### TMDB server slice

**Scope**

- `TmdbMoviePath` in `src/core/ReelRoulette.Core/Library/` finds a path's TMDB id in its file name or its own folder's name, and its edition in its file name, with `/` and `\` alike.
- A TMDB client in the server, registered with `AddHttpClient`, sends the token as `Authorization: Bearer`, a user agent naming ReelRoulette and its version, a 15-second timeout, and the caller's cancellation token on every request (`src/core/ReelRoulette.Server/Services/`).
- The mapping from TMDB's answer to the seven fields, as Decisions says.
- The `tmdbMetadata` stage, after `nameSortKeys` and before `fingerprintScan` (`RefreshPipelineService.cs`):
  - it reads each video of a source of movies with its path, its edition, and its TMDB columns, by a query of its own (`LibraryCatalogSession.cs`);
  - it fetches the movies Decisions says, one at a time, through the one fetcher;
  - it counts the movies processed of its total, changed, and failed, as the fingerprint stage counts, and flags each problem that stops it, as the duration stage flags a missing ffprobe;
  - with no source of movies, it completes at once.
- Each fetch writes the movie's seven fields and its TMDB columns in one commit, and publishes `itemMetadataChanged` when its fields changed.
- The token's `tmdb` section in `core-settings.json`, and its check with `GET /3/authentication` as it's saved: a token TMDB refuses isn't saved, and one saved while TMDB can't be reached is saved unchecked, which the answer says (`CoreSettingsService.cs`).
- The fetch on demand, in `LibraryOperationsService`, fetches every movie among the items named, whatever its fetch state, skips the other items, and answers how many movies it fetched, changed, and failed, and any problem that stopped it.
- The item summary counts the items named that are in sources of movies (`LibraryCatalogSession.cs`, `LibraryOperationsService.cs`).
- `last.log` lines, as Decisions says:
  - the fetch on demand's `TMDB fetch count= fetched= changed= failed= elapsedMs=`;
  - a warning for each problem that stops fetching, with an unreachable TMDB's exception type and code through `ServerLogError`;
  - the token saved or cleared, without it.

**Traps**

- The developer's one source of movies holds 145 videos, on a copy of the developer's catalog (measured):
  - 138 are movies, with `{tmdb-N}` in their own folder's name and never in a file name, and `{edition-…}` and `{imdb-tt…}` in their file names;
  - 7 are extras in a subfolder of one movie's folder, with the tag only on the folder above and neither of the others.
- No two movie files share a TMDB id, and no other source's items carry `{tmdb-N}` (measured).
- The 10 editions are up to 15 characters long, and none holds a comma or semicolon (measured).
- No product code uses `HttpClient`: Velopack's update check, through its own client, is the server's only outgoing HTTP.
- An exception that escapes a stage fails the whole run, so the stage catches each request's failure.
- Refresh stages publish no item events: the WebUI reloads the Library once a run finishes (`events/refreshStatusProjection.ts`, `state/serverConnection.ts`).
- `ReadRefreshItems` reads no paths or metadata.
- The refresh's writes take its `_catalogWriteLock` and `LibraryOperationsService`'s take its `_lock`, so the one fetcher, not those locks, keeps a stage's write and an on-demand write of one movie apart (inferred).
- `SetItemsMetadata` sets `title_fold` and `name_sort_key` with the title, and, from Genre and Creator Values on, the folded genre and creator columns with their text.
- `ServerStateService.MaxEventItems` turns an event of more than 1,000 items into `resyncRequired`.
- `ServerLogProvider` takes only warnings and errors from loggers outside the app, as message templates, so .NET's own HTTP logging can't write a URL to `last.log`, while the app's own lines are written formatted.
- `core-settings.json` and its backups take the process's default file mode, as for the control token (inferred: 0644 on Linux).
- A settings section `HasMissingTopLevelSettingsSectionsOrFields` doesn't list makes the server rewrite the file at every start (inferred).
- TMDB's docs mark no field nullable, and don't say what a movie without a collection, a release date, or an overview answers ([movie details](https://developer.themoviedb.org/reference/movie-details)).
- TMDB's crew entries have no `order` field, and their order isn't stated ([movie credits](https://developer.themoviedb.org/reference/movie-credits)).
- TMDB's limit sits "somewhere in the 40 requests per second range" and may change, and no `Retry-After` is documented ([rate limiting](https://developer.themoviedb.org/docs/rate-limiting)).
- TMDB answers 401 code 7 for an invalid token, 404 codes 6 and 34 for an unknown id, 429 code 25 over its limit, and 502, 503, or 504 when its servers fail ([errors](https://developer.themoviedb.org/docs/errors)).
- `GET /3/authentication` answers 200 for a valid token and 401 for an invalid one ([validate key](https://developer.themoviedb.org/reference/authentication-validate-key)).
- The API Read Access Token works as `Bearer` on v3 routes ([authentication](https://developer.themoviedb.org/docs/authentication-application)).
- At 0.2 to 0.5 s a request, the developer's 138 movies take 30 to 70 s to fetch (inferred).
- Tests reach no network, so the client takes a stub HTTP handler.
- CI runs on Windows, so the path matching's tests take `\` too.

**Acceptance**

- A path's TMDB id is found in its file name or its own folder's name and nowhere else, and its edition in its file name, with either separator, in Core tests of the matching.
- TMDB's answers map to the seven fields as Decisions says, clearing what TMDB leaves empty, in tests of the mapping.
- A refresh fetches a movie never fetched, one renamed to another id or edition, and one fetched more than six months ago, and leaves the other movies and every other item alone, in refresh pipeline tests with a stub TMDB.
- A movie TMDB doesn't find counts as failed and the stage goes on, while no token, a refused token, an unreachable TMDB, and repeated 429s each stop the stage with its flag and fail no run, in refresh pipeline tests with a stub TMDB.
- Cancelling a run stops its fetching and keeps the movies already written, in refresh pipeline tests.
- A fetch keeps the name sort key and the folded genre and creator columns, and publishes `itemMetadataChanged` only for a changed movie, in server tests of the fetch.
- The fetch on demand fetches the movies named whatever their state, and skips other items, in server tests of the fetch.
- Saving a token TMDB refuses keeps the one before, the token is never returned, and no `last.log` line holds the token, a URL, an id, or a title, in settings and logging tests.
- `dotnet test ReelRoulette.sln` passes, and SystemChecks passes.

#### TMDB contract slice

**Scope**

- `tmdbMetadata` in the refresh status: the `currentStage` enum, `RefreshStages`, and the stage's own schema with its counts and its flags, in OpenAPI and `ApiContracts.cs`.
- `GET /control/tmdb-settings`, answering whether a token is set, and `POST /control/tmdb-settings`, setting or clearing it and answering whether TMDB refused it or couldn't check it, in OpenAPI and `ServerHostComposition.cs`.
- `POST /api/library/tmdb-fetch` with `{ itemIds, clientId }`, answering the fetch's counts and any problem that stopped it, in OpenAPI and `ServerHostComposition.cs`.
- The count of items in sources of movies in `LibraryItemSummaryResponse`.
- The generated WebUI types, from `npm run generate:contracts`, with the stage's label in `REFRESH_STAGE_LABELS`, which the typecheck requires (`events/refreshStatusProjection.ts`).
- `docs/api.md` documents the stage beside the other stages, the token's routes beside the control settings, and the fetch beside the bulk actions.

**Traps**

- `OpenApiRouteContractTests.Spec_ListsEveryMappedApiAndControlRoute` matches every mapped route to `openapi.yaml`, both ways.
- A stage's id is in `RefreshPipelineService`'s constants, its `StageOf`, and `CloneStatus`, and the stages are listed in tests by `RefreshPipelineServiceTests` (the order, `StageNamed`, and the schema check), `src/test/refreshStatus.ts`, and `eventsHelpers.test.ts`.
- `SettingsUpdateRequest_NamesEverySnapshotField_AndRequiresNone` pairs each settings snapshot with its update, which a token that's never returned doesn't fit, so the token has routes of its own.
- `/control` routes take the control plane's check, which accepts this machine, a control session, or the control token.
- Every settings read returns its secrets in plain text today, which Auth Cutover for API and Admin ends for the others.
- `npm run verify` fails while the generated types are stale.
- Source Access Policy lists every route that reads items, the fetch among them.

**Acceptance**

- OpenAPI and the generated WebUI types carry the stage, the routes, and the item summary's count, in contract tests.
- The refresh status carries the stage, checked against its schema, in refresh pipeline tests.
- The token's routes set, clear, and never return the token, and the fetch route answers its counts, checked against their schemas, in route tests.
- `docs/api.md` documents them, checked by reading it.
- `npm run verify` and `dotnet test ReelRoulette.sln` pass.

#### TMDB WebUI slice

**Scope**

- A TMDB card in admin, after Sources (`ui/AdminCards.tsx`, `admin/admin.ts`, `admin/adminModel.ts`):
  - a password field for the API Read Access Token, with Save and Clear;
  - whether a token is set, never the token, and a refused token's failure in plain words;
  - TMDB's approved logo, unmodified and less prominent than ReelRoulette's own, its notice, and a link to TMDB, as **TMDB is credited** says.
- Downloading TMDB's logo into the repo waits for the developer's approval.
- The stage's label, "Fetching movie metadata", and its progress line, such as "Fetching movie metadata (24%) · 12 of 50 movies" (`events/refreshStatusProjection.ts`).
- The refresh summary's parts for the stage: a change, such as "3 movies updated from TMDB", and problems, such as "2 movies not found on TMDB", "No TMDB token", "TMDB refused the token", "TMDB couldn't be reached", and "TMDB limited requests".
- Fetch from TMDB in the library's tile menu, Selection actions, and the player's menu, offered only when the items include one in a source of movies (`library/bulkActions.ts`, `playback/playingItemMenus.ts`):
  - for one item, by its source's contents;
  - for a selection, by its loaded tiles' sources, or by the item summary's count when it holds items not loaded;
  - it pops up how many movies it fetched, or its failure in plain words.
- `CONTEXT.md`, `README.md`, `docs/architecture.md`, and `docs/domain-inventory.md` describe fetching movie metadata, and `CHANGELOG.md`'s `[Unreleased]` has a line for it.

**Traps**

- Every bulk action posts `{ itemIds, clientId }`, and select all fills the selection with ids through `/api/library/query-ids` (`library/bulkActions.ts`, `library/library.ts`).
- The menu reads the item summary only when the selection holds items that aren't loaded, and its loaded tiles otherwise (`library/library.ts`).
- Each stage's words are in `REFRESH_STAGE_LABELS`, `refreshProgressLine`, and `refreshSummaryParts`, and an automatic refresh whose summary names no change goes only to the bell's list (`events/refreshStatusProjection.ts`).
- The control token's card already has a password field (`ControlCard` in `ui/AdminCards.tsx`).
- TMDB's terms ask for its logo, less prominent than the app's own, unmodified, and linking to TMDB, and its FAQ puts the notice in an About or Credits section, which ReelRoulette doesn't have ([API terms](https://www.themoviedb.org/api-terms-of-use), [logos and attribution](https://www.themoviedb.org/about/logos-attribution), [FAQ](https://developer.themoviedb.org/docs/faq)).
- Failures users see are worded with `requestFailure` and the helpers beside it (`api/serverRequest.ts`).

**Acceptance**

- The TMDB card saves and clears the token, shows whether one is set without showing it, and shows a refused token's failure, in admin screen tests.
- The card shows TMDB's notice and its link, in admin screen tests.
- The stage's progress line and the summary's parts read as Scope says, in refresh status projection tests.
- Fetch from TMDB shows only for items that include one in a source of movies, posts their ids, and pops up its counts or its failure, in library and player screen tests.
- The TMDB card, with its logo, looks right among admin's cards, checked in the spot check.
- `npm run verify` passes, and a spot check on the desktop, the iPad, and the phone: a refresh fills the movies' titles, and Fetch from TMDB fills one movie's.

#### Release checks

- Manual: With the developer's own token, a refresh fills a newly added movie's metadata from TMDB.

#### Not included

- Movie posters as thumbnails, which is TMDB Movie Posters.
- TV shows, which is TV Show Metadata from TMDB.
- Filtering and sorting by edition.
- Matching a movie by its `{imdb-tt…}` id, since every movie carries `{tmdb-N}`.

### M14d - TMDB Movie Posters

- **Status**: ⏳ Planned
- **Goal**: A movie's thumbnail is its TMDB poster instead of a frame of the video.
- **Depends on**: Movie Metadata from TMDB, whose fetch keeps each movie's poster path.
- **Design**: **A movie's thumbnail is its poster**, in `docs/design.md`.

#### Open questions

- The poster's size, from TMDB's `w92` to `w780` and `original`, beside the 480 px long edge thumbnails have today.
- Whether the Info tab shows the poster too.

#### Scope

- The thumbnail stage makes a movie's thumbnail from its poster, downloaded from `https://image.tmdb.org/t/p/{size}{poster_path}`, rather than from a frame of the video (`RefreshPipelineService.cs`).
- A movie TMDB has no poster for keeps a frame of the video.
- Each fetch of a movie, the six-monthly one included, makes its thumbnail again at the next thumbnail stage, so a poster is kept no longer than the movie's data.
- A poster thumbnail's width and height are the poster's, so its tile shows it upright.
- It needs no catalog step, since Movie Metadata from TMDB's step keeps each movie's poster path.
- `CONTEXT.md`, `docs/architecture.md`, and `docs/domain-inventory.md` describe posters, and `CHANGELOG.md`'s `[Unreleased]` has a line for them.

#### Traps

- Thumbnails are made one at a time, as the last stage of a refresh, and only when one is missing or its source's revision changed (`RefreshPipelineService.cs`), so a poster needs its own reason to replace a frame.
- A thumbnail's `thumbnailVersion` comes from its file's write time and length, and the WebUI puts it in the thumbnail's URL, so browsers fetch a replaced thumbnail without further work.
- TMDB's terms forbid caching anything from TMDB, images included, for longer than six months ([API terms](https://www.themoviedb.org/api-terms-of-use)).
- TMDB's image docs build a URL from a base, a size, and the file path, and say nothing of rate limits for images ([image basics](https://developer.themoviedb.org/docs/image-basics)).
- Portrait thumbnails already show in the grid, as portrait photos' do (inferred).
- A first run downloads one poster for each of the developer's 138 movies (measured: the movie count).
- Sharper Thumbnails and Failed Thumbnail Memory change the thumbnail stage later.

#### Acceptance

- A movie with a poster gets it as its thumbnail at the poster's size, and one without keeps a frame, in thumbnail stage tests with a stub image answer.
- A fetch of a movie makes its thumbnail again, in thumbnail stage tests.
- `dotnet test ReelRoulette.sln` passes, and a spot check of the Library's movies on the desktop, the iPad, and the phone.

## v0.17.0 — Playback Sessions

Let the server choose direct, remux, or transcode playback per session, and keep playback history and stream health with it.

### M15a - Playback Session Contracts

- **Status**: ⏳ Planned
- **Goal**: Establish contract-first playback-session APIs.

#### Scope

- Defines OpenAPI contracts for playback-session create and read and the stream URL.
- The session-create request can say that direct playback of the item failed in this browser.
- The WebUI types are regenerated.

#### Acceptance

- OpenAPI includes the playback-session surfaces and validates, in contract tests.
- The session-create request's field saying direct playback failed is in OpenAPI, in contract tests.
- Generated WebUI types match OpenAPI, and `npm run verify:contracts` passes.

#### Not included

- Checking each stream session against the user's sources once accounts exist, which is Per-User Source Permissions.

### M15b1 - Server Playback Decision Engine

- **Status**: ⏳ Planned
- **Goal**: Make the server the only place that chooses direct, remux, or transcode playback.

#### Scope

- A playback-session decision service that decides from media probe metadata and client capability hints.
- Probe results are cached by file path and modification time to avoid repeated `ffprobe` runs.
- Decision output: playback mode (`direct`, `remux`, `transcode`), delivery type (`progressive` or `hls-fmp4`), and a reason for troubleshooting.
- A session request that says direct playback failed decides `transcode`, never `remux`, whatever the probe metadata and client hints say, since a file the browser rejected has a container like one it plays.
- A decision is made for its request alone: nothing remembers that a file failed direct playback, so each play of it tries direct playback again before its transcode, which costs under a second.
- Each decision is logged through the structured log API (component, operation, mode, reason), without file names or paths.

#### Traps

- A YouTube VP9 MP4 that Safari on the iPad rejects and one it plays have the same codec string, a byte-identical `vpcC` box, and matching sample tables, and both decode without errors in ffmpeg and libvpx (measured), so probe metadata can't tell which files a browser will reject.
- On iOS and iPadOS, WebKit plays VP9 only through a hardware decoder, with no software fallback, so the iPad's capability hints will say it plays VP9 in MP4 (inferred).
- Safari on the iPad rejects such a file 0.15–0.7 s after its play starts (measured).

#### Acceptance

- The server chooses `direct`, `remux`, or `transcode` for each session request, and the same inputs give the same decision, in decision tests over a fixture of probe results and client hints.
- A request that says direct playback failed decides `transcode` for a file that would otherwise play directly, in decision tests over the same fixture.
- Session responses include the delivery type and a reason, in decision tests over the same fixture.
- Each decision appears in `last.log` as a structured entry without file names or paths.
- A probe result is reused for an unchanged file and probed again for a changed one, in probe-cache tests for unchanged and changed files.

#### Not included

- Remembering per file or browser that direct playback failed.

### M15b2 - Resume Position and Session Continuity

- **Status**: ⏳ Planned
- **Goal**: The server remembers playback position for the WebUI on every device and counts only plays that start.

#### Scope

- A server-owned resume-position contract and storage, with throttled writes and clear completion and reset rules.
- Resume-position query and clear APIs.
- Resume settings (on or off, threshold windows, retention) through server settings.
- Loop iterations do not count as plays and do not create resume points.
- A play counts only once its media starts: the WebUI records it through `POST /api/record-playback` once the video first fires `playing` or the photo loads, so a file that fails to load isn't counted.
- No playback start request records a play, so their `recordPlayback` option goes.
- Don't record plays in this profile keeps working: while it is on, the WebUI posts no `POST /api/record-playback`.
- Resume positions are kept per server, shared by every device, until accounts exist.

#### Traps

- `POST /api/play/{itemId}` records a play before the browser loads anything, for a library play and a history step.
- A random pick records its play through `POST /api/record-playback` as its attempt starts (`beginAttempt` in `src/playback/player.ts`).
- Apart from Don't record plays in this profile, only the recovery of a video that had played and the recheck after a `404` send `recordPlayback: false`.
- Don't record plays in this profile skips `POST /api/record-playback` for a random pick and sends `recordPlayback: false` for a library play and a history step, so with every play recorded through `POST /api/record-playback`, its one check moves there.
- A file Safari rejected at load still counted a play: one file's only recorded play was its failed attempt (measured).

#### Acceptance

- Resume position survives reconnects and restarts through server state, in server tests for recording.
- The WebUI resumes from the server's position on every device, in client tests for resume.
- Clearing a resume position works and is visible on every device, in server tests for clearing.
- Resume settings are stored and enforced by the server, and documented, checked by reading the docs.
- A video or photo that fails before it plays or shows records no play, and one that plays or shows records one, in WebUI tests of play recording for a library play, a history step, and a random pick.
- No playback start request records a play, in server tests of the start routes.
- With Don't record plays in this profile on, a library play, a history step, and a random pick record no play, in WebUI tests of play recording.
- Loop iterations record no play and create no resume point, in server tests for the loop rule.

#### Not included

- Deciding whether resume positions become per account, which is Per-Account Library Data.

### M15c1 - Media Token Lifetime and Direct-Stream Sessions

- **Status**: ⏳ Planned
- **Goal**: Direct-stream URLs are session tokens with a lifetime, and an expired or unknown token cannot stream anything.

#### Scope

- Media tokens get a time to live and a size cap, and are tied to the playback session.
- Expired sessions are cleaned up.
- When the WebUI swaps the playing video to a fresh media URL, as its recovery from a lost token does and expiring tokens will make it do while a video plays, it keeps the last frame on screen until the new source plays, so the picture doesn't cut to black.

#### Traps

- `POST /api/random` and `POST /api/play/{itemId}` already issue a media token, and `GET /api/media/{token}` streams it with range requests.
- `ServerMediaTokenStore` has no expiry or eviction: every play adds a token that is never removed and stays valid until the server stops.
- `GET /api/media/{token}` takes only tokens since Desktop Client Removal.
- The WebUI's history steps, Next and Previous through its history, get a fresh media token through `POST /api/play/{itemId}` before playing, and the player gets one the same way at once when a video that has played fails, and for any other failed media once its range request answers `404`, so an expired token is recovered rather than read as a missing file.
- After a server restart, the WebUI's recovery cuts the picture to black for about half a second while the fresh source loads, 400 to 800 ms by the user's estimate, not measured.

#### Acceptance

- Direct-stream URLs are issued and validated through playback sessions, in a range-request test on a session URL.
- An expired or unknown token returns the same not-found result, and expired sessions are removed, in token expiry and eviction tests.
- The token store size stays bounded under repeated plays, in size-cap tests.
- When the WebUI swaps the playing video to a fresh media URL, the last frame stays on screen until the new source plays, in WebUI tests of the swap.

### M15c2 - Playback History and Analytics

- **Status**: ⏳ Planned
- **Goal**: Record playback history on the server and show analytics from it in the WebUI.

#### Scope

- A server-owned playback events table (catalog schema change), written when the server records a play, with a retention setting.
- Server analytics queries over that history and library stats: plays per day, week, and month; top-played items; favorites ratio; duration, source, and time-of-day distributions; tag usage.
- Date ranges (`7d`, `30d`, `90d`, `1y`, `all`) and optional grouping.
- Charts and summary panels in the WebUI, a date-range selector, and image and CSV or JSON export.
- This milestone's plan decides whether the charts and summary panels go in the Info tab or a tab of their own.
- The server computes analytics; clients only render.
- History is kept per account once accounts exist, as Per-Account Library Data sets out.
- Analytics cover the active profile's sources, as the Info tab's library cards do.

#### Traps

- The catalog keeps only a play count and last-played time per item, so there is no history to chart yet.
- A new tab joins the end of the right panel in each device's saved layout, as Two Side Panels decides.

#### Acceptance

- Each recorded play adds a history row, and retention removes old rows, in history write and retention tests.
- Analytics come only from server APIs and match across devices for the same range.
- Date ranges change the aggregates correctly, in aggregate tests per range.
- Exports match the current query.
- The catalog migrates to the schema with the playback events table, in schema migration tests.

### M15d1 - Remux/Transcode and Segmented Streaming (HLS fMP4 Baseline)

- **Status**: ⏳ Planned
- **Goal**: Add compatibility streaming for unsupported formats and long-form playback.

#### Scope

- Remux and transcode with ffmpeg.
- Segmented streaming uses HLS with fMP4 segments as the single baseline profile.
- ffmpeg workers and temporary segment and transcode files are cleaned up.
- Once this lands, the Browser-Playable Filter is revisited: files the server can remux or transcode play in every browser.

#### Acceptance

- With API playback, incompatible media is served through remux or transcode, with no client-side format workarounds, in remux and transcode tests on a small media fixture set.
- Segmented streaming is HLS with fMP4 segments, in the same remux and transcode tests.
- No ffmpeg process or segment or transcode file is left after a session expires or the server stops, in a cleanup test after session expiry and after shutdown.

### M15d2 - Event Stream Heartbeat

- **Status**: ⏳ Planned
- **Goal**: The server notices a device whose event stream died without closing, and a device notices when its stream has gone quiet, so neither waits for the next event or a visibility change to find out.

#### Decisions

- The server sends a ping on each event stream every 20 seconds.
- The ping is a named event with no `id` and no revision, so it moves no client's last event ID and stays out of the replay history.
- The WebUI reconnects its stream when nothing, event or ping, has arrived for 45 seconds.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Contract | ⏳ Planned | The ping in OpenAPI's event stream description and `docs/api.md`. |
| Server | ⏳ Planned | A ping on each stream every 20 seconds, and a stream whose ping fails to write ended. |
| WebUI | ⏳ Planned | A reconnect after 45 seconds with nothing on the stream. |

#### Contract slice

**Scope**

- OpenAPI's `/api/events` description and `docs/api.md`'s eventing section describe the ping, its interval, and that it carries no `id`.

**Traps**

- OpenAPI describes the event stream's reconnect and resync rules in `/api/events`' description, and `docs/api.md` lists every event.

**Acceptance**

- OpenAPI and `docs/api.md` describe the ping, checked by reading them, and `npm run verify:contracts` passes.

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

**Acceptance**

- A stream with no events gets a ping every 20 seconds, and one whose write fails is unsubscribed, in server tests of the event stream.
- `dotnet test ReelRoulette.sln` passes.

#### WebUI slice

**Scope**

- The WebUI listens for the ping and reopens its stream after 45 seconds with nothing on it, as a visibility change does (`src/state/serverConnection.ts`, `src/events/sseClient.ts`).
- `CONTEXT.md` and `docs/domain-inventory.md` describe the reconnect.

**Traps**

- The WebUI reads the stream through the browser's `EventSource`, which never passes comment lines to the page and fires only the named events it listens for (`src/events/sseClient.ts`), so a `: ping` comment would reach no WebUI code.
- The WebUI reopens its stream on focus, visibility, and network changes (`src/state/serverConnection.ts`).
- A phone that stays visible through a Wi-Fi drop can't tell its stream died until it next changes visibility or focus (inferred).

**Acceptance**

- With no event or ping for 45 seconds, the WebUI reopens its stream, and each ping restarts the wait, in server connection tests with fake timers.
- `npm run verify` passes.

### M15e1 - WebUI Playback Cutover and Format Resilience

- **Status**: ⏳ Planned
- **Goal**: WebUI playback starts through playback sessions and handles files the browser cannot play, including ones it claims to support.
- **Depends on**: Playback Session Contracts, Server Playback Decision Engine, Media Token Lifetime and Direct-Stream Sessions, and Remux/Transcode and Segmented Streaming (HLS fMP4 Baseline).

#### Scope

- WebUI playback start goes through the playback-session API.
- Direct playback is preferred when supported, with a fallback to the HLS fMP4 stream when needed.
- When direct playback fails on a file the server can read, the player retries it once from where it failed, through a new session whose request says direct playback failed.
- The retry takes the place of today's format failure: it follows the range-request probe's `200` or `206`, so a video that had played still gets its fresh media URL first.
- A retry that fails too shows today's format notice, or skips the file during autoplay, Next, Previous, and random picks.
- Best-quality downloads stay as they are: this retry is what makes the YouTube VP9 MP4 files the iPad rejects play there.
- The WebUI's seamless loop stays on both progressive and HLS playback.
- Decides whether failure recovery moves out of `src/playback/player.ts` into a module of its own, since this milestone changes how plays start and retries some failures.
- Checks long-form buffering, seek, reconnect, and format edge cases.

#### Traps

- Safari on the iPad rejected 7 of 15 YouTube VP9 MP4 downloads in one session, each 0.15–0.7 s after its play started, before any `playing` event (measured).
- A file it rejects plays in Chrome on Android and Firefox on Linux (measured).
- `videoFailed` in `src/playback/player.ts` doesn't read `video.error`, and `probeMedia` in `src/playback/mediaFailure.ts` reads any `200` or `206` as a format the browser can't play, so a decode failure and a source the browser refused look the same.
- A video that fails at the same point mid-file may get fresh media URLs without end and never reach the probe, which `ISSUES.md` lists as "A video that fails at the same point mid-file may recover without end" (inferred).
- Failure recovery in `src/playback/player.ts` is 228 lines, or 299 with the play request code it shares (`PlayAnswer`, `requestPlay`, and `playRequestFailed`), tangled into the player's timer and loop state (measured).
- Play, history steps, and the video's own events also use failure recovery's state.

#### Acceptance

- WebUI playback starts from server-issued playback sessions, in WebUI tests of session start.
- Formats the browser cannot play are handled by the server pipeline, in WebUI tests of fallback.
- A file whose direct playback fails while the server can read it plays on through a transcode session from where it failed, in WebUI tests of the retry before and after the video has played.
- A retry that fails too shows the format notice, or skips the file during autoplay, in WebUI tests of the retry.
- Looping behaves the same on progressive and HLS playback, in WebUI tests.
- `npm run verify` passes.

#### Release checks

- Manual: Movie-length playback in the WebUI works on the long-form validation set.
- Manual: On the iPad, a YouTube VP9 MP4 that Safari rejects plays through the server's transcode.

### M15e2 - Playback Concurrency, Diagnostics, and Hardening

- **Status**: ⏳ Planned
- **Goal**: Keep the playback pipeline stable with several clients and make failures diagnosable from the admin section.

#### Scope

- A limit on concurrent transcodes, with a queueing policy, as a server setting with a safe default.
- Admin section diagnostics for active sessions, mode decisions, and failure reasons.

#### Acceptance

- Multi-client playback stays stable when transcode capacity is limited, in concurrency-limit and queueing tests.
- The admin section shows enough to troubleshoot a playback failure.
- After the server stops, no ffmpeg worker remains, and temporary playback and transcode folders are cleaned or expire, in a shutdown cleanup test.

#### Release checks

- Manual: In the multi-client playback matrix on Linux and on Windows, playback stays stable when transcode capacity is limited.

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

### M17b2 - Tag Rename and Delete Events

- **Status**: ⏳ Planned
- **Goal**: A tag rename or delete reaches every device without listing each item that holds the tag, so its `itemTagsChanged` can go through the 1,000-item cap the other item events use, and a rename or delete of a tag no file has reaches other devices too. Low priority.

#### Scope

- The server carries a tag's rename or delete, with its old and new names, to every device without listing the items that hold it, such as in `tagCatalogChanged`, which every device already gets.
- Other devices retarget their applied filter, the Filter tab's unsaved changes, the Tags tab's held changes, and a kept Auto Tag scan from it, for a tag no file has too.
- The rename's and delete's `itemTagsChanged` then go through the 1,000-item cap, which publishes `resyncRequired` in place of an event past it.

#### Traps

- Tag rename and delete publish `itemTagsChanged` listing every item that holds the old tag, with `catalogReplacedTag` and `catalogReplacementTag`, from which other devices retarget their filters (`ServerHostComposition.cs`, `handleIncomingItemTags` in `src/clients/web/ReelRoulette.WebUI/src/library/tagSave.ts`).
- One tag of the developer catalog is held by 22,476 items (measured).
- A rename or delete of a tag no file has publishes only `tagCatalogChanged`, without the old name, so other devices' applied filters keep the old name.
- Tag apply and Auto Tag apply publish `resyncRequired` in place of an `itemTagsChanged` that would name more than 1,000 items (`PublishListingItems` in `ServerStateService.cs`).

#### Acceptance

- Another device retargets its applied filter for a rename and a delete of a tag more than 1,000 items hold, and of a tag no file has, in WebUI tests of the tag events.
- A rename or delete of a tag more than 1,000 items hold publishes `resyncRequired` in place of its `itemTagsChanged`, in server tests of the routes.
- `dotnet test ReelRoulette.sln` and `npm run verify` pass.

### M17b3 - Failed Thumbnail Memory

- **Status**: ⏳ Planned
- **Goal**: A thumbnail that fails isn't made again on every refresh until its file changes, so a file that can't be thumbnailed isn't read from the share again at each refresh.

#### Scope

- The catalog remembers a failed thumbnail with its file's size and write time, and the refresh tries it again only once either changes.
- A thumbnail remembered as failed still counts as failed in each refresh's summary, as Library Refresh Progress and Summary shows a failure that happens again on every refresh in every summary.
- `CONTEXT.md` describes when a failed thumbnail is tried again.

#### Traps

- A failed thumbnail stores no revision, so the next refresh tries it again (`RefreshPipelineService.cs`).
- A photo SkiaSharp can't decode is read whole from the share each time, and a video that fails runs ffmpeg up to six times, with up to 30 s each (inferred).
- Remembering a failure takes columns the items table doesn't have, so the catalog moves to the next schema version, with its upgrade step from the version before (inferred).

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

- The catalog moves to the next schema version, with its upgrade step from the version before, adding `idx_items_position` on `items(position)`.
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
- It is applied on every item path: library list query, `/api/library/query-ids`, `/api/library/item-summary`, random selection, `/api/random/cycle`, item play, `GET /api/media/{token}`, `GET /api/thumbnail/{itemId}`, `POST /api/library/item`, the tag-editor model, auto-tag and duplicate scans, library stats, the genre and creator values read, the TMDB fetch, and `GET /api/sources`.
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

- A catalog schema step moves the library's existing favorites, blacklist, ratings, play counts and last played, item tags, tags, categories, presets, and profiles, with their sources and visibility, to the first account.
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
- Decides whether resume positions, which Resume Position and Session Continuity keeps per server, become per account.

#### Traps

- Favorite, blacklist, play count, and last played are columns of `items`, and Item Ratings adds the rating there too.
- `item_tags` refers to tags by their folded name.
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
- How a tile shows its rating is settled in this milestone's plan, such as a badge beside the favorite and blacklist badges or the rating in the file-name bar.
- A rating change updates the tile in place when the tile effect rule says patch.

#### Traps

- Tiles show favorite and blacklist as filled icon badges with a soft drop shadow (`.library-grid-tile .material-symbol-icon.is-filled` in `src/styles.css`).
- The file-name bar shows only while the Settings tab's Show file names on tiles is on, through a class on the Library tab, without rendering the tiles again.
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
- **Depends on**: Movie Metadata from TMDB, whose TMDB client, refresh stage, token, and choice of what a source holds this extends.
- **Starts when**: Once the developer's TV shows are named with their TMDB ids, as their movies are.

#### Decisions

- Holds gains TV shows, stored as `tvShows` in the source's contents.
- An episode is a video in a source of TV shows whose show's folder carries `{tmdb-N}`, matched by the season and episode numbers in its path.
- One request per season, `GET https://api.themoviedb.org/3/tv/{series_id}/season/{season_number}`, fills its episodes.
- The mapping: the episode's name as Title, its air date's year as Year, the show's genres as Genre, the episode's directors as Creator, the show's name as Album or series, and the episode's overview as Comment.
- Episodes are fetched as movies are: at each refresh when not yet fetched, renamed, or fetched more than six months ago, and on demand with Fetch from TMDB.

#### Open questions

- How a path names an episode, such as `s01e02` in its file name, and what a file holding two episodes takes.
- Whether specials, TMDB's season 0, are fetched.
- Whether Creator holds the episode's directors or the show's creators.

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
- Movie Metadata from TMDB's `tmdb_id` and `tmdb_fetched_utc` can hold a show's id and an episode's fetch, with the season and the episode read from the path (inferred).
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

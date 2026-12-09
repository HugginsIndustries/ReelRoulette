# ReelRoulette Milestones

Planned work, release by release, with each milestone's scope, acceptance criteria, and evidence. Its format and upkeep rules are in the tracker skill.

## v0.16.0 — Extended Metadata & Panels

Give each item a title and release date, fill movies' metadata and posters from TMDB, and lay the tabs out in two side panels.

### M14d - Tag Ids

- **Status**: 🚧 In Progress
- **Goal**: Every tag has an id that items, filters, presets, and profiles hold it by, so renaming or moving a tag changes only the tag, and a tag's name is unique only within its category, so different categories can use the same name.
- **Design**: **A tag is known by its id**, **A tag's name is unique within its category**, **Tags merge within a category**, **Tag lists group by category**, and **A shared tag name shows its category in text**, in `docs/design.md`.

#### Decisions

- Tag ids are GUIDs, as category, preset, and profile ids are, made by whichever side creates the tag: the WebUI for a tag the user creates, so a new tag held before Save already has its id, and the server for one it creates itself, such as Movie Metadata from TMDB's. Categories already work this way.
- v0.16.0's one catalog upgrade step, schema 14's from 13, is extended in place:
  - `tags` gains `id TEXT PRIMARY KEY` and a unique index on `(category_id, name_fold)`;
  - `item_tags` becomes `(item_id, tag_id, position)`, keyed `(item_id, tag_id)`, with an index on `tag_id`, and drops `name` and `name_fold`, so an item shows its tag's catalog spelling;
  - `tag_differing_profiles` becomes `(tag_id, profile_id)`;
  - stored filters' `selectedTags` and `excludedTags`, in `presets.content` and profiles' `default_filter` and `current_filter`, become `includedTagIds` and `excludedTagIds`, holding ids, so the contract's rename to the same names needs no second step.
- A tag's identity is its id everywhere. Names are folded only where they're compared: uniqueness within a category, Auto Tag's matching, and the Filter tab's search.
- A rename or a move changes only the tag's row. From the contract slice on, it publishes only `tagCatalogChanged`, while the storage slice keeps today's events.
- A delete removes the tag's id from every stored preset and profile filter in the delete's own transaction.
- Each device drops ids the new tag catalog lacks, as each `tagCatalogChanged` arrives, from its applied filter, the Filter tab's unsaved changes, the Tags tab's held changes, and a kept Auto Tag scan, which covers a tag no file has too, and skips them wherever tag names show.
- A merge, as **Tags merge within a category** says, keeps the id of the tag merged into, and its own visibility, and moves the other's id to it in items and stored filters in one transaction: the one change that still follows a tag into what holds it.
- From the contract slice on, `tagCatalogChanged` lists a merge's `{fromId, intoId}` pairs, and each device applies them to its loaded items, its views, and its filters, and re-queries the library when its applied filter names either id.
- Each slice keeps what users see as it is until the last, apart from the few changes the contract slice's Acceptance names: the storage slice keeps the contract and its events through an interim adapter, the contract slice keeps names unique across the library, and the names within a category slice lets them repeat.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Storage server | ✅ Complete | The schema step, the server keyed by tag id inside behind an interim adapter that keeps the contract's names in every route and event, and a tag's delete and merge in one transaction. |
| Contract | ✅ Complete | Tag ids across the contract and its events, the generated WebUI types, the WebUI keyed by tag id, and `docs/api.md`. |
| Names within a category | ⏳ Planned | A tag's name unique within its category on the server and in the WebUI, merges within a category, Auto Tag's row per tag, tags grouped by category in the Info tab and Auto Tag, and a shared name's category in text. |

#### Storage server slice

**Scope**

- The schema step as Decisions says, with a new catalog's tables written the same in `WriteEmptyDatabase` (`LibraryCatalogStore.cs`):
  - each tag gets a new GUID;
  - an `item_tags` name no tag has first becomes a tag in Uncategorized, where the catalog puts a tag it lacks today;
  - stored filters' tag names become ids by the catalog's fold, and a name that's no tag is dropped;
  - stored filters' `categoryLocalMatchModes` keys and stored randomization settings' `spreadCategoryIds` lose the ids of categories the catalog doesn't have.
- The session reads and writes tags by id: item tags, the tag editor's read, upsert, rename, merge, and delete, `ItemTagWriter`, and Auto Tag's apply (`LibraryCatalogSession.cs`).
- Filtering keys tags by id: `FilterStateModel`'s `SelectedTags` and `ExcludedTags` become `IncludedTagIds` and `ExcludedTagIds`, and `AppendSelectedTags` takes each id's category by id and matches `item_tags.tag_id`, with `COUNT(DISTINCT tag_id)` under AND (`FilteringContracts.cs`, `LibraryCatalogListQuery.cs`).
- Profile visibility, preset comparison, `ProfilePresetUpdate.KeepHiddenConditions`, and randomization's tag key use ids instead of folds (`ProfileFilterProjection.cs`, `LibraryProfileView.cs`, `FilterStateComparison.cs`, `RandomSelectionEngineCore.cs`).
- One interim adapter translates every route and event that carries a tag between the contract's names and the catalog's ids, both ways, exact while names are unique across the library, so every route and event reads as it did; the contract slice deletes it (`ServerHostComposition.cs`, `LibraryPresetService.cs`, `LibraryProfileService.cs`). It covers:
  - presets' and profiles' stored filters, which now hold ids under the new keys;
  - the filters of the library, ids, and random queries;
  - profiles' `hiddenTags` and `VisibilityChange`;
  - items' `tags`, the item summary's, and duplicate review's;
  - the tag editor's routes, Auto Tag's rows and apply, and `itemTagsChanged`.
- A delete removes the tag, its visibility rows, and its id from every preset and profile filter in one transaction, and a merge moves its id in items and stored filters in the same way, dropping its visibility rows so the surviving tag keeps its own. Both replace the preset rewrite that runs after the profile write and outside it.
- `FilterTagRevision`, the preset service's `RenameTag` and `RemoveTag`, `LibraryProfileService.ReviseFilters`, and the session's `ReviseProfileFilters` give way to the delete's and the merge's own writes by id.
- `DeleteCategory` removes the deleted category's id from stored filters' `categoryLocalMatchModes` and stored randomization settings' `spreadCategoryIds` in its own transaction.
- `LibraryOperationsService` uses `LibraryCatalogStore`'s `UncategorizedCategoryId` and `NormalizeCategoryId` instead of its own copies.
- `ISSUES.md`'s "A tag delete or merge can leave a preset that shows as Default or as another preset" names, in its Where, the code that replaces the preset service's `RemoveTag` and `RenameTag`.
- `CONTEXT.md` drops "An item can still hold a tag name that is not in that table", which the step makes impossible, and `CONTEXT.md`, `docs/architecture.md`, and `docs/domain-inventory.md` describe the catalog's tags by id.

**Traps**

- `tags` has no id: its key is `position INTEGER PRIMARY KEY`, beside `name`, `name_fold`, `category_id`, and `shows_in_new_profiles` (`LibraryCatalogStore.cs`).
- `item_tags` points at a tag only by `name_fold`, keyed `(item_id, position)`, and keeps the item's own spelling in `name`, which `AddTagIfMissing` writes as it's sent.
- `tag_differing_profiles` is keyed `(name_fold, profile_id)`.
- No index is unique: `UpsertTag`, `InsertCatalogTagIfMissing`, and `RenameTag`'s merge keep names unique across the library in code.
- `AttachRandomizationTags`, `LibraryProfileView.HiddenTagFoldsIn`, and `AppendSelectedTags` each take the first catalog tag of a fold.
- `AppendSelectedTags` puts a selected name the catalog lacks in a category `""`, which matches no item, and so empties the result under AND (inferred). An unknown id does the same, which matters only until a device drops a deleted tag (inferred).
- `FilterStateComparison` folds with `ToUpperInvariant`, while the catalog folds with `ToLowerInvariant`.
- A key can't be changed with `ALTER TABLE`, so the step creates each new table, copies, drops the old one, and renames, which no earlier step did ([SQLite ALTER TABLE](https://www.sqlite.org/lang_altertable.html)).
- Schema 5's step filled a `Guid.NewGuid()` per row in C# and rewrote each stored filter's JSON, the closest model for this one.
- `WriteEmptyDatabase`, `CatalogSeed`'s schema 14 arm and its tag insert, `RequirementsBySchemaVersion[14]`, and schema 14's step in `UpgradeSteps` each change with it, and `CatalogSeedTests.DescribeSchema` compares an upgraded catalog with a new one column by column.
- `CatalogSeed` names tags 24 times (measured).
- An item's tags are read in `item_tags.position` order, so `position` stays, and it has gaps on 4,978 of the developer's items (measured).
- On a copy of the developer's catalog, 2026-12-08 (measured):
  - 11 categories, 340 tags, 27,856 `item_tags` rows on 20,270 items, and 527 `tag_differing_profiles` rows;
  - no `item_tags` row naming no tag, no spelling differing from its tag's, and no two tags of one fold;
  - every `name_fold` equal to SQLite's `lower(name)`;
  - 13 of the 22 filter presets name tags, 75 references to 45 names, each a tag by `lower()`, and no profile's default or current filter names one;
  - 12 stored `categoryLocalMatchModes` keys name 2 deleted categories.
- The step's core SQL, rebuilding the three tables with the unique index and rewriting the filters with SQLite's JSON functions, took 293, 242, and 237 ms on three fresh copies of the developer's catalog, about 105 ms of it the `item_tags` copy and 104 ms the commit (measured, with the sqlite3 CLI 3.54.1 rather than the bundled e_sqlite3).
- The developer's live catalog is at schema 13 (measured), so the first start of v0.16.0 runs schema 14's one step, about 150 ms for its title and release date part, with this milestone's and Movie Metadata from TMDB's parts, well under a second in all (inferred).
- `LibraryPresetService` sends each preset's stored content out as it is stored (`ParseContent`), so once the step rewrites it, presets go out with ids under the new keys unless the adapter turns them back.
- Stored filters are the contract's `FilterState` JSON, read by `LibraryListFilterParser` and rewritten by `FilterTagRevision` and `ProfilePresetUpdate`, by the keys `selectedTags` and `excludedTags`.
- A rename or delete rewrites the presets after the profile write and outside it, and a failure there is only logged, so the catalog, profiles, and presets can disagree (`ServerHostComposition.cs`, `LibraryPresetService.cs`).
- With the new keys `(item_id, tag_id)` and `(tag_id, profile_id)`, a merge's `UPDATE … SET tag_id` collides for an item or a profile holding both tags, so their rows for the merged tag go first (inferred).
- A rename of the developer's most-used tag rewrites 3,212 `item_tags` rows today (measured: the most items holding one tag).
- `LibraryOperationsService` repeats `UncategorizedCategoryId`, its name, and `NormalizeCategoryId`, beside `LibraryCatalogStore`'s.
- The shared fixtures `profile-filter-projection.json` and `preset-filter-equality.json` hold names, and the WebUI's tests read them too, so they move to ids only in the contract slice, and their cases that fold names don't fit ids until then (inferred).
- About 130 tests across 34 Core test files mention tags (measured: keyword counts, an upper bound), most of them changing from names to ids through the seed helpers (inferred).

**Acceptance**

- A catalog at schema 13 opens upgraded through schema 14's step: each tag has an id that its items, visibility, and stored filters name; an item tag with no tag first becomes a tag in Uncategorized; and deleted categories' ids are gone from stored filters and randomization, in the upgrade chain's catalog upgrade tests.
- An upgraded catalog and a new one have the same tables, columns, and indexes, in `CatalogSeedTests.DescribeSchema` and the schema-equality test.
- A rename and a move change only the tag's row, and a merge moves the merged id in items and stored filters, keeps one row for an item holding both tags, and leaves the surviving tag's visibility as it was, in catalog session tests.
- A delete removes the tag from items, visibility, presets, and profile filters in one transaction, and a failed one leaves all of them as they were, in server tests of the delete.
- Deleting a category clears its id from stored filters and randomization, in tag editor route tests.
- Every existing route test and WebUI test passes unchanged through the adapter, presets' and profiles' stored filters included, apart from tests of the code this slice removes.
- `dotnet test ReelRoulette.sln`, `npm run verify`, and SystemChecks pass.

**Evidence**

- Schema 14's step from 13 keys tags by id in place (`KeyTagsById` in `LibraryCatalogStore.cs`), and a new catalog writes the same tables (`TagTablesSql`, `TagIndexesSql`). `idx_tags_name_fold` goes too, since no read needs it: the session finds a name across 340 tags, and the unique index serves a name within a category. `RequirementsBySchemaVersion[14]` is unchanged, since the tables keep their names.
- On copies of the developer's catalog, 2026-12-08 (measured, with the bundled e_sqlite3):
  - schema 14's whole step from 13, the title and release date with the tag ids, took 268, 239, and 239 ms on three fresh copies;
  - afterwards there were 340 tags with distinct GUID ids, 27,856 `item_tags` rows on 20,270 items, none naming no tag, 527 visibility rows, all 75 filter preset references tag ids, the 12 stale `categoryLocalMatchModes` keys gone, and `integrity_check` ok;
  - none of the 22 filter presets holds the default filter or another's, by the server's own parser and comparison, so clearing the stale keys adds no case to the known issue.
- The session reads and writes tags by id (`CreateTag`, `UpdateTag`, `DeleteTag`), and a delete's and a merge's rewrites of stored filters and a category delete's of stored filters and randomization run in their own transactions (`LibraryCatalogStoredValues.cs`). `FilterTagRevision`, the preset service's `RenameTag` and `RemoveTag`, and the profile service's `ReviseFilters` are gone.
- `TagNameAdapter.cs` translates names and ids at every seam: the operations, playback, preset, and profile services, which map the contract to Core, so their tests pass with names too.
- New tests, each shown failing with the code it guards broken and restored from a scratch copy:
  - `TagIdWriteTests`: a rename and a move change only the tag's row; a merge keeps the survivor's id and visibility and moves the merged id in items and stored filters; a delete clears it everywhere; a delete or a merge whose filter rewrite fails changes nothing; merges and deletes leaving presets with one filter or the default land without `presetCatalogChanged`; a category delete clears its id from stored filters and randomization and publishes only `profilesChanged` and `tagCatalogChanged`;
  - `FilterStateTests.StoredFilterMergeAndDelete_AgreeWithEveryCaseOfTheRetargetFixture`, which locks `LibraryCatalogStoredValues.ReplacingTag` and `RemovingTag` to `filter-tag-retarget.json` through the adapter's names, as the WebUI's `retargetTagFilter` is;
  - `LibraryCatalogMigrationTests.Open_Schema13Catalog_KeysTagsById_InItemsVisibilityAndStoredFilters`, `PresetKindTests.TagMergesAndDeletes_LeaveTheirValuesAlone`, `TagNameAdapterTests`, and `LibraryOperationsServiceTests.UpsertTag_OfAnExistingTag_WithNoOtherCategory_IsRefused_AndChangesNothing`, with `TagEditorWrites_PersistWithoutBuildingTheCatalogDocument` now checking an upsert's move itself.
- The C# tests of `profile-filter-projection.json` and `preset-filter-equality.json` read the fixtures' names through the adapter, so the fixtures and the WebUI's tests of them are unchanged.
- Tests of removed code went: `FilterTagRevisionTests`, three preset tests of the preset service's tag rewrites (replaced by `TagIdWriteTests`), and the list query and session tests of Core's name folding, which now happens only in the adapter.
- Changed expectations:
  - a merge keeps the survivor's visibility (`RenamingATag_KeepsItsVisibility_AndAMergeKeepsTheVisibilityOfTheTagMergedInto`);
  - a filter gives a tag's catalog spelling, as an item does (`ATagMerge_LeavesTheNewNameOnce_InPresetsAndInEachProfilesFilters`);
  - the tag filter's query plans match from 2 tags to 27, since one tag in an AND group now reads the `tag_id` index in item order and needs no sort;
  - two direct calls of the `DeleteCategory` route pass the preset service it now reloads, `FilterStateSchema_NamesEveryFieldTheParserReads` maps the parser's tag keys through the adapter's, and tests that read stored filters read them by name through the adapter;
  - a random pick that can't read the library logs "Could not read the library's items or tags.", since the adapter's read joins the item count's.
- `openapi.yaml`'s descriptions of rename-tag, delete-tag, delete-category, the profile filter, and `TagItemCount` say what this slice does, a change to comments only in the generated WebUI types.
- `CatalogSeed` stores a seeded preset's tags by id at schema 14, as the API would, and a preset test that named tags its catalog lacked seeds them, since an unknown name now passes through exactly rather than ignoring case.
- `dotnet build ReelRoulette.sln`; `dotnet test ReelRoulette.sln`, 1,181 Core and 63 ServerApp tests passed; SystemChecks passed; `npm run verify` passed, 3,428 WebUI tests, with the WebUI changed only in comments; `check-docs.ps1` passed (2026-12-08).
- The developer's test of the branch at `fd575613` on a copy of their data, applying a tag preset and renaming one of its tags, passed: "Test passed" (2026-12-08). The review fixes after it change no behavior a user sees.

#### Contract slice

**Scope**

- Tag ids across the contract, in `shared/api/openapi.yaml`, `ApiContracts.cs`, and the route handlers, with the interim adapter deleted:
  - `TagSnapshot` gains `id`;
  - items carry `tagIds` instead of `tags`: `LibraryProjectionItem`, which `/api/library/item` also answers, `LibraryItemSummaryDetails`, and `DuplicateGroupItemResponse`;
  - `FilterState`'s `selectedTags` and `excludedTags` become `includedTagIds` and `excludedTagIds`, beside `includedSourceIds`, in the library query, the ids query, random, presets, and profiles;
  - profiles' `hiddenTags` becomes `hiddenTagIds`, beside `hiddenCategoryIds`, in the profile, new-profiles, add, and update schemas, and `VisibilityChange.id` is always an id;
  - Auto Tag's rows, assignments, and applied assignments carry `tagId` instead of `tagName`, and its apply names items by id instead of by full path.
- The tag routes are keyed by id, `upsert-tag` and `rename-tag` renamed with their meaning:
  - Create tag (`create-tag`) `{id, name, categoryId}`, its id made by the WebUI as `UpsertCategoryRequest`'s is;
  - Update tag (`update-tag`) `{id, name, categoryId}`, a rename, a move, or both, merging as Decisions says;
  - Delete tag `{id}`;
  - Apply item tags `{addTagIds, removeTagIds}`, which creates no tag from a name, since the Tags tab's Save sends new tags first, and keeps its `{count}` answer;
  - `TagItemCount` carries `tagId`;
  - update and delete refuse an unknown id with "That tag no longer exists.", and apply item tags and Auto Tag's apply an unknown tag id with "One of the tags no longer exists.", changing nothing.
- Each tag route's comment says what it refuses, which `UpsertTag`'s gets wrong.
- Auto Tag's apply refuses a tag id the catalog no longer has, rather than re-creating the tag in Uncategorized.
- Events:
  - `itemTagsChanged` carries `addedTagIds` and `removedTagIds`, and drops `catalogReplacedTag` and `catalogReplacementTag`;
  - a rename, a move, and a delete publish only `tagCatalogChanged`, which lists a merge's `{fromId, intoId}` pairs in `merges`;
  - apply item tags and Auto Tag's apply create no tag, so they publish no `tagCatalogChanged`.
- The tag routes answer their declared 200 with no body: `ReplyWithTagCatalog`'s undeclared `{accepted, revision, categories, tags}` goes, since the WebUI ignores it and follows `tagCatalogChanged`.
- `PresetCatalogChangedPayload`'s description says how devices see a tag delete's and a merge's changes to presets, instead of today's stale text.
- The WebUI keys tags by id:
  - tiles, the Info tab, and duplicate review show names from the tag catalog it already holds (`tags/tagCatalog.ts`);
  - held changes, the selection, the filter, profile visibility, Auto Tag's rows, and React keys use ids instead of folds;
  - on each `tagCatalogChanged`, it drops ids the catalog lacks, as Decisions says, and applies a merge's pairs to the same places and to its loaded items, the Tags tab's selection, and the Info tab, and re-queries the library when the applied filter names either id;
  - on each `tagCatalogChanged`, it keeps today's retargeting fan-out, since no `presetCatalogChanged` comes for a merge or delete: the presets it holds, the Filter tab's presets and default filter and their saved copies, and each profile's default filter take the change too, so the preset dropdown and Apply don't read them as changed;
  - on each `tagCatalogChanged`, it also drops category ids the catalog lacks from its applied filter's and the Filter tab's unsaved match modes and from the Randomization tab's saved and held tag spread and randomization presets, since a category's delete clears them on the server without an event for them;
  - it re-queries the library whenever a catalog change changed the applied filter, by a drop as well as a merge;
  - a kept Auto Tag scan clears when one of its rows' tag ids leaves the catalog, as by name today, and takes no merge, since its rows match files by name;
  - the Tags tab with held changes applies a merge's pairs and drops ids the catalog lacks, keeping held new tags, and loads its tags again on every `tagCatalogChanged` while it shows and no save is on its way;
  - a held merge in the Tags tab previews the tag merged into, with its own Show in, as the server has kept it since the storage slice;
  - the save session's echoes for its own rename and delete go, since no `itemTagsChanged` comes for them;
  - duplicate review takes the tag catalog, which loads while Auto Tag's rows or duplicate review's cards show;
  - wherever tag names show, it skips an id the catalog lacks;
  - Filter by this tag sends the tag's id and expands only its own category (`filter/filterDialog.ts`);
  - Auto Tag's kept scan leaves the catalog by id instead of by name (`autoTagRowsLeftCatalog` in `tags/autoTagModel.ts`).
- What only carried a rename or a delete by name goes: `filter/retargetFilters.ts`, `catalogRetargetStep` and `retargetTagFilter` in `library/tagSave.ts`, `retargetHeldTag`, and `FREE_ONCE_SAVED`'s check of a name that's free once Save runs (`tags/tagEditor.ts`, `tags/tagEditorModel.ts`).
- The Tags tab's Save keeps sending its held changes in the order they were made, now its creates, updates, and deletes in one order, which removing `FREE_ONCE_SAVED` needs: neither grouping order handles both "rename A away from X, then a new tag X" and "a new tag N, then rename A onto N".
- The Filter tab's block for filter tags the catalog lacks goes, and with it its second "Uncategorized" heading, since an id the catalog lacks has no name to show (`filter/filterDialogModel.ts`).
- The shared fixtures `profile-filter-projection.json` and `preset-filter-equality.json` move to ids, and `filter-tag-retarget.json` becomes a merge's replacement and a delete's removal by id, renamed `filter-tag-merge-delete.json` (`shared/fixtures/`).
- The generated WebUI types, from `npm run generate:contracts`, and `docs/api.md` documents tags by id.
- `CONTEXT.md`, `docs/architecture.md`, and `docs/domain-inventory.md` describe the contract and the WebUI by tag id.

**Traps**

- Every tag in the contract is a name: about 20 fields and the 5 tag routes, listed in Scope.
- `itemTagsChanged` carries `addedTags`, `removedTags`, `catalogReplacedTag`, and `catalogReplacementTag`, all names, and `tagCatalogChanged` carries the catalog's snapshot.
- A rename or delete publishes an uncapped `itemTagsChanged` listing every item that holds the tag, from which other devices retarget their filters, and publishes it only when some item holds the tag, so a rename or delete of a tag no file has never reaches other devices' applied filters (`ServerHostComposition.cs`, `handleIncomingItemTags` in `library/tagSave.ts`).
- `PublishListingItems` turns an `itemTagsChanged` of more than 1,000 items into `resyncRequired`, as tag apply and Auto Tag apply already go through (`ServerStateService.cs`).
- The WebUI keys every tag flow by a fold: `tagFold` in `profiles/profileVisibility.ts` trims and lower-cases, and several modules lower-case without trimming.
- 29 WebUI source files and 35 test files handle tag names, and 35 files name a tag-bearing generated type or event (measured: `git grep`).
- `docs/api.md` has 100 lines that mention tags (measured).
- `UpsertCategoryRequest`'s id is already made by the WebUI (`api/coreApi.ts`, `tags/tagEditor.ts`).
- The `UpsertTag` route's comment says it refuses a tag already in the category it names, while the session refuses an existing tag when no category is named too (`ServerHostComposition.cs`, `LibraryCatalogSession.cs`).
- `ReplyWithTagCatalog` answers `{accepted, revision, categories, tags}` to five tag editor routes whose 200s declare no body in `openapi.yaml`, and the WebUI ignores it.
- `PresetCatalogChangedPayload`'s description says clients see a tag rename's preset changes through `tagCatalogChanged`, while the WebUI retargets presets from `itemTagsChanged` (inferred stale).
- Auto Tag's apply resolves items by full path and calls `InsertCatalogTagIfMissing`, which re-creates a deleted tag in Uncategorized (`LibraryOperationsService.cs`, `LibraryCatalogSession.cs`).
- Filter by this tag expands every category with a chip of that name today (`filter/filterDialog.ts`).
- The Filter tab can show two "Uncategorized" headings: the catalog's, and its block for filter tags the catalog lacks (`filter/filterDialogModel.ts`; inferred that both show, not run).
- The catalog's unique index and its merges act on each request as it lands, so Save's order still matters: held "A: X→Y" then "B: Z→X", sent out of order, would merge B into A (inferred).
- Loaded items and the Tags tab's selection follow `itemTagsChanged` today (`library/libraryQuerySession.ts`, `tags/tagEditor.ts`), while the Tags tab and the Info tab also reload on `tagCatalogChanged` (`tags/tagEditor.ts`, `info/infoTab.ts`).
- `OpenApiRouteContractTests.Spec_ListsEveryMappedApiAndControlRoute` matches every mapped route to `openapi.yaml`, both ways.
- `npm run verify` fails while the generated types are stale.

**Acceptance**

- OpenAPI and the generated WebUI types carry tag ids in every field and route Scope lists, in contract tests.
- The tag routes take ids, answer no body, and refuse an unknown id, checked against their schemas, in tag editor route tests.
- A rename and a move publish only `tagCatalogChanged`, and a merge's pairs move its id, in tag editor route tests.
- Another device applies a merge's pairs to its loaded items, the Tags tab's selection, the Info tab, its applied filter, the Filter tab's unsaved changes, and the Tags tab's held changes, and re-queries the library when its applied filter names either id, in WebUI tests of `tagCatalogChanged`.
- Auto Tag's apply names items by id and refuses a tag the catalog no longer has, in Auto Tag route tests.
- Another device drops a deleted tag, one no file has included, from its applied filter, the Filter tab's unsaved changes, the Tags tab's held changes, and a kept Auto Tag scan, in WebUI tests of `tagCatalogChanged`.
- Filter by this tag expands only its own category, in Filter screen tests.
- The C# and WebUI tests that read the shared fixtures pass with them holding ids.
- Nothing else a user sees changes, apart from the Filter tab's block for filter tags the catalog lacks going, another device dropping a deleted tag no file has, Auto Tag refusing a deleted tag, and the Tags tab letting a new tag take a name a held rename or delete freed, and a rename take a held-deleted tag's name, before Save, in the existing Tags, Filter, Info, profile, and Auto Tag screen tests.
- `docs/api.md` documents tags by id, checked by reading it.
- `npm run verify` and `dotnet test ReelRoulette.sln` pass.

**Evidence**

- The contract carries tag ids in every field Scope lists, with `upsert-tag` and `rename-tag` renamed `create-tag` and `update-tag`, `TagItemCount.tagId`, and `TagMerge` for `tagCatalogChanged.merges`; `TagNameAdapter` and its tests are gone, and the services pass ids straight to Core. The session's `UpdateTag` answers the id it merged into, Auto Tag's assignments name item ids, and the unused item lists of a rename and a delete, `ReadItemIdsForTag`, and `ResolveItemByPath` went.
- The five catalog routes answer 200 with no body and publish `tagCatalogChanged` with a merge's pair; apply item tags and Auto Tag's apply create no tag, publish no `tagCatalogChanged`, and refuse an unknown tag id with "One of the tags no longer exists.", update and delete one with "That tag no longer exists.".
- The WebUI: one shared module applies a catalog change to a list of ids, a filter, its match modes, and category ids (`tags/tagCatalogChange.ts`), used by `filter/catalogFilters.ts` (which replaces `retargetFilters.ts`, with its fan-out plus randomization's saved and held tag spread and randomization presets), the Tags tab's held changes and selection, and the library session's tiles and stored filter; the tag catalog names tags by id (`tags/tagCatalog.ts`), and loads while Auto Tag's rows or duplicate review's cards show.
- The Tags tab holds `tagChanges`, one ordered list of creates, updates, and deletes, which its preview replays and Save sends in that order; `FREE_ONCE_SAVED`, `retargetHeldTag`, `retargetTag`, and the rename and delete echoes went.
- Deviations from the plan, each small:
  - Auto Tag clears a kept scan as the tag catalog signal changes rather than on the event, so a tag gone during a resync clears it too once the catalog loads again;
  - Auto Tag and duplicate review load the catalog alongside their scan, so a failed catalog load shows as a failed scan;
  - a chip's `saved` now means the saved catalog has its id, so Filter by this tag works on a tag renamed but not saved yet;
  - the Info tab names a file's tags once the catalog has loaded, the first time a moment after the rest of the file;
  - `update-tag`'s `name` is optional, and a held move sends none, so it keeps a rename another device makes before Save, as the name-based retargeting did; a held rename or delete of a tag another device merged away still goes to the tag merged into, as it did.
- Tests: C# route, event, Auto Tag, and contract-shape tests for every acceptance criterion (`TagEditorRouteTests`, `BulkActionRouteTests`, `ItemIdContractTests`, `VisibilityRouteTests`), and WebUI tests of `tagCatalogChange` (with `filter-tag-merge-delete.json`), `catalogFilters`, the library session's merges and stored filter, the Tags tab's ordered changes, merges, and drops, Auto Tag by id, Info and duplicate review naming tags by id, Filter by this tag, and other devices' merges and deletes on the Filter and Randomization tabs, each shown failing with the code it guards broken and restored from a scratch copy (notes in `artifacts/scratch/tag-ids-contract/break-checks/`).
- The shared fixtures `profile-filter-projection.json` and `preset-filter-equality.json` hold ids, their cases that folded names gone, and `filter-tag-retarget.json`, renamed `filter-tag-merge-delete.json`, holds a merge's and a delete's change by id.
- Review fixes:
  - another device's catalog change re-queries the library while its query names any tag, as this device's own tag save does, since a merge or a move can change what its tags match though its filter didn't;
  - after a resync, which may have missed a delete or a merge, the page takes the tag catalog as a `tagCatalogChanged` without merges once the presets reload the resync asked for has ended, loaded or not (`resyncPresetsEnded` in `state/serverConnection.ts`, sent only when no newer resync waits), so the applied preset follows a missed merge's tag first, and then its applied filter, the Filter tab's unsaved changes, and the Tags tab's held changes drop an id the catalog lacks (`onResynced` in `tags/tagCatalog.ts`); it takes the catalog loaded since the resync, or loads one, sharing a load on its way, so it adds no catalog request where the Filter tab or the Tags tab has given it one, though the Tags tab's own model load stays its own, and it queries the library again only when that changed the query, which the resync reloaded already;
  - a Tags tab with held changes, which the resync doesn't load, loads its tags again, keeping them, once the catalog after the resync comes, and one without loads only for the resync itself;
  - deleting a new tag before Save also deletes each saved tag a held rename merged into it, rather than leaving it under the new tag's name;
  - duplicate review's cards take a merge's ids, keeping the same groups when no file holds a merged tag, and one helper applies a change's merges to a list of ids (`mergeTagIds` in `tags/tagCatalogChange.ts`), there, in the library session's tiles, and in `reviseTagIds`;
  - `filter-tag-retarget.json` is renamed `filter-tag-merge-delete.json`, and `preset-filter-equality.json` locks that tag ids compare exactly, case included.
- `dotnet build ReelRoulette.sln`; `dotnet test ReelRoulette.sln`, 1,181 Core and 63 ServerApp tests passed; SystemChecks passed; `npm run generate:contracts`; `npm run verify` passed, 3,457 WebUI tests; `check-docs.ps1` passed (2026-12-08).

#### Names within a category slice

**Scope**

- The server keeps a tag's name unique within its category through the unique index: it refuses a new tag whose name the category has, and merges a rename or a move onto one, as **Tags merge within a category** says (`LibraryCatalogSession.cs`, `LibraryOperationsService.cs`).
- A merge's `WinningCategory` goes, since a merge is within one category.
- The server's refusal of a duplicate within one category names that category, as "Genre already has a tag named "Comedy".", since the clash is within it, as **A shared tag name shows its category in text** says.
- Auto Tag's scan answers one row per tag, so two tags of one name in different categories each get a row matching the same files, rather than `Distinct` folding them into one (`ScanAutoTags` in `LibraryOperationsService.cs`).
- The WebUI checks a tag's name within its category only:
  - New tag name checks the chosen category, and again when the category changes, such as "Use a name no other tag in Genre has.", with the hidden-tag variant as today (`newTagNameProblem` in `tags/tagEditorModel.ts`);
  - Edit Tag and Edit {n} Tags merge only onto a name the target category has, in the order the changes are held.
- Names compare by one fold, in C# and in the WebUI, locked to a shared fixture under `shared/fixtures/`, in place of preset comparison's `ToUpperInvariant`, Auto Tag's `OrdinalIgnoreCase`, and the WebUI's untrimmed lower-casing wherever those still compare tag names.
- Tag lists group by category, as **Tag lists group by category** says: the Info tab's tags for one file and for a selection, and Auto Tag's rows, sit under category headings (`ui/InfoTab.tsx`, `info/infoModel.ts`, `info/infoTab.ts`, `ui/AutoTag.tsx`, `tags/autoTagModel.ts`).
- One WebUI helper beside `tags/tagCatalog.ts` names a tag outside its list with its category when another category has its name, as **A shared tag name shows its category in text** says, used by the delete confirmation and duplicate review's cards (`tags/tagEditor.ts`, `admin/duplicateReview.ts`).
- `CONTEXT.md`, `README.md`, `docs/architecture.md`, and `docs/domain-inventory.md` describe names within a category, merging within it, and the grouping, and `CHANGELOG.md`'s `[Unreleased]` has a line saying different categories can use the same tag name.

**Traps**

- `newTagNameProblem` and Edit Tag's merge check every category (`tags/tagEditorModel.ts`), and only the WebUI refuses a duplicate category name (`categoryNameProblem`).
- A merge's `WinningCategory` can override the category the rename asked for (`LibraryCatalogSession.cs`).
- New tag name already has a Category select beside it, defaulting to the first category shown, which New tag in this category sets (`ui/TagEditor.tsx`, `tags/tagEditor.ts`).
- The server refuses with "A tag named "X" already exists." and "There's no tag named "X"." (`ServerHostComposition.cs`).
- `ScanAutoTags` reads the names the profile shows, removes duplicates with `Distinct(OrdinalIgnoreCase)`, matches each as a case-insensitive substring of the file name or the path inside the source, and answers each row with no category.
- The Info tab shows one file's tags as `.info-tag` pills in one row, ordered by category without naming it (`ui/InfoTab.tsx`, `info/infoModel.ts`), and a selection's as the summary's shared tags (`info/infoTab.ts`).
- Auto Tag shows one flat row per name, sorted by name, with "Apply {name}" (`ui/AutoTag.tsx`, `tags/autoTagModel.ts`).
- The Tags tab, the Filter tab, and the profile dialog's Tags page already group tags under their categories (`ui/TagEditor.tsx`, `ui/FilterDialog.tsx`, `ui/ProfileDialog.tsx`).
- The delete confirmation reads "Delete tag "{name}"?" though it opens from a chip inside its category (`tags/tagEditor.ts`), and duplicate review's cards read "Tags: a, b" (`admin/duplicateReview.ts`).
- The Library's tiles, menus, and overlay, the Filters line, the player and its menus, popups, toasts, and randomization show no tag names.
- The catalog folds with `ToLowerInvariant`, preset comparison with `ToUpperInvariant`, and Auto Tag with `OrdinalIgnoreCase`, while the WebUI's `tagFold` trims and `namesEqualIgnoringCase`, `tagChangeReloads`, and `tagKeys` don't, and no fixture locks the fold.
- `shared/fixtures/tag-name-order.json` already locks the order of tag names in both languages.
- JavaScript's `toLowerCase` and .NET's `ToLowerInvariant` can differ on a few characters, which the fixture would show (inferred).
- The developer's catalog has no two tags of one name (measured), so nothing changes for it until a name repeats. Movie Metadata from TMDB's directors, beside the 184 People tags, are the first likely pair (inferred).

**Acceptance**

- The server refuses a new tag whose name its category has, takes one another category has, and merges a rename or a move only onto a name its target category has, in catalog session and tag editor route tests.
- Auto Tag gives each of two same-named tags its own row, and applying one adds only that tag, in Auto Tag tests.
- New tag name, Edit Tag, and Edit {n} Tags check names within the chosen category, in Tags screen tests.
- The C# and WebUI folds give the same answers, in tests of both sides reading the shared fixture.
- The Info tab's tags, for one file and for a selection, and Auto Tag's rows list each tag under its own category's heading, in Info and Auto Tag screen tests.
- The delete confirmation and duplicate review's cards name a tag's category exactly when another category has a tag of that name, in tests of the helper and of those screens.
- `dotnet test ReelRoulette.sln` and `npm run verify` pass, and a spot check on the desktop, the iPad, and the phone of the grouping, which is a first pass for the developer to judge: the Info tab of a file with tags in several categories, and Auto Tag's rows.

#### Release checks

- Manual: In the Tags tab, a new tag takes a name another category already has, and the Info tab shows both under their categories.

#### Not included

- Presets a tag delete or merge leaves holding the default filter or another preset's, a known issue in `ISSUES.md`.

### M14e - Movie Metadata from TMDB

- **Status**: ⏳ Planned
- **Goal**: Movies in a source marked as holding them take their title and release date from TMDB, with their genres, directors, collection, and edition as tags, matched by the TMDB id in their paths, at each refresh and on demand.
- **Depends on**: Tag Ids, whose tag ids and names unique within a category the movie's write uses.
- **Design**: **Genres, directors, collections, series, and editions are tags**, **A source can hold movies**, **Movies take their metadata from TMDB**, **Tag categories are added when needed**, **A tag's name is unique within its category**, **TMDB's values win**, **A movie is fetched when it's new, renamed, or six months old**, **A failed fetch waits for the next refresh**, **The TMDB token is the server owner's own**, and **TMDB is credited**, in `docs/design.md`.

#### Decisions

- A movie is a video in a source whose contents are `movies`, with `{tmdb-N}` in its file name or its own folder's name, and its edition is the `{edition-X}` in its file name, as **A source can hold movies** says.
- v0.16.0's one catalog upgrade step, schema 14's from 13, is extended in place, adding:
  - `items.tmdb_id`, the TMDB id the item's metadata was last fetched for, null until then;
  - `items.tmdb_edition`, the edition its path named at that fetch, null for none;
  - `items.tmdb_fetched_utc`, when that fetch was;
  - `items.tmdb_poster_path`, the movie's `poster_path` from that fetch, which TMDB Movie Posters uses;
  - `sources.contents`, `any` or `movies`, `any` by default.
- `tmdb_id`, `tmdb_edition`, `tmdb_fetched_utc`, and `tmdb_poster_path` stay out of the contract, since only the server reads them.
- The source's Holds choice is `contents` in the contract, `any` or `movies`.
- One request fetches a movie: `GET https://api.themoviedb.org/3/movie/{id}?append_to_response=credits&language=en-US`, with the token as `Authorization: Bearer`, never in a URL.
- A fetch maps TMDB's answer and the path:
  - Title from `title`, and Release date from `release_date` when the release date's rule reads it as a day;
  - a title or release date TMDB leaves null, missing, blank, or unreadable is cleared;
  - tags in Genre from `genres[].name`, in Director from the names of `credits.crew` entries whose `job` is `Director`, and in Collection from `belongs_to_collection.name`, each name kept whole and taken once ignoring case;
  - a tag in Edition from the path's `{edition-X}`, such as Theatrical, and none when the path has none.
- The four categories are found by name ignoring case, and one a fetch needs but doesn't find is added after the other categories, as **Tag categories are added when needed** says.
- Each fetched name is matched only within its own category, ignoring case, and a name only another category has becomes a new tag, as **Tag categories are added when needed** says.
- The server makes the id of each tag and category a fetch creates, as Tag Ids decides.
- Each fetch replaces the movie's tags in the four categories with the fetched ones and leaves its other tags, as **TMDB's values win** says.
- A refresh fetches a movie whose `tmdb_id` is null, whose path names another id than its `tmdb_id` or another edition than its `tmdb_edition`, or whose `tmdb_fetched_utc` is more than six months old.
- One fetcher serves the refresh stage and Fetch from TMDB, sending one request at a time between them, so the two never double the request rate or write one movie twice at once.
- Each fetched movie is one transaction: its title and release date, which keep the title's fold and the name sort key as `SetItemsMetadata` does, its TMDB columns, and its tags, with every category and tag it creates.
- Each fetch publishes, from the refresh stage too:
  - `itemMetadataChanged` when the movie's title or release date changed;
  - `itemTagsChanged` with the movie's own added and removed tags when its tags changed;
  - `tagCatalogChanged` once it created a tag or a category.
- Problems that stop fetching leave the rest for the next refresh:
  - no token;
  - the token refused (401);
  - TMDB unreachable: no connection, a 15-second timeout, or three 5xx answers in a row;
  - rate limited: a 429 three times for one movie, each after a 10-second wait.
- A movie TMDB doesn't find (404), or another failure for one movie, counts as failed, and fetching goes on.
- Nothing about a failed fetch is stored: the next refresh tries the movie again.
- The token lives in a `tmdb` section of `core-settings.json` and is never returned: `GET /control/tmdb-settings` answers whether one is set, and `POST /control/tmdb-settings` sets or clears it.
- TMDB work writes counts, status codes, exception types, and elapsed times to `last.log`, never the token, a URL, an item's or a movie's id, a title, or a tag.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Storage server | ⏳ Planned | The schema step, and the source's contents, which restart the refresh when they change. |
| Storage contract | ⏳ Planned | The source's contents in OpenAPI and the server's reading of them, the generated WebUI types, and `docs/api.md`. |
| Storage WebUI | ⏳ Planned | The Holds choice in admin's Sources card. |
| TMDB server | ⏳ Planned | Matching movies by their paths, the TMDB client, the mapping, the movie's write with its tags and their categories, the refresh stage, the token's storage and check, the on-demand fetch, the item summary's count of items in sources of movies, and their `last.log` lines. |
| TMDB contract | ⏳ Planned | The stage in the refresh status, the token's routes, the fetch route, the item summary's count, the generated WebUI types, and `docs/api.md`. |
| TMDB WebUI | ⏳ Planned | Admin's TMDB card with the token and TMDB's credit, the stage in the refresh's progress and summary, and Fetch from TMDB in the library's and the player's menus. |

#### Storage server slice

**Scope**

- The schema step adds the columns Decisions lists, and a new catalog has them too (`LibraryCatalogStore.cs`).
- `SourceContents` beside `SourceMediaTypes` checks and names the source's contents, and the session's source reads and writes carry them (`src/core/ReelRoulette.Core/Library/`, `LibraryCatalogSession.cs`).
- `LibrarySourceService` takes the contents when a source is added or updated, logs a change to them with the source's id and the new value, and starts a refresh, or restarts a running one, as a change to the media types does (`LibrarySourceService.cs`).

**Traps**

- Schema 14's step from 13 adds the title and the release date, and Tag Ids extends it first, so this milestone's part runs after Tag Ids' in the same step.
- `RequirementsBySchemaVersion[14]`, schema 14's step in `UpgradeSteps`, and `CatalogSeed`'s schema 14 arm each change with it, and `WriteEmptyDatabase` writes a new catalog's tables apart from the steps.
- `ALTER TABLE` adds the columns last, and the upgrade chain's tests compare an upgraded catalog's columns with a new one's (`LibraryCatalogMigrationTests`, `CatalogSeedTests.DescribeSchema`), so a new catalog lists them last too.
- `SchemaRequirements` checks only tables and item columns, so `sources.contents` isn't checked as a catalog opens, as `media_types` wasn't.
- Adding a column with a null default rewrites no rows (inferred).
- Schema 14's step, with its indexes, took about 150 ms on a copy of the developer's 49,319-item catalog (measured).
- A source's columns are read by four queries, among them `ReadRefreshSources`, `ReadSources`, and `BuildSourceStats`, and written by `InsertSource` and `UpdateSource`.
- `LibrarySourceService.Update` tells a change by record equality, and a change to the media types calls `RestartForSourceChange`.
- Letting each source take videos only, photos only, or both changed 41 files, +1,043/−284 lines, end to end, the closest model for the source's contents.

**Acceptance**

- A catalog at schema 13 opens and imports upgraded through schema 14's step, with every source's contents `any` and every item's new columns null, in the upgrade chain's catalog upgrade tests.
- Adding and updating a source keeps its contents, and a change to them starts a refresh, in source service tests.
- `dotnet test ReelRoulette.sln` passes, and SystemChecks passes.

#### Storage contract slice

**Scope**

- `contents` in `SourceResponse`, `SourceStatsResponse`, `AddSourceRequest`, and `UpdateSourceRequest`, refused with **400** and a sentence when missing or unknown, as `mediaTypes` is (`shared/api/openapi.yaml`, `ApiContracts.cs`, `LibrarySourceService.cs`).
- The WebUI's source requests send each source's contents as they are, until the Storage WebUI slice offers the choice (`admin/admin.ts`).
- The generated WebUI types, from `npm run generate:contracts`.
- `docs/api.md` documents the contents beside the media types.

**Traps**

- A missing or unknown `mediaTypes` is refused with "mediaTypes must be all, videos, or photos" (`LibrarySourceService.cs`).
- `npm run verify` fails while the generated types are stale.

**Acceptance**

- OpenAPI and the generated WebUI types carry the contents, in contract tests.
- The source routes take and answer the contents, and refuse missing or unknown ones with their sentence, in source route tests.
- `docs/api.md` documents them, checked by reading it.
- `npm run verify` and `dotnet test ReelRoulette.sln` pass.

#### Storage WebUI slice

**Scope**

- Admin's Sources card and its add and edit dialogs offer Holds, Any files or Movies, beside Media types, saved with them (`ui/AdminCards.tsx`, `admin/admin.ts`, `admin/adminModel.ts`).
- `CONTEXT.md`, `README.md`, `docs/architecture.md`, and `docs/domain-inventory.md` describe the Holds choice.

**Traps**

- The media types choice is `MediaTypeSelect`, in the Sources card's add form and in `EditSourceDialog` (`ui/AdminCards.tsx`).

**Acceptance**

- Admin's Sources card adds and edits a source's Holds, in admin screen tests.
- Holds looks right beside Media types, checked in the spot check.
- `npm run verify` passes, and a spot check on the desktop, the iPad, and the phone.

#### TMDB server slice

**Scope**

- `TmdbMoviePath` in `src/core/ReelRoulette.Core/Library/` finds a path's TMDB id in its file name or its own folder's name, and its edition in its file name, with `/` and `\` alike.
- A TMDB client in the server, registered with `AddHttpClient`, sends the token as `Authorization: Bearer`, a user agent naming ReelRoulette and its version, a 15-second timeout, and the caller's cancellation token on every request (`src/core/ReelRoulette.Server/Services/`).
- The mapping from TMDB's answer and the path to the title, the release date, and each category's names, as Decisions says.
- A session write for one fetched movie, in one transaction, as Decisions says (`LibraryCatalogSession.cs`):
  - it finds or adds the four categories, and finds each tag by its folded name within its category, or adds it there;
  - it replaces the movie's tags in the four categories, reading its tags joined to the catalog's by tag id where the tag's category is one of them;
  - it writes the title, the release date, and the TMDB columns;
  - it answers what changed: the metadata, the tags added and removed, and whether it created a tag or a category.
- The `tmdbMetadata` stage, after `nameSortKeys` and before `fingerprintScan` (`RefreshPipelineService.cs`):
  - it reads each video of a source of movies with its path and its TMDB columns, by a query of its own (`LibraryCatalogSession.cs`);
  - it fetches the movies Decisions says, one at a time, through the one fetcher;
  - it counts the movies processed of its total, changed, and failed, as the fingerprint stage counts, and flags each problem that stops it, as the duration stage flags a missing ffprobe;
  - with no source of movies, it completes at once.
- Each fetch publishes its events as Decisions says.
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
- The developer's catalog has a Genre category holding 2 tags, both TMDB genre names, and no category named Director, Collection, Series, or Edition; no other category holds a tag named like a TMDB genre, no tag is named like an edition or holds "collection", and the 145 movie items carry no tags (measured on a copy, 2026-12-08).
- Once Tag Ids lands, a tag's folded name is unique within its category through a unique index on `(category_id, name_fold)`, and an item's tags are held by tag id, so a movie shows the catalog's spelling of each.
- The developer's People category holds 184 tags (measured), so a director whose name is a People tag gets a Director tag of the same name, the library's first likely pair of same-named tags (inferred).
- The server keeps category names unique nowhere, and only the WebUI refuses a duplicate name, ignoring case (`tags/tagEditorModel.ts`), so the write finds a category by its folded name itself.
- Auto Tag creates no categories, and `ItemTagWriter`'s `AddTagIfMissing` and `RemoveTag` are private.
- `RunInTransaction` joins several `Commit`s into one transaction, and only presets and profiles use it (measured: grep).
- `ReadTagEditor` opens its own write connection, so the model for `tagCatalogChanged` is read after the transaction ends, or it waits out the busy timeout against the fetch's own lock (inferred), as `ISSUES.md`'s "Reading the tag model takes the catalog's write lock" describes.
- `itemTagsChanged` holds one added list and one removed list for all its items, so each movie with its own changes needs its own event (inferred).
- A tag or category inserted with `shows_in_new_profiles` 1 and no differing rows shows in every profile and in profiles added later, and a profile that hides a category hides its tags (`ReadHidden`, `profiles/profileVisibility.ts`).
- A new category takes the next sort order, and `ISSUES.md`'s "Renaming a category can give it the same place as another category" concerns the gaps a delete leaves.
- TMDB's genre names hold no comma or ampersand ([movie genres](https://developer.themoviedb.org/reference/genre-movie-list)), and tag names may hold commas.
- No product code uses `HttpClient`: Velopack's update check, through its own client, is the server's only outgoing HTTP.
- An exception that escapes a stage fails the whole run, so the stage catches each request's failure.
- Refresh stages publish no item events today: the WebUI reloads the Library once a run finishes (`events/refreshStatusProjection.ts`, `state/serverConnection.ts`).
- `ReadRefreshItems` reads no paths or metadata.
- The refresh's writes take its `_catalogWriteLock` and `LibraryOperationsService`'s take its `_lock`, which don't exclude each other, so the one fetcher, not those locks, keeps a stage's write and an on-demand write of one movie apart (inferred).
- `SetItemsMetadata` sets `title_fold` and `name_sort_key` with the title.
- `ServerStateService.MaxEventItems` turns an event of more than 1,000 items into `resyncRequired`.
- `ServerLogProvider` takes only warnings and errors from loggers outside the app, as message templates, so .NET's own HTTP logging can't write a URL to `last.log`, while the app's own lines are written formatted.
- `core-settings.json` and its backups take the process's default file mode, as for the control token (inferred: 0644 on Linux).
- A settings section `HasMissingTopLevelSettingsSectionsOrFields` doesn't list makes the server rewrite the file at every start (inferred).
- TMDB's docs mark no field nullable, and don't say what a movie without a collection, a release date, or an overview answers ([movie details](https://developer.themoviedb.org/reference/movie-details)).
- TMDB documents `release_date` as a string, with "1977-05-25" as its example and no format stated ([movie details](https://developer.themoviedb.org/reference/movie-details)).
- TMDB's limit sits "somewhere in the 40 requests per second range" and may change, and no `Retry-After` is documented ([rate limiting](https://developer.themoviedb.org/docs/rate-limiting)).
- TMDB answers 401 code 7 for an invalid token, 404 codes 6 and 34 for an unknown id, 429 code 25 over its limit, and 502, 503, or 504 when its servers fail ([errors](https://developer.themoviedb.org/docs/errors)).
- `GET /3/authentication` answers 200 for a valid token and 401 for an invalid one ([validate key](https://developer.themoviedb.org/reference/authentication-validate-key)).
- The API Read Access Token works as `Bearer` on v3 routes ([authentication](https://developer.themoviedb.org/docs/authentication-application)).
- At 0.2 to 0.5 s a request, the developer's 138 movies take 30 to 70 s to fetch (inferred).
- Tests reach no network, so the client takes a stub HTTP handler.
- CI runs on Windows, so the path matching's tests take `\` too.

**Acceptance**

- A path's TMDB id is found in its file name or its own folder's name and nowhere else, and its edition in its file name, with either separator, in Core tests of the matching.
- TMDB's answers map to the title, the release date, and each category's names as Decisions says, clearing what TMDB leaves empty, in tests of the mapping.
- A fetch adds a missing category and uses an existing one whatever its case, uses a tag of the fetched name in its own category whatever its case, makes its own tag when only another category has the name, replaces the movie's tags in the four categories, and keeps its other tags, in server tests of the movie's write.
- A new category and tag show in every profile, in server tests of the movie's write.
- A fetch keeps the name sort key, and publishes `itemMetadataChanged`, `itemTagsChanged`, and `tagCatalogChanged` only for what changed, in server tests of the fetch.
- A refresh fetches a movie never fetched, one renamed to another id or edition, and one fetched more than six months ago, and leaves the other movies and every other item alone, in refresh pipeline tests with a stub TMDB.
- A movie TMDB doesn't find counts as failed and the stage goes on, while no token, a refused token, an unreachable TMDB, and repeated 429s each stop the stage with its flag and fail no run, in refresh pipeline tests with a stub TMDB.
- Cancelling a run stops its fetching and keeps the movies already written, in refresh pipeline tests.
- The fetch on demand fetches the movies named whatever their state, and skips other items, in server tests of the fetch.
- Saving a token TMDB refuses keeps the one before, the token is never returned, and no `last.log` line holds the token, a URL, an id, a title, or a tag, in settings and logging tests.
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
- The tag catalog, the Tags tab, and the Filter tab follow `tagCatalogChanged` (`tags/tagCatalog.ts`, `tags/tagEditor.ts`, `filter/filterDialog.ts`), so the categories and tags a fetch adds show with no work of their own (inferred).

**Acceptance**

- The TMDB card saves and clears the token, shows whether one is set without showing it, and shows a refused token's failure, in admin screen tests.
- The card shows TMDB's notice and its link, in admin screen tests.
- The stage's progress line and the summary's parts read as Scope says, in refresh status projection tests.
- Fetch from TMDB shows only for items that include one in a source of movies, posts their ids, and pops up its counts or its failure, in library and player screen tests.
- The TMDB card, with its logo, looks right among admin's cards, checked in the spot check.
- `npm run verify` passes, and a spot check on the desktop, the iPad, and the phone: a refresh fills the movies' titles, release dates, and Genre, Director, Collection, and Edition tags, and Fetch from TMDB fills one movie's.

#### Release checks

- Manual: With the developer's own token, a refresh fills a newly added movie's title, release date, and tags from TMDB.

#### Not included

- Movie posters as thumbnails, which is TMDB Movie Posters.
- TV shows, which is TV Show Metadata from TMDB.
- A movie's overview and cast.
- Matching a movie by its `{imdb-tt…}` id, since every movie carries `{tmdb-N}`.

### M14f - TMDB Movie Posters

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
- Tag Ids keys `item_tags`, tag visibility, and stored filters by tag id, so each account's tags need no keys by folded name (inferred).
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

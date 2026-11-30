# ReelRoulette Milestones

This document is the migration planning and verification board for ReelRoulette.
It tracks scope, sequencing, acceptance criteria, and evidence by milestone.

## Planned Releases

An outline of upcoming releases and the milestones each one ships, in order. Each release becomes a new `M*` series when it is promoted.

The WebUI is the only client on every device from v0.15.0, which removes the desktop client. The native Android client is dropped.

- **v0.15.0 — WebUI overhaul**: Make the WebUI the only client: installable, redesigned, with everything the desktop did and an admin section in place of the Operator page. M12a, M12b, M12c, M12d, M12e, M12f1, M12f2, M12f3, M12f4, M12f5, M12f6, M12f7, M12f8, M12g, M12h, M12i1, M12i2, M12i3, M12i4, M12i5, M12i6, M12i7, M12i8, M12i9, M12i10, M12j, M12k1, M12k2, M12k3, M12k4, M12k5, M12k6, M12k7, M12l, M12m, M12n1, M12n2, M12n3, M12n4, M12n5, M12n6, M12n7, M12o1, M12o2, M12o3, M12p, M12q, M12r, M12s, M12u, M12v, M12w, M12t.
- **v0.15.1 — Structured log foundation and code health**: Write `last.log` as structured JSON Lines behind a typed, privacy-safe log API, and tidy the code, the release workflow, and the docs. P27a, P27b, P63, P64, P65, P66, P1.
- **v0.16.0 — Extended metadata**: Give each item a title, year, genre, creator, album or series, and comment, edited in the app, then sync them with the files. P54, P4.
- **v0.17.0 — Playback sessions**: Let the server choose direct, remux, or transcode playback per session, and keep playback history and stream health with it. P2a, P2b, P2c, P2d, P2f, P2g, P2h, P6, P61.
- **v0.18.0 — Structured log migration**: Move every server and WebUI log to the structured API, and filter structured entries in the Log Viewer. P27d, P27e, P27f, P27g.
- **v0.19.0 — Library robustness and speed**: Keep refreshes, thumbnails, and the catalog fast and dependable on a large library over a network share. P10, P33, P35, P58, P59, P60, P62.
- **v0.20.0 — Accounts**: Require an account PIN from other devices, with per-user source access and each account's own library data. P28b, P28c, P28d, P28e, P28f, P28m, P28g, P28h, P28j, P28n, P28k, P28l, P36.
- **v0.21.0 — Interface polish**: Themed tooltips, animations, custom shortcuts, player zoom, and smaller touches across the WebUI. P52, P53a, P53b, P5, P55, P51, P56, P57.
- **v0.22.0 — Face detection**: Detect faces in photos, then in videos. P9a, P9b.
- **v0.23.0 — Desktop app**: Wrap the WebUI in an optional desktop app for native folder browsing and Save as. P50.

## Document Purpose

Use this file for:

- milestone status (⏳ Planned | 🚧 In Progress | ✅ Complete),
- scope and acceptance criteria,
- verification evidence.

Do not use this file for detailed architecture explanation or current capability inventory.

## Ownership Boundaries

- `MILESTONES.md`: roadmap, milestone scope, acceptance gates, verification evidence.
- `MILESTONES-COMPLETED.md`: archive of finished milestones.
- `ISSUES.md`: known bugs, until they are fixed.
- `CONTEXT.md`: current implemented capabilities across the server and the WebUI.
- `AGENTS.md`: agent workflow, boundaries, and doc-discipline rules.
- `docs/domain-inventory.md`: ownership-first implementation surface map.
- `README.md` + `docs/dev-setup.md`: run/setup/verify instructions.
- `docs/api.md` + `shared/api/openapi.yaml`: API behavior and contract source of truth.

## Maintenance Rules

- Keep entries **current-state accurate**: update statuses and evidence as work progresses.
- Keep scope locked to milestone intent.
- Record future work found during a milestone as its own backlog item in `## Planned Milestones`, or as an addition to the existing milestone that will do it. Check existing items first so the work is not recorded twice.
- Known bugs live in `ISSUES.md`, not here. A milestone that fixes one names it by its title in its Scope.
- Record scope boundaries as bullets in the entry's Not included section. When another milestone covers the boundary, name it by its exact title after "which is" (for example `- Rebinding, which is Customizable Keyboard Shortcuts.`), which `check-milestones.ps1` enforces.
- Anything the user wants done later goes into the Scope of the milestone that will do it, an existing related one or a new backlog item, never only into a Not included section. A Not included bullet then names that milestone after "which is".
- Organize milestone sections as:
  - `## Planned Releases`: the release outline at the top of this file; keep it in sync when milestones are added, moved, promoted, completed, or removed.
    - Each release's line is its version and theme in bold, one short sentence on what the release is for, and its milestone IDs in the order they'll be built. Keep the sentence to the theme, about 25 words at most: what each milestone does belongs in its entry, so don't lengthen the sentence as milestones join the release.
    - Every planned milestone belongs to a release: fit a new one to the release whose theme it matches, or add a new release for it.
  - `## Active Milestones`: milestones currently being worked, using `M*` IDs in historical order.
  - `## Planned Milestones`: backlog candidates not yet started, using `P*` IDs in numerical order (for example base phases and lettered sub-slices).
- Finished milestones live in `MILESTONES-COMPLETED.md` under `## Completed Milestones`, newest completions first. These rules apply there too, except that completed entries keep the format they were completed in, including any `Deferrals / Follow-ups` sections, as historical record.
- Keep `## Active Milestones` updated with `Last milestone completed: Mx` so the next `M*` assignment is unambiguous.
- When promoting planned work to active work, assign the next `M*` ID at promotion time and keep planned `P*` IDs stable until then. Promote a planned release as a new `M*` series, with lettered milestones in its outline order.
- When a branch completes a milestone, mark it ✅ Complete with its evidence and leave it in `## Active Milestones`. After the branch's squash merge and the user's spot check on main, the advisor records the check's result and moves the entry to the top of `MILESTONES-COMPLETED.md` as-is: its body unchanged except final-state corrections, newest completions first.
- In an entry's body, do not reference milestone IDs; use milestone names/descriptions (or "this milestone"/"this series") so ID reassignment does not require copy edits.
- ID references are allowed only in milestone section headers, the `Last milestone completed: Mx` tracker line, and the `## Planned Releases` outline.
- A planned milestone never names the schema version number of a step that hasn't landed. It says the catalog moves to the next schema version, with its upgrade step from the version before, so reordering milestones doesn't make it wrong. Versions already in the code, such as the shipped 2→3 step, may be named.
- The Depends on bullet names milestones by their exact titles, which `check-milestones.ps1` enforces, and may end with a condition on starting, as the Entry Format describes.
- Depends on names only milestones whose work this one can't be built without, because it uses their routes, schema columns, components, events, or settings. Order preferences, priority, schema-step order, and fitting around another milestone's choices, such as joining its Esc order, are not dependencies. A backlog item's priority goes in a short clause at the end of its Goal, such as "Low priority, after Animations."
- Keep acceptance criteria testable and outcome-focused (avoid implementation-narrative bloat).
- Keep verification evidence concrete:
  - commands/checks run,
  - artifacts/docs updated,
  - waivers explicitly called out.
- Avoid duplicating architecture/runtime detail already owned by `CONTEXT.md` and docs under `docs/`.
- Prefer referencing owning docs instead of copying long explanatory sections into this file.
- Keep historical entries intact except for final-state correction of inaccurate facts.
- If script names/paths/contracts change, update milestone references to avoid stale guidance.

## Entry Format

Every active and planned entry uses this shape. `check-milestones.ps1` enforces its structure in every active and planned entry: the header bullets, the sections and their order, the Slices table and how it matches the slice sections, each slice's parts, and how the statuses agree. The rules it can't check, such as one fact per bullet, each acceptance criterion naming its tests, and the Traps marks, need a read-through. Entries in `MILESTONES-COMPLETED.md` keep the format they were completed in.

- **Header bullets**, one line each, in this order: Status and Goal, then Depends on when the entry depends on other milestones, and Design when it is built to a design doc. Which release an entry ships in, and in what order, is the Planned Releases outline's job; entries don't repeat it.
  - Depends on names those milestones by their exact titles, joined by commas or "and", each optionally followed by an explanation after ", which", ", whose", or ", so". A condition on starting may close it as a clause after ", and" that starts with a lowercase word, such as ", and it starts only once the new UI has been in daily use". After an explanation, a clause there that starts with a capital letter is read as a milestone title, so it must be one.
- **Decisions**: settled choices that shape more than one slice, each with its reason when it isn't obvious. Write them as settled, without saying where or when they were decided. A choice that shapes only one slice is stated in that slice's Scope.
- **Slices**: a table of each slice, its status, and one line on what it delivers, in the order they land. Each row has a `#### {Slice} slice` section, in the same order, with these parts:
  - **Scope**: what the slice builds, naming the files, routes, and contracts it changes.
  - **Traps**: facts the implementer would otherwise trip on. Mark a fact that was run or measured "(measured)", one measured earlier that promotion couldn't measure again "(measured before promotion)", and one reasoned but not checked "(inferred)"; an unmarked fact was read from the code or docs. Never write "at this edit"; promotion re-checks every fact.
  - **Acceptance**: testable outcomes, each naming the tests or checks that show it. Automated tests plus at most a quick spot check. A criterion about where something sits, in what order, or how it looks names the spot check, not tests, unless the order is the app's own or the look shows a state, as `AGENTS.md` describes.
  - **Evidence**: added when the slice lands, never while it is planned: what ran and its result, measured figures, docs updated, and waivers.
- A slice's status moves on its own. The entry's Status is ⏳ Planned while every slice is, ✅ Complete only when every slice is, and 🚧 In Progress otherwise.
- An entry without slices has `#### Scope`, `#### Traps`, `#### Acceptance`, and `#### Evidence` sections in place of the table and slice sections, with the same rules.
- **Release checks**: one-line checks for the release's testing pass, as `Agent:` or `Manual:` bullets, as `AGENTS.md` describes. They are added to the Release Specific section of `docs/checklists/testing-checklist.md` when the milestone completes.
- **Not included**: one bullet per scope boundary. When another milestone covers it, name that milestone by its exact title after "which is".
- Every entry has Status and Goal, and every slice, or an entry without slices, has Scope and Acceptance. Decisions, Traps, Release checks, and Not included are left out when there is nothing to put in them, and Evidence is left out until the slice lands.
- One fact, decision, or criterion per bullet. Nest a list only under the bullet it belongs to.

## Milestone Template

### Mx - {Milestone Title}

- **Status**: ⏳ Planned | 🚧 In Progress | ✅ Complete
- **Goal**: {one outcome, in a sentence}
- **Depends on**: {exact milestone titles}, then any condition on starting. Leave out when it depends on none.
- **Design**: {the design doc it is built to}. Leave out when there is none.

#### Decisions

- {a settled choice that shapes more than one slice, and why}

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| {Name} | ⏳ Planned | {one line} |

#### {Name} slice

**Scope**

- {what this slice builds, and where}

**Traps**

- {a fact that would trip up the implementer} (measured)

**Acceptance**

- {a testable outcome, and the tests that show it}

**Evidence**

- {added when the slice lands}

#### Release checks

- Agent: {a check an agent can verify from the repo, its docs, or the release workflow's runs}
- Manual: {a check that needs a person, real devices, or the Windows VM}

#### Not included

- {a scope boundary}, which is {covering milestone title}. Leave out the "which is" part when no milestone covers it.

---

## Active Milestones

Last milestone completed: M12u

### M12t - Testing Suite Overhaul

- **Status**: ⏳ Planned
- **Goal**: The testing suite produces clear results that match the WebUI's connection and status handling.
- **Depends on**: WebUI Notifications, Server Shutdown Fixes, and WebUI Admin Section.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Report | ⏳ Planned | A report of what the WebUI shows, and how SSE disconnect closes and reconnects, for each scenario run several times against a running server. |
| Scenarios | ⏳ Planned | The scenarios redesigned against current WebUI behavior, each with its expected WebUI message, checked as part of the suite. |

#### Report slice

**Scope**

- With a running server, which needs the user's approval to start, run each scenario against the WebUI several times.
- Report what the WebUI shows and how SSE disconnect closes and reconnects on each run, so the redesign starts from measured behavior.

**Traps**

- The suite predates the current client connection and status handling and no longer produces clear results.
- With the API unavailable, the WebUI shows "library load failed: HTTP 503" only briefly before settling on "SSE reconnecting..." (measured before promotion).
- WebUI Notifications replaces "SSE reconnecting..." with the indicator's Reconnecting…, and the library keeps its load failure in its body.
- SSE disconnect behaves inconsistently and may need redesigning (measured before promotion).
- The testing suite has five scenario flags: API version mismatch, capability mismatch, API unavailable, missing media, and SSE disconnect.

**Acceptance**

- The report of each scenario's behavior on a running server, naming what the WebUI shows and how SSE disconnect closes and reconnects on each run, is written before the Scenarios slice starts.

#### Scenarios slice

**Scope**

- Redesign the scenarios against current WebUI behavior, define the expected WebUI message for each, and verify the WebUI's behavior as part of the suite.
- The suite runs from the admin section.
- Each scenario shows its expected message under it, labeled "Expected message:": the lasting state the player's indicator shows, or the popup the WebUI sends. The messages come from WebUI Notifications' per-event messages.
- If the redesign changes the scenarios the testing routes under `/control` take, that is a contract change that doesn't only add, and OpenAPI and the admin section change together.
- The API version mismatch and capability mismatch scenarios go, with their flags in the testing contract and the server's handling of them in `ServerHostComposition.cs` and `OperatorTestingService.cs`, since Server and WebUI Cleanup removes the WebUI's compatibility check they exercise. The suite keeps API unavailable, missing media, and SSE disconnect.
- The testing suite's names that still say Operator become plain testing names, since the Operator page is gone: `OperatorTestingService`, the `OperatorTesting*` contract types and OpenAPI schemas, the OpenAPI descriptions of the testing routes that say "operator", the generated WebUI types, and their tests. That is a contract change too, made with the routes' other changes.

**Traps**

- Server Shutdown Fixes changed how event streams close.
- The WebUI doesn't call the testing routes under `/control`, and the Operator page is retired by then, so the admin section, which ships in the same build, is their only caller.

**Acceptance**

- Each scenario lists the expected WebUI message, and the WebUI shows it while the scenario is active, in automated tests that each scenario's simulated server responses make the WebUI show its expected message.
- SSE disconnect behaves the same way on every run, in automated tests that it closes and reconnects the same way on repeated runs.
- Running and resetting each scenario leaves the WebUI connected and working, in automated tests that each scenario sets and resets the server state it describes.
- The testing routes take only the three remaining scenarios, in contract tests of their new shape.
- No testing suite type, schema, or service is named after the Operator, checked by searching `src/` and `shared/` for "OperatorTesting".
- `dotnet test ReelRoulette.sln` and `npm run verify` pass, and one quick spot check of one scenario.

#### Release checks

- Manual: Every testing suite scenario shows its expected WebUI message, and resetting it leaves the WebUI connected.

### M12v - Profile Settings and Presets

- **Status**: ✅ Complete
- **Goal**: Each profile keeps its settings, randomization options, current filter, and shuffle cycle in the library, with library-wide settings and randomization presets, so switching devices or restarting the server keeps them.
- **Depends on**: Library Profiles, whose profiles hold the settings, and Profile Tag and Preset Visibility, whose visibility the new presets use.

#### Decisions

- Everything in the Settings and Randomization tabs is kept in the active profile in the catalog, in place of on each device.
- These stay on each device: the panel's width, the Library grid's row height, the admin section's card layout, which cards and groups are open, mute and the volume, the player's Loop and Autoplay toggles, and the active profile.
- The Settings tab's Developer section moves with the rest, so a profile kept for testing holds its settings, such as not recording plays.
- The panel's Side setting goes, and the panel always sits on the right of the player, as most media sites place it.
- The current filter and the preset it came from are kept in the profile, in place of each device's `filter.appliedByProfile`.
- Settings presets and randomization presets join filter presets: each kind is library-wide, and each profile shows the ones its visibility allows, as filter presets do.
- The Settings and Randomization tabs work as the Filter tab does: their changes wait for Apply, which saves them in the profile.
- Each tab has a heading with its current preset, starred as the Filter tab's is, above two subtabs: Settings and Presets, and Randomization, with the Shuffle cycle card still at its top, and Presets.
- Each Presets subtab works as the Filter tab's, for its own kind's presets: Choose Preset with Load and Update, adding a preset, dragging to reorder, and each row's menu. Preset changes wait for Apply too.
- A preset row's menu has the Filter tab's items. Its Apply works at once, as the Filter tab's does, with no popup and leaving the panel open: it replaces every value with the preset's and remembers the preset in one save, and only then do the values take effect.
- Discard changes and Apply are at the lower right, as in the Filter tab, and are disabled while nothing has changed. There is no Clear all.
- Unsaved changes work as the Filter and Tags tabs' do. They stay while another tab shows, with the same dots and tooltips, and every "Discard changes?" question that covers those tabs covers these too, such as a profile switch's and the update notice's reload's. Discard changes asks nothing.
- The Settings tab previews its changes: each takes effect on this page at once, and only Apply saves it. Discard changes and a reload put the saved values back, and a discarded preview is fully undone, the audio stage included.
- Don't record plays previews too. Loading a settings preset previews its values, and so do the sections' own resets, for loudness, compression, and ambient mode.
- The Randomization tab doesn't preview: picks and the Shuffle cycle card use the applied options until Apply, and the card then reads the cycle again.
- A flagged field holds Apply, as in the Filter tab, By category with no category chosen included. A setting's field still takes a valid value only on Enter, when it loses focus or hides, or when one of the tab's actions is pressed, and that's when it previews. While it's typed, it counts as an unsaved change, as the Filter tab's durations do, so one press of Apply saves it.
- Saved settings no longer show a green check, since Apply saves them and says so.
- Reset now, and Turn off Enhanced audio in the notice, still act and save at once. The Settings tab's unsaved changes stay, with the saved Enhanced audio value as their new baseline. When Turn off can't be saved, off stays as an unsaved change, and nothing sends it again.
- Apply replaces every value in the profile, with any edit made since, after a Load, Default's included, after an Update, and whenever the heading's preset isn't the one the profile remembers. The profile then remembers the heading's preset and has exactly what it holds, apart from those edits, so adding a preset on Default also follows its later updates.
- Otherwise Apply saves only the values that changed, so two pages' changes to different values are both kept.
- Once it has saved, Apply says so and closes the panel as the overlay. An Apply that fails says why and leaves the panel open, with what was saved kept and the rest unsaved.
- While Apply is saving in the Filter, Settings, or Randomization tab, it and Discard changes are disabled with "Saving changes…", from the footer the three share.
- While a tab's Apply, or a preset row's, is saving, Load, Update, Add preset, the drag handles, and every item in a preset row's menu in that tab are disabled with "Saving changes…" too, as is the Filter tab's Clear all, which puts back the saved presets. Otherwise a preset change made meanwhile could be lost or make Apply fail, and a Load could mix with a row's preset. Choosing in Choose Preset, typing a new preset's name, and editing the values or the filter still work, and those edits stay unsaved.
- While any of the three is saving, the picker's profiles are disabled with "Saving changes…", since an Apply normally takes well under a second. While a switch is loading, the three tabs' Apply is disabled with "Switching profile…", and so is a Settings or Randomization preset row's.
- The update notice's reload doesn't wait for Apply: its changes are still unsaved, so "Discard changes?" covers them.
- Each request the three tabs' Apply sends, for presets, Show in, the values, and the Filter tab's default filter, has its own 10 s limit, so one the server never answers can't keep Apply, or the picker, disabled. The presets the Filter tab loads after its writes have the same limit, and it goes on without them.
- Besides Default, the Filter tab changes only by that limit, by "Saving changes…" and "Switching profile…" in its footer, and by blocking Loads, preset changes, and Clear all while it saves.
- When another device deletes the profile while Apply is saving, Apply sends nothing more, and its answer changes nothing and says nothing.
- Adding and updating a preset save the values in the tab, so a page that is out of date can save its older values.
- Updating a settings or randomization preset also updates every profile using it unchanged, which remembers it and still holds its old values, in the same write. A profile that changed anything since applying it keeps its own values and shows the preset starred.
- An open page keeps its values after such an update, and takes the new ones when it next loads or switches to the profile, as with any other change to the profile's values. The preset event still goes out, so the preset lists update and their popups show. Open pages still follow a filter preset's update live, as they do today.
- Such a page shows no star while its values are the saved ones and its profile shows the preset: the server says with the values whether they were the preset's own, unchanged, when the page read them.
- A preset that holds the page's values comes first, though. So one added or updated from the values of a preset that has since been updated or deleted is the one the heading names, and Apply puts the profile on it. With no such preset, deleting the profile's own on this page leaves Default\*, and Apply puts the profile on Default with its values as they were. A preset row's menu goes by the same rule for the saved values.
- The settings and randomization presets each have a built-in Default, first in Choose Preset, holding the app's default values: loading it puts them in the tab, and it can't be updated, renamed, or deleted.
- The filter presets' None is called Default, and keeps what it does: it is the profile's default filter. On it, Load and Update read "Load Default" and "Update Default", and their messages name Default too.
- No preset of any kind can be named Default, in any case, which the WebUI's name check blocks with its usual message.
- A page reads its profile's settings, randomization options, and current filter only when it loads and when it switches profile. Its own Apply updates its settings and options, and the last Apply wins.
- The current filter keeps its own behavior: each change the user makes to it is saved at once, so the last change wins.
- A page doesn't follow another page's change to the profile's settings, options, or current filter until it reloads or switches profile, so two pages on one profile can differ until then.
- Updating a filter preset also gives its new filter to every profile whose current filter is the preset's own, in the same write, so a page load never starts on the old one.
- A page saves the current filter only when the user changes it, so what it only follows or loads never replaces another page's newer filter.
- A current filter saved as its preset's own is stored as the preset has it now, so a page that hasn't heard of the preset's update, or that leaves out the conditions its profile hides, can't save another filter as the preset's own.
- A filter save that fails says why in the notice, one at a time, and the page keeps the filter, which choosing it again saves, unless the profile is read again first.
- Switching profile reads the new profile's saved values and leaves what stays on the device as it is. A profile chosen before any values have been read is a switch too, so it drops the changes its question asked about.
- The device keeps a copy of the theme for a page's first paint, before the profile's values can load, under a key that says so, which the recovery page reads too. The profile's theme is the setting, and the copy follows the saved theme, never a preview, so a reload paints the saved one.
- Nothing plays on values the page doesn't have yet: the first play waits for the profile's values, and values that can't be read never end in a recorded play.
- A random pick, a library tile's play, and a history step wait for the values before they build their request, with Loading… and a play's time limit, and a play that finds no read under way starts one. When they can't be read, the play doesn't start and the notice says "Profile load failed: {why}", or only the pairing prompt shows.
- Auto-Pause starts following once the profile's values are first read, from what shows then, so a mode that arrives with them never pauses the play that was waiting for them.
- A play counts only while the page holds the active profile's values and Don't record plays is off on the page, a preview included, by one check every play uses. Without the values, nothing counts, even a play that doesn't wait for them.
- While the values can't be read, the Library, Filter, Randomization, and Settings tabs say so in place of their contents, so defaults never look like the profile's or get changed in their place. A resync, the server becoming ready, one of those tabs opening, and each play read them again.
- The Settings tab still shows Keyboard shortcuts and Diagnostics, in its Settings subtab, after such a failed read, and while the server is incompatible or has no library, when Diagnostics is most useful.
- A switch stays on the profile until the new one's values come. When they can't be read, the old profile's values, filter, and cycle all stay together, and the notice says "Switching profile failed: {why}".
- Picks on one profile run one at a time, from reading its cycle to saving the pick, so two devices picking at once never pick from the same cycle.
- What updates live today still does, such as the preset lists and their Other devices popups, and the profile list on `profilesChanged`.
- Each profile has one shuffle cycle, kept in the catalog, so a server restart keeps it, every device on the profile shares it, and a pick on one device updates the cycle on the others at once.
- No pick is dropped for being past the window, so picks made with a shorter window leave a longer one's cycle whole, and a wider window brings older picks back. Only a new cycle and Reset now clear picks.
- Show seconds moves from Notifications to the end of Appearance, as `appearance.showSeconds`, with the hint "Adds seconds where times are shown." Admin's Connected clients follow it too, Copy included. API events, the Log Viewer, and Stats' exact times always show seconds.
- Nothing carries over from the devices: each profile starts with the default settings and options, since the user is the only known user.
- The catalog moves to the next schema version once, with one upgrade step from the version before for everything this milestone keeps, so export, import, backups, and restore carry it with the library.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Report | ✅ Complete | A report on what moves, how the catalog keeps profile state, the three kinds of presets, and the shuffle cycle, and how the WebUI shows the new presets, written before the Storage slice. |
| Storage | ✅ Complete | The catalog's upgrade step and the server services that keep each profile's settings, options, current filter, and shuffle cycle, and the settings and randomization presets. |
| Contract | ✅ Complete | The routes and events for profile state, the new presets, and the shuffle cycle in OpenAPI, the generated WebUI types, and `docs/api.md`. |
| Profile settings | ✅ Complete | The Settings and Randomization tabs read the profile and save to it with Apply, with their presets in code the Filter tab shares, the new presets on Edit Profile's Presets page, the panel always on the right, and the live shuffle cycle. |
| Profile filter | ✅ Complete | The current filter and its preset kept in the profile, in place of on each device. |

#### Report slice

**Scope**

- List every setting in the Settings and Randomization tabs and every per-device key the WebUI keeps, each marked as moving to the profile or staying on the device by this milestone's Decisions.
- Design the catalog's tables for each profile's settings, randomization options, current filter and its preset, and shuffle cycle, and for the settings and randomization presets with their visibility, and the upgrade step that adds them.
- Measure the cost of saving the shuffle cycle on each pick, and the size of one profile's cycle, on a copy of the user's catalog.
- Decide how the random pick, cycle, and reset routes name the profile whose cycle they use, and what a request that names none uses.
- Decide the event a pick publishes so the other devices on the profile update their cycle, and how writes of a profile's settings, options, and current filter avoid making other pages apply them.
- Describe how the Settings and Randomization tabs pick, update, add, and delete their presets, following the Filter and Library tabs' preset dropdown, and how Edit Profile's Presets page shows the new kinds.

**Traps**

- The WebUI keeps about 40 per-device keys, such as `playback.autoplayMode`, `randomization.options`, `panel.side`, and `filter.appliedByProfile` (measured).
- Every random pick and cycle read sends the Randomization tab's options as `options`.

**Acceptance**

- The report is written before the Storage slice starts. It lists every setting and per-device key with where it goes, the catalog's tables and upgrade step, the measured cost of saving a pick and the size of a cycle, how the routes name the profile, the cycle event, how profile writes stay off other pages until they reload, and how the tabs and Edit Profile show the new presets.

**Evidence**

- The report below was written before the Storage slice started, from reading the server, two read-only investigations of the WebUI (its stored settings, and its presets, profiles, and cycle card), and measurements on a copy of the developer's live catalog.
- The WebUI keeps 45 settings under `rr_device.` in `localStorage`, plus the raw ids `rr_clientId` and, in `sessionStorage`, `rr_sessionId`; nothing else stores anything (measured).
- These 25 keys move to the profile:
  - Settings tab, Playback: `playback.autoplayMode`, `playback.advanceAfter`, `playback.loopStopsAutoplay`, `playback.playBehavior`, and `player.seekStep`.
  - Settings tab, Audio: `audio.volumeStep`, `audio.enhanced`, `audio.normalization`, `audio.normalizationSettings` (target, manual target, boost limit, limiting), `audio.compression`, and `audio.compressionSettings` (strength, and Custom's six values).
  - Settings tab, Player controls: `playerControls.hide`, `playerControls.hideAfter`, and `playerControls.keepWhilePaused`.
  - Settings tab, Appearance: `appearance.theme`, `appearance.ambient`, `appearance.ambientSettings` (six sliders), `appearance.tileNames`, and `appearance.showSeconds`, which was `notifications.showSeconds` in Notifications until it moved.
  - Settings tab, Notifications: `notifications.popups` (Show popups, the five kinds, the position, fullscreen, and the time).
  - Settings tab, Panel: `panel.autoPause`.
  - Settings tab, Developer: `developer.dontRecordPlays` and `developer.layoutMeasurements`.
  - Randomization tab: `randomization.options`, with Shuffle, Remember plays for, Spread by folder, Spread by tags, All tags or By category, the chosen categories, and the four Favor options.
  - The current filter: `filter.appliedByProfile`, which holds each profile's filter, its preset, and whether it was the preset's own filter, unchanged.
- `panel.side` goes, with its readers in the panel, the stage, the player, the layout measurements, and the styles.
- These 11 keys stay on the device by the Decisions: `panel.width`, `library.rowHeight`, `admin.layout`, `randomization.cycleOpen`, `filter.expandedTagCategories`, `tags.expandedCategories`, `player.volume`, `player.muted`, `player.loop`, `player.autoplay`, and `profiles.active`.
- These 8 keys stay too, since they are in neither tab and aren't part of the filter: `panel.open`, `panel.tab`, `library.controlsCollapsed`, `library.sort`, `stats.exactTimes`, `notifications.recent`, `admin.duplicateDefault`, and `tags.scanFullLibrary`.
- `rr_clientId` and `rr_sessionId` stay: they identify the device and the page, and hold no setting.
- The rest of the two tabs stores nothing: Reset now, Keyboard shortcuts, Diagnostics, the sections' own resets (loudness, Custom compression, and ambient), which stay, and Reset this device's settings, which goes.
- No stored setting's default, and no control in either tab, depends on the device. Device differences only change what a shared value does, such as Auto-Pause's Responsive, Theme's System, and Enhanced audio on iOS, where turning it off hides the volume slider.
- How the catalog keeps it, all added by one upgrade step to the next schema version, where each profile starts with the defaults and an empty cycle:
  - `profiles` gains `settings` and `randomization`, each a JSON object that starts empty, where a missing value is at its default, with `settings_preset_id` and `randomization_preset_id`, null for Default. As columns of its row, they go with a deleted profile.
  - `profiles` gains `current_filter`, null while the profile is on its default filter, `current_filter_preset_id`, and `current_filter_unchanged`, the three parts of today's record.
  - `presets` gains `kind`, `filter`, `settings`, or `randomization`, with every stored preset a filter preset, and `filter_state` becomes `content`.
  - One table for the three kinds lets the visibility tables, routes, and lists take the new presets as they are, since preset ids are unique across kinds. Names are unique, and the order is kept, within a kind.
  - `profile_picks` holds each profile's picked items and when each was picked, keyed by profile and item, and `profile_recent_picks` its last 16 picks with their folders.
  - Deleting a profile deletes its rows in both tables, and deleting an item deletes its picks.
- The server keeps the settings and randomization values as the WebUI names them, and checks only that they are objects. The WebUI is their only reader and knows their defaults and ranges, as it does today, and the randomization values keep what the pick options leave out, such as the chosen categories while Spread by tags is off.
- A save names only the values that changed. The server merges them into the stored objects, objects inside them included, so two pages changing different values both keep their change.
- The shuffle cycle has no copy in memory: each pick and cycle read takes the profile's picks from the catalog, and each pick saves what it changed, so an import, a restore, a restart, or a deleted profile leaves nothing to clear.
  - `ForgetPicks`, the dropping of devices past their window, and each memory's last pick time and window go. So does the stored last pick, which is always the newest of the last 16 picks whenever it can matter.
  - The per-set cache of folders and tags and its signature go too: without tag spread the signature costs as much as the work the cache saves.
  - A pick whose save fails still plays, with a `last.log` warning, and isn't remembered.
- On a copy of the developer's live catalog: 110,309,376 bytes, 49,693 items, of which 49,641 are eligible under the default filter, 4 profiles, 31 presets, schema version 11, with a .NET program that runs the catalog session and the pick engine and writes the designed tables through the session's connection settings (measured):
  - Today a pick reads its candidates in 65 ms, or 128 ms with tag spread, and picks in 7 ms, or 15 ms with tag spread.
  - Saving a pick takes 26 ms at the median, with 1,000, 24,820, or 49,441 picks stored, as recording a play does today. It writes 17 KB to the write-ahead log, and a recorded play 25 KB.
  - Reading a profile's picks takes 0.6 ms with 1,000 stored, 7 ms with 24,820, and 14 ms with 49,441.
  - A profile's full cycle takes 4.7 MiB, about 100 bytes a pick.
  - Starting a new cycle, which deletes every eligible pick, takes 0.21 s with 49,641 of them, once a cycle, and a reset takes 26 ms.
  - Without tag spread, a pick takes 7.5 ms with the cache and 13.8 ms when it is built again, 6.2 ms of which is the signature, so dropping both costs about 0.1 ms. With tag spread it costs about 5 ms.
- A pick's read, engine, and save add up to about 100 ms, or 115 ms near the end of a full cycle, against about 73 ms today (inferred from the measurements).
- How the routes name the profile:
  - `POST /api/random`, `POST /api/random/cycle`, and `POST /api/random/reset` use the cycle of the profile their `profileId` names. `clientId` leaves all three, since nothing else needs it.
  - A request that names no profile, or one the library doesn't have, uses the default profile's cycle, as it uses its view of the library.
  - `GET /api/profiles/{profileId}/state` answers the profile's settings and randomization values, each with its preset, and its current filter. `POST /api/profiles/{profileId}/values` saves changed values of one kind, or with `replacesAll` every one, with the preset they came from, and `POST /api/profiles/{profileId}/filter` saves the current filter. Each answers 404 for a profile the library doesn't have.
  - Default's values are none, so after Default is applied, each value is at its default, and a default changed later reaches the profile.
  - `GET /api/presets` answers every kind's presets, each with its `kind` and its `filterState` or its `values`, and the preset routes take the new kinds. Default is never stored, so no route can update, rename, or delete it.
- The cycle event is `randomCycleChanged`, with the `profileId` whose cycle changed, published after each pick and each reset.
  - It carries no numbers, since they depend on each page's own filter and options. While its Randomization tab shows, a page on that profile reads its cycle again, one read for a burst.
  - It carries no `clientId`: a page reads for its own picks too, since tabs in one browser share the client id.
- How profile writes stay off other pages:
  - Saving values and saving the current filter publish nothing, and neither `GET /api/profiles` nor `profilesChanged` carries any of it.
  - A page reads the state only when it loads and when it switches profile, or after a read that failed, never for a reconnect or a resync.
  - A page saves its current filter only when the user changes it, not whenever the applied filter changes, as the store's effect does today, so loading, following a preset, or a tag rename never writes over another page's newer filter.
  - A tag rename or delete rewrites each profile's current filter in the catalog, as it rewrites presets and default filters, and publishes nothing for it, since pages already take the change from the tag events.
- The Settings and Randomization tabs show their presets as the Filter tab does, by the Decisions above, in place of the Preset section, with its Manage presets group, that this report first proposed. These parts of it still hold:
  - Each heading names its preset as the Filter tab's does: Default for the default values, else the first preset shown with the same values, else the preset the values came from, starred, or Default starred when the profile doesn't show that preset.
  - Names follow the filter presets' rules within their kind, and no preset of any kind can be named Default. No two presets of a kind can hold the same values, and none the default ones. The WebUI blocks these, as fields and buttons do for filter presets.
  - Another device's change to these presets updates the list and pops up as for filter presets, naming the kind, such as `Settings preset "Night" updated on another device`.
- Edit Profile's Presets page lists the presets under Filter presets, Settings presets, and Randomization presets, each only when it has any, and Select all and Select none cover them all. Show in works as it does for filter presets, and Default is never in the lists.
- What the Profile settings and Profile filter slices have to handle:
  - The theme is the only setting applied before any server response: `index.html`, and the server's recovery page, read `rr_device.appearance.theme` before they paint, and `verify-build-output.mjs` fails the build without `index.html`'s script.
  - Random and a library tile can play before any profile data arrives, so a play could use default options, or count on a profile that doesn't record plays (inferred). The first library query goes out before the profile list is even requested.
  - Each setter saves as it sets, and some do more, such as restarting the player controls' countdown, showing a sample popup, or replacing the video element as Enhanced audio turns off. Values a page loads need a way in that saves nothing, all together, before `profileSwitched` goes out.
  - Enhanced audio turned on by a load has no tap for the browser's audio rules, so it has to start at the next tap, as it does on a page load (inferred).
  - Number fields keep their own copy of their text and follow a new value only when their `revision` changes, which Advance after and Hide after don't pass.
  - An ambient slider sets its value on every step of a drag.
  - Edit Profile sends its whole list of hidden presets, so it has to name every kind's, or a save would show the ones it leaves out.
  - A cycle answer isn't checked against the profile it was asked for, so a late one could show the old profile's numbers after a switch (inferred).
  - "Forgets this device's picks and starts a new cycle." beside Reset now names the device too.

#### Storage slice

**Scope**

- The catalog's upgrade step adds the tables the report designed.
- Each profile's settings, randomization options, current filter and its preset, and shuffle cycle are read and written through the catalog session.
- Settings presets and randomization presets are added, updated, renamed, reordered, and deleted as filter presets are, with the same visibility.
- Deleting a profile deletes its state and its cycle.
- A random pick, a cycle read, and a reset use the profile's cycle, kept in the catalog, and each pick publishes the cycle event the report decided.
- A catalog import or a backup restore brings the new library's profile state and cycles, in place of forgetting the pick memories.

**Traps**

- `LibraryPlaybackService` keeps each device's pick memory in memory, keyed by `clientId` (`_deviceRandomPickMemories`), and drops a device's memory once its last pick passes its window.
- `RandomPickMemory` holds each picked file's id and when it was picked, the last pick, the last 16 picks Spread looks at, the last pick's time and window, and a cache of the eligible set that is worked out again per set.
- A replace calls `LibraryPlaybackService.ForgetPicks()` after the new library opens.
- `profiles` keeps a profile's id, position, name, color, whether it follows every source, and its default filter, and `presets` keeps each filter preset by position with its name, filter, id, and whether new profiles show it.
- Each play already writes to the catalog through `POST /api/record-playback`, so a write per pick adds no new kind of write.
- A write through the catalog session schedules a catalog backup, after the backup gap.

**Acceptance**

- The upgrade step adds the tables to a catalog from the version before, keeping its items, presets, and profiles, in catalog migration tests.
- A profile's settings, options, current filter, and preset are kept across a server restart, in server tests for profile state.
- Settings and randomization presets are added, updated, renamed, reordered, deleted, and shown by visibility as filter presets are, in server tests for each kind.
- Updating a settings or randomization preset gives its new values to each profile using it unchanged, and a profile that changed anything keeps its own, in server tests for each kind.
- A profile's shuffle cycle is kept across a server restart, and two devices on one profile share it, in server tests for random picks.
- Picks made at once on one profile each pick from the cycle the one before left, in server tests for random picks.
- A pick publishes the cycle event for its profile, in server tests for random picks.
- Deleting a profile deletes its state and cycle, in server tests for profile deletion.
- An import or a restore brings the new library's profile state and cycles, in server tests for running-server import.
- `dotnet test ReelRoulette.sln` passes.

**Evidence**

- The catalog moves to schema version 12 in one step, which keeps its items, presets, and profiles and starts each profile on the defaults with no picks, in `LibraryCatalogMigrationTests`, whose upgrade tests also compare every older version's result with a new catalog's schema.
- On a copy of the developer's live catalog, the upgrade took 31 ms and kept its 49,693 items, 4 profiles, and 31 presets, each a filter preset (measured).
- On that copy, a whole pick, its candidates, read, engine, and save, took 109 ms at the median, and 127 ms near the end of a full cycle, before the sort below went. The pick that starts a new cycle took 271 ms. Deleting an item's picks finds them by their key (measured).
- Each profile's settings, options, and current filter are kept across a restart, and a save changes only what it names, within groups too, in `LibraryProfileStateTests`.
- Replacing every value remembers the preset they came from, even one that is gone, a change made in the profile doesn't reach the preset, and Default puts every value back, in `LibraryProfileStateTests`.
- A read says whether each kind's values are still exactly their preset's, or Default's, worked out in the query that reads them, in `LibraryProfileStateTests`.
- Updating a settings or randomization preset gives its new values to the profiles that remember it and still hold its old values, in the same transaction, and publishes only the preset's event. The tests, for each kind in `LibraryProfileStateTests`, include a value changed and changed back, a changed value, Default, another preset with the same values, and a page's later save over the new values.
- Values are compared as JSON values, not as text, so their order and spacing don't matter.
- How values merge and compare is locked to `shared/fixtures/profile-values.json` in both languages, by `LibraryProfileStateTests` and `profileValues.test.ts`. A deliberate break in each language's merge and comparison is caught (measured).
- A current filter saved as its preset's own after the preset was updated is stored as the preset has it now, and any other as it was sent, in `LibraryProfileStateTests`, which failed before the change (measured).
- Picks on one profile run one at a time, since one lock holds from reading the cycle to saving the pick. 12 picks started together each pick a different file and leave the cycle at 12, in `LibraryPlaybackServiceTests`, which fails with no lock, with the cycle read before it, or with the pick saved after it (measured).
- None of those writes publishes an event. When only current filters name a tag, its rename and its delete rewrite them without a `profilesChanged`, in `LibraryProfileStateTests`, which fails when one goes out (measured).
- Settings and randomization presets are added, updated, renamed, reordered, deleted, and shown by visibility, apart from the other kinds, and no write can name Default, in `PresetKindTests`, for each kind.
- Any object is taken as a settings or randomization preset's values, so two can hold the same ones. Blocking that is the WebUI's, since it alone knows the values' defaults.
- A cycle depends only on its profile, and is kept across a restart, in `LibraryPlaybackServiceTests`. The same tests cover a new cycle, the last 16 picks, in order and with their folders, a reset, and picks of a deleted item or profile.
- Picks with a 7-day and a 30-day window leave the cycle of a page without a window whole, and a file picked again counts once, or again when its last pick is past the window, in `LibraryPlaybackServiceTests` and `RandomPickShuffleTests`, where three tests failed with the picks past the window dropped (measured).
- Random selection's candidates come in no set order. Sorting them by id had only kept the removed signature stable. On a new copy of the developer's live catalog, with 49,641 eligible files, a whole pick takes 97 ms at the median without the sort and 109 ms with it, and with tag spread 185 ms and 208 ms (measured).
- A pick whose save fails still plays, with a `last.log` warning, and a reset that can't be saved answers 500 with "The server couldn't write to the library.", in `LibraryPlaybackServiceTests` and `ProfileRouteTests`.
- A pick whose file a refresh removed meanwhile saves nothing, in `LibraryPlaybackServiceTests`.
- Each pick and each reset publishes `randomCycleChanged` with its profile, and a cycle read or a pick that finds nothing publishes nothing, in `ProfileRouteTests`.
- An import and a restore each bring the new library's profile state and cycles, and the old library's are gone, in `LibraryImportTests`.
- The preset code moved from `ServerStateService` to `LibraryPresetService`, and the existing preset tests pass against it. `ServerStateService` no longer needs the catalog.
- What a profile keeps is read and written by `LibraryProfileService`, which already had the write helper and the refusals it needs, rather than by a service of its own.
- The new tests caught 28 deliberate breaks, one at a time, such as a save that replaces a whole group, a deleted profile that keeps its picks, a pick that publishes nothing, and a preset update that reaches a changed profile. Those for replacing every value and for `unchanged`, here and in the Contract slice, caught 7 more (measured).
- `dotnet test ReelRoulette.sln` (1,029 tests) and the system checks pass.
- `CONTEXT.md`, `docs/architecture.md`, `docs/domain-inventory.md`, and `docs/dev-setup.md` describe what each profile keeps. `CHANGELOG.md` got only the shuffle cycle, and the rest came with the slices that show it.
- The user's spot check on main after `50a3b7f5` passed. It covered the live library opening after its upgrade to schema 12, and the shuffle cycle carrying on after a server restart.

#### Contract slice

**Scope**

- The routes for reading and writing a profile's settings, randomization options, and current filter, and for the settings and randomization presets, with the shapes the report decided.
- The random pick, cycle, and reset requests name the profile whose cycle they use, in place of keying it by `clientId`.
- The cycle event and its payload.
- `shared/api/openapi.yaml`, the generated WebUI types through `npm run generate:contracts`, and `docs/api.md` change together.

**Traps**

- `RandomResetRequest` has only `clientId`, "The device whose Shuffle memory to clear.".
- The random pick and cycle requests already take an optional `profileId` for the profile's sources.

**Acceptance**

- The contract matches the server's routes and events, in server tests that call each new route.
- `npm run generate:contracts` leaves the generated types matching the contract, checked by `npm run verify`.

**Evidence**

- `GET /api/profiles/{profileId}/state`, and the `values` and `filter` writes under the same path, read and write what a profile keeps, in `ProfileRouteTests`. A `values` write changes only what it names, or with `replacesAll` replaces every value and remembers its `presetId`. The tests cover their schemas, that they publish nothing, and each refusal with its status and reason.
- A profile that adds a preset and replaces its values with it takes a later update of the preset from another profile, in `ProfileRouteTests`.
- The values in those routes and in the new presets are untyped objects in OpenAPI (`ProfileValues`), since only the WebUI reads them, and it knows their names, ranges, and defaults.
- `GET /api/presets` answers every kind's presets, each with its `kind` and its `filterState` or its `values`. Add and reorder take the `kind`, and refuse one the server doesn't know, in `PresetRouteTests`, which also checks that the contract's kinds are the server's.
- `UpdatePresetFilterRequest` is now `UpdatePresetRequest`, since it can carry values too.
- `POST /api/random`, its cycle read, and its reset use the cycle of their `profileId`, or the default profile's without one or with one that is gone, in `ProfileRouteTests`. `clientId` is gone from `RandomRequest` and `RandomResetRequest`, so a reset now starts over only its own profile's cycle.
- `RandomCycleChangedPayload` is in the event schema, and `ProfileRouteTests` checks the published event against it.
- The server keeps 512 events to replay, up from 256, since each pick now publishes one.
- Only a null filter puts a profile on its default filter. A filter whose `filterState` is missing, null, or not an object answers 400 and changes nothing, in `ProfileRouteTests`, which failed when a missing one cleared the filter (measured).
- The WebUI changes only what the contract needs, with no change to what it shows: preset adds and reorders send their `kind`, a reset sends the active profile, and picks no longer send a `clientId`. The fake preset server in its tests refuses an add or a reorder without a kind, as the server does.
- Its `last.log` lines also leave profile ids out of the new routes, in `serverRequest.test.ts`, which fails with the routes left out (measured).
- The new tests caught 7 deliberate breaks in the handlers, one at a time, such as a reset that ignores its profile and a list with only filter presets (measured).
- `dotnet test ReelRoulette.sln` (1,029 tests) and `npm run verify` (3,211 tests) pass, with the generated types matching the contract.
- `docs/api.md`, `shared/api/openapi.yaml`, `CONTEXT.md`, and `docs/domain-inventory.md` describe the routes and the event.

#### Profile settings slice

**Scope**

- The Settings and Randomization tabs read the active profile's settings and options when the page loads and when it switches profile, and Apply saves each tab's changes in the profile, by the Decisions.
- The Settings tab previews its changes, and the Randomization tab doesn't.
- Each tab gets its heading, its two subtabs, its Presets subtab with its kind's presets and its built-in Default first, and its Discard changes and Apply.
- The subtabs, heading, Presets subtab, footer, and preset changes that wait for Apply are code the Filter tab uses too, moved from it rather than copied. The Filter tab looks and behaves as it did, apart from what the Decisions name.
- The tabs' wording, with "options" in place of "settings" for Randomization:
  - The Settings subtab ends "Changes show on this page right away. Apply saves them in this profile.", and the Randomization subtab "Apply saves these options in this profile, and random picks use them from then on."
  - Apply pops up "Settings applied." or "Randomization options applied."
  - The new preset's heading is "Create New Preset From Current Settings" or "Create New Preset From Current Options".
  - Update on Default is disabled with "Default can't be changed."
  - Add preset and Update are disabled with "Change the settings to save them as a preset.", `Preset "Night" already has these settings.`, or "A preset this profile hides already has these settings."
- A field that holds an action gives "Correct Advance after to apply." or "Correct Advance after first.", with its own name, and By category "Choose at least one category to apply." or "Choose at least one category first." The move to it shows its subtab and opens the group around it.
- A preset row's menu reads "Load into settings" and "Update from settings", or "options". Its Apply, with the `check` icon, shows while the profile isn't using the preset without a star, and is disabled with "Apply or discard the Settings tab's changes first", or the Randomization tab's, while the tab has changes.
- Presets that would take each other's names or values block Apply with the Filter tab's notice, which says "values" in place of "filters".
- The two tabs don't load the presets as they open, since each preset event and resync already does.
- The panel's dots, their tooltips, and every "Discard changes?" question cover both tabs.
- Developer's Reset this device's settings goes, since the Default settings preset puts the settings back.
- Edit Profile's Presets page lists the presets in three groups, Filter presets, Settings presets, and Randomization presets, each only when it has any, with the same visibility.
- The panel's Side setting goes, and the panel always sits on the right; `panel.side` and the code for a left panel go.
- The Shuffle cycle card drops "On this device. A server restart starts a new cycle." and "Shuffle is off, so files can repeat.", and updates on the cycle event for its profile.
- The tabs' text that says settings and options apply at once and are kept on the device says how they apply and that they are kept in the profile.
- Show seconds moves to the end of Appearance, with its new name and hint, and admin's Connected clients follow it.
- The Developer settings' text that names the device, such as "Don't record plays on this device", names the profile.
- What stays on the device by this milestone's Decisions keeps its per-device key.

**Traps**

- The Randomization tab ends "Options apply at once and are kept on this device.", and the Settings tab "Settings apply at once and are kept on this device."
- Developer's Reset this device's settings clears every per-device setting except the Developer ones, and reloads.
- `GET /api/presets` answers every kind's presets, and a settings or randomization preset has no filter, which reads as the default filter. All filter code has to take only the filter presets, while Edit Profile and the preset events need every kind.
- Settings and options read during startup, such as the theme and the player controls' timeout, apply before the profile's values can load (inferred).
- The audio stage starts only as a tap's `pointerup` or a key goes by, which comes before the click on Discard changes or Load. Enhanced audio that either turns back on would stay silent until the next tap, so it has to start within that press (inferred).
- A setting's field puts back its value as it loses focus. A click on Apply drops text that isn't valid first, but a tap on iOS, which leaves the field focused, can still find it flagged (inferred).

**Acceptance**

- Apply saves a tab's changes to the profile, and another page on the profile shows them after a reload or a profile switch, not before, in WebUI tests for profile settings.
- A Settings change takes effect on the page and is saved only by Apply. Discard changes, a profile switch, and a reload put the saved values back, the audio stage and the startup theme included, in WebUI tests for previews.
- A Randomization change reaches picks and the Shuffle cycle card only after Apply, which then reads the cycle again, in WebUI tests for the Randomization tab.
- Two pages' Applies of different values are both kept. After a Load, Default's included, Apply replaces every value, with any edit made since, and the profile remembers the preset, in WebUI tests for each tab's presets and server tests for profile state.
- An Apply that the server refuses part way says why, keeps what was saved, and leaves the rest unsaved, in WebUI tests for each tab's Apply.
- Each tab's unsaved changes stay while another tab shows, show the same dots and tooltips as the Filter tab's, and are covered by every "Discard changes?" question, in WebUI tests for unsaved changes.
- A flagged field, or By category with no category chosen, holds Apply, in WebUI tests for each tab's fields.
- Reset now, and Turn off Enhanced audio in the notice, act and save at once and keep the tab's unsaved changes, in WebUI tests for each.
- Keyboard shortcuts and Diagnostics show in the Settings subtab after a failed read, with an incompatible server, and without a library, in WebUI tests for profile state.
- Switching profile shows the new profile's settings and options and keeps the device's volume, mute, panel width, and row height. A switch that fails keeps the old profile's values, filter, and cycle together, in WebUI tests for profile switching.
- No play starts before the profile's values have been read, and a play counts only while the page holds them and Don't record plays is off on the page, even a play that doesn't wait for them, in WebUI tests for the first play.
- Each Presets subtab loads, updates, adds, reorders, renames, and deletes its presets, all waiting for Apply, in WebUI tests for each tab's presets.
- Loading Default puts the default values in the tab, and Default can't be updated, renamed, or deleted, in WebUI tests for each tab's presets and server tests for each kind.
- A page using a preset unchanged shows no star after another device updates it, until something changes on the page, in WebUI tests for each tab's heading.
- While one of the three tabs' Apply is saving, its footer and the picker's profiles are disabled, saying why. While a switch is loading, none of the three Applies can start, in WebUI tests for each tab.
- Each request of the three tabs' Apply gives up after 10 s, saying so, and Apply can be pressed again, in WebUI tests for each tab.
- The Filter tab's existing tests pass, apart from what the Decisions change.
- Edit Profile's Presets page lists the three groups and sets each new preset's visibility, in WebUI tests for profile visibility.
- Show seconds has its hint and adds seconds to the bell's list and to admin's Connected clients, Copy included, in WebUI tests for the Settings tab, the notifications, and admin. It is in Appearance, in the spot check.
- The panel sits on the right with no Side setting, in WebUI tests for the panel.
- The Shuffle cycle card updates when another device on the profile picks, in WebUI tests for the cycle card.
- `npm run verify` passes.

**Evidence**

- The Filter tab's presets, heading, and footer, and their styles, moved to code all three tabs use, in `src/presets/`, `src/ui/PresetTab.tsx`, and `src/text/names.ts`. The Filter tab's tests changed only in selectors and imports, apart from three filter versions of the moved functions that its tests call, now in `src/test/filterPresets.ts`.
- 23 settings and the randomization options are read from the profile, in the Settings and Randomization tabs' tests. Each is held as the tab has it and as it's saved. Settings take effect from the first, and picks, the cycle card, and the Random line use the saved options, in `profileValues.test.ts`, `appStore.test.ts`, and the Randomization tab's tests.
- Apply saves only what changed, within groups too, or every value with its preset, and says so, in `valuesTab.test.ts`. The same tests cover a refused, unreachable, or unanswered save at each step, and changes to the values and a value saved at once while Apply runs.
- Each tab's heading, buttons, popup, overlay, menu, and Presets subtab work as the Decisions and Scope say, in `valuesTabs.test.ts`, for both tabs. The dots and their tooltips are in the panel's tests.
- A preset added on Default and then updated from another profile updates the first profile, all the way through both tabs, in `valuesTabs.test.ts`, which fails when Apply replaces every value only after a Load or an Update (measured).
- A page using a preset unchanged shows no star after another device updates it, until something changes, and an Apply of only preset changes adds none, in `valuesTab.test.ts`. The last failed before its fix (measured).
- Once its preset is deleted here or elsewhere, or updated on another device, adding a preset from the same values, or updating another with them, names that preset. Apply puts the profile on it, and its row's menu has no Apply, in `valuesTab.test.ts`, where all four tests failed before the fix (measured).
- While Apply is saving, Load, Update, Add preset, the drag handles, and a preset row's whole menu are disabled in each of the three tabs, in `valuesTabs.test.ts`, and the menu during a row's Apply too, in `valuesTab.test.ts`. The Filter tab's Clear all is disabled too, in `valuesTabs.test.ts`. All six tests failed before their change (measured).
- "Settings applied." leaves the server's default-settings warning up, in `valuesTabs.test.ts`, which failed while both used one key (measured).
- Choosing another profile before any values have been read drops the Tags tab's changes and loads Stats, the cycle, and the categories again, in `appStore.test.ts`, `profileLoader.test.ts`, and `profileState.test.ts`. Those for the event failed before the fix, and the one for the categories fails without their load (measured).
- The play that waits for the values plays when they set Auto-Pause to Always with the panel open, and Auto-Pause then follows the panel, in `profileState.test.ts`, which failed before the fix (measured).
- The theme, tile names, and Don't record plays preview. Discard changes and a reload put the saved ones back, and the startup theme follows only the saved one, in `valuesTabs.test.ts`.
- Discard changes, Load, and Load into settings that turn Enhanced audio on start its stage in the same press, in `valuesTabs.test.ts`, which fails without that (measured).
- Turn off Enhanced audio saves only itself, keeping the tab's changes and its loaded preset. When it can't be saved, off stays unsaved, and Discard changes tries the stage again, in `valuesTabs.test.ts`, `profileSaves.test.ts`, and `valuesTab.test.ts`. Reset now keeps the tab's changes, in the Randomization tab's tests.
- A flagged field and By category hold each action, which shows the subtab and opens the group as the field takes focus, in `valuesTabs.test.ts`.
- A valid change still being typed counts as unsaved, and one press of Apply saves it with the field still focused, in `fieldValidation.test.ts`, `valuesTab.test.ts`, and the Settings tab's tests.
- A switch and the update notice's reload ask about either tab's changes, the reload while Apply is saving too, in `valuesTabs.test.ts`.
- In each of the three tabs, Apply disables itself, Discard changes, and the picker's profiles until it ends, however it ends. Apply is disabled while a switch is loading, until it fails, is dropped, or is done. A profile deleted elsewhere during Apply moves the page on, in `valuesTabs.test.ts`. No Apply, a row's included, starts during a switch, in `valuesTab.test.ts` and `filterDialog.test.ts`.
- Each of the three tabs' requests gives up after 10 s, the Filter tab's default filter included, and a second press meanwhile sends nothing. The filter is applied and saved when the presets loaded after it don't answer, in `filterDialog.test.ts` and `valuesTab.test.ts`. Two of the Filter tab's tests now wait for the presets that load again after a refused write, since Apply no longer does.
- H and the bell's Notification settings show the Settings subtab, in `valuesTabs.test.ts`.
- Edit Profile lists each kind's presets under its heading, with Select all, Select none, and Save covering them all, in the profiles' tests.
- Another page's change to a setting, an option, or the filter shows after a reload or a switch, and not after `profilesChanged`, a resync, or a reconnect, and this page's Applies keep it, in `profileState.test.ts`.
- A switch shows the new profile's values and keeps the device's volume, Mute, Autoplay, Loop, panel width, and row height, saving nothing. A number still being typed is asked about, and then never saved in the new profile, in `profileState.test.ts`.
- A random pick, a history step, and a library tile's play wait for the values, once however often they're asked for, and count as the values say. When the values can't be read, nothing is asked for or counted, and the next play reads them again, in `player.test.ts`, `library.test.ts`, and `profileState.test.ts`.
- One store value, `recordsPlays`, replaces the three checks of Don't record plays, and is false while the page doesn't hold its active profile's values, in `appStore.test.ts`.
- The profile list and the values load together, and a failed, timed-out, or overtaken read, a switch, and a profile deleted elsewhere, found by event or by resync, are handled in `profileLoader.test.ts`.
- With no values read, nothing counts, even a play, a history step, or a tile's play that doesn't wait for them, in `player.test.ts` and `library.test.ts`. A switch that fails keeps the old profile's theme, Advance after, Shuffle, filter, and cycle, and asks for nothing in the new one, in `profileState.test.ts`. These tests caught 6 deliberate breaks, one at a time (measured).
- All filter code, the Library tab's dropdown and the Filter tab included, uses only the filter presets, while Edit Profile covers every kind, in `appStore.test.ts`, `filterDialog.test.ts`, and the profiles' tests. Seven tests failed before the first change, and the one for Edit Profile fails with only the filter presets (measured).
- Another device's change to a settings or randomization preset compares its values in any order and names its kind, in `presetEvents.test.ts` and `serverConnection.test.ts`.
- Show seconds moved to Appearance, and admin's Connected clients and their Copy text, the Library refresh line, the import line, and the backups follow it, in `settings.test.ts`, the Settings tab's tests, `adminModel.test.ts`, and admin's tests, where each place's test fails when it ignores the setting (measured).
- The tabs say why the values couldn't be read and read them again as they open, and the Tags tab's unsaved changes stay, in `profileState.test.ts`.
- Settings shows Keyboard shortcuts and Diagnostics, with the reason, after a failed read, with an incompatible server, and without a library, in `profileState.test.ts`. The last two fail when only a failed read shows them (measured).
- Saves go one at a time and each gives up 10 s after it's sent, so one that stalls holds later saves for 10 s at most. A switch waits for the saves before it too, and that wait counts toward the switch's own limit. A failed filter is sent when it's next chosen, in `profileSaves.test.ts` and `appStore.test.ts`.
- Enhanced audio that the values turn on starts at the next tap, and off closes the gain stage, in `audioStage.test.ts`. New Hide player controls values apply as the user's changes do, in `playerControls.test.ts`.
- The startup theme is `startup.theme`, which `index.html`, the recovery page, and the build output check use, in `themeBoot.test.ts` and `settings.test.ts`.
- A resync before the server was ready could load the Library tab with the default filter in place of the profile's. It now waits for both, in `library.test.ts`.
- Reset this device's settings and what only it used are gone.
- `last.log` gets one line for each change of Don't record plays, a page load's or a switch's included, in place of a separate line as the page loads.
- The chosen categories are kept sorted, so the same choice always compares as the same.
- The panel always sits on the right, and the Shuffle cycle card follows its event and drops numbers asked for before a switch, in the panel's, the cycle card's, and the player's tests.
- The new tests caught 75 deliberate breaks in the WebUI, one at a time, across this slice and the Profile filter slice. One more break changed nothing, since the condition it removed was redundant, so the condition went (measured).
- The tests for the tabs' Apply caught 101 more as they were written, one at a time, some of them in code that has since gone, such as the wait for a running Apply: 52 in how the values and presets are kept and saved, and 49 in the tabs, the panel, switching, the reload, Enhanced audio, Edit Profile, and Show seconds. Eight were caught only once their tests were stronger. One more broke a check that turned out to be redundant, so the check went (measured).
- The tests for the blocked picker and Apply, and the shared limit and footer, caught 31 more (measured).
- The tests for the review's fixes and Clear all caught 41 more, 35 in the WebUI and 6 in the server, with the merge and the comparison broken in each language. One was caught only once its test was stronger, and one more broke a check that turned out to be redundant, so the check went (measured).
- `npm run verify` (3,211 tests) and `dotnet test ReelRoulette.sln` (1,029 tests) pass.
- `CONTEXT.md`, `docs/architecture.md`, `docs/domain-inventory.md`, `docs/api.md`, and `CHANGELOG.md` describe what the profile keeps and how the page reads and saves it.
- The user's spot check on main after `50a3b7f5` passed. It covered the look of both tabs on the desktop, iPad, and phone, with Show seconds at the end of Appearance, and settings previewing before Apply. It also covered a preset added in one profile, updated in another, and followed by the first without a star, and settings shared by the desktop and the iPad, with a number typed on the iPad saved by one Apply. On the iPad, the cycle's count followed picks made on the desktop.

#### Profile filter slice

**Scope**

- The Filter and Library tabs read the profile's current filter and its preset when the page loads and when it switches profile, and save each applied change to the profile, in place of `filter.appliedByProfile`.
- A switch's "Discard changes?" question keeps working as it does.
- The Filter and Library tabs' preset dropdowns call the profile's default filter Default in place of None, as do Load and Update on it, their tooltips and popups, and the code's names for it.

**Traps**

- Each device keeps each profile's applied filter and preset as `filter.appliedByProfile`, and a profile on None with its default filter keeps no record, which reads as its default filter as it is then.
- A switch applies the new profile's remembered filter and preset, its preset again as the server has it now, or its default filter.

**Acceptance**

- An applied filter and preset are kept in the profile, and another device on the profile shows them after a reload or a switch, in WebUI tests for the profile filter.
- Default, Load on Default, and Clear all load the profile's default filter, and the dropdowns name it Default, in WebUI tests for the Filter and Library tabs.
- `npm run verify` and `dotnet test ReelRoulette.sln` pass.

**Evidence**

- The filter and its preset load from the profile and are saved there, once for each change the user makes with the dropdown or Apply, and not for one the page only follows or loads, in `appStore.test.ts`, `filterDialog.test.ts`, `profileState.test.ts`, and the Library and Tags tabs' tests.
- Another page shows them after a reload or a switch, in `profileState.test.ts` and the profiles' tests.
- A profile on Default keeps no filter, so it follows its default filter, and an Apply that makes the filter the default saves null, in `appStore.test.ts` and `filterDialog.test.ts`.
- Updating a filter preset gives its new filter to the profiles whose current filter is the preset's own, in the same write, in `LibraryProfileStateTests`, which caught 3 deliberate breaks (measured). The page no longer applies a remembered preset again once presets load, since the server already has its filter, so the first pick never uses an old one.
- The preset dropdown shows "Loading…" until both the presets and the profile's filter are there, in `appStore.test.ts`.
- A switch still asks "Discard changes?" first, in the profiles' tests.
- Default, Load on Default, and Clear all load the profile's default filter, and the dropdowns name it Default, in the Filter and Library tabs' tests.
- Load and Update on Default, their tooltips, and the popup say Default, and a new or renamed preset can't be named Default in any case, in the Filter tab's tests and `filterDialogModel.test.ts`, which caught 3 more deliberate breaks (measured).
- `npm run verify` (3,211 tests) and `dotnet test ReelRoulette.sln` (1,029 tests) pass.
- `CONTEXT.md`, `docs/domain-inventory.md`, `shared/api/openapi.yaml`, `ISSUES.md`, and `CHANGELOG.md` say Default.

#### Release checks

- Manual: On the desktop and the phone, set different settings, randomization options, and filters in two profiles, and check that switching profiles and reloading on the other device show each profile's own, and that the shuffle cycle carries on after a server restart.

#### Not included

- Settings and randomization presets for each account, which is Per-Account Library Data.

### M12w - Moves Between Sources

- **Status**: ⏳ Planned
- **Goal**: A file moved from one source to another keeps its tags, flags, rating, play history, and everything else kept with it, so a folder can be split into its own source without losing anything.

#### Decisions

- A file that moves to another source keeps its item. Its tags, favorite or blacklist mark, rating, play count, last played time, date added, duration, loudness, thumbnail, and place in each profile's shuffle cycle all stay. Only its source, path, and name change.
- A refresh lists every source it covers, then matches missing files with new ones, and only then adds new files and removes missing items. So the order the sources were added in doesn't matter, and a refresh that stops while it matches adds and removes nothing.
- It matches within each source first, as it does now, and then between sources.
- A match between sources takes the same proof as one within a source: the same media type, size, and fingerprint of the whole file, for an item whose fingerprint is ready. Only new files whose type and size fit such an item are read, each at most once.
- Only an item the refresh would otherwise remove can match. Items in a disabled source, in one whose folder is missing, or in one whose folder lists no media files stay as they are, as they do now, and never match, since the drive may be offline and the new files may be copies.
- A copy isn't a move: while an item's own file is still there, a copy in another source is added as a new item.
- A file moved between sources counts as moved in the refresh's summary.
- Profiles and filters need no change of their own: a moved file shows wherever its new source does.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Report | ⏳ Planned | A report on how the refresh will match files between sources, what a refresh during a move can still lose, and what protecting against that would cost, written before the Matching slice. |
| Matching | ⏳ Planned | A refresh that lists every source, matches moved files within and between sources, and only then adds and removes. |

#### Report slice

**Scope**

- How `RunSourceRefreshAsync` in `src/core/ReelRoulette.Server/Services/RefreshPipelineService.cs` changes to list, match, add, and remove in that order, with one matching rule for both kinds of move.
- What the stage's percent, its source and new file counts, and its "unmatched" count mean once matching covers every source, and whether the API contract, its descriptions, or what the WebUI shows changes.
- What happens to a move whose new source is removed during the refresh, and to a new file that can't be read in full or changes while it's read.
- Which file each missing item takes when several have the same content, so an item moved along with its folder takes the file of the same name where there is one.
- What a refresh that runs during a move can still lose, including a move between drives, whose files are copied before they're removed and can be found half copied. It recommends whether to protect against that, such as by listing the sources again before anything is removed, and what that costs.
- Measured on a copy of the live catalog: how many items share a type and size with another, and how long matching takes for about 50,000 items with nothing moved and with a large folder moved. The time to list each source comes from the copied logs where they show it.

**Traps**

- The stage finishes each source before it starts the next, in the order they were added, and matches only within that source. So a file moved to another source is removed with everything kept with it, and added as new with a new id.
- When the old source comes first, the item is removed before the new source is listed. When the new source comes first, the file is added before the old source finds it missing.
- Fingerprints are the SHA-256 of the whole file. This stage reads its candidates one at a time, not with the fingerprint stage's parallelism, so a large move over a network share is read in full, one file after another.
- Listing the largest source on a CIFS mount normally takes 8.5–15 s, and it took 17 min 48 s while the share answered slowly (measured).
- Adding or removing a source cancels a running refresh and starts a new one once it stops. Adding one also starts a refresh when none is running.

**Acceptance**

- The report answers each point in Scope with its measurements, and is written before the Matching slice starts.

#### Matching slice

**Scope**

- `RunSourceRefreshAsync` works as the Decisions say, in the way the report settles.
- A move into another source is saved only while that source is still in the catalog, checked in the same statement, as `InsertDiscoveredItem` checks it for a new item.
- The comments and docs that say a refresh compares a file only with its own source's files change, such as the one on `CheckPath` in `src/core/ReelRoulette.Server/Services/LibrarySourceService.cs`. A source still can't be inside another one, since a file in both would still get two items.
- `CONTEXT.md`, `docs/api.md`, `docs/domain-inventory.md`, and the changelog say that a file keeps its data when it moves between sources.

**Traps**

- `PersistMovedItem` and `UpdateItemIdentity` already save the new source's id, but they don't check that the source is still in the catalog.
- A missing item with a candidate that can't be read in full, or that changes while it's read, is kept, and that new file is left for the next refresh. Both are worked out within one source today, so a candidate in another source needs the same care, or the item would be removed.
- `rootListsNoMedia` protects items whose drive may not be mounted, so those items must stay out of matching between sources.
- Before an item is removed, `File.Exists` checks its path again, which keeps an item whose file is still there. Items it would keep must not match.
- `InsertDiscoveredItem` adds each new item to the list the stage works from, so nothing is added before all the matching is done.
- The only test of a move covers one source: `SourceRefresh_ShouldReconcileMovedFile_ByFingerprintWithoutAddRemove` in `RefreshPipelineServiceTests`.

**Acceptance**

- A file moved to another source keeps its id and everything the Decisions list, and counts as moved with nothing added or removed, in refresh pipeline tests where the old source was added first and where the new one was.
- A folder moved into a source that was added empty and refreshed first keeps its items too, in a refresh pipeline test.
- A match within a source is used before one between sources, in a refresh pipeline test where a missing item could take either.
- A copy in another source is added as a new item and the first item stays as it was, in a refresh pipeline test.
- The items of a disabled source, of one whose folder is missing, and of one that lists no media files stay and don't match, in a refresh pipeline test of each.
- Two missing items with the same content take two different new files, as the report settles, in a refresh pipeline test.
- A candidate in another source that can't be read in full keeps its item, and the next refresh matches them, in a refresh pipeline test.
- A move never leaves an item in a source removed during the refresh, in a refresh pipeline test.
- A refresh stopped while it matches adds and removes nothing, and the next one matches the moved files, in a refresh pipeline test.
- With nothing moved, matching adds no noticeable time to a refresh, in a measurement on a copy of the live catalog before and after the change.
- The existing refresh pipeline tests pass, apart from what the report changes.
- `dotnet test ReelRoulette.sln`, the system checks, and `npm run verify` pass.

#### Release checks

- Manual: On the desktop, with automatic refresh off, move a folder of tagged, rated, and played files from one source into another, refresh, and check that they count as moved and keep their tags, ratings, and play counts.

#### Not included

- Moving every file out of a source, since its folder then lists no media files and its drive may only be offline. Importing an exported library can point a whole source at a new folder instead.
- Skipping hidden and recycled files, and keeping the items in folders the server can't read, which is Server Robustness Findings.

## Planned Milestones

### P1 - End-User README and Contributor Dev Documentation

- **Status**: ⏳ Planned
- **Goal**: Make `README.md` the non-technical guide for installing and running ReelRoulette on Windows and Linux, and keep contributor detail in `docs/dev-setup.md` with one complete command and script reference.

#### Scope

- `README.md`, for end users and operators:
  - Installation and day-to-day use only, with a pointer to `docs/dev-setup.md` for building from source.
  - A table of contents after the introduction.
  - Install through the Velopack releases: the Windows per-user `Setup.exe` and the Linux AppImage, first launch, application menu registration on Linux, and in-app updates through the WebUI admin section.
  - Installing the WebUI as an app on phones and desktops over HTTPS.
  - Runtime prerequisites only (FFmpeg with `ffprobe`, FUSE 2 for the AppImage), with package commands for Debian/Ubuntu, Fedora, and Arch-based distributions (CachyOS as the Arch example).
  - A user manual covering playback, library browse, tags, presets, filters, WebUI access, the admin section and the recovery page, account setup and login, reverse proxy access, catalog transfer from the admin section, Launch Server on Startup, and tray versus headless behavior.
  - Troubleshooting: native dependencies, permissions, display and audio, missing tray, autostart conflicts.
  - The Documentation Map and Third-Party Components sections stay.
  - Text for end users says ReelRoulette, never WebUI, as `AGENTS.md`'s naming rule asks.
  - The v0.11.0 notes on replacing Inno, portable, and older AppImage installs go.
- `docs/dev-setup.md`, for contributors:
  - Any developer content moves here out of the README.
  - All development prerequisites (.NET SDK, Node, PowerShell) with Debian/Ubuntu, Fedora, and Arch-based install commands.
  - A full list near the top of every `tools/scripts/*` entry point and recurring `dotnet` and `npm` command, with a short explanation each.
- `CONTEXT.md`, `docs/architecture.md`, `docs/domain-inventory.md`, `docs/api.md`, and the testing checklist are brought in line with the README and dev-setup split.

#### Traps

- The accounts release changes first-run setup and how clients connect, which the user manual describes.

#### Acceptance

- `README.md` alone covers installing and running the server on Windows and on each listed Linux family, and reaching the WebUI and its admin section, checked by reading it.
- A contributor can rely on `docs/dev-setup.md` for setup, build, test, and release workflows, checked by reading it, and its script list matches `tools/scripts/`, in a check that every script in `tools/scripts/` is listed in it.
- No current-state doc names retired packaging (Inno Setup, portable archives, install scripts, `appimagetool`), in a search of the current-state docs.
- `README.md`'s sections for end users never say WebUI, in a search of those sections.

#### Release checks

- Manual: A fresh-install walkthrough on Windows and one Linux distribution, by a non-developer following `README.md` alone, installs and runs the server and reaches the WebUI and its admin section.

### P2a - Playback Session Contracts and Capability Surface

- **Status**: ⏳ Planned
- **Goal**: Establish contract-first playback-session APIs and capability signaling.

#### Scope

- Defines OpenAPI contracts for playback-session create and read and the stream URL.
- The session-create request can say that direct playback of the item failed in this browser.
- Playback-session and transcode capability markers join the capability list served by `/api/version` and `/api/capabilities`.
- The WebUI types are regenerated.

#### Acceptance

- OpenAPI includes the playback-session surfaces and validates, in contract tests.
- The session-create request's field saying direct playback failed is in OpenAPI, in contract tests.
- The WebUI detects a server without playback sessions from the capability list, in a capability check against a server without the feature.
- Generated WebUI types match OpenAPI, and `npm run verify:contracts` passes.

#### Not included

- Checking each stream session against the user's sources once accounts exist, which is Per-User Source Permissions.

### P2b - Server Playback Decision Engine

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

### P2c - Media Token Lifetime and Direct-Stream Sessions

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

### P2d - Remux/Transcode and Segmented Streaming (HLS fMP4 Baseline)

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

### P2f - WebUI Playback Cutover and Format Resilience

- **Status**: ⏳ Planned
- **Goal**: WebUI playback starts through playback sessions and handles files the browser cannot play, including ones it claims to support.
- **Depends on**: Playback Session Contracts and Capability Surface, Server Playback Decision Engine, Media Token Lifetime and Direct-Stream Sessions, and Remux/Transcode and Segmented Streaming (HLS fMP4 Baseline).

#### Scope

- WebUI playback start goes through the playback-session API.
- Direct playback is preferred when supported, with a fallback to the HLS fMP4 stream when needed.
- When direct playback fails on a file the server can read, the player retries it once from where it failed, through a new session whose request says direct playback failed.
- The retry takes the place of today's format failure: it follows the range-request probe's `200` or `206`, so a video that had played still gets its fresh media URL first.
- A retry that fails too shows today's format notice, or skips the file during autoplay, Next, Previous, and random picks.
- Best-quality downloads stay as they are: this retry is what makes the YouTube VP9 MP4 files the iPad rejects play there.
- The WebUI's seamless loop stays on both progressive and HLS playback.
- Checks long-form buffering, seek, reconnect, and format edge cases.

#### Traps

- Safari on the iPad rejected 7 of 15 YouTube VP9 MP4 downloads in one session, each 0.15–0.7 s after its play started, before any `playing` event (measured).
- A file it rejects plays in Chrome on Android and Firefox on Linux (measured).
- `videoFailed` in `src/playback/player.ts` doesn't read `video.error`, and `probeMedia` in `src/playback/mediaFailure.ts` reads any `200` or `206` as a format the browser can't play, so a decode failure and a source the browser refused look the same.
- A video that fails at the same point mid-file may get fresh media URLs without end and never reach the probe, which `ISSUES.md` lists as "A video that fails at the same point mid-file may recover without end" (inferred).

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

### P2g - Resume Position and Session Continuity

- **Status**: ⏳ Planned
- **Goal**: The server remembers playback position for the WebUI on every device and counts only plays that start.
- **Depends on**: WebUI Developer Settings, whose Don't record plays in this profile every recorded play still follows.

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

### P2h - Playback Concurrency, Diagnostics, and Hardening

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

### P4 - File Metadata Sync

- **Status**: ⏳ Planned
- **Goal**: Import tags and metadata from media files and write them back, through the server. It may be dropped rather than built.
- **Depends on**: Item Ratings, whose rating it reads from and writes to media files, and Extended Metadata, whose fields it reads from and writes to media files.

#### Scope

- Metadata sync in core and server services:
  - import tags from supported formats during import and refresh,
  - export tags and metadata to files on demand, with an optional auto-export policy,
  - an explicit, configurable merge policy.
- Metadata sync settings through server settings: auto-import, auto-export, merge strategy, and write confirmation.
- Import and export cover Extended Metadata's fields: title, year, genre, creator or artist, album or series, and comment.
- The rating is Item Ratings' rating, not a new column:
  - Import fills an unrated item's rating from the file's, and the merge policy decides whether a file's rating replaces one already set.
  - A file's rating of 0, XMP's unrated, or −1, XMP's rejected, reads as no rating, and a rejected file isn't blacklisted.
  - Export writes half stars to formats that hold fractions and rounds them for formats that hold whole stars, in a direction this milestone decides.
  - Clearing a rating removes it from the file on export.
- Tags it imports have no profile choice, so they count as "All profiles", as Profile Tag and Preset Visibility sets out.
- Decides whose rating and tags it reads from and writes to a file once each account has its own, as Per-Account Library Data sets out.
- Unsupported formats, read-only or locked files, and network paths are handled, with result summaries and structured logs.

#### Traps

- No metadata library is referenced today.
- Extended Metadata stores a title only when it is edited, and an item without one shows its file's name.
- Item Ratings stores a rating as 1 to 10 half stars, with no value for unrated.
- XMP's `xmp:Rating` is a real number from −1 to 5, where 0 is unrated and −1 rejected; Matroska's RATING tag allows decimals from 0 to 5; and Windows' Rating property is a 1–99 percentage that it shows as whole stars (inferred).

#### Acceptance

- Metadata import and export run only through server APIs.
- The supported formats and field mappings are tested, in format mapping tests, and documented, checked by reading the docs.
- The merge policy gives the same result for the same inputs, in merge-policy tests.
- Ratings import and export by the rules above for each supported format, in format mapping tests.
- Batch operations follow the conflict and error policy and report success and failure counts with reasons.

### P5 - Customizable Keyboard Shortcuts

- **Status**: ⏳ Planned
- **Goal**: Let WebUI users rebind keyboard shortcuts in each profile while keeping the defaults.
- **Depends on**: WebUI Keyboard Shortcuts, which adds the default bindings and the shortcut reference, and Profile Settings and Presets, whose Settings tab and settings presets keep the bindings.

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

### P6 - Playback History and Analytics

- **Status**: ⏳ Planned
- **Goal**: Record playback history on the server and show analytics from it in the WebUI.

#### Scope

- A server-owned playback events table (catalog schema change), written when the server records a play, with a retention setting.
- Server analytics queries over that history and library stats: plays per day, week, and month; top-played items; favorites ratio; duration, source, and time-of-day distributions; tag usage.
- Date ranges (`7d`, `30d`, `90d`, `1y`, `all`) and optional grouping.
- Charts and summary panels in the WebUI stats panel, a date-range selector, and image and CSV or JSON export.
- The server computes analytics; clients only render.
- History is kept per account once accounts exist, as Per-Account Library Data sets out.
- Analytics cover the active profile's sources, as the Stats tab's library cards do.

#### Traps

- The catalog keeps only a play count and last-played time per item, so there is no history to chart yet.

#### Acceptance

- Each recorded play adds a history row, and retention removes old rows, in history write and retention tests.
- Analytics come only from server APIs and match across devices for the same range.
- Date ranges change the aggregates correctly, in aggregate tests per range.
- Exports match the current query.
- The catalog migrates to the schema with the playback events table, in schema migration tests.

### P9a - Photo Face Detection Baseline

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

### P9b - Video Face Detection Expansion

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

### P10 - Ordinal Path Identity on Linux

- **Status**: ⏳ Planned
- **Goal**: On Linux, treat paths that differ only by case as different paths in folder import and in refresh, and keep the ignore-case path compare on Windows.

#### Scope

- Folder import and refresh use ordinal path identity on Linux. Windows keeps the ignore-case compare, since an ordinal compare there risks removing and re-adding items.
- A case-only rename on Linux rewrites the stored full path, relative path, and file name together.
- Two files that differ only by case stay two items.
- Decides source-root casing in the same change, including two directories that differ only by case on Linux.
- Ordinal lookups on Linux get matching indexes on the stored paths, or fold columns that keep case on Linux, so this is a catalog schema change with its own migration.

#### Traps

- Windows enumeration casing hasn't been measured, so promotion measures it on the Windows VM first: add a source typed in a casing that differs from its folder on disk, rename a file by case only, and refresh.
- An ordinal compare on Windows may treat an operating-system casing difference as a removed file plus a new file (inferred).
- Path identity is built into the catalog: source and item paths are matched on lowercase `root_path_fold`, `full_path_fold`, and `relative_path_fold` columns, and only those columns are indexed.
- Source roots have the same case problem: `/Media` and `/media` can be different directories on Linux and are still compared ignoring case.
- On Linux, for both v0.12.0 import and the current import, after `Clip.mp4` is renamed to `clip.mp4`, the stored full path stays `Clip.mp4` while the relative path and file name become `clip.mp4` (measured).
- Refresh of that rename then reports 0 added, 0 removed, 0 renamed, and 0 moved, and the thumbnail stage reports 1 missing source (measured).
- An ignore-case set of a folder that contains both `clip.mp4` and `Clip.mp4` keeps one path; an ordinal set keeps both (measured).
- A query of a real 48,938-item catalog found no case-only path collisions (measured).

#### Acceptance

- On Linux, importing a case-only rename of an existing file stores the new full path, relative path, and file name, and that full path exists, in Linux import tests of the rename.
- On Linux, refresh of that rename reports the rename and stores the discovered path, in Linux refresh tests of the rename.
- On Linux, two files in one folder that differ only by case both remain in the catalog, in Linux tests of the two files.
- On Windows, a casing difference between the stored path and the enumerated path does not remove the item or add a second one, in tests of the Windows ignore-case compare.
- Source-root casing is decided in the same change, including two directories that differ only by case on Linux.
- Path lookups stay indexed after the change.
- The catalog schema change migrates an existing catalog, in schema migration tests.

#### Release checks

- Manual: On the Windows VM, a casing difference between the stored path and the enumerated path does not remove the item or add a second one, in folder import and in refresh.

### P27a - Structured Log Schema, Writer, and Ingestion

- **Status**: ⏳ Planned
- **Goal**: `last.log` is JSON Lines written by one server writer, for server logs and ingested client logs alike, with correlation fields and deterministic rotation.
- **Depends on**: Server Data Folder Override, whose folder helper resolves the log path.

#### Scope

- One writer for the server's `ILogger` pipeline (a logging provider) and for `POST /api/logs/client`. The hand-written appends go through it.
- Schema, one JSON object per line:
  - Required on every entry: `ts`, `lvl`, `cat`, `svc`, `comp`, `op`, `msg`, and the writer-assigned `ingestReqId`.
  - `lvl` is one of lowercase `trace|debug|info|warn|error|fatal`.
  - `cat` is the entry's category, separate from `lvl` and `comp`, and one of:
    - `action`: user interactions, such as tag edits, preset changes, playback, favorite and blacklist changes, and settings changes.
    - `access`: pairing, control token, login, and permission outcomes.
    - `job`: refresh, scans, backups, and duplicate scans.
    - `lifecycle`: startup, shutdown, restart, updates, and the tray.
    - `connection`: event streams opening, closing, and resyncing.
    - `general`: everything else. The writer sets `general` when an entry does not give a `cat`.
  - `svc` is one of `server|webui`.
  - Optional fields in canonical order: `evt`, `data`, `ingestReqId`, `clientOpId`, `traceId`, `spanId`, `clientId`, `sessionId`, `ver`, `build`, `clientTs`, `srcIp`, `userAgent`; `evt` sits right after `op` and `data` right after `msg`.
  - `evt` is optional, dot-delimited, lowercase, stable, and low-cardinality, used only when it adds something `op` does not.
  - `data` is bounded: safe primitives, short allowlisted strings, and small objects, with no arbitrary object dumps.
  - `ex` is accepted on input only and normalized into `data.error` (`type`, `code`, `messageSafe`, optional bounded stack fingerprint); it is never a top-level field.
  - Example: `{"ts":"...","lvl":"info","cat":"general","svc":"webui","comp":"web.library","op":"UpdateLibraryPanel","evt":"web.library.panel.updated","msg":"Library panel updated.","data":{"totalCount":38833,"eligibleCount":163},"ingestReqId":"...","clientOpId":"...","traceId":"...","spanId":"...","clientId":"...","sessionId":"...","ver":"...","build":"...","clientTs":"...","srcIp":"...","userAgent":"..."}`
- Minimum level: the writer drops entries below a configurable minimum level, set in the server's core settings and `info` by default, for server and client entries alike.
- A client entry below the minimum is accepted and not written.
- Time and correlation:
  - `ts` is the server write time and decides order; `clientTs` is the client's event time, kept for context.
  - `clientOpId` is an optional client operation id, kept when provided.
  - Request-scoped HTTP and event stream logs carry W3C `traceId` and `spanId` when trace context is active; background and client-local events may omit them.
  - `srcIp` and `userAgent` are added by the server, never by clients.
- Strict ingestion at `POST /api/logs/client`:
  - Valid fields are kept as sent, without inferring `lvl`, `cat`, `comp`, or `op` from the message.
  - It rejects missing required fields other than `cat`, invalid `lvl`, `cat`, or `svc`, invalid or oversized `data`, and unknown fields.
  - A rejection returns a `400` listing every error with `code`, `field` (dotted path such as `data.error.code`), and `reason`.
  - JSON serialization also escapes the control characters other than line breaks.
- Rotation: rotate at 25 MB, keep the current file plus 10 uncompressed archives, and enforce retention at startup before writing.
- Defines what happens to a single oversized entry and to concurrent appends.
- Startup no longer empties `last.log`: the previous run's entries stay, and rotation and retention bound its size.
- At startup the server writes a `lifecycle` entry with the version, process id, and listen URL, so the kept log shows where each run starts.
- Human-readable rendering in the admin section is a view over the fields, not what is stored.
- Server `ILogger` output:
  - The writer takes entries from loggers outside the app, such as ASP.NET Core's, only at `warn` and above, whatever levels the console uses.
  - An `ILogger` entry that gives no `comp` or `op` gets them from its logger category and event, since the schema requires both. Decides the mapping.
  - Entries from loggers outside the app get `comp` `framework`.
  - An exception logged through `ILogger` is normalized into `data.error` like `ex` on ingestion, without its raw message or stack trace.
  - The `ILogger` calls that pass a path, listed in Traps, leave it out.
  - An event that a call site logs through `ILogger` and also appends by hand is written once, at one level:
    - A catalog backup failure and a checkpoint failure are written as `error`.
    - A tray that fails to start writes one `error` entry, not an error and then a warning.
- Console:
  - The console keeps its own logging provider, separate from the writer, and chooses what it shows by logger category.
  - It shows `Microsoft.Hosting.Lifetime`'s entries, the server's lifecycle entries, warnings, and errors, with their formatted text.
  - The server's lifecycle entries are the startup entry, the shutdown entry, a restart request, and an update being applied. They log under a logger category of their own, apart from the other entries of the classes that write them.
  - Other `info` entries, such as per-request ones, update checks, and tray actions, go to `last.log` only.
- Failures:
  - The writer reports its own write failures on standard error, never through `ILogger`.
  - A startup failure after the writer exists, such as a listen port already in use, is written to `last.log` before the process exits.
- The replacement server that a self-restart starts doesn't write into the console of the run it replaced; its entries go to `last.log`.
- Contract change for `POST /api/logs/client` in OpenAPI and the generated WebUI types.

#### Traps

- `last.log` is free text: server code and `POST /api/logs/client` append bracketed lines through `ServerLogService`.
- `ServerLogService` writes under one process-wide lock.
- `ServerLogService` turns line breaks into a literal `\n` but writes other control characters as sent.
- The server's `ILogger` output goes only to the console.
- Client logs arrive through `POST /api/logs/client` as source, level, and message.
- Startup empties `last.log` (`ResetServerLastLog` in `ServerApp/Program.cs`).
- Because startup empties it, a restart erases what led up to it: a restart at 03:55 removed the previous run's lines, including a Wi-Fi drop and share reconnects at 03:36–03:42 (measured).
- The server writes no startup line to `last.log`; "Opened library catalog" goes to the console only, so a restart shows only as the log starting over.
- ServerApp's `appsettings.json` sets `Microsoft.AspNetCore` to `Warning` and `Microsoft.Hosting.Lifetime` to `Information` under `Logging:LogLevel`, which applies to every provider unless a provider sets its own levels.
- Without that setting, ASP.NET Core logs 3 to 6 entries per request at Information, and they were 143 of a run's 150 console entries (measured).
- `Microsoft.Hosting.Lifetime`'s startup entries include the content root path (measured).
- These `ILogger` calls pass a path:
  - "Opened library catalog" in `ServerHostComposition.cs`.
  - The source read and source enable failures in `ServerStateService.cs`.
  - The item count and eligible query failures in `LibraryPlaybackService.cs`.
  - The backup failure in `LibraryCatalogBackup.cs`.
  - The tray icon warnings in `AvaloniaTrayHostUi.cs`.
  - The autostart enable entry, with its `Exec` path, in `LinuxXdgStartupLaunchService.cs`.
  - The Linux menu registration skip, at Debug, with the install directory, in `LinuxAppImageRegistrationService.cs`.
- An `ILogger` call that passes an exception prints its full stack trace on the console.
- Exception messages can carry paths.
- The startup and shutdown entries log through `app.Logger` in `ServerApp/Program.cs`.
- `RestartCoordinator` in `ServerApp/Program.cs` logs a restart request under the same logger category as a stop request and the replacement server's launch.
- `UpdateService` logs an update being applied under the same logger category as its update checks.
- These events are logged through `ILogger` and also appended by hand, so routing `ILogger` to the writer would write each twice: running without a library, a catalog migration, a catalog backup failure, a checkpoint failure, the tray ending, a tray UI error, and the tray's failure and rejection warnings.
- A catalog backup failure (`LibraryCatalogBackup.cs`) and a checkpoint failure (`LibraryOperationsService.cs`) log `Warning` through `ILogger` and `error` by hand.
- A tray that fails to start logs an error, then a warning that the tray ended, then appends that warning by hand (`AvaloniaTrayHostUi.cs`).
- `ServerLogService` reports its own append failures through `ILogger`, which would loop back into the writer once the writer takes `ILogger` output.
- The shared `ServerLogService` registered in `ServerHostComposition.cs` has no logger, so a failed append of a pairing, proxy, tray, or playback line is dropped without a report.
- The `net10.0-windows` build is a `WinExe` with no console, so output that reaches only the console is lost there (inferred).
- A comment in `ServerApp/Program.cs` notes that a replacement server after a self-restart can exit with "address already in use" on Linux.
- `TryLaunchReplacementProcess` in `ServerApp/Program.cs` starts the replacement server without redirecting its output, so it writes into the terminal of the run it replaced and keeps writing there after a `dotnet run` session's prompt returns (inferred).

#### Acceptance

- Every `last.log` line is a JSON object with the required fields and canonical field order, in schema and order tests.
- `lvl`, `cat`, and `svc` values are always from their fixed lists, and an entry written without a `cat` gets `general`, in schema tests and category default tests.
- Entries below the configured minimum level are not written, and with no setting the minimum is `info`, in minimum level tests.
- Server `ILogger` logs and ingested client logs go through the same writer, and every persisted entry has a writer-assigned `ingestReqId`, in correlation tests.
- Client entries keep `clientTs`, `clientOpId`, and trace fields as sent, and `ts` is the write time, in correlation and time-field tests.
- Invalid client payloads get a `400` with every error listed and are not written, in rejection tests for each invalid case.
- A client message with line breaks or control characters cannot produce a second log line, in server tests.
- Rotation, retention, oversized entries, and concurrent appends behave as documented, in rotation and retention edge-case tests.
- Startup keeps the entries an earlier run wrote, in a startup test with an existing `last.log`.
- Startup writes an entry with the version, process id, and listen URL, shown by a captured entry.
- An API request writes no framework entry to `last.log`, and neither does a normal startup, in writer tests that run each through the host.
- An `ILogger` entry without `comp` or `op` is written with both, and an entry from a logger outside the app with `comp` `framework`, in mapping tests.
- An exception logged through `ILogger` is written as `data.error` without its raw message or stack trace, in exception normalization tests.
- The listed `ILogger` calls write no path, in a startup test that captures the catalog-open entry and a guard test over the other listed messages.
- Each event logged both ways is written once at its one level, in tests for a catalog backup failure, a checkpoint failure, and a tray that fails to start.
- With default settings, the console shows `Microsoft.Hosting.Lifetime`'s entries, the startup entry with the listen URL, the shutdown entry, a restart request, an update being applied, warnings, and errors, and no `info` entry from a request, an update check, or a tray action, in console provider tests.
- A failed write is reported on standard error and logs nothing through `ILogger`, in a writer test with an unwritable log file.
- A server whose listen port is taken writes an error entry to `last.log` before it exits, in a startup test with the port in use.
- A self-restart starts its replacement without the console of the run it replaced, in a test of the replacement's process start settings.
- `docs/api.md` and `docs/architecture.md` describe the schema, the ingestion contract, and the rotation rules, checked by reading them.
- `docs/dev-setup.md` describes what the console shows and what goes only to `last.log`, checked by reading it.
- `dotnet test ReelRoulette.sln` and `npm run verify:contracts` pass.

#### Release checks

- Manual: On the Windows VM, an installed server started while another process holds its port leaves an error entry in `last.log`.

#### Not included

- Moving the admin section's log view off its current route, which is Admin Log Viewer.
- Hiding ASP.NET Core's per-request lines on the console; ServerApp's `appsettings.json` already sets them to `Warning`.

### P27b - Structured Log API and Privacy Rules

- **Status**: ⏳ Planned
- **Goal**: The WebUI logs through a typed structured API that requires explicit metadata and makes privacy-safe entries the only kind it can emit, and both the WebUI and server code can give each entry a category.
- **Depends on**: Structured Log Schema, Writer, and Ingestion.

#### Scope

- Level-typed methods for the WebUI, each with explicit `comp` and `op`:
  - `LogTrace(comp, op, evt? = null, msg, data? = null, cat? = null, context? = null)`
  - `LogDebug(comp, op, evt? = null, msg, data? = null, cat? = null, context? = null)`
  - `LogInfo(comp, op, evt? = null, msg, data? = null, cat? = null, context? = null)`
  - `LogWarn(comp, op, evt? = null, msg, data? = null, cat? = null, context? = null)`
  - `LogError(comp, op, evt? = null, msg, data? = null, ex? = null, cat? = null, context? = null)`
  - `LogFatal(comp, op, evt? = null, msg, data? = null, ex? = null, cat? = null, context? = null)`
- `lvl` comes from the method; there is no parsing of `comp` or `op` from the message.
- Each WebUI method takes an optional `cat` from the schema's category list.
- Server code can set an entry's `cat` when logging through `ILogger`. Decides how, for example a logging scope or a structured property.
- An entry logged without a `cat` is written as `general`, from the WebUI and the server alike.
- `LogContext = { clientOpId?, traceId?, spanId?, clientId?, sessionId?, ver?, build?, clientTs? }`.
- `ingestReqId`, `srcIp`, and `userAgent` are never client-supplied.
- Baseline `comp` names:
  - Server: `api`, `auth`, `sse`, `playback`, `refresh.pipeline`, `storage`, and `framework` for entries from loggers outside the app.
  - WebUI: `web.app`, `web.player`, `web.library`, `web.api`, `web.sse`.
- Privacy by construction, enforced by the API rather than by rewriting entries afterwards:
  - `msg` and `data` never carry file names or paths, tag or category names, preset or source names, search text, tokens, cookies, PINs or other secrets, or raw media identifiers that reveal content.
  - The one exception is the one-time first-run setup code from Admin First-Run Setup, which the server logs only while no account exists.
  - Prefer fixed templates with counts, booleans, and durations, for example `"Saved preferences."` with `data: { wroteBackup: true }`, or `"API request failed."` with `data: { endpoint: "SetFavorite" }` and no URL.
  - `ex` on `LogError` and `LogFatal` becomes `data.error` with `type`, `code`, `messageSafe`, and an optional fingerprint; raw stack traces, local paths, and payload fragments are not emitted.
  - `data` is checked for size and shape before serialization.
  - Entries from loggers outside the app, whose text this API doesn't build, are written with their message template as `msg`, its placeholders unfilled, and their exception as `data.error`.
- Until WebUI Instrumentation removes it, the WebUI status relay keeps working by emitting through the new API as `comp` `legacy`, `op` `unmigrated`, level `info`. This is the only inferred path.

#### Traps

- ASP.NET Core's request entries carry the full URL, including the media token in `/api/media/{token}` (measured).
- The static file middleware's entries carry the served file's path on disk (measured).
- The pairing middleware accepts the token as a `?token=` query, so a request URL in an entry can carry it (inferred).

#### Acceptance

- The WebUI has the level-typed API with explicit `comp` and `op`, optional `evt` and `cat`, and typed context, in API tests per level and context mapping tests.
- A WebUI entry and a server `ILogger` entry logged with a category are written with that `cat`, and ones logged without one are written as `general`, in category tests for WebUI and server `ILogger` entries.
- `ex` is always written as privacy-safe `data.error`, never as a top-level field, in `ex` normalization tests.
- Oversized or arbitrary `data` is rejected before it is written, in API tests.
- Paths, names, and secrets in the shapes the privacy rules list are refused, in negative tests.
- An entry from a logger outside the app is written with its unfilled message template and none of the values it logged, in a test that logs a framework warning with a path and a URL.
- The legacy path is the only one that emits `comp` `legacy`, in API tests, and the docs describe it as temporary, checked by reading them.
- The docs describe the `comp` baseline and the privacy rules, checked by reading them.
- `dotnet test ReelRoulette.sln` and `npm run verify` pass.

#### Not included

- Migrating WebUI call sites and removing the `legacy` path, which is WebUI Instrumentation.

### P27d - Server Instrumentation

- **Status**: ⏳ Planned
- **Goal**: The server logs its meaningful decisions and failures as structured entries, not only transport events.
- **Depends on**: Structured Log Schema, Writer, and Ingestion.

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

#### Traps

- Refresh writes to `last.log` only its warning for a source whose folder lists no media files and an error line with the exception of a run that fails; its progress, and how a run ended, reach the log otherwise only as `status=` lines relayed by connected WebUI clients, once per client, and not at all when none is connected.
- On a 49,100-item library, a refresh run takes 3.5–6.5 min, the largest source's walk 8.5–15 s, and the file checks 3.4–4.6 min (measured).
- Kestrel answers `408` only when a request's headers don't finish within 30 s (`RequestHeadersTimeout`) or its body arrives slower than 240 bytes a second after a 5 s grace (`MinRequestBodyDataRate`), in ASP.NET Core 10.0.12's source.
- A body timeout makes a minimal API answer `408` without running its handler, so the request writes no line of its own, in ASP.NET Core 10.0.12's source.
- Kestrel logs both timeouts at Debug, below the writer's default minimum of `info`, in ASP.NET Core 10.0.12's source.
- ServerApp's `appsettings.json` sets `Microsoft.AspNetCore`, which includes Kestrel's categories, to `Warning`, and the writer takes entries from loggers outside the app only at `warn` and above, so Kestrel's Debug timeout entries reach neither the console nor `last.log`.
- Raising or turning off those timeouts would turn a `408` into a request that hangs (inferred).
- The refresh warning for a source whose folder lists no media files names the folder in `last.log`.
- Source import writes the source's root path to `last.log`.
- A written catalog backup writes the backup's path to `last.log`.
- A failed refresh's error line carries the exception, whose message can name a file (`ExecuteReservedRunAsync` in `RefreshPipelineService.cs`).
- A request the pairing middleware rejects writes no line today, and the WebUI's relay of its 401 line is refused too, since `/api/logs/client` needs pairing as every route but `/api/pair` does (`ServerPairingAuthMiddleware.cs`).

#### Acceptance

- Each listed area emits structured entries with `comp`, `op`, and fitting levels, shown by a captured entry per listed area.
- Request-scoped entries carry trace fields when trace context is active, and every entry carries `ingestReqId`; `clientOpId` appears only when a client sent one, shown by correlation checks.
- Server entries contain no file names, paths, tag names, or secrets, shown by a scan of a captured `last.log` for paths, names, and secrets.
- A refresh run's entries give each stage's duration and each source's walk time, and a source walk or a single file check over the threshold logs a warning, in refresh tests with a slow source and a slow file check.
- A request whose headers or body stop arriving logs a warning, shown by a captured entry for each.
- Per-request entries, such as library queries and random picks, are written to `last.log` and not shown on the console, in console provider tests.

#### Not included

- Logging playback decisions, which is Server Playback Decision Engine.
- Logging login and session outcomes, which is PIN Login API and Sessions.

### P27e - WebUI Instrumentation

- **Status**: ⏳ Planned
- **Goal**: The WebUI logs its key flows as structured entries instead of relaying notification text.
- **Depends on**: Structured Log API and Privacy Rules.

#### Scope

- Structured logs for app startup and compatibility checks, event stream connect and retry, API request failures, and major user actions and error states.
- Four flows with stable operation names:
  - `BootstrapSession`: startup and compatibility gating.
  - `SseLifecycle`.
  - `RandomPickAndPlay`.
  - `MutateItemState`: favorite, blacklist, and tag-edit apply.
- Video error entries carry the media element's error code, and video and photo error entries carry the server's answer when the WebUI asked.
- Remove the notification relay and the `legacy` path in the WebUI.
- A guard test fails if string-only logging or message parsing comes back.

#### Traps

- The WebUI logs mainly by relaying each status-line message as free text.
- WebUI Notifications keeps that relay for its popups, lasting states, and notices.
- `videoFailed` in `src/playback/player.ts` relays `playback=video-onerror` with no error code or status, so a missing file, a format the browser can't play, and a server that can't read the file log the same line.

#### Acceptance

- The four flows emit structured entries, with trace linkage on request-scoped steps, shown by one captured entry per flow.
- `MutateItemState` covers favorite, blacklist, and tag-edit apply, shown by one captured entry per `MutateItemState` case.
- No WebUI string-only logging or `legacy` entry remains, in the guard test.
- WebUI entries contain no file names, paths, tag names, or search text, shown by the captured entries.
- A video error's entry carries its error code, and the server's answer when there was one, shown by a captured entry for a missing file and for one the server can't read.
- `npm run verify` passes.

#### Not included

- Logging the login flow, which is WebUI Login Gate.

### P27f - Admin Log Viewer

- **Status**: ⏳ Planned
- **Goal**: The admin section can filter and page structured logs by field, text, and time without shell access.
- **Depends on**: Structured Log Schema, Writer, and Ingestion, and Log Viewer Redesign.

#### Scope

- The view keeps the name **Log Viewer**, which Log Viewer Redesign and Recovery Page and Operator Retirement already give it in the admin section and the recovery page; this milestone does not undo it.
- What is left is the route: rename `GET /control/logs/server` to `GET /control/log-viewer`, with the API, tests, and docs that name it, in one step.
- There is no alias period: the admin section and the recovery page are the route's only callers and ship in the same binary.
- The route stays read-only; logs are still written directly to `last.log`.
- Server-side filters: `svc`, `lvl`, `cat`, `clientId`, `sessionId`, `traceId`, `ingestReqId`, `clientOpId`, `comp`, `op`, `evt`, message text, and a time window.
- `lvl`, `cat`, and `svc` each take several values.
- Client-side filtering only refines results already fetched.
- The Log Viewer moves to structured entries:
  - The level checkboxes take one `lvl` value each, so several levels can be shown at once.
  - Next to them, a multi-select filter by category, one option per `cat` value, and a filter by component (`comp`).
  - The source multi-select takes one option per `svc` value (`server` and `webui`).
- Newest first by `ts`, tie-broken by `ingestReqId` and then a stable row sequence, with a versioned cursor and defined `from` and `to` bounds, so paging never repeats or skips rows.
- The route reads from the end of the file and across rotated archives instead of walking every line on each request.
- The admin section view keeps the design Log Viewer Redesign gives it: filters that open over it with chips that show them, and auto-refresh that pauses while scrolled away from the newest rows, with a resume control.
- Its rows expand to raw JSON.
- This milestone's plan describes how the category, component, and other field filters and the raw JSON rows look.

#### Traps

- Log Viewer Redesign already gives the Log Viewer this view's design on today's line format, with level checkboxes, a source multi-select, a text filter, a time window, a live indicator with Resume, and rows that expand to the full line.
- `ServerLogService.Read` walks the entire log on every request.

#### Acceptance

- The admin section's Log Viewer filters by every listed field, text, and time window, in filter tests.
- The level filter is one checkbox per `lvl` value, and checking several levels shows entries of exactly those levels, in filter tests with several levels.
- The category and source filters each select several values at once and show entries from exactly those categories or sources, and the component filter shows entries from that component, in filter tests with several categories and sources.
- `/control/logs/server` is gone and `/control/log-viewer` is in OpenAPI and `docs/api.md`, checked by reading them.
- The same filters and cursor return the same rows, and paging never repeats or skips a row, in replay tests for identical filters and paging tests across page and archive boundaries.
- A request reads only as much of the log as its page needs, in a read-cost test on a large log.
- Filters open over the view and its chips show them; rows expand to raw JSON; auto-refresh pauses and resumes as described, in admin section UI tests for the view.
- The new filters and the raw JSON rows look as this milestone's plan describes, checked in a spot check in a desktop browser.
- `npm run verify` passes.

### P27g - Client Log Relay Reliability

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

### P28b - Source Access Policy

- **Status**: ⏳ Planned
- **Goal**: Every path that reads or serves library items asks one server-side source access policy, which allows everything until per-user permissions exist.
- **Depends on**: Library Profiles, whose source condition in the library query the policy joins.

#### Scope

- One policy takes the request's session context and returns the sources it may see.
- It is applied on every item path: library list query, random selection, item play, `GET /api/media/{token}`, `GET /api/thumbnail/{itemId}`, `POST /api/library/item`, the tag-editor model, auto-tag and duplicate scans, library stats, and `GET /api/sources`.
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

### P28c - Account Store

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

### P28d - PIN Login API and Sessions

- **Status**: ⏳ Planned
- **Goal**: LAN and remote clients log in with an account PIN and get a session; localhost stays trusted.
- **Depends on**: Account Store, and Reverse Proxy and HTTPS Access.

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

### P28e - Auth Cutover for API and Admin

- **Status**: ⏳ Planned
- **Goal**: Every API route, the event stream, the admin section, and the recovery page require an account session from LAN and remote clients, and the separate control token is gone.
- **Depends on**: PIN Login API and Sessions.

#### Scope

- Require a session on every API and control route and on the event stream for non-localhost requests.
- The WebUI's files stay open without a session, as Reverse Proxy and HTTPS Access left them, so WebUI Login Gate can load before login.
- The admin section and the recovery page use admin account sessions and no longer accept the control token added in v0.14.0.
- Remove the control token, its setting, and its prompt, including the `adminAuthMode` field on `/control/settings` and in `core-settings.json`.
- No session or token is accepted as a query parameter.
- `GET` and `POST /api/web-runtime/settings` become admin-only.
- Admin-only operations (control plane, source and item management, catalog transfer, account administration, testing routes) reject user-level accounts.
- Testing routes use the same check as the rest of the control plane.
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
- `OperatorTestingService` mutations are protected only by middleware policy.
- `/runtime-config.json` builds `apiBaseUrl` and `sseUrl` from the scheme and host the caller used, which are always the page's own origin, directly or through a proxy, and adds `pairToken` only for a caller that pairing already accepts.
- Auth and secret fields in settings DTOs encourage credential leakage; `GET /control/settings` returns the admin token.
- `LocalRequest.IsLocal` (`Hosting/LocalRequest.cs`) trusts any direct loopback connection with no check of `Origin`, `Sec-Fetch-Site`, or `Host`, `AllowedHosts` isn't set, and no CORS, CSP, or `X-Frame-Options` header is sent (measured).
- So a hostile page open in the server PC's browser can send body-less `no-cors` POSTs to `/control/stop`, `/control/restart`, `/control/update/*`, `/control/testing/reset`, and `/api/show-in-file-manager/{id}`, while routes that need a JSON body answer it 415 (inferred).
- Through DNS rebinding, such a page could read `/control/settings`, token included, and post to `/api/library/delete-files`, and it could frame the admin section (inferred).
- `MapSessionSnapshot` (`ServerHostComposition.cs`) copies each API and control session's `SessionId`, which is its `rr_paired` or `rr_admin` cookie value (`ServerSessionStore.cs`), into `/control/status` (measured), and those cookies stay valid for 720 hours.
- Pairing and control-token problems that go with those flows:
  - Two pairing secrets drift apart: `/api/pair` checks `ServerRuntimeOptions.PairingToken`, while the admin section saves `WebRuntimeSettings.SharedToken`, and `src/core/ReelRoulette.ServerApp/Program.cs` starts with `SharedToken ?? PairingToken` and passes that to a restarted server. Editing the shared token has no effect until a restart, then silently changes the pairing token.
  - `WebRuntimeSettings.AuthMode` is saved by `CoreSettingsService.UpdateWebRuntimeSettings`, but `ServerPairingAuthMiddleware` reads only `RequireAuth`, which the server sets from `AuthMode` only at startup, so setting it to `Off` changes nothing until a restart.
  - `RestartCoordinator.TryLaunchReplacementProcess` in `Program.cs` passes the token to the child as the `CoreServer__PairingToken` environment variable, which other local users can read from `/proc/<pid>/environ` on Linux.
  - The same `reelroulette-dev-token` default is in `src/core/ReelRoulette.ServerApp/appsettings.json` and the `-PairingToken` parameter of `tools/scripts/run-server.ps1`.
  - The WebUI's pairing request lets a network error reject instead of reporting it in an in-app notice, as the other failed pairing outcomes do.

#### Acceptance

- LAN and remote requests without a valid session get a deterministic auth error on every API and control route and on the event stream, in authorization tests across library, playback, source, event stream, admin, and testing routes for localhost, admin, user, and no session.
- The admin section and the recovery page use account sessions, and no control token is accepted anywhere, in the authorization tests for admin routes.
- User-level accounts are refused on admin-only operations, in the authorization tests for user sessions.
- LAN and remote requests to web runtime settings without an admin session are refused, in the authorization tests.
- No settings response contains a secret, and `/control/status` carries no session's cookie value, in server tests.
- Localhost trust holds only for the local Host names, a Tailscale or proxy name still reaches the server as another device, and a state-changing request from another site's `Origin` is refused, in authorization tests of the Host and Origin checks.
- Every page carries `frame-ancestors 'none'`, in server tests of the response headers.
- Active docs no longer describe pairing or control tokens, checked by reading them.
- The WebUI loads and reaches the API and the event stream on its own origin, and the server no longer serves `/runtime-config.json`, in WebUI tests and a server test for the route.

#### Not included

- External programmatic API access.

### P28f - Admin First-Run Setup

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

### P28g - Account Administration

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

### P28h - Self-Service PIN Change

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

### P28j - WebUI Login Gate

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

#### Acceptance

- From another device, no library, random, or player surface is reachable before login; from localhost, no login is shown, in WebUI tests for gating.
- Tiles show each account's colored circle, first letter, and name, in WebUI tests for login.
- Failed PINs and lockouts show clear errors, including the remaining lockout time, in WebUI tests for wrong PIN and lockout.
- Before first-run setup is done, the gate shows the setup-incomplete message, in WebUI tests for setup incomplete.
- Reloading or reopening needs a new login, in WebUI tests for reload.
- API and event stream traffic uses the logged-in session, in WebUI tests for session use.
- The login flow writes structured `LoginSession` entries with no PIN, shown by a captured entry for a login.
- `npm run verify` passes.

#### Release checks

- Manual: The WebUI from another device needs a PIN on every open and reload, on desktop and phone browsers; from the server machine it does not.

#### Not included

- Offline PWA login.
- Remember-me sessions.
- Remembered accounts.
- Biometrics.
- Switching accounts and signing out from the header, which is Account and Profile Picker.

### P28k - Per-User Source Permissions

- **Status**: ⏳ Planned
- **Goal**: Admins choose which sources each user sees, and the source access policy enforces it.
- **Depends on**: Source Access Policy, Account Administration, and Admin Source Management.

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

### P28l - Permission-Aware WebUI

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

### P28m - Per-Account Library Data

- **Status**: ⏳ Planned
- **Goal**: Each account has its own favorites, blacklist, ratings, play history, tags, categories, presets, and profiles, and the library's data from before accounts belongs to the first account.
- **Depends on**: Account Store, Auth Cutover for API and Admin, so every request and event stream names its account, Admin First-Run Setup, whose first admin account takes the existing data, Library Profiles, Profile Tag and Preset Visibility, and Profile Settings and Presets, whose profile state and presets move to accounts.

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

### P28n - Account and Profile Picker

- **Status**: ⏳ Planned
- **Goal**: The header's profile picker also switches accounts, opening another account with its PIN.
- **Depends on**: Library Profiles, whose picker it extends, Per-Account Library Data, and WebUI Login Gate, whose PIN prompt it opens.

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

---

### P33 - Catalog Corruption Detection Off the Startup Path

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

---

### P35 - Server Robustness Findings

- **Status**: ⏳ Planned
- **Goal**: Close the server robustness findings that no other milestone owns, so a stalled or unreadable drive or share cannot stall or fail a refresh, deleted and system files never become items, and the server does no needless work.

#### Scope

- Storage:
  - Stalled source: the refresh stops working on a source whose storage stops responding, keeps that source's items as they are, and logs a warning, instead of crawling on. Decides the threshold and whether the rest of the run continues.
  - Two stats per file: the fingerprint stage's check loop stats each file once, or takes each file's size and write time from the walk.
  - Unreadable folder: a subfolder the server can't read no longer fails the refresh. The walk goes folder by folder, keeps the items under a folder it can't read as they are, and logs a warning.
  - Hidden and recycled files: the walk and source import skip hidden files and folders, AppleDouble `._` files, and the NAS recycle and index folders `#recycle`, `@eaDir`, and `.Trash-*`, so files deleted to a recycle bin and system files never become items.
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
  - The tests also run on Windows in CI, where a folder can't be made unreadable with Unix permissions (inferred).
  - Hidden and recycled files: the walk and source import (`Directory.GetFiles` in `LibraryOperationsService.cs`) skip no folders. A walk returned `._d.mp4`, `.hidden/b.mp4`, `#recycle/c.mp4`, and `a.mp4` (measured).
  - A file deleted through the app, or on a NAS whose recycle bin is on, can come back from `#recycle` as a new or moved item, and an AppleDouble `._` file becomes a video that can't play (inferred).
  - On Linux, .NET reports a name starting with a dot as hidden, and `EnumerationOptions` skips hidden and system entries by default, while the `SearchOption` overload the walk uses skips nothing (inferred).
  - On Windows, an AppleDouble `._` file written over SMB isn't marked hidden, so skipping it takes a name rule (inferred).
  - Admin Source Management replaces source import with adding a source that starts a refresh, so once it lands only the walk lists a source's files.
  - No item in the user's catalog sits in `#recycle`, `.Trash-*`, `@eaDir`, a dot-folder, or a `._` file: 0 of 49,778 (measured), so skipping them removes nothing today.
- Needless work:
  - Telemetry reads: `ApiTelemetryService.GetIncoming` and `GetOutgoing` call `Reverse()` over the whole queue on every control status poll.
  - Session list under lock: `ServerSessionStore.GetActiveSessions` filters, sorts, and projects inside the session lock.

#### Acceptance

- A refresh stops working on a source whose storage stops responding, keeps that source's items, and logs a warning, in its finding's tests with a source whose walk stalls and one whose file checks stall.
- The refresh stats each file once, in the walk or in the check loop, in its finding's test.
- A refresh with an unreadable subfolder refreshes the rest of the source, keeps that folder's items, and logs a warning, in refresh pipeline tests with an unreadable folder.
- The walk skips hidden entries, `._` files, and `#recycle`, `@eaDir`, and `.Trash-*` folders, in refresh pipeline tests of each, and so does source import while it exists, in its tests.
- Each finding above is fixed or explicitly declined with a reason in this entry.
- Each fixed finding has a test.
- `dotnet test ReelRoulette.sln` passes.

#### Not included

- The server's own settings findings (partial posts, the non-atomic write, and the silent load failure), which is Server Settings Robustness, since the admin section saves server settings from any device.
- Logging slow sources and refresh durations, which is Server Instrumentation.
- The server's known bugs, which `ISSUES.md` lists.

---

### P36 - Client Robustness Findings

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

---

### P50 - Desktop App Shell

- **Status**: ⏳ Planned
- **Goal**: An optional desktop app wraps the WebUI as-is and adds the native features a browser can't offer: browsing for a source folder and saving the library export with Save as.
- **Depends on**: Admin Source Management, whose add-folder field gets Browse, and Admin Library Catalog Transfer, whose export gets Save as, and it starts only once the new UI has been in daily use.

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

### P51 - WebUI Volume Boost

- **Status**: ⏳ Planned
- **Goal**: With Enhanced audio on, the volume slider goes above 100%, so a quiet video can play louder than the device's own volume allows.
- **Depends on**: WebUI Loudness Normalization, whose limiter keeps a boost from clipping, and it starts only once the user has used loudness normalization and Enhanced audio for a while and decides a boost is still needed.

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

### P52 - WebUI Tooltips

- **Status**: ⏳ Planned
- **Goal**: The app draws every tooltip itself, in the app's theme, so desktop hover tooltips follow the theme instead of the browser's, and a long press on a touch screen shows the same tip, so icon names and disabled buttons' reasons can be read without a mouse, and the Settings tab's explanations move into tooltips, so the tab shows less text. Low priority, after Animations.

#### Scope

- The app draws every tooltip itself, in the app's theme, so desktop hover tooltips follow the theme instead of the browser's, and a long press on a touch screen shows the same tip.
- On a touch screen, long-pressing any element with a tooltip shows it as a tip beside the element, icon names and disabled buttons' reasons alike.
- The Settings tab's explanations, each setting's hint and each choice's description, move into the tooltip of the setting or choice they explain, so the tab shows only labels and controls.
- The tip shows while the press is held and for about 1.5 seconds after release.
- A long press never also presses the button.
- Elements that already use holding or a long press keep their behavior: dragging presets and tag categories, the player's taps, and opening context menus.
- The blocked Apply keeps its press-to-show notice.
- This milestone's plan describes how the tip looks.

#### Traps

- Tooltips are `title` attributes, which a phone or tablet doesn't show, so the blocked Apply shows its reason in a notice when pressed instead (`blockedReason` on `HeldButton` in `src/ui/FieldValidation.tsx`).
- `HeldButton` gives a disabled or held action's reason as its `title`.
- The app's tooltips are 71 `title` attributes in 16 components under `src/ui/`, and two the library grid sets itself: a tile's file name and its check icon's "Select" or "Deselect" (`libraryGridTile.ts`) (measured).
- A `title` is also an element's accessible name when it has no other, and AGENTS.md keeps controls' accessible names, so an element named only by its `title` needs its name kept another way.
- Tests read tooltips through `title`, with Testing Library's `getByTitle`, `getAttribute("title")`, and `.title`, 71 times in 10 test files, most in `screens/filter.test.ts` (28) and `screens/tags.test.ts` (12), and the filter, foundation, library, and tags screen snapshots hold `title` attributes (measured).
- The Settings tab shows a setting's `hint` as text under it and a choice's `description` as text under its label (`src/ui/SettingControls.tsx`, used throughout `src/ui/SettingsTab.tsx`).
- The loudness target's choices describe their LUFS values, and Automatic its measured baseline, rather than explaining the choice (`src/ui/SettingsTab.tsx`).
- A disabled button gets no pointer or click events in some browsers, so its long press has to be caught around it (inferred).
- Safari on iOS and Chrome on Android show their own callout, menu, or text selection on a long press (inferred).
- Reordering presets and tag categories starts a drag on pointer down on a row's handle (`src/ui/Reorder.tsx`).
- The player's taps and swipes are handled in `src/playback/mediaGestures.ts`, which ignores the click the browser sends after a swipe or a handled tap.
- WebUI Context Menus opens a surface's menu on a long press wherever it has one but on buttons, a tag category's name excepted, so some elements with a tooltip, such as a library tile, the header's now-playing name, Auto Tag's file rows, and a tag category's name, open a menu instead.
- The click a long press ends with is stopped by the context menus' opener, in the document's capture phase (`src/ui/menuOpener.ts`), while the long-press helper only reports it (`takeClick` in `src/ui/longPress.ts`), so a second long press would have to copy that stop; it should move into `listenForLongPress` when this milestone adds its own long press.

#### Acceptance

- On a touch screen, a long press on an element with a tooltip shows its tip beside it while held and for about 1.5 seconds after release, without pressing it, in WebUI tests of long-press tips with touch pointers.
- A long press on a disabled button shows its reason, in WebUI tests of long-press tips on disabled buttons.
- The Settings tab's explanations show as their setting's or choice's tooltip instead of text under it, in Settings screen tests.
- Dragging presets and tag categories, the player's taps, opening context menus, and the blocked Apply's notice work as before, in their existing tests and WebUI tests of a long press on each.
- A mouse shows no tip on a long press, in WebUI tests with a mouse pointer.
- On a desktop, hovering an element with a tooltip shows the app's tip in the app's theme, and the browser shows none of its own, in WebUI tests of hover tips.
- The tip looks as this milestone's plan describes, checked in the spot check.
- `npm run verify` passes, and a spot check in Firefox on the desktop, on the iPad, and on an Android phone.

#### Release checks

- Manual: In Firefox on the desktop, hovering an icon button shows the app's tip in the dark and light themes, and on the iPad and an Android phone, long-pressing an icon button and a disabled button shows the same tip without pressing it.

### P53a - Animations

- **Status**: ⏳ Planned
- **Goal**: The side panel, dialogs, the phone's full-screen overlays, and the bell's list open and close with short animations in one style across devices.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Animations | ⏳ Planned | The animations, with a smooth player resize and a snap behind a temporary switch for the user to choose between. |
| Resize choice | ⏳ Planned | Only the player resize the user chose, with the switch gone. |

#### Animations slice

**Scope**

- Animations for the side panel opening and closing, dialogs, the phone's full-screen overlays, and the bell's list.
- One style across devices, each animation about 150 to 250 ms.
- The app has both a smooth player resize and a snap beside the panel, behind a temporary Developer switch, for the user to choose between in the spot check.
- The switch is kept on the device, not in the profile, so it adds no profile setting and doesn't change the API contract.
- The system's reduced-motion setting turns the animations off.
- Closing has a timeout, so nothing stays open in a background tab.
- The slice's plan describes each animation.

**Traps**

- The side panel, dialogs, the phone's full-screen overlays, and the bell's list have no transition or animation in `src/styles.css`, so they open and close at once.
- Popups fade and slide in over 160 ms and field marks fade over 250 ms, and `prefers-reduced-motion` turns both off (`src/styles.css`).
- `useFadeOut` keeps a fading element rendered for `FADE_MS`, 250 ms, on a timer rather than waiting for the animation to end, and removes it at once with reduced motion (`src/ui/FieldValidation.tsx`).
- Browsers hold back animations, and the events that end them, in a background tab, so a close that waits for one can leave the element open (inferred).
- A smooth player resize changes the video's size on every frame, which may stutter on a phone or tablet (inferred).
- A phone shows the panel as a full-screen overlay, so it can't compare the two resizes.

**Acceptance**

- The side panel, dialogs, the phone's full-screen overlays, and the bell's list open and close animated, and at once with reduced motion, in WebUI tests of each with and without reduced motion.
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

### P53b - Animation Settings and More Surfaces

- **Status**: ⏳ Planned
- **Goal**: Most other surfaces animate in the style Animations sets, and a Settings section turns animations on or off and adjusts them in each profile.
- **Depends on**: Animations, whose style these animations follow, and Profile Settings and Presets, whose Settings tab and settings presets keep the choices.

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

### P54 - Extended Metadata

- **Status**: ⏳ Planned
- **Goal**: Each item can have a title, year, genre, creator or artist, album or series, and comment, stored in the catalog and edited in the app, for one item or several at once. Soon after v0.15.0 ships.
- **Depends on**: WebUI Multi-Select and Bulk Actions, whose selection edits several items at once.

#### Decisions

- The metadata is stored in the catalog and edited in the app, and editing it never touches media files.
- A title defaults to the file's name: only an edited title is stored, and clearing it goes back to the name.
- Sort by name uses the title, through a stored sort key of the title, or else the file's name, with its index.
- Search matches the title too.
- People stay tags, with no field of their own.
- Year filters by a range and sorts.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Server | ⏳ Planned | The metadata in a new catalog schema step, the title-or-name sort key and its index, the title in search, the year range filter, the year sort with its indexes, and writes for one item or several. |
| Contract | ⏳ Planned | The metadata on item reads, its writes and their events, the year range in the FilterState schema, and the year sort, in OpenAPI, the generated WebUI types, and `docs/api.md`. |
| WebUI | ⏳ Planned | Editing the metadata of one item or a selection, titles where the slice's plan says, the year range in the Filter tab, and the year sort. |

#### Server slice

**Scope**

- The metadata columns on `items`, as the catalog moves to the next schema version, with its own upgrade step from the version before.
- Name sort orders by a stored sort key of the title, or else the file's name, with its index.
- Search matches the title as well as the file's name and relative path.
- A year range in the FilterState schema, applied in the list query, its counts, and random selection.
- A stored preset without the year range filters with no year limit.
- A year sort, with its indexes.
- Writes set the metadata of one item, or the same fields on several items at once, and publish an event, one for a write to several items, as WebUI Multi-Select and Bulk Actions' bulk rating does.

**Traps**

- Item Ratings, Rating Filter and Sort, Library Profiles, and Profile Tag and Preset Visibility each move the catalog to a new schema version.
- Per-Account Library Data adds a catalog schema step too, so whichever of the two lands second takes the next version (inferred).
- Name order sorts by the stored `items.file_name_sort_key`, from `LibraryCatalogNameSortKey.Compute`, which orders like OrdinalIgnoreCase, and every other sort's index ties on it (`BuildOrderBy` in `LibraryCatalogListQuery.cs` and `SortIndexesSql` in `LibraryCatalogStore.cs`).
- The refresh pipeline's `nameSortKeys` stage recomputes every stored key when the catalog's `name_sort_key_version` differs from `LibraryCatalogNameSortKey.Version` (`RefreshPipelineService.cs`).
- Search matches the folded file name and relative path with `instr` (`AppendSearch` in `LibraryCatalogListQuery.cs`).
- Every sort has an index, so no sort reads the whole library, and SQLite reads one only when its expression matches the ORDER BY (measured).
- `BuildOrderBy` sorts the other modes by `COALESCE({column}, 0)` and then the name key, which puts items without a value first ascending and last descending (measured).
- Item Ratings gives the 2→3 step its own index SQL, and Rating Filter and Sort puts its sort indexes in their own constant, so this step's indexes go in theirs.
- Library Profiles has the item events carry each item's `sourceId`, so a profile can leave out items in sources it hides.

**Acceptance**

- A catalog at the schema version before opens upgraded and imports upgraded through the new upgrade step, in the upgrade chain's catalog upgrade tests.
- An item without an edited title sorts by its file's name, one with an edited title sorts by the title, and clearing the title goes back to the name, in server tests of the name sort and of title writes.
- The name and year sorts read their indexes, in server tests of the sorts and their query plans.
- Search matches the title, in server tests of search.
- The year range filters the list query, its counts, and random selection, and a stored preset without it filters with no year limit, in server tests of the year range.
- Writes to one item and to several store the fields, publish their event, and leave the media files untouched, in server tests of the writes.
- `dotnet test ReelRoulette.sln` passes.

#### Contract slice

**Scope**

- The metadata on item reads, the writes for one item and several, their events, the year range in the FilterState schema, and the year sort mode, in OpenAPI and the generated WebUI types.
- `docs/api.md` documents the fields, the writes, and the title-or-name sort.

**Traps**

- `LibraryListSort` rejects an unknown mode with a message that lists the modes (`LibraryOperationsService.cs`).

**Acceptance**

- OpenAPI and the generated WebUI types carry the fields, the writes, their events, the year range, and the year sort, in contract tests.
- `docs/api.md` documents them, checked by reading it.
- `npm run verify` passes.

#### WebUI slice

**Scope**

- The slice's plan describes editing the metadata of one item and of several, and where titles show in place of file names.
- Editing the metadata of one item, and of several at once through a multi-select selection, as the slice's plan describes.
- Titles show where the slice's plan says, with the file's name for an item without one.
- Every open WebUI follows a metadata change from its event.
- The year range in the Filter tab, saved in presets and compared in preset matching, with its cases in `preset-filter-equality.json`.
- The year sort in the Library tab.

**Traps**

- Preset equality is locked to `shared/fixtures/preset-filter-equality.json`, which Core's filter comparison and the WebUI's both read, so a case for the year range needs both to compare it.
- WebUI Multi-Select and Bulk Actions acts on a selection through its Selection actions menu.
- Select all selects every item that matches the search and filters, loaded or not, so an edit to it reaches items no tile shows.

**Acceptance**

- Editing one item and a selection stores the fields, and clearing a title shows the file's name again, in WebUI tests of metadata editing.
- Titles show in each place the slice's plan names, in screen tests of each place.
- Another device's metadata change shows without a reload, in WebUI tests of the metadata event.
- The year range is saved in presets and compared in preset matching, in WebUI tests for the year range and the shared fixture's cases.
- The year sort orders the Library tab, in Library screen tests.
- Editing the metadata of one item and of a selection, and the titles, look as the slice's plan describes, checked in the spot check.
- `npm run verify` passes, and a spot check on a desktop browser, the iPad, and an Android phone.

#### Not included

- Reading metadata from media files and writing it back, which is File Metadata Sync.

### P55 - Player Zoom and Pan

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

### P56 - WebUI Ratings on Tiles

- **Status**: ⏳ Planned
- **Goal**: Library tiles show each item's rating. Low priority, since the rating filters and sorts already find files by their rating, and rating badges would clutter the tiles.
- **Depends on**: Item Ratings, WebUI Grid Row Reuse and Zoom, which updates a tile in place, and Rating Filter and Sort, whose rating change kind in the tile effect rule decides whether a rating change patches a tile or reloads the window.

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

### P57 - WebUI Grid Scrollbar Seek

- **Status**: ⏳ Planned
- **Goal**: Dragging the library grid's scrollbar, or an optional timeline rail of the results' dates, letters, or ratings, reaches any part of the results without loading every page before it. Low priority, since filters, sorts, and search already find files without scrolling far down the grid.
- **Depends on**: WebUI Grid Row Reuse and Zoom, and WebUI Multi-Select and Bulk Actions, whose Library look slice puts the grid's scrollbar in the Library tab's right margin, where the timeline rail goes.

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

### P58 - Sharper Thumbnails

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
- Videos are made with ffmpeg's `scale=480:480:force_original_aspect_ratio=decrease`, which enlarges a smaller source, so a 320×240 video gets a 480×360 thumbnail (measured).
- Photos are decoded whole by SkiaSharp, scaled with linear filtering and linear mipmaps without being enlarged, and saved as JPEG at quality 85 (`RefreshPipelineService.cs`).
- At 100 to 160 px tiles, Skia's linear filter keeps 65 to 90% of a photo's fine detail, where a Lanczos resize to the same 480 px keeps about all of it, for 4 to 10% more bytes (measured).
- A thumbnail's `thumbnailVersion` comes from its file's write time and length, and the WebUI puts it in the thumbnail's URL, so browsers fetch a rebuilt thumbnail without further work.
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

### P59 - Tag Rename and Delete Events

- **Status**: ⏳ Planned
- **Goal**: A tag rename or delete reaches every device without listing each item that holds the tag, so its `itemTagsChanged` can go through the 1,000-item cap the other item events use, and a rename or delete of a tag no file has reaches other devices too. Low priority.
- **Depends on**: WebUI Multi-Select and Bulk Actions, whose 1,000-item cap the rename's and delete's events go through.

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

### P60 - Catalog Write Speed

- **Status**: ⏳ Planned
- **Goal**: A catalog write no longer pays a flush to disk each, so bulk changes such as adding thousands of files, renaming a folder, or a metadata backfill spend seconds on writes rather than minutes.
- **Depends on**: Admin Library Catalog Transfer, whose running-server import and backup restore the keeper connection is released for.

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

- Each refresh stage writes an item's changes in one commit: a hashed fingerprint's, a moved item's, a new or removed file's, and each later stage's result.
- Each commit still bumps the catalog's revision once, and each stage still writes only its own columns.

**Traps**

- `PersistHashedFingerprint` makes 3 commits per item, and `PersistMovedItem` up to 4 (`RefreshPipelineService.cs`).
- Each new file, removed file, thumbnail, duration, and loudness result is its own commit.
- At 26 ms a commit, adding files costs about 1.5 min of commits per 1,000 files on top of hashing, renaming a folder of 1,000 files up to 100 s, and a metadata backfill of every item about 21 min at 49,000 items (inferred, from the measured cost).
- A normal refresh changes few items, and Server Robustness Findings measured normal runs at 3.5–6.5 min, mostly the walk and the file checks on the share.
- Stage writes touch only their own columns, so a user's favorite, tag, or rating made mid-stage stays, which refresh pipeline tests check.
- Every write bumps `catalog_meta.revision` in its own transaction, which keeps the list counts' cache correct.
- Admin Source Management relies on a canceled run keeping what it wrote, since every refresh write commits per item or per 1,000 name sort keys.

**Acceptance**

- The catalog revision rises once per item in each stage that changes it, since the thumbnail, duration, and loudness stages each still write their own commit, in refresh pipeline tests of a hashed, a moved, a new, and a removed file.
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

### P61 - Event Stream Heartbeat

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

### P62 - Failed Thumbnail Memory

- **Status**: ⏳ Planned
- **Goal**: A thumbnail that fails isn't made again on every refresh until its file changes, so a file that can't be thumbnailed isn't read from the share again at each refresh.
- **Depends on**: Library Refresh Progress and Summary, whose finished summary counts failed thumbnails.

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

### P63 - Release Workflow Cleanup

- **Status**: ⏳ Planned
- **Goal**: `release.yml`'s matrix step builds the server's legs without the loops and flags left from the desktop client. Low priority.

#### Scope

- The matrix step sets the server's pack values once, without the loop over `components=(server)` and its `case` of one branch.
- `tiers` starts as the result of the `if` that sets it.
- `stage_webui`, which is always true, goes from the matrix and the steps that read it.
- `native_component`, which means the leg is Windows, gives way to the platform.

#### Traps

- Since Desktop Client Removal, `release.yml` builds and publishes only the server.
- The matrix step loops over `components=(server)` with a `case` of one branch, sets `tiers=(stable)` before an `if` whose two branches both overwrite it, sets `stage_webui` to false and then always to true, and sets `native_component` to "server" only on Windows.
- Only a release run shows that a change to the workflow still builds and publishes.

#### Acceptance

- The matrix step's JSON for a dev and a stable version holds the same legs and values as before, apart from the dropped fields, checked by running the step's script for both versions.

#### Release checks

- Agent: The first dev release run after this change builds and publishes the Windows and Linux servers to their dev feeds, as the run before it did.

### P64 - WebUI Module Split

- **Status**: ⏳ Planned
- **Goal**: `tagEditor.ts` and `player.ts` each keep one job, with filter retargeting, Auto Tag, favorite and blacklist handling, and failure recovery in modules of their own. Low priority.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Tags tab services | ⏳ Planned | Filter retargeting and Auto Tag in services of their own, out of `tagEditor.ts`. |
| Player modules | ⏳ Planned | Favorite and blacklist handling and failure recovery in modules of their own, out of `player.ts`. |

#### Tags tab services slice

**Scope**

- Filter retargeting (`retargetFilters`), which rewrites renamed or deleted tags in the presets, the applied filter, the library's stored filter, and the Filter tab's working copy, moves into a service of its own wired in `src/state/appServices.ts`.
- Retargeting sets the presets signal instead of changing presets in place.
- Auto Tag's dialog and scan state move into a service of their own wired in `appServices.ts`.
- `src/tags/tagEditor.ts` keeps the tag editor's state, its background saves, and their echoes.
- `docs/domain-inventory.md` lists the new modules.

**Traps**

- `tagEditor.ts` is 1,303 lines (measured) and mixes four jobs: the tag editor's state, background saves and their echoes, Auto Tag's dialog and scan state, and `retargetFilters`.
- `retargetFilters` changes `store.presets` objects in place without setting the signal, and rebuilds the preset dropdown itself.
- Services are factories wired in `src/state/appServices.ts`, with state in signals and models kept apart from components.

**Acceptance**

- A tag rename that only a preset names gives the presets signal a new list with the renamed tag, so an effect that reads the signal runs, in WebUI tests of retargeting that fail when the preset changes in place.
- The Tags, Filter, and Auto Tag screen tests and the tag save tests pass unchanged, in `npm run verify`.

#### Player modules slice

**Scope**

- Favorite and blacklist handling, the toggles, the server's answers, the item-state event handlers, and the bulk popup's text, move into an item-flags model beside `src/rating/itemRatings.ts`.
- Failure recovery moves out of `src/playback/player.ts` into a module of its own, apart from the player's timer and loop state.
- `docs/domain-inventory.md` lists the new modules.

**Traps**

- `player.ts` is 1,738 lines (measured), with about 130 lines of favorite and blacklist handling (`toggleFlag`, `takeItemState`, the item-state event handlers, `bulkItemStateText`) and about 280 lines of failure recovery tangled into its timer and loop state.
- `src/rating/itemRatings.ts` keeps ratings as a model of its own, which the flags can follow.

**Acceptance**

- The item-flags model and the recovery module each have tests of their own, in new WebUI tests of each.
- The player tests and the player screen tests pass unchanged, in `npm run verify`.

### P65 - Server and WebUI Cleanup

- **Status**: ⏳ Planned
- **Goal**: The tag retarget rule is one rule in C# and the WebUI, locked to a shared fixture, the random route loses the preset id no client uses, the helpers the server and the WebUI each repeat become one each, and the WebUI no longer checks the server's API version, which the update notice makes unneeded.

#### Slices

| Slice | Status | Delivers |
| --- | --- | --- |
| Tag retarget fixture | ⏳ Planned | One tag retarget rule in C# and the WebUI, locked to `shared/fixtures/filter-tag-retarget.json`, which leaves no name twice after a merge. |
| Random preset id | ⏳ Planned | `presetId` gone from the random and cycle requests, in the server, OpenAPI, the generated WebUI types, and `docs/api.md`. |
| Server helpers | ⏳ Planned | One copy of each helper the server repeats. |
| WebUI helpers | ⏳ Planned | One copy of each request and helper the WebUI repeats. |
| Compatibility check | ⏳ Planned | The WebUI's server compatibility check gone, with the API version fields only it reads. |

#### Tag retarget fixture slice

**Scope**

- The tag retarget rule, which renames or removes a tag in a filter's tag arrays, compares names trimmed and folded as the catalog folds them (`LibraryCatalogStore.Fold`), in `FilterTagRevision` and in the WebUI's `retargetTagFilter` (`src/library/tagSave.ts`).
- The tag rename and delete routes pass trimmed names.
- A rename removes a name the array then holds twice, ignoring case, in both, which fixes the duplicate names in "A tag delete or rename can leave a preset that shows as Default or as another preset", and that part leaves the issue.
- `shared/fixtures/filter-tag-retarget.json`, read by a C# test and a WebUI test, locks the rule.

**Traps**

- `RenameIn` and `RemoveFrom` (`FilterTagRevision.cs`), which rewrite presets and each profile's default and current filters, compare untrimmed entries with `OrdinalIgnoreCase`, while the WebUI trims each entry and compares with `toLowerCase`.
- The rename and delete routes pass untrimmed names (`ServerHostComposition.cs`), while the catalog trims.
- Every other shared fixture under `shared/fixtures/` is read by both C# and the WebUI (measured).

**Acceptance**

- C# and the WebUI retarget every case in the fixture alike, in a Core test and a WebUI test reading `filter-tag-retarget.json`.
- A rename that merges two tags leaves the name once in a preset, in server tests of the rename route and WebUI tests of retargeting.
- `dotnet test ReelRoulette.sln` and `npm run verify` pass.

#### Random preset id slice

**Scope**

- `presetId` leaves `POST /api/random` and `POST /api/random/cycle`: the server's preset lookup (`ResolvePreset`), the `all-media` id, and the preset 404 go, and a request without `filterState` picks with the default filter.
- The WebUI's pick body stops sending it.
- A pick no longer clones the filter presets under `LibraryPresetService`'s lock, so it no longer waits on a preset write.
- OpenAPI, the generated WebUI types, and `docs/api.md` drop it.

**Traps**

- The WebUI always sends `filterState`, which wins over `presetId`, so `ResolvePreset`, the `all-media` id, and the preset 404 never run for the only client.
- Every pick still clones the filter presets under `LibraryPresetService`'s lock, which preset writes also hold.

**Acceptance**

- A random pick and the cycle route take no `presetId`, and one without `filterState` picks with the default filter, in server tests of both routes.
- The random request in OpenAPI and the generated types has no `presetId`, in contract tests, and `npm run verify:contracts` passes.
- A pick doesn't wait on a preset write that holds `LibraryPresetService`'s lock, in server tests of a pick during a held preset write.
- `dotnet test ReelRoulette.sln` and `npm run verify` pass.

#### Server helpers slice

**Scope**

- `ResolveFfmpegPath` and `ResolveFfprobePath` become one `ResolveTool(name)` (`RefreshPipelineService.cs`).
- The `playbackRecorded` payload is built once, for `PlayItem` and `RecordPlayback` (`ServerHostComposition.cs`).
- Pair and control session creation share one helper taking the scope and the cookie name.
- `SetFavorite` and `SetBlacklist` share one handler.
- The testing mode's exemption list uses `LibraryRouteGate`'s routes with `StartsWithSegments`, so `/api/versionX` no longer matches it.
- Catalog backups read their settings through `CoreSettingsService`, instead of parsing `core-settings.json` again with their own defaults and limits (`LibraryCatalogBackup.ReadSettings`).
- The tray and Show in File Manager share one desktop check, so a headless run under a user bus no longer writes "Tray UI ended…" on every start.
- Each event stream subscriber cleans up on cancel through `token.Register`, in place of a `Task.Run` waiting on `Task.Delay(Infinite, token)` (`ServerStateService.cs`).

**Traps**

- The testing mode's exemption list repeats `LibraryRouteGate`'s routes with string `StartsWith`, while the rest of the pipeline matches with `StartsWithSegments`.
- The backup settings' defaults of 360 minutes and 8 backups and their limits of 1–10,080 and 1–100 appear in `LibraryCatalogBackup`, `CoreSettingsService`, `ServerRuntimeOptions`, and `ApiContracts`.
- `SupportsTrayHostUi` (`Program.cs`) counts a session bus alone as a desktop, while `DesktopFileManagerLauncher.IsAvailable` doesn't, since an SSH login has one too.

**Acceptance**

- The testing mode's exemption doesn't match `/api/versionX`, in a server test of the exemption.
- Backups follow the settings `CoreSettingsService` reads, in backup tests.
- A headless run under a user bus writes no tray warning, in a ServerApp test of the desktop check.
- `dotnet test ReelRoulette.sln` passes, with the other helpers changing no behavior.

#### WebUI helpers slice

**Scope**

- `requestPlayItem` (`src/api/coreApi.ts`) takes `AppApi` instead of `api.request` and a URL of its own, so a play goes through `sendRequest` once.
- One read of `POST /api/library/item`, with its 404 and 401 handling, serves the player, the Stats tab, and the library.
- One loader of `GET /api/library/stats` feeds the Stats tab and the library baseline, so the stats load once per event while the Stats tab is open.
- The Filter tab loads `/api/sources` through the library's loader, and loads sources, the tag model, and presets together.
- One helper builds preset rows from the server's presets, in place of `presetRowsFromApi`, `presetRowsFromHeaderPresets`, and `filterStateForHeaderPresetSelection`'s own copy.
- The Uncategorized check lives once, in `tagEditorModel.ts`.
- One `trace` helper serves the player and the library.
- `absolutizeMediaUrl` uses the API's URL building.
- `requestVersion` uses `withTimeout` from `api/serverRequest.ts`.
- The screen tests' page harness (`src/test/screens/pageHarness.ts`) settles or cancels a page's pending gathered reloads when a test resets the page, so no test's request reaches the next test's page through the shared fetch stub.

**Traps**

- `statsTab.ts` and `libraryBaseline.ts` both load `/api/library/stats` on `serverReady`, `refreshCompleted`, `itemsRemoved`, and `resyncRequired`, and `src/test/screens/stats.test.ts` expects both loads.
- `library.ts` shares a sources load already under way, while `filterDialog.ts` loads sources on its own, and its `loadRemote` loads sources, the tag model, and presets one after another.
- The player, `statsTab.ts`, and `library.ts` each read `/api/library/item` with the same 404 and 401 handling.
- A screen test whose page ended with a gathered reload pending leaked that query into the next test's page and failed a resync test that passed alone; one test was changed to wait for its reload, and the harness itself still allows it (measured before promotion).

**Acceptance**

- The stats load once per event while the Stats tab is open, in Stats screen tests.
- A play goes through `sendRequest` once, in WebUI tests of the play request.
- A test that ends with a gathered reload pending sends nothing to the next test's page, in a test of the harness.
- `npm run verify` passes, with the other helpers changing no behavior.

#### Compatibility check slice

**Scope**

- The WebUI stops checking the server's API version, minimum compatible API version, and required capabilities: `serverCompatibilityError` in `src/state/serverCompatibility.ts` and its use in `serverConnection.ts` go, with their status messages, since the server always serves the WebUI it talks to and the update notice covers a page left open across an update.
- Capabilities the WebUI reads to offer a feature, such as Show in File Manager's, stay.
- `apiVersion` and `minimumCompatibleApiVersion` leave `/api/version` and the WebUI, with Diagnostics' "(API …)" and the "Ready (API …)" status relay, in the server, OpenAPI, the generated WebUI types, and `docs/api.md`, unless something else reads them when this is promoted.

**Traps**

- The installed app's service worker passes every request through and caches nothing, so every page comes from the server it then talks to (measured before promotion).
- `serverCompatibilityError` runs in `serverConnection.ts`'s version check, and Diagnostics in `SettingsTab.tsx` and the status relay in `serverConnection.ts` show the API version (measured before promotion).

**Acceptance**

- The WebUI connects without an API version or capability check, in server connection tests.
- `/api/version` has no `apiVersion` or `minimumCompatibleApiVersion`, in contract tests, and `npm run verify:contracts` passes.
- `dotnet test ReelRoulette.sln` and `npm run verify` pass.

### P66 - WebUI Typed Contract Reads

- **Status**: ⏳ Planned
- **Goal**: The compiler checks every response and event the WebUI reads against the generated contract, so a contract change that drops or renames a field fails the typecheck where the WebUI reads it.

#### Scope

- `getJson` and `postJson` (`src/state/appApi.ts`) are generic over the generated `paths` type, by route and method, and return the route's response type.
- The events in `ServerConnectionEvents` (`src/state/serverConnection.ts`) are typed from the generated schemas.
- The hand-written `ItemStateChangedPayload` and `PlaybackRecordedPayload` (`src/library/libraryProjectionSync.ts`) and `FilterSource` and `FilterTagModel` (`src/filter/filterDialogModel.ts`) become aliases of the generated types.
- The casts and hand-written parsers that read response bodies give way to the typed reads.

#### Traps

- `getJson` and `postJson` return `any`, and of about 25 places that read a response body, none is tied to its route's schema: about 9 cast with `as`, about 8 go through hand-written parsers, and about 6 stay `any` (measured).
- 7 of the 13 event types are typed `any` in `ServerConnectionEvents`, although generated payload types exist (measured).
- `verify:contracts` only checks that the generated file is fresh.
- The server writes camelCase everywhere, and the WebUI has 27 PascalCase fallback reads in 5 files that typed reads won't allow (measured).
- Library Refresh Progress and Summary's Contract slice types its own reads of the refresh status with the generated types.

#### Acceptance

- Every response read and event handler takes its route's or event's generated type, checked by the typecheck `npm run verify` runs.
- `npm run verify` passes.

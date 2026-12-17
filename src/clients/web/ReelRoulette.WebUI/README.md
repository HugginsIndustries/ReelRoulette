# ReelRoulette.WebUI

Canonical web client project (`Vite + TypeScript + Preact`). Screens are Preact components over shared `@preact/signals` state, with their logic in typed modules.

This app is served by `ReelRoulette.ServerApp` as part of the consolidated runtime.

## Runtime Config

The web app resolves API/SSE endpoints at runtime (no compile-time endpoint constants).

Config shape (required):

```json
{
  "apiBaseUrl": "http://localhost:45123",
  "sseUrl": "http://localhost:45123/api/events",
  "pairToken": "reelroulette-dev-token"
}
```

The app loads it from `/runtime-config.json`, which the server builds for each request (`no-store` fetch).

`pairToken` is optional, but if provided the app can bootstrap pairing automatically.

## Auth + SSE Notes

The app and the API share one origin, so the browser sends the pairing cookie with every request and the event stream.

- Pairing flow:
  - Probe `/api/version`.
  - If unauthorized, call `/api/pair` with token and retry version probe.
- SSE flow:
  - Connect directly to `/api/events`.
  - Track last revision and pass reconnect fallback `lastEventId` query.
  - Handle `resyncRequired` by requerying authoritative APIs.

## Playback state and reloads

- The queue (`src/state/playQueue.ts`, held by `src/state/appStore.ts` as `queue` and `queueIndex`): one list of entries, played and to play, with the index of the playing entry, or with nothing playing, of the entry last played, or -1 while the queue counts as not started, as Stop and a playlist's Load leave it, and a reload's reopen that fails keeps the entry it reopened.
  - Each entry has a key unique within the page, since an item can be queued twice, and its own copy of its item: the playing item is a copy, a session's answer replaces it and refreshes its entry, and the entry takes the playing item's details as it's left, so a favorite or rating set while it played shows when it plays again, all but its saved place, which the item events keep current on every entry (`src/queue/queuedItems.ts`).
  - The list and the index change together, in one `batch`, through the store's methods, each by entry key; the list operations and their index arithmetic are pure functions in `playQueue.ts`.
  - The queue's last `picks` entries are picks ahead (`queuePicks`), as [Picks ahead](#picks-ahead) says.
  - The list holds at most the store's `queueLimit` entries, Admin's Max queue size, which `src/queue/queueLimit.ts` reads at start and after a resync and takes from each `playbackSettingsChanged`, `STARTING_QUEUE_LIMIT` until then. A queue past a lowered limit keeps its entries and has no room, unless Drop oldest files automatically drops played entries down to the limit as files join. The store's `queueRoom` counts what fits, and its additions drop the oldest played entries first while Drop oldest files automatically is on, but refuse nothing: each caller checks the room first, a control through `roomReason` and an action through `queueFull.blocks` (`src/queue/queueFull.ts`), which opens the Queue is full dialog in place of adding, so an addition the user meets as a refusal says why.
    - Files that join without playing, from the Library, a playlist, or the Queue tab's copies, join through `src/queue/queueAdds.ts`, which checks the room as they join.
  - `playingItemId` changes only when another item plays, not when an answer refreshes the same item, so the menus and the rating popover on the playing item, and the Info tab's reload, follow it rather than `current`.
- Reloads (`src/state/reloadPlace.ts`): the page keeps its place in a `sessionStorage` entry as it goes (`pagehide`) and as its tab hides, the playing item's id, its position, whether it played, Auto-Pause held it, and its play counted, and the admin section's page, so a reload in the same tab picks it up while a new tab or a fresh start of the installed app doesn't.
  - The queue goes in an entry of its own, its item ids, its index, how many of its last entries are picks, and the id of the playlist it was loaded from or saved as, written after the place with the old one dropped first, so a queue past the browser's quota loses only itself; ids keep it small, about 39 characters an entry.
  - The page reads the entries once and drops them, so a tab the browser discards and restores without `pagehide` reopens the place it kept as it hid, never an older one.
  - Once the server is ready, the queue comes back through `POST /api/library/items` before the reopen, so the reopen plays its entry in place; the restore applies only while the queue is still empty and nothing plays, and the loaded playlist comes back only with it.
  - The same moments settle the playing video's place on the server (`settlePlace`), sent with `keepalive`, so where a video was left survives the page going.
  - Once the server is ready, the player reopens the item through a fresh playback session, going on with its play, placed by the `resumeAt` the player's recovery uses, and held for Auto-Resume while Auto-Pause wants playback paused.
  - Admin reopens from `App`'s mount, since `App` closes it as it unmounts.
  - The page reloads itself onto a new server build (`src/state/serverBuildReload.ts`), while `App` is mounted, once Reconnecting… doesn't show and a reload would lose nothing, sending its `last.log` line first, and both its reload and the update notice's keep the place before reloading.
  - What a reload would lose is one signal, `reloadLoses` in `src/state/appServices.ts`, which gathers the tabs' unsaved changes, each module's own `holdsReload` (the tag editor's, the Filter, Settings, and Randomization tabs' through their preset drafts, and the playlists'), the open dialogs and overlays, and the requests on their way.
    - `postsInFlight` counts the POSTs sent through `AppApi`, leaving out the `last.log` lines, so every write holds a reload, as do reads that send a body.
    - Anything that goes around `AppApi` joins `reloadLoses` itself, as the import upload's `XMLHttpRequest` does through `transfer.busy`.

## The Queue tab

- A tile's shape and picture follow the grid's rules for a Library tile's (`tileAspectRatio`, `tileImageUrl`), from the sizes its entry carries, so tiles lay out before their pictures load.
- The queue's changes glide (the grid's `glide`), anchored on the first tile in view by key, never on the gap a drag opens, so entries leaving the front never scroll the view. A change that keeps the keys and shapes, as an item event's, only redraws the tiles.

### Picks ahead

- The queue's last `picks` entries are picks (`QueueState.picks`). After every change, picks never reach the index (`withPickRule`, which the store's every change goes through), so a pick that plays, and every pick before it, become ordinary with no code of their own.
  - The store's `setQueue`, which every change goes through, finds the picks that became ordinary by key (`picksJoining`) and emits them as `picksJoined`, in queue order, so a step, a tap, a move, and a drag all report the picks that joined, and a removal, a trim, or a replaced queue reports none, since their keys are gone.
  - The tail's start is the queue's end for every addition: `placeIndex("end")`, and a place before a pick, land there, and `insertEntries` makes any pick before what it inserts ordinary.
  - A move makes the entries it moves ordinary and lands no further than the tail's start, and a removal keeps the count of the picks that stay.
- The store's `ordinaryEntries` and `ordinaryUnplayed` leave the picks out, for what playlists compare and save, the duplicate question's count, and the questions about throwing away unplayed entries.
- The user's room (`queueRoom`) is the room for picks (`pickRoom`) plus the picks, so the store's `makingRoom` trims picks from the tail's end before `makingPickRoom` drops the oldest played entries, and `addPicks` makes room only with the latter.
- `addToQueue` and `playItem`, which every library play and every random pick from R or the Random button go through, take out the picks of their files (`dropPicksOf`). A place before a pick is named the end first (`tailPlace`), so one before the file's own pick still lands at the tail's start.
- The filler (`src/queue/pickAhead.ts`) wants Pick ahead's count less the entries after the index, within the room for picks, while the device's own Autoplay is on and its own Repeat isn't Repeat all, the server has been ready with a library, and the page holds the profile's values, whether or not something plays.
  - It waits while a reload's queue is still being restored (`restoringQueue` in `src/state/reloadPlace.ts`), since the restore applies only to an empty queue.
  - It adds no pick while a tile drags over the queue's grid, which says so through the Queue tab's `setDragging` as a drag starts and ends, dropped or cancelled, so picks that answer meanwhile enter once it ends.
  - `repeatStates` counts ordinary entries only, and the filler follows the device's Repeat, never the Repeat in effect, which with one ordinary entry would turn Repeat all into Repeat one as picks join and back as they drop, so they'd fill and drop in turn.
- The queue's own Play next and Add to queue go through the store's `requeueEntries`, which copies the ordinary entries and moves the picks, keeping their keys, as one block, the moved picks leaving the tail first so only the picks that stay drop for room. Its room check counts the whole block, since a moved pick joins the user's files.
- The grid's landing goes no further than the first pick that stays (`beforePicks` in `src/queue/queueGrid.ts`), so the gap shows where `placeIndex` and `moveEntries` land a drop there.
  - A landing there is kept as the queue's end (`GridDrag.landing`'s null), not as that pick, so a Library drop whose files wait on the already-queued question still lands before the picks after one joins or leaves.
- It asks for the picks it wants in one `POST /api/random/ahead`, with the body a random pick sends, which holds the queue's items (`currentRandomPickRequest`), and how many of them are picks, and adds each to the tail in order, only once its pictures are known (`picturesFor` in `src/queue/queuedItems.ts`). Nothing counts in the shuffle cycle until a pick joins the queue.
- It sends each `picksJoined` to `POST /api/random/record`, one request per change, which counts them in the profile's shuffle cycle, and takes the cycle numbers it answers. A record that fails writes `queue=pick-record-failed` and isn't sent again.
- A `randomCycleChanged` for the active profile names the files a pick or a record counted, here or on another device, and the store's `dropPicks` takes those files' waiting picks out, so filling picks again.
  - An answer still entering skips those files too, so a pick counted while its pictures are read doesn't join the tail.
- A generation counter drops an answer on its way when the queue is replaced as a whole (the store's `queueReplaced`, heard just before the new queue arrives, so a pick asked for as it arrives is the new queue's), the profile switches, the picks drop, or the cycle body or what the profile shows changes.
  - It follows the JSON of the cycle body (`currentRandomCycleRequest`), without the queue's items, rather than its signals, since applying an equal filter still sets the filter's signal. It follows it only once the page holds the profile's values, so a reload's picks stay as they're read.
  - The store's `profileViewChanged`, as the active profile's sources or hidden tags change, does what a new cycle body does, since the server's eligible files follow them.
- A failure stops it until what it wants changes, or the server's ready or a resync. None eligible stops it until files may have become eligible: the cycle body or what the profile shows changes, a library refresh or a source change, or the server's ready or a resync.

## Drags

- Every drag goes through one pointer controller (`src/ui/drag.ts`): the panels' tabs, grips, and handles, admin's Edit Layout, the reordered rows, and Library and queue tiles.
  - It starts a drag past 5 px, after a hold, once armed by a hold or `arm` and moved 8 px, as a finger drags a tile, or at once, captures the pointer, puts the dragged thing back on a cancelled pointer, and uses up the click a drop sends.
  - The reorder geometry (`src/reorder/reorder.ts`) works on spans along either axis.
- A tile's drag lifts it through one core (`liftTile` in `src/ui/tileDrag.ts`), which makes the copy that follows the pointer, and the Library's rules (`dragLibraryTiles`) and the queue grid's (`src/queue/queueGrid.ts`) say what it does.
  - Its pointer is captured by the stage, which never hides, while a panel's pages hide under it.
  - A finger's press is armed by the Touch section's Drag hold, or by the tile's menu opening (`TileDrag.arm`), and the grid cancels its own `touchmove` while one is armed or dragging (`holdsTouch`), as the scroll would otherwise take the finger. The lifting move is the same 8 px that ends a long press, so a press either opens the menu or lifts.
- A Library tile's drag finds a drop target under the pointer through the targets other tabs register (`dropTargets`, as menu surfaces are registered), so no tab imports another. The queue's grid registers one, which opens the gap for it as for its own tiles.
  - It finds the Queue tab's icon as the tab drag finds its rows (`tabIconAt` in `src/ui/panelDrag.ts`), and the Library shows the Queue tab for a tile held there through the panel host, as a tap on the icon does.
- In the queue's grid, the landing is found on a layout the grid makes without showing it (`plan` in `src/grid/tileGridController.ts`), of the tiles that stay without the gap, so the gap's own slide can't move it, by `src/queue/queueLanding.ts`; the grid lays out again, gliding, only when the landing changes.
  - It's found again as the pointer moves, and on each frame the grid has scrolled under it, by its edge scroll or the wheel.

## Web Workflows

From this directory:

```bash
npm install
npm run build
```

`pwsh ./tools/scripts/run-server.ps1` from the repository root builds the WebUI into `dist/` and runs the server with a copy of that build in `artifacts/run-server/webui/`, so a later build reaches the running server only when the script runs again.

Additional commands:

```bash
npm run typecheck
npm run test
npm run verify
```

`npm run verify` performs:

1. contract freshness: `src/types/openapi.generated.ts` matches `shared/api/openapi.yaml`
2. type-check: app code with browser types only (`tsconfig.app.json`), and `src/test` with Node types as well (`tsconfig.test.json`)
3. unit tests (Vitest): typed modules under node, and screen tests in `src/test/screens/`, which mount the page in `happy-dom` against a fake server and event stream (`pageHarness.ts`)
4. production build
5. build-output verification (`dist` artifacts)

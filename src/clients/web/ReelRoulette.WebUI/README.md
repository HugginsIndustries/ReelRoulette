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
  - The list holds at most the store's `queueLimit` entries, Admin's Max queue size, which `src/queue/queueLimit.ts` reads at start and after a resync and takes from each `playbackSettingsChanged`, `STARTING_QUEUE_LIMIT` until then. A queue past a lowered limit keeps its entries and has no room, unless Drop oldest files automatically drops played entries down to the limit as files join. The store's `queueRoom` counts what fits, and its additions drop the oldest played entries first while Drop oldest files automatically is on, but refuse nothing: each caller checks the room first, a control through `roomReason` and an action through `queueFull.blocks` (`src/queue/queueFull.ts`), which opens the Queue is full dialog in place of adding, so an addition the user meets as a refusal says why.
    - Files that join without playing, from the Library, a playlist, or the Queue tab's copies, join through `src/queue/queueAdds.ts`, which checks the room as they join.
  - `playingItemId` changes only when another item plays, not when an answer refreshes the same item, so the menus and the rating popover on the playing item, and the Info tab's reload, follow it rather than `current`.
- Reloads (`src/state/reloadPlace.ts`): the page keeps its place in a `sessionStorage` entry as it goes (`pagehide`) and as its tab hides, the playing item's id, its position, whether it played, Auto-Pause held it, and its play counted, and the admin section's page, so a reload in the same tab picks it up while a new tab or a fresh start of the installed app doesn't.
  - The queue goes in an entry of its own, its item ids, its index, and the id of the playlist it was loaded from or saved as, written after the place with the old one dropped first, so a queue past the browser's quota loses only itself; ids keep it small, about 39 characters an entry.
  - The page reads the entries once and drops them, so a tab the browser discards and restores without `pagehide` reopens the place it kept as it hid, never an older one.
  - Once the server is ready, the queue comes back through `POST /api/library/items` before the reopen, so the reopen plays its entry in place; the restore applies only while the queue is still empty and nothing plays, and the loaded playlist comes back only with it.
  - The same moments settle the playing video's place on the server (`settlePlace`), sent with `keepalive`, so where a video was left survives the page going.
  - Once the server is ready, the player reopens the item through a fresh playback session, going on with its play, placed by the `resumeAt` the player's recovery uses, and held for Auto-Resume while Auto-Pause wants playback paused.
  - Admin reopens from `App`'s mount, since `App` closes it as it unmounts.
  - The page reloads itself onto a new server build (`src/state/serverBuildReload.ts`), while `App` is mounted, once Reconnecting… doesn't show and a reload would lose nothing, sending its `last.log` line first, and both its reload and the update notice's keep the place before reloading.
  - What a reload would lose is one signal, `reloadLoses` in `src/state/appServices.ts`, which gathers the tabs' unsaved changes, each module's own `holdsReload` (the tag editor's, the Filter, Settings, and Randomization tabs' through their preset drafts, and the playlists'), the open dialogs and overlays, and the requests on their way.
    - `postsInFlight` counts the POSTs sent through `AppApi`, leaving out the `last.log` lines, so every write holds a reload, as do reads that send a body.
    - Anything that goes around `AppApi` joins `reloadLoses` itself, as the import upload's `XMLHttpRequest` does through `transfer.busy`.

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

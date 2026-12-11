# ReelRoulette To Do

Small work that isn't a bug and is too small to be a milestone, and continuing work such as tuning, art, and audio, one line each, by area. Its rules are in the tracker skill.

## Scripts

- `tools/scripts/copy-live-data.sh` could take a `--backups` flag that adds the data folder's `backups/`, as `--thumbnails` and `--logs` add theirs, so a check that needs a backup, such as one of the `.before-upgrade` backup an upgrade takes, works on the copy and never on the live folder.

## Library

- Add an option, such as in Appearance, that shows a video's length on its Library tile (`src/clients/web/ReelRoulette.WebUI/src/library/libraryGridTile.ts`).
- Revisit the Browser-Playable Filter (`src/core/ReelRoulette.Core/Filtering/BrowserPlayableContainers.cs`) once the server remuxes and transcodes, since every file then plays in every browser.

## Playback

- Tone-map an HDR video to SDR when it's transcoded, such as with ffmpeg's `zscale` and `tonemap` filters, since the 8-bit H.264 transcode keeps its HDR colors untranslated (`src/core/ReelRoulette.Server/Services/PlaybackStreamService.cs`, `RunArguments`).

## WebUI build

- The WebUI's one JavaScript bundle passed Vite's 500 kB chunk-size warning (504.61 kB, from 499.33 kB on main, measured 2026-12-09 on the CachyOS desktop), so split it, such as by loading the admin section on demand (`src/clients/web/ReelRoulette.WebUI/vite.config.ts`, `src/clients/web/ReelRoulette.WebUI/src/ui/Admin.tsx`).

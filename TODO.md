# ReelRoulette To Do

Small work that isn't a bug and is too small to be a milestone, and continuing work such as tuning, art, and audio, one line each, by area. Its rules are in the tracker skill.

## Scripts

- `tools/scripts/copy-live-data.sh` could take a `--backups` flag that adds the data folder's `backups/`, as `--thumbnails` and `--logs` add theirs, so a check that needs a backup, such as one of the `.before-upgrade` backup an upgrade takes, works on the copy and never on the live folder.

## Library

- Add an option, such as in Appearance, that shows a video's length on its Library tile (`src/clients/web/ReelRoulette.WebUI/src/grid/tileGridTile.ts`).
- Revisit the Browser-Playable Filter (`src/core/ReelRoulette.Core/Filtering/BrowserPlayableContainers.cs`), since the server converts what a browser can't play: see the open question What Only files this browser can play means in [the design doc](docs/design.md#open-questions).

## Playback

- End a page's conversion when it stops playback or closes, rather than only at its next session, once the open question When a page's conversion ends in [the design doc](docs/design.md#open-questions) is settled (`src/core/ReelRoulette.Server/Services/PlaybackSessionService.cs`).
- On the iPad, a copied stream's resume jump deep into a large GOP can fall back to an encode, as Alien Romulus's and Terminator Salvation's did: Safari drops and asks again for the segment it lands in until the start limit retries the video. `fastSeek` is the candidate, which lands up to one GOP early: see the open question Where a copied stream's resume jump lands in [the design doc](docs/design.md#open-questions) (`src/clients/web/ReelRoulette.WebUI/src/playback/player.ts`, `seekToResume`).
- Tone-map an HDR video to SDR when it's transcoded, such as with ffmpeg's `zscale` and `tonemap` filters, since the 8-bit H.264 transcode keeps its HDR colors untranslated (`src/core/ReelRoulette.Server/Services/PlaybackStreamService.cs`, `RunArguments`).
- Carry an HDR10 video's mastering display and content light level metadata into a copied stream's init segment, which the MP4 muxer leaves out (no `mdcv` or `clli` box) though the video carries it in each keyframe, as Apple's HLS authoring specification asks (item 1.8, https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices) (`src/core/ReelRoulette.Server/Services/PlaybackStreamService.cs`, `RunArguments`).
- Correct the reason the comment on `isIosTouchWebKit` gives for pseudo-fullscreen on the iPad, that Safari there has no fullscreen for elements other than video: iPadOS Safari has element fullscreen, prefixed since iPadOS 12 and unprefixed since 16.4, with a close button the page can't hide, by MDN's compatibility data (https://raw.githubusercontent.com/mdn/browser-compat-data/main/api/Element.json), and whether a home-screen web app has it isn't documented. Only the iPhone has fullscreen for video alone (`src/clients/web/ReelRoulette.WebUI/src/playback/stageFullscreen.ts:60`).

- Claim `playsLacedAudio` in Firefox once Firefox plays laced Matroska sound whole through Web Audio, whose cause `LACED_AUDIO_CHOPPED`'s comment gives, so laced MKVs play directly there again rather than through the server's conversion (`src/clients/web/ReelRoulette.WebUI/src/playback/playbackHints.ts`).

## WebUI build

- The WebUI's one JavaScript bundle passed Vite's 500 kB chunk-size warning (504.61 kB, from 499.33 kB on main, measured 2026-12-09 on the CachyOS desktop), so split it, such as by loading the admin section on demand (`src/clients/web/ReelRoulette.WebUI/vite.config.ts`, `src/clients/web/ReelRoulette.WebUI/src/ui/Admin.tsx`).

## Hosting

- Plan a cloud standby: a second server on a hosted machine, kept in step with the media and the catalog at home and reached only over Tailscale, so the library stays reachable when the PC and the NAS are down, such as in a long power outage. It would cost about €16 to €31 a month before VAT, as of 2026-12-25, and nothing in it is tested or settled. Start from the idea, its costs, and what's still to find out in `artifacts/scratch/cloud-standby/notes.md`.

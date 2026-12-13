# ReelRoulette Known Issues

Known bugs: things that behave wrong. Improvements are planned work and go in `MILESTONES.md`. Its format is in the tracker skill.

## Tags and presets

### A tag delete or merge can leave a preset that shows as Default or as another preset

- **What goes wrong**: Deleting a tag removes it from every preset, and merging a tag into another, by renaming it onto the other's name, puts the other in its place in every preset, so a preset can be left holding the default filter, or the same filter as another preset:
  - The WebUI names the default filter Default, so choosing a preset that holds it shows Default in the preset dropdown and the Filter tab's heading.
  - The WebUI names the first preset whose filter matches, so choosing the later of two presets with one filter shows the earlier one's name there.
  - The retired desktop's Add Preset, and the WebUI's before v0.15.0, could save either kind of preset too, so the catalog can still hold them.
- **How to make it happen**:
  - Save a preset whose only condition is one tag, delete that tag in the Tags tab or on another client, then choose the preset (measured, in Library and Tags screen tests).
  - With tags Bob and Robert in one category, save one preset including Bob and another including Robert, otherwise the same, rename Bob to Robert in Edit Tag and save, then choose the second preset (inferred). Deleting a tag does the same when that tag was all that set one preset apart from another (inferred).
- **How much it matters**: Low. Each preset applies what it now holds and keeps its name in the Filter tab's preset list, where it can be renamed or deleted (inferred).
- **Since**: v0.15.0 for a preset that shows as Default, which WebUI Tweaks named None before Profile Settings and Presets renamed it. A preset that shows as another one is in v0.12.0 at least, whose WebUI also named the first preset whose filter matches. A tag delete has left presets with no conditions since v0.9.0.
- **Where**:
  - `DeleteTag` and `UpdateTag`'s merge in `src/core/ReelRoulette.Core/Library/LibraryCatalogSession.cs`, which `/api/tag-editor/delete-tag` and `/api/tag-editor/update-tag` reach, remove the tag's id from each preset's included and excluded tags, or put the merged-into tag's id in its place, through `LibraryCatalogStoredValues`.
  - `resolvePresetAnchor` in `src/clients/web/ReelRoulette.WebUI/src/filter/filterStateModel.ts` names the default filter Default, and otherwise the first preset whose filter matches.
  - The server keeps such presets. Per-Preset Preset Writes makes the preset routes refuse a preset holding the default filter or another preset's, which tag deletes and merges don't go through.

### Renaming a category can give it the same place as another category

- **What goes wrong**: Renaming a category saves the position it shows on this device as its sort order. After a category above it was deleted, that position can equal the sort order another category still has stored, so the two share a place, sort by name between themselves, and can swap places in the Tags tab, the Filter tab, and the profile dialog (inferred).
- **How to make it happen**: With categories A, B, C, and D in that order, delete A on another device and save. Then, on this device, rename D in Edit Category and save: D is saved with sort order 2, which C still has (inferred from the code, not reproduced).
- **How much it matters**: Low. It takes a category deleted and another renamed afterwards, and the result is two categories in name order rather than the order the user set, which reordering them puts right.
- **Since**: v0.15.0, whose Edit Category saves a rename this way.
- **Where**:
  - `saveCategoryEdit` in `src/clients/web/ReelRoulette.WebUI/src/tags/tagEditor.ts` sets a renamed category's `sortOrder` to its index in the order this device shows.
  - The Tags tab's model numbers the shown categories 0, 1, 2, and so on (`src/clients/web/ReelRoulette.WebUI/src/tags/tagEditorModel.ts`), while the catalog keeps each category's stored `sort_order` (`UpsertCategory` in `src/core/ReelRoulette.Core/Library/LibraryCatalogSession.cs`), which a delete leaves with a gap.
  - `bySortOrderThenName` in `tagEditorModel.ts` orders two categories with the same sort order by name.

## Filter tab

### Erasing a duration on the iPad leaves the Filter tab's changes

- **What goes wrong**: An emptied Min or Max duration still counts as a change. The Filter tab's heading stays "Preset: Default*", the orange dot stays, and Apply and Discard changes stay enabled, while the field shows no red icon. An empty duration should be no limit (measured, on the user's iPad).
- **How to make it happen**: On the iPad, in Safari or the installed app, type a duration in Min or Max, such as "1:00" or "abc", leave the field by tapping elsewhere, tap the field again, and erase it. Leaving with the keyboard's hide button instead works correctly, and so do other devices and other General changes put back (measured, on the user's devices).
- **How much it matters**: Low. It takes a duration typed, left with a tap, and erased on the iPad, and Discard changes puts the filter back (inferred).
- **Since**: v0.15.0, where the Filter tab's dot compares the tab with the applied filter.
- **Where**:
  - `DurationRow` in `src/clients/web/ReelRoulette.WebUI/src/ui/FilterDialog.tsx` reads each keystroke with `typeDuration` and the field's change event with `changeGeneral`.
  - `filterAsFieldsRead` in `src/clients/web/ReelRoulette.WebUI/src/filter/filterDialogModel.ts` reads each duration as its field's text for the dot, the heading's star, and Apply.
  - The Filter screen tests "a minimum of "1:00" typed, left, and erased with a browser's events…", for both fields and both texts, replay a browser's events for these steps and pass (measured). The cause is likely how iPadOS orders its events when focus moves by a tap (inferred).

## Field validation pattern

### Field tooltips don't show for fields low on the iPad's screen

- **What goes wrong**: On the iPad's installed app, a flagged field low on the screen shows its red icon but not its tooltip, so the message saying what the field expects never appears. Advance after, near the top of the Settings tab, and the Favorites and Blacklisted pair, a dropdown that opens no keyboard, show theirs, and desktop Firefox and the Pixel's installed app show every field's tooltip (measured). These fields don't show theirs (measured):
  - The Filter tab's Min and Max durations, at the bottom of that tab.
  - Loudness normalization settings' Manual target and boost limit.
  - Compression settings' Custom values.
- **How to make it happen**: On the iPad's installed app, type a value that isn't valid into one of those fields, such as −5 in Loudness normalization settings' Manual target (measured).
- **How much it matters**: Moderate. The field is flagged and keeps the value in use, but the user can't see what it expects without trying values.
- **Since**: v0.15.0, whose WebUI added the field validation pattern.
- **Where**:
  - `placeTip` in `src/clients/web/ReelRoulette.WebUI/src/ui/FieldValidation.tsx` places the fixed tooltip from its icon's `getBoundingClientRect`. When the keyboard opens, iOS shifts the visual viewport to keep a low field in view, and the tooltip's position likely doesn't account for that shift (inferred).
  - Rendering the tooltip outside the field's containers, in the page, the open dialog, or the fullscreen stage, didn't help (measured).

## Player

### A video that fails at the same point mid-file may recover without end

- **What goes wrong**: A video that fails after it has played gets a fresh media URL and plays on from where it failed. The flag that allows one recovery clears on every `playing` event, so when the video plays again from there and fails at the same point, it recovers again, without end, and never reaches the range request that shows a message or skips the file (inferred).
- **How to make it happen**: Play a video whose decoding fails at a fixed point after it has started, in a browser that plays it up to there (inferred). The files measured so far all failed at load, before they played.
- **How much it matters**: Low. It takes a file that fails partway through, but then the player keeps reloading it from that point, sending `POST /api/play/{itemId}` each time, instead of showing a message or moving on (inferred).
- **Since**: v0.15.0, whose WebUI recovers a video that fails after it has played.
- **Where**:
  - `mediaFailedNow` in `src/clients/web/ReelRoulette.WebUI/src/playback/player.ts` recovers a video that has played while `recovered` is false.
  - `recover` sets `recovered` and plays the fresh URL from the failed position, and `videoPlaying` clears `recovered` on every `playing` event.
- **Intended fix**: WebUI Playback Cutover and Format Resilience sends a video that fails again at the place it recovered from to the range-request probe, and so to its transcode retry, instead of recovering it again.

### The sound drifts out of sync on iOS with Enhanced audio on

- **What goes wrong**: On the iPad, with Enhanced audio on, a video's sound drifts out of sync with its picture, most of all once the video loops (measured, on the user's iPad). Pause then Play doesn't reliably bring it back in sync (measured).
- **How to make it happen**: On the iPad's installed app, with Enhanced audio on (its default), play a video with Loop on and let it loop a few times. With Enhanced audio off, the same video stays in sync (measured).
- **How much it matters**: Moderate. It affects any video that loops on an iPhone or iPad with the default settings (inferred for the iPhone). The workaround is to turn Enhanced audio off in the Settings tab's Audio section, which is a profile setting, so it gives up loudness normalization and compression on every device that uses the profile. The iPad keeps its volume slider, in iPadOS 26.6 (measured). Where the browser makes the volume read-only, as Apple documents for iOS, the slider hides, and no iPhone has been measured.
- **Since**: v0.15.0, whose WebUI added Enhanced audio.
- **Where**:
  - `start` in `src/clients/web/ReelRoulette.WebUI/src/playback/audioStage.ts` routes the video's sound through Web Audio with `createMediaElementSource`, on the first tap or key while Enhanced audio is on.
  - `syncVideo` in `src/clients/web/ReelRoulette.WebUI/src/playback/player.ts` sets the browser's own `loop`, which seeks back to the start at the video's end. `repeatStretch` repeats Timer mode's stretch by setting `currentTime` while the video plays.
  - Why WebKit drifts isn't established. WebKit's `AudioSourceProviderAVFObjC`, which feeds a video's sound to Web Audio, doesn't line the sound up with the picture again after a seek (inferred, from WebKit's source), but Pause then Play, which resets its timing, doesn't reliably fix it (measured).
  - WebKit has open bugs on it: [221334](https://bugs.webkit.org/show_bug.cgi?id=221334), where sound through Web Audio is delayed and out of sync with the video, and [301824](https://bugs.webkit.org/show_bug.cgi?id=301824), where media through Web Audio isn't kept in sync.
  - Ruled out: the server sends the original file and answers range requests correctly, and a loop fetches nothing new (measured). Nothing in the WebUI seeks, pauses, or changes the gain when the browser's own loop wraps.

### Surround sound is choppy in Firefox with Enhanced audio on

- **What goes wrong**: In Firefox, with Enhanced audio on, a video whose sound is 7.1 AAC, 5.1 HE-AAC, or 5.1 Opus plays with very choppy sound, while its picture plays fine (measured, in Firefox 162 on Linux, with three MKV films played directly).
- **How to make it happen**: In Firefox on Linux, with Enhanced audio on, play a video whose first sound track is 7.1 AAC, 5.1 HE-AAC, or 5.1 Opus.
- **How much it matters**: Moderate for the films it hits: about 11 in the library by their file names' tags, 4 tagged 7.1 and 7 with surround Opus (measured, on a copy of the catalog). Films with 5.1 HE-AAC sound aren't in that count, since their tags say only AAC 5.1, so more are hit (inferred). The workaround is to turn Enhanced audio off, which is a profile setting, so it gives up loudness normalization and compression on every device that uses the profile.
- **Since**: v0.15.0, whose WebUI added Enhanced audio (inferred: the gain stage hasn't changed since).
- **Where**:
  - `start` in `src/clients/web/ReelRoulette.WebUI/src/playback/audioStage.ts` routes the video's sound through Web Audio with `createMediaElementSource`, into gains, a compressor, a limiter, and more gains, each at its default channel settings.
  - The chain only mixes, which can't create gaps (inferred), so the cause may be in how Firefox decodes multichannel sound and hands it to Web Audio (inferred).
  - One path in the chain could chop: Firefox's compressor rebuilds itself, resetting its look-ahead, whenever its input's channel count changes ([DynamicsCompressorNode.cpp](https://searchfox.org/firefox-main/source/dom/media/webaudio/DynamicsCompressorNode.cpp)), though nothing was found that changes it for these videos.
  - Short plays of five videos with 5.1 AAC sound, one of them HE-AAC, brought no complaint (measured, a few seconds each), but a longer play of a film with 5.1 HE-AAC sound was choppy (measured), so those plays were too short to tell whether 5.1 AAC is affected.
  - No public Mozilla bug matches.
- **Intended fix**: Enhanced Audio for Surround Sound finds the cause with a headless Firefox test, then fixes it where the test places it.

### 7.1 sound loses its dialogue with Enhanced audio on

- **What goes wrong**: With Enhanced audio on, a video with 7.1 sound plays only its front left and right channels, dropping its center, which carries the dialogue, its surrounds, and its LFE (inferred, from the Web Audio spec and Firefox's source).
- **How to make it happen**: With Enhanced audio on, play a video with 7.1 sound that the browser plays directly, as Firefox plays an MKV with 7.1 AAC. 5.1 sound folds into stereo properly, its center included.
- **How much it matters**: Moderate for those films, whose dialogue goes missing or faint: about 4 in the library are tagged 7.1 by their file names (measured, on a copy of the catalog). The workaround is to turn Enhanced audio off.
- **Since**: v0.15.0, whose WebUI added Enhanced audio.
- **Where**:
  - The chain's first `DynamicsCompressorNode` folds its input into stereo, since Web Audio fixes its channel count at 2, clamped-max, with the speakers interpretation ([Web Audio spec](https://www.w3.org/TR/webaudio/#DynamicsCompressorNode)).
  - The speakers interpretation defines folds only for 1, 2, 4, and 6 channels, and falls back to discrete for any other count, which keeps the first two channels and drops the rest ([Web Audio spec](https://www.w3.org/TR/webaudio/#enumdef-channelinterpretation)).
  - Firefox's `AudioChannelsDownMix` keeps only the first two channels of more than six (inferred, from a summary of [AudioChannelFormat.h](https://searchfox.org/firefox-main/source/dom/media/AudioChannelFormat.h)).
- **Intended fix**: Enhanced Audio for Surround Sound folds 7.1 into stereo at the head of the chain.

## Server

### An import can point two sources at one folder

- **What goes wrong**: An import checks each folder it points an uploaded source at only for being a full path to a folder on the server, not against the other folders it remaps or the sources it keeps. Two fields aimed at one folder, one inside another, or one at a folder a kept source holds all pass, so each file in both gets two items (inferred).
- **How to make it happen**: Import a library with two sources, and type the same folder on this server into both fields (inferred from the code, not reproduced).
- **How much it matters**: Low. It takes a slip while filling several fields, and the extra items show in the library and in duplicate review, where they can be removed (inferred).
- **Since**: v0.15.0, whose admin import added the folder fields.
- **Where**:
  - `CheckPath` with `forImport` in `src/core/ReelRoulette.Server/Services/LibrarySourceService.cs` skips the overlap checks, which the WebUI's import dialog relies on.
  - `Remap` in `src/core/ReelRoulette.Server/Services/LibraryCatalogTransferService.cs` resolves each folder with `ResolveTypedRootPath` and checks nothing else; it also drops a folder that isn't a full path silently, which the WebUI blocks.

### A failed stop leaves restart and stop stuck

- **What goes wrong**: Restart and stop set a flag that is cleared only when the request is refused. If the scheduled stop fails or the process doesn't exit, every later restart or stop answers "already in progress".
- **How to make it happen**: Request a restart or stop while something keeps the process from exiting, then request another.
- **How much it matters**: Low. It's rare, but getting out of it takes stopping the process by hand (inferred).
- **Since**: v0.9.0.
- **Where**: `_restartInProgress` in `RestartCoordinator.TryScheduleStop`, which `TryRestartAsync` and `TryStopAsync` share, in `src/core/ReelRoulette.ServerApp/Hosting/RestartCoordinator.cs`.

### Autostart status misses other ways it is off

- **What goes wrong**: Launch Server on Startup shows as on whenever the autostart file lacks `Hidden=true`, even when `X-GNOME-Autostart-enabled=false` turns it off or the `Exec` target no longer exists.
- **How to make it happen**: Turn the entry off in the desktop's startup applications settings, or move the server after turning the setting on.
- **How much it matters**: Low. The setting reads on while the server won't start at login.
- **Since**: v0.11.0.
- **Where**: `LinuxXdgStartupLaunchService.GetStatusAsync` in `src/core/ReelRoulette.ServerApp/Hosting/LinuxXdgStartupLaunchService.cs`.

### Stopping mid-refresh waits for a file's hash

- **What goes wrong**: The refresh's fingerprint stage hashes each whole file synchronously, with no cancellation, so stopping the server during a large file waits for its hash to finish. The source stage's hashing of the files that might be a missing item, and its walk of a source's folders, can't be stopped either.
- **How to make it happen**: Stop or restart the server while a refresh fingerprints a large file, or walks a large source, more so on a slow share.
- **How much it matters**: Low. A stop or restart is late by as long as reading the rest of that file, or the rest of that walk, takes (inferred).
- **Since**: v0.9.0.
- **Where**:
  - `FileFingerprintService.ComputeFingerprint` in `src/core/ReelRoulette.Core/Fingerprints/FileFingerprintService.cs`, called from the fingerprint stage in `src/core/ReelRoulette.Server/Services/RefreshPipelineService.cs`.
  - The source stage's move matching in `RefreshPipelineService.cs` hashes its candidates with the same call.
  - `EnumerateMediaFiles` in `RefreshPipelineService.cs` walks a source with `Directory.EnumerateFiles`, which takes no cancellation.

### A restarted server can replay events without a resync

- **What goes wrong**: The server's event revisions start at zero on every start. A client that reconnects after the restarted server has published past that client's last event ID, but no further than its replay history, gets a partial replay from the new server and no `resyncRequired`, so it misses changes.
- **How to make it happen**: Restart the server while a client is away, let the restarted server publish more events than the client had seen, then reconnect the client.
- **How much it matters**: Low. The client keeps stale state until it reloads, and only within that window of revisions (inferred).
- **Since**: v0.9.0.
- **Where**: The revision counter in `ServerStateService`, in `src/core/ReelRoulette.Server/Services/ServerStateService.cs`.

### Devices reload everything on each wake after a server restart

- **What goes wrong**: The `resyncRequired` the server sends a stream that reconnects with a gap takes a new event revision that never enters the replay history, so the revisions it hands out leave holes, and the gap check counts those holes as missed events. After a restart, each device that wakes holding an older such revision gets another full resync, reloading the library, tags, stats, and presets, until real events fill the history (inferred). No state is lost.
- **How to make it happen**: Restart the server, then let two devices, such as the iPad and a phone, each reconnect, sleep, and wake in turn before anything publishes an event. Each wake gets a `resyncRequired` (inferred).
- **How much it matters**: Low. It costs reload traffic and a flicker of each tab after a restart, until real events arrive, and once more for the device holding the older hole (inferred).
- **Since**: v0.9.0 (inferred).
- **Where**:
  - The event stream route in `src/core/ReelRoulette.Server/Hosting/ServerHostComposition.cs` builds a reconnecting stream's own `resyncRequired` with `ServerStateService.CreateEnvelope`.
  - `CreateEnvelope` in `src/core/ReelRoulette.Server/Services/ServerStateService.cs` takes a new global revision and doesn't add the event to the replay history.
  - `GetReplayAfter` reports a gap whenever an empty history's current revision differs from the client's, and otherwise whenever the client's revision is more than one below the oldest kept one. After two per-stream resyncs take revisions 1 and 2, `GetReplayAfter(1)` reports a gap (measured, in a harness of the real `ServerStateService`).
  - The WebUI reopens its stream on each visibility or focus change (`src/clients/web/ReelRoulette.WebUI/src/state/serverConnection.ts`) and takes the revision of the `resyncRequired` it gets.

### Unscanned videos match neither audio filter

- **What goes wrong**: **With audio** matches `has_audio = 1` and **Without audio** `has_audio = 0`, so a video whose audio hasn't been scanned (`has_audio` NULL) is hidden by both. Which of them should include it is undecided, and `docs/api.md`, the WebUI's labels, and tests follow whichever is chosen.
- **How to make it happen**: Filter by either audio option while a refresh hasn't yet scanned new videos, or for a video ffmpeg can't read.
- **How much it matters**: Low. A full refresh with ffmpeg scans every video it can read.
- **Since**: v0.9.0.
- **Where**: `LibraryCatalogListQuery` in `src/core/ReelRoulette.Core/Library/LibraryCatalogListQuery.cs`.

### A video replaced at the same path keeps its old loudness

- **What goes wrong**: When a video's file is replaced by a different one at the same path, refresh hashes the new file and probes it again, but keeps the old file's loudness, so Loudness normalization sets the new file's volume from the old file's loudness (inferred).
- **How to make it happen**:
  - Replace a video in a source folder with a different video under the same name, such as a re-encoded or trimmed copy, then refresh. Rescan loudness on the next refresh, in admin's Library refresh card, corrects it.
  - Copy a video into a source folder on the NAS while a refresh runs. The refresh adds the partly copied file, the fingerprint stage marks it unstable, and the loudness stage still scans it, since whether it has audio isn't known yet. Once the copy ends, its size changes and it is hashed again, but its loudness is never scanned again (inferred).
- **How much it matters**: Low. Replacing a file in place is rare, and a copy has to overlap a refresh's loudness stage (inferred), but the wrong loudness stays until a forced rescan, with nothing to show it's stale.
- **Since**: v0.9.0, when the server took over refresh.
- **Where**: In `src/core/ReelRoulette.Server/Services/RefreshPipelineService.cs`:
  - The fingerprint stage marks a changed file's fingerprint stale (`FingerprintStatus = 3`) and doesn't clear its loudness.
  - `NeedsLoudness` scans again only a video never scanned, scanned under an older analysis version, or with a recorded error.
  - The loudness stage scans an item whose `HasAudio` is null whatever its fingerprint's state, so it scans a file the fingerprint stage marked unstable (inferred).

### Reading the tag model takes the catalog's write lock

- **What goes wrong**: The read behind the Tags and Filter tabs' tags opens a write connection and starts an immediate transaction, so it takes the catalog's write lock. It waits up to the 1 s busy timeout behind a refresh's writes, then fails with "database is locked" as a bare 500, and while it runs it holds off writers (inferred).
- **How to make it happen**: Open the Tags or Filter tab, or play another item while the Tags tab shows, during a refresh that writes many items, such as one adding thousands of files (inferred).
- **How much it matters**: Low. A refresh's writes are short, so the read usually gets the lock in time, and when it doesn't, the tab fails to load its tags (inferred).
- **Since**: v0.13.0.
- **Where**: `LibraryCatalogSession.ReadTagEditor` in `src/core/ReelRoulette.Core/Library/LibraryCatalogSession.cs`, which `/api/tag-editor/model` calls, opens a write connection and calls `BeginTransaction()`, which Microsoft.Data.Sqlite starts as `BEGIN IMMEDIATE` (inferred). Every other read of several statements in that file uses `BeginTransaction(deferred: true)`.

### mDNS advertises a new port before the server listens on it

- **What goes wrong**: Saving the web runtime settings advertises the new port, host name, and LAN setting over mDNS at once, while the server's listen port and LAN binding change only at its next start, so until a restart the `.local` name points at a port nothing listens on (inferred).
- **How to make it happen**: With Allow remote connections and mDNS on, change the port in the WebUI admin section's Web access, save, and open the `.local` address from another device before restarting the server.
- **How much it matters**: Low. Admin says port and LAN listening changes apply at the server's next start, and the advertisement is right again once the server restarts.
- **Since**: v0.9.0.
- **Where**: `OnWebRuntimeSettingsChanged` in `src/core/ReelRoulette.ServerApp/WebUiMdnsService.cs` reconciles the advertisement with the saved settings rather than the running server's port and binding.

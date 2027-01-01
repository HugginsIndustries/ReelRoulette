<!-- markdownlint-disable MD024 -->
# Release Notes

The notes published with each GitHub release, newest first. Their format and style are in the release skill.

---

## v0.19.0 — Clean Sweep

Big libraries live in messy folders: trash, system leftovers, that one folder nobody can open. Refreshes now sweep right through all of it, leave the junk behind, and get your new files in sooner.

## What's New

**Your trash stays in the trash.** Delete a video on your NAS, and the next refresh takes it out of ReelRoulette too, instead of following it into the recycle bin. Refreshes now skip hidden files and the recycle bins, indexes, and snapshots that a NAS or a desktop keeps, so deleted clips and stray system files don't turn up among the things you want to watch. Any that are already in your library stay as long as their files do.

**One locked folder doesn't spoil the rest.** A single folder the server wasn't allowed to read used to stop every refresh, for every source. Now a refresh skips it, keeps the files you already had from there, and gets on with everything else. The Log Viewer tells you how many folders were skipped.

**New files show up sooner.** Just dropped a big batch of videos into a folder? The server no longer stops to wait for the disk after every little change, so a refresh with a lot to add gets through it faster.

## Also in This Release

- On Linux, changing only the upper or lower case in a file's or folder's name no longer leaves its files unable to play. The next refresh follows the new name, and your tags, ratings, and play history come along.

## What's Coming

- Subtitles on every device, from files beside your videos or tracks inside them, and downloads for movies that are missing them.
- Accounts and a PIN, with control over who sees which sources.
- More polish, with tooltips, animations, and shortcuts you can change.
- Finding faces in your photos and videos.
- Charts of what you've watched.

## Verification

The full build and all the automated tests passed on v0.19.0, and a smoke test of the packaged Linux server passed on its test build, v0.19.0-dev.1.

That test build also went onto a real library, backed up first, through the in-app update from v0.18.0 on the CachyOS desktop running the server. There, we checked:

- **The basics:** The app menu entry still opening ReelRoulette after the update, the admin section's version and uptime, and browsing the library and playing a video in Firefox on the desktop and on a Pixel 8 Pro over Tailscale.
- **Refreshing:** A refresh of the whole library on a NAS, which removed nothing it shouldn't have.
- **Stopping and starting:** The tray icon's restart and stop, with a change made just before the stop still there when the server came back.

Everything passed. Nothing on Windows or an iPad was tested by hand this time: the Windows build and its automated tests passed.

## Notes

- **Moving a file into a hidden or recycle folder now counts as deleting it.** The next refresh takes it out of your library, and its tags, ratings, and play history go with it. The same goes for a file you move into a folder the server isn't allowed to read. Moving it back later adds it as a new file.
- **A power cut can cost you the last few changes.** If the server computer loses power, a tag you just added or a play it just counted may be gone when it's back. The library itself stays intact.

**Full Changelog**: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.18.0...v0.19.0

---

## v0.18.0 — Behind the Scenes

Ever wonder what ReelRoulette was up to when something went sideways? This one's about the crew you never see: the server and every device now keep a clear account of what they did, and it's all waiting for you in the Log Viewer.

## What's New

**The whole story, in one place.** When a refresh drags or a setting changes, you can now find out why. The Log Viewer shows how long each part of a library refresh took, and how long each source did, along with changes to your settings, presets, playlists, profiles, tags, and sources, devices coming and going, and requests the server turned away. If a drive or network share is slow to answer, it says so.

**Entries that make sense.** Your devices now log what happened in plain words, like a play starting or a request failing, and you can filter them by category. Want to follow one play from start to finish? Right-click or long-press any of its entries, choose **Find related entries**, and you'll see every step, on the device and on the server. And when a file won't play, you can tell whether it's missing or the server just couldn't read it.

**Dropped connections leave a trail.** When a device loses the server, it holds on to its log entries and sends them once it's back, each with the time it really happened. So the moment things went wrong isn't the part that's missing.

**Your library stays your business.** New log entries never show your files, folders, sources, tags, or searches by name, so you can share them when you need a hand without sharing what you watch.

## Also in This Release

- If an update's download gets cut short, such as by closing the page, just check again and download it. No server restart needed.
- Camera RAW photos, such as CR2 and NEF files, no longer get added to your library, since browsers mostly can't show them. Any already there stay, but won't open.
- On Linux, pointing at the server's tray icon shows its name.

## What's Coming

- Faster, sturdier refreshes on big libraries over a network share, and sharper thumbnails.
- Subtitles on every device, from files beside your videos or tracks inside them, and downloads for movies that are missing them.
- Accounts and a PIN, with control over who sees which sources.
- More polish, with tooltips, animations, and shortcuts you can change.
- Finding faces in your photos and videos.
- Charts of what you've watched.

## Verification

The full build and all the automated tests passed on v0.18.0, and a smoke test of the packaged Linux server passed on its first test build.

The first test build, v0.18.0-dev.1, went onto a real library through the in-app update from v0.17.0 on the CachyOS desktop running the server, and the second, v0.18.0-dev.2, brought Find related entries. Across the two:

- **The basics:** The app menu entry still opening ReelRoulette after the update, the tray icon with its restart and stop, the admin section's version and uptime, and browsing the library and playing a video in Firefox on the desktop and on a Pixel 8 Pro over Tailscale.
- **The Log Viewer:** Find related entries showing one play's entries from both the page and the server, and an open page's entries showing it lose the connection and get it back when the server restarted.

Everything passed. Nothing on Windows or an iPad was tested by hand this time: the Windows build and its automated tests passed.

## Notes

- **Older log entries still have names in them.** Entries written before this update stay as they were, so if you share your log, share only what's been written since. New entries do include your devices' network addresses and browsers.

**Full Changelog**: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.17.0...v0.18.0

---

## v0.17.0 — Play On

Videos your browser couldn't play now play anyway, each one picks up right where you left it, and everything lines up in a queue you can see and shape. Hit play and let it run.

## What's New

**A queue you can see and shape.** Previous and Next now walk through a real queue: what you've played, what's playing, and what's coming up. The new Queue tab lays it out in tiles, just like the Library, dims what you've already played, and keeps what's playing in view. Tap a tile to jump to it, drag it to reorder, or drag it away to take it out, and pinch or Ctrl+scroll to zoom. Line files up from the Library with **Play next** and **Add to queue**, or drag a Library tile onto the Queue tab and drop it right where you want it.

**See what's coming up.** When Autoplay's on and Repeat all isn't, random picks now line up at the end of the queue ahead of time, each marked with a dice. Don't fancy one? Remove it, move it, or play it right now. They show up before you even press Play, and pick again when you change the filter, so you can preview what you'll get, and anything you add goes ahead of them. Settings' new **Pick ahead** sets how many files to keep coming up, or turns picks off. And no random pick lands on a file that's already in the queue, unless nothing else fits the filter.

**Playlists for the good runs.** Built a queue worth keeping? Save it as a playlist on the Queue tab, and play it again later on any device. Each playlist brings its own filter, which the Library takes on as the playlist plays, so whatever plays after it still fits, and you choose which profiles see it.

**Pick up right where you left off.** ReelRoulette remembers where you stopped each video, on every device. Start a movie on the iPad, finish it on the desktop. Library tiles show a thin bar for how far in you are, and a video you've finished starts fresh next time. Change how it works, or turn it off, in the admin section's new Resume card.

**Videos your browser can't play now play anyway.** An MKV on the iPad, an AVI anywhere, a download your browser gives up on halfway: the server now converts it on the fly, instead of saying it can't play or skipping it. Seeking in a converted video plays from there right away, and the admin section's new Playback card keeps a busy server from taking on more than it can handle.

**Plays that mean something.** A video now counts as played once you've watched it to near its end, and a photo once it's been on screen for its Advance after time. Skipping through random picks no longer racks up plays.

**Repeat, and a loop of its own.** The Loop button is now Repeat: tap through **Repeat all**, which plays the whole queue over, and **Repeat one**, which repeats what's playing. Looping just part of a video moved to **Loop** in the player's menu, with markers you drag to the stretch you want.

## Also in This Release

- Stop, in the player's menu, the playing file's menu in the top bar, and the Info tab, ends playback but keeps your queue. Play starts it again from the top.
- Reloading the page brings back what was playing, right where it was, and from the next update on, open pages reload themselves onto the new version.
- The Info tab's Selected file follows what you select in the Library, with a new **Clear selection** button.
- Switching profiles stops what's playing and clears the queue, so you start fresh.
- Long-press menus open faster, and the new Touch section in Settings sets how long a press takes, for menus and for dragging tiles.
- The queue holds up to 999 files, a limit the admin can change, and Settings can make room by dropping the oldest files you've played.
- ReelRoulette asks before adding a Library file that's already in the queue, and **Remove duplicates…** tidies up the queue or a playlist.
- The admin section's Activity page lists what each device is playing, and whether it's being converted.
- A video that reconnects to the server keeps its picture on screen instead of flashing black.
- Menus no longer hide under the phone's camera cutout in fullscreen or under the iPad's status bar.
- Importing or restoring a library with backups turned off no longer deletes older backups.
- A video replaced by a new file of the same name gets the new file's length on the next refresh.
- A video that keeps failing at the same spot plays on through the server, instead of retrying forever.
- A device that loses its connection while ReelRoulette is open catches up within a minute.
- With Enhanced audio on, MKVs made with MKVToolNix play smoothly in Firefox.
- With Enhanced audio on, 7.1 sound keeps its dialogue. Browsers allow this only when ReelRoulette is opened over HTTPS or on the server computer itself.

## What's Coming

- Every part of ReelRoulette writing to the new log, so it tells the whole story.
- Faster, sturdier refreshes and thumbnails on big libraries over a network share.
- Subtitles on every device, from files beside your videos or tracks inside them, and downloads for movies that are missing them.
- Accounts and a PIN, with control over who sees which sources.
- More polish, with tooltips, animations, and shortcuts you can change.
- Charts of what you've watched.

## Verification

The full build and all the automated tests passed on v0.17.0, and a smoke test of the packaged Linux server passed on its first test build.

The first test build, v0.17.0-dev.1, went onto a real library through the in-app update from v0.16.0 on the CachyOS desktop running the server, and the second, v0.17.0-dev.2, brought the queue's tiles and picks ahead. Across the two:

- **The basics:** The tray's restart and stop, the admin section's version and uptime, and browsing the library and playing videos in Firefox on the desktop and on a Pixel 8 Pro over Tailscale.
- **Playback:** A full movie with a few seeks on the desktop, the Pixel, and an iPad Pro, and playing and seeking on the iPad while the first refresh read every video. On the iPad, a YouTube download Safari rejects and an MKV with Dolby audio both played through the server, and a video paused for over an hour played on. The iPad and Firefox played converted videos at once, smoothly.
- **Enhanced audio:** A film with 7.1 sound kept its dialogue in Firefox, and MKVs made with MKVToolNix played smoothly there.
- **The queue:** Dragging a Library tile onto the Queue tab and into the queue's tiles on the Pixel and the iPad, tiles gliding apart and a tile dragged off leaving the queue, Ctrl+scroll zooming the queue alone on the desktop, and picks ahead filling the queue on the desktop, the Pixel, and the iPad.

A copy of a real library also went through the upgrade from v0.16.0, keeping every file, tag, preset, and play count, and each profile's Repeat one choice, with its backup written first.

One problem turned up and was fixed: on the first test build, a video paused for over an hour on the iPad froze a couple of minutes after playing on. The second test build fixed it, and the same hour-long pause played on fine.

Nothing on Windows was tested by hand: its build and automated tests passed.

## Notes

- **Reload open pages after updating.** Pages and installed apps left open from before this update still run the old version, which can't reload itself and may not play until it's reloaded. Tap the update notice, or reload each one. That first reload starts with nothing playing; from then on, reloads and updates pick up where you were.
- **The first refresh takes a while.** After updating, the first library refresh reads every video once, which takes several minutes on a big library. It shows "Probing videos" while it works, and your videos play as usual meanwhile.
- **Updating is one way, but there's a way back.** The first start upgrades your library, and v0.16.0 can't open it after that. v0.17.0 backs up the library first, and the Backups card marks that backup "(before upgrade)". To go back to v0.16.0, put that backup in place of the library by hand, as the README's "ReelRoulette won't load after an update" explains. Plays, resume points, and playlists from after the update aren't in it.

**Full Changelog**: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.16.0...v0.17.0

---

## v0.16.0 — Double Feature

Your movie collection finally looks like one. Point ReelRoulette at your movies, and they fill in their own names, release dates, genres, and posters.

v0.16.0 gives every file a real title and release date, brings in movie details and posters from TMDB, and lets you spread your tabs across two panels on a big screen.

## What's New

**Movies that fill themselves in.** Set a source to hold movies and save your own TMDB token in the admin section. Every movie with its TMDB id in its file or folder name, like `{tmdb-329865}`, gets its title, release date, genres, directors, collection, and edition, with no typing. It happens at each refresh, or right away with **Fetch from TMDB** in a movie's menu.

**Posters on the shelf.** Each movie's tile in the Library shows its poster instead of a frame from the video, so browsing your movies feels like browsing a shelf. Prefer the frames? Turn off **Show movie posters** in Settings.

**Real titles and release dates.** Any file can have a title and a release date, edited right in the Info tab, for one file or a whole selection at once. Titles show in place of file names everywhere, and Search finds them. Sort the Library by release date, or filter to what came out this year, in the last ten years, or as far back as 1800. Your files themselves are never touched.

**Two panels, your layout.** On a wide screen, your tabs can sit in two panels, one on each side of the player. Drag a tab's icon to the other side, or drag a panel by its top bar to swap them. On a narrower window they merge into one, and each device remembers its own layout.

**Tags that fit how you sort.** The same tag name can now live in different categories, so one person can be in both People and Director. The Info tab and Auto Tag group tags by category, and each category in the Filter tab has its own search box, so long lists stay quick to use.

**Move a folder without losing a thing.** Moved your files to a new drive or share? Change the source's path in the admin section, and every file keeps its tags, ratings, and play history. No export and import needed.

## Also in This Release

- Adding a tag, category, or preset no longer asks which profiles show it. It shows everywhere, and its edit dialog can hide it later.
- Merging two tags, by renaming one to the other's name, keeps the other tag's profile choices.
- In the Tags tab, a new or renamed tag can take a name you've just freed by renaming or deleting another, without saving first.
- The admin section adds a source through the same dialog that edits one, where you can name it right away.
- The Info tab's rows alternate shades, so they're easier to read across.
- Escape no longer closes dialogs, menus, or the panel, and 1 to 6 no longer open the tabs. T, S, and P still show Tags, Settings, and the panels.
- Typing a tag name with an input method, such as one for Japanese, no longer adds the tag before you're done.

## What's Coming

- Playback that picks the right format for each device and remembers where you were.
- Every part of ReelRoulette writing to the new log, so it tells the whole story.
- Faster, sturdier refreshes and thumbnails on big libraries over a network share.
- Accounts and a PIN, with control over who sees which sources.
- More polish, with tooltips, animations, and shortcuts you can change.
- TV shows that fill themselves in from TMDB, just like movies.

## Verification

The full build and all the automated tests passed on v0.16.0, along with a smoke test of the packaged Linux server.

The last test build, v0.16.0-dev.1, went straight onto a real library, backed up first, through the in-app update from v0.15.1 on the CachyOS desktop running the server. From there:

- **The basics:** The tray's restart and stop, the admin section's version and uptime, and browsing the library and playing videos in Firefox on the desktop and on a Pixel 8 Pro over Tailscale.
- **Titles and dates:** Editing one file's title and release date and a whole selection's on the Pixel and an iPad Pro, sorting by release date, and the Released filter.
- **Panels and tags:** The two panels merging into one and coming back as the iPad turns, the same tag name in two categories, and searching a long tag category.
- **Movies:** A refresh filling a new movie's details from TMDB, and posters on the desktop, the iPad, and the Pixel, with frames back when they're turned off.

A copy of a real library also went through the upgrade from v0.15.1, keeping every file, tag, and preset, with its backup written first.

The Windows installer and the in-app update on Windows weren't tested.

Nothing failed.

## Notes

- **Updating is one way, but there's a way back.** The first start upgrades your library, and v0.15.1 can't open it after that. v0.16.0 backs up the library first, and the Backups card marks that backup "(before upgrade)". To go back to v0.15.1, put that backup in place of the library by hand, as the README's "ReelRoulette won't load after an update" explains. Plays and tags from after the update aren't in it.
- **TMDB has the last word on movies.** Each fetch replaces a movie's title, release date, genres, directors, collection, and edition with TMDB's, so a change you make to those in ReelRoulette won't last. Fix it on TMDB instead. The movie's other tags stay as they are.

**Full Changelog**: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.15.1...v0.16.0

---

## v0.15.1 — For the Record

When something goes wrong, you can now find out why. The server keeps a lasting record of what it does, and the admin section lets you search all of it.

v0.15.1 rebuilds the server's log, rewrites the README for people who use ReelRoulette, and tidies up a lot behind the scenes.

## What's New

**A log that remembers.** Restarting the server no longer wipes its log, so you can see what led up to a restart. Each start is marked with the version it ran, and a server that can't start, say because its port is taken, now says so in the log. When the log gets big, it starts a new file and keeps the ten before it. Messages that used to show only in the server's terminal window, such as update checks, land in the log too.

**Find what went wrong, fast.** The admin section's Log Viewer now loads older entries as you scroll, back into older log files, instead of showing only the latest lines. Filter by level, category, or component, search for any text, such as an id, and open an entry to see everything it recorded. Times show in your own device's time.

**Fewer private details.** Most errors the server records now say what kind of error it was and where in the code it happened, instead of the full error text, which can name your files. Messages from the libraries the server is built on leave out paths and web addresses too.

**A README written for you.** The README is now a guide to using ReelRoulette: installing it on Windows and Linux, what to install first on Debian, Ubuntu, Fedora, or Arch, its features and keyboard shortcuts, and what to try when something goes wrong.

## Also in This Release

- The server's terminal window now shows only starts, stops, restarts, updates, warnings, and errors. Everything else goes only to the log.
- The Filter tab opens a little faster.
- On Linux, a server started without a desktop, such as over SSH, runs without the tray instead of logging a warning every time it starts.
- Renaming a tag to another tag's name no longer leaves that name twice in presets and filters.

## What's Coming

- Titles, years, genres, and more that you can edit for each file.
- Playback that picks the right format for each device and remembers where you were.
- Every part of ReelRoulette writing to the new log, so it tells the whole story.
- Faster, sturdier refreshes and thumbnails on big libraries over a network share.
- Accounts and a PIN, with control over who sees which sources.
- More polish, with tooltips, animations, and shortcuts you can change.

## Verification

The full build and all the automated tests passed on v0.15.1, along with a smoke test of the packaged Linux server.

The last test build, v0.15.1-dev.1, got a short check. On the CachyOS desktop running the server, the in-app update from v0.15.0 worked, and so did the tray's restart and stop. The admin section showed the server's version and how long it had been running, and browsing the library and playing videos worked in Firefox on the desktop and on a Pixel 8 Pro over Tailscale.

Nothing failed.

## Notes

- **There's no recovery page anymore.** If ReelRoulette won't load after an update, install a release that worked from GitHub Releases, as the README explains.
- **Older log lines don't show in the Log Viewer.** Lines written before the update stay in the log file, but the Log Viewer shows only the new kind.
- **After a restart, the terminal goes quiet.** If you started the server from a terminal and restart it from the admin section or the tray, the new server doesn't write there. Its log still has everything.

**Full Changelog**: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.15.0...v0.15.1

---

## v0.15.0 — One for All

One app, every screen. ReelRoulette in your browser is now the whole app, on your computer, your tablet, and your phone.

v0.15.0 retires the desktop app and rebuilds ReelRoulette in the browser, with a new player, profiles, ratings, and an admin section for running the server.

## What's New

**The same app everywhere.** The desktop app is no longer released, and ReelRoulette in the browser replaces it. Keyboard shortcuts, right-click menus, the autoplay timer, and managing your sources now work in the browser, with touch versions for your phone and tablet. Over HTTPS, Chrome on Android can now install ReelRoulette as a real app, as iPhone and iPad already could. The README shows how to set up HTTPS.

**Watch while you browse.** On a big screen, your library, tags, filters, and settings open beside the video in one panel. The player's controls get out of the way, a soft glow fills the space around the picture, and double-tapping skips back or forward. You can also loop just the part of a video you like.

**Sound that behaves.** Loud and quiet videos now play at about the same volume, and optional compression evens out the loud and quiet moments within one. There's a new volume slider too, and it works on iPhone and iPad.

**Your library, your way.** Profiles give everyone in the house, or every mood, their own view of the library, with its own sources, filters, and settings. They're views, not locks, so anyone can switch between them. Rate files with half stars, then filter, sort, or pick by rating. Random play's options now work together, so you can shuffle, spread picks across folders or tags, and favor what's new or rarely played, all at once.

**Change many files at once.** Select as many files as you like, then favorite, rate, tag, or delete them in one go. Right-click almost anything, or long-press it, for a menu. Pinch or Ctrl+scroll to resize the library grid.

**Run the server from any device.** A new admin section replaces the Operator page. Add and edit sources, choose whether each one takes videos, photos, or both, start refreshes, and clean up duplicates. You can also read the server's log, and export, import, or restore your library without stopping the server. From another device, it asks for the control token. If ReelRoulette's own files on the server go missing, a recovery page can still restart or update it.

**Your library is harder to lose.** If a drive or network share isn't connected, a refresh no longer clears its files out of your library. Files you move between sources can keep their tags, favorites, and play history, as the Notes explain. An import or restore backs up your current library first, so you can undo it.

## Also in This Release

- Presets stay in step across devices, and saving on one no longer overwrites another's changes.
- New filters for files your browser can play and for when files were added or created.
- Files that can't play are skipped, and clear messages replace the status line. The bell keeps the ones you missed.
- Videos pick up where they were after a server restart.
- Tag filters and Auto Tag are much faster on big libraries.
- Behind a proxy such as Tailscale Serve, other devices no longer get the server machine's access. Two more security holes are fixed, in the Operator's event list and in thumbnails on Windows servers.

## What's Coming

- Titles, years, genres, and more that you can edit for each file.
- Playback that picks the right format for each device and remembers where you were.
- Accounts and a PIN, with control over who sees which sources.
- More polish, with animations and shortcuts you can change.
- Finding the faces in your photos and videos.
- An optional desktop app that adds what a browser can't do, such as browsing for a folder.

## Verification

The full build and all the automated tests passed on v0.15.0, along with a smoke test of the packaged Linux server.

Most of the hands-on testing happened while v0.15.0 was being built, through everyday use and separate checks:

- **CachyOS desktop, running the server, with Firefox:** A library kept since the first version came through every update. Adding and removing sources, cleaning up duplicates, exporting, importing, and restoring a library, and tagging, rating, or deleting several files at once all worked.
- **Pixel 8 Pro and iPad Pro, both over Tailscale:** Installing ReelRoulette from Chrome and Safari, its layout upright and sideways, and its touch gestures.
- **iPad Pro only:** Changing the volume without crackles, half-star ratings that show on the desktop, and deleting a file with the control token.
- **Across devices:** Matched loudness on all three, presets staying in step between the desktop and the Pixel, and separate profiles on the desktop and the iPad.

The last test build, v0.15.0-dev.2, got a shorter check. On the desktop, the in-app update worked, and so did the app menu entry afterward. The tray's restart and stop, the admin section, and playing videos in a desktop browser and on a phone worked too. The Windows 11 VM got only a quick check after its in-app update: the new logo, playing a video, and **Show in File Manager**.

Nothing failed.

## Notes

- **Updating is one way, so copy your library first.** The first start upgrades your library, and v0.14.1 can't open it after that. v0.15.0 doesn't back up your library just before upgrading it. So before you update, stop the server with **Stop Server / Exit** in its tray menu, or from the Operator. Copy its whole data folder somewhere safe: `%APPDATA%\ReelRoulette` on Windows, `~/.config/ReelRoulette` on Linux, or the folder you set in `REELROULETTE_DATA_DIR`. Then start the server and update. Keep that copy in case something goes wrong. Libraries exported from v0.14.1 still import into v0.15.0.
- **Reload any open ReelRoulette page after updating the server.** An open page keeps the old API version, which can't work with the new server, until you reload it. Close and reopen the app if you've installed it.
- **The desktop app can't connect to v0.15.0.** It won't get any more updates, so you can uninstall it, or delete its AppImage on Linux. Don't delete the `ReelRoulette` data folder if the server is on the same computer, because it can hold your library.
- **The browser can't do everything the desktop app did.** Some formats, such as .mkv, .avi, and .wmv, may not play or may play badly. Autoplay and random play skip files that can't play, and **Only files this browser can play** in the Filter tab hides those formats. There's also no volume above 100%, always-on-top window, or player view, and you add a source by typing its folder path instead of picking it.
- **The first refresh after updating takes longer.** It measures the loudness of every video with audio again, which can take a few hours on a network share. You can keep watching while it runs.
- **Moving files between sources?** Add the new folder as a source first, check that it takes the types of files you're moving, and turn off automatic refresh while you move them. Files of a type it doesn't take leave your library without asking and lose their tags, ratings, and play history, but stay on disk. Leave at least one video or photo in the old source. If you move everything out, the moved files come in as new, without their tags, ratings, and play history, so don't remove the old source, which still holds them.
- **Using a proxy such as Tailscale Serve?** If **Bind on LAN** was off, devices that come through the proxy are refused after the update. On the server machine, open `http://localhost:45123` (or your own port), then **Admin**. Under **Web access**, turn on **Allow remote connections**, its new name. If authentication is on, enter a **Shared token** too if there isn't one. Save, then restart the server. Devices on your local network can then connect too. With the default authentication, each device has to pair with that token, and again after each server restart. Admin asks other devices for the control token.
- **Sound can drift on iPhone and iPad.** With Enhanced audio on, which is the default, a looping video's sound can fall out of step with its picture. Turning it off in Settings, under Audio, fixes that. It also turns off the matched loudness and the compression on every device that uses that profile. The volume slider stays on iPad, but may go away on iPhone.
- **On KDE, the app menu may show the old icon after you update.** Logging out and back in should refresh it.

**Full Changelog**: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.14.1...v0.15.0

---

## v0.14.1 — Safe & Snappy

Big libraries just got a lot quicker, and your library is a lot harder to lose.

v0.14.1 makes browsing, random play, and thumbnails fast no matter how big your collection gets, and stops the server from throwing away a library it doesn't understand.

## What's New

**Scroll as deep as you like.** Browsing used to slow down the further you scrolled. Now every page loads about as fast as the first, in every sort order. On a 49,000-item library, a deep page takes about 40 ms instead of up to 320 ms, and the WebUI reloads thousands of loaded tiles in a tenth of a second instead of nearly three. The WebUI also keeps a full page of tiles loaded ahead of you, so fast scrolling doesn't stall waiting for the next one.

**Random play, faster.** Picking a random video takes about a quarter of the time it did and a fifth of the memory. Same odds, same shuffle, same spread across folders.

**Thumbnails load once.** The WebUI keeps each thumbnail until it actually changes, so scrolling back or reopening the library doesn't download them all again. When a refresh finishes, new videos and new thumbnails just show up, no page reload needed.

**Your library stays put.** Before, a library saved by a newer version of ReelRoulette got swapped for an empty one, taking your backups with it. Now the server leaves the library and its backups alone, keeps running without a library, tells you why on the Operator page, and can still update in-app to catch up. A damaged library no longer stops the server or gets replaced with an empty one that would wipe your thumbnails on the next refresh, and the setup guide walks you through restoring a backup. Backup cleanup also only removes its own old backups, never anything else in the folder.

## Also in This Release

- Removing a tag on the desktop now takes the file out of a WebUI library filtered by that tag, right away.
- The Windows installer is now 64-bit, and the Windows server ships a fixed, checked FFmpeg build.
- Updated libraries under the hood for the desktop app, server, and WebUI.

## What's Coming

- A rebuilt WebUI that installs as a real app, with side panels on big screens, keyboard shortcuts, stats, settings, and an admin section that replaces the Operator page.
- Everything the desktop app does, in the WebUI, so one client works on every device.
- Accounts and a PIN, with control over who sees which sources.
- Playback that picks the right format for each device.

## Verification

Full build, test, and WebUI verify passed, along with the packaged server smoke test. Manual testing covered the desktop app, server, and WebUI in Firefox on CachyOS; the WebUI in Firefox on a second CachyOS machine over the home network; a Pixel 8 Pro in Firefox and an iPad Pro with the WebUI installed from Safari, both over Tailscale; and a Windows 11 VM, including a fresh `Setup.exe` install and an in-app update from v0.14.0. Upgrading a copy of a v0.14.0 library and opening one saved by a newer version were checked on Linux and Windows, and a v0.14.0 export imports cleanly.

A few known issues are still open:

- On an iPad with the WebUI installed as an app, the library grid flickers dark now and then while you scroll. Desktop browsers and Firefox on Android are fine.
- Installing the WebUI on Android still adds a shortcut that opens in the browser instead of a standalone app. It works as a standalone app on iOS.
- On desktop, keyboard shortcuts stop working while the pointer is over the video, so player view combined with fullscreen can't be left from the keyboard. Move the pointer to the thin line at the top of the screen to get them back.
- The WebUI status line can flip between messages when the server is stopped or unavailable.

## Notes

- **Upgrading is one way.** The first start upgrades your library in about a second. After that, don't go back to v0.14.0 or earlier, since those versions would set the upgraded library aside. Libraries exported from v0.14.0 still import fine.
- **The library file grows by about a third.** That's the price of the speedup.

**Full Changelog**: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.14.0...v0.14.1

---

## v0.14.0 — Loose Ends

Nothing flashy this time, just a long list of things that should have worked all along and now do.

v0.14.0 finishes the move to the new library format, locks the Operator to people who have the control token, and fixes the annoyances that kept coming back, from videos that start silent to a Windows tray menu that wouldn't open.

## What's New

**Your server answers to you.** Before, on installs with admin auth turned off, anyone on your network could stop, restart, or reconfigure your server from the Operator. Now the Operator asks for the control token from any other machine, every time. The token is shown in the Operator on the server machine, and on that machine nothing changes.

**Sound when you expect it.** On desktop, a video started by random play, next, previous, or autoplay could play with no sound while the mute button said it was on. That's fixed. A saved mute still keeps everything quiet.

**Stop means stop.** Stopping or restarting the server used to hang for about 30 seconds whenever a client was connected or a video was playing. Now it stops right away. On Windows, right-clicking the tray icon finally opens the menu instead of making the icon disappear.

**Less reloading.** Favoriting, tagging, or playing a file now updates just that tile, on desktop and in the WebUI, instead of reloading everything you've scrolled through. In a big library sorted by name, playing a file no longer reloads the view on every connected client.

**The WebUI catches up after a dropout.** If the WebUI loses its connection, say while the server restarts, it now picks up the favorites, tags, and plays that happened in the meantime instead of showing you stale tiles.

## Also in This Release

- Presets are recognized even when their tags are in a different order or capitalization, and both apps now agree on when a preset matches.
- A folder you import shows up in the source list right away, and you can turn it on or off without restarting the server.
- Changing the auto-refresh interval, or turning auto-refresh on, takes effect from that moment.
- In the desktop filter dialog, deleting, renaming, or moving a preset keeps your unsaved changes.
- Opening desktop Settings a second time no longer freezes the app.
- Desktop hides the source and library removal options, which only showed an error, until the server supports them.
- Set `REELROULETTE_DATA_DIR` to run the server from any folder you like. Its settings, library, backups, log, and thumbnails all live there.
- File names and paths from the WebUI and desktop stay out of the server log, desktop log lines no longer blank out volume levels and version numbers, and log lines written at the same moment no longer overwrite each other.

## What's Coming

- Faster browsing and random play on huge libraries, with thumbnails that load once and stay cached.
- A rebuilt WebUI that installs as a real app, with side panels on big screens, keyboard shortcuts, stats, settings, and an admin section that replaces the Operator page.
- Everything the desktop app does, in the WebUI, so one client works on every device.
- Accounts and a PIN, with control over who sees which sources.
- Playback that picks the right format for each device.

## Verification

Full build, test, and WebUI verify passed, along with the packaged server smoke test. Manual testing covered the desktop app, server, and WebUI in Firefox on CachyOS; the WebUI in Firefox on a second CachyOS machine over the home network; a Pixel 8 Pro in Firefox and an iPad Pro with the WebUI installed from Safari, both over Tailscale; and a Windows 11 VM, including a fresh `Setup.exe` install and an in-app update from v0.13.0.

The Operator's testing scenarios weren't run this time. They're due for a rebuild alongside the new WebUI.

A few known issues are still open:

- Installing the WebUI on Android still adds a shortcut that opens in the browser instead of a standalone app. It works as a standalone app on iOS.
- On desktop, keyboard shortcuts stop working while the pointer is over the video, so player view combined with fullscreen can't be left from the keyboard. Move the pointer to the thin line at the top of the screen to get them back.
- The WebUI status line can flip between messages when the server is stopped or unavailable.

## Notes

- **On v0.12.0 or earlier? Stop at v0.13.0 first.** v0.14.0 no longer converts the old library format and starts with an empty library instead. Start v0.13.0 once so your library gets converted, then update.
- **Opening the Operator from another machine?** Have the control token ready. Find it under Control Settings in the Operator on the server machine, or in `core-settings.json` on a server without a browser. A proxy on the server machine, such as Tailscale Serve, counts as local and won't ask.

**Full Changelog**: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.13.0...v0.14.0

---

## v0.13.0 — Moving Day

Your library just moved into a new home, and you don't have to lift a thing.

v0.13.0 rebuilds how ReelRoulette stores your library from the ground up. Big libraries feel faster almost everywhere, refresh stops throwing away your work, and moving your library between machines is down to one file.

## What's New

**One-time, automatic conversion.** ReelRoulette now keeps your library in a new format built for big collections. The first time you start v0.13.0, it converts your existing library automatically: favorites, tags, play history, sources, and presets all come along. It happens once, and there's nothing to click.

**Big libraries, way less waiting.** Importing a folder, scanning for duplicates or auto-tags, stats, random play, and every favorite, blacklist, or tag change now touch only what they need instead of the whole library. Browsing keeps responding while a big folder import runs, and a large import on desktop no longer gives up partway through.

**Browsing that keeps up.** The desktop grid and the WebUI library both load a page at a time as you scroll, so desktop starts faster and huge libraries open right away. Favoriting, tagging, or playing something updates the tiles in place without jumping you back to the top. The WebUI library remembers where you were when you close and reopen it.

**Refresh that keeps your work.** Every refresh stage saves as it finishes. Favorites, tags, and plays you change during a long refresh stick, and stopping the server keeps whatever refresh had already done. Thumbnails that still match their file get reused instead of rebuilt, and refresh no longer deletes thumbnails to stay under a limit.

**Move your library with one file.** Export saves a copy of your library to any folder you pick. Import swaps it in, lets you point sources at new folders, and puts your old library back if anything goes wrong. Backups keep running on the same schedule.

## Also in This Release

- The tag editor closes the moment you hit Save and shows your new tags right away. If the save fails, your previous tags come back.
- Renaming or deleting a tag also updates the filter you're using, including a saved preset.
- The preset list is clearer: **None** sticks when you pick it, and a filter that doesn't match anything saved shows a star (like `YouTube*` or `None*`). Desktop remembers your choice across restarts.
- OR tag filters read "any" on desktop, and presets with the same filter now match in both apps, including presets saved before this release.
- Tags and categories show up in the same order on desktop and in the WebUI.
- Reloading the WebUI in Firefox no longer leaves it stuck.
- The current-file panel on desktop updates as soon as a file starts, instead of briefly showing the last file's stats.
- Stopping the server mid-refresh ends cleanly instead of counting as a failure.

## What's Coming

- Accounts and a PIN, so one server can serve more than one person.
- Control over who can see which sources.
- Playback that remembers where you were and holds up better from start to finish.
- An Android client, built on the same API foundation everything else already uses.
- Continued UI polish across desktop, web, and Operator.

## Verification

Full build, test, and WebUI verify passed. Manual testing covered the desktop app, server, and WebUI in Firefox on CachyOS; the WebUI in Firefox on a second CachyOS machine over the home network; a Pixel 8 Pro in Firefox and an iPad Pro with the WebUI installed from Safari, both over Tailscale; and a Windows 11 VM, including a fresh `Setup.exe` install and an in-app update from v0.12.0.

A few known issues are still open:

- Installing the WebUI on Android still adds a shortcut that opens in the browser instead of a standalone app. It works as a standalone app on iOS.
- On desktop, keyboard shortcuts stop working while the pointer is over the video, so player view combined with fullscreen can't be left from the keyboard. Move the pointer to the thin line at the top of the screen to get them back.
- Desktop and the WebUI don't always show the same status message, including after a refresh.

## Notes

- **Start v0.13.0 once before you upgrade further.** The next release drops the old library format and won't convert it anymore. If you're on v0.12.0 or earlier, start v0.13.0 at least once so your library gets converted, then keep upgrading.
- **Your old library file stays put.** The conversion keeps your previous library file, renamed, next to the new one, so nothing is lost if you need it.
- **Old exports won't import.** Exports made with v0.12.0 or earlier can't be imported into v0.13.0. To move a library from an older version, upgrade that machine to v0.13.0 first and export again.
- **Refresh after an import.** Importing a library doesn't bring thumbnails along. Run a refresh afterward to rebuild them.
- **Windows portable ZIP is gone.** Windows installs through `Setup.exe` only.

**Full Changelog**: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.12.0...v0.13.0

---

## v0.12.0 — Stay Current

Install it once. Keep it current. Pick a reel from the grid — on the desktop or in the browser.

v0.12.0 replaces the old installer zoo with one path that updates in-app, puts Linux builds on your application menu without an extra `--install` step, and finally lets the WebUI browse the library the way the desktop always could.

## What's New

**Updates when you say so.** Velopack-installed server and desktop builds check a feed (stable, or preview/dev if you flip that toggle) and walk you through check → download → apply. Background polling only looks; nothing downloads, applies, or restarts until you confirm. Operator shows the running version and the update actions; desktop has the same flow in Settings.

**One install path, both platforms.** Windows gets a per-user `Setup.exe`. Linux gets an AppImage that registers in the application menu on launch and keeps the shortcut pointed at the file even if you move it — no installer, no `--install`. Stable builds still land on GitHub Releases; update feeds live on Backblaze B2.

**Browse the library in the WebUI.** A full-screen library overlay (browse icon, left of Filter) loads your catalog, filters/searches/sorts like desktop, and shows a virtualized thumbnail grid that stays live while it's open. Click a tile to play it. Escape closes. It works in light and dark, including a wrapped toolbar on a narrow screen.

**Desktop grid grows up.** Multi-select, a bulk context menu, **Date added** sort, and thumbnails that come from the server. Double-click a tile and it plays through the same play API as the WebUI. The list view — and the grid/list toggle — are gone.

## Also in This Release

- Filters, random play, and preset labels on desktop now follow the server, so both clients stay in agreement.
- Weighted randomization in the WebUI sees recent plays, because the browser records playback when a clip starts.
- Linux first-run is less brittle: system LibVLC is enough, a missing library gets a distro-specific install dialog instead of a silent exit, and LAN hostname discovery won't rename your machine or advertise on VPN/tunnel interfaces. You can turn advertisement off and still use the LAN.
- Light-theme chips keep white labels; pending tag actions tint the plus/minus in Huggins Orange on desktop and web.
- Importing a folder names the source after the folder even when the picker path ends with a slash.

## What's Coming

- Control who can see which sources, with accounts and a PIN so the same server can serve more than one person.
- A clearer window into what the server is doing, without drowning you in raw logs.
- Playback that remembers where you were and holds up better from start to finish.
- An Android client, built on the same API foundation everything else already uses.
- Continued UI polish across desktop, web, and Operator.

## Verification

Full build, test, and WebUI verify passed. Manual validation covered CachyOS (desktop, server, WebUI on Firefox), a Windows 11 VM, iPad Safari, and a Pixel 8 Pro in Chrome.

## Notes

- **Upgrading from v0.11.0:** Windows Inno installers and portable ZIPs, and Linux portable tarballs / legacy AppImages (`--install`), are gone. Replace them with the Velopack **`Setup.exe`** (Windows, per-user under `%LocalAppData%`) or **`.AppImage`** (Linux). Unpackaged `dotnet run` sessions cannot apply feed updates.
- **Linux still needs system FFmpeg (with ffprobe) and LibVLC.** Packages do not bundle those. If the AppImage won't start, you likely need FUSE 2 (`libfuse2` / `libfuse2t64`) or `--appimage-extract-and-run`.
- **Updates never apply themselves.** Check is automatic; download, apply, and restart wait for you.
- **Desktop is grid-only.** The library list view is removed. A leftover `libraryGridViewEnabled` setting is ignored if it's still in your desktop settings.
- **Android PWA install** still adds a shortcut that opens in the browser rather than a standalone shell. Full PWA behavior is working on iOS.

**Full Changelog**: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.11.0...v0.12.0

---

## v0.11.0 — Cross-Platform Unlocked

This one's been a long time coming.

v0.11.0 brings ReelRoulette to **Linux** as a first-class citizen, makes the **WebUI** feel much closer to the desktop app, and finally gives you a real way to **move your library** between machines without hand-editing files. There's also a lot of quiet reliability work under the hood — the kind that only shows up when things *don't* break.

## What's New

**Linux is here.** Portable tarballs, AppImages, a one-liner GitHub install script, and a local helper for post-build installs. CI builds and packages automatically. If you've been waiting to run ReelRoulette on Linux, now's the time.

**The WebUI got a serious upgrade.** Full-screen filtering with presets and tags, an Auto Tag option sitting right inside the tag overlay next to Edit Tags, and PWA-style installability when you serve over HTTPS — add it to your home screen and it launches like a native app.

**Move your library without the headache.** Export your whole setup — library, settings, presets, thumbnails — as a zip. Import it somewhere else, remap source paths if they changed, and let the server resync. Cross-platform moves (Windows ↔ Linux) just work now, including some previously messy relative path edge cases.

**Refresh pipeline improvements.** Optional fingerprint scanning for items that need it, one-shot Force Rescan for loudness or duration, and a cleaner single-line refresh summary on both desktop and web.

**Launch at login.** Native startup support on both Windows and Linux, including proper handling for XDG session managers and AppImage installs that survive reboots.

## Also in This Release

- **.NET 10** upgrade across the whole stack, including Avalonia 12 for desktop and tray.
- The desktop now fully defers to the **server** for library state — favorites, tags, stats, and refresh all stay in sync properly.
- Clearer **backup responsibilities**: the server owns library backups, the desktop owns its own settings. No overlap, no confusion.
- **Material Symbols** visual refresh on desktop and web, richer duplicate-review previews, and grid performance improvements for large collections.
- Scripted download and verification of FFmpeg and LibVLC for Windows builds.
- Expanded docs: install paths, HTTPS on a tailnet, and Linux packaging.
- Stability fixes across grid, filter, fullscreen (including iOS), file pickers, path imports, and the Windows tray — caught through real-world testing on both platforms.

## What's Coming

- **Tray and PWA polish:** fixes for the Windows tray and Android standalone install behavior (see notes below).
- Better visibility into what the server is doing, with clearer operational feedback.
- Continued UI polish across desktop, web, and Operator.
- More reliable playback from start to finish, with better session continuity.
- An Android client, built on the same API foundation everything else already uses.
- Deeper media pipeline improvements beyond today's refresh and fingerprint tools.

## Verification

Full build, test, and smoke checks passed. Manual validation covered Linux portable and AppImage packaging alongside continued Windows desktop and server scenarios.

## Notes

- **Linux playback** relies on system VLC/LibVLC where packages don't bundle those runtimes. Windows builds continue to stage bundled tools as documented.
- **Linux AppImage + Launch at Startup:** put the server AppImage where you plan to keep it *before* enabling launch at startup — the saved shortcut uses the path at the time you enable it. If you turned autostart on during a pre-release build, toggle it off and back on once to update the menu entry.
- **Windows tray:** The tray icon is currently non-functional on Windows in this release. The server runs correctly; use the Operator UI directly at `http://localhost:{PORT}/operator` in the meantime.
- **Android PWA install:** Install to Home Screen on Android currently adds a shortcut that opens in the browser rather than a standalone shell. Full PWA behavior is working on iOS.

**Full Changelog**: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.10.0...v0.11.0

---

## v0.10.0 — Out of the Terminal

The command prompt window is gone. The server lives in your tray now, like it always should have.

v0.10.0 is a focused polish release — no sweeping feature additions, just the kind of day-to-day improvements that make running ReelRoulette on Windows feel a lot more intentional.

## What's New

**The server is a proper tray app now.** No more floating terminal window. Quick actions for opening the Operator UI, refreshing the library, restarting, and exiting are all right there in the tray menu.

**Startup is less likely to fight your system.** The default port was changed to avoid common conflicts, so fresh installs just work more often out of the box.

**Groundwork for Linux.** Server runtime paths now cleanly support non-Windows hosts — the foundation that makes the Linux release in v0.11.0 possible.

## Also in This Release

- Packaging and scripting alignment so run, package, and verify flows automatically target the right runtime.
- A checklist reset script for cleaner fresh validation passes.

## What's Coming

- Better visibility into what the server is doing, with clearer operational feedback.
- Continued UI polish across desktop, web, and Operator.
- More reliable playback from start to finish, with better session continuity.
- An Android client, built on the same API foundation everything else already uses.
- Linux — coming in the next release.

## Verification

Full build, test, and smoke checks passed. Manual validation covered the Windows tray baseline and packaged runtime behavior.

**Full Changelog**: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.9.0...v0.10.0

---

## v0.9.0 — It Started as a Script

Every app starts somewhere. For ReelRoulette, it was a simple script that picked a random video. This is how far it's come.

v0.9.0 is the first official release — not just a feature milestone, but the end of a long migration from a one-off experiment to a real server-first app with desktop and web clients, operator tools, and proper release packaging.

## What's New

**A solid foundation.** The original random-play concept is now backed by a dedicated server runtime, a desktop client, a web client, and the tooling to keep it all running reliably day-to-day.

**Desktop and web that actually agree.** Consistency between the two clients has been a focus — what you do in one should feel coherent in the other.

**Built to last.** Better error recovery, monitoring, diagnostics, and a streamlined release workflow mean this isn't just feature-complete — it's maintainable.

**Windows packaging out of the box.** Official installer and portable builds for both the server and desktop apps.

## What's Coming

- Better visibility into what the server is doing, with clearer operational feedback.
- Continued UI polish across desktop, web, and Operator.
- More reliable playback from start to finish, with better session continuity.
- An Android client, built on the same API foundation everything else already uses.
- Richer media metadata and expanded sync support.
- Linux distribution support.

## Verification

Full build, test, web verification, and deployment smoke checks passed before sign-off.

## Notes

- This is the first official baseline. Some rough edges remain — that's what v0.10.0 is for.
- Linux support is coming in a future release.

**Full Changelog**: https://github.com/HugginsIndustries/ReelRoulette/commits/v0.9.0

# Changelog
<!-- markdownlint-disable MD024 -->

This file follows a Keep a Changelog style format. Its style rules are in the tracker skill.

## [Unreleased]

### Added

- **Pages follow updates:** after ReelRoulette updates, each open page reloads itself to load the new version, as soon as that would lose nothing, such as changes you haven't applied, an open dialog, or a save on its way, and brings back what was playing. Until then, the update notice shows as before.
- **Reloads pick up where you were:** reloading the page brings back the video or photo that was playing, at the same place and without counting another play, with what you played before it and what's queued after it for Previous and Next, and reopens the admin section on the page it showed. A new tab, or starting the installed app afresh, still opens with nothing playing.
- **Pick up where you left off:** ReelRoulette remembers where you left each video, on every device. Playing it again picks up there, however it plays: from the library, by stepping back to it with Previous or Next, or when a random pick lands on it. Library tiles show how far into a video you got with a thin bar, filled orange over a dark gray track like the time bar. A video watched to its end starts over next time, **Clear resume points…** in the Library's menus makes chosen videos start over, apart from their play counts, and a new **Resume** card in the admin section sets how this works or turns it off.
- **Playback in admin:** a new **Playback** card in the admin section sets how many videos ReelRoulette re-encodes at once for devices that can't play them as they are, 2 by default, so a busy server isn't asked for more than it can keep up with; videos past it wait their turn, and one still waiting after a minute says the server is busy. A new **Playback sessions** list on the Activity page shows what each device is playing, whether and how it's being converted, and how many conversions are running and waiting.
- **Stop:** the player's menu, the menu on the playing file's name in the top bar, and a new button beside Current file in the Info tab stop playback, keeping what's queued but not your place in it, as most media players do, so Play or Next starts the queue from its first file, and a tap on a file in the queue plays that file. Pause to keep your place. Stop asks first while Current file's metadata has changes you haven't saved.
- **Queue:** Previous and Next now go through a queue: what you've played, what's playing, and what's coming up. **Play next** and **Add to queue** in the Library's menus put files right after what's playing or at the end of the queue, without playing them, and a selection joins in the order the Library shows it. With **Play behavior**, **Insert** puts a random pick or a file played from the library ahead of what's queued, and **Jump** after it. The new **Queue** tab, right after the **Library** tab, lists the queue with each file's whole thumbnail, or a movie's poster while **Show movie posters** is on, opening on what's playing: tap a file to play it, or drag it to move it. Drag a Library file, or your selection, into the Queue tab's list, and it joins right where you drop it, without playing: hold it over the Queue tab's icon to show the tab, or drop it on the icon to add it at the end. On a touch screen, rest your finger on the file for a moment before you drag. A file's menu plays it next, adds it to the queue again, or removes it, and you select files as in the Library, to move them or act on them all at once. Files removed from the library leave the queue, and switching profiles clears it, asking first while files you haven't played would go and your queue isn't the playlist it came from, unchanged.
- **Auto scroll:** the Queue tab keeps what's playing in the middle of its list as each file starts, so you see what just played and what's coming up. Turn it off with **Auto scroll** in the tab's three dots; each device keeps its own.
- **Playlists:** save your queue as a playlist on the Queue tab's new **Playlists** tab, and play it again later on any device. The buttons under the queue save it as a playlist or over one, or put the playlist back. Each playlist plays, loads into the queue ready to play, or joins the end of the queue, keeps a filter preset that it applies as it plays, can be renamed, reordered, or deleted, and shows only in the profiles you choose, from the playlist or the profile's new **Playlists** page. The Queue tab's heading names the playlist your queue came from, with a star once the queue differs from it. Library exports, imports, and backups keep your playlists.
- **Queue limit:** the queue holds up to 999 files, or the new **Max queue size** in Admin's Playback section, from 100 to 9,999, which every device follows. Once it's full, nothing more joins it until you make room, and ReelRoulette says so, or with the new **Drop oldest files automatically** in Settings, the oldest files you've played make room, so playback goes on.
- **Bringing watch history over:** recording a play through ReelRoulette's API can now give the date it was played, so a script can bring another server's watch history over, such as Plex's. ReelRoulette now keeps every play with its date, and **Clear playback stats…** and **Clear All Playback Stats…** clear those too.

### Changed

- **Quicker long-press menus:** a long-press now opens its menu after 0.4 seconds rather than half a second. The new **Touch** section in Settings sets how long that takes, as **Menu hold**, and how long a finger rests on a Library file before dragging it, as **Drag hold**.
- **Videos your browser can't play:** a video in a format your browser can't play, such as an MKV on the iPad or an AVI anywhere, now plays through the server's conversion, rather than showing that its format isn't supported or being skipped. Videos with DVD subtitles, which the iPad couldn't load, now play through the conversion too, and a converted video with 7.1 or Opus sound plays with its sound in stereo.
- **Videos that fail to play:** a video your browser says it plays but then can't, such as some YouTube downloads on the iPad, or one that sits on Loading for 10 seconds, plays on through the conversion from where it stopped. Only when the conversion fails too does ReelRoulette say why, or skip the file during Autoplay, Next, and Random.
- **Seeking and resuming converted videos:** seeking in a converted video, or picking up where you left off in one, plays from there without waiting for the conversion to get there. On the iPad, a converted video that picks up where you left off starts out of sight and sound and jumps to your place once it plays, since the iPad could stall starting one partway.
- **Selected file follows your selection:** the Info tab's Selected file now always shows what's selected in the Library, as you select, with or without Show info, and empties when the selection ends. Show info or Edit metadata… on a tile selects that tile, so a tap on another tile then adds it to the selection, and a new **Clear selection** button beside Selected file ends the selection from the Info tab.
- **Switching profiles:** choosing another profile now stops what's playing, so you start fresh with that profile's files.
- **Nothing playing:** with nothing playing, the Info tab's Current file now says "Nothing is playing."
- **Plays count once watched:** a video now counts as played once you watch it to its last part, the part where it counts as finished, and a photo once its Advance after time has run, with autoplay on or off. Skipping through random picks, or a file that fails to load, no longer adds to their plays or last played times. Advance after in Settings and End window in admin's Resume card say so beside them.
- **Reconnecting without going black:** a video paused for more than an hour now reconnects to the server when you play it again, as one does after the server restarts. A video that reconnects keeps its picture on screen until it plays on, rather than going black for a moment.
- **Probing videos:** a library refresh now reads each video's formats along with its length, and shows "Probing videos" where it showed "Scanning durations", and admin's Library refresh card offers Reprobe videos on the next refresh in place of Rescan durations on the next refresh. The first refresh after updating reads every video once, which takes several minutes on a large library, and later refreshes read only new or changed videos.
- **Repeat and Loop:** the player's Loop button is now **Repeat**, which steps through off, **Repeat all**, and **Repeat one**, each device starting with it off. Repeat all plays the queue over again, going back to its first file past its last and from its first to its last with Previous, and the Queue is full message offers it too. With just one file in the queue, Repeat all repeats it smoothly as Repeat one does, without counting a play each time, and the button switches between off and Repeat one. Repeat one repeats what's playing, as Loop did. Looping part of a video is now **Loop** in the player's menu, apart from Repeat: it puts markers at the video's start and end for you to drag. Setting a marker from the time bar's menu or with I or O turns it on too, and choosing Loop again, **Turn off loop** on the time bar, or X turns it off. While it's on, the video stays on its part, whatever Repeat and Autoplay say. **Loop stops autoplay** in Settings is now **Repeat one stops autoplay**, keeping your choice.

### Deprecated

### Removed

### Fixed

- **Menus at the screen's edges:** menus and lists no longer open under the phone's camera cutout or home indicator in fullscreen, or under the iPad's status bar.
- **Backups while backups are off:** Importing or restoring a library while backups are turned off no longer deletes older backups. Only the ones taken before an import, a restore, or an upgrade are still trimmed, to the newest two.
- **Replaced videos:** a video replaced by another file of the same name now gets the new file's length on the next library refresh, rather than keeping the old file's, and its new thumbnail's frame is picked from across that length.
- **Videos that keep failing at one place:** a video that fails again at the same place after reconnecting now plays on once through the server's conversion, and stops on its message, or is skipped, only if that fails too, rather than reconnecting over and over.
- **Dropped connections:** a device whose connection drops while ReelRoulette stays open on it now notices within a minute and catches up on changes made elsewhere, rather than only once you switch away and back. After a while, admin's Connected clients also stops listing a device that went away without disconnecting.
- **Choppy sound in Firefox:** with Enhanced audio on, MKVs whose sound is stored several frames together, as most MKVs made with MKVToolNix are, now play smoothly in Firefox, rather than in short bursts with silence between them. Firefox now plays these MKVs through the server's conversion, whether Enhanced audio is on or off.
- **Dialogue in 7.1 sound:** with Enhanced audio on, a video with 7.1 sound now plays its center channel, which carries the dialogue, and its surround channels, folded into stereo, rather than only its front left and right. Browsers allow this only where ReelRoulette is opened over HTTPS or at localhost on the server computer, so elsewhere 7.1 sound still plays only its front left and right with Enhanced audio on.

### Security

---

## [0.16.0] — Double Feature (2026-12-09)

### Added

- **Titles and release dates:** each file can have a title and a release date, written like 1977-05-25, which the Info tab shows and edits for the playing file, the selected one, or several selected files at once. **Edit metadata…** in the Library's and the player's menus opens it there. ReelRoulette keeps them in its library and never changes the files.
- **Titles in place of file names:** a file with a title shows it in place of its file name in the Library, the header, the Info tab, the Tags tab, and popups, and a file without one shows its file name without the extension. Search finds files by their titles, menus that name a file have Copy title beside Copy name, and Settings' Show file names on tiles is now Show names on tiles.
- **Release date sort and filter:** the Library tab sorts by release date, newest or oldest first, and the Filter tab's Released filter keeps files released this year, last year, in the last 5 or 10 years, or in a custom range reaching back to 1800, which filter presets keep.
- **Several files in the Info tab:** files selected with Show info or Edit metadata… show together, with each detail they share, Mixed where they differ, and their plays and durations added up.
- **Movies from TMDB:** a source can be set to hold movies, with **Holds** in its dialog. Each movie with its TMDB id, such as `{tmdb-329865}`, in its file or folder name gets its title and release date from TMDB, with its genres, directors, collection, and the edition in its file name as tags, at each refresh or with **Fetch from TMDB** in the Library's and the player's menus. Save your own TMDB token in the admin section's new **TMDB** card.
- **Movie posters:** each movie's Library tile shows its poster from TMDB in place of a frame of the video, and turning off **Show movie posters** in the Settings tab's Appearance brings the frames back.
- **Two side panels:** on a window 1,200 px wide or more, the tabs can sit in two panels, one on each side of the player. Drag a tab's icon to reorder a panel's tabs or move a tab to the other side, and drag a panel by its top bar to swap sides. A narrower window merges them into one panel, and each device keeps its own layout, starting with every tab in one panel on the right, as before.
- **Tag search:** each tag category in the Filter tab has a Search field that narrows its tags to those holding what you type, so a long category stays quick to use.
- **Same tag name in different categories:** a tag's name only has to be unique within its category, so People and Director can each have a tag for the same person. The Info tab and Auto Tag list tags under their categories, elsewhere a name two categories share shows its category, as "Comedy (Genre)", and renaming or moving a tag onto a name its category already has merges the two.
- **Moving a folder:** after moving a source's files to a new drive or share, change its **Path** in the Sources card's **Edit**, and its files keep their tags, ratings, and play history, with no export and import. A path that holds none of its files is refused, since the next refresh would remove them.
- **Backup before an upgrade:** when an update changes how your library is stored, ReelRoulette backs up the library first, even with backups turned off, so you can go back to the release before. The Backups card lists it at the top, with the backups taken before an import or a restore, newest first, as "(before upgrade)".

### Changed

- **Library upgrade:** the first start of this version backs up the library, then upgrades it in place, and an interrupted upgrade leaves it as it was. v0.15.1 can't open an upgraded library, or restore or import one over it: it leaves it unchanged and runs without one, so going back means putting that backup in place by hand, as the README describes. Libraries exported or backed up by earlier versions still import or restore.
- **New tags and presets:** adding a tag, a tag category, or a preset no longer asks which profiles show it. It shows in every profile, and its edit dialog's **Show in** can hide it from chosen profiles afterwards.
- **Merging tags:** renaming a tag to another tag's name, which merges the two, keeps the other tag's **Show in**, rather than showing the merged tag in every profile.
- **Tag names before Save:** in the Tags tab, a new or renamed tag can take the name of a tag you've renamed or deleted, without saving in between.
- **Sources card:** **Refresh sources** and a new **Add source** are icon buttons in the card's heading, and adding a folder opens the same dialog as **Edit**, where you can name it at once.
- **Info tab:** its rows and its library's cards alternate shades, so a line reads across at a glance.

### Removed

- **Escape:** Escape no longer closes dialogs, menus, popovers, or the panel, or ends a selection: each closes by its own buttons, a press outside it, or, for a dialog, Android's back gesture. The browser's own Escape still leaves fullscreen.
- **Number keys:** 1 to 6 no longer open the tabs. T and S still show Tags and Settings, and P the panels.

### Fixed

- **New tag name while composing text:** in the Tags tab's New tag name, pressing Enter to finish a word in an input method, such as one for Japanese, no longer adds the tag before you're done.

---

## [0.15.1] — For the Record (2026-12-02)

### Added

- **Minimum log level:** `logging.minimumLevel` in `core-settings.json` sets the lowest level `last.log` keeps, from `trace` to `fatal`, after a restart. It's `info` by default.

### Changed

- **Structured server log:** `last.log` now holds one JSON entry per line, from the server and from the WebUI alike, each with its time in UTC, level, category, and where it came from. `POST /api/logs/client` takes these entries in place of `source`, `level`, and `message`, and refuses an invalid one with a 400 that lists everything wrong with it.
- **What the log holds:** `last.log` now also gets what the server showed only on its console, such as update checks, and each failure once, at one level. From ASP.NET Core, Avalonia, which runs the tray, and other libraries, it takes only warnings and errors, with their wording but none of the values filled into it, such as paths and URLs. Most errors give their type, their code, and the class and method they happened in, in place of their message and stack trace, which can name files. The console still shows the full error.
- **The log is kept across restarts:** A restart no longer empties `last.log`, so what led up to it stays. Each run starts with an entry that gives its version, process id, and address, and a failure to start is logged too, such as when its port is already in use. At 25 MB, the file becomes `last.log.1` and a new one starts, and the ten newest of those are kept.
- **Server console:** The console now shows only the server starting, shutting down, restarting, or applying an update, with the address it listens on, and warnings and errors, as before. Its other messages go only to `last.log`. After a restart from admin or the tray, the new server no longer writes in the old one's terminal, so its console output isn't shown anywhere.
- **Log Viewer:** Admin's Log Viewer shows the new entries in each device's own time and loads older ones as you scroll, back through the rotated logs, in place of reading the newest 5,000 lines once. Its filters add Category and Component, Level has all six levels, and Search, which replaces Message, finds text anywhere in an entry, such as an id or an operation. A row expands to the entry's JSON, Copy and Copy line copy lines exactly as the log holds them, and fatal entries have a violet badge. v0.15.0's lines no longer show. `GET /control/log-viewer`, which answers a page at a time, replaces `GET /control/logs/server`.
- **Filter tab:** It loads its sources and tags at the same time instead of one after the other, so it can open sooner.
- **Backup settings edited by hand:** A hand edit to the backup settings in `core-settings.json` now needs a server restart, as its other settings do. Changes saved in admin still apply at once.
- **README for users:** The README is now a guide to installing and using ReelRoulette on Windows and Linux, with the packages it needs on Debian and Ubuntu, Fedora, and Arch-based distributions, a manual for the app's features and keyboard shortcuts, and troubleshooting. Building from source, the scripts, verification, and releasing moved to `docs/dev-setup.md`, which now starts with every script and command and lists the development prerequisites per distribution.

### Removed

- **`run-server.ps1 -RequireAuth`:** The switch is gone, since the saved Authentication setting in admin always decided whether the server asks for pairing.
- **Recovery page:** The server's built-in recovery page at `/recovery` is gone. Without the WebUI's files, opening ReelRoulette gives a 404, and `last.log` still says what's missing. If ReelRoulette won't load, install a working release from GitHub, as the README says.
- **Server compatibility check:** ReelRoulette no longer says "Server not compatible" or refuses to play, pair, or reset for it, since the server always serves the WebUI that talks to it and the update notice covers a page left open during an update. A v0.15.0 page left open during the update still says it until it reloads. Diagnostics no longer shows API versions. `/api/version` drops its API version fields and lists only the `api.showInFileManager` capability, and `/api/capabilities` is gone.

### Fixed

- **Server without a desktop:** On Linux, a server started with a session bus but no desktop, such as over SSH, now runs without the tray instead of writing a warning that the tray ended on every start.
- **Merging tags:** Renaming a tag to another tag's name no longer leaves the new name twice in presets and filters that held both, so turning it off in the Filter tab takes one click.

---

## [0.15.0] — One for All (2026-12-01)

### Added

- **Install the WebUI as an app on Android:** The server now works behind an HTTPS reverse proxy on the server machine, such as Tailscale Serve or Caddy, so Chrome on Android can install the WebUI as an app that opens without browser bars. The README shows how to set one up.
- **Profiles:** The header's profile button switches between named, colored views of the library, each showing only the sources, tags, categories, and presets chosen for it, everywhere from browsing and random picks to the library's totals. Favorites, ratings, tags, presets, and play history are shared, while each profile has its own filter, default filter, settings, and random pick options on every device that uses it. The first profile, Main, always shows everything, and once there are two, a new tag, category, or preset can go to one profile or all. Switching leaves the playing file playing, and each device remembers its profile.
- **Settings tab:** The side panel's new Settings tab shows each change right away, and Apply saves them in the profile. Another open device picks them up when it reloads or switches profile. It sets the theme (the system's, dark, or light, with a readable status bar in the installed app), whether tiles show file names, now off by default, when Auto-Pause pauses, and which popups show, where, for how long, and in fullscreen or not, with a sample. Photo duration moves there from the header as Advance after, now 10 seconds by default and up to an hour. Diagnostics shows a device's connection details on every browser, and each device keeps its own Autoplay, Loop, and Mute after a page refresh.
- **Settings and randomization presets:** The Settings and Randomization tabs each have presets of their own, which work like the Filter tab's, with Default, a name no preset can take, putting everything back. Every profile shares them, and each shows the ones chosen for it. Updating one also updates every profile that uses it unchanged.
- **Info tab:** Clicking the playing file's name opens the new Info tab, with the file's plays, dates, rating, duration, audio, loudness, and tags, and the totals of the sources turned on. Show info in another file's menu shows the same without playing it. It follows changes from every device, and can show exact times in place of how long ago.
- **Ratings:** Files have a 5-star rating with half stars, shared by every device. Set it by clicking, tapping, or dragging along the stars in the Info tab or beside the player's favorite heart, with a preview under the mouse, or with Shift+0 to Shift+5, - and =. The Filter tab's Only unrated and Min Rating limit browsing and random picks, presets save them, and the library sorts by Rating.
- **Select and act on several library items:** In the Library tab, a tile's check, Select in its menu, or a Shift, Ctrl, or Cmd+click starts selecting, and Select all takes every file the search and filters match, with a count below the grid. One step then favorites, blacklists, rates, or tags them, with the tags all or only some of them have marked, clears their playback stats, or deletes their files from disk after asking, with the control token needed once from another device. Deleting the playing file moves on to the next one. Files that leave the results leave the selection, so an action only reaches files that match.
- **Menus on right-click and long press:** The player, the playing file's name, library tiles, tags, categories, presets, sources, notifications, dialogs, Auto Tag's results, and Diagnostics each have a menu. Among other things, they favorite, rate, tag, or delete a file, filter by a tag, apply a preset at once, check one source alone, or dismiss one notification, and they replace the Edit, Rename, and Delete buttons on tags, categories, and presets. Names, paths, and messages copy from them on every device, over plain HTTP too, and Show in File Manager selects the file in the server machine's file manager when the WebUI is open there.
- **Select several tags:** In the Tags tab, selecting several tags from a menu or with Ctrl, Cmd, or Shift+click lets one menu filter by them all, delete them, or change their category and the profiles that show them.
- **More filters:** Favorites and Blacklisted can each be only or excluded, and Only files this browser can play, off by default, leaves out formats such as .mkv, .avi, and .wmv. Added and Created keep to files from the last 7, 30, or 90 days, this year, or a custom range. All apply to browsing, counts, and random picks and are saved in presets, and presets saved before keep their filter. A refresh now also adds .m4v and .webm files.
- **Zoom the library grid:** Ctrl+scroll, a trackpad pinch, or a two-finger pinch over the grid changes the size of its tiles, which have even gaps, and each device remembers it. Those gestures no longer zoom the page, while Ctrl with + and - still do.
- **Ambient mode:** A soft, moving glow of the picture's colors fills the black space around a video or photo. It's on by default, and the Settings tab turns it off or adjusts it. The player's corners now stay rounded in fullscreen too.
- **Autoplay modes:** In Normal mode, photos move on after Advance after and videos play to the end. Timer mode moves everything on after Advance after, in place of the desktop's Keep Playing. Loop stops autoplay sets whether Loop holds an item or lets autoplay move on, and in Timer mode a held video repeats a stretch from where you seek. A looping photo no longer flickers and counts as one play.
- **Loop part of a video:** The scrub bar's menu, or I and O, sets where a loop starts and ends, and the video repeats between two markers you can drag. X, the menu, or turning Loop off clears them, and the next video starts without them.
- **Volume and Enhanced audio:** The player has a volume slider, on iPhone and iPad too, that shows the volume as you move it, and Mute moves beside it at the end of the seek row. The scroll wheel over the player and a two-finger drag also change the volume, by a step set in Settings, and each device keeps its own. Enhanced audio, on by default, plays sound through the app, which lets the slider work on every device and fades pause and play. Turned off, sound plays directly, and the slider hides only where the browser doesn't let the app set the volume.
- **Loudness normalization and compression:** With Enhanced audio on, videos play at similar loudness by default, matched to the library's baseline or a target set in Settings. Loud videos are turned down, and quiet ones are boosted within a limit, without clipping. Compression, off by default, evens out loudness within a video at a light, medium, strong, or custom strength. The Info tab shows the playing video's adjustment.
- **Player controls hide, and a Random button:** The player's controls hide a few seconds after the last activity while something plays, and a tap, a mouse move, or a key press brings them back, or as Settings says. A Random button beside Next plays a new random item from anywhere in the history, and the fullscreen button shows an exit icon in fullscreen.
- **Keyboard shortcuts:** The WebUI has shortcuts based on the desktop's, such as K or Space to play or pause, J and L to seek by a step set in Settings, the arrows for the previous and next item, and R for a random one. [ and ] change the volume in place of comma and period, which now step a paused video one frame. Other keys open the side panel's tabs, enter fullscreen, and favorite, blacklist, or mute, and H shows the full list. They work right after a click on a button or the seek bar or a pick from a dropdown, but not while you type in a text field.
- **Double-tap to seek:** On a touch screen, double-tapping the left or right side of a video seeks back or forward by the seek step, and each further quick tap seeks again. An indicator shows how far, for J and L too, and a single tap still shows or hides the controls, a moment later.
- **Notice after an update:** When the server starts serving a newer version, an open page offers to reload onto it, asking first when there are unsaved changes. The bell's last 50 messages are kept on each device through reloads.
- **Developer settings:** Don't record plays in this profile lets you play files without changing their play counts, and Show layout measurements shows the page's sizes over it.
- **Admin section:** An Admin button in the header opens a full-page admin section in place of the Operator page, at once on the server machine and with the control token from another. It has the server's version, uptime, library size, restart, stop, and updates, web access settings, and the control token, now hidden until shown and asking before a change signs other machines out. Its Activity tab adds a Log Viewer with filters beside the connected clients and API events. Cards can be rearranged and some resized, and each device keeps its layout.
- **Manage sources in admin:** The Sources card adds a folder by its path on the server, checked as you type, then refreshes the library, and it renames, turns off, or removes sources, leaving their files on disk. It shows each source's videos, photos, and hours, and every open page follows a change without a reload.
- **Videos only and Photos only sources:** Each source can take videos, photos, or both, so files such as the posters in a movies folder stay out of the library. Changing it removes the items it no longer takes, with their tags, favorites, ratings, and play history, after asking and saying how many, and leaves their files on disk. A file moved into a source that doesn't take its type is removed the same way, with nothing asking first.
- **Refresh, backups, and duplicates in admin:** Admin starts a refresh and shows its progress and result, edits the refresh and backup settings, and clears all playback stats after asking. Days of daily backups kept, off by default, also keeps the newest library backup from each of that many days. While it's on, regular backups from older versions are deleted unless they're the newest from one of those days. Duplicate review shows each group of identical files with their thumbnails, plays, ratings, and tags to keep one or all, and Select Best keeps the highest-rated, then the most played, then the newest. After asking, it deletes the files not kept from disk, never every copy.
- **Export, import, and restore the library from admin:** Admin downloads a copy of the whole library, and replaces the library with an exported file or one of the server's backups while the server runs, even one running without a library. An import can point each source folder at its place on this server. Each one backs up the library it replaces first, whatever the backup settings, so it can be undone, and connected devices reload. If anything goes wrong, the library stays as it was.
- **Recovery page:** When ReelRoulette's files on the server are missing or broken, the built-in recovery page at `/recovery` still restarts or stops the server, shows its log, and applies updates. ReelRoulette opens there when its files are missing, and another device needs the control token first.

### Changed

- **Library upgrade:** The first start of this version upgrades the library in place, and an interrupted upgrade leaves it as it was. No backup is made just before the upgrade, and v0.14.1 can't open an upgraded library: it leaves it unchanged and runs without one. Libraries exported or backed up by v0.14.x still import or restore.
- **Side panel:** One button on the player opens a side panel with Library, Tags, Info, Filter, Randomization, and Settings tabs, in place of separate overlays. On a tablet or computer, it sits beside the player at a width you drag, and playback continues; on a phone, it covers the screen. Playback pauses only while the panel, Auto Tag, or admin covers the player, unless Auto-Pause says otherwise, so opening the library on a phone now pauses it, and resumes only what it paused. Choosing a file, Apply, and Save leave a panel beside the player open, and each device remembers whether it was open, its tab, and its width.
- **Library tab:** The preset moves from the header to the Library tab, beside search, with lines above the grid for the filters and random options in use that open their tabs. Those controls collapse for more room, the count is shorter, and tiles are smaller and rounded, with clearer favorite and blacklist marks, a mark on the playing file, and file names on hover. Each device keeps its sort and whether the controls are collapsed. The Play count sort now reads "Most → Least".
- **Date added and Date created sorts:** Date added sorts by when each file came into the library, and the new Date created by its modified time, which Date added used before. Files already in the library count as added at their modified time, so the order starts out the same.
- **Tags and Filter tabs keep your changes:** Unsaved changes stay when you switch tabs or close the panel, marked with orange dots until you save, apply, or discard them, so Refresh is gone and Discard changes is there instead. Both tabs follow tag, category, and source changes from every device. The Tags tab follows the playing file, a tag shows only the buttons that would change something, and categories start collapsed, show how many of their tags are in use, and are remembered on each device.
- **Creating, editing, and reordering tags and presets:** Add tag only creates the tag, without putting it on the file. One Edit dialog renames or deletes a tag, category, or preset. A new tag, or a new or renamed category or preset, can't take a name already in use, but renaming a tag to another tag's name merges the two. Categories and presets reorder by dragging their handles, in place of the up and down buttons.
- **Presets:** In the Filter tab, choosing a preset no longer loads it: Load does, and Update saves the tab's filter into it. The Library tab's preset still applies at once. A new or updated preset needs a filter no other preset has, and **None** is now **Default**, whose filter each profile can set. Apply saves only the presets you changed, so devices don't overwrite each other's. Other devices show a change at once and say what it was, and one using an updated preset unchanged switches to its new filter.
- **Auto Tag has its own Apply:** Auto Tag opens from the Tags tab with its own Apply and Cancel, so its matches no longer wait for Save. Files that already have the tag show checked, the results say when a scan finds nothing, and closing it with the X keeps the last scan. Scan full library starts unchecked once after updating.
- **Random picks combine options:** A Randomization tab replaces the five randomization modes with options that combine. Shuffle plays everything once before repeating, or until Remember plays for has passed, Spread by folder and Spread by tags vary what comes next, and Favor makes less played, newer, or higher-rated files come up more. Shuffle and Spread by folder start on. A profile's devices share one round, kept through filter changes and server restarts, and Reset starts it over.
- **Play behavior keeps your place in the history:** Random and library plays go right after the playing file with Insert, the default, or at the end with Jump, and no longer drop what came after it.
- **Scrub bar:** The slimmer, orange scrub bar grows under the mouse or a finger and shows the time there. It moves smoothly, and it shows a photo's time when autoplay will move on. Play pauses that timer, dragging moves it, and a photo paused behind the panel resumes where it was. The player's controls keep their place between photos and videos.
- **Mute and longer times:** Mute always shows whether sound is off and works on photos too. Times keep one width and show hours for long videos.
- **Phones:** On a phone on its side, the player fills the screen with the header hidden, and the side panel and dialogs fit the short screen. The installed app stays clear of the notch, the status bar, and the home indicator.
- **Dialogs and field checks:** Questions, names, and pairing problems use the app's own dialogs, which match its theme and work in fullscreen and in the installed app. A field with a value that isn't valid shows a red icon that says what it expects, the buttons that need it wait, and Apply moves to it. Durations must be whole MM:SS, HH:MM:SS, or seconds, and an empty one means no limit, in place of the No minimum and No maximum boxes.
- **Clear errors and status:** Errors show in a dialog that says what failed and the server's reason, without status codes, including a failed Auto Tag scan, which used to report no matches. An indicator on the player shows one thing at a time: reconnecting, a server that isn't compatible or has no library, a slow load, or a refresh. An unpaired device shows only the pairing prompt, and the startup error page says what to try.
- **Popups and notifications:** Brief popups and the bell's list replace the status line and the diagnostics line below the player on phones. They cover saved changes, other devices' changes, the connection, and refreshes, whose results say what changed and any problems, such as "12 added, 3 removed", and a failed refresh stays up until you close it. An automatic refresh that changes nothing goes only to the list, without adding to the bell's badge, which counts the other messages that didn't pop up. The list shows 24-hour times, with seconds if Show seconds is on.
- **Files that can't play are skipped:** Messages now tell an unsupported format from a missing file and one the server can't read. Autoplay, Next, Previous, and random picks skip missing and unsupported files with a popup, up to ten in a row, while a file chosen in the library still shows its message.
- **New look:** Buttons, fields, and dropdowns of the same kind now look the same everywhere, including while disabled. Checkboxes, radio buttons, and sliders are orange in both themes, and the player's time stays readable in the light theme. A tag category's match mode reads AND or OR. The header shows the new logo and as much of the file name as fits, and the browser tab, installed app, tray, installer, and menu icons match. The app's name is now just ReelRoulette.
- **No browser menu or text selection:** Right-click and long press no longer open the browser's own menu or select text outside text fields, since the app's menus copy what's worth copying.
- **Allow remote connections:** **Bind on LAN** is now **Allow remote connections**, in admin's Web access card. Off, only the server machine connects, and other devices are refused, including through a proxy. On, other devices connect over the LAN or through a proxy.
- **True peak loudness scan:** The loudness scan now measures each video's true peak, so the first refresh after updating scans every video with audio again, which can take a few hours on a network share. Videos still start and seek promptly while it runs. Videos with silent audio now count as having none.
- **Source order in the Filter tab:** Sources with the same name are listed by folder, and a drive without a name, such as `D:\`, by its path. A source turned off on the server says so in its tooltip.

### Removed

- **Desktop app:** The desktop app is no longer built or released, and its installers and update feeds stop. ReelRoulette in the browser, installed as an app or not, is the only client. Installed desktop apps can't connect to this version, whose API version is now 2.
- **Operator page and testing mode:** The admin section replaces the Operator page and its `/operator` address, and the tray's Open Operator UI is now **Open ReelRoulette**. Testing mode and its routes are gone, and so is Enable Web UI, since the server always serves ReelRoulette.
- **Desktop-only API:** The routes and fields only the desktop used are gone, and requests name files by catalog id, except Auto Tag's Apply, which still takes full paths. Clearing every file's playback stats must be asked for explicitly. Presets saved with `favoritesOnly` or `excludeBlacklisted` still work.
- **Keyboard navigation and screen reader support:** The keyboard is for shortcuts, so outside text fields and dropdowns other keys, Tab included, do nothing, and focus rings no longer show. Screen readers get only the controls' names.

### Fixed

- **Favorite and blacklist stay with their file:** Pressing Next before a favorite or blacklist change was answered no longer marks the next file instead, and after a reconnect the playing file shows what the server has.
- **Playback picks up after a server restart:** A video carries on from where it was once the server is back, playing or paused, and Next and Previous still play earlier files, instead of saying "Video file not found.".
- **Pairing a new device:** An unpaired phone or computer now gets the pairing prompt instead of an "Unauthorized" error.
- **Faster tag filters and Auto Tag:** Browsing and random picks no longer slow down with each tag in the filter. On a 49,000-item library, a 27-tag preset picks in about 45 ms instead of 700 ms, and its first page loads in about 90 ms instead of 1.5 seconds. Auto Tag's Apply takes about a second even when it tags every file.
- **One pick or play at a time:** Pressing Next while a random pick loads no longer plays several files briefly and counts each one. A pick or a library play the server doesn't answer within 10 seconds is cancelled with a message, and a late pick no longer replaces what you chose since.
- **Preset star and Apply clear when a filter is put back:** Setting match modes, sources, or preset order back no longer leaves a star on the preset or Apply showing changes.
- **Files on an unmounted drive or share stay:** When a source's folder is there but holds no media, a refresh keeps its files with their tags, favorites, and play stats instead of removing them, and a dialog and the log name the folder.
- **Files moved between sources keep their data:** A file moved to another source that takes its type keeps its tags, favorite or blacklist mark, rating, and play history, and large moves save in seconds. Add the new folder as a source first, turn off automatic refresh while you move files, and leave at least one media file in the old source. Moving everything out of a source isn't covered: the old source keeps the data, so don't remove it, and the moved files are added as new.
- **FFmpeg's license in Windows packages:** Windows server packages include the GPL-3.0 text for the bundled FFmpeg, as `FFmpeg-LICENSE.txt`.
- **No extra catalog backup after startup:** The first device to load the library no longer triggers another backup, which could push out the oldest one.
- **Library grid:** It no longer flickers while scrolling on an iPad with the WebUI installed as an app, or in a desktop browser after a hard refresh, and no longer runs under its scrollbar with a sideways one below. Its count drops when a file further down leaves the results.
- **Fewer reloads after thumbnail cleanup:** Removing many old thumbnails no longer floods connected devices, so one that reconnects doesn't reload everything.
- **Failures reach the server's log:** Failed refreshes, update steps, and library upgrades are recorded in `last.log`, even with no device connected.
- **Auto Tag matches inside the source:** It ignores the source's own folder and those above it, so a tag named after one no longer matches every file.
- **Files removed while they start playing:** When a refresh removes a file just as it's played, the WebUI skips it or says so.
- **Filters that match nothing are caught:** Unchecking every source no longer applies them all, and a maximum duration below the minimum is flagged before it applies.
- **Saving tag changes:** Capital-only renames now save, and renaming a moved tag keeps the move. Deleting an unsaved tag or category, or adding or removing a tag where it changes nothing, no longer makes Save fail. Several renames, additions, deletes, and moves saved together no longer lose tags or merge ones shown as separate.
- **Server settings survive a crash or a damaged file:** A crash while saving no longer cuts `core-settings.json` short. One the server can't read is kept as `core-settings.json.unreadable`, and ReelRoulette and the log say the server is using default settings, with how to get the saved ones back.

### Security

- **Requests through a proxy:** A reverse proxy on the server machine, such as Tailscale Serve, no longer passes that machine's trust to every device that uses it. With the default auth mode, each device now has to pair, admin asks for the control token, and sign-in cookies are marked secure.
- **Request paths in the Operator:** In v0.14.1, a device that could reach the server could put a script in a request path that ran when the Operator was opened on the server machine. Admin, which replaces the Operator, shows each path as text.
- **Thumbnails on Windows servers:** A crafted item id can no longer make a thumbnail request read other JPEG files.

---

## [0.14.1] — Safe & Snappy (2026-10-06)

### Changed

- **Faster library browsing:** Scrolling deep into the library is as quick as the first page in every sort order. On a 49,000-item library, a deep page loads in about 40 ms instead of up to 320 ms, the WebUI reloads 5,000 loaded tiles in one request in about 0.1 s instead of 2.7 s, and library totals load about three times faster. Favoriting a file outside the loaded part of the WebUI library no longer reloads it. The library file grows by about a third to make this possible.
- **Faster random playback:** On a 49,000-item library, a random pick takes about 60 ms instead of about 230 ms in every randomization mode, and uses a fifth of the memory. The odds, shuffle order, and folder spread are unchanged.
- **Smoother library scrolling:** The WebUI library keeps a full page of tiles loaded below the screen, so scrolling quickly no longer stops to wait for the next page.
- **Thumbnails load once:** The WebUI library keeps each thumbnail in the browser until it changes, so scrolling back or reopening the library no longer downloads it again. When a refresh finishes, the library shows new items and thumbnails without reloading the page.
- **Library upgrade:** The first start of this version upgrades the library in place in about a second, and an interrupted upgrade leaves it as it was. After upgrading, don't go back to v0.14.0 or earlier, since those versions would set the upgraded library aside. Libraries exported from v0.14.0 still import.
- **Updated components:** The desktop app, server, and WebUI build on updated libraries, the Windows installer is now 64-bit, and the Windows server ships a fixed, checked FFmpeg build instead of the latest daily one.

### Fixed

- **Library from a newer version:** A library saved by a newer version of ReelRoulette is no longer moved aside and replaced with an empty one, which also cost its backups. The server leaves the library and its backups untouched, runs without a library, shows why on the Operator page, and can still update in-app. Desktop import refuses to replace such a library.
- **Damaged or locked library:** A damaged library is still moved aside, but the server keeps running without a library instead of stopping, and doesn't start an empty one while the moved file or a backup is there, so a later refresh no longer deletes every thumbnail. A library another program has open at startup is left unchanged until the server restarts. The setup guide explains how to restore a backup by hand.
- **Library backups:** Backup rotation deletes only its own backups beyond the backup count, and leaves backups from other versions and other files in the backups folder alone.
- **Desktop tag edits in the WebUI library:** Tag edits made on the desktop now reach the WebUI library, so under a WebUI tag filter, removing that tag on the desktop takes the file out of the WebUI tiles.

---

## [0.14.0] — Loose Ends (2026-10-05)

### Added

- **Server data folder setting:** Set the `REELROULETTE_DATA_DIR` environment variable to run the server from another folder. Its settings, library, backups, log, and thumbnails all go there. The web deploy check uses it, so it no longer touches your real library on Windows.

### Changed

- **Desktop hides source and item removal:** **Rename** and **Remove** in Manage Sources and **Remove from Library** in the library grid menu are hidden until the server supports them, since they only showed an error.
- **Less reloading on library changes:** On desktop and in the WebUI, a favorite, play, or tag change updates that tile in place, and reloads the loaded tiles only when it can change which files show or their order. Playing a file in a library sorted by name no longer reloads the whole view on every client. Library totals and refresh progress also update less often during bursts of changes.
- **Preset matching ignores tag order and case:** Both clients recognize a saved preset when its tags differ only in order or capitalization, or its sources or tag categories are listed in a different order, including presets saved before the categories were reordered. The desktop now matches presets the same way the WebUI does.

### Removed

- **Preset match API:** `POST /api/presets/match` is gone. No client used it; each client decides which saved preset matches the current filter.
- **`library.json` libraries:** The server no longer converts a `library.json` library from v0.12.0 or earlier, and starts with an empty library when `library.db` is missing. If you are on v0.12.0 or earlier, start v0.13.0 once before updating so your library is converted. Desktop import ignores a leftover `library.json`.

### Fixed

- **Imported sources:** A folder you import shows up in the source list right away and can be enabled or disabled without restarting the server.
- **Refresh settings:** Changing the auto-refresh interval or turning auto-refresh on schedules the next refresh from the new setting. A forced duration or loudness rescan no longer resets fingerprint scan parallelism to its default.
- **Desktop filter dialog presets:** Deleting, renaming, or moving a preset no longer throws away unsaved filter changes or turns off **Update Preset**. A preset whose duration limits are stored in seconds no longer loads as **None**.
- **Desktop photo detection and sort labels:** The desktop shows a file as a photo or video based on what the server reports, and its library sort labels match the WebUI's.
- **WebUI catches up after a lost connection:** When the WebUI loses its connection, for example while the server restarts, it picks up the favorite, tag, and playback changes made in the meantime, or reloads if it missed too many, instead of showing the old state. After a server restart, both clients catch up instead of missing changes.
- **Desktop videos starting silent:** A video started by random play, next, previous, or autoplay no longer sometimes plays with no sound while the mute button shows unmuted. A saved mute still keeps every video silent.
- **Desktop Settings reopen hang:** Opening Settings a second time no longer freezes the desktop app.
- **Slow server stop with clients connected:** Stopping or restarting the server from the tray or the Operator no longer takes about 30 seconds while a client is connected or a video is playing.
- **Windows tray menu:** Right-clicking the server tray icon on Windows now opens its menu, instead of showing nothing and removing the icon.
- **Log privacy and lost log lines:** The server log no longer shows file paths or file names from the WebUI or the desktop app, and the desktop no longer hides volume levels, the update address, and version numbers in the log as if they were file names. Log lines written at the same moment no longer overwrite each other or go missing.

### Security

- **Control token for the Operator from other machines:** Stopping, restarting, or updating the server, changing its settings, and running testing scenarios from another machine now always need the control token, even on installs that had admin auth set to `Off`. The Operator on another machine asks for the token, which is shown in the Operator on the server machine or in `core-settings.json`; the server creates one on first start if it has none. The server machine still opens the Operator without it, and changing the token signs out every other machine.

---

## [0.13.0] — Moving Day (2026-10-01)

### Changed

- **Library catalog on SQLite:** The server keeps the library in `library.db` instead of `library.json`, and migrates a leftover `library.json` once on first start. Presets and thumbnail details live in the catalog. Settings stay in `core-settings.json`. Backups save copies of `library.db` on the same schedule, and a refresh takes its backup after it finishes.
- **Faster library actions on large libraries:** Folder import, auto-tag and duplicate scans, library stats, random and direct play, and favorite, blacklist, playback, and tag changes work with only the parts of the library they need instead of loading all of it. Library browse keeps responding while a folder is being imported.
- **Library refresh:** Each refresh stage saves its work when it finishes, so favorite, tag, and playback changes made during a long refresh are kept, and stopping the server keeps the work already done. Thumbnails that still match their file are reused, and refresh no longer deletes thumbnails to stay under a count or size limit.
- **Library export and import:** Export saves a copy of the library to a folder you choose. Import replaces the library after you confirm the server is stopped, can remap source folders, and puts the previous library back if it fails. Run a refresh after import to rebuild thumbnails.
- **Library browse (desktop and WebUI):** The desktop library grid and the WebUI library overlay load the library a page at a time from the server, and desktop startup no longer loads the whole library. Favorite, blacklist, playback, and tag changes update the loaded tiles without jumping back to the top. The WebUI overlay keeps its page and scroll position when closed and reopened.
- **Tag save:** Desktop and WebUI close the tag editor as soon as you save and show the new tags right away. A failed save puts the previous tags back. Renaming or deleting a tag also updates the filter you have applied, including a saved preset.
- **Preset list:** Choosing **None** restores the default filter and stays on **None** until the filter changes, including when a saved preset has that same filter. A filter that matches neither a saved preset nor the default shows a starred name (`YouTube*` or `None*`) in the list and in the filter dialog heading. Desktop keeps that base across restart, and an explicit **None** stays on **None** across restart.
- **GitHub Releases mirror:** Stable tags attach Windows `Setup.exe` and Linux `.AppImage` only. Velopack update packages and feed JSON stay on Backblaze B2.

### Deprecated

- **`library.json` library files:** A leftover `library.json` is still migrated once when `library.db` is missing. `library.json` library support is planned for removal in v0.14.0.

### Removed

- **Library zip export and import:** Export and import no longer use a zip. A `library.json` archive is not a library import. Startup still migrates a leftover `library.json` when `library.db` is missing.
- **Tag catalog sync routes:** `POST /api/tag-editor/sync-catalog` and `POST /api/tag-editor/sync-item-tags` are removed. No desktop or WebUI release used them.
- **Windows portable ZIP:** Velopack pack no longer generates `*-Portable.zip`. Windows shipping path is per-user `Setup.exe` only.

### Fixed

- **OR tag filters:** The desktop filter summary says "any" when categories are combined with OR, instead of always "all". Desktop and WebUI presets with the same filter now match in both apps, including presets saved before this release. The desktop filter dialog marks a preset as changed only when its filter really differs, and a changed preset can be updated whenever it shows the `*`.
- **Tag order:** Desktop and WebUI list tags and categories in the same order in the tag editor, the filter Tags tab, and the auto-tag results. The desktop current-file tags use that order too. A tag that starts with `_` comes before letters in both apps, where desktop used to list it after Z.
- **Library import paths:** Remapping a source rejects a file that would land outside the folder you picked, including a sibling folder whose name starts with that folder's name.
- **Desktop — folder import:** Importing a large folder no longer fails after 8 seconds. The desktop waits for the scan to finish, then shows how many files were imported or updated and starts refresh.
- **Desktop — current file stats:** The current-file section updates when that file starts. A playback event that arrives first no longer leaves the previous file's stats on screen.
- **WebUI — Firefox:** Reloading the page stays usable. The installable service worker proxies document loads only, so API calls and the event stream go straight to the server.
- **Refresh shutdown:** Stopping the server cancels a library refresh that is still running. That stop is not recorded as a failure or a completed refresh, and a forced duration or loudness rescan stays pending.

---

## [0.12.0] — Stay Current (2026-08-25)

### Added

- **Linux — AppImage application menu:** Velopack AppImages for the server and desktop client register in the application menu on launch and keep the shortcut pointed at the current AppImage if you move it; no installer or `--install` step.
- **In-app updates (server and desktop):** Velopack-installed builds check a Backblaze B2 feed (stable or preview/dev via the dev-channel toggle) and expose check → download → apply. Background polling is check-only; download and apply never run without confirmation, and the app never restarts for an update without asking. Operator UI shows the running build version and the update actions; desktop exposes the same flow in Settings. Toggling the dev channel still triggers an immediate check.
- **Release pipeline — Velopack on B2:** Tag and manual `release.yml` packs ServerApp and DesktopApp, publishes dev/stable update feeds to Backblaze B2, and mirrors stable builds to GitHub Releases.
- **WebUI — library overlay:** Full-screen library browser (browse icon, left of Filter) fetches `GET /api/library/projection` on open, browses in memory with desktop-parity filter/search/sort, renders a virtualized justified thumbnail grid, live-syncs via SSE while open, and plays a tile through `POST /api/play/{itemId}` (overlay closes; no duplicate client `record-playback`). Escape closes; tiles are keyboard-activatable; light/dark and narrow-width toolbar wrap are signed off.
- **Desktop — library grid:** Multi-select, bulk context menu, **Date added** sort (`lastWriteTimeUtc`), and API-only thumbnails from projection metadata plus `GET /api/thumbnail/{itemId}`.
- **Server — direct item play:** `POST /api/play/{itemId}` returns `RandomResponse`, records playback, and emits `playbackRecorded`; OpenAPI documents error `code` values. Shared playable-extension allowlist; library playback projection honors per-source `isEnabled`.
- **Server — projection thumbnail metadata:** `GET /api/library/projection` adds `hasThumbnail`, `thumbnailWidth`, and `thumbnailHeight` from the thumbnail index (not persisted in `library.json`). Shared `LibraryGridLayout` justified-row algorithm with tests.

### Changed

- **Packaging and installation:** Single Velopack path on Windows and Linux. Update feeds are published on B2; ServerApp and the desktop client apply in-app updates when installed via Velopack. Windows release builds install FFmpeg from the latest GitHub-hosted BtbN line into the server package and bundle desktop LibVLC from NuGet publish output; Windows desktop ships one LibVLC tree under `runtimes/win-x64/native/libvlc/`; Linux desktop packages no longer carry unused Windows LibVLC (playback still uses system LibVLC on Linux).
- **Release tooling — version source and staging:** Repo-root `.version` is the canonical release version (v-prefixed semver2). `set-release-version.ps1` reads or writes `.version` and fans out bare semver to csproj, OpenAPI, and test fixtures. WebUI static asset staging and Windows native dependency staging moved to `stage-webui-assets.ps1` and `stage-native-deps.ps1`.
- **Desktop — click-to-play and Force API media:** Grid activation calls `POST /api/play/{itemId}` and starts the returned `RandomResponse` in LibVLC without a duplicate client `record-playback`. Root-relative `/api/media/...` URLs resolve against the core base URL on Linux (including photo display), instead of being treated as `file://` paths.
- **Desktop — API-authoritative filter, random, and presets:** Library panel filters use the server-backed projection; random playback stays on `/api/random` with shuffle/spread keyed by client plus session; active preset labels resolve through `/api/presets/match`. Local `FilterService` / `FilterSetBuilder`, `RandomSelectionEngine`, and preset JSON comparison fallback are gone.
- **Library grid polish:** WebUI and desktop tile hover opacity is **0.79**. Both skip grid re-sort on `playbackRecorded` when sort is **Duration**. WebUI justified rows pack to the full overlay scrollport (no desktop 8px right gutter).
- **WebUI playback stats:** POST `/api/record-playback` when playback starts so weighted randomization sees updated play counts.
- **Desktop thin-client cleanup:** Loudness baseline aggregation moved into `LoudnessNormalizationService`; unused local fingerprint/history, source-stat, global-stat, and duration/loudness scan wrappers removed; `LibraryItemViewModel` holds thumbnail/UI binding while `LibraryItem` stays a serializable projection model.

### Removed

- **Legacy installers and packages:** Windows Inno Setup installers and portable ZIP packages; Linux portable tarballs and the legacy AppImage build/`--install` flow (Velopack AppImages register in the application menu on launch).
- **Desktop library list view:** List rendering, the grid/list toggle, and `LibraryGridViewEnabled` settings persistence. A leftover `libraryGridViewEnabled` value in desktop settings is ignored if still present.

### Fixed

- **WebUI light theme (tag editor / filter Tags):** Chip labels and in-chip icons stay white on colored chips; shell icons use dark glyphs in light theme. Pending or selected chip actions still use Huggins Orange on the plus/minus (and filter include/exclude) toggles.
- **Desktop tag editor parity:** Pending add/remove actions in `ItemTagsDialog` tint the selected plus/minus glyph in Huggins Orange.
- **WebUI `/api/random`:** SmartShuffle and SpreadMode are session-scoped so multiple tabs with the same stored client id no longer share one shuffle bag; weighted modes see recent plays because the browser records playback to the library index.
- **Desktop preset auto-detection:** Active preset label follows server-side `/api/presets/match` instead of local serialized `FilterState` equality.
- **Desktop — favorite/blacklist toggles:** Programmatic sync during playback no longer fires toggle change handlers (spurious add/remove status and unintended API writes).
- **Server — LAN hostname discovery on Linux:** The server no longer publishes conflicting network records that could rename the machine; discovery is limited to ordinary home-network addresses (not VPN/tunnel interfaces), with an **Advertise on local network (mDNS)** setting to turn hostname discovery off while still allowing LAN access.
- **Linux — desktop LibVLC and first run:** Loads system LibVLC via `libvlc.so.5` (`libvlc.so` fallback), so a standard VLC install is enough. Missing LibVLC shows a distro-specific install dialog instead of a silent exit; AppImage menu registration installs icons before writing the `.desktop` entry. Install-command copy now lists only verified minimal packages, not the full VLC metapackage on split distros.
- **Updates — empty channel and status contract:** A missing `releases.{channel}.json` (HTTP 404) reports **No releases available on this channel**. OpenAPI `ServerUpdatePhase` includes `noReleases` and `checkFailed`.
- **Server — update channel preference:** Omitting `devChannelEnabled` on a control-settings POST no longer silently resets the persisted preference to stable.
- **Desktop — import source names:** Importing a folder names the source after the folder even when the picker path ends with a slash; the same folder with or without a trailing slash is one source. Blank stored names show the folder name in source lists without rewriting `library.json`. Trailing separators are not collapsed through a Windows drive root (`D:\` stays `D:\`).
- **Verification / smoke scripts:** Development verify and packaged-server smoke isolate application data so they do not read or write the developer’s real settings tree, and they stop the server process they started before deleting that temp config (including on failure and interrupt).

---

## [0.11.0] — Cross-Platform Unlocked (2026-04-20)

### Added

- **Library Export / Import:** Cross-platform library migration via zip archive (library, settings, presets, optional thumbnails and backups). Supports per-source path remapping or skip, overwrite confirmation, and automatic resync from core after import. Handles path differences between Windows and Linux hosts.
- **WebUI – Filter Media overlay:** Full-screen filter dialog (General / Tags / Presets) with authoritative `filterState`, preset catalog management, per-category tag collapse toggles (persisted per session), and a **None** quick-preset shortcut in the header.
- **WebUI – Auto Tag tab:** Scan and apply auto-tags via API (`POST /api/autotag/scan` and `POST /api/autotag/apply`); scope can be limited to enabled sources. Integrated into the tag overlay alongside **Edit Tags**, with shared Save/Discard UX and in-flight scan feedback.
- **WebUI – PWA support:** `manifest.webmanifest`, iOS home-screen meta tags, build-synced icon assets (`icon-192.png`, `icon-512.png`, `apple-touch-icon.png`), and root `sw.js` (minimal service worker with network-only `fetch`, registered in secure contexts so Chromium meets installability and **Install app** can open in `standalone` on Android Chrome; `ReelRoulette.ServerApp` serves `sw.js` with `Cache-Control: no-store`). `npm run sync:icon` resizes shared source icons using `sharp`. Enables Add-to-Home-Screen / Install on iOS and Android when hosted over HTTPS.
- **Linux packaging:** Full Linux distribution support — portable tarballs, AppImages (with `--help` prereqs and `--install` for user-local `.desktop` + icons), GitHub install script (`install-linux-from-github.sh`), and local post-build install script (`install-linux-local.sh`). AppImage and portable paths use stable naming (`ReelRoulette-{Server|Desktop}-linux-x64`).
- **Linux CI:** GitHub Actions workflow (`package-linux.yml`) for portable + AppImage packaging on `ubuntu-latest`, with headless packaged-server smoke tests and tag-triggered GitHub Release uploads.
- **Linux startup launch:** XDG autostart for `ReelRoulette.ServerApp` with immediate apply via tray and Operator. `ServerApp` uses `ContentRootPath = AppContext.BaseDirectory` so `appsettings.json` and `wwwroot` resolve when a session manager starts with a non-app working directory; autostart `.desktop` entries include `Path=` alongside `Exec=`; AppImage installs record stable paths via `$APPIMAGE` instead of a temporary `/tmp/.mount_*` location. **AppImage:** copy the server AppImage to the folder where you want to keep it, run it from that folder, then turn on **Launch at startup** in the tray (toggle off and on once if you already enabled autostart during a pre-release build so `~/.config/autostart/` picks up the latest entry).
- **Windows native dependency automation:** `fetch-native-deps.ps1` downloads and SHA-256 verifies FFmpeg/ffprobe (gyan.dev) and LibVLC (NuGet cache or VideoLAN mirror) into `runtimes/win-x64/native/`, invoked automatically during Windows packaging when artifacts are missing.
- **Server fingerprint scan stage:** Full-file SHA-256 hashing for library items that are Pending, Failed, Stale, or missing a fingerprint. Max parallelism is configurable from Settings (default 4, range 1–16).
- **Force Rescan settings:** One-shot **Force Rescan (Loudness)** and **Force Rescan (Duration)** actions in desktop Settings.
- **Windows startup launch:** `ReelRoulette.ServerApp` supports `HKCU` run-on-login registration, with tray and Operator toggles for immediate apply.
- **Installer:** Desktop shortcut task options added to both server and desktop installers, default-checked.
- **Material Symbols icon font:** Shared `MaterialSymbolsOutlined.var.ttf` foundation for desktop, with grid-tile favorite/blacklist overlays.
- **Constrained-environment builds:** `Directory.Build.props` enables `AllowMissingPrunePackageData=true` so repo-local restores succeed in environments where optional prune metadata is unavailable.

### Changed

- **Upgrade to .NET 10** (`net10.0` / `net10.0-windows`) across the solution, CI, and all run/verify/packaging scripts.
- **Dependency updates:** Avalonia 12.0.0, SkiaSharp 3.119.2, LibVLCSharp.Avalonia 3.9.7, VideoLAN.LibVLC.Windows 3.0.23, xunit 2.9.3, xunit.runner.visualstudio 3.1.5, Microsoft.NET.Test.Sdk 18.4.0; explicit Tmds.DBus.Protocol 0.92.0 to resolve NU1903/GHSA-xrw6-gwf8-vvr9. Avalonia.Diagnostics removed (not published for 12.x).
- **ServerApp tray:** Migrated from Windows-only WinForms/`NotifyIcon` to a cross-platform Avalonia tray with headless fallback when tray is unavailable.
- **Server-authoritative library:** Removed `LibraryService` from desktop; all persistence-first mutation (favorites, blacklist, tags/categories, playback stats, refresh triggers, library remove) now routes through core API + SSE reconciliation. Library stats moved to `/api/library/stats`.
- **Backup ownership split:** Server manages `library.json` / `core-settings.json` backups with no-churn gap policy and retention trimming. Desktop backup scope is `desktop-settings.json` only. Timestamped filenames use local wall time + filesystem-safe UTC offset token consistently.
- **Desktop Material Symbols migration:** Shared no-box controls, standardized glyph sizing, checked-state tint, transport layout cleanup, and `ItemTagsDialog` parity (icon-only footer actions, rounded category bars, responsive chip wrapping, session-scoped collapse state).
- **WebUI Material Symbols migration:** Overlay and tag-editor controls migrated; explicit `play_arrow`/`pause` glyph swapping; local font sync from shared assets. Tag-editor styling aligned with desktop (dark rounded inputs, category header bars, shared color tokens, consistent shadows).
- **Duplicate review UX:** Per-item thumbnail previews in review order; per-group handling (Keep All or per-item keep selection); delete confirmation summarizes groups/files before applying; keep-selection labels include filename, plays, tags, favorite, and blacklisted fields.
- **Library panel performance:** Keyed diff patching, exact logical row virtualization, anchor/inset restore with drag-aware coalescing, viewport-driven grid width with 8px right gutter, debounced splitter reflow, and forced visible-row refresh on layout changes.
- **Core refresh status:** Unified single-line summary — `Core refresh complete | Source | Fingerprint | Duration | Loudness | Thumbnails` — on both desktop and WebUI, with compact stage tokens and zero-suppression for non-notable counts.
- **WebUI layout and shell:** Filter dialog fully responsive at large widths; top bar is responsive at narrow widths with proper row stacking under 600px; pairing strip hidden until a 401 is returned; light/dark theme driven by `prefers-color-scheme`; overlay corners and transport use control-only drop shadows.
- **Auto Tag scope:** With **Scan full library** off, scan covers all items from enabled sources only (not narrowed by active filter or tag state).
- **Filter UX:** Removed `Respect filters`; active filter state applies consistently when present.
- **Desktop settings cleanup:** Removed legacy auto-refresh-only-when-idle / idle-threshold state and orphaned client-side auto-refresh timer (refresh scheduling is server-owned).
- **Windows packaging:** LibVLC staged only (no bundled `ffprobe.exe`); dead local ffprobe duration path removed from desktop.
- **`set-release-version.ps1` / `full-release.ps1`:** Now updates desktop `<Version>`, runs `generate:contracts`, and runs build/test/WebUI/deploy-smoke verify by default; opt-out flags available. `full-release.ps1` forwards all `-No*` switches.
- **Scripts and tooling:** All `tools/scripts/` files marked executable in Git (`100755`); `runtimes/` gitignored and previously committed LibVLC trees removed from version control; GitHub Actions updated to `actions/setup-node@v5`.
- **Docs:** `README.md` expanded with end-user install paths (Windows, Linux), Tailscale HTTPS/PWA guidance, packaging section restructured into Linux/Windows/General subsections, and Prerequisites updated. `docs/dev-setup.md`, `docs/architecture.md`, and `CONTEXT.md` aligned throughout.
- **Naming:** Desktop client directory renamed to `src/clients/desktop/ReelRoulette.DesktopApp/`; `windows`→`desktop` naming throughout identifiers (OS references remain `Windows`).

### Fixed

- **WebUI fullscreen:** Shared fullscreen stage keeps overlays (tag editor, filter dialog) usable under the Fullscreen API. iOS WebKit uses fixed pseudo-fullscreen instead (native video chrome does not replace custom controls or swallow swipe gestures); Escape exits pseudo-fullscreen.
- **Library `relativePath` computation:** Switched from `Uri.MakeRelativeUri` to `Path.GetRelativePath`, eliminating incorrect leading `..` segments on Windows and Linux. Import remapping repairs legacy `..`-prefixed relatives from Windows exports on Linux hosts; `CombineRootAndRelative` normalizes foreign separators and strips stray drive-letter prefixes on Unix.
- **Desktop file/folder pickers:** Resolve local paths via `StorageProviderExtensions.TryGetLocalPath` before falling back to `IStorageItem.Path.LocalPath`, fixing empty remap labels and broken import/export paths on Linux AppImage when xdg-desktop-portal omits `LocalPath`.
- **Linux install scripts:** Stable AppImage renames now handle version strings with extra hyphens (e.g. `0.11.0-dev`).
- **Server refresh pipeline:** Fixed failures when legacy `library.json` stores enum fields (`mediaType`, `fingerprintStatus`) as strings.
- **Desktop crash:** Fixed crash when core library projection sends string enum values; deserialization now accepts both string and integer enum forms.
- **Desktop grid thumbnails:** Thumbnails now hydrate for visible tiles after generation completes and as the visible grid window changes, without requiring a restart.
- **Dynamic-filter refresh:** Added targeted panel refresh triggers for playback/stat and metadata-related filter changes (e.g. `OnlyNeverPlayed`).
- **Edit-tag category display:** Newly created categories now resolve to human-readable names instead of fallback GUID text.
- **WebUI pairing strip:** Token field and Pair button now use consistent theme CSS variables and corner radius; hidden until a 401 is returned (not merely when `pairToken` is absent from runtime config).
- **Windows tray stability:** `NativeMenuItem` state updates now dispatched on `Dispatcher.UIThread` after async server/registry work.
- **Desktop video embed (Avalonia 12 / LibVLCSharp):** Video again renders inside `MainWindow` `VideoView` instead of a separate native VLC window — `LibVLC` uses `--intf dummy`, and `MediaPlayer` is re-attached to `VideoView` after the native control exists (including before `Play`) so `Hwnd` / `XWindow` embedding is applied.

---

## [0.10.0] — Out of the Terminal (2026-03-11)

### Added

- Add `tools/scripts/reset-checklist.ps1` to reset `docs/testing-checklist.md` metadata/checklist state using the current server app version, with default waived-item preservation and optional `-RemoveWaived` cleanup.

### Changed

- Add Windows tray-host runtime path for `ReelRoulette.ServerApp` using native `NotifyIcon` behind host-UI abstraction, while keeping non-Windows runtime headless-compatible.
- Add required tray actions (`Open Operator UI`, `Refresh Library`, `Restart Server`, `Stop Server / Exit`) wired to existing server-authoritative lifecycle/refresh paths.
- Multi-target `ReelRoulette.ServerApp` for `net9.0` (headless) and `net9.0-windows` (`WinExe` no-console path), and include shared `HI.ico` in publish output for tray icon loading.
- Update server run/package/verify script paths for explicit multi-target framework selection (`net9.0-windows` on Windows, `net9.0` otherwise) without introducing single-file publish requirements.
- Synchronize runtime/docs/checklist surfaces for Windows tray baseline verification and shared icon parity requirements.
- Align Windows tray restart/stop shutdown sequencing to marshal tray exit on the UI thread, ensuring deterministic tray teardown and single-instance tray behavior across restart cycles.
- Move desktop app runtime from `source/` to `src/clients/windows/ReelRoulette.WindowsApp/` while preserving behavior.
- Replace placeholder windows-client project files with the shipping desktop app project, source files, and assets.
- Update solution, test-project compile links, desktop packaging scripts, and release-version script to target `ReelRoulette.WindowsApp.csproj` in the new path.
- Synchronize desktop run/package path references in docs (`README.md`, `CONTEXT.md`, `docs/dev-setup.md`, `docs/architecture.md`, `docs/domain-inventory.md`).
- Update `set-release-version.ps1` to sync release command examples in `README.md` and `docs/dev-setup.md` by default, with docs opt-out via `-NoDocUpdates`.
- Remove legacy compatibility projects `ReelRoulette.Worker` and `ReelRoulette.WebHost` from the solution and repository.
- Remove the legacy `source/` desktop runtime tree after path cutover.

### Fixed

- Reduce intermittent server startup failures from port conflicts by changing the default server/web runtime port from `51234` to `45123` and documenting avoidance of ephemeral port ranges (`49152-65535`) for Web UI port choices.

---

## [0.9.0] — It Started as a Script (2026-03-09)

- **Attach Windows package artifacts to existing GitHub releases** (2026-03-09):
  - Update `package-windows.yml` with `contents: write` permission so workflow can upload release assets.
  - Add tag-release safety check (`gh release view`) before upload to enforce manual release-first workflow.
  - Upload package outputs (`artifacts/packages/**/*.zip`, `artifacts/packages/**/*.exe`) to the existing tag release via `gh release upload --clobber`.
  - Document final release flow in `README.md` and `docs/dev-setup.md` (manual release notes + automatic asset attachment).

- **Fix desktop package resolver output-stream binding in CI** (2026-03-09):
  - Prevent Chocolatey install command output from leaking into resolver return values during native dependency acquisition.
  - Normalize resolver returns to single-string paths and add array/empty-value guards before `Copy-Item -LiteralPath` operations.
  - Eliminate remaining `Cannot bind argument to parameter 'LiteralPath' because it is an empty string` failures in desktop packaging CI runs.

- **Harden desktop packaging path validation for CI edge cases** (2026-03-09):
  - Add shared non-empty/unique candidate-path filtering in desktop portable and installer packaging scripts before probe resolution loops.
  - Add explicit validation guards for resolved ffprobe and LibVLC source paths prior to copy operations to prevent empty-path argument binding failures.
  - Use `-LiteralPath` checks where applicable during native dependency and Inno candidate probing for safer CI path handling.
  - Strengthen desktop packaging behavior for partially populated CI environment variables without changing the packaging output contract.

- **Fix desktop packaging env-var path handling in CI** (2026-03-09):
  - Fix desktop native dependency resolution for CI runners where one or more Windows Program Files environment variables may be empty.
  - Update desktop portable and installer packaging scripts to guard `Join-Path` candidate creation before probing VLC install locations.
  - Harden desktop Inno `ISCC.exe` candidate probing to avoid `Join-Path` with empty Program Files base paths.
  - Prevent `Cannot bind argument to parameter 'Path' because it is an empty string` failures during native staging on GitHub Actions.

- **Stabilize desktop packaging with native dependency staging** (2026-03-09):
  - Remove hard publish-time runtime file includes from `source/ReelRoulette.csproj` so desktop publish no longer fails when large native files are absent from CI checkouts.
  - Update `package-desktop-win-portable.ps1` and `package-desktop-win-inno.ps1` to stage `ffprobe.exe` and LibVLC files into `runtimes/win-x64/native` after publish.
  - Prefer local repo runtime assets when available, and fall back to Chocolatey acquisition (`ffmpeg`, `vlc`) when packaging on clean CI/agent hosts.
  - Add post-stage validation for required desktop native payload (`ffprobe.exe`, `libvlc.dll`, `plugins`) before creating zip/installer artifacts.
  - Update packaging documentation in `README.md` and `docs/dev-setup.md` to reflect native staging behavior.

- **Stabilize Windows packaging workflow version inputs** (2026-03-09):
  - Fix Windows package workflow version handling by normalizing v-prefixed tag values (for example `v0.9.0`) to semver before invoking packaging scripts.
  - Update manual package workflow default version to `0.9.0` to avoid invalid `dotnet publish -p:Version=...` inputs.

- **Add Linux distribution roadmap and fix Linux CI thumbnail-stage test failures** (2026-03-09):
  - Add planned `M17a`-`M17e` milestones for full Linux distribution readiness covering runtime baseline, packaging, CI gates, documentation, and release sign-off for server + desktop.
  - Fix Linux test-runtime dependency gap by adding `SkiaSharp.NativeAssets.Linux.NoDependencies` to `ReelRoulette.Server`.
  - Validate thumbnail-stage regressions pass in Release test runs (`RefreshPipelineServiceTests.ThumbnailStage*`) and keep the full CI-equivalent Release test gate green.

- **Finalize release-aligned versioning/tooling and documentation cleanup** (2026-03-09):
  - Add `tools/scripts/set-release-version.ps1` to fan out one release version across OpenAPI (`info.version`), runtime `assetsVersion`, release fixtures, and server app project version metadata.
  - Add desktop version participation in the simple release flow (`-UpdateDesktopVersion`) and set desktop project version metadata for release-aligned packaging.
  - Align release version surfaces to `0.9.0` (including OpenAPI version and server `/api/version` assets version semantics).
  - Update Windows packaging scripts so `-Version` is optional and auto-derived from project metadata when omitted.
  - Update server packaging scripts to rebuild WebUI and bundle static assets (`wwwroot`) into publish/install artifacts so packaged runtime includes both WebUI and Operator surfaces.
  - Consolidate app icon usage to shared `assets/HI.ico` and apply it across server/desktop build metadata and installer presentation surfaces.
  - Add WebUI script automation to sync shared icon into `public/HI.ico` on dev/build so favicon updates remain single-source.
  - Add `tools/scripts/full-release.ps1` as an all-in-one release command that chains version fan-out, verification, and server/desktop packaging in canonical order.
  - Add desktop Windows packaging scripts for portable zip and Inno installer (`package-desktop-win-portable.ps1`, `package-desktop-win-inno.ps1`, `tools/installer/ReelRoulette.Desktop.iss`) and extend `package-windows.yml` to publish both server and desktop artifacts.
  - Add Inno Setup auto-detection in `package-serverapp-win-inno.ps1` (PATH, common install paths, registry lookups), removing the strict PATH-only requirement.
  - Consolidate domain inventory references to `docs/domain-inventory.md` and synchronize docs (`README.md`, `CONTEXT.md`, `docs/dev-setup.md`, `docs/testing-checklist.md`) with current scripts and release flow.

- **Implement M8f hardening/packaging/release-readiness operator testing suite + Windows packaging/CI gates** (2026-03-08):
  - Extend control-plane contracts/endpoints for operator testing + diagnostics (`/control/logs/server`, `/control/testing`, `/control/testing/update`, `/control/testing/reset`) and richer connected client/session/SSE identity status.
  - Add server-side testing mode/fault simulation state handling for API version mismatch, capability mismatch, API unavailable, missing media, and SSE disconnect scenarios.
  - Upgrade `/operator` UI with connected identity detail views, server log workbench (tail/filter/search/copy), and testing mode + scenario controls with reset.
  - Add Windows packaging assets for both portable self-contained zip and Inno installer (`tools/scripts/package-serverapp-win-*.ps1`, `tools/installer/ReelRoulette.ServerApp.iss`).
  - Add GitHub Actions workflows for default solution/web verification and Windows packaging artifact publishing.
  - Add regression coverage for operator testing service behavior and OpenAPI control-surface assertions.
  - Add canonical repo-wide manual testing artifact (`docs/testing-checklist.md`).
  - Apply high/medium post-matrix reliability fixes:
    - desktop compatibility gating now blocks API/capability mismatches during runtime probe/reconnect,
    - duplicate/auto-tag scan failures now surface deterministic runtime-recovery guidance instead of silent/noisy false API-required behavior,
    - desktop reconnect/resync flow now reports SSE disconnect/reconnect state and treats projection-sync failures as disconnected runtime,
    - missing-media simulation now preserves random selection and returns deterministic `404 { "error": "Media not found" }` responses on `/api/media/{idOrToken}`.
    - removed desktop locate/remove missing-file dialog handling; desktop now surfaces standard missing-media guidance and relies on server-authoritative refresh/remediation.
    - desktop playback entry points are renamed from `PlayVideo` to `PlayMedia`, and media-type detection now correctly handles API-backed photos.
    - web app module naming is normalized from `legacyApp` to `app`, and web client log source labels are now `webui`.
    - runtime helper scripts are renamed to `run-server` and `run-server-rebuild` (PowerShell and shell variants), replacing old `run-core` and publish-activate helpers.
    - WebUI and Operator UI now load app favicon via `/HI.ico`, eliminating runtime favicon 404 noise.
    - desktop reconnect guidance now preserves explicit API-version/capability mismatch reasons instead of collapsing to generic runtime-unavailable text.

- **Implement M8e WebUI/mobile thin-client contract standardization (identity/session/reconnect parity)** (2026-03-08):
  - Extend OpenAPI contract surfaces with optional `sessionId` and explicit identity/reconnect expectations for `GET /api/events`, random requests, playback-record requests, and authoritative requery payloads.
  - Regenerate WebUI OpenAPI-derived contracts and align server DTOs/composition to accept/propagate `sessionId` without adding new domain logic in `ReelRoulette.Server`.
  - Add `identity.sessionId` capability marker and enforce it in WebUI startup compatibility checks for deterministic contract/version gating.
  - Align desktop identity/session behavior by persisting stable `CoreClientId`, generating per-runtime `CoreSessionId`, propagating both on random/playback/SSE calls, and reconnecting SSE with revision replay hints.
  - Align WebUI legacy + modular seams to propagate `clientId`/`sessionId` through random, requery, and SSE reconnect paths.
  - Add regression coverage across core and web tests for session propagation, capability gating, and SSE reconnect URL/header behavior.
  - Verify end-to-end gates pass: `dotnet build`, `dotnet test`, WebUI `npm run verify`, and `tools/scripts/verify-web-deploy.ps1`.

- **Implement M8d desktop playback policy compromise (local-first playback + API fallback with deterministic manual identity routing)** (2026-03-08):
  - Add deterministic desktop playback target selection in `MainWindow`:
    - local playback when media path is readable and `ForceApiPlayback=false`,
    - API media playback (`/api/media/...`) when local access fails or `ForceApiPlayback=true`.
  - Route manual library-panel playback through stable identity resolution before playback-path selection and show explicit user guidance when mapping fails (no silent substitute/random reroute).
  - Update random playback target handling to accept API media URLs (absolute or relative) and resolve relative API media paths against configured core base URL.
  - Track playback source type (`FromPath` vs `FromLocation`) so loop-toggle media recreation and timeline navigation preserve the selected playback path semantics.
  - Add persisted desktop setting `ForceApiPlayback` (default `false`) and wire it through settings load/save + Settings dialog playback tab.
  - Add API client regression coverage ensuring random-response absolute `mediaUrl` values are preserved for playback target resolution.
  - Synchronize M8d milestone/docs/tracking artifacts (`MILESTONES.md`, `CONTEXT.md`, `README.md`, `docs/api.md`, `docs/architecture.md`, `docs/dev-setup.md`, `docs/domain-inventory.md`, `COMMIT_MESSAGE.txt`).

- **Implement M8c desktop thin-client cutover (API-first ownership + centralized logging)** (2026-03-07):
  - Remove desktop auto-start/supervision of core runtime and switch to guidance-only availability behavior.
  - Switch desktop default core endpoint to `http://localhost:51234` (`MainWindow` + `SettingsDialog` defaults/hints).
  - Add server-side reusable API surfaces for migrated desktop operations:
    - `POST /api/sources/import`
    - `POST /api/duplicates/scan`, `POST /api/duplicates/apply`
    - `POST /api/autotag/scan`, `POST /api/autotag/apply`
    - `POST /api/playback/clear-stats`
    - `POST /api/logs/client`
  - Add `LibraryOperationsService` in server for source import, duplicate scan/apply, auto-tag scan/apply, and client-log ingestion.
  - Rewire desktop UI orchestration:
    - import flow in `MainWindow`,
    - duplicate flows in `ManageSourcesDialog` + `DuplicatesDialog`,
    - auto-tag scan/apply via API in `AutoTagDialog` + `MainWindow`,
    - playback-stats clear now routed through API command path in `MainWindow` instead of local-only mutation.
  - Centralize logging to server:
    - desktop local `last.log` writes removed from dialog/app/service call sites,
    - new `ClientLogRelay` routes client log events to server API,
    - ServerApp resets centralized `last.log` on startup.
  - Extend OpenAPI contract and regenerate WebUI generated contracts for new M8c endpoints/schemas.
  - Harden API-required desktop behavior:
    - disable local `library.json` load/write paths unconditionally in desktop service layer,
    - add server-backed library projection endpoint (`GET /api/library/projection`) and hydrate desktop library/stats from API snapshot instead of local fallback,
    - remove local-to-core tag-catalog/item-tag push paths from desktop startup/tag-editor prep.
  - Harden connectivity diagnostics:
    - increase desktop version-probe timeout/retry behavior,
    - include explicit HTTP/timeout diagnostic reasons in unavailable status message.

- **Implement M8b control-plane UI + API runtime operations expansion** (2026-03-07):
  - Add control-plane API namespace under `/control/*` with status/settings/pair/restart/stop operations (`/control/status`, `GET/POST /control/settings`, `GET/POST /control/pair`, `POST /control/restart`, `POST /control/stop`).
  - Add control settings persistence and deterministic apply-result contract (`accepted`, `restartRequired`, `message`, `errors[]`) with optional admin token auth policy.
  - Add control auth/trust enforcement model for shared-listener runtime:
    - localhost control access remains available,
    - LAN control access is blocked unless runtime LAN bind is enabled,
    - control pairing uses scoped session cookies and optional token requirement.
  - Expand operator UI to responsive dark theme with runtime lifecycle controls, incoming/outgoing API telemetry feed, and connected-client visibility.
  - Add telemetry service + control status snapshot projection for API event activity and active paired-session/SSE subscriber counts.
  - Extend verification coverage:
    - OpenAPI contract + core test assertions for control endpoints/capabilities,
    - auth/settings/runtime option regressions for control policy behavior,
    - `verify-web-deploy.ps1/.sh` checks for control status/settings endpoints in the consolidated runtime smoke path.
  - Sync M8b milestone/docs/domain inventory/tracking artifacts (`MILESTONES.md`, `CONTEXT.md`, `README.md`, `docs/api.md`, `docs/architecture.md`, `docs/dev-setup.md`, `docs/domain-inventory.md`, `COMMIT_MESSAGE.txt`).
  - Follow-up runtime hardening:
    - add ServerApp-owned mDNS advertisement for LAN WebUI hostname (`{LanHostname}.local`) in the consolidated runtime path,
    - harden restart/stop single-flight behavior to avoid repeated lifecycle-trigger duplication,
    - make replacement launch deterministic under `dotnet run` by relaunching explicit entry assembly path.

- **Implement M8a server app consolidation (single process, single origin)** (2026-03-06):
  - Add `src/core/ReelRoulette.ServerApp` as the default runtime host serving API, SSE, media, WebUI static assets, dynamic `/runtime-config.json`, and operator UI (`/operator`) in one process.
  - Add explicit capability endpoint `GET /api/capabilities` plus OpenAPI contract updates (`CapabilitiesResponse`, `RestartResponse`, and `POST /control/restart`).
  - Add minimal operator control surface with runtime status/settings apply and localhost-only deterministic restart action.
  - Update core runtime scripts (`run-core.ps1`, `run-core.sh`) to launch `ReelRoulette.ServerApp` and update compatibility helper `publish-activate-run-worker.ps1` to build WebUI and run server app.
  - Repurpose `verify-web-deploy.ps1` / `verify-web-deploy.sh` into M8a single-origin smoke checks instead of WebHost manifest-switch validation.
  - Remove WebHost supervision from Worker startup path and synchronize milestone/docs/tracking artifacts for final M8a state (`MILESTONES.md`, `CONTEXT.md`, `README.md`, `docs/api.md`, `docs/architecture.md`, `docs/dev-setup.md`, `docs/domain-inventory.md`).
  - Follow-up hardening for operator/runtime behavior:
    - keep default server-app runtime port at `51234`,
    - make WebUI `enabled` semantics explicit (WebUI-only gating with `404` when disabled, API/SSE/media still available),
    - enforce two-step settings apply + restart expectations for listen/auth/WebUI changes,
    - improve operator status panel text wrapping/scroll behavior to prevent card overlap,
    - harden `verify-web-deploy.ps1` with fail-fast timeouts and startup log diagnostics so failures are actionable instead of appearing stuck.

- **Implement M7e contract compatibility guards and final M7 verification gate** (2026-03-06):
  - Add OpenAPI-driven TS contract generation for WebUI (`openapi-typescript`) with committed generated artifact (`src/types/openapi.generated.ts`).
  - Add generated-contract freshness verification (`npm run verify:contracts`) and make it part of default WebUI verify gate.
  - Extend `VersionResponse` contract with compatibility metadata (`minimumCompatibleApiVersion`, `supportedApiVersions`) and explicit `capabilities[]`.
  - Add server-side version/capability mapping defaults and web-side compatibility gating for unsupported API versions/capability sets.
  - Add compatibility regression coverage in WebUI (`authBootstrap` capability/version checks) and core tests (`ServerContractTests` contract/OpenAPI invariants).
  - Add M7e manual verification checklist artifact (`m7e-final-verification-checklist.md`) and update milestone/docs context for final M7 sign-off.

- **Implement M7d controlled cutover, legacy WebRemote retirement, and worker-owned web runtime** (2026-03-06):
  - Migrate the legacy WebRemote UX into `ReelRoulette.WebUI` with parity for player controls, touch gestures, refresh-status projection, and tag-editor workflows.
  - Remove legacy embedded WebRemote runtime/resources (`source/WebRemote/*`) and desktop bridge contracts after gate approvals.
  - Shift web runtime ownership to core/server + worker flows:
    - add `CoreSettingsService` for core-owned runtime settings persistence,
    - add worker-hosted `WebUiHostSupervisorService` (WebHost process lifecycle),
    - add worker-hosted `WebUiMdnsService` (`*.local` discoverability).
  - Add dynamic CORS origin registration (`DynamicCorsOriginRegistry`) and host-aware `runtime-config.json` rewriting in `ReelRoulette.WebHost` to support localhost/LAN hostname/LAN-IP clients.
  - Canonicalize server-owned preset/random/filter behavior for desktop + WebUI parity (`/api/presets`, `/api/presets/match`, `/api/random` filter-state-first semantics), and remove legacy filter-session runtime paths.
  - Split desktop/client-local vs core-owned setting boundaries, remove temporary migration compatibility flags/services completed during cutover, and align docs/checklists to final M7d end-state.
  - Defer post-cutover runtime stabilization issues (settings reopen lockout, LAN apply edge consistency, orphaned host cleanup hardening) to `M8b`.

- **Implement M7c zero-restart web deployment, caching, and rollback** (2026-03-05):
  - Add independent static web host project (`ReelRoulette.WebHost`) that serves immutable versioned web artifacts selected by atomic `active-manifest.json` pointer.
  - Add deployment orchestration scripts for publish/activate/rollback across PowerShell and Bash (`publish-web.*`, `activate-web-version.*`, `rollback-web-version.*`).
  - Enforce split cache policy in the web host (`index.html` + runtime config as `no-store`; fingerprinted assets as long-lived `immutable`).
  - Add cross-platform deployment smoke verification scripts (`verify-web-deploy.ps1`, `verify-web-deploy.sh`) covering active version switch, cache headers, and rollback without host restart.
  - Update milestone/context/docs/domain inventory artifacts for final M7c state (`MILESTONES.md`, `CONTEXT.md`, `README.md`, `docs/api.md`, `docs/architecture.md`, `docs/dev-setup.md`, `docs/domain-inventory.md`).

- **Implement M7b direct web-to-core auth/session and SSE reliability** (2026-03-05):
  - Add direct WebUI auth bootstrap flow that pairs via `/api/pair`, verifies API authorization, and uses credentialed requests for ongoing API/SSE access.
  - Introduce server-side session-id cookie auth semantics (HTTP-only cookie storing generated session id, configurable same-site/secure/session duration policy).
  - Add explicit runtime-configurable CORS policy controls (`EnableCors`, `CorsAllowedOrigins`, `CorsAllowCredentials`) and browser-preflight-safe auth middleware behavior.
  - Extend `/api/events` reconnect handling with `lastEventId` query fallback and replay/live dedupe guard based on delivered revision tracking.
  - Add WebUI SSE reconnect/watchdog/lifecycle reconnect flow with direct `refreshStatusChanged` status-line projection and `resyncRequired` authoritative requery fallback (`/api/library-states` + `/api/refresh/status`).
  - Add regression coverage for server auth middleware/session-cookie behavior, cookie/CORS policy normalization matrix, and WebUI auth/event helper modules (including `resyncRequired` requery handling).
  - Update OpenAPI/docs/milestone inventory artifacts for final M7b state (`README`, `CONTEXT`, `docs/api.md`, `docs/dev-setup.md`, `docs/architecture.md`, `docs/domain-inventory.md`, `MILESTONES.md`).

- **Implement M7a independent web client foundation and runtime endpoint bootstrap** (2026-03-05):
  - Replace `src/clients/web/ReelRoulette.WebUI` placeholder-only state with a canonical Vite + TypeScript web client project (real app bootstrap, styling, and runtime-config-aware startup flow).
  - Add runtime endpoint config contract loading (`window.__REEL_ROULETTE_RUNTIME_CONFIG` fallback to `/runtime-config.json`) with strict URL validation and startup error surfacing for invalid/missing config.
  - Add web runtime-config schema regression tests and build-output validation gate (`npm run verify`) covering typecheck, tests, production build, and artifact assertions.
  - Add cross-platform helper scripts for repeatable web verification from repo root (`tools/scripts/verify-web.ps1`, `tools/scripts/verify-web.sh`).
  - Verify project health with automated gates (`npm run verify`, `dotnet build ReelRoulette.sln`, `dotnet test ReelRoulette.sln`) plus web dev bootstrap smoke (`npm run dev` startup).
  - Mark M7a complete in `MILESTONES.md` and synchronize milestone-state docs (`README.md`, `CONTEXT.md`, `docs/api.md`, `docs/architecture.md`, `docs/dev-setup.md`, `docs/domain-inventory.md`).

- **Implement M6b unified refresh pipeline and desktop grid/thumbnail API flow** (2026-03-01):
  - Add M6b contract surface to OpenAPI and server contracts for refresh start/status/settings plus thumbnail retrieval.
  - Implement `RefreshPipelineService` as core-owned execution owner for sequential refresh stages (source refresh, duration scan, loudness scan for new/unscanned items, thumbnail generation).
  - Add overlap guard semantics (`already running` / `409`), run status snapshots, SSE `refreshStatusChanged` publication, and core settings persistence/defaults (enabled, 15-minute interval).
  - Wire refresh and thumbnail routes into shared server host composition and register runtime options in both server and worker hosts.
  - Extend desktop core API client with typed refresh settings/status/start methods and DTOs.
  - Migrate desktop Manage Sources refresh action to API-only core refresh start path; refresh can continue after dialog close.
  - Remove standalone desktop library menu actions for `Scan Durations` and `Scan Loudness` after pipeline integration.
  - Add desktop list/grid library view toggle persistence (`🖼️`) and justified responsive grid composition with aspect-ratio-preserving variable-size thumbnails.
  - Move thumbnail artifact storage to `%LOCALAPPDATA%\\ReelRoulette\\thumbnails\\{itemId}.jpg`, persist per-item thumbnail index metadata (`revision`, `width`, `height`, `generatedUtc`), and backfill legacy index entries.
  - Add 500ms refresh-status projection throttling for thumbnail stage updates to reduce SSE/UI churn on large libraries.
  - Add M6b regression coverage for refresh overlap rejection, stage sequencing, loudness scan semantics, thumbnail invalidation/regeneration/metadata backfill behavior, and refresh API client request/response shapes.
  - Keep direct web-to-core refresh-status SSE parity scoped to M7 web/desktop decoupling; M6b finalizes desktop projection + core status contracts.
  - Mark M6b milestone as complete and normalize docs to the final projection scope (desktop in M6b; direct web-to-core parity in M7).
  - Update M6b documentation (`README`, `docs/api.md`, `docs/architecture.md`, `docs/dev-setup.md`, `docs/domain-inventory.md`, `MILESTONES.md`) to reflect final-state contracts and behavior.

- **Implement M6a API-first tag editing parity (desktop + web)** (2026-03-01):
  - Add batch-ready tag editor contract surface (`/api/tag-editor/*`) to OpenAPI and server endpoint composition for item-tag deltas plus tag/category CRUD flows.
  - Extend server state with tag catalog/item-tag projection methods and publish revisioned `itemTagsChanged` / `tagCatalogChanged` SSE events.
  - Extend desktop `CoreServerApiClient` with typed tag-editor commands/queries and add desktop SSE projection handling for new tag events.
  - Migrate desktop tag dialog orchestration (`ItemTagsDialog` and main-window bulk tag handlers) to API-first mutation paths via `ITagMutationClient`, then remove legacy `ManageTagsDialog` source and redundant Library menu entry.
  - Extend legacy web-remote API services/endpoints with tag-editor routes and add a full-screen web tag editor UI (including playback/photo-autoplay pause/resume behavior while editing).
  - Add desktop-to-core catalog hydration (`POST /api/tag-editor/sync-catalog`) and startup/connect sync behavior to prevent sparse tag catalogs from regressing dialog/editor category mappings.
  - Rework web tag editor interactions to a touch-first combined layout with collapsible category sections, inline category move/delete controls, staged tag/category actions applied in one batch on `Apply`, desktop-like chip corner radius, and desktop-style button hover/press/toggle feedback.
  - Keep chip background colors tied to current item state (`all/some/none`) while pending add/remove intent is shown on `+/-` toggle buttons (orange selected state before apply).
  - Extend web tag edit flow to support both rename and reassignment to an existing category via dropdown.
  - Ensure web tag editor shows a single `Uncategorized` bucket only when uncategorized tags exist and renders current-item tag-state highlighting from synchronized item-tag snapshots.
  - Normalize migrated tag flows to canonical `uncategorized` category semantics: deleting a category reassigns its tags to `uncategorized` (fixed ID), and `Uncategorized` is always available in category dropdowns while remaining hidden in category lists when empty.
  - Align desktop `ItemTagsDialog` control layout with the combined editor pattern: top controls (`➕ Category`, `🔄`, `❌`), bottom action row (`category`, `tag name`, `➕ Tag`, `✅️`), and chip control order `➕`, `➖`, `✏️`, `🗑` with shared icon button styles.
  - Align web editor control labels to icon-only `🔄` (refresh), `✅️` (apply), and `❌` (close) for consistent cross-client affordances.
  - Add desktop inline category header controls (`↑`, `↓`, `🗑`) with shared square icon button styling and keep web footer controls in a single-row small-screen layout with flexible tag-name input.
  - Update desktop `ItemTagsDialog` category delete/reorder semantics to match staged-apply behavior: delete warns on click, category UI updates locally (including uncategorized projection), and backend mutations occur only on `Apply` while `Close` discards staged category changes.
  - Make desktop `ItemTagsDialog` API-model-first at open/refresh, support no-selection open (disabling `+/-` item-assignment toggles in that mode), and use it as the primary desktop tag-management entry path.
  - Add category inline `edit` control in both desktop and web (`up`, `down`, `edit`, `delete` order), prevent duplicate category names, and normalize web uncategorized grouping to avoid duplicate `Uncategorized` sections.
  - Isolate desktop tag-editor staged state from shared live library objects so category/tag staging no longer leaks into persisted library state before `Apply`.
  - Add M6a regression coverage for tag API request shapes and server-side tag mutation/event behavior.
  - Update M6a docs/artifacts (`README`, `docs/api.md`, `docs/architecture.md`, `docs/dev-setup.md`, `docs/domain-inventory.md`).

- **Implement M5 desktop API-client state migration flow** (2026-03-01):
  - Add a desktop `CoreServerApiClient` layer for worker/server query-command calls plus SSE event consumption.
  - Migrate desktop favorite/blacklist/playback/random command flow to API-first behavior and remove local state-mutation fallback for migrated paths.
  - Add desktop SSE projection handling for `itemStateChanged` and `playbackRecorded` updates to keep UI state synchronized with out-of-process changes.
  - Harden desktop SSE reliability with a dedicated long-lived SSE client, reconnect loop behavior, and case-insensitive payload projection to prevent dropped updates.
  - Add filter/preset session sync endpoint contract (`GET/POST /api/filter-session`) and server state support for filter-session projection snapshots.
  - Contain legacy web-remote mutation path by routing through the same desktop API-delegated mutation helpers.
  - Enforce backend favorite/blacklist mutual exclusion so server projections cannot persist both flags as true for the same item.
  - Switch desktop lifecycle UX to automatic core runtime startup on launch probe failure (remove manual Start/Auto-start menu actions).
  - Update OpenAPI/docs/README to reflect M5 API surface and desktop API-client + SSE synchronization behavior.

- **Implement M4 worker runtime, pairing/auth primitive, and desktop core lifecycle UX** (2026-03-01):
  - Refactor `ReelRoulette.Server` startup into shared endpoint composition so both server and worker hosts use the same API/SSE/auth mapping.
  - Convert `ReelRoulette.Worker` from scaffold placeholder into a real console-first host with lifecycle logging and graceful shutdown wiring.
  - Add pairing/auth primitive on the core server seam (`/api/pair` GET/POST, cookie/token auth middleware, optional localhost trust, and auth-required behavior for non-pair endpoints).
  - Add desktop lifecycle UX for headless core runtime (`View > Start Core Runtime`, optional auto-start, probe-driven status messaging).
  - Replace `tools/scripts/run-core.ps1` and `tools/scripts/run-core.sh` placeholders with functional worker launch scripts and runtime configuration flags.
  - Expand OpenAPI/docs/README for M4 runtime/auth behavior and explicitly document server-thin guardrails for future milestones.

- **Finalize M3 reconnect/resync contract and runtime behavior** (2026-03-01):
  - Add `POST /api/library-states` to `ReelRoulette.Server` and OpenAPI for authoritative item-state re-fetch during reconnect recovery.
  - Add SSE reconnect handling in `ReelRoulette.Server` for `Last-Event-ID` replay and emit `resyncRequired` when revision gaps exceed replay retention.
  - Extend server state service with bounded replay history and revision-aware library state projections.
  - Extend verification checks with replay/state-resync coverage in both xUnit contract tests and system-check harness.
  - Update M3 documentation (`docs/api.md`, `docs/architecture.md`, `docs/dev-setup.md`, `docs/domain-inventory.md`, `README.md`) to reflect final reconnect semantics.

- **Implement M3 contract-first server seam and initial API boundary proof** (2026-03-01):
  - Expand `shared/api/openapi.yaml` from health-only to initial M3 query/command endpoints and typed SSE envelope schema (`revision`, `eventType`, `timestamp`, `payload`).
  - Add typed server contract models and mapping helpers under `src/core/ReelRoulette.Server/Contracts`.
  - Implement thin `ReelRoulette.Server` endpoint handlers for `version`, `presets`, `random`, `favorite`, `blacklist`, `record-playback`, and SSE events.
  - Add in-memory server state/event service with revisioned envelope publishing for SSE streaming.
  - Add desktop local HTTP probe for `/api/version` to prove one local HTTP state/query integration seam.
  - Extend verification coverage with server contract/revision tests and system-check harness revision sanity checks.
  - Update API/architecture docs to reflect M3 contract-first server boundary.

- **Implement M2 storage/state service layer and hybrid verification foundation** (2026-03-01):
  - Add core storage abstractions and JSON-backed atomic storage services (`IAtomicUpdateStorageService`, `JsonFileStorageService`, and typed `LibraryIndexStorageService`/`SettingsStorageService` wrappers).
  - Add core runtime state services for randomization scope state, filter session snapshots, and playback session primitives.
  - Refactor desktop persistence paths to use core storage adapters in `LibraryService`, `MainWindow` settings flows, and `FilterStateService` while keeping existing JSON schema compatibility.
  - Wire web client session randomization state to the new core randomization state service.
  - Add shared reusable verification entrypoint `CoreVerification.RunAll()` for randomization/filter/tag/DTO contract checks.
  - Convert `ReelRoulette.Core.Tests` to framework-based `dotnet test` structure and add xUnit verification test coverage.
  - Add `ReelRoulette.Core.SystemChecks` console harness that reuses shared verification logic and supports verbose system-check output.
  - Update architecture and development setup docs with M2 storage/state layering and verification workflow guidance.

- **Kick off M0/M1 migration foundation and core extraction** (2026-03-01):
  - Add migration solution scaffold and target folders/projects: `ReelRoulette.Core`, `ReelRoulette.Server`, `ReelRoulette.Worker`, `ReelRoulette.WindowsApp` (placeholder), `ReelRoulette.WebUI` (placeholder), plus `shared/api/openapi.yaml`.
  - Add baseline migration docs for architecture, API, setup, and M1 domain inventory.
  - Extract pure randomization, filtering, tag mutation, and fingerprint helper logic into `src/core/ReelRoulette.Core`.
  - Convert desktop `FilterService`, `RandomSelectionEngine`, `FileFingerprintService`, and `LibraryService` tag/duplicate flows into adapters that route to core services.
  - Add `ReelRoulette.Core.Tests` lightweight unit test harness covering randomization, filter set building, and tag mutation behavior.

- **Stabilize autoplay media handoff and tighten privacy-safe diagnostics** (2026-03-01):
  - Fix end-of-video autoplay hangs by guarding duplicate `EndReached` handling and avoiding synchronous `MediaPlayer.Stop()` during end-triggered transitions before prior media disposal.
  - Improve playback-transition diagnostics with explicit stop/dispose logging around prior-media teardown.
  - Fix filter-apply settings persistence to save on the UI thread so `SaveSettingsInternal` does not read UI-owned values from background threads.
  - Strengthen log sanitization by redacting multiline `Tags:` payloads and preset names/fields (quoted preset names plus active/selected preset values) across preset-related logs.

- **Implement enhanced random selection modes across desktop and web** (2026-02-28):
  - Replace legacy no-repeat behavior with a shared `RandomizationMode` model: `PureRandom`, `WeightedRandom`, `SmartShuffle`, `SpreadMode`, `WeightedWithSpread`.
  - Add shared random selection engine/runtime state used by both desktop and web for consistent mode behavior and state rebuild when eligible sets change.
  - Desktop random playback now routes through mode-based selection logic; no-repeat menu/toggle controls are removed.
  - Desktop settings migrate to persisted `RandomizationMode` with one-time forced migration to `SmartShuffle`.
  - Add desktop Library panel randomization dropdown directly under preset selection, matching preset dropdown styling and width (no extra label).
  - Web `POST /api/random` now honors per-client `randomizationMode` and uses per-client mode-aware randomization state.
  - Add web header randomization dropdown (no extra label), persisted client-locally and sent with random requests.
  - Add web `POST /api/record-playback` and UI playback reporting so web playback updates `PlayCount`/`LastPlayedUtc`, keeping weighted selection accurate.
  - Preserve existing back/forward/autoplay history semantics: forward history is consumed before requesting a new random item.

- **Harden settings reliability and privacy-safe diagnostics** (2026-02-28):
  - Web Remote port input in Settings is widened so full 5-digit ports are fully visible while editing.
  - Settings open is now re-entrancy guarded so repeated open requests do not create overlapping dialog flows.
  - Applying settings avoids unnecessary side effects when values are unchanged (no-op apply path).
  - Auto-refresh timer restart runs only when auto-refresh settings actually change.
  - Web Remote server restart runs only when Web Remote settings change, and stop/start uses async await flow instead of UI-thread blocking waits.
  - Loop media reinitialization now runs only when loop mode actually changes.
  - Settings logs now clearly distinguish cancel, no-op apply, and effective apply paths.
  - Add timing diagnostics for settings operations (`dialog lifecycle`, `apply flow`, `auto-refresh timer restart`, `web remote stop/start/restart`, `SaveSettings`) to speed up freeze/hang triage.
  - Add settings open-path diagnostics (`create`, `load`, `ShowDialog` call/return, dialog opened/closed events, 5s watchdog) plus exception stack logging to isolate modal open hangs.
  - Distinguish true user-driven control changes from programmatic state sync during startup/apply (`UI ACTION` vs `STATE SYNC`) so diagnostics remain trustworthy.
  - Prevent `settings.json` writes while settings are loading and preserve existing preset data if in-memory presets are not initialized.
  - Add dedicated Settings Backup options (enable, minimum gap, count) with defaults matching library backups.
  - Add settings backup retention in the shared `backups` folder using timestamped files (`settings.json.backup.*`) with keep/replace behavior aligned to library backup policy.
  - Write `settings.json` via temp-file replacement flow to reduce partial-write/corruption risk.
  - Add preset-count guardrail diagnostics at settings load to compare persisted and in-memory preset counts before normal runtime saves.
  - Route app logs through a centralized sanitizer that redacts file paths, filename-like tokens, and tag payloads to avoid personal data leakage in bug reports.

- **Add scheduled auto-refresh for enabled sources** (2026-02-28):
  - Settings include `Auto-refresh sources`, `Refresh interval (minutes)`, `Run only when idle`, and `Idle threshold (minutes)` with persisted defaults.
  - Auto-refresh runs in the background after UI load, targets enabled sources only, and uses accurate per-source refresh with no fast mode.
  - Soft-idle gating defers runs during recent user activity or active library jobs while allowing playback to continue.
  - Progress/status updates are shown during auto-refresh (`source x/y`, phase, fingerprint progress) and remain until replaced by a newer status.
  - Refresh jobs run sequentially, aggregate counters, save once per run, and refresh library UI/statistics after completion.
  - Concurrency guards prevent overlap with manual source refresh and duration/loudness scans.
  - Lifecycle/defer/progress/final summaries are logged to `last.log` with throttled progress logging.

- **Add GUID identity, fingerprinting, and duplicate management foundation** (2026-02-28):
  - `LibraryItem` carries stable `Id` plus fingerprint metadata (`Fingerprint`, algorithm/version, file size, last-write, status, timestamp), and `LibraryIndex` carries a global fingerprint index map.
  - Load path performs in-memory ID/fingerprint migration and index rebuild first; non-essential migration save and fingerprint queue warmup run after UI is shown.
  - `FileFingerprintService` computes full-file SHA-256, and `FingerprintCoordinator` handles background queueing, progress snapshots, checkpoint saves, and throttled `last.log` diagnostics.
  - Source refresh runs as a blocking accurate pass with progress phases (`scan`, `analyze`, `fingerprinting x/y`, `reconcile`) and finalizes `Added/Removed/Renamed/Moved/Updated/Unresolved` only after candidate fingerprint comparison.
  - Refresh reconciliation is changed-set scoped (missing/new paths) so small reorganizations avoid whole-library metadata sweeps.
  - Path-change classification is explicit: same-folder name change counts as `Renamed`; directory/source change counts as `Moved` (including move+rename).
  - Deferred post-fingerprinting reconciliation resolves remaining unresolved path changes when exact hash evidence becomes available.
  - Main status line shows fingerprint progress (`Fingerprinting: completed/total complete`) with responsive throttling.
  - Manage Sources refresh summary includes added/removed/renamed/moved/updated/unresolved counters.
  - Duplicate workflow supports per-run scope selection, exact SHA-256 grouping, manual keep choice per group, type-to-confirm permanent delete (`DELETE`), and failure-safe retention when disk delete fails.

- **Add Auto Tag workflow for Library items** (2026-02-27):
  - Add `Library -> Auto Tag` entry that opens a dedicated scan/apply dialog.
  - Add `AutoTagDialog` with explicit `Scan Files` action, `Scan Full Library` toggle, `View All Matches` toggle (default off), and per-tag counts for both `Total matched` and `To be changed`.
  - Add global `Select All` / `Deselect All`, default unselected file matches, and tag-level toggles that select/deselect all visible files under each tag.
  - Add expandable per-tag file lists with individual file-level selection for precise apply behavior.
  - Implement case-insensitive substring matching against filename (without extension), relative-path segments, and path text, supporting multi-tag matches per item.
  - When `View All Matches` is off, show only files that would change and hide tags with zero `To be changed` while preserving true `Total matched` counts.
  - Update scan status messaging to show selected-vs-total pending changes (`selected/total`) so selection impact is explicit.
  - Add add-only tag application behavior (never removes existing tags), batch-save after apply, and refresh library/current-file UI state after changes.
  - Persist `Scan Full Library` preference in app settings (default `true`), saving only on `OK` and not on `Cancel`.

- **Implement Local Web Remote UI (Preset-Based Streaming Webapp)** (2026-02-27):
  - Add Web Remote settings (Settings > Web Remote tab): enable/disable, port, bind on LAN, auth mode (off/token), shared token, and configurable LAN hostname (default `reel`).
  - Self-host Kestrel HTTP server with minimal APIs; start when enabled, stop on disable or app exit.
  - Provide Web Remote API endpoints:
    - `GET /api/version`
    - `GET /api/presets`
    - `POST /api/random`
    - `GET /api/media/{token}`
    - `GET/POST /api/pair`
    - `POST /api/favorite`
    - `POST /api/blacklist`
    - `POST /api/library-states`
    - `POST /api/events/ack`
    - `POST /api/events/client-log`
    - `GET /api/events` (SSE)
  - Add media streaming with HTTP Range support for seeking in video/audio.
  - Add optional shared-token auth with pairing flow (cookie-based), auto-generate token when auth is enabled and token is blank, allow static UI assets without auth, and show pairing form when API returns 401.
  - Add per-client session store for history (Previous, repeat avoidance).

  - **Embedded static Web UI (`web-remote-dev` override supported)**:
    - **Top bar and metadata**:
      - responsive top bar with title/status, preset selector, photo duration, and now-playing metadata.
      - move status text from header to below media container; remove footer version text.
      - rename `Photo` label to `Photo Duration`, add spacing before `s`, and hide desktop number-input spinners.
      - truncate long now-playing filenames to 45 chars with ellipsis and show full filename via hover tooltip.
    - **Media layout and rendering**:
      - serve from embedded resources with optional disk override (`web-remote-dev` folder).
      - fullscreen via media container; preload/playsinline support.
      - stop video when switching to photo (fix audio bleed).
      - evolve layout from initial wider design to full-width viewport behavior:
        - remove `#app` max-width cap.
        - replace fixed 16:9 with flexible media sizing.
        - lock page to viewport height (`100dvh` + `overflow: hidden` + flex `min-height: 0`) so media fits available space with `object-fit: contain`.
    - **Playback controls and behavior**:
      - custom overlay controls: prev/play/next/favorite/blacklist/loop/autoplay/fullscreen + seek bar.
      - place favorite (★) and blacklist (👎) controls together in the top-right media overlay corner, ordered as ★ then 👎 to match desktop.
      - no native video controls.
      - loop/autoplay as toggle buttons (🔂➡️).
      - photo duration range: 1–300s.
      - history navigation (prev/next) separate from random; next/autoplay play through history before random fallback.
      - touch gestures: swipe left/right prev/next (next loads random at end); fix tap/click double-fire on mobile.
      - update interaction model so tap/click toggles overlay visibility (persistent across media changes), remove tap/click play-pause on media, remove auto-hide/hover auto-show, and reduce overlay opacity.
      - prevent seek/overlay touches from triggering swipe previous/next by excluding overlay-origin touches and stopping overlay touch propagation (`touchstart`/`touchmove`/`touchend`), while letting non-control overlay space click through to media-container tap/click handlers (overlay toggle and initial empty-state click).
    - **Sync UX and error/status feedback**:
      - favorite/blacklist buttons (★👎) sync to desktop library via API.
      - show synced status text on web for desktop-driven favorite/blacklist changes regardless of currently loaded media.
      - show explicit status on favorite/blacklist API failures.
      - empty-state copy updated to: `Select a preset and click here`.

  - Add real-time desktop↔web sync hardening:
    - SSE `/api/events` for desktop→web live sync (`LibraryItemChanged`).
    - normalize SSE path matching (case/slash-insensitive) to prevent toggle desync.
    - cache synced favorite/blacklist state per media path so updates apply even when different media is currently playing.
    - apply cached state when loading random/history media to keep toggles consistent across devices.
    - add `/api/library-states` reconcile endpoint and client resync on SSE open/pair for missed updates.
    - add periodic reconcile polling fallback (reduced to 5s) and lifecycle reconnect triggers (`visibility`/`focus`/`pageshow`/`online`).
    - add SSE event IDs + Last-Event-ID replay buffer.
    - include `clientId` in SSE and add `/api/events/ack` lag tracking.
    - add ACK heartbeat from web clients and prune stale ACK clients to keep telemetry accurate.
    - force anti-buffering SSE behavior (`no-transform`, `X-Accel-Buffering: no`, `DisableBuffering`).
    - auto-reconnect SSE (including after pairing), add SSE ping events, client watchdog stale reconnect, and `retry: 1000`.
    - fix client revision ordering by preventing local optimistic updates from using timestamp revisions that outrank server SSE revisions.
    - add detailed Web Remote sync logging to `last.log` (connect/disconnect/replay/reconcile/API mutations/broadcast recipients/ack lag/heartbeat-lifecycle reconnect/SSE stale reconnect/client errors via `/api/events/client-log`).

  - Make favorite/blacklist API behavior idempotent so stale web state self-recovers.
  - Broadcast desktop-side library/context-menu/favorites-panel favorite/blacklist mutations to SSE clients.
  - Refresh desktop library/global stats and show synced status for web-originated favorite/blacklist changes even when a different media file is currently loaded.
  - Add `Open Web Remote` menu item (View) to launch browser when enabled.
  - Keep desktop playback alignment updates: Next loads random at end of timeline; autoplay plays through history before new random.
  - Add LAN discoverability and convenience:
    - true mDNS/DNS-SD advertisement (`_http._tcp`) using configured hostname (`<hostname>.local`) with host/path TXT hints.
    - proper unadvertise/cleanup on server stop/restart.
    - optional LAN port-80 redirect listener (when available) forwarding `http://<hostname>.local` to configured Web Remote port; fallback to explicit `:<port>` when port 80 is unavailable.
  - Default remains: disabled, localhost-only, port `51234`.

- **Fix Volume Control Issues** (2026-01-08):
  - **Volume Slider**: Fixed lag when dragging by adding debounce; applies immediately on release
  - **Mute Bug**: Fixed inability to unmute videos during playback
  - **Normalization**: Simplified from 4-mode system to single On/Off checkbox; new algorithm reduces loud videos while minimally boosting quiet videos; uses library baseline (75th percentile) or manual override; advanced settings exposed (Max Reduction 1-30 dB, Max Boost 0-10 dB, baseline mode Auto/Manual); defaults: 15 dB reduction, 5 dB boost; settings persist and apply immediately; cache resets after scanning or settings change
  - **Loudness Scanning**: Replaced volumedetect with EBU R128 ebur128 filter for accurate perceptual loudness (LUFS); scan dialog offers "Only new files" or "Rescan all" options; backward compatible with old scan data; fixed detection of -91.0 dB "no audio" placeholder
  - **Stats Panel**: Current file shows loudness adjustment (boost/reduction applied); global stats show baseline loudness with mode indicator (Auto/Manual); loudness values now shown in LUFS (EBU R128 standard)
  - **Settings**: Volume normalization migrated to boolean, defaults off; shows warning when enabled without loudness data
  - **Additional**: Fixed audio spike during video transitions; all volume controls respect mute state; fixed volume slider drag from muted state to preserve user's position; fixed missing loudness warning flag reset

- **Implement Tag Categories and Tag Renaming System** (2026-01-08):
  - Complete hierarchical tag system with categories and advanced filtering
  - **Data Model**: TagCategory and Tag classes with category-based organization
  - **Migration System**: Automatic detection and mandatory migration dialog for flat tags
  - **ManageTagsDialog**: Complete redesign with category grouping, reordering, edit buttons, orphaned tag handling, default category selection, alphabetically sorted tags within categories
  - **ItemTagsDialog**: Category-grouped tags with edit functionality, orphaned tag handling, multi-tag addition preserving selection states, default category selection, alphabetically sorted tags within categories, 1200x800 default size with persistent bounds
  - **FilterDialog**: Per-category local match modes (ANY/ALL within category) and single global match mode (AND/OR between categories), orphaned tag handling, preset loading prevented from marking presets as modified, alphabetically sorted tags within categories, 1200x800 default size with persistent bounds, local match mode dropdown width 150px
  - **FilterService**: Advanced filtering logic supporting "ANY Genre AND ALL People" style filters, single global match mode (defaults to AND) for combining categories, orphaned tags properly filtered, category-aware filtering used when categories exist
  - **Tag Renaming**: Comprehensive rename across library items (includes static utility methods for updating filter presets)
  - **Tag Deletion**: Removes tags from all items (includes static utility methods for updating filter presets)
  - **Orphaned Tags**: Tags on items but not in LibraryIndex.Tags appear in "Uncategorized" category (prevents invisible tags after failed migrations, properly included in filtering)
  - **Backward Compatibility**: Supports both new category-based and legacy flat tag formats
  - **UI Enhancements**: Tags alphabetically sorted within categories across all dialogs; info panel displays tags grouped by category on separate lines; dialogs persist size/position across sessions including multi-monitor setups
  - **Dialog Persistence**: ItemTagsDialog and FilterDialog remember window size and position across sessions including multi-monitor support (stored in AppSettings with ItemTagsDialogX/Y/Width/Height and FilterDialogX/Y/Width/Height properties)
  - All existing features (batch operations, filter presets, search) continue to work
  - Mandatory migration on first run with old format (app closes if user cancels)
  - Example filtering: "(Action OR Comedy in Genre: ANY) AND (Tom Hanks in People: ALL)" with global AND between categories

- **Fix: Explicitly set _originalPresetState when creating new preset** (2026-01-06):
  - Explicitly set _originalPresetState when creating new preset instead of relying on SelectionChanged event (fixes Apply button logic when event doesn't fire)

- **Fix: Filter Preset State Tracking Bugs** (2026-01-06):
  - Set _originalPresetState during FilterDialog initialization when active preset is provided (fixes Apply button logic when preset is active on dialog open)

- **Implement Filter Presets (Saved Filter Configurations)** (2026-01-06):
  - Add filter presets feature allowing users to save and quickly apply commonly used filter configurations
  - New "Presets" tab in FilterDialog with three sections:
    - Choose Preset dropdown (includes "None" as default option)
    - Create New Preset from current filter settings
    - Manage Presets list with rename (via dialog), delete, and reorder (up/down) operations that fills available space
  - Presets stored in settings.json alongside other app settings
  - Active preset name displayed in FilterDialog header: "Configure Filters - Active Preset: {name}"
  - Filter preset dropdown added to library panel (below filter summary row, above view/source/sort controls)
  - Preset selection in library panel loads immediately and applies filters automatically (no Apply button needed)
  - Selecting "None" in library panel clears active preset but preserves current filter settings
  - Filter summary always displays current filter configuration (not preset name)
  - Preset selection in FilterDialog instantly loads filter configuration into dialog (still requires Apply to save)
  - Preset reordering changes dropdown display order in both FilterDialog and library panel
  - All preset operations logged for debugging
  - Changed FilterDialog title from "Filter Videos" to "Filter Media" for consistency
  - Filter presets persist across app restarts
  - Show an asterisk appended to the active preset name in FilterDialog header when current filters differ from the selected preset (e.g., "MyPreset*")
  - Add "Update Preset" button next to the Choose Preset dropdown to overwrite the selected preset with current filter settings and clear the asterisk
  - Track modified state across all filter changes (booleans, media type, audio, duration, tag match, tag selections); button enabled only when changes exist
  - Added logging for preset modification and update actions
  - Clear active preset name when Apply is clicked with modified filters (prevents mismatch between displayed preset and actual filter state)
  - Create deep copy of presets list in FilterDialog to prevent cancelled changes from persisting
  - Fallback to select "None" in library panel preset dropdown if active preset name doesn't match any existing preset
  - Suppress preset loading during FilterDialog initialization to prevent overwriting passed-in filter state
  - Clear active preset name when fallback to "None" occurs in library panel (prevents UI mismatch when preset is deleted)
  - Compare actual filter states instead of modification flag when applying filters (prevents clearing active preset when filters are reverted to match preset)
  - Auto-detect and auto-select matching presets when filters are manually configured to match a preset (removes asterisk and selects preset automatically)

- **Fix: Prevent silent data loss in tags dialog when library service is unavailable** (2026-01-05):
  - Fixed critical bug where ItemTagsDialog would silently fail to save tags if _libraryService was null
  - Dialog now checks for null library service before attempting to save
  - Shows error message to user if library service is unavailable instead of silently closing with success
  - Prevents tag modifications from being lost when app restarts due to failed persistence

- **Improve library list UX and keyboard shortcuts** (2026-01-05):
  - Removed tag button from library list items (only play and show in file manager buttons remain)
  - Added keyboard shortcut T for managing tags/metadata dialog
  - Added keyboard shortcuts to all control bar button tooltips for better discoverability
  - Removed keyboard shortcut hint from "Always On Top" menu item (no longer has a shortcut)
  - Tooltips now show format: "Action description (keyboard shortcut)" for consistency

- **CRITICAL FIX: Remove favorite/blacklist toggles from library list to prevent data loss** (2026-01-04):
  - Removed favorite and blacklist toggle buttons from library list items to prevent virtualization recycling bugs
  - ListBox virtualization was recycling UI elements and causing bindings to incorrectly toggle favorites/blacklist
  - Favorites and blacklist can still be managed via:
    - Keyboard shortcuts (F for favorites, B for blacklist - for the currently playing video/photo)
    - Control bar toggle buttons (for the currently playing video/photo)
    - Right-click context menu batch operations (for multiple selected items)
  - Added visual indicators in library list: ⭐ for favorites and 👎 for blacklisted items (shown before file name)
  - Made favorites and blacklist mutually exclusive: adding to favorites removes from blacklist and vice versa
  - This eliminates the root cause of data loss while maintaining all functionality
  - Also fixed critical data integrity bug in LibraryService.UpdateItem() that could cause metadata to disappear
  - Changed UpdateItem to update properties in place instead of replacing the item reference
  - All item properties are now preserved when updating: SourceId, FullPath, RelativePath, FileName, MediaType, Duration, HasAudio, IntegratedLoudness, PeakDb, IsFavorite, IsBlacklisted, PlayCount, LastPlayedUtc, Tags

- **Enhance Statistics Panel with context-aware display** (2026-01-04):
  - Renamed "Current Video" section header to "Current File" for consistency with photo support
  - Added context-aware visibility: video-specific stats (duration, has audio, loudness, peak) automatically hidden when displaying photos
  - Renamed UpdateCurrentVideoStatsUi() method to UpdateCurrentFileStatsUi() throughout codebase
  - Stats panel now adapts display based on MediaType (Video/Photo), showing only relevant information for each media type

- **Enhance Filter Dialog with tabbed interface and tag inclusion/exclusion** (2026-01-04):
  - Split filter dialog into two tabs: General (all filters except tags) and Tags (tag-specific filtering)
  - Enhanced tag filtering UI: 3-column grid layout with color-coded tag boxes (green = included, orange = excluded, violet = neither)
  - Add tag exclusion support: tags can be explicitly excluded from results using minus button
  - Tag inclusion (plus button) and exclusion (minus button) are mutually exclusive per tag
  - Match mode options (All selected AND / Any selected OR) moved to top of Tags tab
  - Filter state persistence includes both included and excluded tags
  - Filter dialog now uses working copy pattern: changes are only applied when OK/Apply is clicked, Cancel properly discards modifications
  - Filter summary text now displays both tag inclusion and exclusion counts (e.g., "3 tag(s) included (any), 2 tag(s) excluded")
  - Fixed case-insensitive tag comparison bugs: FilterService and FilterDialog now use StringComparison.OrdinalIgnoreCase for all tag operations to ensure consistent filtering behavior regardless of tag case

- **Implement batch operations in Library panel** (2026-01-03):
  - Add multi-select support to Library panel ListBox with standard desktop selection patterns (Ctrl+Click, Shift+Click)
  - Add context menu with batch operations: Add/Remove from Favorites, Add/Remove from Blacklist, Add/Remove Tags, Remove from Library, Clear Playback Stats
  - Add filter/selection count display showing "🎯 n filtered • 📝 n selected"
  - Implement selection tracking that persists across filter changes
  - Context menu items dynamically enabled/disabled based on selection state
  - Batch operations show status messages and update library panel after completion
  - Selection cleared when source changes
  - Enhanced ItemTagsDialog for batch operations:
    - Modified to accept `List<LibraryItem>` for consistent UX (works with single or multiple items)
    - New UI: rounded boxes with color-coded backgrounds (lime green = all items have tag, Huggins orange = some items, violet = none)
    - Plus/minus toggle buttons side-by-side for adding/removing tags from all selected items
    - New tags automatically select plus button for adding to all items
  - Added RemoveItemsDialog confirmation dialog showing item count before removal
  - Tags dialog UI improvements: 3-column layout, increased default size, removed title line
  - Fixed TagState calculation bug: zero items edge case incorrectly marked tags as "AllItemsHaveTag" (now correctly shows "NoItemsHaveTag")
  - Fixed selection count display: now properly updates after filter changes when selection is restored
  - Optimized library panel updates: removed unnecessary forced refresh that caused list to disappear/reload
  - Added scroll position preservation: library panel maintains scroll position during filter/search updates using anchor item (SelectedIndex or previous anchor path)
  - Fixed scrollbar drag reset issue: improved scroll anchor detection to use SelectedIndex when available, fallback to previous anchor path when scrolling without selection
  - Optimized batch tag operations: skip full library panel rebuild for tag-only changes when tag filters aren't active
  - Library panel header UI improvements: removed "n selected" from header line, centered header and filter/selection count lines, unified text styling (white text, larger font), unified bullet separator (•) across both lines

- **Fix photo loading race condition** (2026-01-03):
  - Fix race condition where multiple photo loading tasks can complete out of order and overwrite current photo display
  - Validate that loaded photo is still current before updating UI to prevent stale photo loads from overwriting newer photos
  - Add validation checks in success, error, and missing file handlers to ensure only current photo updates are applied

- **Fix inconsistent UI text and data consistency issues after photo support added** (2026-01-03):
  - Fix library info text to include photo count when library index is null (matches format used elsewhere)
  - Update status message from "Finding eligible videos..." to "Finding eligible media..." for consistency
  - Update status message checks to use "Finding eligible media..." instead of "Finding eligible videos..."
  - Fix stale video count in library info text: recalculate both video and photo counts in async callback to prevent inconsistent display
  - Fix MediaType not updated for existing items during import: update MediaType based on current file extension to correct items imported before photo support
  - Fix blacklist toggle using stale item data with virtualization: use FindItemByPath() like favorites handler to prevent incorrect state changes when scrolling
  - Fix missing file handler incorrectly detecting file type: detect photo/video from file extension in PlayFromPathAsync instead of hardcoding isPhoto: false
  - Fix photo bitmap resource leak: clear _currentPhotoBitmap reference in exception handler to prevent disposing already-disposed object
  - Fix photo bitmap resource leak during InvokeAsync setup: dispose bitmap if exception occurs during UI thread invocation setup
  - Fix photo bitmap scope issue: move bitmap declaration before try block to ensure it's accessible in catch handlers
  - Fix photo bitmap double-disposal: set bitmap to null after disposal when PhotoImageView is unavailable to prevent outer catch handler from disposing again
  - Fix photo bitmap double-disposal in inner exception handler: set bitmap to null after disposal to prevent outer catch handler from disposing again
  - Fix photo bitmap double-disposal in InvokeAsync setup exception handler: set bitmap to null after disposal before re-throwing to prevent outer catch handler from disposing again
  - Fix Image control dangling reference: clear PhotoImageView.Source before disposing bitmap when exception occurs during photo display to prevent rendering errors
  - Fix cross-thread UI access violations: marshal StatusTextBlock updates to UI thread after GetEligiblePoolAsync() completes on background thread
  - Fix cross-thread UI access violations in PlayRandomVideoAsync: marshal StatusTextBlock updates to UI thread when method is called from background threads (e.g., from MediaPlayer_EndReached)

- **Refactor project structure** (2026-01-03):
  - Move all program files (.cs, .axaml, .csproj, app.manifest) into `source/` subfolder
  - Keep markdown files (.md), .gitignore, and resource folders (licenses, runtimes) at repository root
  - Move assets folder from root to `source/` folder for proper Windows taskbar icon embedding
  - Update .csproj file paths to reference root-level folders (licenses, runtimes) with relative paths
  - Improve project organization and maintainability

- **Implement automatic library backup system** (2025-12-29):
  - Add automatic backup creation at program exit (before saving library)
  - Add backup settings to General tab in Settings dialog:
    - "Backup Library?" checkbox (default: enabled)
    - "Minimum Backup Gap" numeric input (1-60 minutes, default: 15)
    - "Number of Backups" numeric input (1-30 backups, default: 10)
  - Smart backup retention logic:
    - During testing (frequent restarts < minimum gap): Replaces most recent backup to preserve older backups
    - During normal use (>= minimum gap): Deletes oldest backup for normal rotation
  - Backup files stored in {AppData}/ReelRoulette/backups/ directory
  - Backup naming format: library.json.backup.YYYY-MM-DD_HH-MM-SS
  - All backup operations logged with comprehensive error handling
  - Backup failures don't prevent library save (non-blocking)
  - Prevents data loss during frequent testing by intelligently managing backup retention

- **Add comprehensive statistics and improve stats panel UI** (2025-12-29):
  - Add photo and aggregate media statistics: GlobalTotalPhotosKnown, GlobalTotalMediaKnown, GlobalUniquePhotosPlayed, GlobalUniqueMediaPlayed
  - Add never-played statistics: GlobalNeverPlayedPhotosKnown, GlobalNeverPlayedMediaKnown
  - Rename GlobalNeverPlayedKnown to GlobalNeverPlayedVideosKnown for consistency
  - Update RecalculateGlobalStats to distinguish videos from photos in all calculations
  - Reorganize stats panel with logical grouping: Library Totals, Playback Statistics, Never Played, Library Management, Video Audio Stats
  - Change main header from "Stats" to "Global Stats" and "Current video" to "Current Video"
  - Increase header sizes (big headers 16px, section headers 14px) and make all headers bold and white
  - Improve visual hierarchy and readability of statistics display

- **Implement library panel virtualization for large libraries** (2025-12-28):
  - Replace ItemsControl with ListBox for native virtualization support in Avalonia
  - Only visible items are rendered, dramatically improving performance with 10,000+ item libraries
  - Eliminates 5-10 second lag and UI freezing when loading large libraries
  - Maintains all existing functionality: search, sort, filters, multi-column layout, selection, keyboard navigation
  - Smooth scrolling and UI responsiveness even with 50,000+ item libraries
  - Performance now consistent regardless of library size

- **Add comprehensive photo support with mixed slideshow functionality** (2025-12-28):
  - Add MediaType enum (Video/Photo) and MediaTypeFilter (All/VideosOnly/PhotosOnly) for media type distinction
  - Library system now scans and categorizes both videos and photos during import
  - Photo playback using Avalonia Image control with configurable display duration (1-3600 seconds)
  - Image scaling options: Off, Auto (screen-based), Fixed (user-defined max dimensions) for high-resolution images
  - Media type filtering integrated into FilterService and FilterDialog UI
  - Statistics updated to distinguish videos from photos (separate counts and playback stats)
  - Missing file handling for photos with configurable default behavior (show dialog or auto-remove)
  - Auto-continue playback when missing photos are removed from library
  - Support for extensive image formats: JPG, PNG, GIF, BMP, WebP, TIFF, HEIC, HEIF, AVIF, ICO, SVG, RAW formats
  - Photos integrated into queue system and random playback alongside videos

- **Fix audio output bug after volume persistence** (2025-12-19):
  - Fix bug where audio had no output when unmuted due to mute state not being explicitly set to false
  - Changed PlayVideo method to always set `_mediaPlayer.Mute` to match saved `_isMuted` preference
  - Previously only set mute state when _isMuted was true, leaving player muted from previous state when unmuted
  - Now ensures mute state is always synchronized with saved preference when starting playback

- **Implement centralized Settings dialog with persistence** (2025-12-19):
  - Add Settings dialog accessible from View → Settings (S) menu or 'S' keyboard shortcut
  - Settings dialog features General (placeholder) and Playback tabs
  - **CRITICAL FIX:** Loop, Auto-play, Mute state, Volume level, and No Repeat settings now persist across app restarts
  - **Mute state and volume level persist directly** - app restores exact volume and mute state from last session
  - Volume level (0-200) now persists between sessions - any volume setting is remembered
  - Consolidate seek step, volume step, and volume normalization settings into Settings dialog
  - Remove redundant submenus from Playback menu (Seek Step, Volume Step, Volume Normalization)
  - Keep "No Repeats Until All Played" and "Set Interval" in Playback menu for quick access
  - Add Apply/OK/Cancel button pattern (consistent with FilterDialog)
  - All playback settings now automatically persist when changed via UI controls or dialog
  - Mute button and volume slider now save state when toggled/changed
  - Add comprehensive Settings dialog with all playback preferences in one location
  - Create SettingsDialog.axaml and SettingsDialog.axaml.cs with WasApplied pattern
  - Extend AppSettings class with LoopEnabled, AutoPlayNext, IsMuted, VolumeLevel, NoRepeatMode fields
  - **Fix keyboard shortcuts not working reliably** - add Focusable="True" to Window
  - Add debug logging to keyboard shortcut handler for diagnostics
  - Remove overly restrictive filtering that blocked shortcuts when buttons had focus
  - **Fix settings sync issue** - prevent recursive SaveSettings calls with _isApplyingSettings flag

- **Fix library panel width not restored on startup** (2025-12-19):
  - Apply saved library panel width in Loaded event handler when panel is visible on startup
  - Ensures width is applied after Grid is fully initialized
  - Fixes issue where panel would use default XAML width instead of user's saved width
  - Previously, width was loaded from settings but not applied during window initialization

- **Fix library panel collapse and size persistence** (2025-12-19):
  - Fix blank area appearing when library panel is hidden via View menu
  - Dynamically clear MinWidth constraint (set to 0) when hiding panel to allow proper collapse
  - Add _libraryPanelWidth field to track panel width independently from Bounds property
  - Capture panel width before hiding to preserve user's resize preference
  - Restore saved width and MinWidth constraint when showing panel again
  - Add GridSplitter DragCompleted event handler to track manual resizing via splitter
  - Update SaveSettings() to capture and save panel width at hide/show time, not just on exit
  - Apply same MinWidth clearing logic to player view mode for consistent behavior

- **Restructure and expand task tracking**:
  - Add comprehensive priority system (P1/P2/P3) with clear impact definitions
  - Reorganize all TODO items by priority level for better planning
  - Standardize entry format: Title, Priority, Impact, Description, Implementation, Notes
  - Add 11 new proposed features with detailed specifications
  - Move completed features to archive section
  - Add implementation guidelines and contribution workflow
  - Total: 2 P1 items, 7 P2 items, 7 P3 items

- **Fix window state restoration for FullScreen mode**:
  - Add explicit handling for FullScreen state (value 3) in window restoration logic
  - Previously, closing in FullScreen would restore as Normal instead of FullScreen
  - Intentionally restore Minimized state (1) as Normal to avoid starting hidden
  - Add comprehensive logging for all window state restorations

- **Add Source Management UI**:
  - Add comprehensive source management dialog with enable/disable, rename, remove, and refresh functionality
  - Display per-source statistics (video count, total duration, audio/no-audio counts)
  - Add inline enable/disable checkboxes in Library panel source ComboBox
  - Add UpdateSource() and GetSourceStatistics() methods to LibraryService
  - Filter out items from disabled sources in Library panel and playback queue
  - Rebuild queue automatically when source enabled state changes
  - Show empty state message when no sources exist
  - Add "Manage Sources" menu item in Library menu
  - Set default source name to folder name when importing (e.g., "Movies" instead of blank)
  - Fix concurrent library save errors with dedicated save lock and atomic file replace
  - Improve Library panel layout and UX:
    - Remove MaxWidth constraint, make ComboBoxes fill column width evenly
    - Add right margin to items to prevent scrollbar overlap
    - Add text trimming to file names, display full paths
    - Increase MinWidth to 400px and prevent splitter from clipping content
  - Add window state persistence (position, size, maximized state, panel widths):
    - Save and restore window position, size, and maximized state
    - Save and restore Library panel splitter width
    - Set WindowStartupLocation to Manual and Position before window initialization
    - Track position changes with custom _lastKnownPosition field (Avalonia Position property unreliable)
    - Properly handles multi-monitor setups and arbitrary window positions
    - Window always opens exactly as user left it, in the same location
    - Throttle position change logging to once per second to avoid log spam
  - Fix empty state display bug in ManageSourcesDialog

- **Status line stability and scan throttling**:
  - Enforce minimum 1s display for status messages with coalesced updates and logging for delayed/cancelled updates
  - Throttle duration and loudness scan progress updates to once per second while preserving completion messages

- **Fix missing file dialog bugs and UI improvements**:
  - Fix status message overwrite: Remove unconditional status message after library item removal to preserve error messages
  - Fix library item consistency: Clear RelativePath when file is moved outside all sources to prevent data inconsistency
  - Fix save pattern inconsistency: Await library save in HandleLocateFileAsync to match RemoveLibraryItemAsync behavior
  - Fix tags display: Add text wrapping to tags line in stats panel for videos with many tags

- **Add missing file dialog for library management**:
  - Show dialog when video file no longer exists during playback
  - Allow users to remove missing files from library or locate and update file paths
  - Automatically update library item paths when user locates moved files
  - Update source references and relative paths when files are relocated
  - Remove old "Periodic Cleanup of Stale Loudness Stats Entries" TODO (replaced with user-driven solution)

- **UI reorganization and improvements**:
  - Remove Library/Filter Info Row: Moved library information and filter controls into Library panel header
  - Reorganize Library panel: New header layout with library stats, filter summary, unified controls row, and search
  - Unified button styles: Create four consistent button style classes (IconToggleLarge, IconToggleSmall, IconMomentaryLarge, IconMomentarySmall) for all icon buttons throughout the UI
  - Move filter and tags buttons: "Select filters" and "Manage tags for current video" buttons moved to main Controls row for better accessibility
  - Replace checkbox with toggle: "Respect filters" control now uses toggle button style (IconToggleSmall) instead of checkbox
  - Update keyboard shortcuts: Reassign number keys (D1-D8) for view toggles (D1=Menu, D2=Status, D3=Controls, D4=Library Panel, D5=Stats Panel)
  - Add keyboard shortcuts to menus: All menu items now display their keyboard shortcuts in parentheses (e.g., "Show Menu (1)", "Fullscreen (F11)")
  - Status line improvements: Status line always displays a meaningful message, shows "Ready: Library loaded." on startup
  - Remove redundant UI elements: Removed "Remove from view" button, "Auto-play next on end" menu item, "Remember last folder" menu item, redundant "Filter..." menu item
  - Standardize menu naming: All menu items use consistent capitalization and remove ellipses for cleaner appearance
  - Stats panel: Made non-resizable with fixed width, removed movable divider

- **UI improvements and fixes**:
  - Add "Manage tags for current video" button (moved to Controls row)
  - Standardize all icon buttons: Make all buttons square with rounded edges and centered icons
  - Unify filter button styling: Library panel "Filter..." button now matches "Select filters..." button (same icon and style)
  - Fix no-repeat mode: Properly prevent duplicate videos until all eligible videos have been played
  - Improve no-repeat queue logic: Exclude already-queued videos when rebuilding, filter out ineligible items when filters change
  - Performance optimization: Skip File.Exists checks in filtering operations for UI display and queue building (file existence still validated during actual playback)

- **Major: Library Refactor - Transform to library-based system**:
  - Replace folder-based model with persistent library system using `library.json`
  - New unified Library panel replaces separate Favorites, Blacklist, and Recently Played panels
  - Add Library Sources: Import and manage multiple folder sources, enable/disable individual sources
  - Add Tags system: Create and manage tags, assign tags to individual videos, filter by tags (AND/OR logic)
  - Add unified FilterDialog: Single source of truth for all filtering (favorites, blacklist, audio, duration, tags, playback status)
  - Add Library Info Row: Display library statistics and quick access to filter configuration
  - Consolidate data storage: Merge favorites, blacklist, durations, playback stats, loudness stats, and history into `library.json`
  - Consolidate settings: Merge playback settings, view preferences, and filter state into `settings.json`
  - Add one-time data migration: Automatically migrate existing data from legacy JSON files into new library structure
  - Update random playback: Now uses library system with filter state instead of folder scanning
  - Update stats panel: Now calculates from library data, includes tags display for current video
  - Performance improvements: Async library info calculation to prevent UI blocking, optimized filtering operations
  - Remove legacy UI: Old panel toggles, folder selection row, and separate filter controls removed

- **Add comprehensive logging system**:
  - Unified logging: All application logging consolidated into single `last.log` file in AppData directory
  - Logging coverage: Added detailed logging across all major operations:
    - Application startup and initialization
    - Media playback operations (play, pause, stop, seek, volume changes)
    - Library operations (load, save, import, updates)
    - Scanning operations (duration and loudness scans)
    - UI event handlers (button clicks, menu actions, user interactions)
    - File and folder operations
    - Error handling and exception logging
    - State changes (filter updates, queue rebuilds, settings saves)
  - Timestamped entries: All log entries include precise timestamps for debugging
  - Log rotation: `last.log` is overwritten on each application run for easy access to latest session

- **Add audio statistics and scan status improvements**:
  - Distinguish between "no audio" videos (successful scan) and genuine errors during loudness scanning
  - Add separate counters for no-audio files vs errors in scan status messages
  - Improve scan progress updates: update every file with throttling (max once per 100ms) instead of every 50 files
  - Add `HasAudio` property to loudness metadata to track audio presence
  - Add backward compatibility handling for existing loudness stats without `HasAudio` field
  - Fix: Videos with -91.0 dB loudness (placeholder value) now correctly marked as no-audio
  - Add global audio statistics: "Videos with audio" and "Videos without audio" counts in Stats panel
  - Add current video audio stats: "Has audio" status and loudness/peak dB values in Stats panel

- **Add audio filter mode for playback**:
  - New filter modes: Play all, Only with audio, Only without audio
  - Audio filter settings moved to Playback menu
  - Filter persists in playback settings and applies to random/queue selection
  - Direct play actions (favorites, blacklist, etc.) always work regardless of filter mode

- **Improve volume normalization algorithm**:
  - Increase target loudness from -18.0 dB to -16.0 dB for better perceived volume
  - Increase max gain adjustment from ±12.0 dB to ±20.0 dB for very quiet videos
  - Add peak-based limiter to prevent loud videos from exceeding -3.0 dB (prevents clipping/distortion)
  - Use PeakDb data to inform limiting decisions alongside MeanVolumeDb
  - Refactor normalization calculation into single helper method for consistency

- **Add FFmpeg logging window**:
  - New "Show FFmpeg logs" option in View menu
  - Displays detailed FFmpeg execution logs (exit codes, output, results) in separate non-modal window
  - Includes Copy Logs and Clear buttons for debugging loudness scanning issues
  - Auto-refreshes every 2 seconds to show new logs during scanning

- **UI improvements**:
  - Remove "(all libraries)" suffix from global stats labels for cleaner display
  - Add peak dB display to current video stats in Stats panel

- **Add volume normalization system** with four modes:
  - Off: No normalization (direct volume control)
  - Simple: Real-time normalization using LibVLC `normvol` audio filter only
  - Library-aware: Per-file loudness adjustment only (no real-time filter)
  - Advanced: Both per-file loudness adjustment and real-time normalization
- Add loudness scanning feature: scan video library to measure mean volume and peak levels per file
- Add persistent loudness statistics storage (loudnessStats.json)
- Add volume normalization menu controls in Playback menu
- Add "Scan loudness…" option in Library menu for per-file loudness analysis
- Extend NativeBinaryHelper with GetFFmpegPath() for loudness scanning
- Library-aware and Advanced modes automatically adjust volume per-file based on scanned loudness data
- Fix: Switching normalization modes during playback now properly recreates media with correct options
- Fix: Mute button now correctly preserves user volume preference instead of normalized volume value

- **Improve duration scanning reliability**:
  - Replace TagLib# duration scanning with FFprobe for significantly improved reliability (works on virtually all video formats)
  - Fix thread-safety issues in semaphore initialization and permit leak in duration scanning

- **Bundle native dependencies**:
  - Bundle FFprobe and LibVLC native libraries to eliminate external dependencies
  - Add NativeBinaryHelper for platform-aware binary path resolution with caching
  - Add license attribution for bundled third-party components (GPL-3.0, LGPL-2.1)
  
- **Performance improvements**:
  - Move loop restart work off the UI thread to reduce freezes when videos restart

---

[Unreleased]: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.16.0...HEAD
[0.16.0]: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.15.1...v0.16.0
[0.15.1]: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.15.0...v0.15.1
[0.15.0]: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.14.1...v0.15.0
[0.14.1]: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.14.0...v0.14.1
[0.14.0]: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/HugginsIndustries/ReelRoulette/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/HugginsIndustries/ReelRoulette/releases/tag/v0.9.0

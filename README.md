# ReelRoulette

ReelRoulette plays your own videos and photos at random. It runs on the computer that holds your media, and you use it in a web browser on that computer or on your phone, tablet, or another computer at home, where you can also install it as an app.

## Contents

- [How it works](#how-it-works)
- [Installing](#installing)
  - [What you need](#what-you-need)
  - [Windows](#windows)
  - [Linux](#linux)
  - [First start](#first-start)
  - [Updating](#updating)
  - [Removing ReelRoulette](#removing-reelroulette)
- [Using ReelRoulette](#using-reelroulette)
  - [Opening it on other devices](#opening-it-on-other-devices)
  - [Installing ReelRoulette as an app](#installing-reelroulette-as-an-app)
  - [The main screen](#the-main-screen)
  - [Playing](#playing)
  - [Rating, favorites, and the blacklist](#rating-favorites-and-the-blacklist)
  - [Titles and other metadata](#titles-and-other-metadata)
  - [Movies from TMDB](#movies-from-tmdb)
  - [Browsing the library](#browsing-the-library)
  - [Selecting several files](#selecting-several-files)
  - [Tags](#tags)
  - [Filters](#filters)
  - [Randomization](#randomization)
  - [Presets](#presets)
  - [Playlists](#playlists)
  - [Profiles](#profiles)
  - [Settings and notifications](#settings-and-notifications)
  - [Keyboard shortcuts](#keyboard-shortcuts)
  - [The admin section](#the-admin-section)
  - [Running in the background](#running-in-the-background)
  - [Where your data is kept](#where-your-data-is-kept)
- [Troubleshooting](#troubleshooting)
- [Documentation Map](#documentation-map)
- [Third-Party Components](#third-party-components)

## How it works

- The ReelRoulette server runs on one computer: the one that holds your media, or that can reach it, such as on a network share.
- The server keeps your library: the folders you add, and your tags, ratings, favorites, and play history.
- You open ReelRoulette in a web browser, on the server computer at [http://localhost:45123](http://localhost:45123), or from another device on your network once you allow it.
- Phones and tablets need nothing installed, though you can add ReelRoulette to the home screen as an app.

## Installing

Installers for each release are on [GitHub Releases](https://github.com/HugginsIndustries/ReelRoulette/releases): a `Setup.exe` for Windows and an `.AppImage` for Linux, both for 64-bit PCs.

### What you need

- **Windows:** nothing else. ReelRoulette comes with FFmpeg, which it uses to read your media files.
- **Linux:** two packages from your distribution:
  - **FFmpeg**, including `ffprobe`, which ReelRoulette uses to read each file's length and loudness and to make thumbnails.
  - **FUSE 2**, which the AppImage needs to start.

Install them with your distribution's package manager:

- **Debian and Ubuntu:** `sudo apt install ffmpeg libfuse2`. On newer releases, such as Ubuntu 24.04, the FUSE 2 package is `libfuse2t64` instead.
- **Fedora:** `sudo dnf install ffmpeg-free fuse-libs`
  - Fedora's own `ffmpeg-free` can't read HEVC videos, which phones often record, so those get no thumbnail or loudness, and it has no H.264 encoder (libx264), which ReelRoulette needs to convert a video your browser can't play. For both, install the full `ffmpeg` from [RPM Fusion](https://rpmfusion.org/Howto/Multimedia) instead.
- **Arch-based, such as CachyOS:** `sudo pacman -S ffmpeg fuse2`

### Windows

1. Download the file ending in `-Setup.exe` from the latest release.
2. Run it.
   - It installs ReelRoulette for your user account only, in your user folder, so it doesn't ask for administrator rights.
   - It adds **ReelRoulette Server** shortcuts to the desktop and the Start menu.
   - The installer isn't signed, so Windows may say "Windows protected your PC". Choose **More info**, then **Run anyway**.
3. Start **ReelRoulette Server** from its shortcut if it isn't running yet, then go on to [First start](#first-start).

### Linux

1. Download the file ending in `.AppImage` from the latest release.
2. Put it in a folder you'll keep it in, such as `~/Applications`, and make it executable:
   - In a terminal, `mkdir -p ~/Applications` creates that folder. Move the file into it, then run `chmod +x ~/Applications/ReelRoulette*.AppImage`.
   - Or in your file manager, open the file's Properties and allow it to run as a program.
3. Run it, by double-clicking it or by typing its path in a terminal.
   - The first time it runs, it adds **ReelRoulette Server** to your app menu, so you can start it from there afterwards.
   - If you move the file, run it once from its new place and the menu entry follows it.
   - It needs no installer and no administrator rights.
4. Go on to [First start](#first-start).

### First start

1. On the server computer, open [http://localhost:45123](http://localhost:45123) in a browser, or choose **Open ReelRoulette** in the tray icon's menu.
2. Press **Admin**, the shield button at the top right, to open the admin section.
3. In the **Sources** card, press **Add source**, the plus button, type the path of a folder that holds your videos or photos, choose its **Media Type**, and press **Save**. Leave **Source Name** blank to name it after its folder, or type a name.
   - ReelRoulette scans the folder at once. The first scan reads each file and makes its thumbnail, which takes a while for a large library.
   - Add as many folders as you like.
4. Close the admin section and tap the player to play something at random.

### Updating

- ReelRoulette checks for updates in the background, and the admin section's **Server** card says when one is available. It never downloads or installs one by itself.
- To update, open the admin section and use the **Server** card:
  1. **Check for Updates** looks for a newer release.
  2. **Download Update** downloads it, after asking you.
  3. **Apply & Restart** installs it and restarts the server, after asking you.
- Turn on **Dev (pre-release) update channel** in the **Control** card, and press its **Save**, to get test builds before they're released.
- You can also update by hand from GitHub Releases:
  - **Windows:** download the newer `Setup.exe` and run it.
  - **Linux:** download the newer `.AppImage`, make it executable, and put it in place of the old file. If you keep it under another name or in another folder instead, turn **Launch Server on Startup** off and on again from the new file, since startup keeps the old file's path.
- If ReelRoulette won't load after an update, see [ReelRoulette won't load after an update](#reelroulette-wont-load-after-an-update).

### Removing ReelRoulette

- First turn off **Launch Server on Startup**, if you turned it on: in the tray's menu, or in the admin section's **Control** card followed by its **Save**.
- **Windows:** uninstall **ReelRoulette Server** from **Installed apps** in Windows Settings.
- **Linux:** delete the `.AppImage` file, its app menu entry, `~/.local/share/applications/reelroulette-server.desktop`, and its menu icons, the `reelroulette-server.*` files in the folders under `~/.local/share/icons/hicolor/`.
- Your library, settings, and thumbnails stay in ReelRoulette's two folders, described in [Where your data is kept](#where-your-data-is-kept). Delete both too to remove them.

## Using ReelRoulette

### Opening it on other devices

- At first the server answers only the computer it runs on. To use ReelRoulette from your phone, tablet, or another computer:
  1. On the server computer, open the admin section and find the **Web access** card.
  2. Turn on **Allow remote connections**.
  3. Under **Authentication**, either keep **Require the shared token or pairing** and enter a **Shared token**, a password other devices will need, or choose **No authentication**.
  4. Press **Save**, then restart the server with **Restart** in the **Server** card.
- On a server without a screen, that first step needs a browser on the server itself. Reach it from another computer through an SSH tunnel: run `ssh -L 45123:localhost:45123 <server>` there, then open `http://localhost:45123` in that computer's browser, which the server treats as its own.
- On the other device, open `http://<the server computer's address>:45123`, such as `http://192.168.1.20:45123`. The server computer's network settings show its address.
- With **Advertise on the local network (mDNS)** on, as it is at first, `http://reel.local:45123` also works on networks that support it. **LAN hostname** changes the `reel` part.
- With a shared token, each device asks for it once, in the **Pairing token** field at the top, and remembers it for 30 days, or until the server restarts or updates.
- The admin section asks other devices for the **control token**, which is separate from the shared token, as [The admin section](#the-admin-section) describes.

### Installing ReelRoulette as an app

- **iPhone and iPad:** in Safari, choose **Share**, then **Add to Home Screen**. It opens full screen, like an app.
- **Android:** Chrome installs ReelRoulette as a real app only over HTTPS. From the plain `http://` address, Chrome only adds a shortcut that opens in the browser. Set up HTTPS as described below, then choose **Install app** in Chrome's menu.
- **Computers:** Chrome and Edge offer to install ReelRoulette over HTTPS, or on the server computer at `http://localhost:45123`.

The server itself serves only plain HTTP, so HTTPS comes from a reverse proxy, a program on the server computer that adds HTTPS in front of it:

- Run the proxy on the server computer and point it at `http://127.0.0.1:45123`. A proxy on another computer isn't supported.
- Serve ReelRoulette at the root of its address, such as `https://reel.example.com/`, not under a path such as `/reel`.
- Turn on **Allow remote connections** in the **Web access** card, as above. Requests through the proxy count as another device, even from the server computer.
- The certificate must be one the phone trusts. A self-signed certificate that you click through isn't enough for Chrome to offer **Install app**.

#### HTTPS with Tailscale Serve

[Tailscale](https://tailscale.com) gives your devices a private network with real HTTPS certificates.

1. In the Tailscale admin console, turn on **MagicDNS** and **HTTPS certificates** for your tailnet. Each phone needs the Tailscale app, connected to the tailnet.
2. On the server computer, run `tailscale serve --bg 45123`. It serves `https://<machine>.<tailnet>.ts.net` and passes requests to ReelRoulette.
   - On Linux, run it with `sudo`, unless your user is set as Tailscale's operator.
   - `tailscale serve status` shows it, and `tailscale serve reset` removes every Serve setting on the computer.
   - Its options vary by Tailscale version; see [Tailscale's Serve guide](https://tailscale.com/kb/1312/serve).
3. On the phone, open `https://<machine>.<tailnet>.ts.net/`, pair if asked, then choose **Install app** in Chrome's menu, not **Create shortcut**.

#### HTTPS with another proxy

With [Caddy](https://caddyserver.com/docs/quick-starts/reverse-proxy) on the server computer, this Caddyfile is enough for a domain name you own. Caddy gets a trusted certificate for it by itself, once the name's DNS points at this computer and ports 80 and 443 reach it:

```text
reel.example.com {
    reverse_proxy 127.0.0.1:45123
}
```

- Open ports put ReelRoulette on the internet, so keep **Require the shared token or pairing** on in the **Web access** card.
- For nginx, and the headers a proxy must send, see [Reverse proxy and HTTPS](docs/dev-setup.md#reverse-proxy-and-https) in the developer guide.

### The main screen

- Many buttons show only an icon. Point at one with a mouse to see its name. This guide names the icon where a step depends on it.
- **The top bar** shows the logo, the name and length of what's playing, your profile's button, and **Admin**.
  - Click the playing file's name to see its details in the Info tab.
- **The player** fills the rest. Before anything plays, tap it to play something at random.
  - The bell at its top left lists notifications. With tabs in a left panel, that panel's button, a rectangle with a bar on its left side, sits beside it.
  - At its top right are the right panel's button, a rectangle with a bar on its right side, while tabs are on the right, then the star for rating, the heart for favorites, and the thumbs-down for the blacklist.
  - Its controls along the bottom are Previous, Play/Pause, Next, Random, Repeat, Autoplay, Fullscreen, the time bar, Mute, and volume.
  - The controls hide after 3 seconds without activity, and come back when you tap the player or move the mouse over it. **Hide player controls** in Settings changes this.
  - Messages such as **Reconnecting…** or a library refresh's progress show at its top.
  - When ReelRoulette has been updated, the page reloads itself to load the new version, bringing back what was playing. While a reload would lose something, such as changes you haven't applied, an open dialog, or a save on its way, **ReelRoulette updated · Tap to reload** appears there instead, and the page reloads as soon as nothing would be lost. Tap it to reload at once.
- **The panels** hold the tabs, one on each side of the player, on a screen at least 1,200 px wide.
  - The seven tabs are icons. They start in one panel on the right, in this order: **Library**, a window of tiles; **Queue**, a list with a music note; **Tags**, a `#`; **Info**, an `i` in a circle; **Filter**, a funnel; **Randomization**, a die; and **Settings**, a gear.
  - Each panel opens and closes with its own button on the player, on its own side, and closes with its own **Close**.
  - On a wide screen a panel sits beside the player. Drag the bar between them to change its width. With two panels, widening one narrows the other once the player is at its narrowest.
  - Showing a tab, from a menu or a link, opens the panel that holds it and leaves the other panel as it is.
  - Drag a tab's icon along its row to reorder the tabs, or to the other side of the player to move the tab into a panel there, which opens it. Drag a panel by the thin bar along its top to move it to the other side.
  - In a window narrower than 1,200 px the two panels become one, whose tab row lists the left panel's tabs, a thin line, then the right panel's. Drag a tab across the line to move it to the other panel. Widen the window and both come back.
  - On a phone, or in a narrow window, it covers the whole screen.
  - The Filter, Randomization, and Settings tabs keep your changes until you press **Apply**, the floppy-disk icon at the tab's foot. The curved arrow beside it, **Discard changes**, drops them.
  - An orange dot on a tab, and on its panel's button, means it has changes you haven't saved.
- **Right-click** with a mouse, or **long-press** on a touch screen, to open a menu of actions for the player, a library tile, a tag, a preset, a playlist, a source, a profile, or a notification.

### Playing

- **Random**, the dice button, plays something at random from the library, following your filters and randomization options.
  - **Play behavior** in Settings decides whether the pick, or a file played from the library, goes right after what's playing, ahead of anything queued (**Insert**, at first), or at the end of your queue (**Jump**).
- **Previous** and **Next** step through your queue: what's played, what's playing, and what's queued after it. Next at its end picks something new at random, which joins the queue.
  - With Autoplay on, random picks fill the end of your queue ahead of time, each marked with a dice, so you can see what's coming and remove or move any before it plays. **Pick ahead** in Settings sets how many files follow the one playing, and 0 turns it off. Files you add go before the picks.
  - **The Queue tab** shows your queue on its **Queue** tab as a grid of thumbnails, as the Library does, opening on what's playing, with what's played dimmed. Tap a file to play it. Its **Playlists** tab holds your saved playlists, as [Playlists](#playlists) describes.
  - Hold Ctrl and scroll, or pinch with two fingers, to make the queue's thumbnails bigger or smaller. The queue keeps its own size, apart from the Library's.
  - Drag a file to move it in the queue: the thumbnails move apart to show where it lands. Drag it off the grid and let go to remove it from the queue. On a touch screen, rest your finger on it for a moment before you drag; a quick swipe still scrolls.
  - Right-click a file in the queue, or long-press it, for its menu: **Play next** and **Add to queue** queue it again, right after what's playing or at the end, and **Remove from queue** takes it out. Removing what's playing stops it, and **Play** then goes on with the file after it.
  - Select files in the queue as you do in the Library, with the check circle at a thumbnail's top left, **Select** in its menu, or Ctrl-click or Shift-click. While you're selecting, tapping a file selects it instead of playing it, its menu acts on every selected file, and dragging one moves them all together, or removes them all.
  - The bar at the tab's foot shows how many are selected, and its three dots hold the selection's actions, **Clear selection**, **Remove duplicates…**, shown while a file is queued twice, which asks first and keeps one copy of each file, the one playing for what's playing, and **Clear queue**, which stops what's playing and removes everything, and asks first while files you haven't played would go and your queue isn't the playlist it came from, unchanged.
  - **Auto scroll**, also in the three dots, keeps what's playing in the middle of the grid as each file starts, so you see what just played and what's coming; scroll freely in between. It's on at first, and each device keeps its own.
  - The queue holds up to 999 files, or the **Max queue size** set in Admin. Once it's full, nothing more joins it, and what would add a file says so, until you clear the queue or remove files from it. Turn on **Drop oldest files automatically** in Settings' Playback section to have the oldest files you've played make room instead, so playback goes on.
  - On a touch screen, swipe right for previous and left for next.
- **Play/Pause** pauses a video, or a photo's timer.
- **Stop**, in the player's menu, the menu on the playing file's name in the top bar, or the square beside Current file in the Info tab, ends playback, keeping your queue but not your place in it, as most media players do: Play, a tap on the player, or Next starts the queue from its first file, and a tap on a file in the queue plays that file. To keep your place, pause instead.
- **Resuming:** ReelRoulette remembers where you left each video, on every device. Playing it again picks up there, on any device, however it plays: from the library, by stepping to it with Previous or Next, or when a random pick lands on it.
  - A video you watch to its last part counts as finished and starts from the beginning next time. A place in a video's first part isn't kept, and short videos keep none. The admin section's **Resume** card sets these, or turns resuming off.
  - A Library tile shows how far into a video you got with a thin bar along its bottom, filled orange up to where you left it over a dark gray track, as the time bar is.
  - **Clear resume points…** in the Library's menus makes videos start from the beginning again.
- **Plays:** a video counts as played once you watch it to its last part, the part where it counts as finished, so a video you skip records no play. A photo counts once its **Advance after** time has run, with autoplay on or off.
- Reloading the page brings back your queue and what was playing, at the same place, and the admin section if it was open. Files that have left the library since drop out of the queue. The browser may hold a video paused until you tap it. A new tab, or starting the installed app afresh, opens with nothing playing.
- Drag the **time bar** to move through a video. On a photo, it shows the photo's timer.
- Double-tap the left or right half of the player to jump back or forward by the **Seek step**.
- Change the volume with the volume slider, the scroll wheel over the player, or two fingers dragged up or down on it.
  - On an iPhone or iPad with **Enhanced audio** off, there's no volume slider: use the device's own volume buttons.
- **Autoplay** moves on to the next item by itself.
  - **Autoplay mode** in Settings chooses between **Normal**, where photos advance after the timer and videos play to the end, and **Timer**, where every item advances after the timer.
  - **Advance after** sets the timer, 10 seconds at first, and how long a photo shows before it counts as played.
- **Repeat** steps through off, **Repeat all**, and **Repeat one**, each device keeping its own.
  - **Repeat all** plays the queue over again: past its last file, autoplay and **Next** go back to its first, and **Previous** at its first file goes to its last. **Random** and **R** still pick at random.
  - With just one file in the queue, Repeat all repeats that file as Repeat one does, and the button switches between off and Repeat one.
  - **Repeat one** repeats what's playing. With **Repeat one stops autoplay** on, as it is at first, an item on Repeat one never advances.
- **Loop** repeats part of a video. Right-click or long-press the video and choose **Loop**, then drag the markers on the time bar to where the part starts and ends.
  - You can also right-click or long-press the time bar and choose **Set loop start at** or **Set loop end at**, or press **I** or **O** while it plays.
  - Choose **Loop** again, or **Turn off loop** on the time bar, or press **X**, to turn it off. Playing another file turns it off too.
- **Fullscreen** fills the screen with the player.
- **Ambient mode**, on at first, fills the black space around the picture with a soft glow of its colors.
- **Enhanced audio**, on at first, processes the sound in ReelRoulette:
  - **Loudness normalization**, on at first, evens out loudness between videos.
  - **Compression**, off at first, evens it out within a video.
  - Surround sound plays folded into stereo, dialogue included. For 7.1 sound, browsers allow this only over HTTPS, as [Installing ReelRoulette as an app](#installing-reelroulette-as-an-app) sets up, or when opened at localhost on the server computer; elsewhere 7.1 sound plays only its front left and right.
- **Auto-Pause** in Settings pauses playback while a panel is open, and plays on when it closes:
  - **Responsive**, at first, pauses only while the panel or the admin section covers the player, not while panels sit beside it.
  - **Always** pauses while any panel is open.
  - **Never** keeps playing.

### Rating, favorites, and the blacklist

- Press the **star** to show five stars over the player, then tap or drag to rate what's playing. Half stars work too.
  - Tap the first star's left edge to clear the rating.
  - The star turns orange and shows the rating when the item has one.
- The **heart** adds what's playing to your favorites, and the **thumbs-down** adds it to the blacklist. Each turns orange while it's on.
- Blacklisted files are left out of Random and the Library from the start, and **Clear all filters** keeps them out. The Filter tab can show only them instead.
- Filters can also show only favorites, or ask for a minimum rating.
- The Info tab shows each file's rating, plays, its title and release date, and other details, and lets you change its rating and edit its metadata.
  - Its **Selected file** always shows what you've selected in the Library. **Show info** or **Edit metadata…** on one tile selects that tile, and **Clear selection** beside Selected file ends the selection there too.
  - With two or more files selected in the Library, its **Selected files** shows them together: each detail they share, **Mixed** where they differ, and their plays and durations added up.

### Titles and other metadata

- Each file can have a title and a release date, written like 1977-05-25. ReelRoulette keeps them in its library and never changes the files.
- In the Info tab, the pencil, **Edit metadata**, beside Current file or Selected file turns them into fields. The floppy disk, **Save**, keeps your changes, and the curved arrow, **Discard changes**, drops them.
- **Edit metadata…** in a tile's menu, the selection's menu, or the player's menu opens the Info tab ready to edit.
- With several files, every field starts at **Keep current**. A field you type in changes on every file, its **X** clears it on every file, and the curved arrow puts it back to Keep current.
- A file with a title shows it in place of its file name, and a file without one shows its file name without the extension. Clear the title to show that name again.
- A file without a title starts its **Title** field at the name it shows, ready to change. Leave it as it is, or empty it, and the file keeps showing that name.
- **Copy title** copies the name a file shows, and **Copy name** its whole file name, in the menus of a tile, the player, the playing file's name, and the Info tab.

### Movies from TMDB

- ReelRoulette can fill in your movies' titles, release dates, genres, directors, collections, and editions from TMDB, The Movie Database.
- Set the folder of your movies to hold them: in the admin section's **Sources** card, **Edit** the folder and set **Holds** to **Movies**.
- Name each movie with its TMDB id, `{tmdb-N}`, in its file name or its own folder's name, and its edition, if any, with `{edition-X}` in its file name, such as `Arrival (2016) {tmdb-329865}/Arrival (2016) {edition-Theatrical}.mkv`. A video in a folder below the movie's own, such as an extra, isn't a movie.
- Give ReelRoulette your own TMDB token: sign in to themoviedb.org, copy the **API Read Access Token** from the API page of your account's settings, and save it in the admin section's **TMDB** card. It goes only to TMDB, with the ids of the movies being fetched.
- Each refresh then fetches the movies that are new, renamed to another id or edition, or fetched more than six months ago. A movie gets its title and release date, and tags in **Genre**, **Director**, **Collection**, and **Edition**, categories ReelRoulette adds if you don't have them.
- TMDB's values replace a movie's title, release date, and tags in those four categories at each fetch, so change them on TMDB rather than in ReelRoulette. The movie's other tags stay as they are.
- **Fetch from TMDB** in a tile's menu, the selection's menu, or the player's menu fetches a movie at once, such as after you correct its id.
- Each fetch also brings the movie's poster, which its tiles in the **Library** and the **Queue** show in place of a frame of the video. Turn off **Show movie posters** in the Settings tab's Appearance to show the frames instead. A movie TMDB has no poster for shows its frame either way.
- When TMDB can't be reached or refuses the token, the refresh says so in its summary, and the next refresh tries again.

### Browsing the library

- The **Library** tab shows your library as a grid of thumbnails, with how many are shown out of the total.
- Tap a tile to play it.
- Drag a tile into the **Queue** tab's grid to add it to the queue where you drop it, without playing it: the queue's thumbnails move apart to show where it lands. On a touch screen, rest your finger on the tile for a moment before you drag; a quick swipe still scrolls. Drag a selected tile to add every selected file, in the order the Library shows them.
  - When the Queue tab isn't showing, hold the tile over its icon for half a second to show it, then drop the tile in its grid, or drop the tile on the icon to add it at the end of the queue.
- **Search…** finds files whose title, name, or folder contains the text.
- The sort menu orders the grid by **Name**, **Last played**, **Play count**, **Duration**, **Date added**, **Date created**, **Rating**, or **Release date**, and the button beside it turns the order around.
- Hold Ctrl and scroll, or pinch with two fingers, to make the thumbnails bigger or smaller.
- The **Filters:** and **Random:** lines sum up the filters and randomization options in use. Tap one to open its tab.
- The **Preset:** menu applies a saved filter preset at once.
- **Hide controls & filters** makes room for more tiles.

### Selecting several files

- With a mouse, point at a tile to show its check circle at the top left, and click it, or Ctrl-click or Shift-click the tile, to start selecting. Shift-click selects a range.
- On a touch screen, long-press a tile and choose **Select**. While you're selecting, tapping a tile adds it to the selection instead of playing it.
- The selection bar shows how many are selected, with **Select all**, **Clear selection**, and a menu of actions for the selection, the three dots:
  - **Play next** puts them right after what's playing, and **Add to queue** at the end of your queue, in the order the Library shows them, without playing them. If some are already in your queue, ReelRoulette asks first, and **Add without** adds only the others. Dragging files into the queue, and a playlist's **Add to queue**, ask the same.
  - **Add to favorites**, **Remove from favorites**, **Add to blacklist**, and **Remove from blacklist**.
  - **Rate…** rates them all at once.
  - **Edit tags…** opens the Tags tab on them.
  - **Edit metadata…** opens the Info tab on them, to change their metadata at once.
  - **Show info** opens the Info tab on them, showing them together.
  - **Clear playback stats…** forgets their plays.
  - **Clear resume points…** forgets where you left them, so they start from the beginning, leaving their plays.
  - **Delete files…** deletes them from disk for good, after asking you. From another device it first asks for the control token.
- Right-clicking or long-pressing one tile gives the same actions for that file, plus **Copy title**, **Copy name**, **Copy path**, and **Show in File Manager**.
  - **Show in File Manager** opens the file's folder on the server computer, so it appears only when you use ReelRoulette on the server computer itself.

### Tags

- The **Tags** tab edits the tags of what's playing, or of the files you chose with **Edit tags…** in the Library.
- Tags belong to categories, which you can expand, collapse, and drag into the order you like.
  - Two categories can each have a tag of the same name, such as one person in both People and Director. Within one category, each name is used once.
- Each tag has a **+** that adds it to the file and a **−** that removes it.
  - With several files, a green tag means they all have it, and an orange one means only some do.
- To make a tag, choose its category at the foot of the tab, type its name in **New tag name**, and press the **+** beside it, **Add tag**. The **+** before the category, **Add category**, makes a new category.
  - Making a tag doesn't add it to the file: press the new tag's **+** too.
- Nothing is stored until you press **Save**, the floppy-disk icon at the foot. **Discard changes**, the curved arrow, undoes everything since the last save.
- Right-click or long-press a tag or a category for **Edit…** and **Delete…**.
  - A tag's **Edit…** renames it in its **Tag Name** field, and can move it to another category. Renaming or moving a tag onto the name of another tag in the category it ends in merges the two.
- **Auto Tag**, the sparkles at the top of the tab, finds files whose name, or a folder between the file and its source folder, contains a tag's name:
  1. Press **Scan Files**.
  2. Tick the files to tag in the results, or press **Select all**.
  3. Press **Apply**, which saves the tags at once.

### Filters

- The **Filter** tab chooses which files Random and the Library show.
- The tab has three sections: **General**, **Tags**, and **Presets**.
- **Basic Filters**, in General:
  - Favorites only or excluded, and blacklisted only or excluded. Blacklisted files are excluded at first.
  - Only never played, only unrated, and a minimum rating.
  - Only videos with known duration, only videos with known loudness, and only files this browser can play.
- **Media Type:** videos and photos, videos only, or photos only.
- **Sources:** which of your folders to include.
- **Audio Filter**, **Duration Filter**, and **Date Filter** narrow it by whether a video has sound, by length, and by when a file was added, created, or released: the last 7, 30, or 90 days or this year for added and created, this year, last year, or the last 5 or 10 years for released, or a custom range of days.
- The **Tags** section filters by tag: each tag's **+** includes it and its **−** excludes it. Each category's **Match mode** asks for all its chosen tags (AND) or any of them (OR), and **Combine categories using** asks for every category to match (AND) or any one (OR). Each category's **Search…** field narrows its tags to those holding what you type.
- Press **Apply** to use the changes. **Clear all filters**, the funnel with a line through it, starts over, still leaving blacklisted files out.
- A combination that can't match anything, such as favorites only together with blacklisted only, is marked, and **Apply** waits until you fix it.

### Randomization

- The **Randomization** tab decides how Random picks.
- **Shuffle:** nothing repeats until everything has played, or until **Remember plays for** has passed, 30 days at first. **Reset now** starts a new cycle.
- **Spread by folder** skips the folders of recent picks.
- **Spread by tags** makes files that share tags with recent picks come up less.
- **Favor** gives more picks to files that were played less, added or created recently, or rated higher.
- Press **Apply** to use the changes.

### Presets

- A preset is a saved set of choices. The Filter, Randomization, and Settings tabs each have their own presets, in their **Presets** section.
- **Default** is always there and can't be changed.
- To make one, type a name under **Create New Preset From Current** and press its **+**, **Add preset**.
- Under **Choose Preset**, pick a preset, then press **Load**, the circling arrows, to put its values in the tab, or **Update**, the floppy disk beside it, to save the tab's values into it.
- **Manage Presets** reorders them by dragging.
- Adding, loading, updating, and reordering all wait for the tab's **Apply**, like its other changes.
- The Library's **Preset:** menu applies a filter preset at once.

### Playlists

- A playlist is a saved queue, kept on the server, so every device has it. The Queue tab's **Playlists** tab lists them, laid out as the Presets sections are, and everything on it saves at once.
- The Queue tab's heading names the playlist your queue came from, with a star once the queue differs from it, or **Unsaved**.
- To save your queue as a playlist, type a name under **Create New Playlist From Queue** and press its **+**, **Add playlist**. It keeps the filter preset the Library's **Preset:** menu shows.
- Under **Choose Playlist**, pick a playlist, then press **Load playlist**, the circling arrows, to make it your queue ready to play from its first file, stopping what plays and leaving the panel open, or **Update playlist**, the floppy disk, to save your queue over it. A playlist's **Play** plays it at once and closes the panel when it covers the player.
- Under your queue, **Save playlist**, the floppy disk, saves the queue as a new playlist or over one you pick, with a filter preset. It turns orange once your queue differs from the playlist it came from. **Discard changes**, the curved arrow, puts that playlist back, and what's playing keeps playing when the playlist has it.
- Each playlist's row has **Add to queue** and **Play**. Its menu also has **Update from queue**, **Remove duplicates…**, shown while it holds a file twice, **Edit…**, which renames it, picks its filter preset, and chooses the profiles that show it, **Copy name**, and **Delete…**. Drag a row by its handle to reorder.
- Playing or loading a playlist replaces your queue, asking first while files you haven't played would go and your queue isn't the playlist it came from, unchanged. It applies the playlist's filter preset, or your profile's default filter when your profile hides the preset or it's gone.
- A playlist bigger than **Max queue size** plays its first files, up to the size, and the playlist keeps the rest.
- A playlist leaves out files in folders your profile doesn't show, or that are turned off. Saving your queue over a playlist with such files drops them, so ReelRoulette asks first.

### Profiles

- A profile keeps its own settings, randomization options, and filter, and can show only some of your sources, tags, presets, and playlists. Each device remembers which profile it uses.
- Your profile's button, the colored circle at the top, opens the **Profiles** list. Choose one to switch to it.
  - Switching stops what's playing and clears your queue, so you start fresh with that profile's files. It asks first while files you haven't played would go and your queue isn't the playlist it came from, unchanged.
- **Add Profile** makes a new one, with a name, a color, and which sources, tags, presets, and playlists it shows.
- Right-click or long-press a profile to edit or delete it. The default profile can't be deleted.

### Settings and notifications

- The **Settings** tab holds the current profile's settings. Changes show at once, and **Apply** keeps them.
  - **Playback:** Autoplay mode, Advance after, Repeat one stops autoplay, Pick ahead, Seek step, Play behavior, and Drop oldest files automatically.
  - **Audio:** Volume step, Enhanced audio, Loudness normalization, and Compression.
  - **Player controls:** whether the controls hide after a few seconds, hide and show with a tap, or never hide.
  - **Appearance:** the theme (**System**, **Dark**, or **Light**), Ambient mode, names on tiles, movie posters on tiles, and seconds in times.
  - **Notifications:** whether popups show, for what, where, and for how long.
  - **Panel:** Auto-Pause.
  - **Touch:** Drag hold, how long a finger rests on a tile before dragging it, and Menu hold, how long a long-press takes to open a menu.
  - **Keyboard shortcuts:** the list of shortcuts.
  - **Diagnostics:** versions and connection details, to copy when reporting a problem.
  - **Developer:** Don't record plays in this profile, which leaves play counts and where videos were left as they were, and Show layout measurements.
- The **bell** at the player's top left counts unread messages and lists them, under **Now** for what's going on and **Recent** for past messages.
- Popups show short messages over the player for a few seconds. Swipe one sideways, or press its close button, to dismiss it.

### Keyboard shortcuts

Shortcuts work while you're not typing in a field and no dialog is open. Press **H** to see this list in Settings.

| Key | Action |
| --- | --- |
| K or Space | Play or pause |
| J / L | Seek back or forward |
| ← / → | Previous or next |
| R | Random |
| F | Favorite |
| B | Blacklist |
| Shift+1 to Shift+5 | Rate 1 to 5 stars |
| Shift+0 | Clear the rating |
| - / = | Rating down or up by half a star |
| A | Autoplay on or off |
| M | Mute |
| , / . | One frame back or forward, while a video is paused |
| I / O | Set the loop's start or end where the video is, turning the loop on |
| X | Turn off the loop |
| [ / ] | Volume down or up |
| T | Tags |
| S | Settings |
| P | Show or hide the panels |
| Shift+F | Fullscreen |
| H | These shortcuts |

### The admin section

- **Admin**, the shield button at the top right, opens the server's settings.
- On the server computer it opens at once. Other devices first ask for the **control token**:
  - It's shown in the **Control** card on the server computer, with **Show** and **Copy**.
  - A device that entered it stays signed in for 30 days, or until the server restarts.
  - On a server without a screen, it's `adminSharedToken` in the settings file, `core-settings.json`, described in [Where your data is kept](#where-your-data-is-kept).
- The admin section has two tabs, **Admin** and **Activity**. **Edit layout** lets you drag its cards into another order.
- **Server:** the version, how long the server has been running, and the library's size.
  - **Restart** and **Stop** restart or stop the server at once.
  - **Updates** checks for, downloads, and applies updates, as [Updating](#updating) describes.
- **Web access:** **Allow remote connections**, the **Port**, mDNS and the **LAN hostname**, **Authentication**, and the **Shared token**. Changes here apply after a restart.
- **Control:** the control token, the dev update channel, and **Launch Server on Startup**. Press its **Save** to keep a change. Changing the control token signs other devices out of the admin section.
- **TMDB:** your TMDB token, which movies take their titles and tags from, as [Movies from TMDB](#movies-from-tmdb) describes.
  - Paste it, then press **Save the token**, the check mark. ReelRoulette checks it with TMDB first. Afterwards the card says only that a token is set, never the token.
  - **Clear the token**, the bin, removes it, after asking.
- **Sources:** your library's folders.
  - Add a folder with **Add source**, the plus button, using its path on the server computer.
  - Each folder's checkbox turns it on or off, and **Edit** renames it, changes its media type or what it **Holds**, **Any files** or **Movies**, or removes it. Removing a folder takes its files out of the library but leaves them on disk.
  - After moving a folder's files somewhere else, such as to a new drive or share, change its **Path** in **Edit** to where they are now. Its files keep their tags, ratings, and play history. ReelRoulette refuses a path that holds none of the folder's files, and **Save** can't change the path while a refresh runs.
  - **Refresh sources**, the button with two arrows, scans every folder for new, changed, and removed files. It leaves out hidden files and folders, and the recycle bin, index, and snapshot folders of a NAS or a desktop, so moving a file into one removes it from the library. Folders the server isn't allowed to read are skipped, and the files already in the library from them stay, but moving a file into one removes it from the library too. A file removed from the library loses its tags, ratings, and play history.
- **Library refresh:** **Refresh Now**, and whether and how often the server refreshes by itself. **Clear All Playback Stats…** forgets every play.
- **Library transfer:** **Export Library** downloads your whole library, with its tags, presets, playlists, profiles, and play history. **Import Library…** replaces the library with an exported one, asking where each folder is on this server.
- **Backups:** how often the server backs up the library and its settings, and how many backups it keeps. **Restore…** on a backup puts it back, after backing up the library it replaces. The backups taken before an import, a restore, or an update that changed how the library is stored come first, marked "(before import)", "(before restore)", or "(before upgrade)".
- **Resume:** whether ReelRoulette remembers where you left each video, how much of a video's start saves no place, how much of its end counts it as finished, clearing its place and counting its play, the shortest video that keeps one, and how many days a place is kept.
- **Playback:** **Videos encoded at once**, how many videos ReelRoulette re-encodes at once for devices that can't play them as they are. Videos past it wait their turn to start. Lower it if playback stutters while several devices play.
  - **Max queue size**, the most files the queue holds on every device, from 100 to 9,999. A queue already bigger than a size you lower it to keeps its files and takes no more until it's under, unless Drop oldest files automatically makes room.
- **Duplicates:** **Scan** finds identical files, and the review lets you choose which copy to keep in each group. The copies you don't keep are deleted from disk, after asking you.
- **Activity:** the **Log Viewer**, which shows the server's log with filters, the devices connected now, **Playback sessions**, what each device is playing and whether it's being converted or waiting its turn, and **API events**, the server's recent incoming and outgoing events.

### Running in the background

- On a computer with a desktop, the server shows an icon in the system tray. Its menu has:
  - **Open ReelRoulette**, which opens ReelRoulette in your browser.
  - **Launch Server on Startup**, which starts the server when you sign in.
  - **Refresh Library**, **Restart Server**, and **Stop Server / Exit**.
- Without a desktop, such as on a server you reach over SSH, it runs without the tray. Use the admin section to restart or stop it.
- **Launch Server on Startup** is in the tray, where it takes effect at once, and in the admin section's **Control** card, where it takes effect when you press the card's **Save**.
  - On Windows it starts ReelRoulette when you sign in to Windows.
  - On Linux it adds ReelRoulette to your desktop's autostart, pointing at the AppImage where it was when you turned it on.
  - Only a desktop sign-in runs that autostart, so on a Linux server without a desktop it has no effect.

### Where your data is kept

ReelRoulette keeps its library, settings, backups, and log in its data folder, and its thumbnails in a second folder:

- **Windows:** the data folder is `%APPDATA%\ReelRoulette`, and thumbnails are in `%LOCALAPPDATA%\ReelRoulette\thumbnails`.
  - To open one, type its path, such as `%APPDATA%\ReelRoulette`, into File Explorer's address bar and press Enter.
- **Linux:** the data folder is `~/.config/ReelRoulette`, and thumbnails are in `~/.local/share/ReelRoulette/thumbnails`.
  - `~/.config` and `~/.local` are hidden folders in your home folder. Press Ctrl+H in most file managers to show them.

In the data folder:

- `library.db` is your library. While the server runs, `library.db-wal` and `library.db-shm` sit beside it and can hold the newest changes, so stop the server before you copy the data folder yourself.
- `core-settings.json` holds the server's settings, including the control token.
- `backups/` holds the library's and the settings' backups.
  - Before an update changes how the library is stored, the server backs up the library there first, as a `library.db.backup.*.before-upgrade` file, which the release before it can open.
- `last.log` is the server's log, which the admin section's Log Viewer shows. Older logs are `last.log.1` and so on.

## Troubleshooting

### Files show no length or thumbnail, or a refresh fails

- On Linux, install FFmpeg, as [What you need](#what-you-need) describes, then press **Refresh sources** in the admin section's **Sources** card. ReelRoulette needs both `ffmpeg` and `ffprobe`.

### The AppImage won't start

- Make sure the file is executable, as [Linux](#linux) describes.
- Install FUSE 2, as [What you need](#what-you-need) describes.
- Or run it with `--appimage-extract-and-run` after its path, which needs no FUSE.

### Movies don't get their titles from TMDB

- Check that the folder's **Holds** is **Movies** in the **Sources** card, and that it's turned on.
- Check that each movie's file name or own folder's name has its TMDB id, as `{tmdb-329865}`.
- Check the **TMDB** card says a token is set. A refresh's summary says "No TMDB token" or "TMDB refused the token" when the token is the problem.
- A movie TMDB doesn't know shows in the refresh's summary as one that couldn't be fetched. Correct its id, then use **Fetch from TMDB** on it.

### Files are missing, or can't be deleted

- The server reads your folders as the user it runs as, so that user needs permission to read them. A network share must be mounted where that user can read it.
- **Delete files…** needs permission to delete in the file's folder. Files it couldn't delete stay in the library, and a notice says how many.

### A video won't play, or sounds wrong

- Some formats play in one browser and not another. ReelRoulette converts a video this browser can't play, and says it can't play the file, or skips it during Autoplay, Next, and Random, only when the conversion fails too. **Only files this browser can play** in the Filter tab leaves out the files this browser can't play as they are.
- "This video couldn't load" usually means the server is waiting on a slow or disconnected drive or network share.
- If sound is missing or odd on one device, turn off **Enhanced audio** in Settings. ReelRoulette offers this itself when its audio processing fails.

### There's no tray icon

- The tray needs a desktop session. Without one, the server runs without the tray, and the admin section does everything the tray does.
- Plain GNOME, as on Fedora, shows no tray icons by itself. Install the **AppIndicator and KStatusNotifierItem Support** extension to see it. Ubuntu's GNOME already has it.

### The server won't start, or starts twice

- Only one server can run on the same port. If ReelRoulette is already running, for example because **Launch Server on Startup** started it, a second start stops, and you can open ReelRoulette in the browser as usual.
- On Linux, after moving the AppImage, turn **Launch Server on Startup** off and on again, so it starts the file from its new place.

### Other devices can't connect

- Check that **Allow remote connections** is on in the **Web access** card, and that the server was restarted after saving it.
- Use the server computer's address on your network, and make sure both devices are on the same network.
- On Windows, the firewall may block other devices. Windows asks about it after you turn on **Allow remote connections** and restart, naming the program as `ReelRoulette.ServerApp`: allow it on your private network. If you missed that question, allow port 45123 in Windows Defender Firewall.

### Android doesn't offer Install app

- Chrome installs ReelRoulette only over HTTPS with a trusted certificate. See [Installing ReelRoulette as an app](#installing-reelroulette-as-an-app).

### The admin section asks for a control token

- Other devices need the control token to open the admin section. It's in the **Control** card on the server computer, or in `core-settings.json`, as [The admin section](#the-admin-section) describes.

### ReelRoulette won't load after an update

- Install a release that worked, from GitHub Releases, over the one you have.
- If the update changed how the library is stored, the older release can't open the library, or restore a backup or import a library over it: the admin section says the library was saved by a newer version, and the server runs without it.
  - To go back to the library as it was before the update, restore it by hand, as [The library or settings went missing](#the-library-or-settings-went-missing) describes, with the newest `library.db.backup.*.before-upgrade` file. Changes made since the update, such as plays and tags, aren't in that backup.
  - Or install the newer release again, which opens the library as it is.

### The library or settings went missing

- After a power cut, the last few changes, such as tags or plays, may be missing. The library itself isn't damaged, so there's nothing to restore.
- When the server can't use its library, it keeps running without one, and the admin section says why. The **Backups** card's **Restore…** brings back a backup while the server runs.
- When the server can't read its settings file, it starts with default settings, which turn **Allow remote connections** off and make a new control token. To get your settings back, stop the server, copy the newest `core-settings.json.backup.*` file from `backups/` into the data folder as `core-settings.json`, and start the server again.
- If the admin section won't open, restore a library backup by hand:
  1. Stop the server.
  2. In the data folder, move `library.db`, `library.db.previous`, and `library.db.incoming`, each with any `-wal` and `-shm` file beside it, and any `library.db.refused*` files somewhere outside the data folder. Keep them until the restored library looks right.
  3. Copy the backup you want from `backups/`, usually the newest `library.db.backup.*` file, into the data folder as `library.db`. A backup saved by a newer version of ReelRoulette opens only in that version or later.
  4. Start the server. If the admin section still says there's no library, read its message there and in the Log Viewer.

### Finding out what went wrong

- The admin section's **Activity** tab has the **Log Viewer**, which shows the server's log. Filter it by level to see warnings and errors.
- The log is also `last.log` in the data folder.

## Documentation Map

- Building ReelRoulette from source, its scripts, and how to release it: `docs/dev-setup.md`
- Current implemented capability inventory: `CONTEXT.md`
- The product's lasting design decisions: `docs/design.md`
- Milestone planning and tracking: `MILESTONES.md`
- Changes too small for a milestone: `TODO.md`
- What changed and when, with the decisions behind it: `docs/history.md`
- Known bugs: `ISSUES.md`
- API contract and endpoint/event behavior: `docs/api.md`
- Domain-level implementation inventory: `docs/domain-inventory.md`
- Contributor and agent rules: `CLAUDE.md`

## Third-Party Components

ReelRoulette uses **FFmpeg** (including **ffprobe**) to read media files.

- **Windows** release **server** packages bundle **FFmpeg** and **ffprobe** from [BtbN's FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) (`win64-gpl`, FFmpeg `n9.0.2-17-g2a571b6068`), which is built with `--enable-gpl --enable-version3` and licensed under the **GNU GPL version 3** or later.
  - Its license text ships beside them as `runtimes/win-x64/native/FFmpeg-LICENSE.txt`, and is `licenses/GPL-3.0.txt` in this repository.
  - FFmpeg's source code is at [https://ffmpeg.org](https://ffmpeg.org), and the build's scripts are in the BtbN repository.
- **Linux** packages bundle **no** FFmpeg; install **ffmpeg** and **ffprobe** from your distribution.

ReelRoulette plays a converted video in a browser that doesn't play HLS streams itself, such as Firefox, through the light build of [hls.js](https://github.com/video-dev/hls.js), copyright Dailymotion, with parts derived from Brightcove's [videojs-contrib-hls](https://github.com/videojs/videojs-contrib-hls), licensed under the **Apache License 2.0**. Its license, and those of the other libraries the web app bundles, ship beside the web app as `wwwroot/third-party-licenses.md`.

ReelRoulette uses the [TMDB](https://www.themoviedb.org/) API for movies' metadata, with the token of the server's owner, but is not endorsed or certified by TMDB. The admin section's **TMDB** card shows TMDB's logo and notice.

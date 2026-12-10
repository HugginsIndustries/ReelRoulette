# ReelRoulette Design

The product's lasting design decisions: what it does and why. How the code does it is in `docs/architecture.md`, and when each decision was made is in `docs/history.md`. Entries follow the developer's writing rules: each has a bold name and states the decision as it stands now.

## Server problems

- **Server problems go to the bell.** A server state worth reporting only when something is wrong, such as running without a library or an unreadable settings file, shows as a lasting state in the bell's Now list, with a popup when the page connects. It never becomes a permanent line in an admin card; lines useful every day stay in their cards.

## Reloads

- **A reload picks up where the page was.** A reload, the page's own or one the user starts, reopens the item that was playing at its place, playing on when it played and the browser allows it, or else paused there until a tap, and counts no new play. One Auto-Pause held stays held while what covers the player shows again, and plays once it goes. It reopens the admin section too, on the page it showed.
  - This holds within the browser tab or app window that reloads: a new tab or a fresh start of the installed app starts empty, as a page always has.
  - The library's search, selection, and scroll position, and the Next and Previous history, start over.
- **An open page follows the server's build.** When the server starts serving another build of ReelRoulette, as after an update, each open page reloads itself to load it, so no page goes on running its old build against the new server. It reloads while a video plays too, since the user starts an update and the reload reopens the video.
  - A page where a reload would lose something the user made or is doing, such as a tab's unsaved changes, text typed and not yet added, an open dialog or the admin section, or a change still being saved, shows the update notice instead, and reloads itself as soon as nothing would be lost.
  - It never reloads while the server can't be reached, since the browser's error page would replace it, and an installed iOS app can't leave that page.

## Backups

- **An upgrade backs up the library first.** Before the server upgrades the library to a newer release's layout, it backs the library up as it is, whatever the backup settings, as an import or a restore backs up the library it replaces, so going back to the release before needs no backup the user made before updating. The backup is kept and listed with the ones an import or a restore takes, as "(before upgrade)". When it can't be written, the library isn't upgraded, and the server runs without it until a start can back it up.

## Metadata

- **Metadata lives in the catalog.** Each item can have a title and a release date, the two fields that apply to every kind of item, kept in the catalog and edited in the app, for one item or several at once. Editing metadata never touches the media files.
- **A title stands in for the file's name.** An item without a title shows its file's name without the extension: only an edited title is stored, and clearing it goes back to that name. Name order uses the title, or else the whole file name, and search matches the title as well as the file's name and path.
- **Titles name items, and file places keep the file's name.** Wherever the app names an item, such as the library's tiles, the now-playing line, the Info tab's headings, the Tags tab, and popups, it shows the title, or else that name. Places about the file itself keep the whole file name: Copy name and copying its path, showing it in the file manager, its path, duplicate review, Auto Tag, and messages about a file that couldn't play.
- **Copy title sits beside Copy name.** Every menu that names an item, the Library's for one file, the player's, the now-playing line's, and the Info tab's, offers Copy title, which copies the name the item shows, beside Copy name, which copies the whole file name, so either is a tap away.
- **Metadata is edited in the Info tab.** The Info tab shows an item's metadata beside its other details, and its Edit turns them into fields with Save and Discard changes, for the playing item, the selected item, or a multi-select selection. Edit metadata… in the library's and the player's menus opens the tab there, ready to edit, so metadata is read and changed in one place rather than in a dialog of its own.
- **An untitled item's Title starts at its file's name.** The editor starts an untitled item's Title at the name it shows, as text to edit rather than a placeholder, so a title is a few keystrokes from the name. Left as it is, or emptied, it stores nothing, so the item stays untitled and keeps following its file's name.
- **A bulk edit changes only the fields chosen.** Editing several items starts every field at Keep current. A field typed in is set on every item, its X clears it on every item, and its undo goes back to Keep current, so no item loses a value the edit didn't mean to change.
- **A release date is a whole day.** It's written and shown as YYYY-MM-DD, such as 1977-05-25, and typed as text, so a half-typed date is flagged rather than lost.
- **Release dates filter like the other dates, and sort.** The Filter tab's Released is a date filter like Added and Created, with its own presets, This year, Last year, Last 5 years, and Last 10 years, and a custom range of days. An item without a release date is outside every range, as a file without a date is outside every date range. The release date sort puts items without one first from oldest and last from newest, as the other sorts treat a missing value.
- **Genres, directors, collections, series, and editions are tags.** Metadata has no field for an item's genres, its directors or other creators, its collection or series, its edition, or the people in it: tags hold them, in categories such as Genre, Director, Collection, Series, and Edition, so they're filtered, edited, and hidden in profiles as every tag is, with no second system beside tags.

## Tags

- **A tag is known by its id.** Every tag has an id that never changes, as every category has, and items, filters, presets, and profiles hold a tag by its id, never by its name. Renaming a tag or moving it to another category changes only the tag, so nothing that holds it has to follow.
- **A tag's name is unique within its category.** Two tags in one category can't share a name, ignoring case, while tags in different categories can, since one name can mean different things in different categories, such as a person who is both in People and in Director.
- **Tags merge within a category.** Renaming or moving a tag onto a name another tag in its category has, ignoring case, merges it into that tag, which keeps its own Show in, so every item, filter, preset, and profile that held it holds that tag instead. This is how a duplicate tag gets fixed. A rename gives the tag merged into the new name, while a move keeps its own, since only the name typed is meant to change. Deleting a category moves its tags to Uncategorized, so one whose name Uncategorized already has merges into that tag the same way.
- **Tag lists group by category.** Wherever the app lists tags as rows or pills, they sit under their categories' headings: the Tags tab, the Filter tab, and the profile dialog, and also the Info tab's tags, for one file and for a selection, and Auto Tag's rows. So two tags of one name in different categories are told apart by where they sit.
- **A shared tag name shows its category in text.** Text that names a tag outside a list, such as the delete confirmation and duplicate review's cards, adds its category, as "Comedy (Genre)", only when another category has a tag of that name, so a library without shared names reads as it always has. A refusal of a duplicate within one category names that category instead, as "Genre already has a tag named "Comedy".", since the clash is within it.

## Sources

- **Sources are added and edited in one dialog.** Add Source and Edit Source are one dialog: the folder's path, the name, the media types, and what the source holds. So adding and editing a source look and work alike, and the card fits a phone.
- **A new source can be named at once.** Add Source's name may stay blank, which names the source after its folder, the name the field shows as its placeholder, so a source needs no rename after it's added.
- **A source's folder can change.** Edit Source changes a source's folder, for when its files move, such as to a new drive or share. The source keeps its items, with their tags, plays, ratings, and metadata, each at the same place inside the new folder. A folder is refused as adding a source refuses one, and also when it holds none of the source's files, since the next refresh would remove every item it can't find. A refresh running at the time refuses the change while it runs, since it would write the old folder's paths back.

## Movies

- **A source can hold movies.** A source's Holds choice, beside its media types, is Any files or Movies. In a source of movies, a video whose file name or own folder's name carries `{tmdb-N}` is that TMDB movie, matched exactly by its id. Any other file, such as an extra in a subfolder of the movie's folder, isn't a movie.
- **Movies take their metadata from TMDB.** A movie's title and release date come from TMDB, in English, and so do its genres, its directors, and its collection, as tags in Genre, Director, and Collection. Its edition comes from the `{edition-X}` in its file name, as a tag in Edition, such as Theatrical from `{edition-Theatrical}`. TMDB's names are kept whole, such as "Star Wars Collection". A movie's overview and cast aren't fetched.
- **Tag categories are added when needed.** A fetch finds Genre, Director, Collection, and Edition by their names, ignoring case, and adds one it doesn't find, after the other categories. A fetched name is the tag of that name in its own category, ignoring case, or else a new tag there, even when another category has a tag of that name. What a fetch adds shows in every profile.
- **TMDB's values win.** A fetch replaces the title and the release date, clearing either when TMDB leaves it empty, and replaces the movie's tags in Genre, Director, Collection, and Edition with the fetched ones, so a movie's edition always matches its file name. Its tags in other categories are left alone. Editing a movie's title, release date, or tags in those four categories lasts only until its next fetch.
- **A movie is fetched when it's new, renamed, or six months old.** A refresh fetches a movie never fetched, one whose path now names another TMDB id or edition, and one fetched more than six months ago, since TMDB's terms let an app keep its data for six months at most. Movies in a source that's turned off aren't fetched, as the library doesn't show them. Fetch from TMDB, in the library's and the player's menus, fetches an item's or a selection's movies at once.
- **A failed fetch waits for the next refresh.** TMDB failing never fails a refresh: the refresh's summary names what failed, and the next refresh tries again. A movie not yet fetched shows as any item without a title does.
- **The TMDB token is the server owner's own.** Admin's TMDB card takes the owner's own TMDB API Read Access Token, which TMDB checks as it's saved. The token is never shown again or logged, and it goes only to TMDB, with the ids of the movies being fetched.
- **TMDB is credited.** Admin's TMDB card shows TMDB's logo, its notice that ReelRoulette uses the TMDB API but isn't endorsed or certified by TMDB, and a link to TMDB, as TMDB's terms ask.
- **Movie tiles show posters.** Appearance's Show movie posters, on by default and kept in the profile as every Appearance setting is, shows each movie's TMDB poster on its Library tile rather than a frame of the video, which makes browsing movies easier, and turned off, its frame. A movie without a poster shows its frame either way. Library tiles are the only place posters show: the Info tab shows no image, and duplicate review's cards keep the frame, since they compare files.
- **Posters come with each fetch.** Whenever a TMDB token is saved, whatever Show movie posters says, each fetch of a movie, the six-monthly one included, downloads its poster again at TMDB's `w342` size, 342 pixels wide, and a refresh downloads a poster that's missing. A movie keeps its thumbnail from a frame of the video too, so switching costs nothing.
- **A poster is kept six months at most.** A refresh removes a poster older than six months, with a token saved or not, since TMDB's terms let an app keep its data for six months at most. While a token is saved, the movie's six-monthly fetch downloads it again first.

## Info tab

- **Selected file is the Library's selection.** Selected file shows the Library tab's selection, following it as it changes, with or without Show info, and Show info or Edit metadata… on a tile makes that tile the selection, so the Library is selecting afterwards, and a tap on another tile adds it to the selection until the selection ends. Its card offers Clear selection, an icon button left of its Edit, which clears the Library's selection too, so a selection ends from either tab, and is disabled while nothing is selected, with Nothing selected as its tooltip.
- **A selection shows together.** Selected files shows several selected files as one summary: each row the value every file shares, or Mixed where they differ, and a total where values add up, such as plays and duration. The server works it out, so a selection of items this device hasn't loaded, such as the whole library's, shows the same, and quickly. A selection of one shows as that file, as Current file shows the playing one, with its path, rating, and menus, and edits as that file, starting at its values.

## Filter tab

- **A custom date range runs from 1800 to 2099.** Every date filter's custom range, Added's, Created's, and Released's alike, takes days from 1800, before the first films and recordings, so old releases can be filtered, up to 2099.
- **Each tag category can be searched.** Each tag category in the Filter tab has a Search… field at its top, which narrows its tags to those holding the typed text, ignoring case, so a long category such as Director or People stays quick to use. Filter by this tag clears the search of the category it opens.

## Profiles

- **Something new shows in every profile.** Creating a tag, a category, or a preset asks nothing about profiles, and it shows in every profile. Edit Tag's, Edit Category's, and Edit Preset's Show in hides it in chosen profiles afterwards, Profiles added later included.

## Player

- **Stop ends playback.** Stop puts the player back as a fresh page has it: nothing playing, Tap to play…, and the Next and Previous history started over. It's how playback ends, now that a reload brings it back. The playing item's menus, the player's and the now-playing line's, offer it, and so does an icon button in the Info tab's Current file card, left of its Edit, which is disabled while nothing plays, with Nothing playing as its tooltip.
- **A play counts once its media starts.** A video counts as played once it starts playing, and a photo once it shows, so a file that fails to load adds nothing to its plays, its last played, or the playback history. Picking the same play up again, as a loop, the player's recovery, a retry through the server's transcode, or a reload's reopen does, counts no new play.
- **The server chooses how each video plays.** Each play asks the server, which plays the file directly when the browser says it plays its container and codecs, remuxes it into a stream the browser plays when only the container is the problem, and transcodes it when a codec is, or when the browser failed to play it directly, since a browser can reject a file whose codecs it claims to play. Nothing remembers that failure, so each play of the file tries direct playback first.
- **Ctrl+wheel is reserved for the app's zoom.** The player cancels every wheel event over it, Ctrl+wheel and pinch included, so the browser never zooms the page there. Ctrl+wheel will drive the app's own zoom once that's built.

## Resuming

- **A video played again resumes where it was left.** The server keeps where each video was left, so playing it again from the Library, or stepping back to it through Next and Previous, resumes it there, on any device. A random pick starts from the beginning, since a pick that lands mid-video would be odd, and a reload keeps its own place, as A reload picks up where the page was says.
- **Library tiles show where a video was left.** A Library tile of a video with a saved place shows a thin bar along its bottom that reads as a partly filled progress, as the scrub bar does: a dark gray track all the way across, in the scrub bar's own gray, filled in the app's orange up to how far through the video the saved place is, so videos started and not finished stand out while browsing.
- **A place near either end isn't kept.** As A video played again resumes where it was left keeps places, one in a video's first part changes nothing, keeping any place already saved, one in its last part counts the video as finished and clears its place, and a video shorter than a few minutes keeps none, so a skipped clip or a finished film leaves no bar. The resume settings set each end's share and the minimum length, as The resume settings shape resuming says.
- **The resume settings shape resuming.** The admin section's Resume settings set each end's share, 5% at the start and 10% at the end at first, and the minimum length, 5 minutes at first, as Jellyfin's defaults are, and how long a place is kept after it was last saved, a year at first. They can turn resuming off, which saves and resumes nothing and keeps the saved places for when it's back on.
- **A place settles as playback does.** A video's place saves as it plays, and settles, telling every device's Library tiles, as it pauses, is left for another play, ends, or the page goes. Stop keeps the place, as a pause does, so a video stopped on one device picks up on another. A looping video saves by the same rules, with no case of its own: a pass through its end clears its place as a finish does, and it keeps a place again once past its start.
- **Clear resume points is its own action.** Clear resume points… in the Library's selection menu and a tile's menu clears the chosen videos' saved places, asking first, and Clear playback stats… leaves them, so either can be cleared without the other.
- **Don't record plays saves no places either.** While Don't record plays in this profile is on, playing leaves the saved places as they were, as it leaves play counts.

## Side panels

- **Tabs sit in up to two side panels.** The tabs sit in a panel on the left or the right of the player, at most two panels, each showing one of its tabs at a time. Any tab can sit on either side.
- **Dragging a tab moves it.** Tab icons drag smoothly, by mouse and by touch: within a row to reorder them, or to the other side of the player to move the tab there, which opens a panel on that side, outlined where it will sit as the tab comes over that place. Dragging out a panel's last tab hides that panel. A tap on a tab still switches to it.
- **Dragging a panel moves it to the other side.** A thin grip along a panel's top edge drags the whole panel to the other side of the player, an outline showing where it will sit beside the player, and dragged onto a side that already has a panel, the two swap sides.
- **A tab shows in its own panel.** Showing a tab, from a menu, a link, or a shortcut, shows it in the panel that holds it, opening that panel, and leaves the other panel as it is.
- **Each panel opens on its own.** Each panel has its own open and close button on the player, on its own side, and the button's unsaved-changes dot covers only its own panel's tabs.
- **P hides or shows every panel.** While any panel is open, P closes every open panel; while none is, it opens every panel that has tabs.
- **The player keeps its minimum width.** Both panels resize by their handles, and once the player is at its minimum width, widening one panel shrinks the other.
- **Narrow screens merge the panels.** When the window is too narrow for two panels, they merge into one panel beside the player, on the right until its grip drags it to the left. Its tab row lists the left panel's tabs, a thin divider, and the right panel's tabs, each side in its order, and dragging a tab across the divider moves it to the other side. Widening the window brings both panels back as they were. Below the width one panel needs, the merged panel covers the screen as an overlay.
- **The merged panel follows the two panels.** It is open while either panel is, and shows the tab of the panel shown last, or the other panel's while that one is closed, so a phone reopens on the tab it was on. Its Close and its button close both panels, since closing one would leave it open on the other's tab, and its button opens the panel shown last. While both panels hold tabs, its side and width are its own, so moving or resizing it leaves the two panels as they were; while one panel holds every tab, it is that panel, on its side at its width, so the one panel keeps its place and width at every window size, and a drag across its divider never moves it.
- **Each device keeps its own layout.** Which tabs sit on which side, their order, the panels' widths, and which panels are open stay on each device, and there's no setting for them: the layout is whatever the user drags. A device starts with every tab on the right.

## Keyboard

- **Escape is the browser's.** The app gives Escape no job: it closes no dialog, menu, popover, or panel, ends no selection, and leaves no pseudo-fullscreen. Each closes by its own buttons, a press outside it where it has one, or Android's back gesture for a dialog. The browser's own Escape still leaves fullscreen and works in text fields, except while an in-app dialog is open: the dialog takes every Escape, its own text fields' included, so the browser can't close it.

## Open questions

- **When a skipped play counts.** A play counts once its media starts, as A play counts once its media starts says, so skipping through random picks records a play for each skipped video. A play could count only once a share of the video has played, as the resume windows do; the share, and how it applies to photos and short clips, are to settle.

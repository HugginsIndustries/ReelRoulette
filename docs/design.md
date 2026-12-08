# ReelRoulette Design

The product's lasting design decisions: what it does and why. How the code does it is in `docs/architecture.md`, and when each decision was made is in `docs/history.md`. Entries follow the developer's writing rules: each has a bold name and states the decision as it stands now.

## Server problems

- **Server problems go to the bell.** A server state worth reporting only when something is wrong, such as running without a library or an unreadable settings file, shows as a lasting state in the bell's Now list, with a popup when the page connects. It never becomes a permanent line in an admin card; lines useful every day stay in their cards.

## Metadata

- **Metadata lives in the catalog.** Each item can have a title, a year, a genre, a creator or artist, an album or series, an edition, and a comment, kept in the catalog and edited in the app, for one item or several at once. Editing metadata never touches the media files.
- **A title stands in for the file's name.** An item without a title shows its file's name: only an edited title is stored, and clearing it goes back to the name. Name order uses the title, or else the file's name, and search matches the title as well as the file's name and path.
- **Titles name items, and file places keep the file's name.** Wherever the app names an item, such as the library's tiles, the now-playing line, the Info tab's headings, the Tags tab, and popups, it shows the title, or else the file's name. Places about the file itself keep the file's name: copying its name or path, showing it in the file manager, its path, duplicate review, Auto Tag, and messages about a file that couldn't play.
- **Metadata is edited in the Info tab.** The Info tab shows an item's metadata beside its other details, and its Edit turns them into fields with Save and Discard changes, for the playing item, the selected item, or a multi-select selection. Edit metadata… in the library's and the player's menus opens the tab there, ready to edit, so metadata is read and changed in one place rather than in a dialog of its own.
- **A bulk edit changes only the fields chosen.** Editing several items starts every field at Keep current. A field typed in is set on every item, its X clears it on every item, and its undo goes back to Keep current, so no item loses a value the edit didn't mean to change. Genre and Creator change by values instead, as **Genre and creator are edited as values** says, and their X still clears them on every item.
- **People stay tags.** Metadata has no field for the people in an item; tags hold them. A movie's cast isn't fetched from TMDB.
- **Year filters by a range and sorts.** A year filter keeps a range of years, either end open, and an item without a year is outside every range, as a file without a date is outside every date range. The year sort puts items without a year first from oldest and last from newest, as the other sorts treat a missing value.
- **Genre and creator hold several values.** Genre and Creator each hold several values in one field, split on commas and semicolons, each trimmed, and matched ignoring case: "Science Fiction, Horror" is the two genres Science Fiction and Horror. Values that differ only in case are one value, shown in the spelling most of its items use. The field stays plain text, such as "Science Fiction, Horror", and adding or removing a value rewrites it joined with ", ", each value once. They replace tags as the way to record genres and creators.
- **Genre and creator filter by include and exclude lists.** The Filter tab has an include list and an exclude list for each of Genre and Creator, offering the values the profile's sources hold, and a value is added to either list or removed as quickly as a tag. An item matches an include list when it holds any value on it, and is left out when it holds any value on an exclude list; an empty list doesn't filter, and an item without the field matches no include list. Presets keep and match the lists, and they apply to browse, counts, and random selection, as every filter does.
- **Genre and creator are edited as values.** The Info tab edits Genre and Creator as the Tags tab edits tags: the edited items' values show as chips, a value is added or removed with a tap, and typing suggests the values the profile's sources hold. Across a selection, a value only some of its items hold offers both add and remove, and adding or removing a value leaves each item's other values as they were.
- **Edition is metadata.** Each item can have an edition, such as Theatrical, shown in the Info tab and in a selection's summary and edited there like the other fields. Tiles and every other place that names an item show its title alone, without the edition, and the library doesn't filter or sort by it.

## Movies

- **A source can hold movies.** A source's Holds choice, beside its media types, is Any files or Movies. In a source of movies, a video whose file name or own folder's name carries `{tmdb-N}` is that TMDB movie, matched exactly by its id. Any other file, such as an extra in a subfolder of the movie's folder, isn't a movie.
- **Movies take their metadata from TMDB.** A movie's title, release year, genres, directors as its creators, collection as its album or series, and overview as its comment come from TMDB, in English, and its edition from the `{edition-X}` in its file name, such as Theatrical from `{edition-Theatrical}`. TMDB's names are kept whole, such as "Star Wars Collection".
- **TMDB's values win.** A fetch replaces those fields whole, clearing any TMDB leaves empty, and sets the edition from the file name, clearing it when the name has none, so a movie's edition always matches its file name. Editing a movie's metadata in the app lasts only until its next fetch.
- **A movie is fetched when it's new, renamed, or six months old.** A refresh fetches a movie never fetched, one whose path now names another TMDB id or edition, and one fetched more than six months ago, since TMDB's terms let an app keep its data for six months at most. Fetch from TMDB, in the library's and the player's menus, fetches an item's or a selection's movies at once.
- **A failed fetch waits for the next refresh.** TMDB failing never fails a refresh: the refresh's summary names what failed, and the next refresh tries again. A movie not yet fetched shows its file name, as any item without a title does.
- **The TMDB token is the server owner's own.** Admin's TMDB card takes the owner's own TMDB API Read Access Token, which TMDB checks as it's saved. The token is never shown again or logged, and it goes only to TMDB, with the ids of the movies being fetched.
- **TMDB is credited.** Admin's TMDB card shows TMDB's logo, its notice that ReelRoulette uses the TMDB API but isn't endorsed or certified by TMDB, and a link to TMDB, as TMDB's terms ask.
- **A movie's thumbnail is its poster.** A movie's tile shows its TMDB poster rather than a frame of the video, which makes browsing movies easier. A movie TMDB has no poster for keeps a frame.

## Info tab

- **A selection shows together.** Selected files shows several selected files as one summary: each row the value every file shares, or Mixed where they differ, and a total where values add up, such as plays and duration. The server works it out, so a selection of items this device hasn't loaded, such as the whole library's, shows the same, and quickly. A selection of one shows the same way, its own values. Show info on a selection shows it there, as Show info on one file shows that file.

## Player

- **Ctrl+wheel is reserved for the app's zoom.** The player cancels every wheel event over it, Ctrl+wheel and pinch included, so the browser never zooms the page there. Ctrl+wheel will drive the app's own zoom once that's built.

## Side panels

- **Tabs sit in up to two side panels.** The tabs sit in a panel on the left or the right of the player, at most two panels, each showing one of its tabs at a time. Any tab can sit on either side.
- **Dragging a tab moves it.** Tab icons drag smoothly, by mouse and by touch: within a row to reorder them, or to the other side of the player to move the tab there, which opens a panel on that side. Dragging out a panel's last tab hides that panel. A tap on a tab still switches to it.
- **Dragging a panel moves it to the other side.** A thin grip along a panel's top edge drags the whole panel to the other side of the player, and dragged onto a side that already has a panel, the two swap sides.
- **A tab shows in its own panel.** Showing a tab, from a menu, a link, or a shortcut, shows it in the panel that holds it, opening that panel, and leaves the other panel as it is.
- **Each panel opens on its own.** Each panel has its own open and close button on the player, on its own side, and the button's unsaved-changes dot covers only its own panel's tabs.
- **P hides or shows every panel.** While any panel is open, P closes every open panel; while none is, it opens every panel that has tabs.
- **The player keeps its minimum width.** Both panels resize by their handles, and once the player is at its minimum width, widening one panel shrinks the other.
- **Narrow screens merge the panels.** When the window is too narrow for two panels, they merge into one panel on the right. Its tab row lists the left panel's tabs, a thin divider, and the right panel's tabs, each side in its order, and dragging a tab across the divider moves it to the other side. The merged panel can be dragged to the left, and widening the window brings both panels back as they were. Below the width one panel needs, the merged panel covers the screen as an overlay.
- **Each device keeps its own layout.** Which tabs sit on which side, their order, the panels' widths, and which panels are open stay on each device, and there's no setting for them: the layout is whatever the user drags. A device starts with every tab on the right.

## Keyboard

- **Escape is the browser's.** The app gives Escape no job: it closes no dialog, menu, popover, or panel, ends no selection, and leaves no pseudo-fullscreen. Each closes by its own buttons, a press outside it where it has one, or Android's back gesture for a dialog. The browser's own Escape still leaves fullscreen and works in text fields.

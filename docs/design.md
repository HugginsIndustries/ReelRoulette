# ReelRoulette Design

The product's lasting design decisions: what it does and why. How the code does it is in `docs/architecture.md`, and when each decision was made is in `docs/history.md`. Entries follow the developer's writing rules: each has a bold name and states the decision as it stands now.

## Server problems

- **Server problems go to the bell.** A server state worth reporting only when something is wrong, such as running without a library or an unreadable settings file, shows as a lasting state in the bell's Now list, with a popup when the page connects. It never becomes a permanent line in an admin card; lines useful every day stay in their cards.

## Metadata

- **Metadata lives in the catalog.** Each item can have a title, a year, a genre, a creator or artist, an album or series, and a comment, kept in the catalog and edited in the app, for one item or several at once. Editing metadata changes only the catalog; writing it to the files is a separate sync step.
- **A title stands in for the file's name.** An item without a title shows its file's name: only an edited title is stored, and clearing it goes back to the name. Name order uses the title, or else the file's name, and search matches the title as well as the file's name and path.
- **People stay tags.** Metadata has no field for the people in an item; tags hold them.
- **Year filters by a range and sorts.** A year filter keeps a range of years, either end open, and an item without a year is outside every range, as a file without a date is outside every date range. The year sort puts items without a year first from oldest and last from newest, as the other sorts treat a missing value.

## Player

- **Ctrl+wheel is reserved for the app's zoom.** The player cancels every wheel event over it, Ctrl+wheel and pinch included, so the browser never zooms the page there. Ctrl+wheel will drive the app's own zoom once that's built.

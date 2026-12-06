# ReelRoulette Design

The product's lasting design decisions: what it does and why. How the code does it is in `docs/architecture.md`, and when each decision was made is in `docs/history.md`. Entries follow the developer's writing rules: each has a bold name and states the decision as it stands now.

## Server problems

- **Server problems go to the bell.** A server state worth reporting only when something is wrong, such as running without a library or an unreadable settings file, shows as a lasting state in the bell's Now list, with a popup when the page connects. It never becomes a permanent line in an admin card; lines useful every day stay in their cards.

## Player

- **Ctrl+wheel is reserved for the app's zoom.** The player cancels every wheel event over it, Ctrl+wheel and pinch included, so the browser never zooms the page there. Ctrl+wheel will drive the app's own zoom once that's built.

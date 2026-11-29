# ReelRoulette design mockup

An interactive mockup of the app's whole visible UI, approved before the v0.15.0 milestones that build it. From v0.15.0 on it is kept matching the shipped app: each milestone that changes the app's look or behavior updates it, including where the app had to differ from the approved design. It is not part of the WebUI build.

- `index.html` links the pages and lists the numbers set with them.
- `layout.html` shows the main page:
  - the header, with its profile button and picker, Add Profile and Edit Profile, and how a profile limits the tabs to its sources, tags, categories, and presets;
  - the player with its controls and the loop markers on its scrub bar, its notifications bell with the messages it keeps across reloads, and its indicator for lasting states, the update notice among them, and the popups;
  - the side panel on either side of the player, with its resize handle, or as the full-screen overlay at phone widths;
  - the Library, Tags, Stats, Filter, Randomization, and Settings tabs, with multi-select and bulk actions in the Library;
  - the right-click menus across the page, which a long press opens on a touch screen;
  - the Settings tab's Developer section, with Counts disabled on the player and the live layout measurements;
  - the in-app dialogs, the keyboard shortcuts, and the volume control;
  - what Auto-Pause does, shown by a stand-in video that plays;
  - random picks and the play history, how each server situation looks, and each lasting state and kind of notification, set from the magenta Mockup tab;
  - admin, which the header's admin icon opens over the whole window, with its cards, Edit Layout, the Activity page, duplicate review, and the control token prompt from another machine.
- `recovery.html` shows the server's plain recovery page, for when the WebUI's files are missing or broken.
- `validation.html` shows each state of the field validation pattern.

Magenta dashed boxes and the mockup controls are not part of the design, except Counts disabled and the layout measurements, which ship in that look as the app's developer style and stay showing when Hide mockup notes is on. Every screen is approved, and each decision is recorded in the milestone in `MILESTONES.md` that builds it. Where the shipped app differs from the approved design, that milestone's evidence says so.

## Opening them

On a desktop, open `index.html` in a browser.

A phone may not run a page opened as a local file, so serve the folder and open it over the LAN. From the repository root:

```sh
python3 -m http.server 8000 --bind 0.0.0.0 --directory docs/mockups/reelroulette
```

Then open `http://<this computer's LAN address>:8000/` on the phone, and stop the server with Ctrl+C when done.

## Changing them

Each page is self-contained: styles, script, icons, and the logo are inlined, so it opens without the WebUI or a network. The build reads the logo from the repository's `assets/logo/`. The pages are built from the sources in `build/`:

- `common.css` and `common.js` are shared by every page. They hold the WebUI's theme tokens, the field validation pattern, and the dialog component.
- `*.src.html` are the pages, with placeholders for the shared parts, except `admin.src.html`, which holds admin's styles, markup, and script for the build to put into `layout.html` at its three admin placeholders.
- `icons.json` holds the icon font, cut down to the icons the pages use, and their codepoints.

After editing a source, rebuild the pages:

```sh
python3 docs/mockups/reelroulette/build/build_pages.py
```

To use an icon that isn't in `icons.json`, add its name to `ICONS` in `build/build_font.py`, run that script, then rebuild. The script cuts the WebUI's Material Symbols font and needs [fontTools](https://github.com/fonttools/fonttools).

`build/check.mjs` is a smoke check that runs in a few seconds. It loads each page in happy-dom at a desktop and a phone width, opens the main panels, tabs, and dialogs, plays an item on the main page, and fails on any script error. It opens the main page as `layout.html?instant`, which skips the mockup's waits, such as the library's loading. It checks no behavior and does no layout, so how the pages look and behave is judged in the user's review on their devices. It uses the WebUI's dev dependencies, so run `npm install` in `src/clients/web/ReelRoulette.WebUI` first:

```sh
node docs/mockups/reelroulette/build/check.mjs
```

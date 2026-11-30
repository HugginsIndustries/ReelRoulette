import { Fragment } from "preact";
import { useRef } from "preact/hooks";
import type { InfoFileView, InfoLibraryView } from "../info/infoModel";
import { useApp } from "./appContext";
import { useMenuSurface, type MenuSurfaceOptions } from "./Menu";
import { RatingStars } from "./RatingStars";
import { useSectionRequest } from "./sectionRequest";
import { StatCards, StatCardsMessage } from "./StatCards";

/**
 * The panel's Info tab: Show exact times in its header, orange while on, then the playing file first, since the
 * header's file name opens the tab, then the selected file, which Show info in the library's menus scrolls to, then
 * the library's cards.
 */
export function InfoTab() {
  const { infoTab, playingMenus } = useApp();
  const view = infoTab.view.value;
  const exactTimes = infoTab.exactTimes.value;
  const selectedHeading = useRef<HTMLHeadingElement>(null);
  useSectionRequest(infoTab.selectedRequest.value, selectedHeading);
  return (
    <div id="info-tab" class="info-tab">
      <div class="info-tab-header">
        <h2>Info</h2>
        <button
          id="info-exact-times-btn"
          class={exactTimes ? "icon-btn active" : "icon-btn"}
          type="button"
          aria-label="Show exact times"
          title="Show exact times"
          onClick={() => infoTab.toggleExactTimes()}
        >
          <span class="material-symbol-icon" aria-hidden="true">calendar_clock</span>
        </button>
      </div>
      <div id="info-body" class="info-body themed-scrollbar">
        <section class="info-section">
          <h3>Current file</h3>
          {view.file ? <FileInfo file={view.file} openMenu={playingMenus.show} /> : <p class="filter-hint">Nothing is playing yet.</p>}
        </section>
        <section class="info-section">
          <h3 ref={selectedHeading}>Selected file</h3>
          {view.selected ? <FileInfo file={view.selected} /> : <p class="filter-hint">Nothing is selected.</p>}
        </section>
        <section class="info-section">
          <h3>Library</h3>
          <LibraryStats library={view.library} />
        </section>
      </div>
    </div>
  );
}

/**
 * A file's name and full path, each with a menu that copies them or shows the file in the file manager, then once they
 * load its rating, its rows, and its tags in a row of their own, which a file without tags doesn't show, each with a
 * menu that filters by it or copies its name. `openMenu` opens the name's and the path's menus in place of the context
 * menu's own open.
 */
function FileInfo({ file, openMenu }: { file: InfoFileView; openMenu?: MenuSurfaceOptions["open"] }) {
  const { infoTab, fileLocation } = useApp();
  const name = useRef<HTMLParagraphElement>(null);
  const path = useRef<HTMLDivElement>(null);
  const fileGroups = () => [fileLocation.menuItems(file)];
  useMenuSurface(name, fileGroups, { open: openMenu });
  useMenuSurface(path, fileGroups, { open: openMenu });

  return (
    <>
      <p class="info-file-name menu-surface" ref={name}>{file.name}</p>
      <div class="info-path menu-surface" ref={path}>
        <code>{file.path}</code>
      </div>
      {file.rows ? (
        <>
          <div class="info-rating">
            <span class="info-rating-label">Rating</span>
            <RatingStars rating={file.rating} onSet={(rating) => infoTab.setRating(file, rating)} />
          </div>
          <dl class="info-table">
            {file.rows.map((row) => (
              <Fragment key={row.label}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </Fragment>
            ))}
          </dl>
          {file.tags.length > 0 ? (
            <div class="info-tags">
              {file.tags.map((tag) => (
                <InfoTag key={tag} name={tag} />
              ))}
            </div>
          ) : null}
        </>
      ) : null}
    </>
  );
}

/** One of the file's tags, whose menu filters by it while the Filter tab's filter doesn't include it, or copies its name. */
function InfoTag({ name }: { name: string }) {
  const { tagMenus } = useApp();
  const element = useRef<HTMLSpanElement>(null);
  useMenuSurface(element, () => tagMenus.infoTagGroups(name));
  return <span class="info-tag menu-surface" ref={element}>{name}</span>;
}

/** The library's cards, or a message in their place, such as why they couldn't load. */
function LibraryStats({ library }: { library: InfoLibraryView }) {
  if (library.kind === "message") {
    return <StatCardsMessage text={library.text} />;
  }
  if (library.kind === "none") {
    return null;
  }
  return <StatCards cards={library.cards} />;
}

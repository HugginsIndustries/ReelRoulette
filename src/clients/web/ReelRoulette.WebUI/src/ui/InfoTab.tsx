import type { RefObject } from "preact";
import { useRef } from "preact/hooks";
import type { InfoFileView, InfoLibraryView, InfoRow, InfoSeveralView } from "../info/infoModel";
import type { EditedSection, MetadataEditorView } from "../info/metadataEditor";
import { CLEAR_SELECTION, NOTHING_SELECTED_REASON } from "../library/librarySelection";
import { NOTHING_PLAYING_REASON, STOP } from "../playback/playingItemMenus";
import type { CatalogTagSnapshot, CategoryGroup } from "../tags/tagCatalog";
import { countText } from "../text/countText";
import { useApp } from "./appContext";
import { Icon } from "./Icon";
import { useMenuSurface, type MenuSurfaceOptions } from "./Menu";
import { MetadataFields } from "./MetadataFields";
import { RatingStars } from "./RatingStars";
import { useSectionRequest } from "./sectionRequest";
import { StatCards, StatCardsMessage } from "./StatCards";

/** Selected file's heading, which reads Selected files while it shows several. */
export const SELECTED_FILE_HEADING = "Selected file";
export const SELECTED_FILES_HEADING = "Selected files";

/** Edit's name, and its tooltip while it can edit. */
export const EDIT_METADATA_LABEL = "Edit metadata";

/** What Current file and Selected file say while they show no file. */
export const NOTHING_PLAYING_TEXT = "Nothing is playing.";
export const NOTHING_SELECTED_TEXT = "Nothing is selected.";

/** Edit's tooltip while its section shows no file and while its editor is open; a file's own reasons are its `infoReason`. */
export const NOTHING_TO_EDIT_REASON = "Nothing to edit";
export const EDITING_REASON = "Already editing";

/** An icon button in a section's heading, left of its Edit, disabled with `reason` as its tooltip while it can't act. */
interface SectionAction {
  id: string;
  label: string;
  icon: string;
  reason: string | null;
  onPress: () => void;
}

/**
 * The panel's Info tab: Show exact times in its header, orange while on, then the playing file first, since the
 * header's file name opens the tab, then the selected file, which Show info and Edit metadata… in the library's menus
 * scroll to, then the library's cards. Current file and Selected file each have Edit at their heading's right, which
 * turns the file's metadata into fields, for the items a selection chose too. Current file's Stop, left of its Edit,
 * stops playback, and Selected file's Clear selection there ends the Library's selection.
 */
export function InfoTab() {
  const { infoTab, playingMenus, metadataEditor } = useApp();
  const view = infoTab.view.value;
  const currentEditor = metadataEditor.current.value;
  const selectedEditor = metadataEditor.selected.value;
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
          <SectionHead
            heading="Current file"
            section="current"
            reason={currentEditor ? EDITING_REASON : !view.file ? NOTHING_TO_EDIT_REASON : view.file.infoReason}
            action={{
              id: "info-stop-btn",
              ...STOP,
              reason: view.file ? null : NOTHING_PLAYING_REASON,
              onPress: () => void infoTab.stop()
            }}
          />
          {currentEditor ? (
            <EditedFile section="current" view={currentEditor} />
          ) : view.file ? (
            <FileInfo file={view.file} openMenu={playingMenus.show} />
          ) : (
            <p class="filter-hint">{NOTHING_PLAYING_TEXT}</p>
          )}
        </section>
        <section class="info-section">
          <SectionHead
            heading={view.selectedSeveral ? SELECTED_FILES_HEADING : SELECTED_FILE_HEADING}
            headingRef={selectedHeading}
            section="selected"
            reason={
              selectedEditor
                ? EDITING_REASON
                : view.selectedSeveral
                  ? null
                  : !view.selected
                    ? NOTHING_TO_EDIT_REASON
                    : view.selected.infoReason
            }
            action={{
              id: "info-clear-selection-btn",
              ...CLEAR_SELECTION,
              reason: view.selected || view.selectedSeveral ? null : NOTHING_SELECTED_REASON,
              onPress: () => void infoTab.clearSelection()
            }}
          />
          {selectedEditor ? (
            <EditedFile section="selected" view={selectedEditor} />
          ) : view.selected ? (
            <FileInfo file={view.selected} />
          ) : view.selectedSeveral ? (
            <SeveralInfo several={view.selectedSeveral} />
          ) : (
            <p class="filter-hint">{NOTHING_SELECTED_TEXT}</p>
          )}
        </section>
        <section class="info-section">
          <h3>Library</h3>
          <LibraryStats library={view.library} />
        </section>
      </div>
    </div>
  );
}

/** A section's heading, with Edit at its right, disabled with `reason` while it can't edit, and its `action` left of it. */
function SectionHead({
  heading,
  headingRef,
  section,
  reason,
  action
}: {
  heading: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  section: EditedSection;
  reason: string | null;
  action?: SectionAction;
}) {
  const { infoTab } = useApp();
  return (
    <div class="info-section-head">
      <h3 ref={headingRef}>{heading}</h3>
      {action ? (
        <button
          id={action.id}
          class="icon-btn icon-btn-small"
          type="button"
          aria-label={action.label}
          title={action.reason ?? action.label}
          disabled={action.reason !== null}
          onClick={action.onPress}
        >
          <Icon name={action.icon} />
        </button>
      ) : null}
      <button
        id={`info-edit-${section}-btn`}
        class="icon-btn icon-btn-small"
        type="button"
        aria-label={EDIT_METADATA_LABEL}
        title={reason ?? EDIT_METADATA_LABEL}
        disabled={reason !== null}
        onClick={() => infoTab.edit(section)}
      >
        <Icon name="edit" />
      </button>
    </div>
  );
}

/**
 * What a section's editor edits, its name and path, or how many items, over its fields. It stays on what it opened on
 * until Save lands or Discard changes, so a new playing item never changes it.
 */
function EditedFile({ section, view }: { section: EditedSection; view: MetadataEditorView }) {
  const { items } = view;
  return (
    <>
      {items.kind === "item" ? (
        <>
          <p class="info-file-name">{items.name}</p>
          <div class="info-path">
            <code>{items.path}</code>
          </div>
        </>
      ) : (
        <p class="info-file-name">{countText(items.itemIds.length, "item")}</p>
      )}
      <MetadataFields section={section} view={view} />
    </>
  );
}

/**
 * A file's title, or else its name without the extension, and its full path, each with a menu that copies the title it
 * shows, the file's name, or its path, or shows the file in the file manager, then once they load its rating, its rows,
 * and its tags under their categories' headings, which a file without tags doesn't show, each with a menu that filters
 * by it or copies its name. `openMenu` opens the name's and the path's menus in place of the context menu's own open.
 */
function FileInfo({ file, openMenu }: { file: InfoFileView; openMenu?: MenuSurfaceOptions["open"] }) {
  const { infoTab, fileLocation } = useApp();
  const name = useRef<HTMLParagraphElement>(null);
  const path = useRef<HTMLDivElement>(null);
  const fileGroups = () => [
    fileLocation.menuItems({ itemId: file.itemId, path: file.path, name: file.fileName, shownName: file.name })
  ];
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
          <InfoDetails rows={file.rows} tagGroups={file.tagGroups} />
        </>
      ) : null}
    </>
  );
}

/**
 * Several selected files together: how many, then once the summary loads their rows and the tags every one has, as
 * one file's show.
 */
function SeveralInfo({ several }: { several: InfoSeveralView }) {
  return (
    <>
      <p class="info-file-name">{countText(several.count, "item")}</p>
      {several.rows ? <InfoDetails rows={several.rows} tagGroups={several.tagGroups} /> : null}
    </>
  );
}

/**
 * A file's rows, or several files' together, every other one shaded, then the tags, each category's under its name as
 * a heading, each tag with its menu, none without tags.
 */
function InfoDetails({ rows, tagGroups }: { rows: readonly InfoRow[]; tagGroups: readonly CategoryGroup<CatalogTagSnapshot>[] }) {
  return (
    <>
      <dl class="info-table shaded-rows">
        {rows.map((row) => (
          <div key={row.label} class="info-row">
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
      {tagGroups.map((group) => (
        <div key={group.category.id} class="info-tag-group">
          <h4 class="group-title">{group.category.name}</h4>
          <div class="info-tags">
            {group.items.map((tag) => (
              <InfoTag key={tag.id} tag={tag} />
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

/** One of the file's tags, whose menu filters by it while the Filter tab's filter doesn't include it, or copies its name. */
function InfoTag({ tag }: { tag: CatalogTagSnapshot }) {
  const { tagMenus } = useApp();
  const element = useRef<HTMLSpanElement>(null);
  useMenuSurface(element, () => tagMenus.infoTagGroups({ id: tag.id, name: tag.name }));
  return <span class="info-tag menu-surface" ref={element}>{tag.name}</span>;
}

/** The library's cards, or a message in their place, such as why they couldn't load. */
function LibraryStats({ library }: { library: InfoLibraryView }) {
  if (library.kind === "message") {
    return <StatCardsMessage text={library.text} />;
  }
  if (library.kind === "none") {
    return null;
  }
  return <StatCards cards={library.cards} class="shaded-rows" />;
}

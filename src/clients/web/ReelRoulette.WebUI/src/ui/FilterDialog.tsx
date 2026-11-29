import type { JSX, RefObject } from "preact";
import { useCallback, useRef } from "preact/hooks";
import type { FilterDialogTab, FilterDialogView } from "../filter/filterDialog";
import { EARLIEST_DAY, LATEST_DAY } from "../filter/filterDateRange";
import {
  AUDIO_FILTERS,
  BASIC_FILTERS,
  DATE_FILTERS,
  DATE_RANGE_CHOICES,
  FILTER_FIELD_SECTION,
  MEDIA_TYPES,
  MIN_RATING_LABEL,
  ONLY_UNRATED_LABEL,
  SOURCE_OFF_REASON,
  filterHeldReason,
  filterTagCategories,
  sourceLabel,
  type DateRangeChoice,
  type FilterAction,
  type FilterField,
  type FilterSource,
  type FilterTagCategory,
  type FilterTagChip,
  type FlagFilterChoice,
  type GeneralDraft
} from "../filter/filterDialogModel";
import { TAG_MATCH_MODE, type PresetRow } from "../filter/filterStateModel";
import { useApp } from "./appContext";
import { NameDialog } from "./Dialog";
import {
  HeldButton,
  ValidatedField,
  useFieldValidation,
  type ValidatedControlProps
} from "./FieldValidation";
import { useMenuSurface } from "./Menu";
import { RatingStars } from "./RatingStars";
import { DragHandle, useReorder, type Reorder } from "./Reorder";
import { ShowIn } from "./ShowIn";
import { TagCategory as Category, tagsInUse } from "./TagCategory";
import { TextTabs } from "./TextTabs";

// The `data-*` attributes keep the markup as it was before the dialog moved to a component; nothing reads them.

const TABS: readonly { tab: FilterDialogTab; label: string; display: string }[] = [
  { tab: "general", label: "General", display: "block" },
  { tab: "tags", label: "Tags", display: "block" },
  { tab: "presets", label: "Presets", display: "flex" }
];

/** The Favorites and Blacklisted filters, each a checkbox with an only-or-excluded dropdown that works while it is on. */
interface FlagFilter {
  id: string;
  label: string;
  on: "favoritesOn" | "blacklistedOn";
  choice: "favoritesChoice" | "blacklistedChoice";
}

const FLAG_FILTERS: readonly FlagFilter[] = [
  { id: "filter-fav", label: "Favorites", on: "favoritesOn", choice: "favoritesChoice" },
  { id: "filter-bl", label: "Blacklisted", on: "blacklistedOn", choice: "blacklistedChoice" }
];

const FLAG_CHOICES: readonly FlagFilterChoice[] = ["only", "excluded"];

function isFlagChoice(value: string): value is FlagFilterChoice {
  return (FLAG_CHOICES as readonly string[]).includes(value);
}

/** Whether a field in the section is flagged, which marks its tab. */
function sectionFlagged(view: FilterDialogView | null, section: FilterDialogTab): boolean {
  const fields = Object.keys(FILTER_FIELD_SECTION) as FilterField[];
  return !!view && fields.some((field) => FILTER_FIELD_SECTION[field] === section && view.flagged[field]);
}

/**
 * An action's state for its button: disabled, with why when no field says it, held by a field elsewhere, or, for
 * Apply, blocked by presets that would take each other's names or filters.
 */
function heldAction(view: FilterDialogView | null, action: FilterAction) {
  const block = view?.actions[action];
  return {
    disabled: block?.disabled ?? false,
    heldReason: block?.heldBy ? filterHeldReason(action, block.heldBy) : null,
    disabledReason: block?.reason ?? null,
    blockedReason: block?.blocked ? (block.reason ?? null) : null
  };
}

/** Before the dialog first opens, the panels keep the page's starting markup, where only General has no style. */
function panelStyle(shown: FilterDialogTab | null, panel: (typeof TABS)[number]) {
  if (shown === null) {
    return panel.tab === "general" ? undefined : { display: "none" };
  }
  return { display: shown === panel.tab ? panel.display : "none" };
}

/**
 * Shows the section `shown` and hides the others, with the styles the next render gives them. A held action moves to
 * its field within the press, since iOS opens the on-screen keyboard only for a focus made within the press, but
 * Preact renders the section the action chose only after the click handler returns, and a field in a hidden section
 * can't take focus.
 */
function showSection(shown: FilterDialogTab | null): void {
  for (const panel of TABS) {
    const element = document.getElementById(`filter-panel-${panel.tab}`);
    if (element) {
      element.style.display = panelStyle(shown, panel)?.display ?? "";
    }
  }
}

/**
 * The Filter tab, which the panel shows and hides. It keeps its sections while hidden, and they are empty until the
 * tab first loads. Edit Preset renders after it rather than inside it, so the dialog's own styles apply and not the
 * Filter tab's.
 */
export function FilterDialog() {
  const { filterDialog } = useApp();
  const view = filterDialog.view.value;
  const shown = filterDialog.tab.value;
  const active = shown ?? "general";
  const [general, tags, presets] = TABS;
  const apply = heldAction(view, "apply");
  return (
    <>
      <div id="filter-dialog" class="filter-dialog">
        <div class="filter-dialog-header">
          <h2 id="filter-dialog-heading">{view ? view.heading : "Preset: None"}</h2>
        </div>
        <TextTabs
          class="filter-dialog-tabstrip"
          label="Filter sections"
          tabClass="filter-tab"
          tabs={TABS.map(({ tab, label }) => ({ tab, label, problem: sectionFlagged(view, tab) }))}
          active={active}
          onShow={(tab) => filterDialog.showTab(tab)}
        />
        <div class="filter-dialog-body themed-scrollbar">
          <div id="filter-panel-general" class="filter-panel" style={panelStyle(shown, general!)}>{view ? <GeneralPanel view={view} /> : null}</div>
          <div id="filter-panel-tags" class="filter-panel" style={panelStyle(shown, tags!)}>{view ? <TagsPanel view={view} /> : null}</div>
          <div id="filter-panel-presets" class="filter-panel" style={panelStyle(shown, presets!)}>{view ? <PresetsPanel view={view} /> : null}</div>
        </div>
        <div class="filter-dialog-footer">
          <button id="filter-clear-all-btn" class="icon-btn" type="button" title="Clear all filters" aria-label="Clear all filters" disabled={!view || view.filterIsDefault} onClick={() => filterDialog.clearAll()}><span class="material-symbol-icon">filter_alt_off</span></button>
          <button id="filter-discard-btn" class="icon-btn" type="button" title="Discard changes" aria-label="Discard changes" disabled={!view?.unsaved} onClick={() => filterDialog.discardChanges()}><span class="material-symbol-icon">undo</span></button>
          <HeldButton id="filter-apply-btn" class={view?.unsaved ? "icon-btn has-pending" : "icon-btn"} label="Apply" dot={!!view?.unsaved} {...apply} disabled={!view?.unsaved || apply.disabled} onClick={() => void filterDialog.apply()}><span class="material-symbol-icon">save</span></HeldButton>
        </div>
      </div>
      {view?.presetEdit ? <EditPresetDialog view={view} /> : null}
    </>
  );
}

/**
 * Edit Preset: renames a preset and chooses the profiles that show it, or deletes it after asking. It shows while the
 * dialog's preset edit is open.
 */
function EditPresetDialog({ view }: { view: FilterDialogView }) {
  const { filterDialog } = useApp();
  const edit = view.presetEdit;
  return (
    <NameDialog
      title="Edit Preset"
      label="Preset Name"
      fieldId="filter-preset-edit-name"
      saveId="filter-preset-edit-save-btn"
      value={edit?.name ?? ""}
      problem={view.presetEditProblem}
      flagged={view.presetEditFlagged}
      onInput={(text) => filterDialog.typePresetName(text)}
      onSave={() => filterDialog.savePresetEdit()}
      onCancel={() => filterDialog.cancelPresetEdit()}
      onDelete={() => void filterDialog.deleteEditedPreset()}
    >
      {edit ? <ShowIn kind="preset" choice={edit.showIn} onChange={(choice) => filterDialog.choosePresetShowIn(choice)} /> : null}
    </NameDialog>
  );
}

function GeneralPanel({ view }: { view: FilterDialogView }) {
  const { filterDialog } = useApp();
  const draft = view.general;
  return (
    <>
      <div class="filter-section">
        <h3>Basic Filters</h3>
        <div class="filter-stack">
          <FlagFilterRows view={view} />
          {BASIC_FILTERS.map(({ id, field, label }) => (
            <label key={id}><input type="checkbox" id={id} checked={draft[field]} onChange={(event) => filterDialog.changeGeneral({ [field]: event.currentTarget.checked })} /> {label}</label>
          ))}
          <RatingFilterRows view={view} />
        </div>
      </div>
      <div class="filter-section">
        <h3>Media Type</h3>
        <div class="filter-stack">
          {MEDIA_TYPES.map(({ value, label }) => (
            <label key={value}><input type="radio" name="filter-media-type" value={String(value)} checked={draft.mediaTypeFilter === value} onChange={() => filterDialog.changeGeneral({ mediaTypeFilter: value })} /> {label}</label>
          ))}
        </div>
      </div>
      <div class="filter-section">
        <h3>Sources (Client Filter)</h3>
        <p class="filter-hint">Checked sources are included. If all are checked, no source restriction is stored.</p>
        <div class="filter-stack">
          {view.sources.length > 0 ? (
            <SourceRows view={view} />
          ) : (
            <span class="filter-hint">No sources returned from server.</span>
          )}
        </div>
      </div>
      <div class="filter-section">
        <h3>Audio Filter</h3>
        <div class="filter-stack">
          {AUDIO_FILTERS.map(({ value, label }) => (
            <label key={value}><input type="radio" name="filter-audio" value={String(value)} checked={draft.audioFilter === value} onChange={() => filterDialog.changeGeneral({ audioFilter: value })} /> {label}</label>
          ))}
        </div>
      </div>
      <div class="filter-section">
        <h3>Duration Filter</h3>
        <div class="filter-stack duration-stack">
          <DurationRow which="min" view={view} />
          <DurationRow which="max" view={view} />
        </div>
      </div>
      <div class="filter-section">
        <h3>Date Filter</h3>
        <div class="filter-stack duration-stack">
          {DATE_FILTERS.map((filter) => (
            <DateFilterRows key={filter.range} filter={filter} view={view} />
          ))}
        </div>
      </div>
    </>
  );
}

/** A date filter dropdown's option value for a choice: Any time is empty. */
function dateChoiceValue(choice: DateRangeChoice): string {
  return choice ?? "";
}

/**
 * A date filter: its dropdown, and while Custom range is chosen, its From and To, each the device's date picker. A
 * picker may report a date only on `change`, so each field takes both `input` and `change`.
 */
function DateFilterRows({ filter, view }: { filter: (typeof DATE_FILTERS)[number]; view: FilterDialogView }) {
  const { filterDialog } = useApp();
  const { range, label } = filter;
  const draft = view.general[range];
  const id = `filter-${range}`;
  return (
    <>
      <div class="filter-row">
        <label class="date-label" for={id}>{label}</label>
        <select
          class="ctl date-choice"
          id={id}
          value={dateChoiceValue(draft.choice)}
          onChange={(event) => {
            const value = event.currentTarget.value;
            const choice = DATE_RANGE_CHOICES.find((entry) => dateChoiceValue(entry.value) === value);
            if (choice) {
              filterDialog.chooseDateRange(range, choice.value);
            }
          }}
        >
          {DATE_RANGE_CHOICES.map((choice) => (
            <option key={dateChoiceValue(choice.value)} value={dateChoiceValue(choice.value)}>{choice.label}</option>
          ))}
        </select>
      </div>
      {draft.choice === "custom" ? (
        <div class="date-range" id={`${id}-range`}>
          <DateRow filter={filter} end="from" view={view} />
          <DateRow filter={filter} end="to" view={view} />
        </div>
      ) : null}
    </>
  );
}

/**
 * A custom range's From or To, from the years the server can resolve. Its icon sits after the field, since a desktop
 * browser draws its calendar button at the field's right end.
 */
function DateRow({ filter, end, view }: { filter: (typeof DATE_FILTERS)[number]; end: "from" | "to"; view: FilterDialogView }) {
  const { filterDialog } = useApp();
  const { range, label } = filter;
  const draft = view.general[range];
  const field = end === "from" ? (`${range}From` as const) : (`${range}To` as const);
  const take = (event: { currentTarget: HTMLInputElement }) => filterDialog.changeDate(range, end, event.currentTarget.value);
  return (
    <div class="filter-row">
      <span class="date-label">{end === "from" ? "From" : "To"}</span>
      <ValidatedField class="vfield-after" problem={view.problems[field]} flagged={view.flagged[field]} reveal={{ from: filterDialog.reveal, field, show: () => showSection(filterDialog.tab.peek()) }}>
        {(control) => (
          <input
            {...control}
            class="ctl date-field"
            type="date"
            id={`filter-${range}-${end}`}
            aria-label={`${label} ${end}`}
            min={EARLIEST_DAY}
            max={LATEST_DAY}
            value={end === "from" ? draft.fromText : draft.toText}
            onInput={take}
            onChange={take}
          />
        )}
      </ValidatedField>
    </div>
  );
}

/**
 * The Favorites and Blacklisted filters, checked as a pair: Favorites only with Blacklisted only matches nothing.
 * Its icon sits just after the Blacklisted dropdown, and its tooltip shows while either dropdown has focus.
 */
function FlagFilterRows({ view }: { view: FilterDialogView }) {
  const { filterDialog } = useApp();
  const pair = useFieldValidation<HTMLSelectElement, FilterField>({
    problem: view.problems.flagModes,
    flagged: view.flagged.flagModes,
    reveal: { from: filterDialog.reveal, field: "flagModes", show: () => showSection(filterDialog.tab.peek()) }
  });
  const [favorites, blacklisted] = FLAG_FILTERS;
  return (
    <>
      <FlagFilterRow flag={favorites!} draft={view.general} validation={pair.partner} />
      <FlagFilterRow flag={blacklisted!} draft={view.general} validation={pair.control} mark={pair.mark} />
    </>
  );
}

/**
 * A flag filter's checkbox and dropdown. The dropdown keeps its choice while the checkbox is off. The row given a
 * `mark`, even a null one, keeps the pair's wrapper around its dropdown, so the icon can sit after it.
 */
function FlagFilterRow({
  flag,
  draft,
  validation,
  mark
}: {
  flag: FlagFilter;
  draft: GeneralDraft;
  validation: ValidatedControlProps & { ref?: RefObject<HTMLSelectElement | null> };
  mark?: JSX.Element | null;
}) {
  const { filterDialog } = useApp();
  const on = draft[flag.on];
  const select = (
    <select
      {...validation}
      class="ctl mode-select"
      id={`${flag.id}-mode`}
      aria-label={`${flag.label} filter`}
      value={draft[flag.choice]}
      disabled={!on}
      onChange={(event) => {
        const value = event.currentTarget.value;
        if (isFlagChoice(value)) {
          filterDialog.changeGeneral({ [flag.choice]: value });
        }
      }}
    >
      {FLAG_CHOICES.map((choice) => (
        <option key={choice} value={choice}>{choice}</option>
      ))}
    </select>
  );
  return (
    <div class="mode-row">
      <label><input type="checkbox" id={flag.id} checked={on} onChange={(event) => filterDialog.changeGeneral({ [flag.on]: event.currentTarget.checked })} /> {flag.label}</label>
      {mark === undefined ? (
        select
      ) : (
        <span class="vfield vfield-after">
          {select}
          {mark}
        </span>
      )}
    </div>
  );
}

/**
 * Only unrated and Min Rating, checked as a pair: a minimum rating leaves unrated files out, so with Only unrated it
 * matches nothing. The icon sits just after the Only unrated label, which a held action moves to. The stars change
 * only the tab's filter, never a rating.
 */
function RatingFilterRows({ view }: { view: FilterDialogView }) {
  const { filterDialog } = useApp();
  const pair = useFieldValidation<HTMLInputElement, FilterField>({
    problem: view.problems.ratingFilters,
    flagged: view.flagged.ratingFilters,
    reveal: { from: filterDialog.reveal, field: "ratingFilters", show: () => showSection(filterDialog.tab.peek()) }
  });
  const draft = view.general;
  return (
    <>
      <span class="vfield vfield-after">
        <label><input {...pair.control} type="checkbox" id="filter-unrated" checked={draft.onlyUnrated} onChange={(event) => filterDialog.changeGeneral({ onlyUnrated: event.currentTarget.checked })} /> {ONLY_UNRATED_LABEL}</label>
        {pair.mark}
      </span>
      <div class="mode-row min-rating-row">
        <span>{MIN_RATING_LABEL}</span>
        <RatingStars rating={draft.minRating} onSet={(minRating) => filterDialog.changeGeneral({ minRating })} />
      </div>
    </>
  );
}

/**
 * The sources, each a checkbox, which a source turned off on the server shows disabled. The enabled ones are checked
 * together: with none checked the filter matches nothing. The icon sits just after the first enabled source's label,
 * which a held action moves to, and its tooltip shows while any enabled source has focus.
 */
function SourceRows({ view }: { view: FilterDialogView }) {
  const { filterDialog } = useApp();
  const pair = useFieldValidation<HTMLInputElement, FilterField>({
    problem: view.problems.sources,
    flagged: view.flagged.sources,
    reveal: { from: filterDialog.reveal, field: "sources", show: () => showSection(filterDialog.tab.peek()) }
  });
  const first = view.sources.findIndex((source) => source.isEnabled !== false);
  return (
    <>
      {view.sources.map((source, index) => {
        const enabled = source.isEnabled !== false;
        const validation = !enabled ? undefined : index === first ? pair.control : pair.partner;
        const row = <SourceRow key={index} index={index} source={source} checked={!!view.general.sourceChecked[index]} validation={validation} />;
        // A row moving into or out of the wrapper mounts again, so its menu registers on its new label.
        return index === first ? (
          <span key={index} class="vfield vfield-after">
            {row}
            {pair.mark}
          </span>
        ) : (
          row
        );
      })}
    </>
  );
}

/**
 * A source's checkbox in its label, whose menu checks only that source. A source turned off on the server says so as
 * its tooltip.
 */
function SourceRow({
  index,
  source,
  checked,
  validation
}: {
  index: number;
  source: FilterSource;
  checked: boolean;
  /** The sources' shared validation, which a source turned off on the server takes no part in. */
  validation?: ValidatedControlProps & { ref?: RefObject<HTMLInputElement | null> };
}) {
  const { filterDialog, filterMenus } = useApp();
  const element = useRef<HTMLLabelElement>(null);
  useMenuSurface(element, () => filterMenus.sourceGroups(index));
  const enabled = source.isEnabled !== false;
  return (
    <label class="menu-surface" ref={element} title={enabled ? undefined : SOURCE_OFF_REASON}><input {...validation} type="checkbox" id={`filter-src-${index}`} data-source-id={source.id} checked={checked} disabled={!enabled} onChange={(event) => filterDialog.checkSource(index, event.currentTarget.checked)} /> {sourceLabel(source)}</label>
  );
}

/**
 * A duration field, where empty means no limit, as its placeholder says. The field's text follows each keystroke,
 * which flags a duration that is not valid as it is typed and counts as a change as it reads, and the working filter
 * takes it when the field changes.
 */
function DurationRow({ which, view }: { which: "min" | "max"; view: FilterDialogView }) {
  const { filterDialog } = useApp();
  const draft = view.general;
  const min = which === "min";
  const field = min ? "minDuration" : "maxDuration";
  const text = min ? draft.minText : draft.maxText;
  return (
    <div class="filter-row">
      <span style="min-width:3rem">{min ? "Min" : "Max"}</span>
      <ValidatedField class="duration-field" problem={view.problems[field]} flagged={view.flagged[field]} reveal={{ from: filterDialog.reveal, field, show: () => showSection(filterDialog.tab.peek()) }}>
        {(control) => (
          <input
            {...control}
            type="text"
            id={min ? "filter-min-dur-text" : "filter-max-dur-text"}
            class="ctl"
            autocomplete="off"
            aria-label={min ? "Minimum duration" : "Maximum duration"}
            placeholder={min ? "No minimum" : "No maximum"}
            value={text}
            onInput={(event) => filterDialog.typeDuration(which, event.currentTarget.value)}
            onChange={(event) =>
              filterDialog.changeGeneral(min ? { minText: event.currentTarget.value } : { maxText: event.currentTarget.value })
            }
          />
        )}
      </ValidatedField>
    </div>
  );
}

function TagsPanel({ view }: { view: FilterDialogView }) {
  const { filterDialog, store } = useApp();
  // In a profile, the tags and categories it hides don't show.
  const categories = filterTagCategories(view.tagModel, view.working, view.expanded, view.applied, store.profileHidden.value);
  if (categories.length === 0) {
    return <p class="filter-hint">No tags yet. Add them in the Tags tab.</p>;
  }
  const globalAnd = view.working.globalMatchMode !== false;
  return (
    <>
      <div class="filter-section">
        <h3>Category Combination</h3>
        <p class="filter-hint">AND = all categories must match. OR = any category can match.</p>
        <label class="filter-row">Combine categories using:
          <select id="filter-global-match" class="ctl" value={globalAnd ? "and" : "or"} onChange={(event) => filterDialog.setGlobalMatch(event.currentTarget.value === "and")}>
            <option value="and">AND</option>
            <option value="or">OR</option>
          </select>
        </label>
      </div>
      <div class="filter-section">
        <h3>Tags Filter</h3>
        {categories.map((category) => (
          <TagCategory key={category.collapseKey} category={category} />
        ))}
      </div>
    </>
  );
}

/** A tag category, which its header toggles, with its match mode, which keeps its own action. */
function TagCategory({ category }: { category: FilterTagCategory }) {
  const { filterDialog } = useApp();
  const categoryId = category.id ?? "";
  return (
    <Category
      name={category.name}
      collapsed={category.collapsed}
      inUse={category.inUse}
      inUseTitle={tagsInUse(category.inUse, "in the filter")}
      unsaved={category.unsaved}
      onToggle={() => filterDialog.toggleCategory(category.collapseKey)}
      controls={
        <select class="ctl filter-local-mode" data-cat-id={categoryId} aria-label={`Match mode for ${category.name}`} title="Match mode" value={String(category.localMode)} onChange={(event) => filterDialog.setLocalMatch(categoryId, Number.parseInt(event.currentTarget.value, 10) === TAG_MATCH_MODE.Or ? TAG_MATCH_MODE.Or : TAG_MATCH_MODE.And)}>
          <option value={String(TAG_MATCH_MODE.And)}>ALL (AND)</option>
          <option value={String(TAG_MATCH_MODE.Or)}>ANY (OR)</option>
        </select>
      }
    >
      {category.chips.map((chip) => (
        <TagChip key={chip.name} chip={chip} />
      ))}
    </Category>
  );
}

/** A tag: green when the filter includes it, violet otherwise, with its include and exclude. */
function TagChip({ chip }: { chip: FilterTagChip }) {
  const { filterDialog } = useApp();
  const state = chip.included ? " state-all" : chip.excluded ? " state-none" : "";
  return (
    <div class={`tag-chip${state}`}>
      <span class="tag-chip-label">{chip.name}</span>
      <button type="button" class={chip.included ? "icon-btn icon-btn-on-color is-selected" : "icon-btn icon-btn-on-color"} title="Include" aria-label={`Include ${chip.name}`} onClick={() => filterDialog.toggleTag(chip.name, "include")}><span class="material-symbol-icon">add</span></button>
      <button type="button" class={chip.excluded ? "icon-btn icon-btn-on-color is-selected" : "icon-btn icon-btn-on-color"} title="Exclude" aria-label={`Exclude ${chip.name}`} onClick={() => filterDialog.toggleTag(chip.name, "exclude")}><span class="material-symbol-icon">remove</span></button>
    </div>
  );
}

/** The presets the active profile shows, which Choose Preset offers and Manage Presets lists and reorders. */
function PresetsPanel({ view }: { view: FilterDialogView }) {
  const { filterDialog } = useApp();
  const shown = view.shownPresets;
  const ids = shown.map((preset) => preset.id);
  const nameOf = (id: string) => shown.find((preset) => preset.id === id)?.name ?? id;
  const chosen = view.chosenPreset ?? "";
  const reorder = useReorder({ keys: ids, nameOf, onMove: (from, to) => filterDialog.movePreset(from, to) });
  return (
    <>
      <div class="filter-section">
        <h3>Choose Preset</h3>
        <div class="filter-row choose-preset-row">
          <select id="filter-dialog-preset-select" class="ctl grow" aria-label="Choose preset" value={chosen} onChange={(event) => filterDialog.choosePreset(event.currentTarget.value)}>
            <option value="">None</option>
            {shown.map((preset) => (
              <option key={preset.id} value={preset.id}>{preset.name}</option>
            ))}
          </select>
          <button type="button" id="filter-load-preset-btn" class="icon-btn" aria-label="Load preset" title="Load preset" disabled={view.loadDisabled} onClick={() => filterDialog.loadPreset()}>
            <span class="material-symbol-icon">sync</span>
          </button>
          <HeldButton id="filter-update-preset-btn" class="icon-btn" label={view.chosenPreset ? "Update preset" : "Update default filter"} heldDot {...heldAction(view, "updatePreset")} onClick={() => filterDialog.updatePreset()}>
            <span class="material-symbol-icon">save</span>
          </HeldButton>
        </div>
      </div>
      <div class="filter-section">
        <h3>Create New Preset From Current Filter</h3>
        <div class="filter-row">
          <ValidatedField class="new-preset-field" problem={view.problems.newPresetName} flagged={view.flagged.newPresetName} reveal={{ from: filterDialog.reveal, field: "newPresetName", show: () => showSection(filterDialog.tab.peek()) }}>
            {(control) => (
              <input {...control} type="text" id="filter-new-preset-name" class="ctl" aria-label="New preset name" placeholder="Enter preset name" autocomplete="off" value={view.newPresetName} onInput={(event) => filterDialog.typeNewPresetName(event.currentTarget.value)} />
            )}
          </ValidatedField>
          <HeldButton id="filter-add-preset-btn" class="icon-btn" label="Add preset" heldDot {...heldAction(view, "addPreset")} onClick={() => void filterDialog.addPreset()}>
            <span class="material-symbol-icon">add</span>
          </HeldButton>
        </div>
      </div>
      <div class="filter-section filter-section-manage">
        <h3>Manage Presets</h3>
        <div class="filter-preset-list themed-scrollbar">
          {shown.length > 0 ? (
            shown.map((preset, index) => <PresetListRow key={preset.id} preset={preset} index={index} reorder={reorder} />)
          ) : (
            <span class="filter-hint">No presets</span>
          )}
        </div>
      </div>
    </>
  );
}

/**
 * A preset in Manage Presets: its drag handle and name, and a menu that applies, loads, updates, edits, or deletes the
 * preset, where Edit Preset opens.
 */
function PresetListRow({ preset, index, reorder }: { preset: PresetRow; index: number; reorder: Reorder }) {
  const { filterMenus } = useApp();
  const element = useRef<HTMLDivElement | null>(null);
  const rowRef = reorder.row(preset.id);
  const ref = useCallback(
    (row: HTMLDivElement | null) => {
      element.current = row;
      rowRef(row);
    },
    [rowRef]
  );
  useMenuSurface(element, () => filterMenus.presetGroups(preset.id));
  return (
    <div ref={ref} class={reorder.dragging === preset.id ? "filter-preset-row menu-surface is-dragging" : "filter-preset-row menu-surface"} data-preset-idx={String(index)}>
      <DragHandle control={reorder.handle(preset.id)} />
      <span class="filter-preset-name">{preset.name}</span>
    </div>
  );
}

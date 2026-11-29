import { batch, signal, type ReadonlySignal } from "@preact/signals";
import { noticeRequestFailure, readJson, refusalError, UnauthorizedError } from "../api/serverRequest";
import type { Dialogs } from "../dialogs/dialogs";
import type { Library } from "../library/library";
import { failureLine } from "../logging/relayLogLines";
import type { Notifications } from "../notifications/notifications";
import type { PanelHost } from "../panel/panelHost";
import { profileSources, type Profile } from "../profiles/profileModel";
import { askWhichProfiles } from "../profiles/profiles";
import {
  moveInFullOrder,
  projectFilter,
  sameShowIn,
  shownWithHeld,
  showsPreset,
  startingShowIn,
  visibilityRequest,
  type ShowInChoice
} from "../profiles/profileVisibility";
import type { AppApi } from "../state/appApi";
import type { ApiPreset, AppStore } from "../state/appStore";
import type { DeviceStore } from "../state/deviceStore";
import type { ServerConnection } from "../state/serverConnection";
import type { SourceList } from "../state/sourceList";
import { createCoalescedRefresh } from "../stats/coalescedRefresh";
import type { TagCatalog } from "../tags/tagCatalog";
import { localDayText } from "../time/timeText";
import type { components } from "../types/openapi.generated";
import {
  actionBlock,
  createFieldReveal,
  isFlagged,
  type ActionBlock,
  type FieldProblem,
  type FieldReveal
} from "../validation/fieldValidation";
import {
  DEFAULT_FILTER_PRESET_REASON,
  FILTER_ACTION_BESIDE,
  FILTER_ACTION_FIELDS,
  FILTER_FIELD_SECTION,
  DEFAULT_FILTER_ALREADY_REASON,
  HIDDEN_PRESET_FILTER_REASON,
  editPresetNameProblem,
  filterAsFieldsRead,
  filterFieldProblems,
  filterHeldReason,
  filterWithGeneralDraft,
  generalDraftAfterApply,
  generalDraftFromFilter,
  sourceChecksForLoaded,
  presetLoopReason,
  containsIgnoringCase,
  filterTagCategories,
  namesEqualIgnoringCase,
  presetRowsFromApi,
  sharedFilterReason,
  toggleFilterTag,
  type DateRangeChoice,
  type DateRangeDraft,
  type FilterAction,
  type FilterField,
  type FilterSource,
  type FilterTagModel,
  type GeneralDraft,
  type GeneralField,
  type TagChipAction
} from "./filterDialogModel";
import {
  cloneFilterState,
  createDefaultFilterState,
  dialogPresetBase,
  filterDialogHasUnsavedChanges,
  filterStatesEqualForPresetMatch,
  isDefaultFilter,
  presetAnchorForFilter,
  presetHeading,
  presetListsEqual,
  sameFilterSeen,
  serializeFilterStateForApi,
  withoutAndLocalModes,
  type FilterState,
  type PresetRow,
  type TagMatchMode
} from "./filterStateModel";
import { mergePresetLists, planPresetWrites, type PresetWrite } from "./presetWrites";

type Schemas = components["schemas"];

const EXPANDED_CATEGORIES_KEY = "filter.expandedTagCategories";

export type FilterDialogTab = "general" | "tags" | "presets";

/** The dialog's working copy, without what is worked out from it after each change. */
interface FilterDialogState {
  working: FilterState;
  general: GeneralDraft;
  sources: FilterSource[];
  tagModel: FilterTagModel | null;
  /**
   * The tab's presets, by id, those the active profile hides included, which the name checks and the reorder count. One
   * added since the last Apply has a temporary id until Apply creates it.
   */
  presets: PresetRow[];
  /**
   * The saved preset list the tab's list compares with, and Apply works out its writes from: the server's list as last
   * taken, when the tab starts over or takes a loaded list by the merge, and with each of Apply's writes that lands.
   */
  savedPresets: PresetRow[];
  /**
   * The active profile's default filter as the tab holds it, which None loads, Update on None writes the filter into,
   * and Apply saves.
   */
  defaultFilter: FilterState;
  /** The active profile's default filter as the server has it, which Clear all and Discard changes put back. */
  savedDefaultFilter: FilterState;
  /** The id of the preset the heading names, which Apply makes the active preset, or null for None. */
  headingPreset: string | null;
  /**
   * The id of the preset Choose Preset has chosen, which Load and Update act on, or null for None. A choice lasts while
   * the Presets section stays in view, and Choose Preset starts over on the heading's preset each time the section comes
   * into view, and when the tab starts over or Apply applies.
   */
  chosenPreset: string | null;
  /** The tag categories expanded in the Tags section, which this device remembers; every other one is collapsed. */
  expanded: ReadonlySet<string>;
  newPresetName: string;
  /**
   * Edit Preset: the preset it edits, by id, the name typed in it, and its Show in as the dialog shows it, or null while
   * it is closed.
   */
  presetEdit: { id: string; name: string; showIn: ShowInChoice } | null;
  /**
   * The creation question's answer for each preset Add Preset added since the last Apply, by its temporary id: the
   * profile "Only this profile" named, or null for "All profiles".
   */
  onlyProfiles: Readonly<Record<string, string | null>>;
  /** The Show in choices Edit Preset's Save holds until Apply, by preset id. */
  showIn: Readonly<Record<string, ShowInChoice>>;
}

/**
 * An action's state, and why it is disabled when no field says why: Add Preset and Update while the filter is the
 * default one or a preset's, which no preset may hold, and Update while Choose Preset is on None.
 */
export interface FilterActionBlock extends ActionBlock<GeneralField> {
  reason?: string;
  /**
   * Apply only: presets that would take each other's names, or filters, in a loop block it, saying `reason`. It shows as
   * unavailable, as a held Apply does, yet stays pressable, since a phone or tablet shows no tooltip: pressing it shows
   * `reason` in a notice, logged as `logText`, which leaves the presets' names out.
   */
  blocked?: { logText: string };
}

/** What the dialog shows. Each change replaces it. */
export interface FilterDialogView extends FilterDialogState {
  /**
   * The working filter's preset, as the preset dropdown will name it once applied, starred while the filter, with each
   * duration and date range as its fields read, differs from that preset's.
   */
  heading: string;
  /**
   * The presets the active profile shows, in the tab's order: the saved ones it shows, and those whose held Show in
   * includes it. Choose Preset and Manage Presets list them, and the heading names one of them.
   */
  shownPresets: PresetRow[];
  /**
   * The preset list, as the active profile sees each filter, or a held Show in differs from the saved one, so Apply
   * saves it.
   */
  presetsChanged: boolean;
  /**
   * The applied filter as the active profile applies it, which the unsaved-changes dots compare the working filter
   * against.
   */
  applied: FilterState;
  /**
   * The tab holds unsaved changes: a working filter, as its General fields read, that differs from the applied filter,
   * as after Clear all, or a preset list that differs from the saved one. Its tab, the panel button, and Apply show a
   * dot, and it keeps them when it shows again. Apply and Discard changes work only while it does.
   */
  unsaved: boolean;
  /**
   * The working filter, as its General fields read, is the tab's default filter by the preset comparison, which
   * disables Clear all filters, the actions that save it as a preset, and Update on None. A duration whose text isn't
   * valid isn't, nor is a custom range with a problem.
   */
  filterIsDefault: boolean;
  /**
   * Load would leave the filter as it is: the working filter, as its General fields read, is the chosen preset's, or
   * the tab's default filter for None. Load is then disabled, saying nothing more.
   */
  loadDisabled: boolean;
  /**
   * The id of the preset whose filter the working filter, as its General fields read, is, or null. No two presets
   * share a filter, so there is at most one.
   */
  filterPreset: string | null;
  /**
   * Why Update from filter, in each preset row's menu, can't save the working filter into that preset, by the preset's
   * id: Update preset's reasons with that preset chosen, a General field's that would hold it included, or null.
   */
  updateFromFilterReasons: Readonly<Record<string, string | null>>;
  /** Each field's problem, or null while its value is valid. */
  problems: Record<FilterField, FieldProblem | null>;
  /** Whether each field shows its problem. */
  flagged: Record<FilterField, boolean>;
  /**
   * Whether each action is disabled, or the first General field that holds it. The new preset name sits beside Add
   * Preset, so it disables it rather than holding it.
   */
  actions: Record<FilterAction, FilterActionBlock>;
  /** The problem of the name typed in Edit Preset, or null while it is valid or closed. Any problem disables Save. */
  presetEditProblem: FieldProblem | null;
  presetEditFlagged: boolean;
}

/**
 * The Filter tab: a working copy of the applied filter and the saved presets, edited on the General, Tags, and
 * Presets sections, which Apply makes the applied filter and saves. The panel shows and hides the tab, and the working
 * copy and its section stay while it is hidden, until Apply, Discard changes, or a preset picked in the Library tab.
 */
export interface FilterDialog {
  /** Whether the Filter tab shows. */
  readonly isOpen: ReadonlySignal<boolean>;
  /** The tab shown, or null before the dialog first opens. */
  readonly tab: ReadonlySignal<FilterDialogTab | null>;
  /** The working copy, or null before the dialog first opens. It stays while the dialog is closed. */
  readonly view: ReadonlySignal<FilterDialogView | null>;
  /** Moves to a field, showing its section and focusing it, when a held action is pressed. */
  readonly reveal: FieldReveal<FilterField>;

  /**
   * The tab shows, on the section it was left on, General the first time. Without unsaved changes it starts over from
   * the applied filter and the saved presets. It then loads the sources, tags, and presets, keeping the working copy,
   * and takes the loaded presets by the merge, which keeps the tab's preset changes and takes the server's version of
   * every other preset. Nothing loads while the server fails the compatibility check or runs without a library; a tab
   * that shows then loads once the server is ready. Showing on the Presets section starts Choose Preset over.
   *
   * While it shows, a tag catalog change, a source enabled or disabled, or a resync loads them again the same way,
   * once for a burst of them, without starting over, so the working copy, a typed new preset name, Choose Preset's
   * choice, and an open Edit Preset stay. Not while Apply's preset writes are being sent. Such a load that fails keeps
   * what the tab shows, says nothing, and sends one line to the log. A hidden tab loads when it next shows.
   */
  open(): Promise<void>;
  /** The tab hides without applying anything, keeping its changes. */
  close(): void;
  /** Shows a section. The Presets section coming into view starts Choose Preset over on the heading's preset. */
  showTab(tab: FilterDialogTab): void;
  /**
   * Saves each preset the tab changed, one write at a time, applies the working filter, closes the panel as the
   * overlay, and starts the library over. While a field it uses is not valid, it moves to that field instead, and while
   * presets would take each other's names or filters, it shows why in a notice instead. At the first write the server
   * refuses, it says why, takes the server's list by the merge, keeping the changes that didn't land, and applies
   * nothing; the writes that landed stay saved. While its preset writes are being sent, a second Apply does nothing.
   */
  apply(): Promise<void>;
  /** Puts back the applied filter and the saved presets at once, without asking, and the tab stays open. */
  discardChanges(): void;
  /** Goes back to the default filter and the saved presets, which Apply then applies. */
  clearAll(): void;
  /** Takes General tab fields the user changed. An empty duration means no limit. */
  changeGeneral(change: Partial<Omit<GeneralDraft, "sourceChecked" | "startSourceIds" | "added" | "created">>): void;
  checkSource(index: number, checked: boolean): void;
  /**
   * Only this source, in a source's menu: checks the source at `index` and unchecks the other enabled ones. A source
   * turned off on the server keeps its check, which can't be changed.
   */
  onlySource(index: number): void;
  /** Takes a duration's text while it is typed. The working filter takes it when the field changes. */
  typeDuration(which: "min" | "max", text: string): void;
  /**
   * Chooses a date filter's range. Custom range fills an empty From or To with today on this device, so the range is
   * valid at once; another choice keeps the dates in their fields until Apply.
   */
  chooseDateRange(range: "added" | "created", choice: DateRangeChoice): void;
  /** Takes a custom range's From or To, YYYY-MM-DD or empty. */
  changeDate(range: "added" | "created", end: "from" | "to", text: string): void;
  toggleTag(name: string, action: TagChipAction): void;
  /** True combines categories with AND, false with OR. */
  setGlobalMatch(and: boolean): void;
  /** Sets a category's match mode. The Uncategorized row's category id is empty. */
  setLocalMatch(categoryId: string, mode: TagMatchMode): void;
  /** Expands or collapses a tag category, which this device remembers. */
  toggleCategory(collapseKey: string): void;
  /**
   * Whether the filter the tab shows includes the tag, ignoring case: its working copy while it holds unsaved changes,
   * and otherwise the applied filter, which it starts over from when it next shows.
   */
  includesTag(name: string): boolean;
  /**
   * Filter by this tag, in a tag's menu: shows the tab on its Tags section, once the load it starts as it shows has
   * landed, with the tag included in the working filter, until Apply, and the category that lists it expanded.
   */
  filterByTag(name: string): Promise<void>;
  /** Chooses the preset Load and Update act on, by id, or None for an empty id. It loads nothing. */
  choosePreset(id: string): void;
  /**
   * Loads the chosen preset's filter into the tab, or the default filter for None, keeping the preset list. Apply then
   * applies it.
   */
  loadPreset(): void;
  /**
   * Load into filter, in a preset row's menu: loads the filter of the preset with this id into the tab, as Load does for
   * the chosen preset, keeping Choose Preset's choice. Nothing while the working filter is already that preset's.
   */
  loadIntoFilter(id: string): void;
  /** Saves the working filter into the chosen preset, until Apply saves the list. Held like Apply. */
  updatePreset(): void;
  /**
   * Update from filter, in a preset row's menu: saves the working filter into the preset with this id, as Update does
   * for the chosen preset, until Apply saves the list. Nothing while `updateFromFilterReasons` says why it can't.
   */
  updateFromFilter(id: string): void;
  typeNewPresetName(text: string): void;
  /**
   * Asks which profiles show the new preset, once a second profile exists, then adds the working filter as the last
   * preset, with the typed name and the answer, until Apply creates it. Disabled while the name is empty or taken, and
   * held like Apply. Cancelling the question adds nothing and keeps the typed name.
   */
  addPreset(): Promise<void>;
  /**
   * Moves the preset at `from` to `to`, both counted among the presets the profile shows, until Apply saves the list.
   * Only that preset moves: it goes right before the shown preset it was dropped in front of, or right after the last
   * shown one, and every other preset, those the profile hides included, keeps its order.
   */
  movePreset(from: number, to: number): void;
  /** Opens Edit Preset on the preset with this id, with its name and its Show in, as held or as saved. */
  editPreset(id: string): void;
  /** Takes the name typed in Edit Preset. */
  typePresetName(text: string): void;
  /** Takes Edit Preset's Show in as its checkboxes change. */
  choosePresetShowIn(choice: ShowInChoice): void;
  /**
   * Renames the preset to the typed name and holds its Show in, until Apply saves them, and closes Edit Preset. Does
   * nothing while the name is empty or another preset's. A Show in put back as it was saved holds nothing.
   */
  savePresetEdit(): void;
  /** Closes Edit Preset without a change. */
  cancelPresetEdit(): void;
  /**
   * Asks first, then deletes the preset Edit Preset is on, until Apply saves the list, and closes it. Cancel keeps it
   * open with the typed name.
   */
  deleteEditedPreset(): Promise<void>;
  /** Delete…, in a preset row's menu: asks first, as Edit Preset's Delete does, then deletes it, until Apply saves the list. */
  deletePreset(id: string): Promise<void>;
  /**
   * A tag was renamed or deleted: `revise` changes the tag lists of the working copy, the preset list, which may hold
   * changes Apply hasn't made, so Apply doesn't put the old name back, and its saved copy, and the default filter and
   * its saved copy, so None stays None and Update on None stays disabled.
   */
  reviseTags(revise: (selected: string[], excluded: string[]) => void): void;
}

export interface FilterDialogOptions {
  store: AppStore;
  api: AppApi;
  connection: Pick<ServerConnection, "loadPresets" | "on">;
  library: Pick<Library, "commitQuery">;
  /** Apply closes the panel as the overlay; beside the player it stays open. Filter by this tag shows the tab. */
  panel: Pick<PanelHost, "closeIfOverlay" | "showTab">;
  /** This device's memory, for the tag categories expanded. */
  device: DeviceStore;
  /** The in-app dialogs, for the confirmations, the creation question, and the notices of what failed. */
  dialogs: Pick<Dialogs, "confirm" | "notice" | "choose">;
  /** The one-off messages: Apply and Update preset say what they did. */
  notifications: Pick<Notifications, "notify">;
  /** The tag catalog the tabs share, which takes each catalog the dialog loads. */
  tagCatalog: Pick<TagCatalog, "load">;
  /** The source list, which the tab lists the profile's sources from. */
  sources: SourceList;
}

export function createFilterDialog(options: FilterDialogOptions): FilterDialog {
  const { store, api, connection, library, panel, device, dialogs, notifications } = options;

  const isOpen = signal(false);
  const tab = signal<FilterDialogTab | null>(null);
  const view = signal<FilterDialogView | null>(null);
  const reveal = createFieldReveal<FilterField>();
  /** How many presets Add Preset has added, which numbers their temporary ids. */
  let unsavedPresets = 0;
  /**
   * Apply's preset writes are being sent. A second Apply would send them again from the saved list as it was, and a
   * load for a server event would replace the saved list the writes are landing in, so both do nothing until the writes
   * finish.
   */
  let savingPresets = false;
  /** The load the tab started as it showed, until it ends, which Filter by this tag waits for. */
  let opening: Promise<boolean> | null = null;

  /** The profiles as the server last listed them, or none before they have loaded. */
  function profileList(): Profile[] {
    return store.profiles.peek() ?? [];
  }

  /**
   * A preset's Show in as the server has it, or for a preset added since the last Apply, as the creation question's
   * answer gives it.
   */
  function savedShowIn(state: FilterDialogState, id: string): ShowInChoice {
    const saved = state.savedPresets.some((row) => row.id === id) ? { id } : null;
    return startingShowIn("preset", saved, state.onlyProfiles[id] ?? null, profileList(), store.newProfiles.peek());
  }

  /** The Show in choices Apply saves: each one held for a preset the tab still has that differs from its saved one. */
  function showInChanges(state: FilterDialogState): { id: string; choice: ShowInChoice }[] {
    return state.presets.flatMap((row) => {
      const choice = state.showIn[row.id];
      return choice && !sameShowIn(choice, savedShowIn(state, row.id)) ? [{ id: row.id, choice }] : [];
    });
  }

  /**
   * Whether the active profile shows the preset with this id: as its held Show in says, until Apply saves it, and
   * otherwise unless the profile hides it. A preset added since the last Apply shows, as both creation answers show it
   * in the active profile.
   */
  function presetShown(state: FilterDialogState, id: string): boolean {
    return shownWithHeld(state.showIn[id], store.activeProfile.peek(), showsPreset(store.profileHidden.peek(), id));
  }

  /**
   * Works out the heading, the unsaved changes, whether the filter is the default one, and the fields' and actions'
   * problems. The heading's preset follows the working filter: None for the default filter, a saved preset with the
   * same filter, or else the last preset. The heading stars it while the filter, as its General fields read, differs
   * from its filter, as while a duration's text isn't valid, a custom range has a problem, or no enabled source is
   * checked. The chosen preset stays where it was put, or None once the list no longer has it. Presets go by id. In a
   * profile, the heading and Choose Preset name only the presets it shows, and filters compare as it sees them, without
   * the conditions on the tags and sources it hides.
   */
  function settled(state: FilterDialogState): FilterDialogView {
    const seen = store.filterView.peek();
    const shown = (id: string) => presetShown(state, id);
    const shownPresets = state.presets.filter((row) => shown(row.id));
    const problems = filterFieldProblems(state.general, state.sources, state.newPresetName, state.presets, shown);
    const edit = state.presetEdit;
    const presetEditProblem = edit ? editPresetNameProblem(edit.name, state.presets, edit.id, shown) : null;
    const applied = store.shownApplied.peek();
    const seenRows = (rows: readonly PresetRow[]) => rows.map((row) => ({ ...row, filterState: seen(row.filterState) }));
    const presetsChanged = !presetListsEqual(seenRows(state.presets), seenRows(state.savedPresets)) || showInChanges(state).length > 0;
    // A duration still being typed isn't in the working filter yet, so it counts as its field reads. Text that isn't
    // valid, a custom range with a problem, or no enabled source checked differs from every filter.
    const typed = filterAsFieldsRead(state.working, state.general, state.sources);
    // The preset follows the working filter, so text passed through while typing, such as an emptied field, doesn't
    // change it; only the heading's star follows the text.
    const headingPreset = dialogPresetBase(state.working, shownPresets, state.headingPreset, state.defaultFilter, seen);
    const chosen = shownPresets.find((row) => row.id === state.chosenPreset);
    const defaultFilter = !!typed && sameFilterSeen(typed, state.defaultFilter, seen);
    const defaultChanged = !filterStatesEqualForPresetMatch(state.defaultFilter, state.savedDefaultFilter);
    // No preset may hold the profile's default filter, the built-in one, which the server refuses, or another preset's,
    // so Add Preset and Update check every preset the profile shows, the chosen one too, since updating a preset with
    // the filter it has changes nothing.
    const holder = typed ? shownPresets.find((row) => sameFilterSeen(row.filterState, typed, seen)) : undefined;
    const filterReason =
      defaultFilter || (!!typed && isDefaultFilter(seen(typed))) ? DEFAULT_FILTER_PRESET_REASON : holder ? sharedFilterReason(holder.name) : null;
    // The server also refuses a preset whose filter, as it would store it, a preset the profile hides has, which the tab
    // doesn't name. It stores the tab's filter as posted for Add Preset, an Update into a preset not saved yet, and an
    // Update into a saved preset that holds no condition on what the profile hides, in a profile that hides no source,
    // so those check the hidden presets' filters. Any other Update keeps the preset's conditions on what the profile
    // hides, which only the server works out, so it is left to the server's refusal. Update on None writes the profile's
    // default filter, which the server never compares with presets: its own check keeps None apart from the presets the
    // tab lists, which a hidden one isn't.
    const hiddenPresets = state.presets.filter((row) => !shown(row.id));
    const hiddenReason =
      typed && hiddenPresets.some((row) => filterStatesEqualForPresetMatch(row.filterState, typed)) ? HIDDEN_PRESET_FILTER_REASON : null;
    const hidesSource = profileHidesSource();
    const updateBlock = (id: string) => {
      const saved = state.savedPresets.find((row) => row.id === id);
      const storedAsPosted =
        !saved ||
        (!hidesSource && filterStatesEqualForPresetMatch(projectFilter(saved.filterState, store.profileHidden.peek()), saved.filterState));
      return blockOf("updatePreset", problems, filterReason ?? (storedAsPosted ? hiddenReason : null));
    };
    const updateFromFilterReasonOf = (block: FilterActionBlock) => block.reason ?? (block.heldBy ? filterHeldReason("updatePreset", block.heldBy) : null);
    // Presets that would take each other's names, or filters, in a loop can't be saved in any order, which the walk that
    // orders Apply's writes finds, whatever the loop's size.
    const plan = presetsChanged ? planPresetWrites(state.savedPresets, state.presets, seen) : null;
    const loop = plan?.loop ? presetLoopReason(plan.loop, state.presets) : null;
    return {
      ...state,
      headingPreset,
      chosenPreset: chosen?.id ?? null,
      heading: presetHeading(presetAnchorForFilter(typed, shownPresets, headingPreset, state.defaultFilter, seen)),
      shownPresets,
      presetsChanged,
      applied,
      unsaved: !typed || filterDialogHasUnsavedChanges(seen(typed), seen(applied), presetsChanged || defaultChanged),
      filterIsDefault: defaultFilter,
      loadDisabled: !!typed && sameFilterSeen(typed, chosen?.filterState ?? state.defaultFilter, seen),
      filterPreset: holder?.id ?? null,
      updateFromFilterReasons: Object.fromEntries(state.presets.map((row) => [row.id, updateFromFilterReasonOf(updateBlock(row.id))])),
      problems,
      flagged: Object.fromEntries(Object.entries(problems).map(([field, problem]) => [field, isFlagged(problem)])) as Record<FilterField, boolean>,
      actions: {
        apply: loop ? { disabled: false, heldBy: null, reason: loop.text, blocked: { logText: loop.logText } } : blockOf("apply", problems, null),
        addPreset: blockOf("addPreset", problems, filterReason ?? hiddenReason),
        // Update writes into the default filter on None, which no preset may hold either.
        updatePreset: chosen
          ? updateBlock(chosen.id)
          : blockOf(
              "updatePreset",
              problems,
              defaultFilter ? DEFAULT_FILTER_ALREADY_REASON : holder ? sharedFilterReason(holder.name) : null
            )
      },
      presetEditProblem,
      presetEditFlagged: isFlagged(presetEditProblem)
    };
  }

  /** An action's state. It is disabled, saying why, while `reason` says it can't be used, before any field holds it. */
  function blockOf(action: FilterAction, problems: Record<FilterField, FieldProblem | null>, reason: string | null): FilterActionBlock {
    if (reason) {
      return { disabled: true, heldBy: null, reason };
    }
    const block = actionBlock(FILTER_ACTION_FIELDS[action], problems, FILTER_ACTION_BESIDE[action]);
    // A field beside the action disables it, so only a General field can hold it.
    return { disabled: block.disabled, heldBy: block.heldBy as GeneralField | null };
  }

  /**
   * Says whether the action can't proceed. A disabled action does nothing; a held one moves to the first field that
   * holds it, showing its section, and nothing pops up or is relayed: the field's icon and tooltip say what it expects.
   * Apply blocked by a loop of presets shows why in a notice.
   */
  function blocked(action: FilterAction): boolean {
    const block = view.peek()?.actions[action];
    if (!block) {
      return false;
    }
    if (block.blocked) {
      void dialogs.notice(block.reason!, block.blocked.logText);
      return true;
    }
    if (block.heldBy) {
      // The section is chosen before the move, which shows it and focuses the field at once, within the press.
      tab.value = FILTER_FIELD_SECTION[block.heldBy];
      reveal.reveal(block.heldBy);
    }
    return block.disabled || block.heldBy !== null;
  }

  function update(change: Partial<FilterDialogState>): void {
    const current = view.peek();
    if (current) {
      view.value = settled({ ...current, ...change });
    }
  }

  /** The working filter with the General tab read into it. */
  function readGeneral(state: FilterDialogState): FilterState {
    return filterWithGeneralDraft(state.working, state.general, state.sources);
  }

  function readExpanded(): Set<string> {
    const isKeyList = (value: unknown): value is string[] => Array.isArray(value) && value.every((key) => typeof key === "string");
    return new Set(device.read(EXPANDED_CATEGORIES_KEY, [] as string[], isKeyList));
  }

  async function loadRemote(): Promise<{ sources: FilterSource[]; tagModel: FilterTagModel | null; presets: PresetRow[] }> {
    // The store takes every source, which the Library tab's Filters line counts as the tab lists them, the profile's.
    const sourceList = await options.sources.load();
    // The shared catalog's load, which another one already on its way serves too.
    const tagModel = (await options.tagCatalog.load()) as FilterTagModel | null;
    await connection.loadPresets();
    return {
      sources: profileSourcesOf(sourceList),
      tagModel,
      presets: presetRowsFromApi(store.presets.peek())
    };
  }

  /** Whether the active profile hides a source the server lists, whose condition an Update in it keeps. */
  function profileHidesSource(): boolean {
    const shownSources = store.profileSourceIds.peek();
    return shownSources !== null && (store.sources.peek() ?? []).some((source) => !shownSources.has(source.id.toLowerCase()));
  }

  /** The sources the tab lists: the active profile's, from every source the server lists. */
  function profileSourcesOf(sources: readonly FilterSource[]): FilterSource[] {
    return profileSources(sources, store.profileSourceIds.peek());
  }

  /**
   * Lists the active profile's sources in place of the ones listed, as after its sources changed, keeping the working
   * filter and each source's check by id, as a load does.
   */
  function takeProfileSources(): void {
    const current = view.peek();
    if (!current) {
      return;
    }
    const sources = profileSourcesOf(store.sources.peek() ?? []);
    update({
      sources,
      general: { ...current.general, sourceChecked: sourceChecksForLoaded(current.general, current.sources, sources, current.working) }
    });
  }

  /**
   * Starts the dialog over from the applied filter, as the active profile applies it, the preset dropdown's preset, and
   * the profile's default filter.
   */
  function workingFromHeader(): Pick<FilterDialogState, "working" | "headingPreset" | "defaultFilter" | "savedDefaultFilter"> {
    return {
      working: cloneFilterState(store.shownApplied.peek()),
      headingPreset: store.activePresetId.peek(),
      defaultFilter: store.defaultFilter.peek(),
      savedDefaultFilter: store.defaultFilter.peek()
    };
  }

  /**
   * Takes loaded sources, tags, and presets, keeping the working filter, the General fields as they are, such as a
   * duration still being typed or every source unchecked, with each source's check carried over by id, and the source
   * list they were filled from. The presets are taken by the merge.
   */
  function takeRemote(current: FilterDialogView, remote: Awaited<ReturnType<typeof loadRemote>>): void {
    update({
      sources: remote.sources,
      tagModel: remote.tagModel,
      ...presetsTaking(current, remote.presets),
      general: {
        ...current.general,
        sourceChecked: sourceChecksForLoaded(current.general, current.sources, remote.sources, current.working)
      }
    });
  }

  /**
   * A loaded preset list, taken by the merge: the tab keeps its preset changes, and takes the server's version of every
   * other preset, and the loaded list becomes the saved one. With no preset changes, the tab's list is the loaded one.
   * A filter counts as changed as the active profile sees it.
   */
  function presetsTaking(current: FilterDialogState, loaded: PresetRow[]): Pick<FilterDialogState, "presets" | "savedPresets"> {
    return { presets: mergePresetLists(current.presets, current.savedPresets, loaded, store.filterView.peek()), savedPresets: loaded };
  }

  /** Loads the presets again and takes them by the merge, unless they don't load. */
  async function reloadPresets(): Promise<void> {
    if (await connection.loadPresets()) {
      const current = view.peek();
      if (current) {
        update(presetsTaking(current, presetRowsFromApi(store.presets.peek())));
      }
    }
  }

  /** Sends one of Apply's preset writes, by id, with this device's client id. */
  function sendWrite(write: PresetWrite): Promise<Response> {
    const clientId = store.identity.clientId;
    const route = (id: string, action: string) => `/api/presets/${encodeURIComponent(id)}/${action}`;
    switch (write.kind) {
      case "delete":
        return api.post(route(write.id, "delete"), { clientId } satisfies Schemas["DeletePresetRequest"]);
      case "rename":
        return api.post(route(write.id, "rename"), { name: write.name, clientId } satisfies Schemas["RenamePresetRequest"]);
      case "update": {
        // In a profile, the server keeps the preset's conditions on what the profile hides.
        const profileId = store.activeProfileId.peek();
        return api.post(route(write.id, "update"), {
          filterState: serializeFilterStateForApi(write.filterState),
          ...(profileId === null ? {} : { profileId }),
          clientId
        } satisfies Schemas["UpdatePresetFilterRequest"]);
      }
      case "create": {
        // "Only this profile" names the profile; "All profiles" sends none.
        const onlyProfileId = view.peek()!.onlyProfiles[write.id] ?? null;
        return api.post("/api/presets/add", {
          name: write.name,
          filterState: serializeFilterStateForApi(write.filterState),
          ...(onlyProfileId === null ? {} : { onlyProfileId }),
          clientId
        } satisfies Schemas["AddPresetRequest"]);
      }
      case "reorder":
        // After the creates, so each new preset has the id the server gave it.
        return api.post("/api/presets/reorder", {
          presetIds: view.peek()!.presets.map((row) => row.id),
          clientId
        } satisfies Schemas["ReorderPresetsRequest"]);
    }
  }

  /**
   * The saved list takes a write that landed, and a new preset takes the id the server gave it, wherever the tab has
   * it, which it answers.
   */
  async function takeLanded(write: PresetWrite, response: Response): Promise<string | undefined> {
    const current = view.peek()!;
    const saved = current.savedPresets;
    switch (write.kind) {
      case "delete":
        update({ savedPresets: saved.filter((row) => row.id !== write.id) });
        return;
      case "rename":
        update({ savedPresets: saved.map((row) => (row.id === write.id ? { ...row, name: write.name } : row)) });
        return;
      case "update":
        update({ savedPresets: saved.map((row) => (row.id === write.id ? { ...row, filterState: cloneFilterState(write.filterState) } : row)) });
        return;
      case "reorder": {
        const savedById = new Map(saved.map((row) => [row.id, row]));
        update({ savedPresets: current.presets.map((row) => savedById.get(row.id) ?? row) });
        return;
      }
      case "create": {
        const id = String(((await readJson(response)) as ApiPreset).id);
        const after = view.peek()!;
        const renamed = (ref: string | null) => (ref === write.id ? id : ref);
        // Saved, it no longer needs its creation answer, and a held Show in moves to its new id.
        const { [write.id]: _answer, ...onlyProfiles } = after.onlyProfiles;
        const { [write.id]: heldShowIn, ...showIn } = after.showIn;
        update({
          presets: after.presets.map((row) => (row.id === write.id ? { ...row, id } : row)),
          savedPresets: [...after.savedPresets, { id, name: write.name, filterState: cloneFilterState(write.filterState) }],
          headingPreset: renamed(after.headingPreset),
          chosenPreset: renamed(after.chosenPreset),
          presetEdit: after.presetEdit?.id === write.id ? { ...after.presetEdit, id } : after.presetEdit,
          onlyProfiles,
          showIn: heldShowIn ? { ...showIn, [id]: heldShowIn } : showIn
        });
        return id;
      }
    }
  }

  /**
   * Sends one of Apply's writes and lets `take` take it once it lands, saying whether it did. A refusal says so, with
   * the server's reason when it gives one, and takes the server's list by the merge. A write that couldn't reach the
   * server keeps the tab's list as the writes left it, and a 401 shows only the pairing prompt.
   */
  async function sendAndTake(send: () => Promise<Response>, take: (response: Response) => Promise<unknown>): Promise<boolean> {
    try {
      const response = await send();
      if (!response.ok) {
        noticeRequestFailure(dialogs, "Saving presets failed", await refusalError(response));
        await reloadPresets();
        return false;
      }
      await take(response);
      return true;
    } catch (saveError) {
      noticeRequestFailure(dialogs, "Saving presets failed", saveError);
      return false;
    }
  }

  /**
   * Sends the tab's preset changes, one write at a time in order, then each held Show in, a new preset's under the id
   * the server gave it, and says whether every one landed. Each that lands is saved, so only what didn't land stays
   * unsaved. It stops at the first write the server refuses or that couldn't reach it. While it runs, Apply and the
   * loads for server events do nothing.
   */
  async function savePresets(): Promise<boolean> {
    const current = view.peek()!;
    const plan = planPresetWrites(current.savedPresets, current.presets, store.filterView.peek());
    if (!plan.writes) {
      return false;
    }
    // Worked out before the creates, which a new preset's Show in is compared against its creation answer for.
    const showIn = showInChanges(current);
    const createdIds = new Map<string, string>();
    savingPresets = true;
    try {
      for (const write of plan.writes) {
        const took = await sendAndTake(
          () => sendWrite(write),
          async (response) => {
            const id = await takeLanded(write, response);
            if (write.kind === "create" && id !== undefined) {
              createdIds.set(write.id, id);
            }
          }
        );
        if (!took) {
          return false;
        }
      }
      for (const change of showIn) {
        const id = createdIds.get(change.id) ?? change.id;
        const took = await sendAndTake(
          () => api.post("/api/profiles/visibility", visibilityRequest("preset", id, change.choice, store.identity.clientId)),
          async () => {
            // The row follows the profile list again, which `profilesChanged` brings over the event stream, in no set
            // order with this answer, so it can show as it was until that arrives.
            const { [id]: _saved, ...held } = view.peek()!.showIn;
            update({ showIn: held });
          }
        );
        if (!took) {
          return false;
        }
      }
      return true;
    } finally {
      savingPresets = false;
    }
  }

  /**
   * Saves the tab's default filter into the active profile, when Update on None changed it, and answers the profile as
   * the server saved it, or null when there was nothing to save. A refusal says so in a notice, with the server's
   * reason, keeps the change unsaved, and answers false.
   */
  async function saveDefaultFilter(): Promise<Profile | null | false> {
    const current = view.peek()!;
    const profile = store.activeProfile.peek();
    if (!profile || filterStatesEqualForPresetMatch(current.defaultFilter, current.savedDefaultFilter)) {
      return null;
    }
    try {
      const saved = (await api.postJson(`/api/profiles/${encodeURIComponent(profile.id)}/update`, {
        defaultFilter: serializeFilterStateForApi(current.defaultFilter),
        clientId: store.identity.clientId
      } satisfies Schemas["UpdateProfileRequest"])) as Profile;
      update({ savedDefaultFilter: current.defaultFilter });
      return saved;
    } catch (error) {
      noticeRequestFailure(dialogs, "Saving the default filter failed", error);
      return false;
    }
  }

  /**
   * Loads the sources, tags, and presets. The first time, it starts the working copy from the applied filter, on
   * General; after that it keeps the working copy and only takes what loaded, as a load for a server event does. Says
   * whether it loaded; a failure shows in the in-app notice as `failure`, with the server's reason when it gives one,
   * except a 401, whose pairing prompt is the thing to act on. Nothing loads while the server fails the compatibility check or runs
   * without a library.
   */
  async function start(failure: string): Promise<boolean> {
    if (store.heldBack.peek()) {
      return false;
    }
    let remote: Awaited<ReturnType<typeof loadRemote>>;
    try {
      remote = await loadRemote();
    } catch (error) {
      noticeRequestFailure(dialogs, failure, error);
      return false;
    }
    const current = view.peek();
    if (current) {
      takeRemote(current, remote);
      return true;
    }
    const begin = workingFromHeader();
    view.value = settled({
      ...begin,
      chosenPreset: null,
      general: generalDraftFromFilter(begin.working, remote.sources),
      sources: remote.sources,
      tagModel: remote.tagModel,
      presets: remote.presets,
      savedPresets: remote.presets,
      expanded: readExpanded(),
      newPresetName: "",
      presetEdit: null,
      onlyProfiles: {},
      showIn: {}
    });
    startChoiceOver();
    if (tab.peek() === null) {
      tab.value = "general";
    }
    return true;
  }

  /**
   * Puts back the applied filter, as the active profile applies it, and the saved presets, with no Show in held, with
   * the sources and tags already loaded.
   */
  function restart(): void {
    const current = view.peek();
    if (!current) {
      return;
    }
    const begin = workingFromHeader();
    const presets = presetRowsFromApi(store.presets.peek());
    update({
      ...begin,
      general: generalDraftFromFilter(begin.working, current.sources),
      presets,
      savedPresets: presets,
      newPresetName: "",
      presetEdit: null,
      onlyProfiles: {},
      showIn: {}
    });
    startChoiceOver();
  }

  /** Takes the Tags section's expanded categories, which this device remembers, with `change`. */
  function setExpanded(expanded: ReadonlySet<string>, change: Partial<FilterDialogState> = {}): void {
    device.write(EXPANDED_CATEGORIES_KEY, Array.from(expanded));
    update({ ...change, expanded });
  }

  /** Choose Preset starts over on the preset the heading names, its base while starred. */
  function startChoiceOver(): void {
    const current = view.peek();
    if (current) {
      update({ chosenPreset: current.headingPreset });
    }
  }

  // A tab that showed while the server had no library loaded nothing, so while it shows it loads once the server is
  // ready, keeping its changes.
  connection.on("serverReady", () => {
    if (isOpen.peek()) {
      void start("Filter load failed");
    }
  });

  /** Whether a load for a server event can go: the tab shows, has loaded once, and nothing holds the load back. */
  function eventLoadCanGo(): boolean {
    return isOpen.peek() && view.peek() !== null && !store.heldBack.peek() && !savingPresets;
  }

  /**
   * Loads the sources, tags, and presets again for a server event, as opening the tab does once it has loaded, without
   * starting over. A failure keeps what the tab shows and says nothing, sending one line to the log naming the error's
   * status or kind, never a name; a 401 has sent its own line and asked for pairing.
   */
  async function loadForEvents(): Promise<void> {
    if (!eventLoadCanGo()) {
      return;
    }
    let remote: Awaited<ReturnType<typeof loadRemote>>;
    try {
      remote = await loadRemote();
    } catch (error) {
      if (!(error instanceof UnauthorizedError)) {
        void api.relayLog("warn", failureLine("filter=event-load-failed", error));
      }
      return;
    }
    // Apply's writes may have started while it loaded, and they land in the saved list it would replace.
    const current = view.peek();
    if (current && !savingPresets) {
      takeRemote(current, remote);
    }
  }

  /** Loads the tab again once for a burst of server events. */
  const eventLoads = createCoalescedRefresh(loadForEvents);

  function requestEventLoad(): void {
    if (eventLoadCanGo()) {
      void eventLoads.request();
    }
  }

  // A tag catalog change, a source added, renamed, removed, enabled, or disabled, or a resync changes what the tab lists.
  // While it shows it loads again; a hidden tab loads when it next shows.
  connection.on("tagCatalogChanged", requestEventLoad);
  connection.on("sourceAdded", requestEventLoad);
  connection.on("sourceRenamed", requestEventLoad);
  connection.on("sourceRemoved", requestEventLoad);
  connection.on("sourceStateChanged", requestEventLoad);
  connection.on("resyncRequired", requestEventLoad);

  // Presets reloaded for a preset event or a resync are taken by the merge, whether the tab shows or not, so its preset
  // changes stay. While Apply's writes are being sent, the reload would replace the saved list they land in, and Apply
  // reloads once they have.
  connection.on("presetsReloaded", () => {
    const current = view.peek();
    if (current && !savingPresets) {
      update(presetsTaking(current, presetRowsFromApi(store.presets.peek())));
    }
  });

  // The applied preset's new filter from another device: the working filter takes it, as the active profile applies it,
  // while it was the applied filter, as its General fields read, and otherwise stays as the user left it. The tab
  // doesn't start over, so its preset changes, a typed new preset name, and an open Edit Preset stay. The view's
  // applied filter is the one before, until this update settles it again.
  function followApplied(): void {
    const current = view.peek();
    const typed = current ? filterAsFieldsRead(current.working, current.general, current.sources) : null;
    if (!current || !typed || !sameFilterSeen(typed, current.applied, store.filterView.peek())) {
      return;
    }
    const working = cloneFilterState(store.shownApplied.peek());
    update({ working, general: generalDraftFromFilter(working, current.sources) });
  }

  /** A date filter's fields, which the working filter takes at once, but for a custom range with a problem. */
  function takeDateRange(current: FilterDialogView, range: "added" | "created", draft: DateRangeDraft): void {
    const general = { ...current.general, [range]: draft };
    update({ general, working: filterWithGeneralDraft(current.working, general, current.sources) });
  }

  /** Takes the sources' checks, which the working filter takes at once. */
  function takeSourceChecks(current: FilterDialogView, sourceChecked: boolean[]): void {
    const general = { ...current.general, sourceChecked };
    update({ general, working: filterWithGeneralDraft(current.working, general, current.sources) });
  }

  /**
   * Loads a preset's filter into the tab, or the profile's default filter for None, without the conditions on the tags
   * the active profile hides, keeping the preset list.
   */
  function loadInto(current: FilterDialogView, row: PresetRow | undefined): void {
    const working = cloneFilterState(projectFilter(row ? row.filterState : current.defaultFilter, store.profileHidden.peek()));
    update({ working, headingPreset: row?.id ?? null, general: generalDraftFromFilter(working, current.sources) });
  }

  /** Saves the working filter into the preset at `index`, until Apply saves the list, and says so. */
  function updateInto(current: FilterDialogView, index: number): void {
    const name = current.presets[index]!.name;
    const working = readGeneral(current);
    const presets = current.presets.slice();
    presets[index] = { ...presets[index]!, filterState: cloneFilterState(working) };
    // The log leaves the preset's name out.
    notifications.notify({
      kind: "actions",
      text: `Updated preset "${name}" locally — Apply to save.`,
      key: "filter",
      logText: "Updated preset locally — Apply to save."
    });
    update({ working, presets });
  }

  /** Asks before deleting a preset, and says whether the user confirmed. */
  function confirmDelete(row: PresetRow): Promise<boolean> {
    return dialogs.confirm({ message: `Delete preset "${row.name}"?`, confirmLabel: "Delete", danger: true });
  }

  /**
   * Deletes the preset with this id, with `change`, until Apply saves the list, dropping any Show in held for it. The
   * heading's preset goes to None, and the chosen one does once the list no longer has it.
   */
  function removePreset(current: FilterDialogView, id: string, change: Partial<FilterDialogState> = {}): void {
    const { [id]: _held, ...showIn } = current.showIn;
    update({
      ...change,
      presets: current.presets.filter((preset) => preset.id !== id),
      headingPreset: current.headingPreset === id ? null : current.headingPreset,
      showIn
    });
  }

  const dialog: FilterDialog = {
    isOpen,
    tab,
    view,
    reveal,

    // Without unsaved changes it starts over at once, so a filter applied elsewhere shows while it loads again. The
    // Presets section comes into view when the tab shows on it, however the tab came to show.
    async open() {
      isOpen.value = true;
      if (view.peek() && !view.peek()!.unsaved) {
        restart();
      }
      if (tab.peek() === "presets") {
        startChoiceOver();
      }
      const load = start("Filter load failed");
      opening = load;
      try {
        await load;
      } finally {
        if (opening === load) {
          opening = null;
        }
      }
    },

    close() {
      isOpen.value = false;
      update({ presetEdit: null });
    },

    showTab(next) {
      const comesIntoView = next === "presets" && tab.peek() !== "presets" && isOpen.peek();
      tab.value = next;
      if (comesIntoView) {
        startChoiceOver();
      }
    },

    async apply() {
      const before = view.peek();
      if (!before || store.heldBack.peek() || savingPresets || blocked("apply")) {
        return;
      }
      update({ working: readGeneral(before) });
      if (view.peek()!.presetsChanged && !(await savePresets())) {
        return;
      }
      const savedProfile = await saveDefaultFilter();
      if (savedProfile === false) {
        return;
      }

      const current = view.peek()!;
      const working = readGeneral(current);
      // One batch, so the device's memory takes the applied filter and its preset once.
      batch(() => {
        store.activePresetId.value = dialogPresetBase(working, current.shownPresets, current.headingPreset, current.defaultFilter, store.filterView.peek());
        store.appliedFilter.value = cloneFilterState(working);
      });
      // The profile's new default filter, after the filter it names None, so the device on None doesn't follow it too.
      if (savedProfile) {
        store.takeSavedProfile(savedProfile);
      }
      // Choose Preset starts over on the applied preset, as the tab does. A date filter not on Custom range drops the
      // dates its fields kept.
      update({
        working,
        general: generalDraftAfterApply(current.general),
        headingPreset: store.activePresetId.peek(),
        chosenPreset: store.activePresetId.peek()
      });
      await reloadPresets();
      void panel.closeIfOverlay();
      notifications.notify({ kind: "actions", text: "Filters applied.", key: "filter" });
      await library.commitQuery();
    },

    discardChanges() {
      restart();
    },

    clearAll() {
      const current = view.peek();
      if (!current) {
        return;
      }
      const working = cloneFilterState(projectFilter(current.savedDefaultFilter, store.profileHidden.peek()));
      // It is a change while the applied filter isn't the profile's default, which Apply then applies.
      update({
        working,
        general: generalDraftFromFilter(working, current.sources),
        headingPreset: null,
        presets: current.savedPresets,
        defaultFilter: current.savedDefaultFilter,
        onlyProfiles: {},
        showIn: {}
      });
    },

    changeGeneral(change) {
      const current = view.peek();
      if (!current) {
        return;
      }
      const general = { ...current.general, ...change };
      update({ general, working: filterWithGeneralDraft(current.working, general, current.sources) });
    },

    checkSource(index, checked) {
      const current = view.peek();
      if (!current) {
        return;
      }
      const sourceChecked = current.general.sourceChecked.slice();
      sourceChecked[index] = checked;
      takeSourceChecks(current, sourceChecked);
    },

    onlySource(index) {
      const current = view.peek();
      if (!current?.sources[index]) {
        return;
      }
      const checked = current.general.sourceChecked;
      takeSourceChecks(current, current.sources.map((source, other) => other === index || (source.isEnabled === false && !!checked[other])));
    },

    typeDuration(which, text) {
      const current = view.peek();
      if (current) {
        const general = which === "min" ? { ...current.general, minText: text } : { ...current.general, maxText: text };
        update({ general });
      }
    },

    chooseDateRange(range, choice) {
      const current = view.peek();
      if (!current) {
        return;
      }
      const before = current.general[range];
      const today = localDayText(new Date());
      const after: DateRangeDraft =
        choice === "custom"
          ? { choice, fromText: before.fromText || today, toText: before.toText || today }
          : { ...before, choice };
      takeDateRange(current, range, after);
    },

    changeDate(range, end, text) {
      const current = view.peek();
      if (current) {
        const before = current.general[range];
        takeDateRange(current, range, end === "from" ? { ...before, fromText: text } : { ...before, toText: text });
      }
    },

    toggleTag(name, action) {
      const current = view.peek();
      if (current) {
        update({ working: toggleFilterTag(current.working, name, action) });
      }
    },

    setGlobalMatch(and) {
      const current = view.peek();
      if (current) {
        update({ working: { ...cloneFilterState(current.working), globalMatchMode: and } });
      }
    },

    setLocalMatch(categoryId, mode) {
      const current = view.peek();
      if (current) {
        // A category without a mode filters as AND, so AND leaves no entry, and the filter can match its preset again.
        const working = withoutAndLocalModes({
          ...cloneFilterState(current.working),
          categoryLocalMatchModes: { ...current.working.categoryLocalMatchModes, [categoryId]: mode }
        });
        update({ working });
      }
    },

    toggleCategory(collapseKey) {
      const current = view.peek();
      if (!current) {
        return;
      }
      const expanded = new Set(current.expanded);
      if (!expanded.delete(collapseKey)) {
        expanded.add(collapseKey);
      }
      setExpanded(expanded);
    },

    includesTag(name) {
      const current = view.peek();
      const shown = current?.unsaved ? current.working : store.shownApplied.peek();
      return containsIgnoringCase(shown.selectedTags, name);
    },

    async filterByTag(name) {
      dialog.showTab("tags");
      // Showing the tab starts it over from the applied filter while it holds no changes, and loads it, so the tag's
      // category comes from the catalog as it is now, which a tag saved since it last showed has changed.
      await panel.showTab("filter");
      await opening;
      const current = view.peek();
      if (!current) {
        return;
      }
      const included = containsIgnoringCase(current.working.selectedTags, name);
      const working = included ? current.working : toggleFilterTag(current.working, name, "include");
      const holder = filterTagCategories(current.tagModel, working, current.expanded, working, store.profileHidden.peek()).find((category) =>
        category.chips.some((chip) => chip.included && namesEqualIgnoringCase(chip.name, name))
      );
      setExpanded(holder ? new Set(current.expanded).add(holder.collapseKey) : current.expanded, { working });
    },

    reviseTags(revise) {
      const current = view.peek();
      if (!current) {
        return;
      }
      const revised = (filter: FilterState): FilterState => {
        const next = cloneFilterState(filter);
        revise(next.selectedTags, next.excludedTags);
        return next;
      };
      update({
        working: revised(current.working),
        presets: current.presets.map((preset) => ({ ...preset, filterState: revised(preset.filterState) })),
        savedPresets: current.savedPresets.map((preset) => ({ ...preset, filterState: revised(preset.filterState) })),
        defaultFilter: revised(current.defaultFilter),
        savedDefaultFilter: revised(current.savedDefaultFilter)
      });
    },

    choosePreset(id) {
      update({ chosenPreset: id || null });
    },

    loadPreset() {
      const current = view.peek();
      if (current && !current.loadDisabled) {
        loadInto(current, current.presets.find((row) => row.id === current.chosenPreset));
      }
    },

    loadIntoFilter(id) {
      const current = view.peek();
      const row = current?.presets.find((preset) => preset.id === id);
      if (current && row && current.filterPreset !== id) {
        loadInto(current, row);
      }
    },

    updatePreset() {
      const current = view.peek();
      if (!current || blocked("updatePreset")) {
        return;
      }
      const index = current.presets.findIndex((row) => row.id === current.chosenPreset);
      if (index >= 0) {
        updateInto(current, index);
        return;
      }
      // On None, Update writes the filter into the profile's default filter, until Apply saves it.
      notifications.notify({ kind: "actions", text: "Updated the default filter locally — Apply to save.", key: "filter" });
      update({ working: readGeneral(current), defaultFilter: cloneFilterState(readGeneral(current)) });
    },

    updateFromFilter(id) {
      const current = view.peek();
      const index = current ? current.presets.findIndex((row) => row.id === id) : -1;
      if (current && index >= 0 && !current.updateFromFilterReasons[id]) {
        updateInto(current, index);
      }
    },

    typeNewPresetName(text) {
      update({ newPresetName: text });
    },

    async addPreset() {
      const current = view.peek();
      if (!current || blocked("addPreset")) {
        return;
      }
      const name = current.newPresetName.trim();
      const working = readGeneral(current);
      const answer = await askWhichProfiles(store, dialogs, "preset", name);
      const after = view.peek();
      if (!answer || !after) {
        return;
      }
      // A temporary id, which no server id can be, until Apply creates the preset.
      const id = `unsaved-${++unsavedPresets}`;
      update({
        working: readGeneral(after),
        presets: [...after.presets, { id, name, filterState: cloneFilterState(working) }],
        newPresetName: "",
        onlyProfiles: { ...after.onlyProfiles, [id]: answer.onlyProfileId }
      });
      tab.value = "presets";
    },

    movePreset(from, to) {
      const current = view.peek();
      if (!current) {
        return;
      }
      const ids = current.presets.map((row) => row.id);
      const order = moveInFullOrder(ids, current.shownPresets.map((row) => row.id), from, to);
      if (order.every((id, index) => id === ids[index])) {
        return;
      }
      const byId = new Map(current.presets.map((row) => [row.id, row]));
      update({ presets: order.map((id) => byId.get(id)!) });
    },

    editPreset(id) {
      const current = view.peek();
      const row = current?.presets.find((preset) => preset.id === id);
      if (current && row) {
        update({ presetEdit: { id, name: row.name, showIn: current.showIn[id] ?? savedShowIn(current, id) } });
      }
    },

    choosePresetShowIn(choice) {
      const edit = view.peek()?.presetEdit;
      if (edit) {
        update({ presetEdit: { ...edit, showIn: choice } });
      }
    },

    typePresetName(text) {
      const edit = view.peek()?.presetEdit;
      if (edit) {
        update({ presetEdit: { ...edit, name: text } });
      }
    },

    savePresetEdit() {
      const current = view.peek();
      const edit = current?.presetEdit;
      const row = edit ? current.presets.find((preset) => preset.id === edit.id) : undefined;
      if (!current || !edit || !row || current.presetEditProblem) {
        return;
      }
      const name = edit.name.trim();
      // A Show in put back as it was saved holds nothing.
      const { [row.id]: _held, ...showIn } = current.showIn;
      // The heading's preset and the chosen one go by id, so they keep naming the renamed preset.
      update({
        presets: name === row.name ? current.presets : current.presets.map((preset) => (preset === row ? { ...row, name } : preset)),
        showIn: sameShowIn(edit.showIn, savedShowIn(current, row.id)) ? showIn : { ...showIn, [row.id]: edit.showIn },
        presetEdit: null
      });
    },

    cancelPresetEdit() {
      update({ presetEdit: null });
    },

    async deleteEditedPreset() {
      const before = view.peek();
      const edit = before?.presetEdit;
      const removed = edit ? before.presets.find((preset) => preset.id === edit.id) : undefined;
      if (!removed || !(await confirmDelete(removed))) {
        return;
      }
      const current = view.peek();
      if (current?.presetEdit) {
        removePreset(current, removed.id, { presetEdit: null });
      }
    },

    async deletePreset(id) {
      const row = view.peek()?.presets.find((preset) => preset.id === id);
      if (!row || !(await confirmDelete(row))) {
        return;
      }
      // The list may have changed while it asked, as when a load took the server's.
      const current = view.peek();
      if (current?.presets.some((preset) => preset.id === id)) {
        removePreset(current, id);
      }
    }
  };

  // A preset picked in the Library tab's preset dropdown starts the tab over from the new filter and the saved presets,
  // dropping its unsaved changes, whether or not it shows.
  store.on("headerFilterChanged", restart);
  store.on("appliedFilterFollowed", followApplied);
  // Another profile starts the tab over on its sources and its remembered filter, dropping its unsaved changes, which
  // the switch's "Discard changes?" asked about. A change to what the active profile shows, its sources or the tags it
  // hides, lists its sources again, keeping the tab's changes.
  store.on("profileSwitched", () => {
    takeProfileSources();
    restart();
  });
  store.on("profileViewChanged", takeProfileSources);
  // The tags, categories, and presets the active profile hides changed, as another device's Show in or Edit Profile
  // changes them: the tab shows and compares by what it hides now, keeping its changes. A working filter that is still
  // the applied filter, as the profile showed it, takes the applied filter as the profile shows it now, so a tag shown
  // again brings back the applied filter's condition on it rather than reading as a change.
  store.profileHidden.subscribe(() => {
    const current = view.peek();
    if (!current) {
      return;
    }
    const typed = filterAsFieldsRead(current.working, current.general, current.sources);
    if (typed && filterStatesEqualForPresetMatch(typed, current.applied)) {
      const working = cloneFilterState(store.shownApplied.peek());
      update({ working, general: generalDraftFromFilter(working, current.sources) });
    } else {
      update({});
    }
  });
  // Another device's change to the active profile's default filter becomes the saved one, and the tab's too while it
  // hasn't changed it.
  store.defaultFilter.subscribe((next) => {
    const current = view.peek();
    if (!current || filterStatesEqualForPresetMatch(next, current.savedDefaultFilter)) {
      return;
    }
    const untouched = filterStatesEqualForPresetMatch(current.defaultFilter, current.savedDefaultFilter);
    update({ savedDefaultFilter: next, defaultFilter: untouched ? next : current.defaultFilter });
  });

  return dialog;
}

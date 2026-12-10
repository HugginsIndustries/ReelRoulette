import { batch, computed, signal, type ReadonlySignal } from "@preact/signals";
import { noAnswerFailure, noticeRequestFailure, PLAYBACK_REQUEST_TIMEOUT_MS, UnauthorizedError, withTimeout } from "../api/serverRequest";
import type { Dialogs } from "../dialogs/dialogs";
import type { Library } from "../library/library";
import { failureLine } from "../logging/relayLogLines";
import type { Notifications } from "../notifications/notifications";
import type { PanelHost } from "../panel/panelHost";
import { profileSources, type Profile } from "../profiles/profileModel";
import { projectFilter } from "../profiles/profileVisibility";
import {
  createPresetDrafts,
  presetActionBlock,
  type PresetActionBlock,
  type PresetActions,
  type PresetDraftState,
  type PresetDraftView
} from "../presets/presetDrafts";
import { presetHeading } from "../presets/presetHeading";
import { DEFAULT_PRESET_NAME } from "../presets/presetNames";
import type { AppApi } from "../state/appApi";
import type { AppStore } from "../state/appStore";
import { createCoalescedRefresh } from "../state/coalescedRefresh";
import type { DeviceStore } from "../state/deviceStore";
import type { ServerConnection } from "../state/serverConnection";
import type { SourceList } from "../state/sourceList";
import type { TagCatalog } from "../tags/tagCatalog";
import { reviseFilter, type TagCatalogChange } from "../tags/tagCatalogChange";
import type { TagEditorModel } from "../tags/tagEditorModel";
import { localDayText } from "../time/timeText";
import type { components } from "../types/openapi.generated";
import { createFieldReveal, isFlagged, type FieldProblem, type FieldReveal } from "../validation/fieldValidation";
import {
  DEFAULT_FILTER_PRESET_REASON,
  FILTER_ACTION_BESIDE,
  FILTER_ACTION_FIELDS,
  FILTER_FIELD_SECTION,
  DEFAULT_FILTER_ALREADY_REASON,
  HIDDEN_PRESET_FILTER_REASON,
  filterAsFieldsRead,
  filterFieldProblems,
  filterHeldReason,
  filterWithGeneralDraft,
  generalDraftAfterApply,
  generalDraftFromFilter,
  sourceChecksForLoaded,
  filterTagCategories,
  sharedFilterReason,
  toggleFilterTag,
  type DateFilterName,
  type DateRangeChoice,
  type FilterSearches,
  type DateRangeDraft,
  type FilterAction,
  type FilterField,
  type FilterSource,
  type GeneralDraft,
  type GeneralField,
  type TagChipAction
} from "./filterDialogModel";
import {
  cloneFilterState,
  dialogPresetBase,
  filterDialogHasUnsavedChanges,
  filterHolding,
  filterStatesEqualForPresetMatch,
  isDefaultFilter,
  presetAnchorForFilter,
  presetRows,
  sameFilterSeen,
  serializeFilterStateForApi,
  withoutAndLocalModes,
  type FilterState,
  type PresetRow,
  type TagMatchMode
} from "./filterStateModel";

type Schemas = components["schemas"];

const EXPANDED_CATEGORIES_KEY = "filter.expandedTagCategories";

export type FilterDialogTab = "general" | "tags" | "presets";

/** The dialog's working copy, without what is worked out from it after each change. */
interface FilterDialogState extends PresetDraftState<PresetRow> {
  working: FilterState;
  general: GeneralDraft;
  sources: FilterSource[];
  tagModel: TagEditorModel | null;
  /**
   * The active profile's default filter as the tab holds it, which Default loads, Update on Default writes the filter
   * into, and Apply saves.
   */
  defaultFilter: FilterState;
  /** The active profile's default filter as the server has it, which Clear all and Discard changes put back. */
  savedDefaultFilter: FilterState;
  /** The tag categories expanded in the Tags section, which this device remembers; every other one is collapsed. */
  expanded: ReadonlySet<string>;
  /** What each tag category's Search field holds, which the tab keeps while the page does. */
  searches: FilterSearches;
}

/** What the dialog shows. Each change replaces it. */
export interface FilterDialogView extends FilterDialogState, Omit<PresetDraftView<PresetRow>, "newPresetNameProblem" | "loop"> {
  /**
   * The working filter's preset, as the preset dropdown will name it once applied, starred while the filter, with each
   * duration and date range as its fields read, differs from that preset's.
   */
  heading: string;
  /**
   * The applied filter as the active profile applies it, which the unsaved-changes dots compare the working filter
   * against.
   */
  applied: FilterState;
  /**
   * The tab holds unsaved changes: a working filter, as its General fields read, that differs from the applied filter,
   * as after Clear all, or a preset list that differs from the saved one. Its tab, its panel's button, and Apply show a
   * dot, and it keeps them when it shows again. Apply and Discard changes work only while it does.
   */
  unsaved: boolean;
  /**
   * The working filter, as its General fields read, is the tab's default filter by the preset comparison, which
   * disables Clear all filters, the actions that save it as a preset, and Update on Default. A duration whose text
   * isn't valid isn't, nor is a custom range with a problem.
   */
  filterIsDefault: boolean;
  /**
   * Load would leave the filter as it is: the working filter, as its General fields read, is the chosen preset's, or
   * the tab's default filter for Default. Load is then disabled, saying nothing more.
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
  actions: Record<FilterAction, PresetActionBlock<GeneralField>>;
}

/**
 * The Filter tab: a working copy of the applied filter and the saved presets, edited on the General, Tags, and
 * Presets sections, which Apply makes the applied filter and saves. The panel shows and hides the tab, and the working
 * copy and its section stay while it is hidden, until Apply, Discard changes, or a preset picked in the Library tab.
 */
export interface FilterDialog extends PresetActions {
  /** Whether the Filter tab shows. */
  readonly isOpen: ReadonlySignal<boolean>;
  /** The tab shown, or null before the dialog first opens. */
  readonly tab: ReadonlySignal<FilterDialogTab | null>;
  /** The working copy, or null before the dialog first opens. It stays while the dialog is closed. */
  readonly view: ReadonlySignal<FilterDialogView | null>;
  /** A reload would lose what the tab holds beyond its unsaved changes: a new preset's name typed, or Edit Preset open. */
  readonly holdsReload: ReadonlySignal<boolean>;
  /** Moves to a field, showing its section and focusing it, when a held action is pressed. */
  readonly reveal: FieldReveal<FilterField>;

  /**
   * The tab shows, on the section it was left on, General the first time. Without unsaved changes it starts over from
   * the applied filter and the saved presets. It then loads the sources, tags, and presets, keeping the working copy,
   * and takes the loaded presets by the merge, which keeps the tab's preset changes and takes the server's version of
   * every other preset. Nothing loads while the server runs without a library; a tab that shows then loads
   * once the server is ready. Showing on the Presets section starts Choose Preset over.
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
   * refuses, or doesn't answer in time, it says why, takes the server's list by the merge, keeping the changes that
   * didn't land, and applies nothing; the writes that landed stay saved. While it runs, or a profile switch is loading,
   * Apply does nothing.
   */
  apply(): Promise<void>;
  /** Apply is saving, so it, Discard changes, Clear all, and what loads or changes presets is disabled. */
  readonly applying: ReadonlySignal<boolean>;
  /** Puts back the applied filter and the saved presets at once, without asking, and the tab stays open. */
  discardChanges(): void;
  /** Goes back to the default filter and the saved presets, which Apply then applies. */
  clearAll(): void;
  /** Takes General tab fields the user changed. An empty duration means no limit. */
  changeGeneral(change: Partial<Omit<GeneralDraft, "sourceChecked" | "startSourceIds" | DateFilterName>>): void;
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
  chooseDateRange(range: DateFilterName, choice: DateRangeChoice): void;
  /** Takes a custom range's From or To, YYYY-MM-DD or empty. */
  changeDate(range: DateFilterName, end: "from" | "to", text: string): void;
  /** Includes or excludes the tag of `tagId` in the working filter, or clears it when it already is. */
  toggleTag(tagId: string, action: TagChipAction): void;
  /** Takes what a tag category's Search field holds, by its collapse key. */
  search(collapseKey: string, text: string): void;
  /** True combines categories with AND, false with OR. */
  setGlobalMatch(and: boolean): void;
  /** Sets the match mode of the category of `categoryId`. */
  setLocalMatch(categoryId: string, mode: TagMatchMode): void;
  /** Expands or collapses a tag category, which this device remembers. */
  toggleCategory(collapseKey: string): void;
  /**
   * Whether the filter the tab shows includes every one of the tags of `tagIds`: its working copy while it holds
   * unsaved changes, and otherwise the applied filter, which it starts over from when it next shows.
   */
  includesTags(tagIds: readonly string[]): boolean;
  /**
   * Filter by this tag, or these tags, in a tag's menu: shows the tab on its Tags section, once the load it starts as it
   * shows has landed, with the tags of `tagIds` included in the working filter, until Apply, and only the categories
   * that hold them expanded too, their searches cleared so the tags show.
   */
  filterByTags(tagIds: readonly string[]): Promise<void>;
  /**
   * Load into filter, in a preset row's menu: loads the filter of the preset with this id into the tab, as Load does for
   * the chosen preset, keeping Choose Preset's choice. Nothing while the working filter is already that preset's.
   */
  loadIntoFilter(id: string): void;
  /**
   * Update from filter, in a preset row's menu: saves the working filter into the preset with this id, as Update does
   * for the chosen preset, until Apply saves the list. Nothing while `updateFromFilterReasons` says why it can't.
   */
  updateFromFilter(id: string): void;
  /**
   * The tag catalog changed: the working copy, the preset list, which may hold changes Apply hasn't made, so Apply
   * doesn't put a merged or deleted tag back, and its saved copy, and the default filter and its saved copy, so Default
   * stays Default and Update on Default stays disabled, each take each merged tag's id to the tag it merged into and
   * drop the ids of tags and the match modes of categories the catalog lacks, as the server does in what it stores.
   */
  reviseFilters(change: TagCatalogChange): void;
}

export interface FilterDialogOptions {
  store: AppStore;
  api: AppApi;
  connection: Pick<ServerConnection, "loadPresets" | "on">;
  library: Pick<Library, "commitQuery">;
  /** Apply closes the panel as the overlay; beside the player it stays open. Filter by this tag, or these tags, shows the tab. */
  panel: Pick<PanelHost, "closeIfOverlay" | "showTab">;
  /** This device's memory, for the tag categories expanded. */
  device: DeviceStore;
  /** The in-app dialogs, for the confirmations and the notices of what failed. */
  dialogs: Pick<Dialogs, "confirm" | "notice">;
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
  const applying = signal(false);
  const reveal = createFieldReveal<FilterField>();
  /** The load the tab started as it showed, until it ends, which Filter by this tag, or these tags, waits for. */
  let opening: Promise<boolean> | null = null;
  const drafts = createPresetDrafts<PresetRow>({
    store,
    api,
    connection,
    dialogs,
    notifications,
    kind: {
      kind: "filter",
      saved: () => presetRows(store.filterPresets.peek()),
      holding: () => filterHolding(store.filterView.peek()),
      created: ({ filterState }) => ({ filterState: serializeFilterStateForApi(filterState) }),
      updated({ filterState }) {
        // In a profile, the server keeps the preset's conditions on what the profile hides.
        const profileId = store.activeProfileId.peek();
        return { filterState: serializeFilterStateForApi(filterState), ...(profileId === null ? {} : { profileId }) };
      }
    },
    tab: { peek: () => view.peek(), update }
  });

  /**
   * Works out the heading, the unsaved changes, whether the filter is the default one, and the fields' and actions'
   * problems. The heading's preset follows the working filter: Default for the default filter, a saved preset with the
   * same filter, or else the last preset. The heading stars it while the filter, as its General fields read, differs
   * from its filter, as while a duration's text isn't valid, a custom range has a problem, or no enabled source is
   * checked. The chosen preset stays where it was put, or Default once the list no longer has it. Presets go by id. In
   * a profile, the heading and Choose Preset name only the presets it shows, and filters compare as it sees them,
   * without the conditions on the tags and sources it hides.
   */
  function settled(state: FilterDialogState): FilterDialogView {
    const seen = store.filterView.peek();
    const shown = (id: string) => drafts.shown(state, id);
    const { newPresetNameProblem: _newName, loop, ...presetView } = drafts.view(state);
    const { shownPresets, presetsChanged } = presetView;
    const problems = filterFieldProblems(state.general, state.sources, state.newPresetName, state.presets, shown);
    const applied = store.shownApplied.peek();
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
    // The server also refuses a preset whose filter, as it would store it, a preset the profile hides has, which the
    // tab doesn't name. It stores the tab's filter as posted for Add Preset, an Update into a preset not saved yet, and
    // an Update into a saved preset that holds no condition on what the profile hides, in a profile that hides no
    // source, so those check the hidden presets' filters. Any other Update keeps the preset's conditions on what the
    // profile hides, which only the server works out, so it is left to the server's refusal. Update on Default writes
    // the profile's default filter, which the server never compares with presets: its own check keeps Default apart
    // from the presets the tab lists, which a hidden one isn't.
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
    const updateFromFilterReasonOf = (block: PresetActionBlock<GeneralField>) => block.reason ?? (block.heldBy ? filterHeldReason("updatePreset", block.heldBy) : null);
    return {
      ...state,
      ...presetView,
      headingPreset,
      chosenPreset: chosen?.id ?? null,
      heading: presetHeading(presetAnchorForFilter(typed, shownPresets, headingPreset, state.defaultFilter, seen)),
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
        // Update writes into the default filter on Default, which no preset may hold either.
        updatePreset: chosen
          ? updateBlock(chosen.id)
          : blockOf(
              "updatePreset",
              problems,
              defaultFilter ? DEFAULT_FILTER_ALREADY_REASON : holder ? sharedFilterReason(holder.name) : null
            )
      }
    };
  }

  /** An action's state. It is disabled, saying why, while `reason` says it can't be used, before any field holds it. */
  function blockOf(action: FilterAction, problems: Record<FilterField, FieldProblem | null>, reason: string | null): PresetActionBlock<GeneralField> {
    // The new preset name sits beside Add Preset, so only a General field can hold an action.
    return presetActionBlock(FILTER_ACTION_FIELDS[action], FILTER_ACTION_BESIDE[action], problems, reason) as PresetActionBlock<GeneralField>;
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

  async function loadRemote(): Promise<{ sources: FilterSource[]; tagModel: TagEditorModel | null; presets: PresetRow[] }> {
    const [sourceList, tagModel] = await Promise.all([
      // The store takes every source, which the Library tab's Filters line counts as the tab lists them, the profile's.
      options.sources.load(),
      // The shared catalog's load, which another one already on its way serves too.
      options.tagCatalog.load()
    ]);
    // After them, so when either fails the preset dropdown keeps what it shows.
    await connection.loadPresets();
    return {
      sources: profileSourcesOf(sourceList),
      tagModel,
      presets: presetRows(store.filterPresets.peek())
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
      ...drafts.taking(current, remote.presets),
      general: {
        ...current.general,
        sourceChecked: sourceChecksForLoaded(current.general, current.sources, remote.sources, current.working)
      }
    });
  }

  /**
   * Saves the tab's default filter into the active profile, when Update on Default changed it, and answers the profile
   * as the server saved it, or null when there was nothing to save. A refusal, or no answer in time, says so in a
   * notice, with the server's reason, keeps the change unsaved, and answers false.
   */
  async function saveDefaultFilter(): Promise<Profile | null | false> {
    const current = view.peek()!;
    const profile = store.activeProfile.peek();
    if (!profile || filterStatesEqualForPresetMatch(current.defaultFilter, current.savedDefaultFilter)) {
      return null;
    }
    const failed = "Saving the default filter failed";
    const body = {
      defaultFilter: serializeFilterStateForApi(current.defaultFilter),
      clientId: store.identity.clientId
    } satisfies Schemas["UpdateProfileRequest"];
    const outcome = await withTimeout(
      (signal) => api.postJson("/api/profiles/{profileId}/update", body, { params: { profileId: profile.id }, signal }),
      PLAYBACK_REQUEST_TIMEOUT_MS
    );
    switch (outcome.kind) {
      case "answered":
        update({ savedDefaultFilter: current.defaultFilter });
        return outcome.value;
      case "timedOut": {
        const { text, logText } = noAnswerFailure(failed, PLAYBACK_REQUEST_TIMEOUT_MS);
        void dialogs.notice(text, logText);
        return false;
      }
      case "failed":
        noticeRequestFailure(dialogs, failed, outcome.error);
        return false;
    }
  }

  /** Apply's saves, and the filter it then applies, for the tab as Apply found it. Says whether it applied. */
  async function saveAndApply(before: FilterDialogView): Promise<boolean> {
    update({ working: readGeneral(before) });
    if (view.peek()!.presetsChanged && !(await drafts.save())) {
      return false;
    }
    const savedProfile = await saveDefaultFilter();
    if (savedProfile === false) {
      return false;
    }

    const current = view.peek()!;
    const working = readGeneral(current);
    batch(() => {
      store.activePresetId.value = dialogPresetBase(working, current.shownPresets, current.headingPreset, current.defaultFilter, store.filterView.peek());
      store.appliedFilter.value = cloneFilterState(working);
    });
    // The profile's new default filter, after the filter it names Default, so the device on Default doesn't follow it
    // too.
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
    // A server that doesn't answer doesn't hold Apply: the filter goes on with the presets the page has.
    await withTimeout(() => drafts.reload(), PLAYBACK_REQUEST_TIMEOUT_MS);
    // With the new default filter and the saved presets, which say whether it is one of theirs.
    store.keepFilter();
    return true;
  }

  /**
   * Loads the sources, tags, and presets. The first time, it starts the working copy from the applied filter, on
   * General; after that it keeps the working copy and only takes what loaded, as a load for a server event does. Says
   * whether it loaded; a failure shows in the in-app notice as `failure`, with the server's reason when it gives one,
   * except a 401, whose pairing prompt is the thing to act on. Nothing loads while the server runs without a library,
   * or before the page holds the profile's filter.
   */
  async function start(failure: string): Promise<boolean> {
    if (store.noLibrary.peek() || !store.profileReady.peek()) {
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
      ...drafts.start(remote.presets),
      chosenPreset: null,
      general: generalDraftFromFilter(begin.working, remote.sources),
      sources: remote.sources,
      tagModel: remote.tagModel,
      expanded: readExpanded(),
      searches: {}
    });
    drafts.startChoiceOver();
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
    update({
      ...begin,
      ...drafts.start(presetRows(store.filterPresets.peek())),
      general: generalDraftFromFilter(begin.working, current.sources)
    });
    drafts.startChoiceOver();
  }

  /** Takes the Tags section's expanded categories, which this device remembers, with `change`. */
  function setExpanded(expanded: ReadonlySet<string>, change: Partial<FilterDialogState> = {}): void {
    device.write(EXPANDED_CATEGORIES_KEY, Array.from(expanded));
    update({ ...change, expanded });
  }

  // A tab that showed while the server had no library, or before the page held the profile's filter, loaded nothing, so
  // while it shows it loads once it can, keeping its changes.
  const startWhileShown = () => {
    if (isOpen.peek()) {
      void start("Filter load failed");
    }
  };
  connection.on("serverReady", startWhileShown);
  store.on("profileRead", startWhileShown);

  /** Whether a load for a server event can go: the tab shows, has loaded once, and nothing holds the load back. */
  function eventLoadCanGo(): boolean {
    return isOpen.peek() && view.peek() !== null && !store.noLibrary.peek() && !drafts.saving();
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
    if (current && !drafts.saving()) {
      takeRemote(current, remote);
    }
  }

  /** Loads the tab again once for a burst of server events. */
  const eventLoads = createCoalescedRefresh(connection, loadForEvents);

  function requestEventLoad(): void {
    if (eventLoadCanGo()) {
      void eventLoads.request();
    }
  }

  // A tag catalog change, a source added, updated, removed, enabled, or disabled, or a resync changes what the tab lists.
  // While it shows it loads again; a hidden tab loads when it next shows.
  connection.on("tagCatalogChanged", requestEventLoad);
  connection.on("sourceAdded", requestEventLoad);
  connection.on("sourceUpdated", requestEventLoad);
  connection.on("sourceRemoved", requestEventLoad);
  connection.on("sourceStateChanged", requestEventLoad);
  connection.on("resyncRequired", requestEventLoad);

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
  function takeDateRange(current: FilterDialogView, range: DateFilterName, draft: DateRangeDraft): void {
    const general = { ...current.general, [range]: draft };
    update({ general, working: filterWithGeneralDraft(current.working, general, current.sources) });
  }

  /** Takes the sources' checks, which the working filter takes at once. */
  function takeSourceChecks(current: FilterDialogView, sourceChecked: boolean[]): void {
    const general = { ...current.general, sourceChecked };
    update({ general, working: filterWithGeneralDraft(current.working, general, current.sources) });
  }

  /**
   * Loads a preset's filter into the tab, or the profile's default filter for Default, without the conditions on the
   * tags the active profile hides, keeping the preset list.
   */
  function loadInto(current: FilterDialogView, row: PresetRow | undefined): void {
    const working = cloneFilterState(projectFilter(row ? row.filterState : current.defaultFilter, store.profileHidden.peek()));
    update({ working, headingPreset: row?.id ?? null, general: generalDraftFromFilter(working, current.sources) });
  }

  /** Saves the working filter into the preset with this id, until Apply saves the list, and says so. */
  function updateInto(current: FilterDialogView, id: string): void {
    const working = readGeneral(current);
    update({ working });
    drafts.updateInto(id, (preset) => ({ ...preset, filterState: cloneFilterState(working) }));
  }

  const dialog: FilterDialog = {
    ...drafts.actions,
    isOpen,
    tab,
    view,
    holdsReload: computed(() => {
      const shown = view.value;
      return shown !== null && drafts.holdsReload(shown);
    }),
    reveal,

    // Without unsaved changes it starts over at once, so a filter applied elsewhere shows while it loads again. The
    // Presets section comes into view when the tab shows on it, however the tab came to show.
    async open() {
      isOpen.value = true;
      if (view.peek() && !view.peek()!.unsaved) {
        restart();
      }
      if (tab.peek() === "presets") {
        drafts.startChoiceOver();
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
        drafts.startChoiceOver();
      }
    },

    applying,

    async apply() {
      const before = view.peek();
      const canStart = !applying.peek() && !store.switchingProfile.peek() && !store.noLibrary.peek() && store.profileReady.peek();
      if (!before || !canStart || blocked("apply")) {
        return;
      }
      applying.value = true;
      try {
        if (!(await saveAndApply(before))) {
          return;
        }
      } finally {
        applying.value = false;
      }
      panel.closeIfOverlay();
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
      takeSourceChecks(current, current.sources.map((source, other) => other === index || (!source.isEnabled && !!checked[other])));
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

    toggleTag(tagId, action) {
      const current = view.peek();
      if (current) {
        update({ working: toggleFilterTag(current.working, tagId, action) });
      }
    },

    search(collapseKey, text) {
      const current = view.peek();
      if (current) {
        update({ searches: { ...current.searches, [collapseKey]: text } });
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

    includesTags(tagIds) {
      const current = view.peek();
      const shown = current?.unsaved ? current.working : store.shownApplied.peek();
      return tagIds.every((id) => shown.includedTagIds.includes(id));
    },

    async filterByTags(tagIds) {
      dialog.showTab("tags");
      // Showing the tab starts it over from the applied filter while it holds no changes, and loads it, so the tags'
      // categories come from the catalog as it is now, which a tag saved since it last showed has changed.
      panel.showTab("filter");
      await opening;
      const current = view.peek();
      if (!current) {
        return;
      }
      const working = tagIds
        .filter((id) => !current.working.includedTagIds.includes(id))
        .reduce((filter, id) => toggleFilterTag(filter, id, "include"), current.working);
      const holders = filterTagCategories(current.tagModel, working, current.expanded, working, store.profileHidden.peek())
        .filter((category) => category.chips.some((chip) => tagIds.includes(chip.id)))
        .map((category) => category.collapseKey);
      // A search kept from before could hide the tags it includes, so each category it expands shows all its tags.
      const searches = { ...current.searches, ...Object.fromEntries(holders.map((key) => [key, ""])) };
      setExpanded(new Set([...current.expanded, ...holders]), { working, searches });
    },

    reviseFilters(change) {
      const current = view.peek();
      if (!current) {
        return;
      }
      const revised = (filter: FilterState): FilterState => reviseFilter(filter, change);
      const presetsRevised = (rows: readonly PresetRow[]): PresetRow[] =>
        rows.map((preset) => {
          const filterState = revised(preset.filterState);
          return filterState === preset.filterState ? preset : { ...preset, filterState };
        });
      update({
        working: revised(current.working),
        presets: presetsRevised(current.presets),
        savedPresets: presetsRevised(current.savedPresets),
        defaultFilter: revised(current.defaultFilter),
        savedDefaultFilter: revised(current.savedDefaultFilter)
      });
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
      if (current.chosenPreset !== null) {
        updateInto(current, current.chosenPreset);
        return;
      }
      // On Default, Update writes the filter into the profile's default filter, until Apply saves it.
      notifications.notify({ kind: "actions", text: `Updated ${DEFAULT_PRESET_NAME} locally — Apply to save.`, key: "filter" });
      update({ working: readGeneral(current), defaultFilter: cloneFilterState(readGeneral(current)) });
    },

    updateFromFilter(id) {
      const current = view.peek();
      if (current?.presets.some((row) => row.id === id) && !current.updateFromFilterReasons[id]) {
        updateInto(current, id);
      }
    },

    addPreset() {
      const current = view.peek();
      if (!current || blocked("addPreset")) {
        return;
      }
      const working = readGeneral(current);
      drafts.add((id, name) => ({ id, name, filterState: cloneFilterState(working) }));
      update({ working });
      tab.value = "presets";
    }
  };

  // A preset picked in the Library tab's preset dropdown starts the tab over from the new filter and the saved presets,
  // dropping its unsaved changes, whether or not it shows.
  store.on("headerFilterChanged", restart);
  store.on("appliedFilterFollowed", followApplied);
  // A preset event or a resync reloaded the presets.
  connection.on("presetsReloaded", drafts.takeLoaded);
  // Another profile starts the tab over on its sources and its filter, dropping its unsaved changes, which the switch's
  // "Discard changes?" asked about. A change to what the active profile shows, its sources or the tags it hides, lists
  // its sources again, keeping the tab's changes.
  store.on("profileSwitched", () => {
    if (!view.peek()) {
      startWhileShown();
    }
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

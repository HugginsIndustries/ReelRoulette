import { batch, computed, effect, signal, untracked, type ReadonlySignal, type Signal } from "@preact/signals";
import type { RefreshProgress } from "../events/refreshStatusProjection";
import type { FilterSource } from "../filter/filterDialogModel";
import {
  createDefaultFilterState,
  filterStateForHeaderPresetSelection,
  filterStateFromApiObject,
  filterStatesEqualForPresetMatch,
  findPresetById,
  headerPresetListAfterPick,
  headerPresetListForFilter,
  isPresetOwnFilter,
  sameFilterSeen,
  serializeFilterStateForApi,
  withoutAndLocalModes,
  type ApiFilterState,
  type FilterState,
  type FilterView,
  type HeaderPresetList,
  type PresetListEntry
} from "../filter/filterStateModel";
import { statusLogLine } from "../logging/relayLogLines";
import { createLoadingHolds, type LoadingHolds } from "../playback/loadingHolds";
import { defaultProfileOf, shownSourceIds, type Profile } from "../profiles/profileModel";
import { filterAsSeen, hiddenInProfile, projectFilter, showsPreset, tagFold, type NewProfiles, type ProfileHidden } from "../profiles/profileVisibility";
import { readRandomOptions, type RandomOptions } from "../random/randomOptions";
import type { TagCatalogSnapshot } from "../tags/tagCatalog";
import type { components } from "../types/openapi.generated";
import { DEVELOPER_KEY_PREFIX, isBoolean, isRecord, type DeviceStore } from "./deviceStore";

/** The Settings tab's Advance after, the timer both autoplay modes use, in the per-device store. */
const ADVANCE_AFTER_KEY = "playback.advanceAfter";
const AUTOPLAY_MODE_KEY = "playback.autoplayMode";
const LOOP_STOPS_AUTOPLAY_KEY = "playback.loopStopsAutoplay";
const PLAY_BEHAVIOR_KEY = "playback.playBehavior";
const LOOP_KEY = "player.loop";
const AUTOPLAY_KEY = "player.autoplay";
const RANDOM_OPTIONS_KEY = "randomization.options";
/** The Settings tab's Don't record plays on this device, one of the Developer settings, which a reset keeps. */
const DONT_RECORD_PLAYS_KEY = `${DEVELOPER_KEY_PREFIX}dontRecordPlays`;
const DEFAULT_ADVANCE_AFTER_SECONDS = 10;
export const MIN_ADVANCE_AFTER_SECONDS = 1;
export const MAX_ADVANCE_AFTER_SECONDS = 3600;
/** Each profile's applied filter and its preset, by profile id. */
const APPLIED_FILTERS_KEY = "filter.appliedByProfile";
/** This device's active profile. */
const ACTIVE_PROFILE_KEY = "profiles.active";
/** A repeated message is relayed to the server log at most once in this window. */
const STATUS_RELAY_REPEAT_MS = 1000;

export const PRESET_MENU_LOADING = "Loading…";
export const PRESET_MENU_LOAD_FAILED = "Error loading presets";
export const PRESET_MENU_BLOCKED = "Server compatibility check failed";
export const PRESET_MENU_NO_LIBRARY = "Running without a library";

/** The playing item, as the play response and a random pick's item describe it. */
export type PlayingItem = components["schemas"]["PlaybackItemResponse"];

/** This device's Shuffle cycle: the eligible files picked within the window, the eligible files, and those remaining. */
export type RandomCycle = components["schemas"]["RandomPickCycleResponse"];

/**
 * How autoplay moves on: Normal advances a photo after Advance after and a video at its end; Timer advances every item
 * after Advance after, a video that hasn't finished too.
 */
export type AutoplayMode = "normal" | "timer";

/**
 * Where a pick from the Random button or R, or a file played from the library, goes in the history: right after the
 * playing item with Insert, or at its end with Jump.
 */
export type PlayBehavior = "insert" | "jump";

/** A saved preset as `GET /api/presets` returns it. */
export type ApiPreset = components["schemas"]["PresetResponse"];

/**
 * A profile's applied filter and its preset, as remembered across a page refresh. Presets themselves stay on the
 * server.
 */
interface RememberedFilter {
  /** The filter as the API takes it. */
  filter: ApiFilterState;
  /** The id of the preset it came from, or null for None. */
  presetId: string | null;
  /** The filter was the preset's own, unchanged, so the next page load applies the preset as the server has it then. */
  unchanged: boolean;
}

function isRememberedFilter(value: unknown): value is RememberedFilter {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    !!record.filter &&
    typeof record.filter === "object" &&
    !Array.isArray(record.filter) &&
    (record.presetId === null || typeof record.presetId === "string") &&
    typeof record.unchanged === "boolean"
  );
}

/** Each profile's remembered filter, by profile id, keeping only the entries that read as one. */
function readRememberedFilters(device: DeviceStore): Record<string, RememberedFilter> {
  const kept = device.read<Record<string, unknown>>(APPLIED_FILTERS_KEY, {}, isRecord);
  return Object.fromEntries(Object.entries(kept).filter((entry): entry is [string, RememberedFilter] => isRememberedFilter(entry[1])));
}

/**
 * This device's active profile, as remembered: its id, and its name, so the popup can name it after another device
 * deleted it while this page was closed.
 */
interface ActiveProfile {
  id: string;
  name: string;
}

function isActiveProfile(value: unknown): value is ActiveProfile {
  return isRecord(value) && typeof value.id === "string" && value.id !== "" && typeof value.name === "string";
}

/** What the preset dropdown lists and which entry it shows. */
export interface PresetMenu {
  entries: PresetListEntry[];
  selectedValue: string;
  /** It shows one message in place of the presets, so there is nothing to choose. */
  message: boolean;
}

export interface ClientIdentity {
  clientId: string;
  sessionId: string;
  clientType: string;
  deviceName: string;
}

/** The server's version and API version, as its last answered version check reported them. */
export interface ServerVersion {
  /** The release version, such as "0.15.0". */
  version: string;
  apiVersion: string;
}

/** Changes one screen makes that another screen acts on. */
export interface AppStoreEvents {
  /** A pick in the preset dropdown, which the header held before the Library tab, changed the applied filter. */
  headerFilterChanged: () => void;
  /**
   * The applied filter took a filter from elsewhere, and the preset dropdown followed: the active preset's new filter,
   * after another device changed it while it applied unchanged, as `presetsReloaded` says, or the active profile's
   * default filter, once the first profile list gives it to a profile with no remembered filter.
   */
  appliedFilterFollowed: () => void;
  /** Another profile became the active one, its remembered filter and preset applied with it, as `enterProfile` says. */
  profileSwitched: () => void;
  /**
   * What the active profile shows changed: its sources, or the tags and categories it hides, as Edit Profile and Show in
   * change them, here or on another device.
   */
  profileViewChanged: () => void;
  /** The Settings tab's Advance after changed. */
  advanceAfterChanged: () => void;
  /** The autoplay mode, or Loop stops autoplay, changed. */
  autoplaySettingsChanged: () => void;
}

/** State several screens use, and the actions that cross screens. */
export interface AppStore {
  readonly identity: ClientIdentity;
  readonly current: Signal<PlayingItem | null>;
  /** Counts playback attempts, so relayed lines from one attempt can be told apart. */
  readonly playAttemptId: Signal<number>;
  /** The items played, oldest first. Previous and Next move through it. */
  readonly history: Signal<PlayingItem[]>;
  /** The playing item's place in `history`, or -1 before anything plays. */
  readonly historyIndex: Signal<number>;
  /** The player's Loop, kept on this device. Change it with `setLoop`. */
  readonly loop: ReadonlySignal<boolean>;
  /** The player's Autoplay, kept on this device. Change it with `setAutoplay`. */
  readonly autoplay: ReadonlySignal<boolean>;
  /** Every saved preset, those the active profile hides included, as the server last listed them. */
  readonly presets: Signal<ApiPreset[]>;
  /** The saved presets the active profile shows, in their order: what the preset dropdown lists. */
  readonly shownPresets: ReadonlySignal<ApiPreset[]>;
  /** The presets have loaded since the page did, so `presets` lists them, rather than standing empty before a load. */
  readonly presetsListed: ReadonlySignal<boolean>;
  readonly presetMenu: Signal<PresetMenu>;
  /** Assign a new filter to change it, so the Library tab's Filters line and the device's memory follow. */
  readonly appliedFilter: Signal<FilterState>;
  /**
   * The applied filter as the active profile applies it, without its conditions on the tags the profile hides, which
   * the server leaves out too: what the Filters line counts and the Filter tab starts from.
   */
  readonly shownApplied: ReadonlySignal<FilterState>;
  /**
   * How the preset matches compare filters in the active profile: without the conditions on the tags and sources it
   * hides, so the "modified" marker ignores them.
   */
  readonly filterView: ReadonlySignal<FilterView>;
  /**
   * The id of the saved preset the applied filter came from, or null for None. It stays while a loaded list lacks the
   * preset, which the dropdown then shows as None*, until the filter becomes the default or another preset's.
   */
  readonly activePresetId: Signal<string | null>;
  /** The Randomization tab's options, kept on this device and sent with each random pick. Change them with `setRandomOptions`. */
  readonly randomOptions: ReadonlySignal<RandomOptions>;
  /** This device's Shuffle cycle numbers, as the last random pick or cycle read answered them, or null before one has. */
  readonly randomCycle: Signal<RandomCycle | null>;
  /**
   * The Settings tab's Advance after, in seconds, kept on this device: how long a photo shows, and the timer of Timer
   * mode and of a short video Loop repeats. Change it with `setAdvanceAfter`.
   */
  readonly advanceAfterSeconds: ReadonlySignal<number>;
  /** The Settings tab's Autoplay mode, Normal until set, kept on this device. Change it with `setAutoplayMode`. */
  readonly autoplayMode: ReadonlySignal<AutoplayMode>;
  /**
   * The Settings tab's Loop stops autoplay, on until set, kept on this device: with Autoplay and Loop on, the item
   * repeats and nothing advances. Change it with `setLoopStopsAutoplay`.
   */
  readonly loopStopsAutoplay: ReadonlySignal<boolean>;
  /**
   * The Settings tab's Play behavior, Insert until set, kept on this device: where a pick from the player's Random
   * button or R, and a file played from the library, go in the history. Change it with `setPlayBehavior`.
   */
  readonly playBehavior: ReadonlySignal<PlayBehavior>;
  /**
   * The Settings tab's Don't record plays on this device, off until set, kept on this device: while it is on, no play
   * here counts, whether a random pick, a history step, or a library play. Change it with `setDontRecordPlays`.
   */
  readonly dontRecordPlays: ReadonlySignal<boolean>;
  /** The media sources as last loaded, or null before they have. The Library tab's Filters line counts them. */
  readonly sources: Signal<FilterSource[] | null>;
  /** The profiles as the server last listed them, the default profile first, or null before they have loaded. */
  readonly profiles: ReadonlySignal<Profile[] | null>;
  /** What a profile added later would hide, as the server last listed it, or null before the list has loaded. */
  readonly newProfiles: ReadonlySignal<NewProfiles | null>;
  /**
   * The profile list has loaded, or failed to load, since the page did, so the device's memory of each profile's filter
   * can be written.
   */
  readonly profilesSettled: Signal<boolean>;
  /**
   * The id of this device's active profile, kept on this device, which each request that lists, counts, or picks items
   * names. Null for the default profile until the profile list gives its id. Change it with `enterProfile`.
   */
  readonly activeProfileId: ReadonlySignal<string | null>;
  /**
   * The active profile as the list has it, or the default profile while the list lacks the active one, as the server
   * reads an id it doesn't have. Null before the list has loaded.
   */
  readonly activeProfile: ReadonlySignal<Profile | null>;
  /**
   * The active profile's name as the list last named it, kept on this device, so the popup can name it once another
   * device has deleted it. Empty until the device has had an active profile.
   */
  readonly activeProfileName: ReadonlySignal<string>;
  /** The sources the active profile shows, by id lower-cased, or null while it shows every source. */
  readonly profileSourceIds: ReadonlySignal<ReadonlySet<string> | null>;
  /**
   * The tag catalog as the server last gave it, or null before one has loaded: the tag catalog service keeps it, and
   * what the active profile hides places tags in their categories by it.
   */
  readonly tagCatalog: Signal<TagCatalogSnapshot | null>;
  /** What the active profile hides, or null while it shows every tag, category, and preset, as the default profile does. */
  readonly profileHidden: ReadonlySignal<ProfileHidden | null>;
  /** The active profile's default filter, which None and Clear all load: the built-in one while it has none of its own. */
  readonly defaultFilter: ReadonlySignal<FilterState>;
  readonly compatibilityBlocked: Signal<boolean>;
  /** Why the server failed the compatibility check, while it has. */
  readonly compatibilityMessage: Signal<string | null>;
  readonly pairingRequired: Signal<boolean>;
  /** The server's version from the last version check it answered, or null before one has. */
  readonly serverVersion: Signal<ServerVersion | null>;
  /**
   * The capabilities the last version check the server answered listed, or none before one has. Some depend on the
   * caller, such as whether the server opens its file manager for this browser.
   */
  readonly serverCapabilities: Signal<readonly string[]>;
  /**
   * The server can't be reached: the event stream isn't open, or the last version check didn't reach the server. False
   * while the last check found no library, since the server then refuses the stream.
   */
  readonly reconnecting: Signal<boolean>;
  /**
   * The server serves a different WebUI build from the one this page runs, as the build check after a version check
   * found. It lasts until the page reloads.
   */
  readonly differentBuild: Signal<boolean>;
  /** The library state the last version check reported: "ready", or why there is no library. */
  readonly libraryState: Signal<string>;
  /** The server's message for its library state, while it has no library. */
  readonly libraryMessage: Signal<string | null>;
  /**
   * The server's message while it runs with default settings, since it couldn't read its settings file as it started,
   * as the last version check reported it, or null.
   */
  readonly settingsMessage: Signal<string | null>;
  /** The server runs without a library, so the page loads nothing, as while it fails the compatibility check. */
  readonly noLibrary: ReadonlySignal<boolean>;
  /** The server fails the compatibility check or runs without a library, so the page loads and sends nothing. */
  readonly heldBack: ReadonlySignal<boolean>;
  /** A running refresh's stage and percent, or null while none runs. */
  readonly refreshProgress: Signal<RefreshProgress | null>;
  /** What the player is waiting for, which shows Loading… once it has waited half a second. */
  readonly loading: LoadingHolds;

  /**
   * Relays a message's text to the server log as a `status=` line: a popup's, a notice's, a lasting state's, and the
   * texts that show nothing, such as "Ready (API 2)". A repeat within a second is relayed once.
   */
  relayStatus(logText: string): void;
  /** Rebuilds the preset dropdown from the presets and the applied filter. */
  syncHeaderPresets(): void;
  /**
   * The saved presets have loaded. The first time, a preset remembered from before the page loaded, whose filter
   * applied unchanged, applies again as the server has it now, so tag renames and deletions made elsewhere since
   * reach the filter, as they do while the page is open. Then the preset dropdown is rebuilt.
   */
  presetsLoaded(): void;
  /**
   * Presets reloaded for a preset event or a resync have loaded, and the store takes them as `presetsLoaded` does. When
   * another device changed the active preset, `activeBefore` is that preset as this device held it before the change,
   * otherwise null. While the applied filter was its filter, unchanged, and the reloaded preset has another, the applied
   * filter takes the new filter, the preset dropdown follows, and `appliedFilterFollowed` is sent once the device's
   * memory has the result. A deleted preset's filter stays applied, shown as modified. Says whether it followed.
   */
  presetsReloaded(presets: ApiPreset[], activeBefore: ApiPreset | null): boolean;
  /** Shows one message in the preset dropdown in place of the presets. */
  showPresetMenuMessage(text: string): void;
  /** Applies a preset dropdown pick: None, a saved preset, or the starred row that keeps the filter. */
  pickHeaderPreset(value: string): void;
  /**
   * Takes the profile list as the server gave it. The first list gives a device without an active profile the default
   * one, and a profile with no remembered filter its default filter, while nothing else applied since the page loaded.
   * The device keeps the active profile's name as the list names it, and forgets the filters of profiles the list
   * lacks. A change to the active profile's sources, or to the tags and categories it hides, sends `profileViewChanged`.
   * An active profile the list lacks stays active, reading as the default profile, until `enterProfile` moves the device
   * on. `newProfiles`, what a profile added later would hide, comes with a whole list; left out, it stays as it was.
   */
  takeProfiles(profiles: Profile[], newProfiles?: NewProfiles): void;
  /** Takes a profile a write saved, as its answer gives it, into the list, in place of its old self or after the others. */
  takeSavedProfile(profile: Profile): void;
  /**
   * How many profile lists the store has taken, so a load can tell that a newer list, such as a write's, overtook it,
   * and not put back the older one.
   */
  profileListsTaken(): number;
  /**
   * Makes the profile with `id` the active one, kept on this device, and applies its remembered filter and preset in
   * the same batch: the preset again as the server has it now when its filter applied unchanged, or its default filter
   * when it has none. Then sends `profileSwitched`, even when the profile was already the active one.
   */
  enterProfile(id: string): void;
  /**
   * Takes a tag renamed or deleted, as `revise` rewrites a filter's included and excluded tags and says whether it
   * changed them, into each profile's default filter and each profile's remembered filter, as the server takes it into
   * each profile's default filter, so a device on None stays on None.
   */
  reviseFilterTags(revise: (selected: string[], excluded: string[]) => boolean): void;
  /** The value of the preset dropdown's selected entry: a preset id, empty for None, or the starred row. */
  selectedPresetValue(): string;
  /** Sets the random pick options and keeps them on this device. */
  setRandomOptions(options: RandomOptions): void;
  /** Sets Advance after and keeps it on this device. Anything but a whole number from 1 to 3600 seconds is ignored. */
  setAdvanceAfter(seconds: number): void;
  setAutoplayMode(mode: AutoplayMode): void;
  setLoopStopsAutoplay(on: boolean): void;
  setPlayBehavior(behavior: PlayBehavior): void;
  /** Sets Don't record plays, keeps it on this device, and writes its `last.log` line. */
  setDontRecordPlays(on: boolean): void;
  setLoop(on: boolean): void;
  setAutoplay(on: boolean): void;
  /**
   * Makes `item` the playing item and adds it at the end of the history, keeping every entry, as a random pick goes
   * there from anywhere in it, and as Jump puts a file played from the library.
   */
  appendHistory(item: PlayingItem): void;
  /**
   * Makes `item` the playing item and puts it in the history right after the playing entry, keeping the entries after
   * it, as Insert puts a Random pick or a file played from the library.
   */
  insertHistory(item: PlayingItem): void;
  /** Makes the previous or next history entry the playing item. Returns false at either end of history. */
  stepHistory(step: -1 | 1): boolean;
  on<K extends keyof AppStoreEvents>(event: K, listener: AppStoreEvents[K]): void;
}

export interface AppStoreOptions {
  identity: ClientIdentity;
  /**
   * Remembers the active profile, each profile's applied filter and its preset, Advance after, the autoplay settings,
   * Play behavior, Loop, Autoplay, the random pick options, and Don't record plays on this device.
   */
  device: DeviceStore;
  /** Sends one line to the server log. */
  relay: (level: string, message: string) => void;
  now?: () => number;
}

function isAdvanceAfter(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= MIN_ADVANCE_AFTER_SECONDS && (value as number) <= MAX_ADVANCE_AFTER_SECONDS;
}

function isAutoplayMode(value: unknown): value is AutoplayMode {
  return value === "normal" || value === "timer";
}

function isPlayBehavior(value: unknown): value is PlayBehavior {
  return value === "insert" || value === "jump";
}

function sameSet(a: ReadonlySet<string> | null, b: ReadonlySet<string> | null): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.size === b.size && [...a].every((id) => b.has(id));
}

/** Whether two lists of the same profile show the same: the same sources, and the same tags and categories hidden. */
function sameView(a: Profile, b: Profile): boolean {
  const hidden = (profile: Profile, list: string[]) => (profile.isDefault ? new Set<string>() : new Set(list.map(tagFold)));
  return (
    sameSet(shownSourceIds(a), shownSourceIds(b)) &&
    sameSet(hidden(a, a.hiddenTags), hidden(b, b.hiddenTags)) &&
    sameSet(hidden(a, a.hiddenCategoryIds), hidden(b, b.hiddenCategoryIds))
  );
}

/** The applied filter and its preset as the store has them, read so an effect follows each. */
function rememberedFilterOf(store: AppStore): RememberedFilter {
  const filter = store.appliedFilter.value;
  const presetId = store.activePresetId.value;
  return {
    filter: serializeFilterStateForApi(filter),
    presetId,
    unchanged: isPresetOwnFilter(filter, store.presets.value, presetId, store.filterView.value)
  };
}

export function createAppStore(options: AppStoreOptions): AppStore {
  const now = options.now ?? (() => Date.now());
  const listeners: { [K in keyof AppStoreEvents]: AppStoreEvents[K][] } = {
    headerFilterChanged: [],
    appliedFilterFollowed: [],
    profileSwitched: [],
    profileViewChanged: [],
    advanceAfterChanged: [],
    autoplaySettingsChanged: []
  };
  let lastRelayedStatus = "";
  let lastRelayedStatusAtMs = 0;
  let activeKept = options.device.read<ActiveProfile | null>(ACTIVE_PROFILE_KEY, null, isActiveProfile);
  /** Each profile's remembered filter, as the device keeps them, by profile id. */
  let rememberedFilters = readRememberedFilters(options.device);
  const remembered = activeKept ? (rememberedFilters[activeKept.id] ?? null) : null;
  const restoredFilter = remembered ? withoutAndLocalModes(filterStateFromApiObject(remembered.filter)) : createDefaultFilterState();
  /**
   * The remembered preset that applies again once presets load, and the filter applied in its place meanwhile, unless
   * another filter applies first.
   */
  let reapply: { presetId: string; filter: FilterState } | null =
    remembered?.unchanged && remembered.presetId !== null ? { presetId: remembered.presetId, filter: restoredFilter } : null;
  /** Presets have loaded once, so whether the filter is a preset's own can be told, and the filter is remembered. */
  const presetsLoadedOnce = signal(false);
  const profiles = signal<Profile[] | null>(null);
  const newProfiles = signal<NewProfiles | null>(null);
  /** The profile lists taken, which `profileListsTaken` counts. */
  let listsTaken = 0;
  const profilesSettled = signal(false);
  const activeProfileId = signal<string | null>(activeKept?.id ?? null);
  const activeProfileName = signal(activeKept?.name ?? "");
  const activeProfile = computed(() => {
    const list = profiles.value;
    if (!list) {
      return null;
    }
    const id = activeProfileId.value;
    return list.find((profile) => profile.id === id) ?? defaultProfileOf(list);
  });
  const defaultFilter = computed(() => {
    const own = activeProfile.value?.defaultFilter;
    return own ? withoutAndLocalModes(filterStateFromApiObject(own)) : createDefaultFilterState();
  });
  const profileSourceIds = computed(() => shownSourceIds(activeProfile.value));
  const tagCatalog = signal<TagCatalogSnapshot | null>(null);
  const profileHidden = computed(() => hiddenInProfile(activeProfile.value, tagCatalog.value?.tags));
  const presets = signal<ApiPreset[]>([]);
  const shownPresets = computed(() => {
    const hidden = profileHidden.value;
    return hidden ? presets.value.filter((preset) => showsPreset(hidden, preset.id)) : presets.value;
  });
  const appliedFilter = signal(restoredFilter);
  const filterView = computed<FilterView>(() => {
    const hidden = profileHidden.value;
    const sources = profileSourceIds.value;
    return hidden || sources ? (filter) => filterAsSeen(filter, hidden, sources) : (filter) => filter;
  });

  const compatibilityBlocked = signal(false);
  const libraryState = signal("ready");
  const loop = signal(options.device.read(LOOP_KEY, false, isBoolean));
  const autoplay = signal(options.device.read(AUTOPLAY_KEY, false, isBoolean));
  const advanceAfterSeconds = signal(options.device.read(ADVANCE_AFTER_KEY, DEFAULT_ADVANCE_AFTER_SECONDS, isAdvanceAfter));
  const autoplayMode = signal(options.device.read<AutoplayMode>(AUTOPLAY_MODE_KEY, "normal", isAutoplayMode));
  const loopStopsAutoplay = signal(options.device.read(LOOP_STOPS_AUTOPLAY_KEY, true, isBoolean));
  const playBehavior = signal(options.device.read<PlayBehavior>(PLAY_BEHAVIOR_KEY, "insert", isPlayBehavior));
  const randomOptions = signal(readRandomOptions(options.device.read<Record<string, unknown> | null>(RANDOM_OPTIONS_KEY, null, isRecord)));
  const dontRecordPlays = signal(options.device.read(DONT_RECORD_PLAYS_KEY, false, isBoolean));
  // A page that starts with plays not counting says so in `last.log`, as each change does.
  if (dontRecordPlays.peek()) {
    options.relay("info", "developer=dont-record-plays-on-at-load");
  }
  const noLibrary = computed(() => libraryState.value !== "ready");

  const store: AppStore = {
    identity: options.identity,
    current: signal<PlayingItem | null>(null),
    playAttemptId: signal(0),
    history: signal<PlayingItem[]>([]),
    historyIndex: signal(-1),
    loop,
    autoplay,
    presets,
    shownPresets,
    presetsListed: presetsLoadedOnce,
    presetMenu: signal<PresetMenu>({ entries: [{ label: PRESET_MENU_LOADING, value: "" }], selectedValue: "", message: true }),
    appliedFilter,
    shownApplied: computed(() => projectFilter(appliedFilter.value, profileHidden.value)),
    filterView,
    activePresetId: signal<string | null>(remembered?.presetId ?? null),
    randomOptions,
    randomCycle: signal<RandomCycle | null>(null),
    advanceAfterSeconds,
    autoplayMode,
    loopStopsAutoplay,
    playBehavior,
    dontRecordPlays,
    sources: signal<FilterSource[] | null>(null),
    profiles,
    newProfiles,
    profilesSettled,
    activeProfileId,
    activeProfile,
    activeProfileName,
    profileSourceIds,
    tagCatalog,
    profileHidden,
    defaultFilter,
    compatibilityBlocked,
    compatibilityMessage: signal<string | null>(null),
    pairingRequired: signal(false),
    serverVersion: signal<ServerVersion | null>(null),
    serverCapabilities: signal<readonly string[]>([]),
    reconnecting: signal(false),
    differentBuild: signal(false),
    libraryState,
    libraryMessage: signal<string | null>(null),
    settingsMessage: signal<string | null>(null),
    noLibrary,
    heldBack: computed(() => compatibilityBlocked.value || noLibrary.value),
    refreshProgress: signal<RefreshProgress | null>(null),
    loading: createLoadingHolds(),

    relayStatus(logText) {
      const at = now();
      const line = String(logText || "");
      if (line !== lastRelayedStatus || at - lastRelayedStatusAtMs > STATUS_RELAY_REPEAT_MS) {
        lastRelayedStatus = line;
        lastRelayedStatusAtMs = at;
        options.relay("info", statusLogLine(line, store.current.peek(), store.playAttemptId.peek()));
      }
    },

    syncHeaderPresets() {
      showPresetList(headerPresetListForFilter(store.appliedFilter.peek(), shownPresets.peek(), store.activePresetId.peek(), defaultFilter.peek(), filterView.peek()));
    },

    presetsLoaded() {
      const pending = reapply;
      reapply = null;
      // A filter applied since replaces the remembered one, which then no longer applies again.
      const preset = pending && store.appliedFilter.peek() === pending.filter ? findPresetById(shownPresets.peek(), pending.presetId) : undefined;
      if (preset) {
        store.pickHeaderPreset(preset.id);
      } else {
        store.syncHeaderPresets();
      }
      // After the preset applies again, so only what results is remembered.
      presetsLoadedOnce.value = true;
    },

    presetsReloaded(presets, activeBefore) {
      // One batch, so the device's memory takes the list and the followed filter once, not each step on the way.
      const followed = batch(() => {
        const applied = store.appliedFilter.peek();
        const before = activeBefore?.id === store.activePresetId.peek() ? activeBefore : null;
        const reloaded = before ? findPresetById(presets, before.id) : undefined;
        const wasOwn = !!before && isPresetOwnFilter(applied, [before], before.id, filterView.peek());
        const next = wasOwn && reloaded ? filterStateForHeaderPresetSelection(reloaded) : null;
        // The applied filter takes the preset's new filter, so its conditions on what the profile hides stay the preset's
        // own, but only a change the profile sees follows, starting the library over; one only to those conditions, or
        // none, as after a rename, changes nothing the profile shows.
        const follows = !!next && !sameFilterSeen(next, applied, filterView.peek());
        store.presets.value = presets;
        if (next && !filterStatesEqualForPresetMatch(next, applied)) {
          store.appliedFilter.value = next;
        }
        store.presetsLoaded();
        return follows;
      });
      if (followed) {
        emit("appliedFilterFollowed");
      }
      return followed;
    },

    showPresetMenuMessage(text) {
      store.presetMenu.value = { entries: [{ label: text, value: "" }], selectedValue: "", message: true };
    },

    pickHeaderPreset(value) {
      // One batch, so the device's memory takes the pick's result once, not each step on the way.
      const changed = batch(() => {
        const applied = store.appliedFilter.peek();
        const list = headerPresetListAfterPick(applied, shownPresets.peek(), store.activePresetId.peek(), value, defaultFilter.peek(), filterView.peek());
        const filterChanged = !filterStatesEqualForPresetMatch(list.filter, applied);
        if (filterChanged) {
          store.appliedFilter.value = list.filter;
        }
        showPresetList(list);
        return filterChanged;
      });
      if (changed) {
        emit("headerFilterChanged");
      }
    },

    selectedPresetValue() {
      return store.presetMenu.peek().selectedValue;
    },

    takeProfiles(list, listedNewProfiles) {
      listsTaken += 1;
      const first = profiles.peek() === null;
      const before = activeProfile.peek();
      const defaultBefore = defaultFilter.peek();
      // One batch, so the device's memory takes the list and any filter it applies once.
      const followed = batch(() => {
        profiles.value = list;
        if (listedNewProfiles) {
          newProfiles.value = listedNewProfiles;
        }
        profilesSettled.value = true;
        if (activeProfileId.peek() === null) {
          activeProfileId.value = defaultProfileOf(list)?.id ?? null;
        }
        const id = activeProfileId.peek();
        const active = list.find((profile) => profile.id === id);
        if (active) {
          keepActiveProfile(active);
        }
        forgetFiltersOfUnlisted(list);
        const next = defaultFilter.peek();
        if (!filterStatesEqualForPresetMatch(next, defaultBefore)) {
          const applied = store.appliedFilter.peek();
          // A profile with no remembered filter starts on its default filter, which only the list gives, and a device
          // on None follows its profile's new default filter, as another device's Update on None sets it.
          const startsOnDefault = first && id !== null && !rememberedFilters[id] && applied === restoredFilter;
          const onNone =
            !first && before?.id === active?.id && store.activePresetId.peek() === null && filterStatesEqualForPresetMatch(applied, defaultBefore);
          if (startsOnDefault || onNone) {
            applyFilter(next, null);
            return true;
          }
        }
        // None names the default filter, which the applied filter may now be, or no longer be, and the dropdown lists
        // the presets the profile shows, which the list may have changed.
        if (presetsLoadedOnce.peek()) {
          store.syncHeaderPresets();
        }
        return false;
      });
      if (followed) {
        emit("appliedFilterFollowed");
      }
      const after = activeProfile.peek();
      if (before && after && before.id === after.id && !sameView(before, after)) {
        emit("profileViewChanged");
      }
    },

    takeSavedProfile(profile) {
      const list = profiles.peek() ?? [];
      store.takeProfiles(list.some((each) => each.id === profile.id) ? list.map((each) => (each.id === profile.id ? profile : each)) : [...list, profile]);
    },

    profileListsTaken() {
      return listsTaken;
    },

    reviseFilterTags(revise) {
      // A filter as the API takes it, with its tags revised, or null when `revise` left them as they were.
      const revised = <T extends ApiFilterState>(filter: T): T | null => {
        const selected = Array.isArray(filter.selectedTags) ? [...filter.selectedTags] : [];
        const excluded = Array.isArray(filter.excludedTags) ? [...filter.excludedTags] : [];
        return revise(selected, excluded) ? { ...filter, selectedTags: selected, excludedTags: excluded } : null;
      };
      batch(() => {
        const list = profiles.peek();
        if (list) {
          let changed = false;
          const next = list.map((profile) => {
            const filter = profile.defaultFilter ? revised(profile.defaultFilter) : null;
            changed ||= filter !== null;
            return filter ? { ...profile, defaultFilter: filter } : profile;
          });
          if (changed) {
            profiles.value = next;
          }
        }
        let recordsChanged = false;
        const records = Object.fromEntries(
          Object.entries(rememberedFilters).map(([id, record]) => {
            const filter = revised(record.filter);
            recordsChanged ||= filter !== null;
            return [id, filter ? { ...record, filter } : record];
          })
        );
        if (recordsChanged) {
          rememberedFilters = records;
          options.device.write(APPLIED_FILTERS_KEY, records);
        }
      });
    },

    enterProfile(id) {
      // One batch, so the device's memory takes the profile and its filter together, never the old profile's filter
      // under the new profile.
      batch(() => {
        activeProfileId.value = id;
        const profile = profiles.peek()?.find((candidate) => candidate.id === id);
        if (profile) {
          keepActiveProfile(profile);
        }
        const record = rememberedFilters[id];
        const filter = record ? withoutAndLocalModes(filterStateFromApiObject(record.filter)) : defaultFilter.peek();
        const presetId = record?.presetId ?? null;
        const preset = record?.unchanged && presetId !== null ? findPresetById(shownPresets.peek(), presetId) : undefined;
        if (preset) {
          // The preset applies again as the server has it now.
          const list = headerPresetListAfterPick(filter, shownPresets.peek(), presetId, preset.id, defaultFilter.peek(), filterView.peek());
          store.appliedFilter.value = list.filter;
          showPresetList(list);
          reapply = null;
          return;
        }
        applyFilter(filter, presetId);
        // Before presets load, the preset applies again once they have, as on a page load.
        reapply = record?.unchanged && presetId !== null && !presetsLoadedOnce.peek() ? { presetId, filter } : null;
      });
      emit("profileSwitched");
    },

    setRandomOptions(next) {
      randomOptions.value = next;
      options.device.write(RANDOM_OPTIONS_KEY, next);
    },

    setAdvanceAfter(seconds) {
      if (!isAdvanceAfter(seconds)) {
        return;
      }
      advanceAfterSeconds.value = seconds;
      options.device.write(ADVANCE_AFTER_KEY, seconds);
      emit("advanceAfterChanged");
    },

    setAutoplayMode(mode) {
      autoplayMode.value = mode;
      options.device.write(AUTOPLAY_MODE_KEY, mode);
      emit("autoplaySettingsChanged");
    },

    setLoopStopsAutoplay(on) {
      loopStopsAutoplay.value = on;
      options.device.write(LOOP_STOPS_AUTOPLAY_KEY, on);
      emit("autoplaySettingsChanged");
    },

    setPlayBehavior(behavior) {
      playBehavior.value = behavior;
      options.device.write(PLAY_BEHAVIOR_KEY, behavior);
    },

    setDontRecordPlays(on) {
      dontRecordPlays.value = on;
      options.device.write(DONT_RECORD_PLAYS_KEY, on);
      options.relay("info", `developer=dont-record-plays-changed on=${on}`);
    },

    setLoop(on) {
      loop.value = on;
      options.device.write(LOOP_KEY, on);
    },

    setAutoplay(on) {
      autoplay.value = on;
      options.device.write(AUTOPLAY_KEY, on);
    },

    appendHistory(item) {
      store.current.value = item;
      const history = [...store.history.peek(), item];
      store.history.value = history;
      store.historyIndex.value = history.length - 1;
    },

    insertHistory(item) {
      store.current.value = item;
      const index = store.historyIndex.peek() + 1;
      const history = [...store.history.peek()];
      history.splice(index, 0, item);
      store.history.value = history;
      store.historyIndex.value = index;
    },

    stepHistory(step) {
      const history = store.history.peek();
      const index = store.historyIndex.peek() + step;
      if (store.historyIndex.peek() < 0 || index < 0 || index >= history.length) {
        return false;
      }
      store.historyIndex.value = index;
      store.current.value = history[index]!;
      return true;
    },

    on(event, listener) {
      listeners[event].push(listener);
    }
  };

  // What the active profile hides changes which presets the dropdown lists and what its matches compare, as when the
  // tag catalog that places a hidden category's tags loads after the presets, so the dropdown is built again.
  effect(() => {
    profileHidden.value;
    if (presetsLoadedOnce.peek()) {
      untracked(() => store.syncHeaderPresets());
    }
  });

  // Remembers the active profile's applied filter and its preset as either changes, from any screen, and whether the
  // filter is still the preset's own as presets load. Nothing is written until presets have loaded once, since before
  // then no filter reads as a preset's own, and until the profile list has loaded or failed, since before then the
  // default filter isn't known; a page whose presets never load keeps the records as they were. Only a record that
  // differs from the one kept is written, so a page load that changes nothing writes nothing. A profile on None with
  // its default filter keeps no record, which reads as its default filter as it is then, so another device's change to
  // that default reaches it at the next load or switch.
  effect(() => {
    if (!presetsLoadedOnce.value || !profilesSettled.value) {
      return;
    }
    const id = activeProfileId.value;
    if (id === null) {
      return;
    }
    const remembered = rememberedFilterOf(store);
    const onDefault = remembered.presetId === null && filterStatesEqualForPresetMatch(store.appliedFilter.value, defaultFilter.value);
    if (onDefault) {
      if (rememberedFilters[id]) {
        const { [id]: _forgotten, ...rest } = rememberedFilters;
        rememberedFilters = rest;
        options.device.write(APPLIED_FILTERS_KEY, rememberedFilters);
      }
      return;
    }
    const record = JSON.stringify(remembered);
    if (record !== JSON.stringify(rememberedFilters[id] ?? null)) {
      rememberedFilters = { ...rememberedFilters, [id]: JSON.parse(record) as RememberedFilter };
      options.device.write(APPLIED_FILTERS_KEY, rememberedFilters);
    }
  });

  function showPresetList(list: HeaderPresetList): void {
    store.activePresetId.value = list.baseId;
    store.presetMenu.value = { entries: list.entries, selectedValue: list.selectedValue, message: false };
  }

  /**
   * Applies `filter`, named for the preset with `presetId` or None for null, and rebuilds the preset dropdown, once
   * presets have loaded, from the filter's match: the dropdown shows "Loading…" until then.
   */
  function applyFilter(filter: FilterState, presetId: string | null): void {
    store.appliedFilter.value = filter;
    store.activePresetId.value = presetId;
    if (presetsLoadedOnce.peek()) {
      showPresetList(headerPresetListForFilter(filter, shownPresets.peek(), presetId, defaultFilter.peek(), filterView.peek()));
    }
  }

  /** Keeps the active profile on this device, writing only a change, as a rename makes. */
  function keepActiveProfile(profile: Profile): void {
    activeProfileName.value = profile.name;
    const record: ActiveProfile = { id: profile.id, name: profile.name };
    if (activeKept?.id !== record.id || activeKept.name !== record.name) {
      activeKept = record;
      options.device.write(ACTIVE_PROFILE_KEY, record);
    }
  }

  /** Forgets the remembered filters of profiles the list lacks, as after another device deleted them. */
  function forgetFiltersOfUnlisted(list: readonly Profile[]): void {
    const listed = new Set(list.map((profile) => profile.id));
    const kept = Object.fromEntries(Object.entries(rememberedFilters).filter(([id]) => listed.has(id)));
    if (Object.keys(kept).length !== Object.keys(rememberedFilters).length) {
      rememberedFilters = kept;
      options.device.write(APPLIED_FILTERS_KEY, kept);
    }
  }

  function emit<K extends keyof AppStoreEvents>(event: K, ...args: Parameters<AppStoreEvents[K]>): void {
    for (const listener of listeners[event]) {
      (listener as (...values: unknown[]) => void)(...args);
    }
  }

  return store;
}

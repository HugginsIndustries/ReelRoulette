import { computed, signal, type ReadonlySignal } from "@preact/signals";
import { createAdmin, type Admin } from "../admin/admin";
import { LOG_HELD_MAX } from "../admin/logViewer";
import { createControlAccess, type ControlAccess } from "../api/controlAccess";
import { getClientId, getClientType, getDeviceName, getSessionId } from "../api/coreApi";
import { unauthorizedLogText } from "../api/serverRequest";
import { createDialogs, DISCARD_CHANGES, type Dialogs } from "../dialogs/dialogs";
import { createFilterDialog, type FilterDialog } from "../filter/filterDialog";
import { createFilterMenus, type FilterMenus } from "../filter/filterMenus";
import { createCatalogFilters } from "../filter/catalogFilters";
import { createInfoTab, type InfoTab } from "../info/infoTab";
import { createQueueAdds } from "../queue/queueAdds";
import { createQueueFull, type QueueFull } from "../queue/queueFull";
import { followQueueLimit } from "../queue/queueLimit";
import { createQueueTab, type QueueTab } from "../queue/queueTab";
import { followQueuedItems } from "../queue/queuedItems";
import { followPickAhead } from "../queue/pickAhead";
import { createMetadataEditor, type MetadataEditor } from "../info/metadataEditor";
import { createFileLocation, type FileLocation } from "../library/fileLocation";
import { createLibrary, type Library } from "../library/library";
import { createNotificationMenus, type NotificationMenus } from "../notifications/notificationMenus";
import { createNotifications, type Notifications } from "../notifications/notifications";
import { createPanelHost, type PanelHost } from "../panel/panelHost";
import { createAmbient, type Ambient } from "../playback/ambient";
import { createAudioStage, type AudioStage } from "../playback/audioStage";
import { createAutoPause } from "../playback/autoPause";
import { createCompression, type Compression } from "../playback/compression";
import { createLoudnessNormalization, type LoudnessNormalization } from "../playback/loudnessNormalization";
import { createPlayer, type Player } from "../playback/player";
import { createPlaylists, type Playlists } from "../playlists/playlists";
import { createPlayerControls, type PlayerControls } from "../playback/playerControls";
import { createPlayingItemMenus, type PlayingItemMenus } from "../playback/playingItemMenus";
import { createPlayingDetails, type PlayingDetails } from "../playback/playingDetails";
import { createItemRatings } from "../rating/itemRatings";
import { createPlayerRating, type PlayerRating } from "../rating/playerRating";
import { createStageFullscreen, type StageFullscreen } from "../playback/stageFullscreen";
import { createValuesTab, type ValuesTab } from "../presets/valuesTab";
import { createProfileLoader } from "../profiles/profileLoader";
import { createProfiles, type Profiles } from "../profiles/profiles";
import { BY_CATEGORY_ID, createRandomizationTab, type RandomizationTab } from "../random/randomizationTab";
import { createSettings, type Settings } from "../settings/settings";
import { createLibraryBaseline } from "../stats/libraryBaseline";
import { createAutoTag, type AutoTag } from "../tags/autoTag";
import { createTagCatalog } from "../tags/tagCatalog";
import { createTagEditor, type TagEditor } from "../tags/tagEditor";
import { createTagMenus, type TagMenus } from "../tags/tagMenus";
import { createTagsEdit, type TagsEdit } from "../tags/tagsEdit";
import { createTagSelection, type TagSelection } from "../tags/tagSelection";
import type { RuntimeConfig } from "../types/runtimeConfig";
import { createCopyText, type CopyText } from "../ui/copyText";
import { createContextMenu, type ContextMenu } from "../ui/menuModel";
import { createDropTargets, type DropTargets } from "../ui/tileDrag";
import { createAppApi, type AppApi } from "./appApi";
import { createAppStore, type AppStore } from "./appStore";
import { browserStorage, createDeviceStore } from "./deviceStore";
import { createPlayerIndicator, type LastingState } from "./lastingStates";
import { createProfileSaves } from "./profileSaves";
import { createProfileValues, followChanges, type ProfileValues } from "./profileValues";
import { createReloadPlace, type ReloadPlace } from "./reloadPlace";
import { followServerBuild } from "./serverBuildReload";
import { createServerConnection, type ServerConnection } from "./serverConnection";
import { createSourceList } from "./sourceList";
import { webUiBuildOf } from "./webUiBuild";

/** Whether each tab with changes that wait for its Apply or Save holds any, which its tab icon marks with a dot. */
export interface UnsavedTabs {
  filter: boolean;
  tags: boolean;
  info: boolean;
  randomization: boolean;
  settings: boolean;
}

/** Whether any tab holds unsaved changes, which "Discard changes?" asks about. */
export function anyUnsaved(unsaved: UnsavedTabs): boolean {
  return Object.values(unsaved).some(Boolean);
}

/**
 * One page's runtime config, shared state, server requests, in-app dialogs, admin access, server connection, player,
 * when its controls show, its sound and loudness normalization and compression, ambient mode's glow, fullscreen, side
 * panel, the panel's library, tag editor, info, filter, randomization, and settings tabs, and the values the last two
 * keep in the active profile, with Auto-Pause pausing the player as its mode says while the panel and Auto Tag cover it.
 */
export interface AppServices {
  config: RuntimeConfig;
  store: AppStore;
  api: AppApi;
  dialogs: Dialogs;
  /** Whether this device may do admin actions, and the control-token prompt that asks when it may not. */
  controlAccess: ControlAccess;
  /** The admin section, a full-page view over the player. */
  admin: Admin;
  connection: ServerConnection;
  player: Player;
  /** The playing item's title, kept as changes and reads give it, which the header names the item by. */
  playingDetails: PlayingDetails;
  /** The Info tab's metadata editors. */
  metadataEditor: MetadataEditor;
  /** Whether the player's controls show, as Hide player controls and its settings say. */
  playerControls: PlayerControls;
  /** The playing item's rating, which the player's star, its popover, and the rating keys show and set. */
  playerRating: PlayerRating;
  /** The player's sound: the volume, Mute, and Enhanced audio's gain stage. */
  audio: AudioStage;
  /** Loudness normalization and its settings, whose gain the audio stage applies. */
  normalization: LoudnessNormalization;
  /** Compression and its settings, whose compressor the audio stage applies. */
  compression: Compression;
  /** Ambient mode's glow behind the player, which the Settings tab turns on and off and tunes. */
  ambient: Ambient;
  fullscreen: StageFullscreen;
  panel: PanelHost;
  library: Library;
  filterDialog: FilterDialog;
  tagEditor: TagEditor;
  /** Auto Tag, over the whole page. */
  autoTag: AutoTag;
  tagSelection: TagSelection;
  tagsEdit: TagsEdit;
  infoTab: InfoTab;
  queueTab: QueueTab;
  /** The saved playlists, which the Queue tab's heading names and its Playlists subtab lists. */
  playlists: Playlists;
  /** The queue's limit, and the Queue is full dialog that what would add to a full queue opens. */
  queueFull: QueueFull;
  randomization: RandomizationTab;
  /** The profiles the header's picker switches between, and Add Profile and Edit Profile. */
  profiles: Profiles;
  /** The Settings and Randomization tabs' values and presets, whose changes wait for their Apply. */
  valuesTabs: { settings: ValuesTab; randomization: ValuesTab };
  /** Whether each tab holds unsaved changes, which the tabs' dots show, and each panel button's dot for its own panel's tabs. */
  unsaved: ReadonlySignal<UnsavedTabs>;
  /**
   * A reload would lose something the user made or is doing: a tab's unsaved changes, text typed and not yet added or
   * taken, an open dialog or overlay, whatever it holds, or a request on its way. It holds the page's own reload onto the
   * server's build.
   */
  reloadLoses: ReadonlySignal<boolean>;
  /**
   * Starts the page's own reload onto the server's build, as `serverBuildReload.ts` describes, from the page's start,
   * and returns the function that stops it as the page unmounts.
   */
  followServerBuild(): () => void;
  /** The lasting state the player's indicator shows, or null. */
  indicator: ReadonlySignal<LastingState | null>;
  /**
   * The update notice's tap, on the player's indicator or its row in the bell's Now: reloads the page onto the server's
   * build, after asking "Discard changes?" while any tab holds unsaved changes, which a reload loses. Cancel leaves the
   * page as it was.
   */
  reloadForUpdate(): Promise<void>;
  /** The one-off messages' popups and the list behind the player's bell. */
  notifications: Notifications;
  /** The context menu that shows at a point, one at a time, such as a library tile's. */
  contextMenu: ContextMenu;
  /** The lists a dragged Library tile can drop into, as the Queue tab's. */
  dropTargets: DropTargets;
  /** Copies text from a menu item and says so in a popup, as the menus' Copy items do. */
  copyText: CopyText;
  /**
   * A file's Copy title, Copy name, Copy path, and Show in File Manager menu items, as the library's menus and duplicate
   * review use them.
   */
  fileLocation: FileLocation;
  /** The menus on the playing item, such as the player's picture's, which close when another item plays. */
  playingMenus: PlayingItemMenus;
  /** The page's place across a reload in the same tab: the playing item at its place, and the admin section. */
  reloadPlace: ReloadPlace;
  /** The menus on tags: the Tags tab's tags' and categories', and the Info tab's tags'. */
  tagMenus: TagMenus;
  /** The menus on the Filter tab's preset rows and sources. */
  filterMenus: FilterMenus;
  /** The menus on the bell's list entries and the popups. */
  notificationMenus: NotificationMenus;
  /** The Settings tab's settings that nothing else keeps. */
  settings: Settings;
  /** The values the active profile keeps, which each setting's owner reads and sets. */
  values: Pick<ProfileValues, "revision">;
}

export interface AppServicesOptions {
  /** Reloads the page, as the update notice's tap does: the browser's own unless set. */
  reloadPage?: () => void;
  /** The most rows the Log Viewer's live polls add to: `LOG_HELD_MAX` unless set, as tests set fewer to check it quickly. */
  logHeldMax?: number;
}

export function createAppServices(config: RuntimeConfig, options: AppServicesOptions = {}): AppServices {
  const reloadPage = options.reloadPage ?? (() => window.location.reload());
  const device = createDeviceStore(browserStorage("localStorage"));
  const values = createProfileValues();
  const api = createAppApi(config.apiBaseUrl, {
    onUnauthorized(route) {
      store.pairingRequired.value = true;
      // The one `last.log` line for a 401, whichever request it answered.
      store.relayStatus(unauthorizedLogText(route));
    }
  });
  const store = createAppStore({
    identity: {
      clientId: getClientId(),
      sessionId: getSessionId(),
      clientType: getClientType(),
      deviceName: getDeviceName()
    },
    device,
    values,
    relay(level, message) {
      void api.relayLog(level, message);
    }
  });
  const fullscreen = createStageFullscreen();
  const notifications = createNotifications({
    relay: (logText) => store.relayStatus(logText),
    device,
    values,
    inFullscreen: fullscreen.active
  });
  const dialogs = createDialogs({
    relayStatus: (logText) => store.relayStatus(logText),
    record: (message) => notifications.record(message)
  });
  const controlAccess = createControlAccess({ api, dialogs });
  const copyText = createCopyText({ dialogs, notifications });
  // Copy title, Copy name, Copy path, and Show in File Manager, in the menus that act on a file.
  const fileLocation = createFileLocation({ api, dialogs, notifications, copyText, capabilities: store.serverCapabilities });
  const connection = createServerConnection({
    sseUrl: config.sseUrl,
    pairToken: config.pairToken,
    store,
    api,
    dialogs,
    notifications,
    pageBuild: webUiBuildOf(document)
  });
  const saves = createProfileSaves({ api, dialogs, values, store });
  // Before every screen, so the profile list and the profile's values start loading first as the server becomes ready.
  const profileLoader = createProfileLoader({ store, api, connection, notifications, saves });
  // What shows tag names outside the tabs that load the catalog, Auto Tag's rows and duplicate review's cards, each made
  // after the catalog and set once it is.
  const showsTagNames = signal<readonly ReadonlySignal<boolean>[]>([]);
  // The tag catalog the Filter and Tags tabs load, which names the tags items hold by id in the Info tab, Auto Tag, and
  // duplicate review, whose categories By category lists and the Library tab's Random line names, and which Add Profile
  // and Edit Profile list. The store keeps it, so what the active profile hides can place tags in their categories.
  const tagCatalog = createTagCatalog({
    api,
    connection,
    catalog: store.tagCatalog,
    // It loads whenever none has, as after a resync drops it, while the active profile hides a category, whose tags only
    // the catalog places, and while Auto Tag or duplicate review shows tag names.
    needed: computed(() => {
      const profile = store.activeProfile.value;
      const hidesCategory = !!profile && !profile.isDefault && profile.hiddenCategoryIds.length > 0;
      const namesShown = showsTagNames.value.some((shows) => shows.value);
      return (hidesCategory || namesShown) && !store.noLibrary.value && !store.pairingRequired.value;
    })
  });
  const admin = createAdmin({ api, controlAccess, dialogs, notifications, device, connection, tagCatalog, logHeldMax: options.logHeldMax ?? LOG_HELD_MAX });
  const panel = createPanelHost({ device });
  const relay = (level: string, message: string) => void api.relayLog(level, message);
  // Automatic's target, the library's baseline, loaded from the library stats.
  const baseline = createLibraryBaseline({ store, api, connection, relay });
  const normalization = createLoudnessNormalization({ values, current: store.current, baseline: baseline.lufs });
  const compression = createCompression({ values });
  const audio = createAudioStage({
    device,
    values,
    dialogs,
    relay,
    // Once Enhanced audio is off, a new video element takes over from the one the gain stage took.
    renewVideo: () => player.renewVideo(),
    normalizationGainDb: normalization.gainDb,
    compressor: compression.compressor
  });
  // The ratings this device sets and shows, which the Info tab's stars, the player's, and the rating keys set, and
  // which a queue step's play answer reads again.
  const ratings = createItemRatings({ store, api, connection, dialogs, notifications });
  // The playing item's title, which the header, the Info tab, and the Tags tab name it by.
  const playingDetails = createPlayingDetails({ store, connection });
  // The Info tab's metadata editors, which its Edit and the menus' Edit metadata… open.
  const metadataEditor = createMetadataEditor({ store, api, dialogs, notifications });
  const queueFull = createQueueFull({ store, relay });
  // Files joining the queue from the Library, a playlist, and the queue's own menus.
  const queueAdds = createQueueAdds({ store, queueFull, dialogs, notifications, relay });
  followQueueLimit({ store, api, connection, relay });
  const player = createPlayer({ store, audio, api, connection, profileLoader, dialogs, queueFull, notifications, ratings, playingDetails });
  const playerRating = createPlayerRating({ store, ratings, audio });
  // A panel opening closes the list behind the bell and the rating's popover.
  let opened = { left: false, right: false };
  panel.layout.subscribe(({ left, right }) => {
    if ((left.open && !opened.left) || (right.open && !opened.right)) {
      notifications.closeList();
      playerRating.closePopover();
    }
    opened = { left: left.open, right: right.open };
  });
  const playerControls = createPlayerControls({
    values,
    paused: player.paused,
    openFromControls: computed(() => notifications.listOpen.value || playerRating.popoverOpen.value)
  });
  const contextMenu = createContextMenu();
  // The sources every screen that lists them loads through, sharing a load under way, which a source event loads again.
  const sources = createSourceList({ store, api, connection });
  // After the player, so the player handles an item-state event before the library does.
  const library = createLibrary({
    config,
    store,
    api,
    connection,
    profileLoader,
    sources,
    player,
    dialogs,
    notifications,
    queueFull,
    queueAdds,
    controlAccess,
    fileLocation,
    panel,
    device,
    values,
    tagCatalog,
    contextMenu,
    // The tag editor and the Info tab, created after the library, take Edit tags…, Show info, and Edit metadata… from
    // its menus.
    editTags: (target) => tagEditor.editTags(target),
    showInfo: (target) => void infoTab.select(target),
    editMetadata: (target) => infoTab.editSelected(target)
  });
  const filterDialog = createFilterDialog({ store, api, connection, library, panel, device, dialogs, notifications, tagCatalog, sources });
  const autoTag = createAutoTag({
    store,
    api,
    tagCatalog,
    device,
    // The tag editor, created after Auto Tag, sends its Apply with its own saves.
    save: (steps, onRefused) => tagEditor.saveAutoTag(steps, onRefused)
  });
  const tagEditor = createTagEditor({
    store,
    api,
    connection,
    library,
    device,
    dialogs,
    notifications,
    tagCatalog
  });
  showsTagNames.value = [autoTag.needsTagCatalog, admin.duplicates.needsTagCatalog];
  // Every catalog change reaches the filters, presets, and loaded tiles this page holds, as it reached the server's.
  createCatalogFilters({ store, connection, tagCatalog, library, filterDialog });
  const randomization = createRandomizationTab({ store, api, connection, tagCatalog, dialogs, notifications, device });
  const valuesTab = { values, saves, store, api, connection, panel, dialogs, notifications, copyText };
  const valuesTabs = {
    settings: createValuesTab({
      ...valuesTab,
      kind: values.kinds.settings,
      words: { tab: "Settings", holds: "settings", current: "Settings", applied: "Settings applied." },
      valuesPut: () => audio.startInPress()
    }),
    randomization: createValuesTab({
      ...valuesTab,
      kind: values.kinds.randomization,
      words: { tab: "Randomization", holds: "options", current: "Options", applied: "Randomization options applied." },
      onApplied: () => randomization.readCycle()
    })
  };
  valuesTabs.randomization.fields.add(BY_CATEGORY_ID, {
    problem: computed(() => randomization.view.value.byCategoryProblem),
    heldReason: (ending) => `Choose at least one category ${ending}.`
  });
  const unsaved = computed<UnsavedTabs>(() => ({
    filter: filterDialog.view.value?.unsaved ?? false,
    tags: tagEditor.view.value?.savePending ?? false,
    info: metadataEditor.unsaved.value,
    randomization: store.profileReady.value && valuesTabs.randomization.view.value.unsaved,
    settings: store.profileReady.value && valuesTabs.settings.view.value.unsaved
  }));
  const playlists = createPlaylists({ store, api, connection, player, queueAdds, dialogs, notifications, panel, copyText, relay });
  const queueTab = createQueueTab({
    store,
    player,
    queueAdds,
    dialogs,
    panel,
    contextMenu,
    device,
    playlists
  });
  const profiles = createProfiles({
    store,
    api,
    loader: profileLoader,
    player,
    queue: queueTab,
    dialogs,
    notifications,
    panel,
    fullscreen,
    unsaved: computed(() => anyUnsaved(unsaved.value)),
    applying: computed(() => [filterDialog, valuesTabs.settings, valuesTabs.randomization].some((tab) => tab.applying.value)),
    sources,
    tagCatalog,
    playlists,
    copyText
  });
  // An item that leaves the library leaves the queue.
  connection.on("itemsRemoved", (payload) => store.dropFromQueue(payload.itemIds));
  const queuedItems = followQueuedItems({ store, api, connection });
  const infoTab = createInfoTab({
    store,
    api,
    connection,
    tagCatalog,
    normalization,
    enhanced: audio.enhanced,
    ratings,
    playingDetails,
    device,
    editor: metadataEditor,
    selection: library.selection,
    loadedItem: (itemId) => library.loadedItem(itemId),
    dialogs,
    player
  });
  const playingMenus = createPlayingItemMenus({
    store,
    player,
    playerRating,
    playerControls,
    panel,
    library,
    fileLocation,
    contextMenu,
    async editMetadata(read) {
      panel.showTab("info");
      await infoTab.editPlaying(read);
    },
    stop: () => infoTab.stop()
  });
  // Auto-Pause, created after it, says whether a reopened item it held waits for its resume.
  const reloadPlace = createReloadPlace({ player, store, api, admin, connection, autoPauseWants: () => autoPause.wants.peek() });
  // With Autoplay on, random picks fill the queue's end ahead of time.
  followPickAhead({ store, api, connection, queuedItems, dragging: queueTab.dragging, restoringQueue: reloadPlace.restoringQueue, relay });
  const tagSelection = createTagSelection({ store, tagEditor, connection });
  const tagsEdit = createTagsEdit({ tagEditor, tagSelection });
  /**
   * A tab holds what a reload would lose beyond its unsaved changes, as it says itself: text typed and not yet added or
   * taken, or a dialog of its own open.
   */
  const tabsHold = computed(() => [tagEditor, filterDialog, valuesTabs.settings, valuesTabs.randomization, playlists].some((tab) => tab.holdsReload.value));
  /** A dialog or overlay outside the tabs is open, whatever it holds: admin's own dialogs and cards are inside it. */
  const overlayOpen = computed(
    () =>
      dialogs.open.value.length > 0 ||
      queueFull.shown.value ||
      profiles.dialog.value !== null ||
      tagsEdit.view.value !== null ||
      library.bulk.rateDialog.value !== null ||
      controlAccess.prompt.value !== null ||
      store.pairingRequired.value ||
      admin.open.value ||
      autoTag.isOpen.value
  );
  /**
   * A request is on its way: a POST, every write's, an update download's and Fetch from TMDB's included, a profile save
   * waiting for its turn, or an import or restore, whose upload goes around `AppApi` and so around the POSTs' count.
   */
  const sending = computed(() => api.postsInFlight.value > 0 || saves.pending.value || admin.transfer.busy.value !== null);
  /** Reloads the page, keeping its place first, so the reload picks up where the page was, as `pagehide` would. */
  function reloadKeepingPlace(): void {
    reloadPlace.keep();
    reloadPage();
  }
  const reloadLoses = computed(() => anyUnsaved(unsaved.value) || tabsHold.value || overlayOpen.value || sending.value);
  const tagMenus = createTagMenus({ tagEditor, tagSelection, tagsEdit, filterDialog, fileLocation, copyText });
  const filterMenus = createFilterMenus({ filterDialog, store, copyText });
  const notificationMenus = createNotificationMenus({ notifications, copyText });
  const settings = createSettings({ device, values });
  // The bell's list, H, and the Queue is full dialog show what they ask for, which is in the Settings tab's own section.
  for (const request of [settings.popupSettingsRequest, settings.shortcutsRequest, settings.playbackSettingsRequest]) {
    followChanges(request, () => valuesTabs.settings.showSection("values"));
  }
  const ambient = createAmbient({
    enabled: settings.ambient,
    tuning: settings.ambientTuning,
    current: store.current,
    attemptId: store.playAttemptId,
    failed: player.mediaFailed
  });
  // Auto Tag and admin each cover the whole page, the player with it.
  const autoPause = createAutoPause({
    mode: settings.autoPauseMode,
    ready: store.profileReady,
    panel,
    overPage: computed(() => autoTag.isOpen.value || admin.open.value),
    player
  });
  // A tab that shows or uses what the profile keeps tries a failed read of it again as it opens.
  panel.connectTabs({
    library: {
      enter() {
        profileLoader.retry();
        library.open();
      },
      leave: () => library.close()
    },
    queue: {
      enter: () => queueTab.open(),
      leave: () => queueTab.close()
    },
    tags: {
      enter: () => tagEditor.open(),
      leave: () => tagEditor.close()
    },
    info: {
      enter: () => infoTab.open(),
      leave: () => infoTab.close()
    },
    filter: {
      enter() {
        profileLoader.retry();
        void filterDialog.open();
      },
      leave: () => filterDialog.close()
    },
    randomization: {
      enter() {
        profileLoader.retry();
        valuesTabs.randomization.open();
        randomization.open();
      },
      leave() {
        valuesTabs.randomization.close();
        randomization.close();
      }
    },
    settings: {
      enter() {
        profileLoader.retry();
        valuesTabs.settings.open();
      },
      leave: () => valuesTabs.settings.close()
    }
  });
  // Panels remembered open start their tabs once the server is ready, or turns out to have no library, so the Library
  // tab can say why.
  connection.on("serverReady", () => panel.startRememberedTabs());
  store.noLibrary.subscribe((noLibrary) => {
    if (noLibrary) {
      panel.startRememberedTabs();
    }
  });
  return {
    config,
    store,
    api,
    dialogs,
    controlAccess,
    admin,
    connection,
    player,
    playingDetails,
    metadataEditor,
    playerControls,
    playerRating,
    audio,
    normalization,
    compression,
    ambient,
    fullscreen,
    panel,
    library,
    filterDialog,
    tagEditor,
    autoTag,
    tagSelection,
    tagsEdit,
    infoTab,
    queueTab,
    playlists,
    queueFull,
    randomization,
    valuesTabs,
    profiles,
    unsaved,
    reloadLoses,
    followServerBuild: () => followServerBuild({ store, holds: reloadLoses, api, reload: reloadKeepingPlace }),
    indicator: createPlayerIndicator(store),
    async reloadForUpdate() {
      if (anyUnsaved(unsaved.peek()) && !(await dialogs.confirm(DISCARD_CHANGES))) {
        return;
      }
      reloadKeepingPlace();
    },
    notifications,
    contextMenu,
    dropTargets: createDropTargets(),
    copyText,
    fileLocation,
    playingMenus,
    reloadPlace,
    tagMenus,
    filterMenus,
    notificationMenus,
    settings,
    values
  };
}

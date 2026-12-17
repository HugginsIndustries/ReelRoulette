import { batch, computed, signal, type ReadonlySignal } from "@preact/signals";
import { errorText, readWithNotice, requestWithNotice, UnauthorizedError } from "../api/serverRequest";
import type { Dialogs } from "../dialogs/dialogs";
import { readLibraryItems } from "../library/libraryItemRead";
import type { LibraryProjectionItem } from "../library/libraryProjectionModel";
import { ITEMS_POPUP_KEY, type Notifications } from "../notifications/notifications";
import type { PanelHost } from "../panel/panelHost";
import type { Player } from "../playback/player";
import {
  moveInFullOrder,
  sameShowIn,
  showsPlaylist,
  startingShowIn,
  visibilityChange,
  type ShowInChoice
} from "../profiles/profileVisibility";
import { ADD_TO_QUEUE, REMOVE_DUPLICATES } from "../queue/queueActions";
import type { QueueAdds } from "../queue/queueAdds";
import { roomReason } from "../queue/queueFull";
import { recordSavedEvent, savedChanges, savedChangesPopup, type SavedChangeKind, type SavedEventRecord } from "../saved/savedEvents";
import { describeAnchor, savedHeading } from "../saved/savedHeading";
import { editNameProblem, findById, newNameProblem as savedNewNameProblem } from "../saved/savedNames";
import type { AppApi } from "../state/appApi";
import { LIST_LOADING_TEXT, NO_LIBRARY_TEXT, type AppStore } from "../state/appStore";
import { createCoalescedRefresh } from "../state/coalescedRefresh";
import { queuedFromLibrary, type QueuedItem } from "../state/playQueue";
import type { ServerConnection } from "../state/serverConnection";
import type { components } from "../types/openapi.generated";
import { copyNameItem, type CopyText } from "../ui/copyText";
import type { MenuGroups } from "../ui/menuModel";
import { isFlagged, type FieldProblem } from "../validation/fieldValidation";
import {
  CHOOSE_PLAYLIST_FIRST,
  dropsHiddenQuestion,
  holdsQueueReason,
  leftOutText,
  NO_PLAYLIST_LOADED,
  NO_SHOWN_FILES,
  PLAYLISTS_LOAD_FAILED,
  PLAYLIST_NAME_WORDS,
  PLAYLIST_WORDS,
  QUEUE_EMPTY,
  QUEUE_UNCHANGED,
  removePlaylistDuplicatesQuestion,
  replaceQueueQuestion,
  UNSAVED_PLAYLIST_NAME
} from "./playlistWords";
import { createSavePlaylist, type SavePlaylist } from "./savePlaylist";

/** A playlist as the server answers it for the active profile. */
export type ApiPlaylist = components["schemas"]["PlaylistResponse"];

/** Another device's playlist changes' popup's key, so a later burst's replaces one still showing. */
export const PLAYLIST_POPUP_KEY = "playlists";

/** The popup another device's playlist `changes` show, or null for none. */
export function playlistChangesPopup(changes: readonly ({ name: string } & SavedChangeKind)[]) {
  return savedChangesPopup(changes, () => PLAYLIST_WORDS.Noun, "playlists", PLAYLIST_POPUP_KEY);
}

/** Where the list stands: not read yet, or being read for the first time, read, or its first read failed. */
type PlaylistListState = "loading" | "loaded" | "failed";

/** An action's state for its button: disabled, and why. */
export interface PlaylistAction {
  disabled: boolean;
  reason: string | null;
}

const ENABLED: PlaylistAction = { disabled: false, reason: null };

function disabledFor(reason: string | null): PlaylistAction {
  return reason === null ? ENABLED : { disabled: true, reason };
}

/** Edit Playlist while it's open: what it shows, and what it started with, which Save compares with. */
export interface PlaylistEdit {
  id: string;
  name: string;
  /** The filter preset chosen, or null for Default. */
  filterPresetId: string | null;
  showIn: ShowInChoice;
  /** What the dialog started with, or what its last writes saved. */
  saved: { name: string; filterPresetId: string | null; showIn: ShowInChoice };
  problem: FieldProblem | null;
  flagged: boolean;
}

/** Whether two lists of item ids hold the same items in the same order. */
function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/** How many of the playlist's entries the profile shows copy an earlier one's file, which Remove duplicates removes. */
function duplicateCount(playlist: ApiPlaylist): number {
  return playlist.itemIds.length - new Set(playlist.itemIds).size;
}

/** Whether a playlist holds the same before and after: its entries, those the profile hides included, and its preset. */
function holdsSame(before: ApiPlaylist, after: ApiPlaylist): boolean {
  return sameIds(before.itemIds, after.itemIds) && before.hiddenItemCount === after.hiddenItemCount && before.filterPresetId === after.filterPresetId;
}

/**
 * The queued items for `itemIds`, each id's item at each of its places, as `items`, a read that answers each item once,
 * has them. Items the read left out, as those that left the library, are left out.
 */
export function queuedInOrder(itemIds: readonly string[], items: readonly LibraryProjectionItem[]): QueuedItem[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  return itemIds.flatMap((itemId) => {
    const item = byId.get(itemId);
    return item ? [queuedFromLibrary(item)] : [];
  });
}

/**
 * The saved playlists, kept in the catalog for every device, as the Queue tab's heading and its Playlists subtab show
 * them, as `docs/design.md`'s playlist entries describe. Everything saves at once.
 * - The list is read the first time the Queue tab opens, and from then on again, coalesced, on each playlist event, a
 *   resync, a profile switch, a profile change, a source event, and items leaving the library, which can each change
 *   what the profile shows. Another device's changes pop up, as presets' do.
 * - The loaded playlist is the one the queue was played, loaded, or saved from, kept as the store's
 *   `loadedPlaylistId`, which the heading names, starred while the queue differs from it, and Unsaved while the profile
 *   hides it or before the list has it. Once a read lacks it, as after its delete, nothing is loaded.
 * - Play and Load make the playlist the queue, its first files up to the queue's limit, and apply its filter preset, or
 *   Default while the profile hides that or it's gone, asking first when entries that haven't played and aren't the
 *   loaded playlist unchanged would go.
 * - Discard changes puts the loaded playlist back, and Save playlist opens Save Playlist, as the Queue subtab's bar
 *   holds them.
 * - Saving the queue over a playlist the profile doesn't fully show asks first, since the save drops what it hides, and
 *   so does a row's Remove duplicates, which always asks.
 */
export interface Playlists {
  /** Every playlist, those the profile hides included, as the server last answered them for the active profile. */
  readonly list: ReadonlySignal<readonly ApiPlaylist[]>;
  /**
   * What a list of the playlists says in their place while it can't show them: that the server runs without a library,
   * that the list hasn't been read yet, or that its first read failed. Null once the list has loaded.
   */
  readonly listMessage: ReadonlySignal<string | null>;
  /** The playlists the active profile shows, in order. */
  readonly shown: ReadonlySignal<readonly ApiPlaylist[]>;
  /** The loaded playlist, while the list has it and the profile shows it, or null. */
  readonly loaded: ReadonlySignal<ApiPlaylist | null>;
  /** The queue differs from the loaded playlist, which the heading's star shows. */
  readonly changed: ReadonlySignal<boolean>;
  /** The Queue tab's heading: "Playlist: {name}", starred while the queue differs from it, or "Playlist: Unsaved". */
  readonly heading: ReadonlySignal<string>;
  /** The playlist Choose Playlist shows, or null for none. */
  readonly chosen: ReadonlySignal<string | null>;
  readonly newName: ReadonlySignal<string>;
  readonly newNameProblem: ReadonlySignal<FieldProblem | null>;
  readonly load: ReadonlySignal<PlaylistAction>;
  readonly update: ReadonlySignal<PlaylistAction>;
  readonly add: ReadonlySignal<PlaylistAction>;
  /** The Queue subtab's Discard changes. */
  readonly discardAction: ReadonlySignal<PlaylistAction>;
  /** The Queue subtab's Save playlist. */
  readonly saveAction: ReadonlySignal<PlaylistAction>;
  /** Save Playlist, which Save playlist opens. */
  readonly saving: SavePlaylist;
  /** Edit Playlist, while it's open. */
  readonly edit: ReadonlySignal<PlaylistEdit | null>;
  /** A name typed and not added, or an open Edit Playlist or Save Playlist, which a reload would lose. */
  readonly holdsReload: ReadonlySignal<boolean>;
  /**
   * Asks for the list, as the Queue tab, Add Profile, and Edit Profile open, and as a playlist is loaded: it's read the
   * first time, and again while its first read failed, and from then on events keep it current.
   */
  requestList(): void;
  /** Choose Playlist starts on the loaded playlist again, as the subtab comes into view. */
  startChoiceOver(): void;
  choose(id: string): void;
  typeNewName(text: string): void;
  /** Load playlist: puts the chosen playlist in the queue with nothing playing, ready at its first file, as `play` asks and cuts. */
  loadChosen(): Promise<void>;
  /** Update playlist: saves the queue over the chosen playlist, as `updateFromQueue` does. */
  updateChosen(): Promise<void>;
  /** Create New Playlist From Queue: saves the queue as a new playlist, with the Library's filter preset. */
  addNew(): Promise<void>;
  /** Moves the playlist at `from` among those shown to `to`, and saves the order. */
  move(from: number, to: number): Promise<void>;
  /** Play's and Load's state for the playlist. */
  playAction(id: string): PlaylistAction;
  /** Add to queue's state for the playlist. */
  addToQueueAction(id: string): PlaylistAction;
  /** Plays the playlist as the queue, from its first file, and closes the overlay. */
  play(id: string): Promise<void>;
  /**
   * Discard changes: puts the loaded playlist back as the queue, as the server has it now, up to the queue's limit,
   * keeping the filter as it is. The playing entry plays on in the playlist's place for its item while the playlist holds
   * it; otherwise nothing plays and the queue is not started, as Load leaves it.
   */
  discard(): Promise<void>;
  /** Counts each Discard changes that kept what's playing, so the Queue tab's Auto scroll centers it again where it now sits. */
  readonly discardedAroundPlaying: ReadonlySignal<number>;
  /** Whether the queue is the loaded playlist, unchanged, so replacing or clearing it throws nothing away that isn't saved. */
  queueSaved(): boolean;
  /** Adds the playlist's files at the queue's end, as `QueueAdds.addFiles` adds Library files. */
  addToQueue(id: string): Promise<void>;
  updateFromQueue(id: string): Promise<void>;
  /** A playlist row's menu. */
  menu(id: string): MenuGroups | null;
  openEdit(id: string): void;
  typeEditName(text: string): void;
  chooseEditFilterPreset(id: string | null): void;
  chooseEditShowIn(choice: ShowInChoice): void;
  saveEdit(): Promise<void>;
  cancelEdit(): void;
  deleteEdited(): Promise<void>;
  remove(id: string): Promise<boolean>;
}

export interface PlaylistsOptions {
  store: Pick<
    AppStore,
    | "identity"
    | "activeProfile"
    | "profileHidden"
    | "profiles"
    | "newProfiles"
    | "noLibrary"
    | "queue"
    | "ordinaryEntries"
    | "ordinaryUnplayed"
    | "queueLimit"
    | "queueRoom"
    | "loadedPlaylistId"
    | "replaceAroundPlaying"
    | "shownFilterPresets"
    | "activePresetId"
    | "pickHeaderPreset"
    | "relayStatus"
  >;
  api: Pick<AppApi, "getJson" | "postJson" | "post">;
  connection: Pick<ServerConnection, "on">;
  player: Pick<Player, "playList" | "loadList">;
  /** Add to queue's files join through it, asking first about files already in the queue, and checking its room again. */
  queueAdds: Pick<QueueAdds, "addFiles">;
  dialogs: Pick<Dialogs, "confirm" | "notice">;
  notifications: Pick<Notifications, "notify">;
  panel: Pick<PanelHost, "closeIfOverlay">;
  copyText: CopyText;
  /** Writes a line to `last.log`. */
  relay: (level: string, message: string) => void;
}

export function createPlaylists(options: PlaylistsOptions): Playlists {
  const { store, api, connection, player, queueAdds, dialogs, notifications, panel, copyText } = options;
  const list = signal<readonly ApiPlaylist[]>([]);
  const listState = signal<PlaylistListState>("loading");
  const chosen = signal<string | null>(null);
  const newName = signal("");
  const discardedAroundPlaying = signal(0);
  const editState = signal<Omit<PlaylistEdit, "problem" | "flagged"> | null>(null);
  /**
   * The list has been asked for, as the Queue tab first opens or a playlist is loaded, so events keep it current from
   * then on.
   */
  let wanted = false;
  /** The playlists the playlist events since the last read named, by id, each as the list held it when its first arrived. */
  let records = new Map<string, SavedEventRecord<ApiPlaylist>>();

  const shownIn = (id: string) => showsPlaylist(store.profileHidden.value, id);
  const shown = computed(() => list.value.filter((playlist) => shownIn(playlist.id)));
  /**
   * The ordinary entries' items, which a playlist holds, picks left out, as Picks give way to the user's files says, so a
   * queue holding only picks has nothing to save, as an empty one hasn't.
   */
  const queueIds = computed(() => store.ordinaryEntries.value.map((entry) => entry.item.itemId));
  /**
   * Whether the queue is the playlist's entries the profile shows, as far as the queue's limit lets it hold them, so a
   * playlist played up to the limit counts as unchanged, and the rest stays saved until it's saved over.
   */
  function holdsQueue(playlist: ApiPlaylist): boolean {
    const limit = store.queueLimit.value;
    return sameIds(queueIds.value, playlist.itemIds.length > limit ? playlist.itemIds.slice(0, limit) : playlist.itemIds);
  }
  const loaded = computed(() => {
    const id = store.loadedPlaylistId.value;
    return id === null ? null : (findById(shown.value, id) ?? null);
  });
  const changed = computed(() => {
    const playlist = loaded.value;
    return !!playlist && !holdsQueue(playlist);
  });
  const heading = computed(() => savedHeading(PLAYLIST_WORDS.Noun, describeAnchor(loaded.value?.id ?? null, shown.value, changed.value, UNSAVED_PLAYLIST_NAME)));
  const chosenShown = computed(() => (chosen.value === null ? null : (findById(shown.value, chosen.value) ?? null)));
  const newNameProblem = computed(() => savedNewNameProblem(newName.value, list.value, PLAYLIST_NAME_WORDS, shownIn));

  /** Why the queue can't be saved over `playlist`, or null. */
  function updateReason(playlist: ApiPlaylist): string | null {
    if (queueIds.value.length === 0) {
      return QUEUE_EMPTY;
    }
    return playlist.hiddenItemCount === 0 && holdsQueue(playlist) ? holdsQueueReason(playlist.name) : null;
  }

  function playAction(id: string): PlaylistAction {
    const playlist = findById(shown.value, id);
    return disabledFor(!playlist ? CHOOSE_PLAYLIST_FIRST : playlist.itemIds.length === 0 ? NO_SHOWN_FILES : null);
  }

  function addToQueueAction(id: string): PlaylistAction {
    const playlist = findById(shown.value, id);
    if (!playlist || playlist.itemIds.length === 0) {
      return disabledFor(NO_SHOWN_FILES);
    }
    return disabledFor(roomReason(playlist.itemIds.length, store.queueRoom.value));
  }

  const load = computed(() => playAction(chosenShown.value?.id ?? ""));
  const update = computed(() => {
    const playlist = chosenShown.value;
    return disabledFor(playlist ? updateReason(playlist) : CHOOSE_PLAYLIST_FIRST);
  });
  const add = computed(() => (queueIds.value.length === 0 ? disabledFor(QUEUE_EMPTY) : { disabled: newNameProblem.value !== null, reason: null }));
  const discardAction = computed(() => {
    const playlist = loaded.value;
    return disabledFor(!playlist ? NO_PLAYLIST_LOADED : holdsQueue(playlist) ? QUEUE_UNCHANGED : playlist.itemIds.length === 0 ? NO_SHOWN_FILES : null);
  });
  // Unlike Update, Save playlist has nothing to save while the queue holds the loaded playlist, even one the profile
  // doesn't fully show, since saving it would only drop the files the profile hides.
  const saveAction = computed(() => {
    const playlist = loaded.value;
    return disabledFor(queueIds.value.length === 0 ? QUEUE_EMPTY : playlist && holdsQueue(playlist) ? holdsQueueReason(playlist.name) : null);
  });
  const edit = computed<PlaylistEdit | null>(() => {
    const state = editState.value;
    if (!state) {
      return null;
    }
    const problem = editNameProblem(state.name, list.value, state.id, PLAYLIST_NAME_WORDS, shownIn);
    return { ...state, problem, flagged: isFlagged(problem) };
  });

  const profileId = () => store.activeProfile.peek()?.id ?? null;
  const clientId = () => store.identity.clientId;

  /** Takes a list the server answered, dropping the loaded playlist once the list lacks it, as after its delete. */
  function takeList(playlists: readonly ApiPlaylist[]): void {
    batch(() => {
      list.value = playlists;
      listState.value = "loaded";
      const loadedId = store.loadedPlaylistId.peek();
      if (loadedId !== null && !findById(playlists, loadedId)) {
        store.loadedPlaylistId.value = null;
      }
    });
  }

  /** Takes one playlist a write answered, in its place, or after the others for a new one. */
  function takeOne(playlist: ApiPlaylist): void {
    const current = list.peek();
    list.value = findById(current, playlist.id) ? current.map((each) => (each.id === playlist.id ? playlist : each)) : [...current, playlist];
  }

  /**
   * Reads the list for the active profile, with the events recorded since the last read, and pops up the changes another
   * device made among them. A failure keeps the list as it was and writes a `last.log` line, and the first read's says so
   * in the subtab.
   */
  async function readList(): Promise<void> {
    if (store.noLibrary.peek()) {
      return;
    }
    const recorded = records;
    records = new Map();
    let answer: ApiPlaylist[];
    try {
      const id = profileId();
      answer = await api.getJson("/api/playlists", id === null ? {} : { query: { profileId: id } });
    } catch (error) {
      // A 401 shows only the pairing prompt, which the request has asked for, and sent its line.
      if (!(error instanceof UnauthorizedError)) {
        if (listState.peek() !== "loaded") {
          listState.value = "failed";
        }
        store.relayStatus(`Error loading playlists: ${errorText(error)}`);
      }
      return;
    }
    takeList(answer);
    const changes = savedChanges(recorded, answer, shownIn, holdsSame);
    const popup = playlistChangesPopup(changes);
    if (popup) {
      notifications.notify(popup);
    }
  }

  const reads = createCoalescedRefresh(connection, readList);

  function requestList(): void {
    wanted = true;
    if (listState.peek() !== "loaded") {
      void reads.request();
    }
  }

  /** Reads the list again once it has been asked for. */
  function readAgain(): void {
    if (wanted) {
      void reads.request();
    }
  }

  connection.on("playlistCatalogChanged", (payload) => {
    if (!wanted) {
      return;
    }
    const id = payload.playlistId;
    if (id !== null) {
      const anotherDevice = !payload.clientId || payload.clientId !== clientId();
      recordSavedEvent(records, id, () => findById(list.peek(), id) ?? null, anotherDevice, !shownIn(id));
    }
    // A reorder names no playlist, and needs the read all the same.
    readAgain();
  });
  connection.on("resyncRequired", () => {
    // A resync can't tell which device changed which playlist, so it pops nothing up.
    records = new Map();
    readAgain();
  });
  for (const event of ["serverReady", "profilesChanged", "sourceAdded", "sourceUpdated", "sourceStateChanged", "sourceRemoved", "itemsRemoved"] as const) {
    connection.on(event, readAgain);
  }
  // A loaded playlist needs the list, for the heading's name and star and for whether replacing or clearing the queue
  // asks first, as when a reload brings one back before the Queue tab has opened.
  store.loadedPlaylistId.subscribe((id) => {
    if (id !== null) {
      requestList();
    }
  });
  // A profile switch, or the profile list's first read, changes what the list shows.
  let readFor = store.activeProfile.peek()?.id ?? null;
  store.activeProfile.subscribe((profile) => {
    const id = profile?.id ?? null;
    if (id !== readFor) {
      readFor = id;
      readAgain();
    }
  });

  /** Whether the queue is the loaded playlist, unchanged, so replacing it throws nothing away that isn't saved. */
  function queueSaved(): boolean {
    const playlist = loaded.peek();
    return !!playlist && holdsQueue(playlist);
  }

  /** The playlist's files as queued items, read from the library, or null once a failure shows in its notice. */
  function readItems(playlist: ApiPlaylist, failed: string): Promise<QueuedItem[] | null> {
    return readWithNotice(dialogs, failed, async () => queuedInOrder(playlist.itemIds, await readLibraryItems(api, playlist.itemIds)));
  }

  /** The filter preset `id` as the profile shows it: itself while the profile shows it, or else null, for Default, as for one that's gone. */
  function shownPreset(id: string | null): string | null {
    return id !== null && findById(store.shownFilterPresets.peek(), id) ? id : null;
  }

  /** Applies the playlist's filter preset, as choosing it in the Library does, or Default while the profile hides it or it's gone. */
  function applyFilterPreset(playlist: ApiPlaylist): void {
    store.pickHeaderPreset(shownPreset(playlist.filterPresetId) ?? "");
  }

  /**
   * Reads the playlist's files and, with any, hands `put` its first files, as many as the queue's limit lets it hold, then
   * says how many the limit left out, when `put` takes them and the limit left any out.
   */
  async function putInQueue(playlist: ApiPlaylist, failed: string, put: (kept: QueuedItem[]) => boolean): Promise<void> {
    const items = await readItems(playlist, failed);
    if (!items || items.length === 0) {
      return;
    }
    const limit = store.queueLimit.peek();
    const kept = items.slice(0, limit);
    const count = items.length - kept.length;
    if (put(kept) && count > 0) {
      options.relay("info", `queue=playlist-left-out count=${count} limit=${limit}`);
      notifications.notify({ kind: "actions", text: leftOutText(count, limit), key: ITEMS_POPUP_KEY });
    }
  }

  /**
   * Puts the playlist's files in the queue in place of every entry, as far as the queue's limit lets it hold them, after
   * asking while unplayed entries that aren't the loaded playlist unchanged would go, and applies its filter preset.
   * Play plays its first file and closes the overlay; Load leaves nothing playing and the queue not started, so Play
   * starts its first file, with the overlay still open.
   */
  async function replaceQueueWith(id: string, how: "Play" | "Load"): Promise<void> {
    const playlist = findById(shown.peek(), id);
    if (!playlist || playAction(id).disabled) {
      return;
    }
    const count = store.ordinaryUnplayed.peek();
    if (count > 0 && !queueSaved() && !(await dialogs.confirm({ message: replaceQueueQuestion(count), confirmLabel: how, danger: true }))) {
      return;
    }
    await putInQueue(playlist, how === "Load" ? "Loading playlist failed" : "Playing playlist failed", (kept) => {
      if (how === "Load") {
        player.loadList(kept);
      } else if (!player.playList(kept)) {
        return false;
      }
      store.loadedPlaylistId.value = playlist.id;
      chosen.value = playlist.id;
      applyFilterPreset(playlist);
      if (how === "Play") {
        panel.closeIfOverlay();
      }
      return true;
    });
  }

  function play(id: string): Promise<void> {
    return replaceQueueWith(id, "Play");
  }

  async function discard(): Promise<void> {
    const playlist = loaded.peek();
    if (!playlist || discardAction.peek().disabled) {
      return;
    }
    await putInQueue(playlist, "Discarding changes failed", (kept) => {
      batch(() => {
        if (store.replaceAroundPlaying(kept)) {
          discardedAroundPlaying.value++;
        } else {
          player.loadList(kept);
        }
      });
      return true;
    });
  }

  async function addToQueue(id: string): Promise<void> {
    const playlist = findById(shown.peek(), id);
    if (!playlist || addToQueueAction(id).disabled) {
      return;
    }
    const items = await readItems(playlist, "Adding playlist to the queue failed");
    // The room can change while the read is on its way, which joining checks.
    if (items) {
      await queueAdds.addFiles(items, ADD_TO_QUEUE.place, ADD_TO_QUEUE.done);
    }
  }

  /**
   * Saves `itemIds` as the playlist's entries, in place of every one, those the profile doesn't show included, which the
   * save drops, and `filterPreset` unless null. Answers the playlist saved, or null once the failure, `failed`, shows in
   * its notice.
   */
  function saveEntries(
    playlist: ApiPlaylist,
    itemIds: readonly string[],
    filterPreset: { presetId: string | null } | null,
    failed: string
  ): Promise<ApiPlaylist | null> {
    return readWithNotice(dialogs, failed, () =>
      api.postJson(
        "/api/playlists/{playlistId}/update",
        { itemIds: [...itemIds], ...(filterPreset ? { filterPreset } : {}), profileId: profileId(), clientId: clientId() },
        { params: { playlistId: playlist.id } }
      )
    );
  }

  /**
   * Saves the queue over `playlist`, and `filterPreset` unless null, after asking while the profile doesn't show all its
   * files, since the save drops them, and makes it the loaded playlist. Answers the playlist saved, or null once the
   * question is cancelled or the failure shows in its notice.
   */
  async function saveQueueOver(playlist: ApiPlaylist, filterPreset: { presetId: string | null } | null): Promise<ApiPlaylist | null> {
    if (
      playlist.hiddenItemCount > 0 &&
      !(await dialogs.confirm({ message: dropsHiddenQuestion(playlist.name, playlist.hiddenItemCount), confirmLabel: "Save", danger: true }))
    ) {
      return null;
    }
    const answer = await saveEntries(playlist, queueIds.peek(), filterPreset, "Saving playlist failed");
    if (answer) {
      batch(() => {
        takeOne(answer);
        store.loadedPlaylistId.value = answer.id;
      });
    }
    return answer;
  }

  /**
   * Saves the queue as a new playlist, which becomes the loaded playlist and Choose Playlist's choice. Answers it, or null
   * once the failure shows in its notice.
   */
  async function addFromQueue(name: string, filterPresetId: string | null): Promise<ApiPlaylist | null> {
    const answer = await readWithNotice(dialogs, "Adding playlist failed", () =>
      api.postJson("/api/playlists/add", { name, itemIds: queueIds.peek(), filterPresetId, profileId: profileId(), clientId: clientId() })
    );
    if (answer) {
      batch(() => {
        takeOne(answer);
        store.loadedPlaylistId.value = answer.id;
        chosen.value = answer.id;
      });
    }
    return answer;
  }

  async function updateFromQueue(id: string): Promise<void> {
    const playlist = findById(shown.peek(), id);
    if (playlist && updateReason(playlist) === null) {
      await saveQueueOver(playlist, null);
    }
  }

  /**
   * Remove duplicates: saves the playlist with each copy of a file after its first removed, after asking how many, and,
   * while the profile doesn't show all its files, saying the save drops them. The playlist is read again after the
   * question, since another device can change it meanwhile.
   */
  async function removeDuplicates(id: string): Promise<void> {
    const playlist = findById(shown.peek(), id);
    const count = playlist ? duplicateCount(playlist) : 0;
    if (
      !playlist ||
      count === 0 ||
      !(await dialogs.confirm({
        message: removePlaylistDuplicatesQuestion(playlist.name, count, playlist.hiddenItemCount),
        confirmLabel: "Remove",
        danger: true
      }))
    ) {
      return;
    }
    const current = findById(shown.peek(), id);
    if (!current || duplicateCount(current) === 0) {
      return;
    }
    const answer = await saveEntries(current, [...new Set(current.itemIds)], null, "Removing duplicates failed");
    if (answer) {
      takeOne(answer);
    }
  }

  const saving = createSavePlaylist({
    store,
    shown,
    loaded,
    nameProblem: (name) => savedNewNameProblem(name, list.value, PLAYLIST_NAME_WORDS, shownIn),
    shownPreset,
    add: addFromQueue,
    saveOver: saveQueueOver
  });

  async function remove(id: string): Promise<boolean> {
    const playlist = findById(list.peek(), id);
    if (!playlist || !(await dialogs.confirm({ message: `Delete playlist "${playlist.name}"?`, confirmLabel: "Delete", danger: true }))) {
      return false;
    }
    const deleted = await requestWithNotice(dialogs, "Deleting playlist failed", () =>
      api.post("/api/playlists/{playlistId}/delete", { clientId: clientId() }, { params: { playlistId: id } })
    );
    if (deleted) {
      batch(() => {
        list.value = list.peek().filter((each) => each.id !== id);
        if (store.loadedPlaylistId.peek() === id) {
          store.loadedPlaylistId.value = null;
        }
      });
    }
    return deleted;
  }

  function openEdit(id: string): void {
    const playlist = findById(shown.peek(), id);
    if (!playlist) {
      return;
    }
    // A preset the profile hides, or one that's gone, shows as Default, and stays the playlist's unless changed.
    const filterPresetId = shownPreset(playlist.filterPresetId);
    const showIn = startingShowIn("playlist", { id }, store.profiles.peek() ?? [], store.newProfiles.peek());
    editState.value = { id, name: playlist.name, filterPresetId, showIn, saved: { name: playlist.name, filterPresetId, showIn } };
  }

  /**
   * Saves Edit Playlist's changes, each only when it changed: the name, the filter preset, and then Show in. A failure
   * shows in its notice and keeps the dialog open with what was typed, and what saved before it stays saved.
   */
  async function saveEdit(): Promise<void> {
    const current = edit.peek();
    if (!current || current.problem !== null) {
      return;
    }
    const { id } = current;
    const name = current.name.trim();
    const params = { params: { playlistId: id } };
    const saved = (change: Partial<PlaylistEdit["saved"]>) => {
      const state = editState.peek();
      if (state?.id === id) {
        editState.value = { ...state, saved: { ...state.saved, ...change } };
      }
    };
    if (name !== current.saved.name) {
      const answer = await readWithNotice(dialogs, "Renaming playlist failed", () =>
        api.postJson("/api/playlists/{playlistId}/rename", { name, profileId: profileId(), clientId: clientId() }, params)
      );
      if (!answer) {
        return;
      }
      takeOne(answer);
      saved({ name: answer.name });
    }
    if (current.filterPresetId !== current.saved.filterPresetId) {
      const answer = await readWithNotice(dialogs, "Saving playlist failed", () =>
        api.postJson(
          "/api/playlists/{playlistId}/update",
          { filterPreset: { presetId: current.filterPresetId }, profileId: profileId(), clientId: clientId() },
          params
        )
      );
      if (!answer) {
        return;
      }
      takeOne(answer);
      saved({ filterPresetId: current.filterPresetId });
    }
    if (!sameShowIn(current.showIn, current.saved.showIn)) {
      const body = { changes: [visibilityChange("playlist", id, current.showIn)], clientId: clientId() };
      if (!(await requestWithNotice(dialogs, "Saving playlist failed", () => api.post("/api/profiles/visibility", body)))) {
        return;
      }
    }
    if (editState.peek()?.id === id) {
      editState.value = null;
    }
  }

  function updateEdit(change: Partial<Omit<PlaylistEdit, "problem" | "flagged">>): void {
    const state = editState.peek();
    if (state) {
      editState.value = { ...state, ...change };
    }
  }

  return {
    list,
    listMessage: computed(() => {
      const state = listState.value;
      return store.noLibrary.value ? NO_LIBRARY_TEXT : state === "loaded" ? null : state === "loading" ? LIST_LOADING_TEXT : PLAYLISTS_LOAD_FAILED;
    }),
    shown,
    loaded,
    changed,
    heading,
    chosen: computed(() => chosenShown.value?.id ?? null),
    newName,
    newNameProblem,
    load,
    update,
    add,
    discardAction,
    saveAction,
    saving,
    edit,
    holdsReload: computed(() => newName.value.trim() !== "" || editState.value !== null || saving.holdsReload.value),

    requestList,

    startChoiceOver() {
      chosen.value = store.loadedPlaylistId.peek();
    },

    choose(id) {
      chosen.value = id || null;
    },

    typeNewName(text) {
      newName.value = text;
    },

    async loadChosen() {
      const id = chosenShown.peek()?.id;
      if (id !== undefined) {
        await replaceQueueWith(id, "Load");
      }
    },

    async updateChosen() {
      const id = chosenShown.peek()?.id;
      if (id !== undefined) {
        await updateFromQueue(id);
      }
    },

    async addNew() {
      if (!add.peek().disabled && (await addFromQueue(newName.peek().trim(), shownPreset(store.activePresetId.peek())))) {
        newName.value = "";
      }
    },

    async move(from, to) {
      const ids = list.peek().map((playlist) => playlist.id);
      const order = moveInFullOrder(ids, shown.peek().map((playlist) => playlist.id), from, to);
      if (sameIds(order, ids)) {
        return;
      }
      const before = list.peek();
      const byId = new Map(before.map((playlist) => [playlist.id, playlist]));
      list.value = order.map((id) => byId.get(id)!);
      const saved = await requestWithNotice(dialogs, "Saving the playlists' order failed", () =>
        api.post("/api/playlists/reorder", { playlistIds: order, clientId: clientId() })
      );
      if (!saved) {
        // The list as the server has it, as when another device added or deleted one meanwhile.
        void reads.request();
      }
    },

    playAction,
    addToQueueAction,
    play,
    discard,
    discardedAroundPlaying,
    queueSaved,
    addToQueue,
    updateFromQueue,

    menu(id) {
      const playlist = findById(shown.peek(), id);
      if (!playlist) {
        return null;
      }
      const playing = playAction(id);
      const adding = addToQueueAction(id);
      const reason = updateReason(playlist);
      const holdsQueue = reason !== null && reason !== QUEUE_EMPTY;
      return [
        [
          { label: "Play", icon: "play_arrow", onPick: () => void play(id), disabledReason: playing.reason },
          { label: "Add to queue", icon: "add_to_queue", onPick: () => void addToQueue(id), disabledReason: adding.reason }
        ],
        [
          // Left out while the playlist already holds the queue, as a preset row's Update from filter is.
          ...(holdsQueue ? [] : [{ label: "Update from queue", icon: "save", onPick: () => void updateFromQueue(id), disabledReason: reason }]),
          // Left out while the files the profile shows hold none twice, so its absence says there are none.
          ...(duplicateCount(playlist) > 0 ? [{ ...REMOVE_DUPLICATES, onPick: () => void removeDuplicates(id) }] : [])
        ],
        [{ label: "Edit…", icon: "edit_note", onPick: () => openEdit(id) }],
        [copyNameItem(copyText, playlist.name)],
        [{ label: "Delete…", icon: "delete", danger: true, onPick: () => void remove(id) }]
      ];
    },

    openEdit,

    typeEditName(text) {
      updateEdit({ name: text });
    },

    chooseEditFilterPreset(id) {
      updateEdit({ filterPresetId: id });
    },

    chooseEditShowIn(choice) {
      updateEdit({ showIn: choice });
    },

    saveEdit,

    cancelEdit() {
      editState.value = null;
    },

    async deleteEdited() {
      const id = editState.peek()?.id;
      if (id !== undefined && (await remove(id)) && editState.peek()?.id === id) {
        editState.value = null;
      }
    },

    remove
  };
}

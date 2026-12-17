import { batch, computed, effect, signal, type ReadonlySignal } from "@preact/signals";
import { noticeRequestFailure, refusalError } from "../api/serverRequest";
import { DISCARD_CHANGES, type Dialogs } from "../dialogs/dialogs";
import type { Notifications } from "../notifications/notifications";
import type { PanelHost } from "../panel/panelHost";
import type { Player } from "../playback/player";
import type { StageFullscreen } from "../playback/stageFullscreen";
import type { Playlists } from "../playlists/playlists";
import type { QueueTab } from "../queue/queueTab";
import type { AppApi } from "../state/appApi";
import type { AppStore } from "../state/appStore";
import type { SourceList } from "../state/sourceList";
import type { TagCatalog } from "../tags/tagCatalog";
import type { components } from "../types/openapi.generated";
import { copyNameItem, type CopyText } from "../ui/copyText";
import type { MenuGroups } from "../ui/menuModel";
import { loadedOrNotice, type ProfileLoader } from "./profileLoader";
import { DEFAULT_PROFILE_KEPT_REASON, type Profile } from "./profileModel";

type Schemas = components["schemas"];

/** The dialog showing: Add Profile, or Edit Profile for the profile with `id`. */
export type ProfileDialogTarget = { kind: "add" } | { kind: "edit"; id: string };

/** What Add Profile and Edit Profile save. The default profile's saves only its name and color. */
export interface ProfileFields {
  name: string;
  color: string;
  followsAllSources: boolean;
  /** The chosen sources, read while it doesn't follow all sources. */
  sourceIds: string[];
  /**
   * What the profile hides by each one's own visibility, as its Tags, Presets, and Playlists tabs leave unchecked, or
   * null to keep what it hides, or for a new profile what new profiles hide, as while the tags, presets, or playlists
   * couldn't load.
   */
  hidden: { tagIds: string[]; categoryIds: string[] } | null;
  hiddenPresetIds: string[] | null;
  hiddenPlaylistIds: string[] | null;
}

/** Why a tab's Apply and Discard changes, and the picker's profiles, are disabled while a tab's Apply is saving. */
export const APPLYING_REASON = "Saving changes…";

/** Why a tab's Apply is disabled while a profile switch waits for the new profile's values. */
export const SWITCHING_REASON = "Switching profile…";

/**
 * The profiles the header's button and picker show and switch between, and Add Profile and Edit Profile, which write
 * them on the server. Each device has its own active profile, which the store keeps.
 */
export interface Profiles {
  /** The picker under the header's profile button is open. */
  readonly pickerOpen: ReadonlySignal<boolean>;
  togglePicker(): void;
  closePicker(): void;
  /** Add Profile or Edit Profile, while one shows. The picker stays open under it. */
  readonly dialog: ReadonlySignal<ProfileDialogTarget | null>;
  openAdd(): void;
  openEdit(id: string): void;
  closeDialog(): void;
  /** The dialog's save is waiting for the server, which keeps its Save from sending again. */
  readonly saving: ReadonlySignal<boolean>;
  /**
   * Makes the profile with `id` the active one, closing the picker first, and ends playback and empties the queue as it
   * does, as Stop and then Clear queue do, leaving no playlist loaded. While any tab holds unsaved changes, it asks
   * "Discard changes?" first, then Clear queue's question while it asks, and Cancel leaves everything as it was. So
   * does a read of the profile's values that fails, which a notice says. Another choice drops one still waiting at once,
   * before asking anything.
   */
  switchTo(id: string): Promise<void>;
  /** Why the picker's profiles are disabled, or null while one can be chosen. */
  readonly switchBlock: ReadonlySignal<string | null>;
  /**
   * Saves the dialog's profile: adds it after the others, without switching to it, or changes the one being edited.
   * Once the server takes it, the dialog closes and a popup says so; a refusal shows in a notice, with the server's
   * reason, and the dialog stays open. Says whether it saved.
   */
  save(target: ProfileDialogTarget, fields: ProfileFields): Promise<boolean>;
  /**
   * Asks, then deletes the profile with `id`, which can't be the default one. Deleting the active profile moves this
   * device to the default profile. Says whether it deleted.
   */
  confirmDelete(id: string): Promise<boolean>;
  /** A picker row's menu: Edit…, Copy name, and Delete…, which the default profile has disabled, saying why. */
  rowGroups(profile: Profile): MenuGroups;
}

export interface ProfilesOptions {
  store: AppStore;
  api: AppApi;
  /** Loads the profiles, and moves the page between them. */
  loader: Pick<ProfileLoader, "switchTo" | "stay" | "takeList">;
  /** The player, whose Clear queue a switch empties the queue with. */
  player: Pick<Player, "clearQueue">;
  /** Clear queue's question, which a switch asks, since it empties the queue. */
  queue: Pick<QueueTab, "confirmClear">;
  dialogs: Pick<Dialogs, "confirm" | "notice">;
  notifications: Pick<Notifications, "notify">;
  panel: Pick<PanelHost, "coversPlayer" | "shortScreen">;
  fullscreen: Pick<StageFullscreen, "active">;
  /** Whether any tab holds unsaved changes, which a switch would discard. */
  unsaved: ReadonlySignal<boolean>;
  /** Whether any tab's Apply is saving, which a switch would leave half done. */
  applying: ReadonlySignal<boolean>;
  /** The source list, which Add Profile and Edit Profile's Sources list. */
  sources: SourceList;
  /** The tag catalog, whose categories and tags Add Profile and Edit Profile's Tags list. */
  tagCatalog: Pick<TagCatalog, "ensureLoaded">;
  /** The playlists, which Add Profile and Edit Profile's Playlists list. */
  playlists: Pick<Playlists, "requestList">;
  copyText: CopyText;
}

export function createProfiles(options: ProfilesOptions): Profiles {
  const { store, api, loader, player, queue, dialogs, notifications, panel, fullscreen, unsaved, applying, sources, tagCatalog, copyText } = options;
  const pickerOpen = signal(false);
  const dialog = signal<ProfileDialogTarget | null>(null);
  const saving = signal(false);

  /** Every profile as the list has them now. */
  function current(): Profile[] {
    return store.profiles.peek() ?? [];
  }

  // Edit Profile closes once its profile leaves the list, as after another device deletes it.
  effect(() => {
    const editing = dialog.value;
    const list = store.profiles.value;
    if (editing?.kind === "edit" && list && !list.some((profile) => profile.id === editing.id)) {
      dialog.value = null;
    }
  });

  // The picker hides with the header, in fullscreen and on a phone on its side, and closes as the panel opens over
  // the screen.
  effect(() => {
    const coversScreen = panel.coversPlayer.value;
    const headerHidden = fullscreen.active.value || (panel.shortScreen.value && !store.pairingRequired.value);
    if (coversScreen || headerHidden) {
      pickerOpen.value = false;
    }
  });

  async function confirmDelete(id: string): Promise<boolean> {
    const profile = current().find((candidate) => candidate.id === id);
    if (!profile || profile.isDefault) {
      return false;
    }
    if (!(await dialogs.confirm({ message: `Delete profile "${profile.name}"?`, confirmLabel: "Delete", danger: true }))) {
      return false;
    }
    try {
      const response = await api.post("/api/profiles/{profileId}/delete", { clientId: store.identity.clientId } satisfies Schemas["DeleteProfileRequest"], {
        params: { profileId: id }
      });
      if (!response.ok) {
        throw await refusalError(response);
      }
    } catch (error) {
      noticeRequestFailure(dialogs, "Deleting the profile failed", error);
      return false;
    }
    // This device's own delete moves it on without the other device's popup.
    loader.takeList(
      current().filter((candidate) => candidate.id !== id),
      store.identity.clientId
    );
    notifications.notify({ kind: "actions", text: `Profile "${profile.name}" deleted.`, key: "profile", logText: "Profile deleted." });
    return true;
  }

  /**
   * Loads every source for the Sources tab, those turned off on the server too, which can be chosen. The store keeps
   * them, for the Filter tab and the Filters line too. A failure shows in a notice, and the tab lists what it had.
   */
  async function loadSources(): Promise<void> {
    try {
      await sources.load();
    } catch (error) {
      noticeRequestFailure(dialogs, "Loading the sources failed", error);
    }
  }

  /**
   * Loads the tag catalog for the Tags tab when it hasn't loaded. The store keeps it, for the tabs that show tags too. A
   * failure shows in a notice, and the tab lists no tags, which Save then leaves as they were.
   */
  async function loadTags(): Promise<void> {
    try {
      await tagCatalog.ensureLoaded();
    } catch (error) {
      noticeRequestFailure(dialogs, "Loading the tags failed", error);
    }
  }

  /** Loads what Add Profile and Edit Profile list besides the presets, which the page already holds. */
  function loadLists(): void {
    void loadSources();
    void loadTags();
    options.playlists.requestList();
  }

  /** Ends playback and empties the queue, as Clear queue does, leaving no playlist loaded. */
  function emptyQueue(): void {
    batch(() => {
      player.clearQueue();
      store.loadedPlaylistId.value = null;
    });
  }

  const profilesApi: Profiles = {
    pickerOpen,
    togglePicker() {
      pickerOpen.value = !pickerOpen.peek() && store.profiles.peek() !== null;
    },
    closePicker() {
      pickerOpen.value = false;
    },
    dialog,
    openAdd() {
      dialog.value = { kind: "add" };
      loadLists();
    },
    openEdit(id) {
      const profile = current().find((candidate) => candidate.id === id);
      if (profile) {
        dialog.value = { kind: "edit", id };
        if (!profile.isDefault) {
          loadLists();
        }
      }
    },
    closeDialog() {
      dialog.value = null;
    },
    saving,
    switchBlock: computed(() => (applying.value ? APPLYING_REASON : null)),

    async switchTo(id) {
      pickerOpen.value = false;
      // A switch still waiting gives way to this choice at once, so Cancel on a question below leaves the page where it is.
      loader.stay();
      if (id === store.activeProfileId.peek()) {
        return;
      }
      if (unsaved.peek() && !(await dialogs.confirm(DISCARD_CHANGES))) {
        return;
      }
      if (!(await queue.confirmClear())) {
        return;
      }
      // Another device can delete it while a question shows.
      if (!current().some((profile) => profile.id === id)) {
        return;
      }
      // A profile mostly shows other files, so what plays and the queue go with the one left. A switch that fails, or
      // that a later choice drops, leaves them.
      loadedOrNotice(dialogs, await loader.switchTo(id, emptyQueue));
    },

    async save(target, fields) {
      if (saving.peek()) {
        return false;
      }
      const adding = target.kind === "add";
      const own = target.kind === "edit" ? current().find((profile) => profile.id === target.id) : undefined;
      if (!adding && !own) {
        return false;
      }
      const sources = { followsAllSources: fields.followsAllSources, sourceIds: fields.followsAllSources ? null : fields.sourceIds };
      // A list left out keeps what the profile hides of that kind, or for a new profile what new profiles hide.
      const hidden = {
        ...(fields.hidden ? { hiddenTagIds: fields.hidden.tagIds, hiddenCategoryIds: fields.hidden.categoryIds } : {}),
        ...(fields.hiddenPresetIds ? { hiddenPresetIds: fields.hiddenPresetIds } : {}),
        ...(fields.hiddenPlaylistIds ? { hiddenPlaylistIds: fields.hiddenPlaylistIds } : {})
      };
      saving.value = true;
      let saved: Profile;
      try {
        saved = adding
          ? await api.postJson("/api/profiles/add", {
              name: fields.name,
              color: fields.color,
              ...sources,
              ...hidden,
              clientId: store.identity.clientId
            } satisfies Schemas["AddProfileRequest"])
          : await api.postJson(
              "/api/profiles/{profileId}/update",
              {
                name: fields.name,
                color: fields.color,
                // The default profile always shows every source, tag, preset, and playlist.
                ...(own!.isDefault ? {} : { ...sources, ...hidden }),
                clientId: store.identity.clientId
              } satisfies Schemas["UpdateProfileRequest"],
              { params: { profileId: own!.id } }
            );
      } catch (error) {
        noticeRequestFailure(dialogs, adding ? "Adding the profile failed" : "Saving the profile failed", error);
        return false;
      } finally {
        saving.value = false;
      }
      // The answer shows at once, even while the event stream is down; `profilesChanged` brings the same list.
      store.takeSavedProfile(saved);
      dialog.value = null;
      notifications.notify({
        kind: "actions",
        text: `Profile "${saved.name}" ${adding ? "added" : "saved"}.`,
        key: "profile",
        logText: adding ? "Profile added." : "Profile saved."
      });
      return true;
    },

    confirmDelete,

    rowGroups(profile) {
      return [
        [
          { label: "Edit…", icon: "edit_note", onPick: () => profilesApi.openEdit(profile.id) }
        ],
        [copyNameItem(copyText, profile.name)],
        [
          {
            label: "Delete…",
            icon: "delete",
            danger: true,
            disabledReason: profile.isDefault ? DEFAULT_PROFILE_KEPT_REASON : null,
            onPick: () => void confirmDelete(profile.id)
          }
        ]
      ];
    }
  };
  return profilesApi;
}

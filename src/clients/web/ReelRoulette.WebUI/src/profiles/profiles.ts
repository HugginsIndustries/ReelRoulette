import { effect, signal, type ReadonlySignal } from "@preact/signals";
import { errorText, noticeRequestFailure, refusalError, UnauthorizedError } from "../api/serverRequest";
import { DISCARD_CHANGES, type Dialogs } from "../dialogs/dialogs";
import type { Notifications } from "../notifications/notifications";
import type { PanelHost } from "../panel/panelHost";
import type { StageFullscreen } from "../playback/stageFullscreen";
import type { AppApi } from "../state/appApi";
import type { AppStore } from "../state/appStore";
import type { ServerConnection } from "../state/serverConnection";
import type { SourceList } from "../state/sourceList";
import type { TagCatalog } from "../tags/tagCatalog";
import type { components } from "../types/openapi.generated";
import type { MenuGroups } from "../ui/menuModel";
import { DEFAULT_PROFILE_KEPT_REASON, defaultProfileOf, type Profile, type ProfileListResponse } from "./profileModel";
import type { NewProfiles, VisibilityKind } from "./profileVisibility";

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
   * What the profile hides by each one's own visibility, as its Tags and Presets tabs leave unchecked, or null to keep
   * what it hides, or for a new profile what new profiles hide, as while the tags or presets couldn't load.
   */
  hidden: { tags: string[]; categoryIds: string[] } | null;
  hiddenPresetIds: string[] | null;
}

/** The creation question's answer: the profile "Only this profile" names, or null for "All profiles". */
export interface CreationChoice {
  onlyProfileId: string | null;
}

/** The creation question's buttons. */
export const ONLY_THIS_PROFILE = "Only this profile";
export const ALL_PROFILES = "All profiles";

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
   * Makes the profile with `id` the active one, closing the picker first. While the Filter or Tags tab holds unsaved
   * changes, it asks "Discard changes?" first, and Cancel leaves everything as it was.
   */
  switchTo(id: string): Promise<void>;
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
  /** A picker row's menu: Edit…, then Delete…, which the default profile has disabled, saying why. */
  rowGroups(profile: Profile): MenuGroups;
}

/**
 * The creation question, once a second profile exists: which profiles show the new tag, category, or preset `name`.
 * "Only this profile" names the active profile, the default one included, which then keeps it out of the others, and
 * "All profiles" shows it in every profile. With one profile it answers "All profiles" without asking. Null when
 * Escape or a press outside cancels the creation.
 */
export async function askWhichProfiles(
  store: Pick<AppStore, "profiles" | "activeProfile">,
  dialogs: Pick<Dialogs, "choose">,
  kind: VisibilityKind,
  name: string
): Promise<CreationChoice | null> {
  if ((store.profiles.peek()?.length ?? 0) < 2) {
    return { onlyProfileId: null };
  }
  const answer = await dialogs.choose({ message: `Which profiles show the new ${kind} "${name}"?`, choices: [ONLY_THIS_PROFILE, ALL_PROFILES] });
  if (answer === null) {
    return null;
  }
  return { onlyProfileId: answer === ONLY_THIS_PROFILE ? (store.activeProfile.peek()?.id ?? null) : null };
}

export interface ProfilesOptions {
  store: AppStore;
  api: AppApi;
  connection: ServerConnection;
  dialogs: Pick<Dialogs, "confirm" | "notice">;
  notifications: Pick<Notifications, "notify">;
  panel: Pick<PanelHost, "isOpen" | "mode" | "shortScreen">;
  fullscreen: Pick<StageFullscreen, "active">;
  /** Whether the Filter or Tags tab holds unsaved changes, which a switch would discard. */
  unsaved: ReadonlySignal<{ filter: boolean; tags: boolean }>;
  /** The source list, which Add Profile and Edit Profile's Sources list. */
  sources: SourceList;
  /** The tag catalog, whose categories and tags Add Profile and Edit Profile's Tags list. */
  tagCatalog: Pick<TagCatalog, "ensureLoaded">;
}

export function createProfiles(options: ProfilesOptions): Profiles {
  const { store, api, connection, dialogs, notifications, panel, fullscreen, unsaved, sources, tagCatalog } = options;
  const pickerOpen = signal(false);
  const dialog = signal<ProfileDialogTarget | null>(null);
  const saving = signal(false);

  /** Every profile as the list has them now. */
  function current(): Profile[] {
    return store.profiles.peek() ?? [];
  }

  /** The device moves to the profile with `id`, the Filter and Tags tabs dropping their unsaved changes. */
  function enter(id: string, logText: string): void {
    store.enterProfile(id);
    void api.relayLog("info", logText);
  }

  /**
   * Takes a list from the server: a load or `profilesChanged`, with what new profiles hide and the client that made the
   * change, or the list left after this device's delete. A list that lacks the active profile moves the device to the
   * default profile, saying so unless this device deleted it.
   */
  function take(list: Profile[], clientId: string | null, newProfiles?: NewProfiles): void {
    const activeId = store.activeProfileId.peek();
    const name = store.activeProfileName.peek();
    const gone = activeId !== null && !list.some((profile) => profile.id === activeId);
    store.takeProfiles(list, newProfiles);
    const fallback = defaultProfileOf(list);
    if (!gone || !fallback) {
      return;
    }
    if (clientId !== store.identity.clientId) {
      // The log leaves the profiles' names out.
      notifications.notify({
        kind: "devices",
        text: `Your profile "${name}" was deleted on another device. This device now shows "${fallback.name}".`,
        key: "profile-deleted",
        logText: "Your profile was deleted on another device. This device now shows the default profile."
      });
    }
    enter(fallback.id, "profile=fallback-deleted");
  }

  /** Loads the profile list, as the server becomes ready and after a resync. A failure is logged and changes nothing. */
  async function load(): Promise<void> {
    if (store.heldBack.peek()) {
      return;
    }
    const taken = store.profileListsTaken();
    try {
      const answer = (await api.getJson("/api/profiles")) as ProfileListResponse | null;
      if (store.profileListsTaken() === taken && Array.isArray(answer?.profiles)) {
        take(answer.profiles, null, answer.newProfiles ?? undefined);
      }
    } catch (error) {
      // A 401 shows only the pairing prompt, and pairing loads them again once the server is ready.
      if (error instanceof UnauthorizedError) {
        return;
      }
      // The device's memory of each profile's filter is written all the same, under the profile it already has.
      store.profilesSettled.value = true;
      void api.relayLog("warn", `profiles=load-failed reason=${errorText(error)}`);
    }
  }

  connection.on("serverReady", () => void load());
  connection.on("resyncRequired", () => void load());
  connection.on("profilesChanged", (payload) => {
    if (Array.isArray(payload?.profiles)) {
      take(payload.profiles, payload.clientId ?? null, payload.newProfiles ?? undefined);
    }
  });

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
    const coversScreen = panel.isOpen.value && panel.mode.value === "overlay";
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
      const response = await api.post(`/api/profiles/${encodeURIComponent(id)}/delete`, { clientId: store.identity.clientId } satisfies Schemas["DeleteProfileRequest"]);
      if (!response.ok) {
        throw await refusalError(response);
      }
    } catch (error) {
      noticeRequestFailure(dialogs, "Deleting the profile failed", error);
      return false;
    }
    // This device's own delete moves it on without the other device's popup.
    take(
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

    async switchTo(id) {
      pickerOpen.value = false;
      if (id === store.activeProfileId.peek()) {
        return;
      }
      const held = unsaved.peek();
      if ((held.filter || held.tags) && !(await dialogs.confirm(DISCARD_CHANGES))) {
        return;
      }
      // Another device can delete it while the question shows.
      if (current().some((profile) => profile.id === id)) {
        enter(id, "profile=switched");
      }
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
        ...(fields.hidden ? { hiddenTags: fields.hidden.tags, hiddenCategoryIds: fields.hidden.categoryIds } : {}),
        ...(fields.hiddenPresetIds ? { hiddenPresetIds: fields.hiddenPresetIds } : {})
      };
      saving.value = true;
      let saved: Profile;
      try {
        saved = adding
          ? ((await api.postJson("/api/profiles/create", {
              name: fields.name,
              color: fields.color,
              ...sources,
              ...hidden,
              clientId: store.identity.clientId
            } satisfies Schemas["CreateProfileRequest"])) as Profile)
          : ((await api.postJson(`/api/profiles/${encodeURIComponent(own!.id)}/update`, {
              name: fields.name,
              color: fields.color,
              // The default profile always shows every source, tag, and preset.
              ...(own!.isDefault ? {} : { ...sources, ...hidden }),
              clientId: store.identity.clientId
            } satisfies Schemas["UpdateProfileRequest"])) as Profile);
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
          { label: "Edit…", icon: "edit_note", onPick: () => profilesApi.openEdit(profile.id) },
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

import {
  errorText,
  HttpStatusError,
  noAnswerFailure,
  PLAYBACK_REQUEST_TIMEOUT_MS,
  requestFailure,
  UnauthorizedError,
  withTimeout,
  type RequestFailure
} from "../api/serverRequest";
import type { Dialogs } from "../dialogs/dialogs";
import type { Notifications } from "../notifications/notifications";
import type { AppApi } from "../state/appApi";
import type { AppStore } from "../state/appStore";
import type { ProfileSaves } from "../state/profileSaves";
import type { ServerConnection } from "../state/serverConnection";
import { defaultProfileOf, type Profile, type ProfileListResponse, type ProfileState } from "./profileModel";
import type { NewProfiles } from "./profileVisibility";

/**
 * Whether the page holds the profile's values. When they couldn't be read, `failure` words why, or is null for a 401,
 * whose pairing prompt is the only thing to show.
 */
export type ProfileLoad = { loaded: true } | { loaded: false; failure: RequestFailure | null };

/** Says whether the values loaded, showing why they didn't in `dialogs`' notice, except for a 401. */
export function loadedOrNotice(dialogs: Pick<Dialogs, "notice">, load: ProfileLoad): boolean {
  if (!load.loaded && load.failure) {
    void dialogs.notice(load.failure.text, load.failure.logText);
  }
  return load.loaded;
}

/**
 * Loads the profile list, and the values the active profile keeps, which the page reads only as it loads, as it
 * switches profile, and after a read that failed. Nothing that uses them, such as a play, starts before they're read.
 */
export interface ProfileLoader {
  /**
   * Loads the active profile's values while the page doesn't hold them, joining a load under way. Each play waits for
   * it, so none goes out on values the page doesn't have, and one that can't have them doesn't start.
   */
  ensureLoaded(): Promise<ProfileLoad>;
  /** A tab that shows the profile's values opened, which tries a failed load again while the server can answer. */
  retry(): void;
  /**
   * Reads the values of the profile with `id`, then makes it the active one, all at once. A failure leaves the page on
   * the profile it's on. A later call, or `stay`, drops one still waiting.
   */
  switchTo(id: string): Promise<ProfileLoad>;
  /** Drops a switch still waiting, as choosing the active profile does. */
  stay(): void;
  /**
   * Takes a list from the server: a load or `profilesChanged`, with what new profiles hide and the client that made the
   * change, or the list left after this device's delete. A list that lacks the active profile moves the device to the
   * default profile, saying so unless this device deleted it: it shows as the default profile at once, and its values
   * load.
   */
  takeList(list: Profile[], clientId: string | null, newProfiles?: NewProfiles): void;
}

export interface ProfileLoaderOptions {
  store: AppStore;
  api: Pick<AppApi, "getJson" | "relayLog">;
  connection: Pick<ServerConnection, "on">;
  notifications: Pick<Notifications, "notify">;
  saves: Pick<ProfileSaves, "settled">;
}

export function createProfileLoader(options: ProfileLoaderOptions): ProfileLoader {
  const { store, api, connection, notifications, saves } = options;
  let loading: Promise<ProfileLoad> | null = null;
  /** Counts the switches asked for, so one that another overtook is dropped. */
  let switches = 0;

  /** The switch asked for last is done, or dropped. */
  function endSwitch(): void {
    store.switchingProfile.value = false;
    store.loading.release("profile");
  }

  /** Reads what the profile with `id` keeps, once this page's changes to it have been sent. */
  async function readState(id: string, signal: AbortSignal): Promise<ProfileState> {
    await saves.settled();
    return (await api.getJson(`/api/profiles/${encodeURIComponent(id)}/state`, { signal })) as ProfileState;
  }

  function enter(id: string, state: ProfileState, logText: string | null): void {
    store.enterProfile(id, state);
    if (logText !== null) {
      void api.relayLog("info", logText);
    }
  }

  function takeList(list: Profile[], clientId: string | null, newProfiles?: NewProfiles): void {
    const held = store.profileReady.peek();
    const name = store.activeProfileName.peek();
    // Once a list lacked the active profile, this is the default one, which every list has, so it's said once.
    const before = expectedActive();
    const gone = before !== null && !list.some((profile) => profile.id === before);
    store.takeProfiles(list, newProfiles);
    const fallback = defaultProfileOf(list);
    if (gone && fallback && clientId !== store.identity.clientId) {
      // The log leaves the profiles' names out.
      notifications.notify({
        kind: "devices",
        text: `Your profile "${name}" was deleted on another device. This device now shows "${fallback.name}".`,
        key: "profile-deleted",
        logText: "Your profile was deleted on another device. This device now shows the default profile."
      });
    }
    // Only a page that held the profile's values: otherwise a load of the active profile is under way, or failed.
    if (held) {
      void ensureLoaded();
    }
  }

  /**
   * The profile the page should hold, as far as it knows: the active one, or the default one once a list lacks the
   * active one. Null for the default one before a list gives its id.
   */
  function expectedActive(): string | null {
    const id = store.activeProfileId.peek();
    const list = store.profiles.peek();
    return list === null || list.some((profile) => profile.id === id) ? id : (defaultProfileOf(list)?.id ?? null);
  }

  async function loadList(signal?: AbortSignal): Promise<void> {
    const taken = store.profileListsTaken();
    const answer = (await api.getJson("/api/profiles", { signal })) as ProfileListResponse | null;
    // A newer list, such as a write's, can overtake it.
    if (store.profileListsTaken() === taken && Array.isArray(answer?.profiles)) {
      takeList(answer.profiles, null, answer.newProfiles ?? undefined);
    }
  }

  /**
   * Reads what the active profile keeps, with the list when none has loaded, both at once. A device without an active
   * profile, or whose active profile turns out to be gone, then reads the default profile's.
   */
  async function loadActive(signal: AbortSignal): Promise<void> {
    const listed = store.profiles.peek() !== null;
    const id = expectedActive();
    const [state] = await Promise.all([id === null ? null : readState(id, signal).catch(nullWhenGone), listed ? null : loadList(signal)]);
    if (listed && state === null) {
      // The list still has a profile that is gone, as one whose deletion this page missed.
      await loadList(signal);
    }
    // A switch can have moved the page on, here and after the next read.
    if (store.profileReady.peek()) {
      return;
    }
    const active = expectedActive();
    if (active === null) {
      throw new Error("The server listed no profiles.");
    }
    const own = state && active === id ? state : await readState(active, signal);
    if (!store.profileReady.peek()) {
      enter(active, own, active === store.activeProfileId.peek() ? null : "profile=fallback-deleted");
    }
  }

  /** A profile the server no longer has reads as null, so the device can move on. */
  function nullWhenGone(error: unknown): null {
    if (error instanceof HttpStatusError && error.status === 404) {
      return null;
    }
    throw error;
  }

  /** Runs a read with a play's time limit, with `failed` naming it in what it says of a failure. */
  async function attempt(failed: string, read: (signal: AbortSignal) => Promise<void>): Promise<ProfileLoad> {
    const outcome = await withTimeout(read, PLAYBACK_REQUEST_TIMEOUT_MS);
    switch (outcome.kind) {
      case "answered":
        return { loaded: true };
      case "timedOut":
        return { loaded: false, failure: noAnswerFailure(failed, PLAYBACK_REQUEST_TIMEOUT_MS) };
      case "failed":
        // Pairing loads them again once the server is ready.
        return { loaded: false, failure: outcome.error instanceof UnauthorizedError ? null : requestFailure(failed, outcome.error) };
    }
  }

  async function load(): Promise<ProfileLoad> {
    const result = await attempt("Profile load failed", loadActive);
    // Whether it loaded them or a switch moved the page on meanwhile.
    if (store.profileReady.peek()) {
      return { loaded: true };
    }
    if (!result.loaded && result.failure) {
      store.profileFailure.value = result.failure.text;
      store.relayStatus(result.failure.logText);
    }
    return result;
  }

  function ensureLoaded(): Promise<ProfileLoad> {
    if (store.profileReady.peek()) {
      return Promise.resolve({ loaded: true });
    }
    loading ??= load().finally(() => {
      loading = null;
    });
    return loading;
  }

  function retry(): void {
    if (!store.noLibrary.peek() && !store.pairingRequired.peek()) {
      void ensureLoaded();
    }
  }

  /** Loads what may have changed: the list, and the active profile's values only while the page doesn't hold them. */
  function refresh(): void {
    if (store.noLibrary.peek()) {
      return;
    }
    if (store.profiles.peek() !== null) {
      loadList().catch((error: unknown) => {
        // A 401 shows only the pairing prompt, and pairing loads them again once the server is ready.
        if (!(error instanceof UnauthorizedError)) {
          void api.relayLog("warn", `profiles=load-failed reason=${errorText(error)}`);
        }
      });
    }
    void ensureLoaded();
  }

  connection.on("serverReady", refresh);
  connection.on("resyncRequired", refresh);
  connection.on("profilesChanged", (payload) => {
    if (Array.isArray(payload?.profiles)) {
      takeList(payload.profiles, payload.clientId ?? null, payload.newProfiles ?? undefined);
    }
  });

  return {
    ensureLoaded,
    retry,
    async switchTo(id) {
      const asked = ++switches;
      store.switchingProfile.value = true;
      store.loading.hold("profile");
      const result = await attempt("Switching profile failed", async (signal) => {
        const state = await readState(id, signal);
        if (asked === switches) {
          enter(id, state, "profile=switched");
        }
      });
      if (asked !== switches) {
        return { loaded: true };
      }
      endSwitch();
      return result;
    },
    stay() {
      switches += 1;
      endSwitch();
    },
    takeList
  };
}

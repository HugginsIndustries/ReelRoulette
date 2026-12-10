import { computed, signal, type ReadonlySignal } from "@preact/signals";
import {
  noAnswerFailure,
  PLAYBACK_REQUEST_TIMEOUT_MS,
  refusalError,
  requestFailure,
  UnauthorizedError,
  withTimeout,
  type RequestFailure
} from "../api/serverRequest";
import type { Dialogs } from "../dialogs/dialogs";
import type { components } from "../types/openapi.generated";
import type { AppApi } from "./appApi";
import type { AppStore, KeptFilter } from "./appStore";
import { mergeValues, sameValues, type ProfileValues, type ProfileValuesKind } from "./profileValues";

type Schemas = components["schemas"];

/** A save of one kind's values, without its kind. */
export type ValuesSave = Omit<Schemas["SaveProfileValuesRequest"], "kind">;

/** A save of a tab's values, which Apply makes. */
export interface TabValuesSave {
  /** The profile they are saved in. */
  id: string;
  kind: ProfileValuesKind;
  /** Works out what to send once its turn comes, so it knows of every save before it. Null when there is nothing. */
  build(): ValuesSave | null;
  /** The page has moved on from the profile, so a failure says nothing. */
  movedOn(): boolean;
}

/**
 * Saves what the active profile keeps: the current filter as the user changes it, a value saved at once, and a tab's
 * values as it applies them. They go one request at a time, so a save never overtakes the one before, each with its own
 * time limit, and one that fails, or that the server doesn't answer in time, says so in a notice. A filter that fails is
 * saved when it's next chosen, unless the profile is read again first. A value or a tab's values that fail stay unsaved
 * in their tab.
 */
export interface ProfileSaves {
  /** Settles once every save has been sent and answered, or given up on. */
  settled(): Promise<void>;
  /** A save is waiting for its turn or on its way, so a reload would drop it, even between two saves' requests. */
  readonly pending: ReadonlySignal<boolean>;
  /** Saves a tab's values once the saves before it are done, and says whether they're saved, or there were none. */
  saveValues(save: TabValuesSave): Promise<boolean>;
}

export interface ProfileSavesOptions {
  api: Pick<AppApi, "post">;
  dialogs: Pick<Dialogs, "notice">;
  values: Pick<ProfileValues, "onSave" | "kinds" | "taken">;
  store: Pick<AppStore, "on" | "profileReady" | "activeProfileId" | "filterNotKept">;
}

const VALUES_FAILED: Readonly<Record<ProfileValuesKind, string>> = {
  settings: "Saving the settings failed",
  randomization: "Saving the randomization options failed"
};

export function createProfileSaves(options: ProfileSavesOptions): ProfileSaves {
  const { api, dialogs, values, store } = options;
  /** The filters waiting to be sent, the newest in each profile. */
  const filters = new Map<string, KeptFilter>();
  let last: Promise<unknown> = Promise.resolve();
  let noticeOpen = false;
  /** The saves waiting for their turn or on their way. */
  const queued = signal(0);

  /** Runs `save` once every save before it is done. */
  function next<T>(save: () => Promise<T>): Promise<T> {
    queued.value += 1;
    const result = last.then(save).finally(() => {
      queued.value -= 1;
    });
    last = result.catch(() => {});
    return result;
  }

  /** Sends one save, and says whether it was saved, with what `failed` names having failed unless `quiet` says not to. */
  async function send(id: string, action: "values" | "filter", body: object, failed: string, quiet: () => boolean = () => false): Promise<boolean> {
    const outcome = await withTimeout(async (signal) => {
      // `keepalive` lets it finish when the page reloads or closes meanwhile.
      const response = await api.post(`/api/profiles/{profileId}/${action}`, body, { params: { profileId: id }, keepalive: true, signal });
      if (!response.ok) {
        throw await refusalError(response);
      }
    }, PLAYBACK_REQUEST_TIMEOUT_MS);
    if (outcome.kind === "answered") {
      return true;
    }
    if (!quiet()) {
      if (outcome.kind === "timedOut") {
        noticeFailure(noAnswerFailure(failed, PLAYBACK_REQUEST_TIMEOUT_MS));
      } else if (!(outcome.error instanceof UnauthorizedError)) {
        // A 401 shows only the pairing prompt.
        noticeFailure(requestFailure(failed, outcome.error));
      }
    }
    return false;
  }

  /** A failure while the notice shows adds nothing. */
  function noticeFailure({ text, logText }: RequestFailure): void {
    if (noticeOpen) {
      return;
    }
    noticeOpen = true;
    void dialogs.notice(text, logText).finally(() => {
      noticeOpen = false;
    });
  }

  /** The profile the page holds, or null: nothing can be changed while it holds none. */
  function heldProfile(): string | null {
    return store.profileReady.peek() ? store.activeProfileId.peek() : null;
  }

  store.on("filterChosen", (filter) => {
    const id = heldProfile();
    if (id === null) {
      return;
    }
    const waiting = filters.has(id);
    filters.set(id, filter);
    if (waiting) {
      return;
    }
    void next(async () => {
      const sent = filters.get(id)!;
      filters.delete(id);
      const body = { filter: sent } satisfies Schemas["SaveProfileFilterRequest"];
      if (!(await send(id, "filter", body, "Saving the filter failed")) && id === heldProfile()) {
        store.filterNotKept(sent);
      }
    });
  });

  values.onSave((kind, changes) => {
    const id = heldProfile();
    if (id === null) {
      return;
    }
    const taken = values.taken();
    const movedOn = () => values.taken() !== taken || !store.profileReady.peek();
    void next(async () => {
      const body = { kind, values: changes } satisfies Schemas["SaveProfileValuesRequest"];
      if ((await send(id, "values", body, VALUES_FAILED[kind], movedOn)) && !movedOn()) {
        // The tab's other changes stay unsaved against it, and the preset the profile remembers stays.
        const own = values.kinds[kind];
        const before = own.saved.peek();
        const after = mergeValues(before, changes);
        const { id: presetId, unchanged } = own.preset.peek();
        own.landed(after, { id: presetId, unchanged: unchanged && sameValues(before, after) });
      }
    });
  });

  return {
    async settled() {
      await last;
    },
    pending: computed(() => queued.value > 0),
    saveValues({ id, kind, build, movedOn }) {
      return next(async () => {
        const save = movedOn() ? null : build();
        return save === null || (await send(id, "values", { kind, ...save } satisfies Schemas["SaveProfileValuesRequest"], VALUES_FAILED[kind], movedOn));
      });
    }
  };
}

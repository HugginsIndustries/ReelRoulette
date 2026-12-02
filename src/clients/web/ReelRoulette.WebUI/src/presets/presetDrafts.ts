import type { RouteResponse } from "../api/routes";
import { noAnswerFailure, noticeRequestFailure, PLAYBACK_REQUEST_TIMEOUT_MS, readJson, refusalError, withTimeout } from "../api/serverRequest";
import type { Dialogs } from "../dialogs/dialogs";
import type { Notifications } from "../notifications/notifications";
import { askWhichProfiles } from "../profiles/profiles";
import type { Profile } from "../profiles/profileModel";
import {
  moveInFullOrder,
  sameShowIn,
  shownWithHeld,
  showsPreset,
  startingShowIn,
  visibilityChange,
  type ShowInChoice
} from "../profiles/profileVisibility";
import type { AppApi } from "../state/appApi";
import type { ApiPreset, AppStore } from "../state/appStore";
import type { ServerConnection } from "../state/serverConnection";
import type { components } from "../types/openapi.generated";
import { actionBlock, isFlagged, type ActionBlock, type FieldProblem } from "../validation/fieldValidation";
import { editPresetNameProblem, newPresetNameProblem, type PresetBase } from "./presetNames";
import { mergeLists, planWrites, presetLoopReason, sameLists, type PresetHolding, type PresetWrite } from "./presetWrites";

type Schemas = components["schemas"];

/**
 * The route a new preset is posted to. Apply's writes go out as responses, which it decides on, so the create's answer,
 * which gives the preset's id, is read as this route's.
 */
const ADD_PRESET_ROUTE = "/api/presets/add";

/** A tab's presets, with the changes Apply hasn't saved, without what is worked out from them after each change. */
export interface PresetDraftState<R extends PresetBase> {
  /**
   * The tab's presets, by id, those the active profile hides included, which the name checks and the reorder count. One
   * added since the last Apply has a temporary id until Apply creates it.
   */
  presets: R[];
  /**
   * The saved preset list the tab's list compares with, and Apply works out its writes from: the server's list as last
   * taken, when the tab starts over or takes a loaded list by the merge, and with each of Apply's writes that lands.
   */
  savedPresets: R[];
  /** The id of the preset the heading names, which Apply makes the active preset, or null for Default. */
  headingPreset: string | null;
  /**
   * The id of the preset Choose Preset has chosen, which Load and Update act on, or null for Default. A choice lasts
   * while the Presets section stays in view, and Choose Preset starts over on the heading's preset each time the
   * section comes into view, and when the tab starts over or Apply applies.
   */
  chosenPreset: string | null;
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

/** The actions of a tab with presets. */
export type PresetAction = "apply" | "addPreset" | "updatePreset";

/**
 * An action's state, and why it is disabled when no field says why: Add Preset and Update while what the tab holds is
 * Default's or a preset's, which no preset may hold, and Update while Choose Preset is on a Default it can't change.
 */
export interface PresetActionBlock<F extends string> extends ActionBlock<F> {
  reason?: string;
  /**
   * Apply only: presets that would take each other's names, or what they hold, in a loop block it, saying `reason`. It
   * shows as unavailable, as a held Apply does, yet stays pressable, since a phone or tablet shows no tooltip: pressing
   * it shows `reason` in a notice, logged as `logText`, which leaves the presets' names out.
   */
  blocked?: { logText: string };
}

/** What is worked out from a tab's presets after each change. */
export interface PresetDraftView<R extends PresetBase> {
  /**
   * The presets the active profile shows, in the tab's order: the saved ones it shows, and those whose held Show in
   * includes it. Choose Preset and Manage Presets list them, and the heading names one of them.
   */
  shownPresets: R[];
  /**
   * The preset list, as the active profile sees what each holds, or a held Show in differs from the saved one, so Apply
   * saves it.
   */
  presetsChanged: boolean;
  /** The problem of the new preset's name, or null while it is valid. */
  newPresetNameProblem: FieldProblem | null;
  /** The problem of the name typed in Edit Preset, or null while it is valid or closed. Any problem disables Save. */
  presetEditProblem: FieldProblem | null;
  presetEditFlagged: boolean;
  /** Why presets that would take each other's names, or what they hold, in a loop block Apply, or null. */
  loop: { text: string; logText: string } | null;
}

/** The controls of a tab's Presets section, which work on its presets until Apply saves them. */
export interface PresetActions {
  /** Chooses the preset Load and Update act on, by id, or Default for an empty id. It loads nothing. */
  choosePreset(id: string): void;
  /** Loads what the chosen preset holds into the tab, or what Default holds, keeping the preset list. */
  loadPreset(): void;
  /** Saves what the tab holds into the chosen preset, until Apply saves the list. Held like Apply. */
  updatePreset(): void;
  typeNewPresetName(text: string): void;
  /**
   * Asks which profiles show the new preset, once a second profile exists, then adds what the tab holds as the last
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
}

/** One kind of preset, as the shared preset code reads, compares, and sends it. */
export interface PresetDraftKind<R extends PresetBase> {
  readonly kind: ApiPreset["kind"];
  /** The kind's presets as the store holds them. */
  saved(): R[];
  /** What the presets hold, as the active profile sees it now. */
  holding(): PresetHolding<R>;
  /** What `preset` holds, as a new preset sends it. */
  created(preset: R): Pick<Schemas["AddPresetRequest"], "filterState" | "values">;
  /** What `preset` holds, as an update of it sends it. */
  updated(preset: R): Omit<Schemas["UpdatePresetRequest"], "clientId">;
}

/** A tab's state, which its presets are part of. */
export interface PresetDraftHost<R extends PresetBase> {
  /** The tab's presets, or null before it first loads. */
  peek(): PresetDraftState<R> | null;
  /** Takes a change to them and works the tab out again. */
  update(change: Partial<PresetDraftState<R>>): void;
}

export interface PresetDraftsOptions<R extends PresetBase> {
  store: Pick<AppStore, "identity" | "profiles" | "newProfiles" | "activeProfile" | "profileHidden">;
  api: Pick<AppApi, "post">;
  connection: Pick<ServerConnection, "loadPresets">;
  /** The confirmations, the creation question, and the notices of what failed. */
  dialogs: Pick<Dialogs, "confirm" | "notice" | "choose">;
  /** The one-off messages: Update says what it did. */
  notifications: Pick<Notifications, "notify">;
  kind: PresetDraftKind<R>;
  tab: PresetDraftHost<R>;
}

/**
 * A tab's presets: the changes made to them until Apply saves them, and the saving. The tab keeps them in its own state,
 * so each change works out the whole tab once.
 */
export interface PresetDrafts<R extends PresetBase> {
  /** The presets as the tab starts, or starts over, with no changes. The heading's preset is the tab's own to give. */
  start(presets: R[]): Omit<PresetDraftState<R>, "headingPreset" | "chosenPreset">;
  /** Works out what a tab's presets show. */
  view(state: PresetDraftState<R>): PresetDraftView<R>;
  /** Whether the active profile shows the preset with this id, as its held Show in says until Apply saves it. */
  shown(state: PresetDraftState<R>, id: string): boolean;
  /** Choose Preset starts over on the preset the heading names, its base while starred. */
  startChoiceOver(): void;
  /**
   * A loaded preset list, taken by the merge: the tab keeps its preset changes, and takes the server's version of every
   * other preset, and the loaded list becomes the saved one. With no preset changes, the tab's list is the loaded one.
   */
  taking(current: PresetDraftState<R>, loaded: R[]): Pick<PresetDraftState<R>, "presets" | "savedPresets">;
  /** Apply's preset writes are being sent, so nothing else may replace the saved list they land in. */
  saving(): boolean;
  /**
   * Sends the tab's preset changes, one write at a time in order, then each held Show in, a new preset's under the id
   * the server gave it, each with its own time limit. Each that lands is saved, so only what didn't land stays unsaved.
   * It stops at the first write the server refuses, doesn't answer in time, or that couldn't reach it, saying so. Once
   * `movedOn` says the tab has started over, it stops, and an answer that comes then changes nothing and says nothing.
   * Answers the id the server gave each new preset, by its temporary one, or null when it stopped.
   */
  save(movedOn?: () => boolean): Promise<ReadonlyMap<string, string> | null>;
  /**
   * Takes the presets as the store has them now by the merge, whether the tab shows or not, so its preset changes stay.
   * While Apply's writes are being sent, they would replace the saved list the writes land in, and Apply reloads once
   * they have.
   */
  takeLoaded(): void;
  /** Loads the presets again and takes them as `takeLoaded` does, unless they don't load. */
  reload(): Promise<void>;
  /**
   * Adds the preset `make` gives as the last one, under a temporary id and the name typed as it's asked for, once the
   * question of which profiles show it is answered, and says whether it did.
   */
  add(make: (id: string, name: string) => R): Promise<boolean>;
  /** Gives the preset with this id what `held` gives it, until Apply saves the list, and says so. */
  updateInto(id: string, held: (preset: R) => R): void;
  readonly actions: Omit<PresetActions, "loadPreset" | "updatePreset" | "addPreset">;
}

/** How one of Apply's writes ended, where after "unsure" the server's list may differ from the tab's saved one. */
type SentWrite = "landed" | "stopped" | "unsure";

/**
 * An action's state. It is disabled, saying why, while `reason` says it can't be used, before any field holds it. A
 * field beside the action disables it, so only a field elsewhere can hold it.
 */
export function presetActionBlock<F extends string>(
  fields: readonly F[],
  beside: readonly F[],
  problems: Readonly<Record<F, FieldProblem | null>>,
  reason: string | null
): PresetActionBlock<F> {
  return reason ? { disabled: true, heldBy: null, reason } : actionBlock(fields, problems, beside);
}

export function createPresetDrafts<R extends PresetBase>(options: PresetDraftsOptions<R>): PresetDrafts<R> {
  const { store, api, connection, dialogs, notifications, kind, tab } = options;
  /** How many presets Add Preset has added, which numbers their temporary ids. */
  let unsavedPresets = 0;
  /**
   * Apply's preset writes are being sent. A second Apply would send them again from the saved list as it was, and a
   * load for a server event would replace the saved list the writes are landing in, so both do nothing until the writes
   * finish.
   */
  let saving = false;

  /** The profiles as the server last listed them, or none before they have loaded. */
  function profileList(): Profile[] {
    return store.profiles.peek() ?? [];
  }

  /**
   * A preset's Show in as the server has it, or for a preset added since the last Apply, as the creation question's
   * answer gives it.
   */
  function savedShowIn(state: PresetDraftState<R>, id: string): ShowInChoice {
    const saved = state.savedPresets.some((row) => row.id === id) ? { id } : null;
    return startingShowIn("preset", saved, state.onlyProfiles[id] ?? null, profileList(), store.newProfiles.peek());
  }

  /** The Show in choices Apply saves: each one held for a preset the tab still has that differs from its saved one. */
  function showInChanges(state: PresetDraftState<R>): { id: string; choice: ShowInChoice }[] {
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
  function shown(state: PresetDraftState<R>, id: string): boolean {
    return shownWithHeld(state.showIn[id], store.activeProfile.peek(), showsPreset(store.profileHidden.peek(), id));
  }

  /** The problem of the name typed in Edit Preset, or null while it is valid or closed. */
  function editProblem(state: PresetDraftState<R>): FieldProblem | null {
    const edit = state.presetEdit;
    return edit ? editPresetNameProblem(edit.name, state.presets, edit.id, (id) => shown(state, id)) : null;
  }

  function view(state: PresetDraftState<R>): PresetDraftView<R> {
    const holding = kind.holding();
    const isShown = (id: string) => shown(state, id);
    const presetsChanged = !sameLists(state.presets, state.savedPresets, holding.same) || showInChanges(state).length > 0;
    const presetEditProblem = editProblem(state);
    // Presets that would take each other's names, or what they hold, in a loop can't be saved in any order, which the
    // walk that orders Apply's writes finds, whatever the loop's size.
    const plan = presetsChanged ? planWrites(state.savedPresets, state.presets, holding) : null;
    return {
      shownPresets: state.presets.filter((row) => isShown(row.id)),
      presetsChanged,
      newPresetNameProblem: newPresetNameProblem(state.newPresetName, state.presets, isShown),
      presetEditProblem,
      presetEditFlagged: isFlagged(presetEditProblem),
      loop: plan?.loop ? presetLoopReason(plan.loop, state.presets) : null
    };
  }

  function taking(current: PresetDraftState<R>, loaded: R[]): Pick<PresetDraftState<R>, "presets" | "savedPresets"> {
    return { presets: mergeLists(current.presets, current.savedPresets, loaded, kind.holding()), savedPresets: loaded };
  }

  function takeLoaded(): void {
    const current = tab.peek();
    if (current && !saving) {
      tab.update(taking(current, kind.saved()));
    }
  }

  async function reload(): Promise<void> {
    if (await connection.loadPresets()) {
      takeLoaded();
    }
  }

  /** Sends one of Apply's preset writes, by id, with this device's client id. */
  function sendWrite(write: PresetWrite<R>, request: RequestInit): Promise<Response> {
    const clientId = store.identity.clientId;
    const byId = (presetId: string) => ({ ...request, params: { presetId } });
    switch (write.kind) {
      case "delete":
        return api.post("/api/presets/{presetId}/delete", { clientId } satisfies Schemas["DeletePresetRequest"], byId(write.id));
      case "rename":
        return api.post("/api/presets/{presetId}/rename", { name: write.name, clientId } satisfies Schemas["RenamePresetRequest"], byId(write.id));
      case "update":
        return api.post("/api/presets/{presetId}/update", { ...kind.updated(write.preset), clientId } satisfies Schemas["UpdatePresetRequest"], byId(write.id));
      case "create": {
        // "Only this profile" names the profile; "All profiles" sends none.
        const onlyProfileId = tab.peek()!.onlyProfiles[write.id] ?? null;
        const body = {
          kind: kind.kind,
          name: write.name,
          ...kind.created(write.preset),
          ...(onlyProfileId === null ? {} : { onlyProfileId }),
          clientId
        } satisfies Schemas["AddPresetRequest"];
        return api.post(ADD_PRESET_ROUTE, body, request);
      }
      case "reorder": {
        // After the creates, so each new preset has the id the server gave it.
        const body = {
          kind: kind.kind,
          presetIds: tab.peek()!.presets.map((row) => row.id),
          clientId
        } satisfies Schemas["ReorderPresetsRequest"];
        return api.post("/api/presets/reorder", body, request);
      }
    }
  }

  /**
   * The saved list takes a write that landed, and a new preset takes the id the server gave it, wherever the tab has
   * it, which it answers.
   */
  async function takeLanded(write: PresetWrite<R>, response: Response): Promise<string | undefined> {
    const current = tab.peek()!;
    const saved = current.savedPresets;
    switch (write.kind) {
      case "delete":
        tab.update({ savedPresets: saved.filter((row) => row.id !== write.id) });
        return;
      case "rename":
        tab.update({ savedPresets: saved.map((row) => (row.id === write.id ? { ...row, name: write.name } : row)) });
        return;
      case "update": {
        const { withHeld } = kind.holding();
        tab.update({ savedPresets: saved.map((row) => (row.id === write.id ? withHeld(row, write.preset) : row)) });
        return;
      }
      case "reorder": {
        const savedById = new Map(saved.map((row) => [row.id, row]));
        tab.update({ savedPresets: current.presets.map((row) => savedById.get(row.id) ?? row) });
        return;
      }
      case "create": {
        const { id } = (await readJson(response)) as RouteResponse<typeof ADD_PRESET_ROUTE, "post">;
        const after = tab.peek()!;
        const renamed = (ref: string | null) => (ref === write.id ? id : ref);
        // Saved, it no longer needs its creation answer, and a held Show in moves to its new id.
        const { [write.id]: _answer, ...onlyProfiles } = after.onlyProfiles;
        const { [write.id]: heldShowIn, ...showIn } = after.showIn;
        tab.update({
          presets: after.presets.map((row) => (row.id === write.id ? { ...row, id } : row)),
          savedPresets: [...after.savedPresets, { ...write.preset, id, name: write.name }],
          headingPreset: renamed(after.headingPreset),
          chosenPreset: renamed(after.chosenPreset),
          onlyProfiles,
          showIn: heldShowIn ? { ...showIn, [id]: heldShowIn } : showIn
        });
        return id;
      }
    }
  }

  /**
   * Sends one of Apply's writes, with its own time limit, and lets `take` take it once it lands. A refusal says so, with
   * the server's reason when it gives one, and so does a write the server doesn't answer in time, which it may have
   * made. After either, the server's list may differ from the saved one. After a write that couldn't reach the server,
   * or a 401, which shows only the pairing prompt, it doesn't. Once `movedOn`, nothing happens.
   */
  async function sendAndTake(
    send: (request: RequestInit) => Promise<Response>,
    take: (response: Response) => Promise<unknown>,
    movedOn: () => boolean
  ): Promise<SentWrite> {
    const failed = "Saving presets failed";
    const outcome = await withTimeout(async (signal) => {
      const response = await send({ signal });
      if (response.ok && !movedOn()) {
        await take(response);
      }
      return response;
    }, PLAYBACK_REQUEST_TIMEOUT_MS);
    if (movedOn()) {
      return "stopped";
    }
    switch (outcome.kind) {
      case "answered":
        if (outcome.value.ok) {
          return "landed";
        }
        noticeRequestFailure(dialogs, failed, await refusalError(outcome.value));
        return "unsure";
      case "timedOut": {
        const { text, logText } = noAnswerFailure(failed, PLAYBACK_REQUEST_TIMEOUT_MS);
        void dialogs.notice(text, logText);
        return "unsure";
      }
      case "failed":
        noticeRequestFailure(dialogs, failed, outcome.error);
        return "stopped";
    }
  }

  async function save(movedOn: () => boolean = () => false): Promise<ReadonlyMap<string, string> | null> {
    const current = tab.peek()!;
    const plan = planWrites(current.savedPresets, current.presets, kind.holding());
    if (!plan.writes) {
      return null;
    }
    // Worked out before the creates, which a new preset's Show in is compared against its creation answer for.
    const showIn = showInChanges(current);
    const createdIds = new Map<string, string>();
    let sent: SentWrite = "landed";
    saving = true;
    try {
      for (const write of plan.writes) {
        sent = await sendAndTake(
          (request) => sendWrite(write, request),
          async (response) => {
            const id = await takeLanded(write, response);
            if (write.kind === "create" && id !== undefined) {
              createdIds.set(write.id, id);
            }
          },
          movedOn
        );
        if (sent !== "landed") {
          return null;
        }
      }
      for (const change of showIn) {
        const id = createdIds.get(change.id) ?? change.id;
        const body = {
          changes: [visibilityChange("preset", id, change.choice)],
          clientId: store.identity.clientId
        } satisfies Schemas["SetVisibilityRequest"];
        sent = await sendAndTake(
          (request) => api.post("/api/profiles/visibility", body, request),
          async () => {
            // The row follows the profile list again, which `profilesChanged` brings over the event stream, in no set
            // order with this answer, so it can show as it was until that arrives.
            const { [id]: _saved, ...held } = tab.peek()!.showIn;
            tab.update({ showIn: held });
          },
          movedOn
        );
        if (sent !== "landed") {
          return null;
        }
      }
      return createdIds;
    } finally {
      saving = false;
      if (sent === "unsure") {
        // Takes the server's list, without holding Apply until it loads.
        void reload();
      }
    }
  }

  /** Asks before deleting a preset, and says whether the user confirmed. */
  function confirmDelete(row: R): Promise<boolean> {
    return dialogs.confirm({ message: `Delete preset "${row.name}"?`, confirmLabel: "Delete", danger: true });
  }

  /**
   * Deletes the preset with this id, with `change`, until Apply saves the list, dropping any Show in held for it. The
   * heading's preset goes to Default, and the chosen one does once the list no longer has it.
   */
  function removePreset(current: PresetDraftState<R>, id: string, change: Partial<PresetDraftState<R>> = {}): void {
    const { [id]: _held, ...showIn } = current.showIn;
    tab.update({
      ...change,
      presets: current.presets.filter((preset) => preset.id !== id),
      headingPreset: current.headingPreset === id ? null : current.headingPreset,
      showIn
    });
  }

  return {
    start: (presets) => ({ presets, savedPresets: presets, newPresetName: "", presetEdit: null, onlyProfiles: {}, showIn: {} }),
    view,
    shown,
    taking,
    takeLoaded,
    save,
    reload,
    saving: () => saving,

    startChoiceOver() {
      const current = tab.peek();
      if (current) {
        tab.update({ chosenPreset: current.headingPreset });
      }
    },

    async add(make) {
      const name = tab.peek()!.newPresetName.trim();
      const answer = await askWhichProfiles(store, dialogs, "preset", name);
      const after = tab.peek();
      if (!answer || !after) {
        return false;
      }
      // A temporary id, which no server id can be, until Apply creates the preset.
      const id = `unsaved-${++unsavedPresets}`;
      tab.update({
        presets: [...after.presets, make(id, name)],
        newPresetName: "",
        onlyProfiles: { ...after.onlyProfiles, [id]: answer.onlyProfileId }
      });
      return true;
    },

    updateInto(id, held) {
      const current = tab.peek();
      const row = current?.presets.find((preset) => preset.id === id);
      if (!current || !row) {
        return;
      }
      // The log leaves the preset's name out.
      notifications.notify({
        kind: "actions",
        text: `Updated preset "${row.name}" locally — Apply to save.`,
        key: kind.kind,
        logText: "Updated preset locally — Apply to save."
      });
      tab.update({ presets: current.presets.map((preset) => (preset === row ? held(row) : preset)) });
    },

    actions: {
      choosePreset(id) {
        tab.update({ chosenPreset: id || null });
      },

      typeNewPresetName(text) {
        tab.update({ newPresetName: text });
      },

      movePreset(from, to) {
        const current = tab.peek();
        if (!current) {
          return;
        }
        const ids = current.presets.map((row) => row.id);
        const order = moveInFullOrder(ids, ids.filter((id) => shown(current, id)), from, to);
        if (order.every((id, index) => id === ids[index])) {
          return;
        }
        const byId = new Map(current.presets.map((row) => [row.id, row]));
        tab.update({ presets: order.map((id) => byId.get(id)!) });
      },

      editPreset(id) {
        const current = tab.peek();
        const row = current?.presets.find((preset) => preset.id === id);
        if (current && row) {
          tab.update({ presetEdit: { id, name: row.name, showIn: current.showIn[id] ?? savedShowIn(current, id) } });
        }
      },

      choosePresetShowIn(choice) {
        const edit = tab.peek()?.presetEdit;
        if (edit) {
          tab.update({ presetEdit: { ...edit, showIn: choice } });
        }
      },

      typePresetName(text) {
        const edit = tab.peek()?.presetEdit;
        if (edit) {
          tab.update({ presetEdit: { ...edit, name: text } });
        }
      },

      savePresetEdit() {
        const current = tab.peek();
        const edit = current?.presetEdit;
        const row = edit ? current.presets.find((preset) => preset.id === edit.id) : undefined;
        if (!current || !edit || !row || editProblem(current)) {
          return;
        }
        const name = edit.name.trim();
        // A Show in put back as it was saved holds nothing.
        const { [row.id]: _held, ...showIn } = current.showIn;
        // The heading's preset and the chosen one go by id, so they keep naming the renamed preset.
        tab.update({
          presets: name === row.name ? current.presets : current.presets.map((preset) => (preset === row ? { ...row, name } : preset)),
          showIn: sameShowIn(edit.showIn, savedShowIn(current, row.id)) ? showIn : { ...showIn, [row.id]: edit.showIn },
          presetEdit: null
        });
      },

      cancelPresetEdit() {
        tab.update({ presetEdit: null });
      },

      async deleteEditedPreset() {
        const before = tab.peek();
        const edit = before?.presetEdit;
        const removed = edit ? before.presets.find((preset) => preset.id === edit.id) : undefined;
        if (!removed || !(await confirmDelete(removed))) {
          return;
        }
        const current = tab.peek();
        if (current?.presetEdit) {
          removePreset(current, removed.id, { presetEdit: null });
        }
      },

      async deletePreset(id) {
        const row = tab.peek()?.presets.find((preset) => preset.id === id);
        if (!row || !(await confirmDelete(row))) {
          return;
        }
        // The list may have changed while it asked, as when a load took the server's.
        const current = tab.peek();
        if (current?.presets.some((preset) => preset.id === id)) {
          removePreset(current, id);
        }
      }
    }
  };
}

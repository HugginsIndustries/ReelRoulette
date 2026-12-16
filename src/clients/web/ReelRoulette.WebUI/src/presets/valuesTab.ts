import { computed, signal, untracked, effect, type ReadonlySignal } from "@preact/signals";
import type { Dialogs } from "../dialogs/dialogs";
import type { Notifications } from "../notifications/notifications";
import type { PanelHost } from "../panel/panelHost";
import { SWITCHING_REASON } from "../profiles/profiles";
import type { AppApi } from "../state/appApi";
import type { AppStore } from "../state/appStore";
import type { ProfileSaves, ValuesSave } from "../state/profileSaves";
import { changedParts, mergeValues, sameValues, type KeptValues, type KindValues, type ProfileValues } from "../state/profileValues";
import type { ServerConnection } from "../state/serverConnection";
import type { CopyText } from "../ui/copyText";
import type { MenuGroups } from "../ui/menuModel";
import type { FieldProblem } from "../validation/fieldValidation";
import {
  createPresetDrafts,
  presetActionBlock,
  type PresetAction,
  type PresetActionBlock,
  type PresetActions,
  type PresetDraftState,
  type PresetDraftView
} from "./presetDrafts";
import type { SavedAnchor } from "../saved/savedHeading";
import { describePresetAnchor, presetHeading, resolveAnchor, type PresetMatch } from "./presetHeading";
import { DEFAULT_PRESET_NAME, type PresetBase } from "./presetNames";
import { applyChangesFirstReason, presetMenuGroups } from "./presetMenus";
import type { PresetHolding } from "./presetWrites";
import { createTabFields, type TabFields } from "./tabFields";

/** A settings or randomization preset, with the values it holds. */
export interface ValuesPreset extends PresetBase {
  values: KeptValues;
}

/** The tab's own section, with its values' controls, and its Presets. */
export type ValuesSection = "values" | "presets";

/** What a tab calls what it holds. */
export interface ValuesTabWords {
  /** The tab's name, such as "Settings". */
  tab: string;
  /** What it holds, such as "settings", as "Load into" and "Update from" end. */
  holds: string;
  /** What it holds, such as "Settings", as "Create New Preset From Current" ends. */
  current: string;
  /** The popup once Apply has saved its changes. */
  applied: string;
}

/** Why Update is disabled on Default. */
export const DEFAULT_FIXED_REASON = `${DEFAULT_PRESET_NAME} can't be changed.`;

interface ValuesTabState extends PresetDraftState<ValuesPreset> {
  /**
   * A preset was loaded, or updated from the tab, since the tab last started over or applied, so Apply saves every
   * value, in place of only the changed ones, and the profile is then on the heading's preset.
   */
  replaces: boolean;
  /** Apply saved the preset changes but couldn't save every value, so there is still something to save. */
  owed: boolean;
}

/** What the tab shows. Each change replaces it. */
export interface ValuesTabView extends ValuesTabState, PresetDraftView<ValuesPreset> {
  /**
   * The preset the tab's values are on: Default, or else the first preset the profile shows, that holds them, or else
   * the last one, starred. In place of one with a star, while the values are the saved ones and were their preset's own
   * as they were read or applied, it is that preset without a star, though another device has updated it since.
   */
  heading: string;
  /** The tab holds changes to its values, one still being typed included, or its presets, or ones Apply couldn't finish saving. */
  unsaved: boolean;
  /** Load would leave the tab as it is. */
  loadDisabled: boolean;
  /** The preset whose values the tab has, or null. No two presets hold the same values, so there is at most one. */
  ownPreset: string | null;
  /** Why Update from, in each preset row's menu, can't save the tab's values into that preset, by id, or null. */
  updateReasons: Readonly<Record<string, string | null>>;
  /** Whether each action is disabled, or the first of the tab's fields that holds it. */
  actions: Record<PresetAction, PresetActionBlock<string>>;
}

/**
 * The Settings or the Randomization tab: its values, which the profile keeps, and its kind of presets, whose changes all
 * wait for Apply, as the Filter tab's do. They stay while the tab is hidden, until Apply, Discard changes, or another
 * profile's values.
 */
export interface ValuesTab extends PresetActions {
  readonly words: ValuesTabWords;
  /** The section shown. */
  readonly section: ReadonlySignal<ValuesSection>;
  readonly view: ReadonlySignal<ValuesTabView>;
  /**
   * A reload would lose what the tab holds beyond its unsaved changes: a new preset's name typed, Edit Preset open, or
   * text a field refuses.
   */
  readonly holdsReload: ReadonlySignal<boolean>;
  /** Apply, or a preset row's, is saving, so each of them, Discard changes, and what loads or changes presets is disabled. */
  readonly applying: ReadonlySignal<boolean>;
  /** The fields in the tab's own section, which hold its actions while they have a problem. */
  readonly fields: TabFields;
  /** The tab shows. Without changes its presets start over from the saved ones. */
  open(): void;
  /** The tab hides, keeping its changes. */
  close(): void;
  /** Shows a section. The Presets section coming into view starts Choose Preset over on the heading's preset. */
  showSection(section: ValuesSection): void;
  /**
   * Saves each preset change, one write at a time, then the values: only the changed ones, or every one, with the
   * heading's preset, when that preset isn't the one the profile remembers or the tab loaded or updated a preset. It
   * then says so and closes the panel as the overlay. At the first save that fails, it says why and stops: what was
   * saved stays saved, and the rest stays unsaved. While it runs, the presets can't change and none can be loaded, and a
   * change made to the values stays unsaved. While it runs, or a profile switch is loading, Apply does nothing. It stops,
   * saying nothing, once the page has moved on to another profile's values.
   */
  apply(): Promise<void>;
  /** Puts the saved values and presets back at once, without asking. */
  discardChanges(): void;
  /** A preset row's menu, or null, for no menu, once the list no longer has the preset. */
  presetGroups(id: string): MenuGroups | null;
}

export interface ValuesTabOptions {
  values: Pick<ProfileValues, "taken" | "onSave">;
  kind: KindValues;
  saves: Pick<ProfileSaves, "saveValues">;
  store: AppStore;
  api: Pick<AppApi, "post">;
  connection: Pick<ServerConnection, "loadPresets">;
  /** Apply closes the panel as the overlay; beside the player it stays open. */
  panel: Pick<PanelHost, "closeIfOverlay">;
  dialogs: Pick<Dialogs, "confirm" | "notice">;
  notifications: Pick<Notifications, "notify">;
  copyText: CopyText;
  words: ValuesTabWords;
  /** Discard changes or a loaded preset put values in the tab, within a press. */
  valuesPut?: () => void;
  /** Apply, or a preset row's, saved the tab's values. */
  onApplied?: () => void;
}

export function createValuesTab(options: ValuesTabOptions): ValuesTab {
  const { values, kind, saves, store, api, connection, panel, dialogs, notifications, copyText, words } = options;
  const { valuesPut = () => {}, onApplied = () => {} } = options;
  const isOpen = signal(false);
  const section = signal<ValuesSection>("values");
  const applying = signal(false);
  const fields = createTabFields();
  /** The values the running Apply saves, which a value saved at once meanwhile joins, or null. */
  let sending: KeptValues | null = null;

  const holding: PresetHolding<ValuesPreset> = {
    called: "values",
    same: (a, b) => sameValues(kind.filled(a.values), kind.filled(b.values)),
    withHeld: (preset, from) => ({ ...preset, values: from.values })
  };

  const drafts = createPresetDrafts<ValuesPreset>({
    store,
    api,
    connection,
    dialogs,
    notifications,
    kind: {
      kind: kind.kind,
      saved: savedPresets,
      holding: () => holding,
      created: (preset) => ({ values: preset.values }),
      updated: (preset) => ({ values: preset.values })
    },
    tab: { peek: () => view.peek(), update }
  });

  /** The kind's presets as the store holds them. */
  function savedPresets(): ValuesPreset[] {
    return store.presets.peek().flatMap(({ id, kind: presetKind, name, values: held }) => (presetKind === kind.kind ? [{ id, name, values: held ?? {} }] : []));
  }

  /** How `held` compares with the presets and Default, whose values are all at their defaults. */
  function matchOf(held: KeptValues): PresetMatch<ValuesPreset> {
    return {
      isDefault: sameValues(held, kind.filled({})),
      isPresets: (preset) => sameValues(held, kind.filled(preset.values))
    };
  }

  /**
   * The preset `held` is on: Default, or else the first preset in `shown`, that holds it, or else `base`, starred. In
   * place of one with a star, the profile's saved values are on the preset they were exactly, without a star, while
   * `shown` has it, though another device has updated it since.
   */
  function anchorOf(held: KeptValues, shown: readonly ValuesPreset[], base: string | null): SavedAnchor {
    const anchor = resolveAnchor(matchOf(held), shown, base);
    const { id, unchanged } = kind.preset.peek();
    const updatedSince = anchor.starred && unchanged && sameValues(held, kind.saved.peek()) && shown.some((preset) => preset.id === id);
    return updatedSince ? describePresetAnchor(id, shown, false) : anchor;
  }

  function settled(state: ValuesTabState): ValuesTabView {
    const held = kind.held.peek();
    const valuesChanged = !sameValues(held, kind.saved.peek());
    const presets = drafts.view(state);
    const { shownPresets } = presets;
    const match = matchOf(held);
    const anchor = anchorOf(held, shownPresets, state.headingPreset);
    const chosen = shownPresets.find((row) => row.id === state.chosenPreset);
    const own = shownPresets.find(match.isPresets);
    // No preset may hold Default's values, or another preset's, one the profile hides included, which it doesn't name.
    const hidden = state.presets.some((row) => !drafts.shown(state, row.id) && match.isPresets(row));
    const taken = match.isDefault
      ? `Change the ${words.holds} to save them as a preset.`
      : own
        ? `Preset "${own.name}" already has these ${words.holds}.`
        : hidden
          ? `A preset this profile hides already has these ${words.holds}.`
          : null;
    const problems = fields.problems.peek();
    const update = blockOf(problems, taken);
    return {
      ...state,
      ...presets,
      headingPreset: anchor.baseId,
      chosenPreset: chosen?.id ?? null,
      heading: presetHeading(anchor),
      unsaved: valuesChanged || presets.presetsChanged || state.owed || fields.typed.peek(),
      loadDisabled: chosen ? match.isPresets(chosen) : match.isDefault,
      ownPreset: own?.id ?? null,
      updateReasons: Object.fromEntries(
        state.presets.map((row) => [row.id, update.reason ?? (update.heldBy ? fields.heldReason(update.heldBy, "first") : null)])
      ),
      actions: {
        apply: presets.loop
          ? { disabled: false, heldBy: null, reason: presets.loop.text, blocked: { logText: presets.loop.logText } }
          : blockOf(problems, null),
        addPreset: presetActionBlock(
          ["newPresetName", ...Object.keys(problems)],
          ["newPresetName"],
          { ...problems, newPresetName: presets.newPresetNameProblem },
          taken
        ),
        updatePreset: chosen ? update : blockOf(problems, DEFAULT_FIXED_REASON)
      }
    };
  }

  /** An action's state, held by the first of the tab's fields with a problem unless `reason` disables it. */
  function blockOf(problems: Readonly<Record<string, FieldProblem | null>>, reason: string | null): PresetActionBlock<string> {
    return presetActionBlock(Object.keys(problems), [], problems, reason);
  }

  /** The presets' state with no changes, on the preset the profile remembers. */
  function starting(): ValuesTabState {
    return { ...drafts.start(savedPresets()), headingPreset: kind.preset.peek().id, chosenPreset: null, replaces: false, owed: false };
  }

  function startOver(): void {
    update(starting());
    drafts.startChoiceOver();
  }

  const view = signal<ValuesTabView>(settled(starting()));

  function update(change: Partial<ValuesTabState>): void {
    view.value = settled({ ...view.peek(), ...change });
  }

  // Everything else the tab shows follows.
  effect(() => {
    kind.held.value;
    kind.saved.value;
    kind.preset.value;
    fields.problems.value;
    fields.typed.value;
    store.activeProfile.value;
    store.profileHidden.value;
    store.profiles.value;
    store.newProfiles.value;
    untracked(() => update({}));
  });

  // Every loaded preset list is taken, a reload for a preset event or a resync included.
  store.presets.subscribe(() => untracked(() => drafts.takeLoaded()));

  // A profile's values put nothing of the tab's changes back, so the presets start over with them.
  store.on("profileRead", startOver);
  store.on("profileSwitched", startOver);

  values.onSave((savedKind, changes) => {
    if (savedKind === kind.kind && sending) {
      sending = mergeValues(sending, changes);
    }
  });

  /** Puts `next` in the tab, within a press. */
  function put(next: () => void): void {
    next();
    valuesPut();
  }

  /** Loads a preset's values into the tab, or Default's, which Apply then saves every one of. */
  function load(preset: ValuesPreset | undefined): void {
    put(() => kind.load(preset?.values ?? {}));
    update({ headingPreset: preset?.id ?? null, replaces: true });
  }

  /** Saves every one of the tab's values into the preset with this id, until Apply saves the list. */
  function updateInto(id: string): void {
    drafts.updateInto(id, (preset) => ({ ...preset, values: kind.held.peek() }));
    update({ replaces: true });
  }

  /**
   * Says whether the action can't proceed, once each value still being typed is taken. A disabled action does nothing;
   * a held one moves to the field that holds it, and Apply blocked by a loop of presets says why in a notice.
   */
  function blocked(action: PresetAction): boolean {
    fields.commit();
    const block = view.peek().actions[action];
    if (block.blocked) {
      void dialogs.notice(block.reason!, block.blocked.logText);
      return true;
    }
    if (block.heldBy) {
      // Before the move, which focuses the field at once, within the press.
      section.value = "values";
      fields.reveal.reveal(block.heldBy);
    }
    return block.disabled || block.heldBy !== null;
  }

  /** Whether the tab can save: the page holds the profile's values, and isn't switching, and the server can take them. */
  function canSave(): boolean {
    return !applying.peek() && !store.switchingProfile.peek() && store.profileReady.peek() && !store.noLibrary.peek();
  }

  /** Runs a save of the profile's values. */
  async function run(save: (id: string, movedOn: () => boolean) => Promise<void>): Promise<void> {
    const taken = values.taken();
    const movedOn = () => values.taken() !== taken || !store.profileReady.peek();
    applying.value = true;
    try {
      await save(store.activeProfileId.peek()!, movedOn);
    } finally {
      sending = null;
      applying.value = false;
    }
  }

  /** The values to save with the preset `presetId`, so the profile has exactly what the preset holds, but for the differences. */
  function replacement(held: KeptValues, presetId: string | null, presets: readonly ValuesPreset[]): ValuesSave {
    // A preset that is gone holds nothing to start from, so every value is sent.
    const own = presetId === null ? {} : (presets.find((preset) => preset.id === presetId)?.values ?? held);
    return { values: mergeValues(own, changedParts(kind.filled(own), held) as KeptValues), replacesAll: true, presetId };
  }

  async function save(id: string, movedOn: () => boolean): Promise<void> {
    const before = view.peek();
    sending = kind.held.peek();
    let headingPreset = before.headingPreset;
    if (before.presetsChanged) {
      const created = await drafts.save(movedOn);
      if (!created) {
        return;
      }
      headingPreset = headingPreset === null ? null : (created.get(headingPreset) ?? headingPreset);
      // The saved preset changes no longer say there is something to save, though the values may be the saved ones.
      update({ owed: before.replaces || headingPreset !== kind.preset.peek().id });
    }
    /** The tab's values as the save has them, or null when there were none to save. */
    let sent: KeptValues | null = null;
    const saved = await saves.saveValues({
      id,
      kind: kind.kind,
      movedOn,
      build() {
        const held = sending!;
        if (before.replaces || headingPreset !== kind.preset.peek().id) {
          sent = held;
          // The presets as they were just saved, with the ids the server gave the new ones.
          return replacement(held, headingPreset, view.peek().savedPresets);
        }
        const changes = changedParts(kind.saved.peek(), held) as KeptValues;
        if (Object.keys(changes).length === 0) {
          return null;
        }
        sent = held;
        return { values: changes };
      }
    });
    if (!saved || movedOn()) {
      return;
    }
    if (sent) {
      landed(sent, headingPreset);
    }
    update({ replaces: false, owed: false });
    drafts.startChoiceOver();
    if (before.presetsChanged) {
      void drafts.reload();
    }
    panel.closeIfOverlay();
    notifications.notify({ kind: "actions", text: words.applied, key: kind.kind });
    onApplied();
  }

  /** Takes `held` as saved with the preset, and whether it is that preset's, or Default's, as the page has it. */
  function landed(held: KeptValues, id: string | null): void {
    const match = matchOf(held);
    const own = view.peek().savedPresets.find((preset) => preset.id === id);
    kind.landed(held, { id, unchanged: id === null ? match.isDefault : !!own && match.isPresets(own) });
  }

  /**
   * Apply, in a preset row's menu: saves every one of the preset's values in the profile, with the preset, in one save,
   * and then they take effect, but for what the user changed meanwhile. A failure changes nothing on the page.
   */
  async function savePreset(preset: ValuesPreset, id: string, movedOn: () => boolean): Promise<void> {
    const before = kind.held.peek();
    const replace: ValuesSave = { values: preset.values, replacesAll: true, presetId: preset.id };
    if (!(await saves.saveValues({ id, kind: kind.kind, movedOn, build: () => replace })) || movedOn()) {
      return;
    }
    const changedSince = changedParts(before, kind.held.peek()) as KeptValues;
    landed(kind.filled(preset.values), preset.id);
    kind.load(mergeValues(kind.filled(preset.values), changedSince));
    update({ headingPreset: preset.id, replaces: false, owed: false });
    drafts.startChoiceOver();
    onApplied();
  }

  return {
    ...drafts.actions,
    words,
    section,
    view,
    holdsReload: computed(() => drafts.holdsReload(view.value) || fields.refused.value),
    applying,
    fields,

    open() {
      isOpen.value = true;
      if (!view.peek().unsaved && !applying.peek()) {
        startOver();
      } else if (section.peek() === "presets") {
        drafts.startChoiceOver();
      }
    },

    close() {
      isOpen.value = false;
      update({ presetEdit: null });
    },

    showSection(next) {
      const comesIntoView = next === "presets" && section.peek() !== "presets" && isOpen.peek();
      section.value = next;
      if (comesIntoView) {
        drafts.startChoiceOver();
      }
    },

    async apply() {
      if (canSave() && !blocked("apply") && view.peek().unsaved) {
        await run(save);
      }
    },

    discardChanges() {
      put(() => kind.discard());
      startOver();
    },

    loadPreset() {
      const { loadDisabled, presets, chosenPreset } = view.peek();
      if (!loadDisabled) {
        load(presets.find((preset) => preset.id === chosenPreset));
      }
    },

    updatePreset() {
      if (!blocked("updatePreset")) {
        updateInto(view.peek().chosenPreset!);
      }
    },

    addPreset() {
      if (blocked("addPreset")) {
        return;
      }
      const held = kind.held.peek();
      drafts.add((id, name) => ({ id, name, values: held }));
    },

    presetGroups(id) {
      const { presets, shownPresets, unsaved, ownPreset, updateReasons } = view.peek();
      const preset = presets.find((candidate) => candidate.id === id);
      if (!preset) {
        return null;
      }
      // Null for Default, and for saved values that would be on a starred preset.
      const inUse = anchorOf(kind.saved.peek(), shownPresets, null).baseId;
      return presetMenuGroups({
        name: preset.name,
        copyText,
        applying: applying.peek(),
        apply:
          inUse === id
            ? null
            : {
                icon: "check",
                pick: () => {
                  if (canSave() && !view.peek().unsaved) {
                    void run((profileId, movedOn) => savePreset(preset, profileId, movedOn));
                  }
                },
                disabledReason: store.switchingProfile.peek() ? SWITCHING_REASON : unsaved ? applyChangesFirstReason(words.tab) : null
              },
        holds: words.holds,
        own: ownPreset === id,
        load: () => load(preset),
        update: () => {
          if (!view.peek().updateReasons[id]) {
            updateInto(id);
          }
        },
        updateReason: updateReasons[id] ?? null,
        edit: () => drafts.actions.editPreset(id),
        remove: () => void drafts.actions.deletePreset(id)
      });
    }
  };
}

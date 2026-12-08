import { computed, signal, type ReadonlySignal } from "@preact/signals";
import { readWithNotice } from "../api/serverRequest";
import type { Dialogs } from "../dialogs/dialogs";
import { BULK_POPUP_KEY } from "../library/bulkActions";
import { METADATA_FIELDS, type ItemMetadata, type MetadataField } from "../library/itemMetadata";
import type { Notifications } from "../notifications/notifications";
import type { AppApi } from "../state/appApi";
import type { AppStore } from "../state/appStore";
import { countText } from "../text/countText";
import type { FieldProblem } from "../validation/fieldValidation";
import {
  changesAny,
  changesField,
  clearInDraft,
  metadataEdit,
  releaseDateProblem,
  startDraft,
  typeInDraft,
  type ItemStart,
  type MetadataDraft
} from "./metadataEdit";

/** Which of the Info tab's files an editor edits: Current file's or Selected file's. */
export type EditedSection = "current" | "selected";

/** What an editor edits: one item, with its values as the editor opened, or several items by their ids. */
export type EditedItems =
  | { kind: "item"; itemId: string; name: string; fileName: string; path: string; start: ItemMetadata }
  | { kind: "several"; itemIds: readonly string[] };

/** One section's editor as the tab shows it. */
export interface MetadataEditorView {
  items: EditedItems;
  draft: MetadataDraft;
  /** Each field Save changes, which for several items shows it as changed. */
  changes: Readonly<Record<MetadataField, boolean>>;
  /** Whether Save changes anything: the orange dot. */
  unsaved: boolean;
  releaseDateProblem: FieldProblem | null;
  /** Why Save is disabled, or null while it can save. */
  saveReason: string | null;
}

/** Save's tooltip while no field would change. */
export const NO_METADATA_CHANGE_REASON = "Change a field first";

/** Save's tooltip while its request is on its way. */
export const SAVING_REASON = "Saving…";

/** The failure the notice names, before the server's reason. */
export const METADATA_UPDATE_FAILED = "Metadata update failed";

/**
 * The Info tab's metadata editors, one for Current file and one for Selected file, each open from its Edit until Save
 * lands or Discard changes. An editor for one item starts at its values, an item without a title its Title at its file's
 * name, and saves only the fields changed; one for several starts every field at Keep current and saves only the fields
 * typed in or cleared. Each holds its own items, so a new playing item or a load of the tab never changes what it edits.
 */
export interface MetadataEditor {
  readonly current: ReadonlySignal<MetadataEditorView | null>;
  readonly selected: ReadonlySignal<MetadataEditorView | null>;
  /** Whether either editor holds changes, which the Info tab's icon marks with a dot. */
  readonly unsaved: ReadonlySignal<boolean>;
  /** Opens the section's editor on `items`, dropping what it held. */
  open(section: EditedSection, items: EditedItems): void;
  /** Gives Selected file's editor for several items the items a selection now holds, keeping what was typed. */
  follow(itemIds: readonly string[]): void;
  type(section: EditedSection, field: MetadataField, text: string): void;
  /** For several items: X clears the field on every item, `cleared`, and undo goes back to Keep current. */
  clear(section: EditedSection, field: MetadataField, cleared: boolean): void;
  cancel(section: EditedSection): void;
  /** Saves the fields the editor changes, and closes it once the server takes them. */
  save(section: EditedSection): Promise<void>;
}

export interface MetadataEditorOptions {
  store: Pick<AppStore, "identity">;
  api: Pick<AppApi, "postJson">;
  dialogs: Pick<Dialogs, "notice">;
  notifications: Pick<Notifications, "notify">;
}

interface EditorState {
  items: EditedItems;
  draft: MetadataDraft;
  saving: boolean;
}

export function createMetadataEditor(options: MetadataEditorOptions): MetadataEditor {
  const { store, api, dialogs, notifications } = options;
  const states = { current: signal<EditorState | null>(null), selected: signal<EditorState | null>(null) };

  /** What Save compares the fields with: one item as the editor opened on it, or none for several. */
  function startOf(items: EditedItems): ItemStart | null {
    return items.kind === "item" ? { metadata: items.start, fileName: items.fileName } : null;
  }

  function viewOf(state: EditorState | null): MetadataEditorView | null {
    if (!state) {
      return null;
    }
    const start = startOf(state.items);
    const changes = Object.fromEntries(METADATA_FIELDS.map(({ field }) => [field, changesField(state.draft, start, field)]));
    const unsaved = changesAny(state.draft, start);
    const problem = releaseDateProblem(state.draft);
    return {
      items: state.items,
      draft: state.draft,
      changes: changes as Record<MetadataField, boolean>,
      unsaved,
      releaseDateProblem: problem,
      saveReason: state.saving ? SAVING_REASON : problem ? problem.message : unsaved ? null : NO_METADATA_CHANGE_REASON
    };
  }

  const current = computed(() => viewOf(states.current.value));
  const selected = computed(() => viewOf(states.selected.value));

  function change(section: EditedSection, next: (state: EditorState) => EditorState): void {
    const state = states[section].peek();
    if (state && !state.saving) {
      states[section].value = next(state);
    }
  }

  async function send(items: EditedItems, edit: NonNullable<ReturnType<typeof metadataEdit>>): Promise<boolean> {
    const clientId = store.identity.clientId;
    if (items.kind === "item") {
      const answer = await readWithNotice(dialogs, METADATA_UPDATE_FAILED, () =>
        api.postJson("/api/metadata", { itemId: items.itemId, metadata: edit, clientId })
      );
      return answer !== null;
    }
    const answer = await readWithNotice(dialogs, METADATA_UPDATE_FAILED, () =>
      api.postJson("/api/bulk/metadata", { itemIds: [...items.itemIds], metadata: edit, clientId })
    );
    if (answer) {
      notifications.notify({ kind: "actions", text: `Saved the metadata of ${countText(answer.count, "item")}.`, key: BULK_POPUP_KEY });
    }
    return answer !== null;
  }

  return {
    current,
    selected,
    unsaved: computed(() => (current.value?.unsaved ?? false) || (selected.value?.unsaved ?? false)),

    open(section, items) {
      states[section].value = { items, draft: startDraft(startOf(items)), saving: false };
    },

    follow(itemIds) {
      change("selected", (state) => (state.items.kind === "several" ? { ...state, items: { kind: "several", itemIds } } : state));
    },

    type(section, field, text) {
      change(section, (state) => ({ ...state, draft: typeInDraft(state.draft, field, text) }));
    },

    clear(section, field, cleared) {
      change(section, (state) => ({ ...state, draft: clearInDraft(state.draft, field, cleared) }));
    },

    cancel(section) {
      states[section].value = null;
    },

    async save(section) {
      const state = states[section].peek();
      const edit = state && !state.saving && changesAny(state.draft, startOf(state.items)) ? metadataEdit(state.draft, startOf(state.items)) : null;
      if (!state || !edit) {
        return;
      }
      states[section].value = { ...state, saving: true };
      const saved = await send(state.items, edit);
      // A save that lands closes the editor, and one that fails keeps what was typed.
      const now = states[section].peek();
      if (now?.saving) {
        states[section].value = saved ? null : { ...now, saving: false };
      }
    }
  };
}

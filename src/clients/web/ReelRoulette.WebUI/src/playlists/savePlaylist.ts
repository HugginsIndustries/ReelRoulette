import { computed, signal, type ReadonlySignal } from "@preact/signals";
import { findById } from "../saved/savedNames";
import type { AppStore } from "../state/appStore";
import { isFlagged, type FieldProblem } from "../validation/fieldValidation";
import type { ApiPlaylist } from "./playlists";

/** Save Playlist while it's open. */
export interface SavePlaylistView {
  /** The playlist to save over, or null for a new playlist. */
  targetId: string | null;
  /** The new playlist's name. */
  name: string;
  /** The new playlist's name's problem, and none while saving over a playlist. */
  problem: FieldProblem | null;
  flagged: boolean;
  /** The filter preset chosen, or null for Default. */
  filterPresetId: string | null;
}

/**
 * Save Playlist, which Save playlist on the Queue subtab's bar opens: it saves the queue as a new playlist, or over one
 * the profile shows, with a filter preset, as `docs/design.md`'s A playlist is edited through the queue says.
 */
export interface SavePlaylist {
  /** The dialog, while it's open. */
  readonly view: ReadonlySignal<SavePlaylistView | null>;
  /** The dialog is open, which a reload would lose. */
  readonly holdsReload: ReadonlySignal<boolean>;
  /** Opens on the loaded playlist, or on a new playlist with none loaded, and the filter preset the Library shows. */
  open(): void;
  /** Chooses the playlist to save over, or null for a new playlist. */
  chooseTarget(id: string | null): void;
  typeName(text: string): void;
  chooseFilterPreset(id: string | null): void;
  /**
   * Saves the queue, and the filter preset, over a playlist only when it differs from the playlist's as the profile shows
   * it, so a preset the profile hides stays the playlist's unless another is chosen. The playlist saved becomes the loaded
   * one, and the dialog closes. A failure, or the question about hidden files cancelled, keeps it open.
   */
  save(): Promise<void>;
  cancel(): void;
}

export interface SavePlaylistOptions {
  store: Pick<AppStore, "activePresetId">;
  /** The playlists the profile shows, in order. */
  shown: ReadonlySignal<readonly ApiPlaylist[]>;
  loaded: ReadonlySignal<ApiPlaylist | null>;
  /** A new playlist's name's problem, or null. */
  nameProblem(name: string): FieldProblem | null;
  /** The filter preset `id` as the profile shows it: itself while the profile shows it, or else null, for Default. */
  shownPreset(id: string | null): string | null;
  /** Saves the queue as a new playlist, which becomes the loaded one, answering it, or null once its failure shows. */
  add(name: string, filterPresetId: string | null): Promise<ApiPlaylist | null>;
  /**
   * Saves the queue over `playlist`, with `filterPreset` unless null, answering it, or null once its question is
   * cancelled or its failure shows.
   */
  saveOver(playlist: ApiPlaylist, filterPreset: { presetId: string | null } | null): Promise<ApiPlaylist | null>;
}

export function createSavePlaylist(options: SavePlaylistOptions): SavePlaylist {
  const { store, shown } = options;
  const state = signal<Pick<SavePlaylistView, "targetId" | "name" | "filterPresetId"> | null>(null);

  const view = computed<SavePlaylistView | null>(() => {
    const current = state.value;
    if (!current) {
      return null;
    }
    // A playlist another device deletes meanwhile leaves a new one to save.
    const targetId = current.targetId !== null && findById(shown.value, current.targetId) ? current.targetId : null;
    const problem = targetId === null ? options.nameProblem(current.name) : null;
    return { ...current, targetId, problem, flagged: isFlagged(problem) };
  });

  function change(next: Partial<Pick<SavePlaylistView, "targetId" | "name" | "filterPresetId">>): void {
    const current = state.peek();
    if (current) {
      state.value = { ...current, ...next };
    }
  }

  return {
    view,
    holdsReload: computed(() => state.value !== null),

    open() {
      state.value = { targetId: options.loaded.peek()?.id ?? null, name: "", filterPresetId: options.shownPreset(store.activePresetId.peek()) };
    },

    chooseTarget(id) {
      change({ targetId: id });
    },

    typeName(text) {
      change({ name: text });
    },

    chooseFilterPreset(id) {
      change({ filterPresetId: id });
    },

    async save() {
      const current = view.peek();
      if (!current || current.problem !== null) {
        return;
      }
      const target = current.targetId === null ? null : findById(shown.peek(), current.targetId)!;
      const { filterPresetId } = current;
      const saved = target
        ? await options.saveOver(target, filterPresetId === options.shownPreset(target.filterPresetId) ? null : { presetId: filterPresetId })
        : await options.add(current.name.trim(), filterPresetId);
      if (saved) {
        state.value = null;
      }
    },

    cancel() {
      state.value = null;
    }
  };
}

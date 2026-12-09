import { requestFailure, UnauthorizedError, type RequestFailure } from "../api/serverRequest";
import type { SetVisibilityRequest } from "../profiles/profileVisibility";
import { isUncategorizedCategoryId, UNCATEGORIZED_CATEGORY_ID } from "../tags/uncategorized";
import { mergeLibraryItemTags } from "./libraryQuerySession";

export type TagSaveCategory = {
  id: string;
  name: string;
  sortOrder: number;
};

/**
 * A change to a tag, by its id: a new tag, with the id the app made for it; a rename, a move to another category, or
 * both, which merges it into the tag of its name in the category it ends in, a null name or category keeping the tag's
 * own, so a move keeps a rename another device made meanwhile; or a delete.
 */
export type TagChangeStep =
  | { kind: "create-tag"; id: string; name: string; categoryId: string }
  | { kind: "update-tag"; id: string; name: string | null; categoryId: string | null }
  | { kind: "delete-tag"; id: string };

/** A category's delete, which moves its tags to Uncategorized, each merging into a tag of its name there. */
export type CategoryDeleteStep = { kind: "delete-category"; categoryId: string };

/** A change to the catalog that lands as it is sent, a tag's or a category's delete, which Save sends in the order made. */
export type CatalogChangeStep = TagChangeStep | CategoryDeleteStep;

/** One request of a save. */
export type TagSaveStep =
  | { kind: "upsert-category"; id: string; name: string; sortOrder: number }
  | CatalogChangeStep
  | { kind: "set-visibility"; request: SetVisibilityRequest }
  | { kind: "apply-item-tags"; itemIds: string[]; addTagIds: string[]; removeTagIds: string[] }
  | { kind: "apply-auto-tag"; assignments: AutoTagSaveAssignment[] };

/** A tag to add to items, both by id, as their tiles and the save's own events name them. */
export type AutoTagSaveAssignment = { tagId: string; itemIds: string[] };

export type TagSavePlanInput = {
  baselineCategories: readonly TagSaveCategory[];
  /** The categories in the order shown. */
  displayCategories: readonly TagSaveCategory[];
  /**
   * The tags to create, update, and delete, and the categories to delete, in the order the changes were made, which
   * Save keeps, since each lands as it is sent: a new tag can take the name a rename before it freed, a rename onto a
   * new tag's name merges into it, and a category's delete merges only the tags it holds by then into Uncategorized's.
   */
  catalogChanges: readonly CatalogChangeStep[];
  /** The Show in choices to save, sent once the catalog's tags and categories are as the save leaves them, or none. */
  visibility?: SetVisibilityRequest | null;
  itemIds: readonly string[];
  addTagIds: readonly string[];
  removeTagIds: readonly string[];
  autoTagAssignments: readonly { tagId: string; itemIds: readonly string[] }[];
};

export type TaggedItem = {
  id: string;
  tagIds: string[];
};

export type TagEcho = {
  itemIds: readonly string[];
  addedTagIds: readonly string[];
  removedTagIds: readonly string[];
  subsetIds?: boolean;
};

export type TagEchoDecision = {
  skipPatch: boolean;
  reload: boolean;
};

export type TagSaveRun = {
  ok: boolean;
  accepted: TagSaveStep[];
  failed: TagSaveStep | null;
  /**
   * Why the failed step failed, naming it as "{step} failed", worded as `requestFailure` words it. Null when every step
   * was taken, and when the server answered 401, whose pairing prompt is the only thing to show.
   */
  failure: RequestFailure | null;
};

export interface TagSaveClient {
  /** Sends one step. A request that fails, or that the server refuses, throws. */
  post(step: TagSaveStep): Promise<void>;
  /** Names the step in its failure, such as "Tag apply". */
  label(step: TagSaveStep): string;
}



function sameCategoryName(left: string, right: string): boolean {
  return left.trim() === right.trim();
}

export function planTagEditorSave(input: TagSavePlanInput): TagSaveStep[] {
  const steps: TagSaveStep[] = [];
  const baselineById = new Map(input.baselineCategories.map((category) => [category.id.trim().toLowerCase(), category]));
  const baselineIndex = new Map<string, number>();
  for (const category of input.baselineCategories) {
    const id = category.id.trim();
    if (!id || isUncategorizedCategoryId(id) || baselineIndex.has(id.toLowerCase())) {
      continue;
    }
    baselineIndex.set(id.toLowerCase(), baselineIndex.size);
  }
  const displayCategories = input.displayCategories.filter((category) => {
    const id = category.id.trim();
    return id && !isUncategorizedCategoryId(id);
  });
  displayCategories.forEach((category, index) => {
    const id = category.id.trim();
    const baseline = baselineById.get(id.toLowerCase());
    const previousIndex = baselineIndex.get(id.toLowerCase());
    const changed = baseline == null
      || !sameCategoryName(baseline.name, category.name)
      || previousIndex !== index;
    if (!changed) {
      return;
    }
    steps.push({ kind: "upsert-category", id, name: category.name.trim(), sortOrder: index });
  });

  for (const change of input.catalogChanges) {
    if (change.kind === "delete-category") {
      const categoryId = change.categoryId.trim();
      if (categoryId && !isUncategorizedCategoryId(categoryId)) {
        steps.push({ kind: "delete-category", categoryId });
      }
      continue;
    }
    const id = change.id.trim();
    if (!id) {
      continue;
    }
    if (change.kind === "delete-tag") {
      steps.push({ kind: "delete-tag", id });
      continue;
    }
    const name = change.name?.trim() ?? null;
    if (change.kind === "create-tag") {
      if (name) {
        steps.push({ kind: "create-tag", id, name, categoryId: change.categoryId || UNCATEGORIZED_CATEGORY_ID });
      }
      continue;
    }
    if (name !== "" && (name !== null || change.categoryId !== null)) {
      steps.push({ kind: "update-tag", id, name, categoryId: change.categoryId });
    }
  }

  if (input.visibility) {
    steps.push({ kind: "set-visibility", request: input.visibility });
  }

  const itemIds = input.itemIds.map((id) => id.trim()).filter(Boolean);
  const addTagIds = input.addTagIds.map((id) => id.trim()).filter(Boolean);
  const removeTagIds = input.removeTagIds.map((id) => id.trim()).filter(Boolean);
  if (itemIds.length > 0 && (addTagIds.length > 0 || removeTagIds.length > 0)) {
    steps.push({ kind: "apply-item-tags", itemIds, addTagIds, removeTagIds });
  }

  const assignments = input.autoTagAssignments
    .map((assignment) => ({
      tagId: assignment.tagId.trim(),
      itemIds: assignment.itemIds.map((id) => id.trim()).filter(Boolean)
    }))
    .filter((assignment) => assignment.tagId && assignment.itemIds.length > 0);
  if (assignments.length > 0) {
    steps.push({ kind: "apply-auto-tag", assignments });
  }

  return steps;
}

/** Sends the steps in order, stopping at the first one that fails, with the error of that step only. */
export async function runTagEditorSave(steps: readonly TagSaveStep[], client: TagSaveClient): Promise<TagSaveRun> {
  const accepted: TagSaveStep[] = [];
  for (const step of steps) {
    try {
      await client.post(step);
    } catch (error) {
      const failure = error instanceof UnauthorizedError ? null : requestFailure(`${client.label(step)} failed`, error);
      return { ok: false, accepted, failed: step, failure };
    }
    accepted.push(step);
  }
  return { ok: true, accepted, failed: null, failure: null };
}

/** The ids, trimmed, without blank ones, to look tiles up in. Item ids match exactly, as the server sends them. */
function idSet(ids: readonly string[]): Set<string> {
  return new Set(ids.map((id) => id.trim()).filter(Boolean));
}

export type TagUndo = {
  itemId: string;
  remove: string[];
  add: string[];
};

export function applyTagSaveLocally(items: TaggedItem[], steps: readonly TagSaveStep[]): void {
  recordTagSave(items, steps);
}

export function recordTagSave(items: TaggedItem[], steps: readonly TagSaveStep[]): TagUndo[][] {
  return steps.map((step) => recordTagStep(items, step));
}

/**
 * A step's change to the loaded items, with how to undo it. Only adds and removes change an item: a tag's rename or move
 * leaves the id items hold, a merge reaches them with the catalog's event, and a deleted tag's id stays, unnamed.
 */
function recordTagStep(items: TaggedItem[], step: TagSaveStep): TagUndo[] {
  const undos: TagUndo[] = [];
  if (step.kind === "apply-item-tags") {
    const ids = idSet(step.itemIds);
    for (const item of items) {
      if (!ids.has(item.id.trim())) {
        continue;
      }
      const before = item.tagIds.slice();
      item.tagIds = mergeLibraryItemTags(item.tagIds, step.addTagIds, step.removeTagIds);
      recordChange(undos, item, before);
    }
    return undos;
  }
  if (step.kind === "apply-auto-tag") {
    for (const assignment of step.assignments) {
      const ids = idSet(assignment.itemIds);
      for (const item of items) {
        if (!ids.has(item.id.trim())) {
          continue;
        }
        const before = item.tagIds.slice();
        item.tagIds = mergeLibraryItemTags(item.tagIds, [assignment.tagId], []);
        recordChange(undos, item, before);
      }
    }
  }
  return undos;
}

function recordChange(undos: TagUndo[], item: TaggedItem, before: readonly string[]): void {
  const removed = before.filter((id) => !item.tagIds.includes(id));
  const added = item.tagIds.filter((id) => !before.includes(id));
  if (removed.length === 0 && added.length === 0) {
    return;
  }
  undos.push({ itemId: item.id, remove: added, add: removed });
}

export function undoTagChanges(items: TaggedItem[], undos: readonly TagUndo[]): void {
  for (const undo of undos) {
    for (const item of items) {
      if (item.id.trim() !== undo.itemId.trim()) {
        continue;
      }
      item.tagIds = mergeLibraryItemTags(item.tagIds, undo.add, undo.remove);
    }
  }
}

export type TagSaveAppliedTag = {
  tagId: string;
  changedItemIds: readonly string[];
};

/** The ids, trimmed, without blank ones, and each once, in their order. */
function distinctIds(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

/** The ids, trimmed and each once, sorted, for comparing two lists of item ids. */
function idKeys(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => String(value ?? "").trim()).filter(Boolean))].sort();
}

function sameList(left: readonly string[], right: readonly string[], keys: (values: readonly string[]) => string[]): boolean {
  const a = keys(left);
  const b = keys(right);
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function matchesEcho(expected: TagEcho, incoming: TagEcho): boolean {
  if (!sameList(expected.addedTagIds, incoming.addedTagIds, idKeys) || !sameList(expected.removedTagIds, incoming.removedTagIds, idKeys)) {
    return false;
  }
  if (!expected.subsetIds) {
    return sameList(expected.itemIds, incoming.itemIds, idKeys);
  }
  const incomingIds = idKeys(incoming.itemIds);
  if (incomingIds.length === 0) {
    return false;
  }
  const expectedIds = new Set(idKeys(expected.itemIds));
  return incomingIds.every((id) => expectedIds.has(id));
}

export type TagSaveHandle = { id: number };

type PendingEcho = { echo: TagEcho; seen: boolean; confirmed: boolean; stepIndex: number; undos: TagUndo[] };
type PendingSave = {
  handle: TagSaveHandle;
  steps: TagSaveStep[];
  undos: TagUndo[][];
  echoes: PendingEcho[];
  forceReload: boolean;
  tagFilterCanChangeMembership: boolean;
  reloadDone: boolean;
  httpDone: boolean;
  folded: boolean;
};

export function createTagSaveSession() {
  const saves: PendingSave[] = [];
  let baseline: TaggedItem[] = [];
  let nextId = 0;

  function copyItems(items: readonly TaggedItem[]): TaggedItem[] {
    return items.map((item) => ({
      id: item.id,
      tagIds: item.tagIds.slice()
    }));
  }

  function fold(save: PendingSave): void {
    if (save.folded) {
      return;
    }
    applyTagSaveLocally(baseline, save.steps);
    save.folded = true;
  }

  function find(handle: TagSaveHandle): PendingSave | undefined {
    return saves.find((save) => save.handle.id === handle.id);
  }

  function findEcho(echo: TagEcho): { save: PendingSave; slot: PendingEcho } | null {
    let best: { save: PendingSave; slot: PendingEcho } | null = null;
    let bestCount = Number.POSITIVE_INFINITY;
    for (const save of saves) {
      for (const slot of save.echoes) {
        if (slot.seen || !matchesEcho(slot.echo, echo)) {
          continue;
        }
        const count = idKeys(slot.echo.itemIds).length;
        if (count >= bestCount) {
          continue;
        }
        best = { save, slot };
        bestCount = count;
      }
    }
    return best;
  }

  /** A save is finished once it has landed and every event it waits for has come or been given up on. */
  function finished(save: PendingSave): boolean {
    return save.httpDone && save.echoes.every((slot) => slot.seen);
  }

  function dropIfFinished(save: PendingSave): void {
    if (finished(save)) {
      const index = saves.indexOf(save);
      if (index >= 0) {
        saves.splice(index, 1);
      }
    }
  }

  /** Drops every finished save, so later projections no longer apply it. */
  function sweep(): void {
    for (let index = saves.length - 1; index >= 0; index -= 1) {
      const save = saves[index];
      if (save && finished(save)) {
        saves.splice(index, 1);
      }
    }
  }

  function project(items: TaggedItem[]): void {
    for (const save of saves.slice()) {
      applyTagSaveLocally(items, save.steps);
    }
  }

  return {
    begin(items: TaggedItem[], steps: readonly TagSaveStep[], forceReload = false, tagFilterCanChangeMembership = false): TagSaveHandle {
      if (saves.length === 0) {
        baseline = copyItems(items);
      }
      const undos = recordTagSave(items, steps);
      const handle = { id: ++nextId };
      saves.push({
        handle,
        steps: steps.slice(),
        undos,
        echoes: buildPendingEchoes(steps, undos),
        forceReload,
        tagFilterCanChangeMembership,
        reloadDone: false,
        httpDone: false,
        folded: false
      });
      return handle;
    },
    fail(handle: TagSaveHandle, items: TaggedItem[], accepted: readonly TagSaveStep[]): boolean {
      const save = find(handle);
      if (!save || save.httpDone) {
        return false;
      }
      project(items);
      let rolledBack = false;
      for (let stepIndex = save.undos.length - 1; stepIndex >= accepted.length; stepIndex -= 1) {
        const slots = save.echoes.filter((slot) => slot.stepIndex === stepIndex);
        if (slots.length === 0) {
          const stepUndo = save.undos[stepIndex] ?? [];
          if (stepUndo.length > 0) {
            undoTagChanges(items, stepUndo.slice().reverse());
          }
          rolledBack = true;
          continue;
        }
        let stepFailed = false;
        for (let slotIndex = slots.length - 1; slotIndex >= 0; slotIndex -= 1) {
          const slot = slots[slotIndex];
          if (!slot || slot.confirmed) {
            continue;
          }
          stepFailed = true;
          if (slot.undos.length > 0) {
            undoTagChanges(items, slot.undos.slice().reverse());
          }
        }
        if (stepFailed) {
          rolledBack = true;
        }
      }
      save.steps = accepted.slice();
      fold(save);
      const index = saves.indexOf(save);
      if (index >= 0) {
        saves.splice(index, 1);
      }
      return rolledBack;
    },
    project,
    sweep,
    /**
     * Stops waiting for every event not yet come, as after a resync, which may have replaced them, such as an
     * item-tags event past 1,000 items, and drops the saves that have landed. A forgotten event isn't confirmed, so a
     * save that then fails still rolls its change back. Without this, a landed save whose event never comes would stay,
     * and each later projection would put its tags back on tiles another device has since changed.
     */
    forgetEchoes(): void {
      for (const save of saves) {
        for (const slot of save.echoes) {
          slot.seen = true;
        }
      }
      sweep();
    },
    noteAutoTagResult(handle: TagSaveHandle, applied: readonly TagSaveAppliedTag[]): void {
      const save = find(handle);
      if (!save) {
        return;
      }
      const changedByTag = new Map<string, Set<string>>();
      for (const row of applied) {
        const key = row.tagId.trim();
        if (!key) {
          continue;
        }
        let ids = changedByTag.get(key);
        if (!ids) {
          ids = new Set<string>();
          changedByTag.set(key, ids);
        }
        for (const id of idKeys(row.changedItemIds)) {
          ids.add(id);
        }
      }
      for (const slot of save.echoes) {
        if (slot.seen || !slot.echo.subsetIds) {
          continue;
        }
        const tags = idKeys(slot.echo.addedTagIds);
        const ids = tags.length === 1 ? changedByTag.get(tags[0] ?? "") : undefined;
        if (!ids || !idKeys(slot.echo.itemIds).some((id) => ids.has(id))) {
          slot.seen = true;
        }
      }
      dropIfFinished(save);
    },
    succeed(handle: TagSaveHandle, reloadOnLand: boolean): TagEchoDecision {
      const save = find(handle);
      if (!save || save.httpDone) {
        return { skipPatch: true, reload: false };
      }
      const reload = (save.forceReload || reloadOnLand || save.tagFilterCanChangeMembership) && !save.reloadDone;
      if (reload) {
        save.reloadDone = true;
      }
      save.httpDone = true;
      fold(save);
      dropIfFinished(save);
      return { skipPatch: true, reload };
    },
    onEcho(echo: TagEcho, reloadOnLand: boolean): TagEchoDecision {
      const match = findEcho(echo);
      if (!match) {
        return { skipPatch: false, reload: false };
      }
      match.slot.seen = true;
      match.slot.confirmed = true;
      const reload = (match.save.forceReload || reloadOnLand || match.save.tagFilterCanChangeMembership) && !match.save.reloadDone;
      if (reload) {
        match.save.reloadDone = true;
      }
      return { skipPatch: true, reload };
    }
  };
}

function buildPendingEchoes(steps: readonly TagSaveStep[], undos: TagUndo[][]): PendingEcho[] {
  const echoes: PendingEcho[] = [];
  steps.forEach((step, stepIndex) => {
    const stepUndos = undos[stepIndex] ?? [];
    if (step.kind === "apply-item-tags") {
      echoes.push({
        echo: { itemIds: step.itemIds, addedTagIds: step.addTagIds, removedTagIds: step.removeTagIds },
        seen: false,
        confirmed: false,
        stepIndex,
        undos: stepUndos.slice()
      });
      return;
    }
    if (step.kind === "apply-auto-tag") {
      const pool = stepUndos.slice();
      for (const assignment of step.assignments) {
        const tagId = assignment.tagId.trim();
        if (!tagId) {
          continue;
        }
        const itemIds = distinctIds(assignment.itemIds);
        if (itemIds.length === 0) {
          continue;
        }
        const mine: TagUndo[] = [];
        for (let index = pool.length - 1; index >= 0; index -= 1) {
          const undo = pool[index];
          if (undo && undo.remove.includes(tagId)) {
            mine.push(undo);
            pool.splice(index, 1);
          }
        }
        mine.reverse();
        echoes.push({
          echo: { itemIds, addedTagIds: [tagId], removedTagIds: [], subsetIds: true },
          seen: false,
          confirmed: false,
          stepIndex,
          undos: mine
        });
      }
      return;
    }
  });
  return echoes;
}

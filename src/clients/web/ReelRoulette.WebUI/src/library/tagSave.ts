import { requestFailure, UnauthorizedError, type RequestFailure } from "../api/serverRequest";
import { tagFold, type SetVisibilityRequest } from "../profiles/profileVisibility";
import { isUncategorizedCategoryId, UNCATEGORIZED_CATEGORY_ID } from "../tags/uncategorized";
import { mergeLibraryItemTags } from "./libraryQuerySession";

export type TagSaveCategory = {
  id: string;
  name: string;
  sortOrder: number;
};

/**
 * One request of a save. A new category's or tag's `onlyProfileId`, the creation question's "Only this profile", is
 * there only when it was given.
 */
export type TagSaveStep =
  | { kind: "upsert-category"; id: string; name: string; sortOrder: number; onlyProfileId?: string }
  | { kind: "delete-category"; categoryId: string }
  | { kind: "upsert-tag"; name: string; categoryId: string; onlyProfileId?: string }
  | { kind: "rename-tag"; oldName: string; newName: string; newCategoryId: string | null }
  | { kind: "delete-tag"; name: string }
  | { kind: "set-visibility"; request: SetVisibilityRequest }
  | { kind: "apply-item-tags"; itemIds: string[]; addTags: string[]; removeTags: string[] }
  | { kind: "apply-auto-tag"; assignments: AutoTagSaveAssignment[] };

/** The request names the files by path. Their item ids match tiles and the save's own events. */
export type AutoTagSaveAssignment = { tagName: string; itemPaths: string[]; itemIds: string[] };

export type TagSavePlanInput = {
  baselineCategories: readonly TagSaveCategory[];
  /** The categories in the order shown, a new one with the creation question's answer when it chose one profile. */
  displayCategories: readonly (TagSaveCategory & { onlyProfileId?: string | null })[];
  deleteCategoryIds: readonly string[];
  /** The tags to create or move, a new one with the creation question's answer when it chose one profile. */
  upsertTags: readonly { name: string; categoryId: string; onlyProfileId?: string | null }[];
  renameTags: readonly { oldName: string; newName: string; newCategoryId: string | null }[];
  deleteTags: readonly { name: string }[];
  /** The Show in choices to save, sent once the catalog's tags and categories have their final names, or none. */
  visibility?: SetVisibilityRequest | null;
  itemIds: readonly string[];
  addTags: readonly string[];
  removeTags: readonly string[];
  autoTagAssignments: readonly { tagName: string; itemPaths: readonly string[]; itemIds: readonly string[] }[];
};

export type TaggedItem = {
  id: string;
  tags: string[];
};

export type TagEcho = {
  itemIds: readonly string[];
  addedTags: readonly string[];
  removedTags: readonly string[];
  subsetIds?: boolean;
  supersetIds?: boolean;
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
    steps.push({
      kind: "upsert-category",
      id,
      name: category.name.trim(),
      sortOrder: index,
      ...(category.onlyProfileId ? { onlyProfileId: category.onlyProfileId } : {})
    });
  });

  for (const categoryId of input.deleteCategoryIds) {
    const id = categoryId.trim();
    if (!id || isUncategorizedCategoryId(id)) {
      continue;
    }
    steps.push({ kind: "delete-category", categoryId: id });
  }

  for (const tag of input.upsertTags) {
    const name = tag.name.trim();
    if (!name) {
      continue;
    }
    steps.push({
      kind: "upsert-tag",
      name,
      categoryId: tag.categoryId || UNCATEGORIZED_CATEGORY_ID,
      ...(tag.onlyProfileId ? { onlyProfileId: tag.onlyProfileId } : {})
    });
  }

  for (const rename of input.renameTags) {
    const oldName = rename.oldName.trim();
    const newName = rename.newName.trim();
    if (!oldName || !newName) {
      continue;
    }
    steps.push({
      kind: "rename-tag",
      oldName,
      newName,
      newCategoryId: rename.newCategoryId
    });
  }

  for (const tag of input.deleteTags) {
    const name = tag.name.trim();
    if (!name) {
      continue;
    }
    steps.push({ kind: "delete-tag", name });
  }

  if (input.visibility) {
    steps.push({ kind: "set-visibility", request: input.visibility });
  }

  const itemIds = input.itemIds.map((id) => id.trim()).filter(Boolean);
  const addTags = input.addTags.map((tag) => tag.trim()).filter(Boolean);
  const removeTags = input.removeTags.map((tag) => tag.trim()).filter(Boolean);
  if (itemIds.length > 0 && (addTags.length > 0 || removeTags.length > 0)) {
    steps.push({ kind: "apply-item-tags", itemIds, addTags, removeTags });
  }

  const assignments = input.autoTagAssignments
    .map((assignment) => ({
      tagName: assignment.tagName.trim(),
      itemPaths: assignment.itemPaths.map((path) => path.trim()).filter(Boolean),
      itemIds: assignment.itemIds.map((id) => id.trim()).filter(Boolean)
    }))
    .filter((assignment) => assignment.tagName && assignment.itemPaths.length > 0);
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

function hasTag(tags: readonly string[], name: string): boolean {
  const key = tagFold(name);
  return tags.some((tag) => tagFold(tag) === key);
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

function recordTagStep(items: TaggedItem[], step: TagSaveStep): TagUndo[] {
  const undos: TagUndo[] = [];
  if (step.kind === "rename-tag") {
    for (const item of items) {
      if (!hasTag(item.tags, step.oldName)) {
        continue;
      }
      const before = item.tags.slice();
      item.tags = mergeLibraryItemTags(
        mergeLibraryItemTags(item.tags, [], [step.oldName]),
        [step.newName],
        []
      );
      recordChange(undos, item, before);
    }
    return undos;
  }
  if (step.kind === "delete-tag") {
    for (const item of items) {
      if (!hasTag(item.tags, step.name)) {
        continue;
      }
      const before = item.tags.slice();
      item.tags = mergeLibraryItemTags(item.tags, [], [step.name]);
      recordChange(undos, item, before);
    }
    return undos;
  }
  if (step.kind === "apply-item-tags") {
    const ids = idSet(step.itemIds);
    for (const item of items) {
      if (!ids.has(item.id.trim())) {
        continue;
      }
      const before = item.tags.slice();
      item.tags = mergeLibraryItemTags(item.tags, step.addTags, step.removeTags);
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
        const before = item.tags.slice();
        item.tags = mergeLibraryItemTags(item.tags, [assignment.tagName], []);
        recordChange(undos, item, before);
      }
    }
  }
  return undos;
}

function recordChange(undos: TagUndo[], item: TaggedItem, before: readonly string[]): void {
  const removed = before.filter((tag) => !hasTag(item.tags, tag));
  const added = item.tags.filter((tag) => !hasTag(before, tag));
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
      item.tags = mergeLibraryItemTags(item.tags, undo.add, undo.remove);
    }
  }
}

export type IncomingItemTags = {
  resolvedItemIds?: readonly string[] | null;
  addedTags?: readonly string[] | null;
  removedTags?: readonly string[] | null;
  catalogReplacedTag?: string | null;
  catalogReplacementTag?: string | null;
};

export type IncomingTagHandling = {
  hadTagFilter: boolean;
  reloadBecauseFilterCleared: boolean;
};

export function handleIncomingItemTags(
  payload: IncomingItemTags,
  actions: {
    tagFilterCanChangeMembership(): boolean;
    retarget(step: TagSaveStep): void;
    afterRetarget(handling: IncomingTagHandling): void;
  }
): void {
  const hadTagFilter = actions.tagFilterCanChangeMembership();
  const step = catalogRetargetStep(payload);
  if (step) {
    actions.retarget(step);
  }
  const stillHasTagFilter = actions.tagFilterCanChangeMembership();
  actions.afterRetarget({
    hadTagFilter,
    reloadBecauseFilterCleared: hadTagFilter && !stillHasTagFilter
  });
}

function catalogRetargetStep(payload: IncomingItemTags): TagSaveStep | null {
  const oldName = String(payload.catalogReplacedTag ?? "").trim();
  if (!oldName) {
    return null;
  }
  const newName = String(payload.catalogReplacementTag ?? "").trim();
  if (!newName) {
    return { kind: "delete-tag", name: oldName };
  }
  return { kind: "rename-tag", oldName, newName, newCategoryId: null };
}

/**
 * Renames or removes a renamed or deleted tag in a filter's included and excluded tags, in place, and says whether it
 * changed either. Names compare trimmed and folded, as the catalog does. Each list that held a renamed tag keeps one
 * entry for the new name, where the first entry with either name was. A rename to the same name, as a move to another
 * category sends, changes nothing, while one that only changes the case rewrites the entry. Its counterpart is the
 * server's FilterTagRevision, and both are locked to shared/fixtures/filter-tag-retarget.json.
 */
export function retargetTagFilter(selected: string[], excluded: string[], step: TagSaveStep): boolean {
  if (step.kind === "rename-tag") {
    const selectedChanged = replaceFilterTag(selected, step.oldName, step.newName);
    const excludedChanged = replaceFilterTag(excluded, step.oldName, step.newName);
    return selectedChanged || excludedChanged;
  }
  if (step.kind === "delete-tag") {
    const selectedChanged = removeFilterTag(selected, step.name);
    const excludedChanged = removeFilterTag(excluded, step.name);
    return selectedChanged || excludedChanged;
  }
  return false;
}

function replaceFilterTag(tags: string[], oldName: string, newName: string): boolean {
  const next = newName.trim();
  const oldKey = tagFold(oldName);
  const newKey = tagFold(newName);
  if (oldName.trim() === next || !tags.some((tag) => tagFold(tag) === oldKey && tag !== next)) {
    return false;
  }
  const hasEitherName = (tag: string) => [oldKey, newKey].includes(tagFold(tag));
  const first = tags.findIndex(hasEitherName);
  const kept = tags.filter((tag) => !hasEitherName(tag));
  kept.splice(first, 0, next);
  tags.splice(0, tags.length, ...kept);
  return true;
}

function removeFilterTag(tags: string[], name: string): boolean {
  const key = tagFold(name);
  const kept = tags.filter((tag) => tagFold(tag) !== key);
  const changed = kept.length < tags.length;
  tags.splice(0, tags.length, ...kept);
  return changed;
}

export type TagSaveAppliedTag = {
  tagName: string;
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

/** The tag names, trimmed, in lower case and each once, sorted, for comparing two lists of tags. */
function tagKeys(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = String(value ?? "").trim();
    if (!trimmed) {
      continue;
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(key);
  }
  result.sort();
  return result;
}

function sameList(left: readonly string[], right: readonly string[], keys: (values: readonly string[]) => string[]): boolean {
  const a = keys(left);
  const b = keys(right);
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function matchesEcho(expected: TagEcho, incoming: TagEcho): boolean {
  if (!sameList(expected.addedTags, incoming.addedTags, tagKeys) || !sameList(expected.removedTags, incoming.removedTags, tagKeys)) {
    return false;
  }
  if (expected.supersetIds) {
    const expectedIds = idKeys(expected.itemIds);
    if (expectedIds.length === 0) {
      return false;
    }
    const incomingIds = new Set(idKeys(incoming.itemIds));
    return expectedIds.every((id) => incomingIds.has(id));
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
      tags: item.tags.slice()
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

  function findEcho(echo: TagEcho, superset: boolean): { save: PendingSave; slot: PendingEcho } | null {
    let best: { save: PendingSave; slot: PendingEcho } | null = null;
    let bestCount = Number.POSITIVE_INFINITY;
    for (const save of saves) {
      for (const slot of save.echoes) {
        if (slot.seen || Boolean(slot.echo.supersetIds) !== superset || !matchesEcho(slot.echo, echo)) {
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
        const tags = tagKeys([row.tagName]);
        if (tags.length !== 1) {
          continue;
        }
        const key = tags[0] ?? "";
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
        const tags = tagKeys(slot.echo.addedTags);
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
      const match = findEcho(echo, false) ?? findEcho(echo, true);
      if (!match) {
        return { skipPatch: false, reload: false };
      }
      match.slot.seen = true;
      match.slot.confirmed = true;
      if (match.slot.echo.supersetIds) {
        return { skipPatch: false, reload: false };
      }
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
        echo: { itemIds: step.itemIds, addedTags: step.addTags, removedTags: step.removeTags },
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
        const tagName = assignment.tagName.trim();
        if (!tagName) {
          continue;
        }
        const itemIds = distinctIds(assignment.itemIds);
        if (itemIds.length === 0) {
          continue;
        }
        const mine: TagUndo[] = [];
        for (let index = pool.length - 1; index >= 0; index -= 1) {
          const undo = pool[index];
          if (undo && hasTag(undo.remove, tagName)) {
            mine.push(undo);
            pool.splice(index, 1);
          }
        }
        mine.reverse();
        echoes.push({
          echo: { itemIds, addedTags: [tagName], removedTags: [], subsetIds: true },
          seen: false,
          confirmed: false,
          stepIndex,
          undos: mine
        });
      }
      return;
    }
    if (step.kind !== "rename-tag" && step.kind !== "delete-tag") {
      return;
    }
    const ids = [...new Set(stepUndos.map((undo) => undo.itemId.trim()).filter(Boolean))];
    if (ids.length === 0) {
      return;
    }
    const added = step.kind === "rename-tag" ? [step.newName.trim()].filter(Boolean) : [];
    const removed = step.kind === "rename-tag" ? [step.oldName.trim()].filter(Boolean) : [step.name.trim()].filter(Boolean);
    echoes.push({
      echo: { itemIds: ids, addedTags: added, removedTags: removed, supersetIds: true },
      seen: false,
      confirmed: false,
      stepIndex,
      undos: stepUndos.slice()
    });
  });
  return echoes;
}

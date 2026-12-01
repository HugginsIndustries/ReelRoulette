import { computed, signal, type ReadonlySignal } from "@preact/signals";
import type { ShowInChoice, ShowInPress } from "../profiles/profileVisibility";
import type { TagEditor } from "./tagEditor";
import type { TagEditDraft } from "./tagEditorModel";
import type { TagSelection } from "./tagSelection";

/** What Edit {n} Tags shows. */
export interface TagsEditView {
  count: number;
  /** The tags started in different categories, so Category has Keep current. */
  keepsCurrent: boolean;
  /** The category every tag goes in, or null for Keep current. */
  categoryId: string | null;
  /** Each tag's Show in. */
  showIn: ShowInChoice[];
}

/** Edit {n} Tags, which edits the selected tags and closes once selection ends or the Tags tab hides. */
export interface TagsEdit {
  /** Null while the dialog is closed. */
  readonly view: ReadonlySignal<TagsEditView | null>;
  open(): void;
  /** Takes the category chosen, or null for Keep current. */
  chooseCategory(categoryId: string | null): void;
  pressShowIn(press: ShowInPress): void;
  /** Holds the edits for the Tags tab's Save, and ends selection. */
  save(): void;
  cancel(): void;
  /** Asks first, then deletes the tags, which ends selection. */
  deleteTags(): Promise<void>;
}

export interface TagsEditOptions {
  tagEditor: Pick<TagEditor, "isOpen" | "startTagEdits" | "holdTagEdits" | "deleteTags">;
  tagSelection: Pick<TagSelection, "active" | "tags" | "clear">;
}

export function createTagsEdit({ tagEditor, tagSelection }: TagsEditOptions): TagsEdit {
  /** Each tag's own edit, or none while the dialog is closed. */
  const edits = signal<readonly TagEditDraft[]>([]);

  function change(edit: (draft: TagEditDraft) => Partial<TagEditDraft>): void {
    edits.value = edits.peek().map((draft) => ({ ...draft, ...edit(draft) }));
  }

  function cancel(): void {
    edits.value = [];
  }

  for (const open of [tagSelection.active, tagEditor.isOpen]) {
    open.subscribe((isOpen) => {
      if (!isOpen) {
        cancel();
      }
    });
  }

  return {
    view: computed(() => {
      const [first, ...rest] = edits.value;
      return first
        ? {
            count: edits.value.length,
            keepsCurrent: rest.some((draft) => draft.oldCategoryId !== first.oldCategoryId),
            categoryId: rest.every((draft) => draft.categoryId === first.categoryId) ? first.categoryId : null,
            showIn: edits.value.map((draft) => draft.showIn)
          }
        : null;
    }),

    open() {
      edits.value = tagEditor.startTagEdits(tagSelection.tags().map((tag) => tag.name));
    },

    chooseCategory: (categoryId) => change((draft) => ({ categoryId: categoryId ?? draft.oldCategoryId })),
    pressShowIn: (press) => change((draft) => ({ showIn: press(draft.showIn) })),

    save() {
      tagEditor.holdTagEdits(edits.peek());
      tagSelection.clear();
    },

    cancel,
    deleteTags: () => tagEditor.deleteTags(edits.peek().map((draft) => draft.oldName))
  };
}

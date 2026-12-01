import { useRef } from "preact/hooks";
import type { TagEditorView } from "../tags/tagEditor";
import type { TagCategory as CatalogCategory, TagCategoryRow, TagChipRow } from "../tags/tagEditorModel";
import { useApp } from "./appContext";
import { EditDialog, NameDialog } from "./Dialog";
import { ValidatedField } from "./FieldValidation";
import { Icon } from "./Icon";
import { useMenuSurface } from "./Menu";
import { DragHandle, useReorder, type Reorder } from "./Reorder";
import { ShowIn } from "./ShowIn";
import { TagCategory, tagsInUse } from "./TagCategory";

/**
 * The Tags tab's tag editor, with its Edit Tag, Edit {n} Tags, Edit Category, and New Category dialogs, and the button
 * that opens Auto Tag over the whole page. The panel shows and hides the tab, which is empty until it first opens. The
 * dialogs render after it rather than inside, so the editor's own styles don't reach them.
 */
export function TagEditor() {
  const { tagEditor } = useApp();
  const view = tagEditor.view.value;
  // Every category shown but Uncategorized, which stays last, moves by its drag handle, the drop counted among them.
  const movable = (view?.categories ?? []).filter((category) => !category.uncategorized);
  const reorder = useReorder({
    keys: movable.map((category) => category.id),
    nameOf: (id) => movable.find((category) => category.id === id)?.name ?? "",
    onMove: (from, to) => tagEditor.moveCategory(movable[from]!.id, to)
  });
  const saveClass = view?.savePending ? "icon-btn has-pending" : "icon-btn";
  return (
    <>
      <div id="tag-editor" class="tag-editor">
        <div class="tag-editor-header">
          <h2>Tag Editor</h2>
          <button id="tag-editor-autotag-btn" class="icon-btn" type="button" title="Auto Tag" aria-label="Auto Tag" onClick={() => tagEditor.openAutoTag()}><Icon name="auto_awesome" /></button>
        </div>
        <p id="tag-editor-target" class="tags-target" title={view?.editingForTitle ?? undefined} hidden={!view?.editingFor}>
          {view?.editingFor ? <>Editing tags for <b>{view.editingFor}</b></> : null}
        </p>
        <div id="tag-editor-body" class="tag-editor-body themed-scrollbar">
          {/* With no tag to show, as in an empty library or a profile that hides every tag, it says so over any categories. */}
          {view?.categories && !view.categories.some((category) => category.chips.length > 0) ? <p class="filter-hint">No tags yet.</p> : null}
          {view?.categories ? view.categories.map((category) => <Category key={category.id} category={category} reorder={reorder} several={view.editsSeveral} />) : view?.noModel ? "No tag model available." : null}
        </div>
        <div class="tag-editor-footer">
          <div class="tag-editor-footer-row">
            <button id="tag-editor-add-category-btn" class="icon-btn" type="button" title="Add category" aria-label="Add category" onClick={() => tagEditor.addCategory()}><Icon name="add" /></button>
            <select id="tag-editor-category-select" class="ctl" aria-label="Category for new tag" value={view?.newTagCategoryId} onChange={(event) => tagEditor.chooseNewTagCategory(event.currentTarget.value)}>
              <CategoryOptions options={view?.categoryOptions ?? []} />
            </select>
          </div>
          <div class="tag-editor-footer-row">
            <ValidatedField problem={view?.newTagProblem ?? null} flagged={view?.newTagFlagged ?? false} reveal={{ from: tagEditor.reveal, field: "newTag" }}>
              {(control) => (
                <input
                  {...control}
                  id="tag-editor-new-tag"
                  class="ctl"
                  type="text"
                  placeholder="New tag name"
                  aria-label="New tag name"
                  autocomplete="off"
                  value={view?.newTagName ?? ""}
                  onInput={(event) => tagEditor.typeNewTag(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    // Enter adds the tag while Add tag is enabled, and otherwise does nothing.
                    if (event.key === "Enter") {
                      event.preventDefault();
                      if (view && !view.addTagDisabled) {
                        void tagEditor.addTag();
                      }
                    }
                  }}
                />
              )}
            </ValidatedField>
            <button id="tag-editor-add-tag-btn" class="icon-btn" type="button" title="Add tag" aria-label="Add tag" disabled={!view || view.addTagDisabled} onClick={() => void tagEditor.addTag()}><Icon name="add" /></button>
            <button id="tag-editor-discard-btn" class="icon-btn" type="button" title="Discard changes" aria-label="Discard changes" disabled={!view?.savePending} onClick={() => tagEditor.discardChanges()}><Icon name="undo" /></button>
            <button id="tag-editor-apply-btn" class={saveClass} type="button" title="Save" aria-label="Save" disabled={view ? !view.savePending : undefined} onClick={() => tagEditor.save()}><Icon name="save" /><span class="unsaved-dot" hidden={!view?.savePending}></span></button>
          </div>
        </div>
      </div>
      {view?.editing && view.edit ? <EditTagDialog view={view} /> : null}
      <EditTagsDialog options={view?.categoryOptions ?? []} />
      {view?.categoryEdit ? <EditCategoryDialog view={view} /> : null}
      {view?.newCategory ? <NewCategoryDialog view={view} /> : null}
    </>
  );
}

function CategoryOptions({ options }: { options: readonly CatalogCategory[] }) {
  return (
    <>
      {options.map((option) => (
        <option key={option.id} value={option.id}>{option.name}</option>
      ))}
    </>
  );
}

/**
 * A category, which moves by its drag handle; Uncategorized's handle is dimmed, since it stays last. Its header's menu
 * selects its tags, adds a new one to it, edits it, copies its name, or deletes it. Its count's tooltip says whose tags
 * they are: the selected items' while `several`, or the item's.
 */
function Category({ category, reorder, several }: { category: TagCategoryRow; reorder: Reorder; several: boolean }) {
  const { tagEditor, tagMenus } = useApp();
  const fixed = category.uncategorized;
  return (
    <TagCategory
      name={category.name}
      collapsed={category.collapsed}
      inUse={category.inUse}
      inUseTitle={tagsInUse(category.inUse, several ? "on the selected items" : "on this item")}
      unsaved={category.unsaved}
      onToggle={() => tagEditor.toggleCategory(category.id)}
      handle={fixed ? <DragHandle fixed="Uncategorized stays last" /> : <DragHandle control={reorder.handle(category.id)} />}
      menu={() => tagMenus.categoryGroups(category)}
      class={reorder.dragging === category.id ? "is-dragging" : undefined}
      sectionRef={fixed ? undefined : reorder.row(category.id)}
    >
      {category.chips.map((chip) => (
        <Chip key={chip.name} chip={chip} several={several} />
      ))}
    </TagCategory>
  );
}

/**
 * A tag: green when every item being edited has it and orange when only some do, with only the add and remove that
 * would change something for them, and a menu that selects it, filters by it, edits it, copies its name, or deletes
 * it. They say "items" while the tab edits the selected items, `several`. While selecting tags, or while it has neither,
 * it shows a check icon in their place, as wide as one of them, and a click anywhere on it selects or deselects it.
 */
function Chip({ chip, several }: { chip: TagChipRow; several: boolean }) {
  const { tagEditor, tagMenus, tagSelection } = useApp();
  const element = useRef<HTMLDivElement>(null);
  useMenuSurface(element, () => tagMenus.tagGroups(chip));
  const noun = several ? "items" : "item";
  const showsCheck = tagSelection.active.value || (!chip.canAdd && !chip.canRemove);
  // Renders again with each change to what is selected.
  tagSelection.version.value;
  const selected = tagSelection.has(chip.name);
  return (
    <div
      class={["tag-chip", chip.state, "menu-surface", showsCheck ? "shows-check" : "", selected ? "is-selected" : ""].filter(Boolean).join(" ")}
      ref={element}
      onClick={(event) => {
        // Add and Remove keep their own click.
        if (!(event.target as Element).closest("button")) {
          tagSelection.click(chip.name, event, showsCheck);
        }
      }}
    >
      <span class="tag-chip-label">{chip.name}</span>
      {showsCheck ? <Icon name="check_circle" class="is-filled tag-chip-check" /> : null}
      {!showsCheck && chip.canAdd ? (
        <button class={chip.pending === "add" ? "icon-btn icon-btn-on-color is-selected" : "icon-btn icon-btn-on-color"} type="button" title={`Add to ${noun}`} aria-label={`Add to ${noun} ${chip.name}`} onClick={() => tagEditor.toggleTag(chip.name, "add")}><Icon name="add" /></button>
      ) : null}
      {!showsCheck && chip.canRemove ? (
        <button class={chip.pending === "remove" ? "icon-btn icon-btn-on-color is-selected" : "icon-btn icon-btn-on-color"} type="button" title={`Remove from ${noun}`} aria-label={`Remove from ${noun} ${chip.name}`} onClick={() => tagEditor.toggleTag(chip.name, "remove")}><Icon name="remove" /></button>
      ) : null}
    </div>
  );
}

function EditTagDialog({ view }: { view: TagEditorView }) {
  const { tagEditor } = useApp();
  const edit = view.edit!;
  return (
    <NameDialog
      title="Edit Tag"
      label="Tag Name"
      fieldId="tag-edit-name"
      saveId="tag-edit-save-btn"
      value={edit.name}
      problem={view.editNameProblem}
      flagged={view.editNameFlagged}
      onInput={(text) => tagEditor.typeEditName(text)}
      onSave={() => tagEditor.saveEdit()}
      onCancel={() => tagEditor.cancelEdit()}
      onDelete={() => void tagEditor.deleteEditedTag()}
    >
      <CategoryField value={edit.categoryId} options={view.editCategoryOptions} onChange={(id) => tagEditor.chooseEditCategory(id)} />
      <ShowIn kind="tag" choices={[edit.showIn]} onPress={(press) => tagEditor.chooseEditShowIn(press(edit.showIn))} />
    </NameDialog>
  );
}

/** Edit {n} Tags, for the selected tags: their category and their Show in, with no name, while it is open. */
function EditTagsDialog({ options }: { options: readonly CatalogCategory[] }) {
  const { tagsEdit } = useApp();
  const view = tagsEdit.view.value;
  return view ? (
    <EditDialog
      title={`Edit ${view.count} Tags`}
      saveId="tag-edit-save-btn"
      onSave={tagsEdit.save}
      onCancel={tagsEdit.cancel}
      onDelete={() => void tagsEdit.deleteTags()}
    >
      <CategoryField value={view.categoryId ?? ""} options={options} keepsCurrent={view.keepsCurrent} onChange={(id) => tagsEdit.chooseCategory(id || null)} />
      <ShowIn kind="tag" choices={view.showIn} onPress={tagsEdit.pressShowIn} />
    </EditDialog>
  ) : null;
}

interface CategoryFieldProps {
  value: string;
  options: readonly CatalogCategory[];
  /** Keep current, an empty value, comes first. */
  keepsCurrent?: boolean;
  onChange: (categoryId: string) => void;
}

/** Category, in Edit Tag and Edit {n} Tags. */
function CategoryField({ value, options, keepsCurrent, onChange }: CategoryFieldProps) {
  return (
    <>
      <label for="tag-edit-category">Category</label>
      <select id="tag-edit-category" class="ctl" value={value} onChange={(event) => onChange(event.currentTarget.value)}>
        {keepsCurrent ? <option value="">Keep current</option> : null}
        <CategoryOptions options={options} />
      </select>
    </>
  );
}

function EditCategoryDialog({ view }: { view: TagEditorView }) {
  const { tagEditor } = useApp();
  const edit = view.categoryEdit!;
  return (
    <NameDialog
      title="Edit Category"
      label="Category Name"
      fieldId="tag-category-edit-name"
      saveId="tag-category-edit-save-btn"
      value={edit.name}
      problem={view.categoryEditProblem}
      flagged={view.categoryEditFlagged}
      onInput={(text) => tagEditor.typeCategoryName(text)}
      onSave={() => tagEditor.saveCategoryEdit()}
      onCancel={() => tagEditor.cancelCategoryEdit()}
      onDelete={() => void tagEditor.deleteEditedCategory()}
    >
      <ShowIn kind="category" choices={[edit.showIn]} onPress={(press) => tagEditor.chooseCategoryShowIn(press(edit.showIn))} />
    </NameDialog>
  );
}

function NewCategoryDialog({ view }: { view: TagEditorView }) {
  const { tagEditor } = useApp();
  return (
    <NameDialog
      title="New Category"
      label="Category Name"
      fieldId="tag-new-category-name"
      saveId="tag-new-category-save-btn"
      value={view.newCategory!.name}
      problem={view.newCategoryProblem}
      flagged={view.newCategoryFlagged}
      onInput={(text) => tagEditor.typeNewCategoryName(text)}
      onSave={() => void tagEditor.saveNewCategory()}
      onCancel={() => tagEditor.cancelNewCategory()}
    />
  );
}

import type { ComponentChildren } from "preact";
import { useCallback, useRef } from "preact/hooks";
import type { ShowInChoice, VisibilityKind } from "../profiles/profileVisibility";
import type { SavedEntry } from "../saved/savedNames";
import type { FieldProblem } from "../validation/fieldValidation";
import { NameDialog } from "./Dialog";
import { HeldButton, ValidatedField, type HeldButtonProps } from "./FieldValidation";
import { useMenuSurface } from "./Menu";
import type { MenuGroups } from "./menuModel";
import { DragHandle, useReorder, type Reorder } from "./Reorder";
import { ShowIn } from "./ShowIn";

/** An action's state for its button. */
export type HeldActionState = Pick<HeldButtonProps, "disabled" | "heldReason" | "disabledReason" | "blockedReason">;

/** `state`, or disabled while `reason` says why, whatever the state. */
export function blockedBy(reason: string | null, state: HeldActionState): HeldActionState {
  return reason ? { disabled: true, heldReason: null, disabledReason: reason } : state;
}

/** What a kind of saved entry is called: in lower case, as names and ids use it, and capitalized, as headings do. */
export interface SavedWords {
  noun: string;
  Noun: string;
}

export interface SavedSectionProps {
  /** The tab's element id, which the Choose dropdown's starts with. */
  id: string;
  /** What the section's other ids start with. */
  prefix: string;
  words: SavedWords;
  /** The entries the active profile shows, in order. */
  entries: readonly SavedEntry[];
  /** What a new entry is made from, as "Create New {Noun} From" ends, such as "Current Filter" or "Queue". */
  madeFrom: string;
  /**
   * The first option, for no entry, such as the presets' Default, which Load and Update then name. Without it, the
   * dropdown shows `placeholder` in its box while no entry is chosen, which can't be chosen again, and with no entries
   * to choose, `noEntries`, disabled.
   */
  defaultName?: string;
  placeholder?: string;
  noEntries?: string;
  /** The entry chosen, or null for the first option. */
  chosen: string | null;
  newName: string;
  /** Why Load, Update, Add, and the drag handles can't be used now, such as Apply saving, or null. */
  block: string | null;
  load: { disabled: boolean; reason: string | null };
  update: HeldActionState;
  add: HeldActionState;
  nameProblem: FieldProblem | null;
  nameFlagged: boolean;
  /** What Manage says with no entries to list. Defaults to "No {noun}s". */
  emptyText?: string;
  onChoose(value: string): void;
  onLoad(): void;
  onUpdate(): void;
  onTypeName(text: string): void;
  onAdd(): void;
  /** A drag moved the entry at `from` among those listed to `to`. */
  onMove(from: number, to: number): void;
  /** An entry's menu. */
  menu(id: string): MenuGroups | null;
  /** The buttons at an entry's right, after its name. */
  rowButtons?(entry: SavedEntry): ComponentChildren;
}

/**
 * A tab's section of saved entries, such as presets: Choose, with Load and Update for the entry chosen, Create New, which
 * names a new entry, and Manage, which lists the entries to reorder by dragging, each with its menu.
 */
export function SavedSection(props: SavedSectionProps) {
  const { prefix, entries, chosen, block } = props;
  const { noun, Noun } = props.words;
  const ids = entries.map((entry) => entry.id);
  const nameOf = (id: string) => entries.find((entry) => entry.id === id)?.name ?? id;
  // What Load and Update act on.
  const acts = chosen === null && props.defaultName !== undefined ? props.defaultName : noun;
  const load = `Load ${acts}`;
  const reorder = useReorder({ keys: ids, nameOf, onMove: (from, to) => props.onMove(from, to) });
  const nothingToChoose = props.defaultName === undefined && entries.length === 0;
  return (
    <>
      <div class="filter-section">
        <h3>Choose {Noun}</h3>
        <div class="filter-row choose-saved-row">
          <select id={`${props.id}-${noun}-select`} class="ctl grow" aria-label={`Choose ${noun}`} value={chosen ?? ""} disabled={nothingToChoose} onChange={(event) => props.onChoose(event.currentTarget.value)}>
            {props.defaultName !== undefined ? (
              <option value="">{props.defaultName}</option>
            ) : nothingToChoose ? (
              <option value="">{props.noEntries}</option>
            ) : chosen === null ? (
              <option value="" disabled>
                {props.placeholder}
              </option>
            ) : null}
            {entries.map((entry) => (
              <option key={entry.id} value={entry.id}>{entry.name}</option>
            ))}
          </select>
          <button type="button" id={`${prefix}-load-${noun}-btn`} class="icon-btn" aria-label={load} title={block ?? props.load.reason ?? load} disabled={props.load.disabled || block !== null} onClick={() => props.onLoad()}>
            <span class="material-symbol-icon">sync</span>
          </button>
          <HeldButton id={`${prefix}-update-${noun}-btn`} class="icon-btn" label={`Update ${acts}`} heldDot {...blockedBy(block, props.update)} onClick={() => props.onUpdate()}>
            <span class="material-symbol-icon">save</span>
          </HeldButton>
        </div>
      </div>
      <div class="filter-section">
        <h3>
          Create New {Noun} From {props.madeFrom}
        </h3>
        <div class="filter-row">
          <ValidatedField class="new-saved-field" problem={props.nameProblem} flagged={props.nameFlagged}>
            {(control) => (
              <input {...control} type="text" id={`${prefix}-new-${noun}-name`} class="ctl" aria-label={`New ${noun} name`} placeholder={`Enter ${noun} name`} autocomplete="off" value={props.newName} onInput={(event) => props.onTypeName(event.currentTarget.value)} />
            )}
          </ValidatedField>
          <HeldButton id={`${prefix}-add-${noun}-btn`} class="icon-btn" label={`Add ${noun}`} heldDot {...blockedBy(block, props.add)} onClick={() => props.onAdd()}>
            <span class="material-symbol-icon">add</span>
          </HeldButton>
        </div>
      </div>
      <div class="filter-section">
        <h3>Manage {Noun}s</h3>
        <div class="saved-list themed-scrollbar">
          {entries.length > 0 ? (
            entries.map((entry) => <SavedRow key={entry.id} entry={entry} reorder={reorder} block={block} menu={props.menu} buttons={props.rowButtons?.(entry)} />)
          ) : (
            <span class="filter-hint">{props.emptyText ?? `No ${noun}s`}</span>
          )}
        </div>
      </div>
    </>
  );
}

interface SavedRowProps {
  entry: SavedEntry;
  reorder: Reorder;
  /** Why it can't be dragged, or null. */
  block: string | null;
  menu: SavedSectionProps["menu"];
  buttons: ComponentChildren;
}

/** An entry in Manage: its drag handle, its name, and any buttons after it, and its menu. */
function SavedRow({ entry, reorder, block, menu, buttons }: SavedRowProps) {
  const element = useRef<HTMLDivElement | null>(null);
  const rowRef = reorder.row(entry.id);
  const ref = useCallback(
    (row: HTMLDivElement | null) => {
      element.current = row;
      rowRef(row);
    },
    [rowRef]
  );
  useMenuSurface(element, () => menu(entry.id));
  return (
    <div ref={ref} class={reorder.dragging === entry.id ? "saved-row menu-surface is-dragging" : "saved-row menu-surface"}>
      {block ? <DragHandle fixed={block} /> : <DragHandle control={reorder.handle(entry.id)} />}
      <span class="saved-name">{entry.name}</span>
      {buttons}
    </div>
  );
}

export interface EditSavedDialogProps {
  /** What the dialog's ids start with. */
  prefix: string;
  words: SavedWords;
  /** The kind Show in sets the visibility of. */
  kind: VisibilityKind;
  name: string;
  nameProblem: FieldProblem | null;
  nameFlagged: boolean;
  showIn: ShowInChoice;
  onTypeName(text: string): void;
  onShowIn(choice: ShowInChoice): void;
  onSave(): void;
  onCancel(): void;
  /** Delete, which asks first. */
  onDelete(): void;
  /** Fields between the name and Show in. */
  children?: ComponentChildren;
}

/**
 * Edit {Noun}: renames an entry and chooses the profiles that show it, with any fields of its own, or deletes it after
 * asking. It renders after its tab rather than inside it, so the dialog's own styles apply and not the tab's.
 */
export function EditSavedDialog(props: EditSavedDialogProps) {
  const { prefix, showIn } = props;
  const { noun, Noun } = props.words;
  return (
    <NameDialog
      title={`Edit ${Noun}`}
      label={`${Noun} Name`}
      fieldId={`${prefix}-${noun}-edit-name`}
      saveId={`${prefix}-${noun}-edit-save-btn`}
      value={props.name}
      problem={props.nameProblem}
      flagged={props.nameFlagged}
      onInput={(text) => props.onTypeName(text)}
      onSave={() => props.onSave()}
      onCancel={() => props.onCancel()}
      onDelete={() => props.onDelete()}
    >
      {props.children}
      <ShowIn kind={props.kind} choices={[showIn]} onPress={(press) => props.onShowIn(press(showIn))} />
    </NameDialog>
  );
}

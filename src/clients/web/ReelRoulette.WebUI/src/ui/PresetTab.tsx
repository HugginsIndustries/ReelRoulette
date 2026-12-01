import type { ComponentChildren } from "preact";
import { useCallback, useRef } from "preact/hooks";
import type { PresetActionBlock, PresetActions, PresetDraftState, PresetDraftView } from "../presets/presetDrafts";
import { DEFAULT_PRESET_NAME, type PresetBase } from "../presets/presetNames";
import { APPLYING_REASON, SWITCHING_REASON } from "../profiles/profiles";
import type { FieldProblem } from "../validation/fieldValidation";
import { useApp } from "./appContext";
import { NameDialog } from "./Dialog";
import { HeldButton, ValidatedField, type HeldButtonProps } from "./FieldValidation";
import { useMenuSurface } from "./Menu";
import type { MenuGroups } from "./menuModel";
import { DragHandle, useReorder, type Reorder } from "./Reorder";
import { ShowIn } from "./ShowIn";
import { TextTabs, type TextTab } from "./TextTabs";

/** An action's state for its button. */
export type HeldActionState = Pick<HeldButtonProps, "disabled" | "heldReason" | "disabledReason" | "blockedReason">;

/**
 * An action's state for its button: disabled, with why when no field says it, held by a field elsewhere, as `heldReason`
 * says, or, for Apply, blocked by presets that would take each other's names or what they hold.
 */
export function heldAction<F extends string>(block: PresetActionBlock<F> | undefined, heldReason: (field: F) => string): HeldActionState {
  return {
    disabled: block?.disabled ?? false,
    heldReason: block?.heldBy ? heldReason(block.heldBy) : null,
    disabledReason: block?.reason ?? null,
    blockedReason: block?.blocked ? (block.reason ?? null) : null
  };
}

/** `state`, or disabled while `reason` says why, whatever the state. */
function blockedBy(reason: string | null, state: HeldActionState): HeldActionState {
  return reason ? { disabled: true, heldReason: null, disabledReason: reason } : state;
}

export interface PresetTabProps<T extends string> {
  /** The tab's element id, which its heading's starts with. */
  id: string;
  /** What its buttons' ids start with. */
  prefix: string;
  /** The preset the tab is on, starred while it differs. */
  heading: string;
  sections: readonly TextTab<T>[];
  /** The section shown. */
  active: T;
  /** The strip of sections' name, such as "Filter sections". */
  sectionsLabel: string;
  onShow(section: T): void;
  /** The tab holds changes, which Apply's dot shows, and without which Discard changes and Apply are disabled. */
  unsaved: boolean;
  /** Apply is saving, which disables it and Discard changes. */
  applying: boolean;
  apply: HeldActionState;
  onDiscard(): void;
  onApply(): void;
  /** The footer's buttons before Discard changes. */
  footer?: ComponentChildren;
  /** The sections' bodies. */
  children: ComponentChildren;
}

/**
 * A panel tab whose changes wait for Apply and that has presets: its heading names its preset, above its sections as
 * text tabs, and Discard changes and Apply are at its foot. Both are disabled while Apply is saving, and Apply while a
 * profile switch is loading.
 */
export function PresetTab<T extends string>(props: PresetTabProps<T>) {
  const { id, prefix, unsaved, applying } = props;
  const { store } = useApp();
  const apply = blockedBy(applying ? APPLYING_REASON : store.switchingProfile.value ? SWITCHING_REASON : null, {
    ...props.apply,
    disabled: !unsaved || props.apply.disabled
  });
  return (
    <div id={id} class="preset-tab">
      <div class="preset-tab-header">
        <h2 id={`${id}-heading`}>{props.heading}</h2>
      </div>
      <TextTabs class="preset-tab-sections" label={props.sectionsLabel} tabs={props.sections} active={props.active} onShow={props.onShow} />
      {props.children}
      <div class="preset-tab-footer">
        {props.footer}
        <button id={`${prefix}-discard-btn`} class="icon-btn" type="button" title={applying ? APPLYING_REASON : "Discard changes"} aria-label="Discard changes" disabled={!unsaved || applying} onClick={() => props.onDiscard()}>
          <span class="material-symbol-icon">undo</span>
        </button>
        <HeldButton id={`${prefix}-apply-btn`} class={unsaved ? "icon-btn has-pending" : "icon-btn"} label="Apply" dot={unsaved} {...apply} onClick={() => props.onApply()}>
          <span class="material-symbol-icon">save</span>
        </HeldButton>
      </div>
    </div>
  );
}

export interface PresetsSectionProps {
  /** The tab's element id, which Choose Preset's starts with. */
  id: string;
  /** What the section's other ids start with. */
  prefix: string;
  presets: Pick<PresetDraftState<PresetBase> & PresetDraftView<PresetBase>, "shownPresets" | "chosenPreset" | "newPresetName">;
  /** What the tab holds, as "Create New Preset From Current" ends, such as "Filter". */
  holds: string;
  /** Apply is saving, which disables all that loads or changes presets, so they stay as it saves them. */
  applying: boolean;
  /** Load would leave the tab as it is. */
  loadDisabled: boolean;
  update: HeldActionState;
  add: HeldActionState;
  nameProblem: FieldProblem | null;
  nameFlagged: boolean;
  actions: Pick<PresetActions, "choosePreset" | "loadPreset" | "updatePreset" | "typeNewPresetName" | "addPreset" | "movePreset">;
  /** A preset row's menu. */
  menu(id: string): MenuGroups | null;
}

/**
 * A tab's Presets section, with the presets the active profile shows, which Choose Preset offers and Manage Presets
 * lists and reorders. Its changes wait for the tab's Apply, and while that is saving, only choosing a preset and typing
 * a name work.
 */
export function PresetsSection(props: PresetsSectionProps) {
  const { prefix, actions } = props;
  const { shownPresets: shown, chosenPreset } = props.presets;
  const ids = shown.map((preset) => preset.id);
  const nameOf = (id: string) => shown.find((preset) => preset.id === id)?.name ?? id;
  // What Load and Update act on.
  const acts = chosenPreset ? "preset" : DEFAULT_PRESET_NAME;
  const load = `Load ${acts}`;
  const reorder = useReorder({ keys: ids, nameOf, onMove: (from, to) => actions.movePreset(from, to) });
  const block = props.applying ? APPLYING_REASON : null;
  return (
    <>
      <div class="filter-section">
        <h3>Choose Preset</h3>
        <div class="filter-row choose-preset-row">
          <select id={`${props.id}-preset-select`} class="ctl grow" aria-label="Choose preset" value={chosenPreset ?? ""} onChange={(event) => actions.choosePreset(event.currentTarget.value)}>
            <option value="">{DEFAULT_PRESET_NAME}</option>
            {shown.map((preset) => (
              <option key={preset.id} value={preset.id}>{preset.name}</option>
            ))}
          </select>
          <button type="button" id={`${prefix}-load-preset-btn`} class="icon-btn" aria-label={load} title={block ?? load} disabled={props.loadDisabled || block !== null} onClick={() => actions.loadPreset()}>
            <span class="material-symbol-icon">sync</span>
          </button>
          <HeldButton id={`${prefix}-update-preset-btn`} class="icon-btn" label={`Update ${acts}`} heldDot {...blockedBy(block, props.update)} onClick={() => actions.updatePreset()}>
            <span class="material-symbol-icon">save</span>
          </HeldButton>
        </div>
      </div>
      <div class="filter-section">
        <h3>Create New Preset From Current {props.holds}</h3>
        <div class="filter-row">
          <ValidatedField class="new-preset-field" problem={props.nameProblem} flagged={props.nameFlagged}>
            {(control) => (
              <input {...control} type="text" id={`${prefix}-new-preset-name`} class="ctl" aria-label="New preset name" placeholder="Enter preset name" autocomplete="off" value={props.presets.newPresetName} onInput={(event) => actions.typeNewPresetName(event.currentTarget.value)} />
            )}
          </ValidatedField>
          <HeldButton id={`${prefix}-add-preset-btn`} class="icon-btn" label="Add preset" heldDot {...blockedBy(block, props.add)} onClick={() => void actions.addPreset()}>
            <span class="material-symbol-icon">add</span>
          </HeldButton>
        </div>
      </div>
      <div class="filter-section">
        <h3>Manage Presets</h3>
        <div class="preset-list themed-scrollbar">
          {shown.length > 0 ? (
            shown.map((preset, index) => <PresetListRow key={preset.id} preset={preset} index={index} reorder={reorder} block={block} menu={props.menu} />)
          ) : (
            <span class="filter-hint">No presets</span>
          )}
        </div>
      </div>
    </>
  );
}

interface PresetListRowProps {
  preset: PresetBase;
  index: number;
  reorder: Reorder;
  /** Why it can't be dragged, or null. */
  block: string | null;
  menu: PresetsSectionProps["menu"];
}

/** A preset in Manage Presets: its drag handle and name, and its menu, where Edit Preset opens. */
function PresetListRow({ preset, index, reorder, block, menu }: PresetListRowProps) {
  const element = useRef<HTMLDivElement | null>(null);
  const rowRef = reorder.row(preset.id);
  const ref = useCallback(
    (row: HTMLDivElement | null) => {
      element.current = row;
      rowRef(row);
    },
    [rowRef]
  );
  useMenuSurface(element, () => menu(preset.id));
  return (
    <div ref={ref} class={reorder.dragging === preset.id ? "preset-row menu-surface is-dragging" : "preset-row menu-surface"} data-preset-idx={String(index)}>
      {block ? <DragHandle fixed={block} /> : <DragHandle control={reorder.handle(preset.id)} />}
      <span class="preset-name">{preset.name}</span>
    </div>
  );
}

export interface EditPresetDialogProps {
  /** What the dialog's ids start with. */
  prefix: string;
  edit: NonNullable<PresetDraftState<PresetBase>["presetEdit"]>;
  view: Pick<PresetDraftView<PresetBase>, "presetEditProblem" | "presetEditFlagged">;
  actions: Pick<PresetActions, "typePresetName" | "choosePresetShowIn" | "savePresetEdit" | "cancelPresetEdit" | "deleteEditedPreset">;
}

/**
 * Edit Preset: renames a preset and chooses the profiles that show it, or deletes it after asking. It shows while the
 * tab's preset edit is open, and renders after the tab rather than inside it, so the dialog's own styles apply and not
 * the tab's.
 */
export function EditPresetDialog({ prefix, edit, view, actions }: EditPresetDialogProps) {
  return (
    <NameDialog
      title="Edit Preset"
      label="Preset Name"
      fieldId={`${prefix}-preset-edit-name`}
      saveId={`${prefix}-preset-edit-save-btn`}
      value={edit.name}
      problem={view.presetEditProblem}
      flagged={view.presetEditFlagged}
      onInput={(text) => actions.typePresetName(text)}
      onSave={() => actions.savePresetEdit()}
      onCancel={() => actions.cancelPresetEdit()}
      onDelete={() => void actions.deleteEditedPreset()}
    >
      <ShowIn kind="preset" choices={[edit.showIn]} onPress={(press) => actions.choosePresetShowIn(press(edit.showIn))} />
    </NameDialog>
  );
}

import type { ComponentChildren } from "preact";
import type { PresetActionBlock, PresetActions, PresetDraftState, PresetDraftView } from "../presets/presetDrafts";
import { DEFAULT_PRESET_NAME, type PresetBase } from "../presets/presetNames";
import { APPLYING_REASON, SWITCHING_REASON } from "../profiles/profiles";
import type { FieldProblem } from "../validation/fieldValidation";
import { useApp } from "./appContext";
import { DiscardAndSave } from "./DiscardAndSave";
import type { MenuGroups } from "./menuModel";
import { blockedBy, EditSavedDialog, SavedSection, type HeldActionState, type SavedWords } from "./SavedSection";
import { TabHeading } from "./TabHeading";
import type { TextTab } from "./TextTabs";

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
      <TabHeading id={`${id}-heading`} heading={props.heading} sections={props.sections} active={props.active} sectionsLabel={props.sectionsLabel} onShow={props.onShow} />
      {props.children}
      <div class="preset-tab-footer">
        {props.footer}
        <DiscardAndSave
          discardId={`${prefix}-discard-btn`}
          saveId={`${prefix}-apply-btn`}
          saveLabel="Apply"
          changed={unsaved}
          discard={{ disabled: !unsaved || applying, reason: applying ? APPLYING_REASON : null }}
          save={apply}
          onDiscard={() => props.onDiscard()}
          onSave={() => props.onApply()}
        />
      </div>
    </div>
  );
}

/** What the preset tabs call their saved entries. */
const PRESET_WORDS: SavedWords = { noun: "preset", Noun: "Preset" };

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
 * A tab's Presets section, with Default first and the presets the active profile shows, which Choose Preset offers and
 * Manage Presets lists and reorders. Its changes wait for the tab's Apply, and while that is saving, only choosing a
 * preset and typing a name work.
 */
export function PresetsSection(props: PresetsSectionProps) {
  const { actions, presets } = props;
  return (
    <SavedSection
      id={props.id}
      prefix={props.prefix}
      words={PRESET_WORDS}
      entries={presets.shownPresets}
      madeFrom={`Current ${props.holds}`}
      defaultName={DEFAULT_PRESET_NAME}
      chosen={presets.chosenPreset}
      newName={presets.newPresetName}
      block={props.applying ? APPLYING_REASON : null}
      load={{ disabled: props.loadDisabled, reason: null }}
      update={props.update}
      add={props.add}
      nameProblem={props.nameProblem}
      nameFlagged={props.nameFlagged}
      onChoose={(value) => actions.choosePreset(value)}
      onLoad={() => actions.loadPreset()}
      onUpdate={() => actions.updatePreset()}
      onTypeName={(text) => actions.typeNewPresetName(text)}
      onAdd={() => actions.addPreset()}
      onMove={(from, to) => actions.movePreset(from, to)}
      menu={props.menu}
    />
  );
}

export interface EditPresetDialogProps {
  /** What the dialog's ids start with. */
  prefix: string;
  edit: NonNullable<PresetDraftState<PresetBase>["presetEdit"]>;
  view: Pick<PresetDraftView<PresetBase>, "presetEditProblem" | "presetEditFlagged">;
  actions: Pick<PresetActions, "typePresetName" | "choosePresetShowIn" | "savePresetEdit" | "cancelPresetEdit" | "deleteEditedPreset">;
}

/** Edit Preset: renames a preset and chooses the profiles that show it, or deletes it after asking, while the tab's preset edit is open. */
export function EditPresetDialog({ prefix, edit, view, actions }: EditPresetDialogProps) {
  return (
    <EditSavedDialog
      prefix={prefix}
      words={PRESET_WORDS}
      kind="preset"
      name={edit.name}
      nameProblem={view.presetEditProblem}
      nameFlagged={view.presetEditFlagged}
      showIn={edit.showIn}
      onTypeName={(text) => actions.typePresetName(text)}
      onShowIn={(choice) => actions.choosePresetShowIn(choice)}
      onSave={() => actions.savePresetEdit()}
      onCancel={() => actions.cancelPresetEdit()}
      onDelete={() => void actions.deleteEditedPreset()}
    />
  );
}

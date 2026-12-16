import { HeldButton } from "./FieldValidation";
import type { HeldActionState } from "./SavedSection";

export interface DiscardAndSaveProps {
  discardId: string;
  saveId: string;
  /** The save's name, such as Apply. */
  saveLabel: string;
  /** There are changes to save, which the save's orange look and its dot show. */
  changed: boolean;
  /** Discard changes' state: disabled, and why, or null for its own name as its tooltip. */
  discard: { disabled: boolean; reason: string | null };
  save: HeldActionState;
  onDiscard(): void;
  onSave(): void;
}

/** Discard changes, then a save, as the preset tabs' foot and the Queue subtab's bar hold them. */
export function DiscardAndSave(props: DiscardAndSaveProps) {
  const { discard, changed } = props;
  return (
    <>
      <button id={props.discardId} class="icon-btn" type="button" title={discard.reason ?? "Discard changes"} aria-label="Discard changes" disabled={discard.disabled} onClick={() => props.onDiscard()}>
        <span class="material-symbol-icon">undo</span>
      </button>
      <HeldButton id={props.saveId} class={changed ? "icon-btn has-pending" : "icon-btn"} label={props.saveLabel} dot={changed} {...props.save} onClick={() => props.onSave()}>
        <span class="material-symbol-icon">save</span>
      </HeldButton>
    </>
  );
}

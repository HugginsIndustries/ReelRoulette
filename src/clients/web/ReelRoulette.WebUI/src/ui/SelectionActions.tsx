import type { ReadonlySignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import { Icon } from "./Icon";
import { useLightDismiss } from "./LightDismiss";
import { Menu } from "./Menu";
import type { MenuGroups } from "./menuModel";

export interface SelectionActionsProps {
  /** The button's id. */
  id: string;
  /** Its menu's id. */
  menuId: string;
  /** The button's name, which its tooltip says while it's enabled. */
  label: string;
  /** Why the button is disabled, which its tooltip says, or null while it isn't. */
  disabledReason?: string | null;
  open: ReadonlySignal<boolean>;
  groups: MenuGroups;
  onToggle: () => void;
  onClose: () => void;
}

/**
 * A selection bar's actions, at its far end: a button whose menu opens above the bar with the actions that apply to the
 * selection, and closes on a press outside it or a pick.
 */
export function SelectionActions({ id, menuId, label, disabledReason = null, open, groups, onToggle, onClose }: SelectionActionsProps) {
  const actions = useRef<HTMLDivElement>(null);
  useLightDismiss({
    open,
    keepsOpen: (target) => !!target && !!actions.current?.contains(target),
    onPressOutside: onClose
  });
  return (
    <div class="selection-actions" ref={actions}>
      <button id={id} class="icon-btn" type="button" aria-label={label} title={disabledReason ?? label} disabled={disabledReason !== null} onClick={onToggle}>
        <Icon name="more_vert" />
      </button>
      <Menu id={menuId} class="selection-menu" hidden={!open.value} groups={groups} onClose={onClose} />
    </div>
  );
}

import { APPLYING_REASON } from "../profiles/profiles";
import type { MenuGroups, MenuItem } from "../ui/menuModel";

export interface PresetMenuOptions {
  /** The tab's Apply, or a row's, is saving, which disables every item. */
  applying: boolean;
  /** Apply, which applies the preset in one step, while the preset isn't already in use without a star. */
  apply: { icon: string; pick(): void; disabledReason: string | null } | null;
  /** What the tab holds, as "Load into" and "Update from" end, such as "filter". */
  holds: string;
  /** What the tab holds is this preset's, so Load into and Update from would change nothing. */
  own: boolean;
  load(): void;
  update(): void;
  /** Why Update from can't save what the tab holds into the preset, or null. */
  updateReason: string | null;
  edit(): void;
  remove(): void;
}

/** A preset row's Apply's tooltip while its tab holds unsaved changes, which applying a preset would drop. */
export function applyChangesFirstReason(tab: string): string {
  return `Apply or discard the ${tab} tab's changes first`;
}

/**
 * A preset row's menu: Apply, then Load into and Update from, then Edit… and Delete…. Each item works as the control it
 * repeats does, with the same confirmations, the same wait for Apply, and while Apply is saving, the same block.
 */
export function presetMenuGroups(options: PresetMenuOptions): MenuGroups {
  const { apply, applying } = options;
  const applyItem: MenuItem[] = apply ? [{ label: "Apply", icon: apply.icon, onPick: () => apply.pick(), disabledReason: apply.disabledReason }] : [];
  const groups = [
    applyItem,
    options.own
      ? []
      : [
          { label: `Load into ${options.holds}`, icon: "sync", onPick: () => options.load() },
          { label: `Update from ${options.holds}`, icon: "save", onPick: () => options.update(), disabledReason: options.updateReason }
        ],
    [
      { label: "Edit…", icon: "edit_note", onPick: () => options.edit() },
      { label: "Delete…", icon: "delete", danger: true, onPick: () => options.remove() }
    ]
  ];
  return applying ? groups.map((group) => group.map((item) => ({ ...item, disabledReason: APPLYING_REASON }))) : groups;
}

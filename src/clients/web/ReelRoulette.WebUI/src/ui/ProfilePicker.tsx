import { useLayoutEffect, useRef } from "preact/hooks";
import { profilesInPickerOrder, type Profile } from "../profiles/profileModel";
import { useApp } from "./appContext";
import { useLightDismiss } from "./LightDismiss";
import { inContextMenu, useMenuSurface } from "./Menu";
import { placeUnder } from "./placement";
import { ProfileCircle } from "./ProfileCircle";

/** The header's profile button, while it shows, by id. */
function profileButton(): HTMLElement | null {
  return document.getElementById("profile-btn");
}

/**
 * The header's profile button, first in its right-hand group: the active profile's circle, ringed while the picker is
 * open, which opens and closes the picker. It shows once the profile list has loaded.
 */
export function ProfileButton() {
  const { store, profiles } = useApp();
  const profile = store.activeProfile.value;
  if (!profile) {
    return null;
  }
  const label = `Profile: ${profile.name}`;
  return (
    <button
      type="button"
      id="profile-btn"
      class={profiles.pickerOpen.value ? "icon-btn profile-btn is-open" : "icon-btn profile-btn"}
      aria-label={label}
      title={label}
      onClick={() => profiles.togglePicker()}
    >
      <ProfileCircle name={profile.name} color={profile.color} />
    </button>
  );
}

/**
 * The picker under the profile button, styled like the bell's list: the default profile first, then the others
 * alphabetically, each with its edit icon, the active one bold with an orange check, and Add Profile at its foot. A
 * choice switches to that profile, and each is disabled, saying why, while a tab's Apply is saving. It closes on its
 * Close, the button, a choice, Escape, a press outside it, the panel opening over the screen, and the header hiding. A
 * row's menu, and the dialogs it opens, keep it open while they are used, so its list shows their changes.
 */
export function ProfilePicker() {
  const { store, profiles } = useApp();
  const list = useRef<HTMLElement>(null);
  const open = profiles.pickerOpen.value;
  const active = store.activeProfile.value;

  // Under the button, lined up with its right edge.
  function place(): void {
    const anchor = profileButton()?.getBoundingClientRect();
    const element = list.current;
    if (!anchor || !element) return;
    const width = element.offsetWidth || Math.min(320, window.innerWidth - 16);
    const { left, top, maxHeight } = placeUnder(anchor, width, { width: window.innerWidth, height: window.innerHeight }, "right");
    element.style.left = `${left}px`;
    element.style.top = `${top}px`;
    element.style.maxHeight = `${maxHeight}px`;
  }

  // Closing the picker, however it closes, leaves focus on the page rather than on a control it hides.
  useLayoutEffect(() => {
    if (open) {
      place();
      return;
    }
    const focused = document.activeElement as HTMLElement | null;
    if (focused && list.current?.contains(focused)) focused.blur();
  }, [open]);

  useLightDismiss({
    open: profiles.pickerOpen,
    keepsOpen: (target) =>
      !!target &&
      (!!list.current?.contains(target) ||
        !!profileButton()?.contains(target) ||
        inContextMenu(target) ||
        (target instanceof Element && !!target.closest("dialog"))),
    onPressOutside: profiles.closePicker,
    onEscape: profiles.closePicker
  });

  useLayoutEffect(() => {
    const onResize = () => {
      if (profiles.pickerOpen.peek()) place();
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const rows = open ? profilesInPickerOrder(store.profiles.value ?? []) : [];
  return (
    <section id="profile-picker" class="notify-list profile-picker" hidden={!open} ref={list}>
      <div class="notify-head">
        <h2>Profiles</h2>
        <button type="button" class="icon-btn" aria-label="Close" title="Close" onClick={() => profiles.closePicker()}>
          <span class="material-symbol-icon">close</span>
        </button>
      </div>
      <ul class="profile-rows notify-scroll themed-scrollbar">
        {rows.map((profile) => (
          <ProfileRow key={profile.id} profile={profile} active={profile.id === active?.id} />
        ))}
      </ul>
      <div class="notify-foot">
        <button type="button" class="btn btn-small" onClick={() => profiles.openAdd()}>
          <span class="material-symbol-icon" aria-hidden="true">add</span>
          Add Profile
        </button>
      </div>
    </section>
  );
}

/** One profile's row: its circle and name, which switch to it, and its edit icon. A long press on the name opens its menu. */
function ProfileRow({ profile, active }: { profile: Profile; active: boolean }) {
  const { profiles } = useApp();
  const block = profiles.switchBlock.value;
  const row = useRef<HTMLLIElement>(null);
  useMenuSurface(row, () => profiles.rowGroups(profile), { pressOn: ".profile-choose" });
  return (
    <li class={active ? "profile-row menu-surface is-active" : "profile-row menu-surface"} ref={row}>
      <button type="button" class="profile-choose" disabled={block !== null} title={block ?? undefined} onClick={() => void profiles.switchTo(profile.id)}>
        <ProfileCircle name={profile.name} color={profile.color} />
        <span class="profile-name">{profile.name}</span>
        {active ? (
          <span class="material-symbol-icon profile-check" aria-hidden="true">
            check
          </span>
        ) : null}
      </button>
      <button type="button" class="icon-btn icon-btn-medium" aria-label={`Edit ${profile.name}`} title="Edit profile" onClick={() => profiles.openEdit(profile.id)}>
        <span class="material-symbol-icon">edit_note</span>
      </button>
    </li>
  );
}

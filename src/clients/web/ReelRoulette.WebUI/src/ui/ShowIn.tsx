import { defaultProfileOf } from "../profiles/profileModel";
import type { ShowInChoice, ShowInPress, VisibilityKind } from "../profiles/profileVisibility";
import { useApp } from "./appContext";
import { ProfileCircle } from "./ProfileCircle";

export interface ShowInProps {
  kind: VisibilityKind;
  /** The choice of each one edited. A box only some of them check shows a dash. */
  choices: readonly ShowInChoice[];
  /** A press on a box, which sets that box in every choice and leaves the rest of each alone. */
  onPress: (press: ShowInPress) => void;
}

/**
 * Show in, in Edit Tag, Edit {n} Tags, Edit Category, Edit Preset, and Edit Playlist, once a second profile exists: a
 * checkbox for each profile but the default one, which shows everything, with its circle, then one for profiles added
 * later, over a hint that the default profile shows every one. The dialog holds the choices until its Save; nothing
 * shows with one profile.
 */
export function ShowIn({ kind, choices, onPress }: ShowInProps) {
  const { store } = useApp();
  const list = store.profiles.value ?? [];
  const first = defaultProfileOf(list);
  if (list.length < 2 || !first) {
    return null;
  }
  const box = (isOn: (choice: ShowInChoice) => boolean, set: (choice: ShowInChoice, on: boolean) => ShowInChoice) => {
    const all = choices.every(isOn);
    const press = (on: boolean) => onPress((choice) => set(choice, on));
    return <input type="checkbox" checked={all} indeterminate={!all && choices.some(isOn)} onChange={(event) => press(event.currentTarget.checked)} />;
  };
  return (
    <>
      <span>Show in</span>
      <div class="show-in-list">
        {list
          .filter((profile) => !profile.isDefault)
          .map(({ id, name, color }) => (
            <label key={id}>
              {box(
                (choice) => choice.profileIds.includes(id),
                (choice, on) => ({ ...choice, profileIds: [...choice.profileIds.filter((each) => each !== id), ...(on ? [id] : [])] })
              )}
              <ProfileCircle name={name} color={color} small />
              {name}
            </label>
          ))}
        <label>
          {box(
            (choice) => choice.showsInNewProfiles,
            (choice, on) => ({ ...choice, showsInNewProfiles: on })
          )}{" "}
          Profiles added later
        </label>
      </div>
      <p class="filter-hint">{`${first.name} shows every ${kind}.`}</p>
    </>
  );
}

import { defaultProfileOf } from "../profiles/profileModel";
import type { ShowInChoice, VisibilityKind } from "../profiles/profileVisibility";
import { useApp } from "./appContext";
import { ProfileCircle } from "./ProfileCircle";

/**
 * Show in, in Edit Tag, Edit Category, and Edit Preset, once a second profile exists: a checkbox for each profile but
 * the default one, which shows everything, with its circle, then one for profiles added later, over a hint that the
 * default profile shows every one. The dialog holds the choice until its Save; nothing shows with one profile.
 */
export function ShowIn({ kind, choice, onChange }: { kind: VisibilityKind; choice: ShowInChoice; onChange: (next: ShowInChoice) => void }) {
  const { store } = useApp();
  const list = store.profiles.value ?? [];
  const first = defaultProfileOf(list);
  if (list.length < 2 || !first) {
    return null;
  }
  const toggle = (id: string, on: boolean) =>
    onChange({ ...choice, profileIds: on ? [...choice.profileIds.filter((each) => each !== id), id] : choice.profileIds.filter((each) => each !== id) });
  return (
    <>
      <span>Show in</span>
      <div class="show-in-list">
        {list
          .filter((profile) => !profile.isDefault)
          .map((profile) => (
            <label key={profile.id}>
              <input
                type="checkbox"
                checked={choice.profileIds.includes(profile.id)}
                onChange={(event) => toggle(profile.id, event.currentTarget.checked)}
              />
              <ProfileCircle name={profile.name} color={profile.color} small />
              {profile.name}
            </label>
          ))}
        <label>
          <input
            type="checkbox"
            checked={choice.showsInNewProfiles}
            onChange={(event) => onChange({ ...choice, showsInNewProfiles: event.currentTarget.checked })}
          />{" "}
          Profiles added later
        </label>
      </div>
      <p class="filter-hint">{`${first.name} shows every ${kind}.`}</p>
    </>
  );
}

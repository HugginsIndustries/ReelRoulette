import { letterColor } from "../profiles/profileColors";
import { profileInitial } from "../profiles/profileModel";

/**
 * A profile's circle: its color with its first letter, white where white reaches 3:1 contrast on the color, as large
 * bold text needs, and dark otherwise.
 */
export function ProfileCircle({ name, color }: { name: string; color: string }) {
  return (
    <span class="profile-circle" style={{ "--profile-color": color, "--profile-letter": letterColor(color) }}>
      {profileInitial(name)}
    </span>
  );
}

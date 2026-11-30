import type { ComponentChildren } from "preact";
import { profileHeldText } from "../state/lastingStates";
import { useApp } from "./appContext";
import { StatCardsMessage } from "./StatCards";

/**
 * What shows or changes what the profile keeps, once the page holds the profile's values, so defaults never read as the
 * profile's, and none can be changed in their place. Until then it shows why they couldn't be read, or nothing while
 * they're on their way or the server asks for pairing, whose prompt is the only thing to act on.
 */
export function ProfileContents({ children }: { children?: ComponentChildren }) {
  const { store } = useApp();
  if (store.profileReady.value) {
    return <>{children}</>;
  }
  const text = store.pairingRequired.value ? null : profileHeldText(store);
  return text === null ? null : <StatCardsMessage text={text} />;
}

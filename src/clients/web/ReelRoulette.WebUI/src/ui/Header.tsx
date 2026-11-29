import { useRef, useState } from "preact/hooks";
import { nowPlayingView } from "../playback/nowPlaying";
import { useApp } from "./appContext";
import { HeldButton } from "./FieldValidation";
import { Icon } from "./Icon";
import { useMenuSurface } from "./Menu";
import { ProfileButton, ProfilePicker } from "./ProfilePicker";

/**
 * The top bar: logo, the playing file, which fills the space after it, the pairing prompt, and at the right the profile
 * button, with its picker, and the admin button. While admin shows, it shows the logo and "Admin", since admin asks no
 * profile. The stylesheet shows one of the logo's images, by theme and width, and each carries the name "ReelRoulette"
 * for the heading. On a phone on its side it shows only while the server asks for pairing.
 */
export function Header() {
  const { store, admin } = useApp();
  const adminOpen = admin.open.value;
  return (
    <header class={store.pairingRequired.value ? "top-bar is-pairing" : "top-bar"}>
      <h1 class="brand">
        <img class="brand-on-dark" src="/icons/logo-lockup.svg" alt="ReelRoulette" />
        <img class="brand-on-light" src="/icons/logo-lockup-dark.svg" alt="ReelRoulette" />
        <img class="brand-icon" src="/icons/logo-icon.svg" alt="ReelRoulette" />
      </h1>
      {adminOpen ? <span class="top-bar-page">Admin</span> : <NowPlaying />}
      <PairingPrompt />
      <div class="top-bar-end">
        {adminOpen ? null : (
          <>
            <ProfileButton />
            <AdminButton />
          </>
        )}
      </div>
      <ProfilePicker />
    </header>
  );
}

/** Opens admin, from the server machine at once, and from another machine once the control token is accepted. */
function AdminButton() {
  const { admin } = useApp();
  return (
    <button id="admin-btn" type="button" class="icon-btn" aria-label="Admin" title="Admin" onClick={() => void admin.show()}>
      <Icon name="admin_panel_settings" />
    </button>
  );
}

/** Pair is disabled while the token is empty, and the empty field is not flagged. */
function PairingPrompt() {
  const { config, connection, store } = useApp();
  const tokenInput = useRef<HTMLInputElement>(null);
  const [empty, setEmpty] = useState(!config.pairToken?.trim());
  return (
    <div id="pair-section" class="pair-section" style={{ display: store.pairingRequired.value ? "flex" : "none" }}>
      <label class="pair-section-label"><span class="pair-section-label-hint">Pairing token</span> <input type="text" id="pair-token" class="ctl ctl-compact" placeholder="Enter token" defaultValue={config.pairToken} ref={tokenInput} onInput={(event) => setEmpty(!event.currentTarget.value.trim())} /></label>
      <HeldButton id="pair-btn" class="btn btn-compact" disabled={empty} heldReason={null} onClick={() => void connection.pair(tokenInput.current?.value ?? "")}>Pair</HeldButton>
    </div>
  );
}

/**
 * The playing file's name and duration. A click on the name opens the panel on the Stats tab, and a right-click or a
 * long press opens its menu.
 */
function NowPlaying() {
  const { panel, store, playingMenus } = useApp();
  const view = nowPlayingView(store.current.value);
  const name = useRef<HTMLSpanElement>(null);
  const showStats = () => void panel.showTab("stats");
  useMenuSurface(name, playingMenus.nameGroups, { open: playingMenus.show });
  return (
    <div id="now-playing" class="now-playing" style={{ display: view ? "block" : "none" }}>
      <span
        id="now-playing-name"
        class="is-link menu-surface"
        ref={name}
        title={view ? `${view.name}\nShow stats` : undefined}
        onClick={showStats}
      >
        {view?.name}
      </span>{" "}
      <span id="now-playing-duration" class="muted">{view?.duration}</span>
    </div>
  );
}

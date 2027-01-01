import { effect } from "@preact/signals";
import { useLayoutEffect } from "preact/hooks";
import { followTheme } from "../settings/theme";
import type { AppServices } from "../state/appServices";
import { AppContext } from "./appContext";
import { Header } from "./Header";
import { listenForMenus } from "./menuOpener";
import { ScreenBoundary } from "./ScreenBoundary";
import { Stage } from "./Stage";

/**
 * The page. The server connection starts right after the first render, once the player has its elements, and the page
 * picks up the place a reload in this tab kept, which reopens admin, so admin opens only once the page has mounted. It
 * follows the server's build while it's mounted, so closing admin as it unmounts reloads nothing.
 */
export function App({ services }: { services: AppServices }) {
  // Unmounting stops admin's reads too, which run while it shows.
  useLayoutEffect(() => {
    services.reloadPlace.start();
    // After the reload place's own listener, so a video's place goes first as the page goes.
    const sendLog = services.api.logRelay.pageGoes;
    window.addEventListener("pagehide", sendLog);
    const stopFollowing = services.followServerBuild();
    services.connection.start();
    return () => {
      stopFollowing();
      services.reloadPlace.stop();
      services.connection.stop();
      services.admin.close();
      window.removeEventListener("pagehide", sendLog);
      services.api.logRelay.stop();
    };
  }, []);

  // The app's own context menus, in place of the browser's, which shows only in text fields, a long press held for the
  // Touch section's Menu hold.
  useLayoutEffect(() => listenForMenus(services.contextMenu, () => services.settings.menuHold.peek()), []);

  // The theme the Settings tab chooses, on the root element and in the metas the browser and an installed app read.
  // `index.html` has already applied the startup theme while the page loaded.
  useLayoutEffect(() => followTheme(services.settings.theme), []);

  // On a phone on its side the page shows only the player: the stylesheet hides the header by the body's class.
  useLayoutEffect(() => {
    const stop = effect(() => {
      document.body.classList.toggle("short-screen", services.panel.shortScreen.value);
    });
    return () => {
      stop();
      document.body.classList.remove("short-screen");
    };
  }, []);

  const { log } = services.api;
  return (
    <AppContext.Provider value={services}>
      <ScreenBoundary screen="header" log={log}>
        <Header />
      </ScreenBoundary>
      <Stage />
    </AppContext.Provider>
  );
}

export function StartupError({ message }: { message: string }) {
  return (
    <main>
      <h1>ReelRoulette</h1>
      <section class="startup-error">
        <h2>Runtime Configuration Error</h2>
        <p>{message}</p>
        <p>Reload the page, or check that the ReelRoulette server is running.</p>
      </section>
    </main>
  );
}

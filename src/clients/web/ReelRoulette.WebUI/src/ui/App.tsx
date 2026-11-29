import { effect } from "@preact/signals";
import { useLayoutEffect } from "preact/hooks";
import { followTheme } from "../settings/theme";
import type { AppServices } from "../state/appServices";
import { AppContext } from "./appContext";
import { Header } from "./Header";
import { listenForMenus } from "./menuOpener";
import { ScreenBoundary } from "./ScreenBoundary";
import { Stage } from "./Stage";

/** The page. The server connection starts right after the first render, once the player has its elements. */
export function App({ services }: { services: AppServices }) {
  // Unmounting stops admin's reads too, which run while it shows.
  useLayoutEffect(() => {
    services.connection.start();
    return () => {
      services.connection.stop();
      services.admin.close();
    };
  }, []);

  // The app's own context menus, in place of the browser's, which shows only in text fields.
  useLayoutEffect(() => listenForMenus(services.contextMenu), []);

  // The theme the Settings tab chooses, on the root element and in the metas the browser and an installed app read.
  // `index.html` has already applied the one kept on this device while the page loaded.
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

  const relay = services.api.relayLog;
  return (
    <AppContext.Provider value={services}>
      <ScreenBoundary screen="header" relay={relay}>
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

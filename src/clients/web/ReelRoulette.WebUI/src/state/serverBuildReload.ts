import { effect, type ReadonlySignal } from "@preact/signals";
import { PLAYBACK_REQUEST_TIMEOUT_MS } from "../api/serverRequest";
import type { AppApi } from "./appApi";
import type { AppStore } from "./appStore";

export interface ServerBuildReloadOptions {
  store: Pick<AppStore, "differentBuild" | "reconnecting">;
  /** A reload would lose something the user made or is doing, which holds it. */
  holds: ReadonlySignal<boolean>;
  api: Pick<AppApi, "log">;
  /** Reloads the page, keeping its place first, as every reload the page makes itself does. */
  reload: () => void;
  /** How long the reload waits for its `last.log` entry to be answered. Defaults to a request's time limit. */
  entryWaitMs?: number;
}

/**
 * Follows the server's build: once the server serves another build than the page runs, the page reloads itself onto
 * it as soon as nothing holds it and Reconnecting… doesn't show, since a reload while the server can't be reached lands
 * on the browser's error page, which an installed iOS app can't leave. It sends one `last.log` entry first and waits for
 * its answer, a request's time limit at most, since a reload cuts off an entry on its way, then checks the holds again: a
 * hold that came meanwhile keeps the page until it goes. Returns the function that stops following, which a reload
 * still waiting for its entry then gives up too.
 */
export function followServerBuild(options: ServerBuildReloadOptions): () => void {
  const { store, holds, api } = options;
  const entryWaitMs = options.entryWaitMs ?? PLAYBACK_REQUEST_TIMEOUT_MS;
  let reloading = false;
  let stopped = false;

  function mayReload(): boolean {
    return store.differentBuild.peek() && !store.reconnecting.peek() && !holds.peek();
  }

  async function reload(): Promise<void> {
    const entry = api.log.info({ comp: "web.app", op: "ReloadForBuild", cat: "lifecycle", msg: "Reloading the page for the server's WebUI build." });
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([entry, new Promise<void>((resolve) => (timer = setTimeout(resolve, entryWaitMs)))]);
    clearTimeout(timer);
    if (stopped || !mayReload()) {
      reloading = false;
      return;
    }
    options.reload();
  }

  const stopEffect = effect(() => {
    // Read every time, so the effect runs again as each changes, whether or not a reload is on its way.
    const ready = store.differentBuild.value && !store.reconnecting.value && !holds.value;
    if (ready && !reloading) {
      reloading = true;
      void reload();
    }
  });
  return () => {
    stopped = true;
    stopEffect();
  };
}

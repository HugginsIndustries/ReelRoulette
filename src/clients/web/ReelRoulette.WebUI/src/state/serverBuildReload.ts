import { effect, type ReadonlySignal } from "@preact/signals";
import { PLAYBACK_REQUEST_TIMEOUT_MS } from "../api/serverRequest";
import { statusLogLine } from "../logging/relayLogLines";
import type { AppApi } from "./appApi";
import type { AppStore } from "./appStore";

/** The `last.log` line a page sends as it reloads itself onto the server's build. */
export const SERVER_BUILD_RELOAD_TEXT = "Reloading the page for the server's WebUI build";

export interface ServerBuildReloadOptions {
  store: Pick<AppStore, "differentBuild" | "reconnecting" | "current" | "playAttemptId">;
  /** A reload would lose something the user made or is doing, which holds it. */
  holds: ReadonlySignal<boolean>;
  api: Pick<AppApi, "relayLog">;
  /** Reloads the page, keeping its place first, as every reload the page makes itself does. */
  reload: () => void;
  /** How long the reload waits for its `last.log` line to be answered. Defaults to a request's time limit. */
  lineWaitMs?: number;
}

/**
 * Follows the server's build: once the server serves another build than the page runs, the page reloads itself onto
 * it as soon as nothing holds it and Reconnecting… doesn't show, since a reload while the server can't be reached lands
 * on the browser's error page, which an installed iOS app can't leave. It sends one `last.log` line first and waits for
 * its answer, a request's time limit at most, since a reload cuts off a line on its way, then checks the holds again: a
 * hold that came meanwhile keeps the page until it goes. Returns the function that stops following, which a reload
 * still waiting for its line then gives up too.
 */
export function followServerBuild(options: ServerBuildReloadOptions): () => void {
  const { store, holds, api } = options;
  const lineWaitMs = options.lineWaitMs ?? PLAYBACK_REQUEST_TIMEOUT_MS;
  let reloading = false;
  let stopped = false;

  function mayReload(): boolean {
    return store.differentBuild.peek() && !store.reconnecting.peek() && !holds.peek();
  }

  async function reload(): Promise<void> {
    const line = api.relayLog("info", statusLogLine(SERVER_BUILD_RELOAD_TEXT, store.current.peek(), store.playAttemptId.peek()));
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([line.catch(() => {}), new Promise<void>((resolve) => (timer = setTimeout(resolve, lineWaitMs)))]);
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

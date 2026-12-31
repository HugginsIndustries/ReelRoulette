import { signal } from "@preact/signals";
import { describe, expect, it, vi } from "vitest";
import { createLog } from "../logging/log";
import type { AppStore } from "../state/appStore";
import { followServerBuild } from "../state/serverBuildReload";

/** A page following the server's build, whose `last.log` entry waits for the test to answer it. */
function follow() {
  const store = {
    differentBuild: signal(false),
    reconnecting: signal(false)
  } satisfies Pick<AppStore, "differentBuild" | "reconnecting">;
  const entries: Array<() => void> = [];
  const reload = vi.fn();
  const stop = followServerBuild({
    store,
    holds: signal(false),
    api: { log: createLog(() => new Promise<void>((resolve) => entries.push(resolve))) },
    reload
  });
  return { store, entries, reload, stop };
}

describe("following the server's build", () => {
  it("reloads once its entry is answered", async () => {
    const page = follow();
    page.store.differentBuild.value = true;
    page.entries.splice(0).forEach((answer) => answer());
    await vi.waitFor(() => expect(page.reload).toHaveBeenCalledTimes(1));
  });

  it("reloads nothing once stopped, though its entry is answered after", async () => {
    const page = follow();
    page.store.differentBuild.value = true;
    expect(page.entries).toHaveLength(1);

    page.stop();
    page.entries.splice(0).forEach((answer) => answer());
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(page.reload).not.toHaveBeenCalled();
  });
});

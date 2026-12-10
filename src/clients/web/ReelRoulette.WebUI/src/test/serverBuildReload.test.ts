import { signal } from "@preact/signals";
import { describe, expect, it, vi } from "vitest";
import type { AppStore } from "../state/appStore";
import { followServerBuild } from "../state/serverBuildReload";

/** A page following the server's build, whose `last.log` line waits for the test to answer it. */
function follow() {
  const store = {
    differentBuild: signal(false),
    reconnecting: signal(false),
    current: signal(null),
    playAttemptId: signal(0)
  } as unknown as Pick<AppStore, "differentBuild" | "reconnecting" | "current" | "playAttemptId">;
  const lines: Array<() => void> = [];
  const reload = vi.fn();
  const stop = followServerBuild({
    store,
    holds: signal(false),
    api: { relayLog: () => new Promise<void>((resolve) => lines.push(resolve)) },
    reload
  });
  return { store, lines, reload, stop };
}

describe("following the server's build", () => {
  it("reloads once its line is answered", async () => {
    const page = follow();
    page.store.differentBuild.value = true;
    page.lines.splice(0).forEach((answer) => answer());
    await vi.waitFor(() => expect(page.reload).toHaveBeenCalledTimes(1));
  });

  it("reloads nothing once stopped, though its line is answered after", async () => {
    const page = follow();
    page.store.differentBuild.value = true;
    expect(page.lines).toHaveLength(1);

    page.stop();
    page.lines.splice(0).forEach((answer) => answer());
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(page.reload).not.toHaveBeenCalled();
  });
});

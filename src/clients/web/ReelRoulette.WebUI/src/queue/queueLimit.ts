import { errorText, UnauthorizedError } from "../api/serverRequest";
import type { AppApi } from "../state/appApi";
import type { AppStore } from "../state/appStore";
import type { ServerConnection } from "../state/serverConnection";

export interface QueueLimitOptions {
  store: Pick<AppStore, "setQueueLimit">;
  api: Pick<AppApi, "getJson">;
  connection: Pick<ServerConnection, "on">;
  /** Relays a line to `last.log`. */
  relay(level: string, message: string): void;
}

/**
 * Keeps the store's queue limit at Admin's Max queue size, which every device follows: read from the playback settings
 * once the server is ready and after a resync, which can follow missed events, and taken from each change the server
 * publishes. A read that fails keeps the limit as it was, and relays why.
 */
export function followQueueLimit({ store, api, connection, relay }: QueueLimitOptions): void {
  async function read(): Promise<void> {
    try {
      const settings = await api.getJson("/api/playback/settings");
      store.setQueueLimit(settings.maxQueueSize);
    } catch (error) {
      // A 401's pairing prompt is the only thing to act on, and the server is ready again once the device pairs.
      if (!(error instanceof UnauthorizedError)) {
        relay("warn", `queue=limit-read-failed error=${errorText(error)}`);
      }
    }
  }

  connection.on("serverReady", () => void read());
  connection.on("resyncRequired", () => void read());
  connection.on("playbackSettingsChanged", ({ settings }) => store.setQueueLimit(settings.maxQueueSize));
}

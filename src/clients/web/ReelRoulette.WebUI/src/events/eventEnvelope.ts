import type { ServerEventEnvelope } from "../types/serverContracts";

/** An event as the stream sent it, whose payload its handler takes by the event's name. */
export function parseEventEnvelope(raw: string): ServerEventEnvelope {
  const parsed = JSON.parse(raw) as ServerEventEnvelope;
  if (!parsed || typeof parsed.revision !== "number" || typeof parsed.eventType !== "string") {
    throw new Error("Invalid server event envelope.");
  }

  return parsed;
}

export function buildEventsUrl(
  sseUrl: string,
  lastRevision: number | null,
  options?: { clientId?: string; sessionId?: string; clientType?: string; deviceName?: string }
): string {
  const url = new URL(sseUrl);
  if (lastRevision != null && lastRevision >= 0) {
    url.searchParams.set("lastEventId", String(lastRevision));
  }
  if (options?.clientId) {
    url.searchParams.set("clientId", options.clientId);
  }
  if (options?.sessionId) {
    url.searchParams.set("sessionId", options.sessionId);
  }
  if (options?.clientType) {
    url.searchParams.set("clientType", options.clientType);
  }
  if (options?.deviceName) {
    url.searchParams.set("deviceName", options.deviceName);
  }

  return url.toString();
}

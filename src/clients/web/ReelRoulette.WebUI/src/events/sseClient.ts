import { buildEventsUrl, parseEventEnvelope } from "./eventEnvelope";
import { SERVER_EVENT_TYPES, type ServerEventEnvelope, type ServerEventPayloads, type ServerEventType } from "../types/serverContracts";

export const SSE_RECONNECT_DELAY_MS = 1000;

/**
 * With nothing on the stream for this long, event or ping, the stream reopens. The server pings a stream after 20
 * seconds with nothing written, so this is over two pings, and one late ping doesn't reopen a live stream.
 */
export const SSE_QUIET_RECONNECT_MS = 45_000;

export interface SseIdentity {
  clientId: string;
  sessionId: string;
  clientType: string;
  deviceName: string;
}

/** A handler for each server event the client acts on, with the event's payload, never null, and its envelope. */
export type SseEventHandlers = {
  [K in ServerEventType]?: (payload: ServerEventPayloads[K], envelope: ServerEventEnvelope<ServerEventPayloads[K]>) => void;
};

export interface EventSourceLike {
  onopen: ((ev: Event) => unknown) | null;
  onerror: ((ev: Event) => unknown) | null;
  addEventListener: (type: string, listener: (event: MessageEvent<string>) => void) => void;
  close: () => void;
}

export interface SseClientOptions {
  sseUrl: string;
  identity: SseIdentity;
  handlers: SseEventHandlers;
  onOpen?: () => void;
  onError?: () => void;
  /** After each event, `streamOpened` included, the revision the stream now resumes from. */
  onRevision?: (revision: number) => void;
  /** The stream had nothing on it for `SSE_QUIET_RECONNECT_MS`, and reopens. */
  onQuiet?: () => void;
  createEventSource?: (url: string) => EventSourceLike;
  reconnectDelayMs?: number;
}

export interface SseClient {
  /** Opens a new stream that resumes after the last revision received. */
  connect: () => void;
  stop: () => void;
}

/**
 * The revision to resume from. A resync takes its own revision, which can be lower after a server restart.
 * `streamOpened` gives a client with no revision the server's revision, even 0, and never moves one it holds.
 * Locked to src/test/fixtures/event-revision.json.
 */
export function nextEventRevision(lastRevision: number | null, eventType: string, revision: number): number {
  if (eventType === "resyncRequired" || lastRevision == null) {
    return revision;
  }
  if (eventType === "streamOpened") {
    return lastRevision;
  }
  return Math.max(lastRevision, revision);
}

/**
 * The WebUI's one event stream. It reconnects after an error with the last event ID, so the server
 * replays the events published in between or sends `resyncRequired`. The server's `streamOpened` gives
 * it a revision before any other event, so it can resume even when nothing else arrived. A stream with nothing on it,
 * not even the server's ping, for `SSE_QUIET_RECONNECT_MS` has died without an error, so it reopens the same way.
 */
export function createSseClient(options: SseClientOptions): SseClient {
  const createEventSource =
    options.createEventSource ??
    ((url: string): EventSourceLike => new EventSource(url));
  const reconnectDelayMs = options.reconnectDelayMs ?? SSE_RECONNECT_DELAY_MS;

  let source: EventSourceLike | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** Reopens the stream once it has had nothing on it for `SSE_QUIET_RECONNECT_MS`. */
  let quietTimer: ReturnType<typeof setTimeout> | null = null;
  let lastRevision: number | null = null;

  function clearQuietTimer(): void {
    if (quietTimer) {
      clearTimeout(quietTimer);
      quietTimer = null;
    }
  }

  /** Starts the wait for the stream to go quiet again, as it opens and as anything arrives on it. */
  function restartQuietTimer(): void {
    clearQuietTimer();
    quietTimer = setTimeout(() => {
      quietTimer = null;
      options.onQuiet?.();
      connect();
    }, SSE_QUIET_RECONNECT_MS);
  }

  function closeSource(): void {
    clearQuietTimer();
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (source) {
      try {
        source.close();
      } catch {
        // ignored
      }
      source = null;
    }
  }

  function connect(): void {
    closeSource();
    const url = buildEventsUrl(options.sseUrl, lastRevision, options.identity);
    const opened = createEventSource(url);
    source = opened;
    restartQuietTimer();

    opened.onopen = () => {
      if (source === opened) {
        restartQuietTimer();
      }
      options.onOpen?.();
    };

    opened.onerror = () => {
      if (source !== opened) {
        return;
      }
      options.onError?.();
      closeSource();
      reconnectTimer = setTimeout(connect, reconnectDelayMs);
    };

    // The server's ping is outside the envelope: it only shows the stream is alive.
    opened.addEventListener("ping", () => {
      if (source === opened) {
        restartQuietTimer();
      }
    });

    // Every event, handled or not, shows the stream is alive and moves the revision it resumes from.
    for (const eventType of SERVER_EVENT_TYPES) {
      const handler = options.handlers[eventType];
      opened.addEventListener(eventType, (event) => {
        if (source !== opened) {
          return;
        }
        restartQuietTimer();
        let envelope: ServerEventEnvelope;
        try {
          envelope = parseEventEnvelope(event.data);
        } catch {
          return;
        }
        lastRevision = nextEventRevision(lastRevision, envelope.eventType, envelope.revision);
        options.onRevision?.(lastRevision);
        if (envelope.payload == null || !handler) {
          return;
        }
        // The stream sends each event under its name, so the payload is that event's.
        (handler as (payload: unknown, envelope: ServerEventEnvelope) => void)(envelope.payload, envelope);
      });
    }
  }

  return {
    connect,
    stop: closeSource
  };
}

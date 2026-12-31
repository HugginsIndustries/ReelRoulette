/**
 * A step's W3C trace context, which its requests carry in `traceparent` (https://www.w3.org/TR/trace-context/) and its
 * log entries in `context`. The server's entries for those requests take the same `traceId`, so one search in
 * `last.log` finds both sides of a step.
 */
export interface LogTrace {
  readonly traceId: string;
  readonly spanId: string;
}

function randomHex(bytes: number): string {
  // `crypto.randomUUID` needs HTTPS or localhost, and the WebUI also runs over plain HTTP.
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function newTrace(): LogTrace {
  return { traceId: randomHex(16), spanId: randomHex(8) };
}

export function traceparent({ traceId, spanId }: LogTrace): string {
  return `00-${traceId}-${spanId}-01`;
}

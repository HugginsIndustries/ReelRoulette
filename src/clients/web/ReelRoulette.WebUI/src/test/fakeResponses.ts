/** A JSON answer, as the server's routes send one. */
export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** A refusal with the server's reason, as the routes send one. */
export function refused(status: number, error: string): Response {
  return json({ error }, status);
}

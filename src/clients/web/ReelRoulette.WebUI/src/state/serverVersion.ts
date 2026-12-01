/** The parts of `GET /api/version` that Diagnostics and the store's capabilities read. */
export interface ServerVersionInfo {
  assetsVersion?: unknown;
  capabilities?: unknown;
}

/** The server's release version, such as "0.15.0", which Diagnostics shows. */
export function serverVersionOf(version: ServerVersionInfo | null | undefined): string {
  return typeof version?.assetsVersion === "string" ? version.assetsVersion.trim() : "";
}

/** The capabilities the server listed, as text, or none when it sent no list. */
export function serverCapabilitiesOf(version: ServerVersionInfo | null | undefined): string[] {
  return Array.isArray(version?.capabilities) ? version.capabilities.map((x) => String(x)) : [];
}

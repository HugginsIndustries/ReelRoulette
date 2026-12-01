import type { components } from "../types/openapi.generated";

/** What `GET /api/version` answers with a library, for a caller that can't open the server's file manager. */
export const VERSION_ANSWER = {
  appVersion: "0.15.0.0",
  assetsVersion: "0.15.0",
  capabilities: [],
  libraryState: "ready",
  libraryMessage: null,
  settingsMessage: null
} satisfies components["schemas"]["VersionResponse"];

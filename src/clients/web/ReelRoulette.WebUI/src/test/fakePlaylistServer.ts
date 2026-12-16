import type { components } from "../types/openapi.generated";
import { PLAYLIST_GONE, PLAYLISTS_CHANGED } from "./serverReasons";
import { json, refused } from "./fakeResponses";
import type { FakeServer } from "./screens/pageHarness";

type PlaylistResponse = components["schemas"]["PlaylistResponse"];

/** A playlist as the fake keeps it: every entry, those a profile hides included, and its filter preset, or null. */
export interface FakePlaylist {
  id: string;
  name: string;
  filterPresetId: string | null;
  itemIds: string[];
}

/**
 * The server's playlists, kept by id as the server keeps them, answering the playlist routes and `POST
 * /api/profiles/visibility` for a playlist, with the server's refusals and their texts, so pages on two devices can share
 * them. Each is answered as the request's profile shows it, leaving out the items `hiddenItems` names for that profile
 * and counting them. A new playlist's id is `playlist-{n}`, counting on from the playlists it starts with.
 */
export interface FakePlaylists {
  /** The playlists as the server holds them, in order. A test may replace it, as another device's change does. */
  list: FakePlaylist[];
  /** The items each profile doesn't show, by profile id. */
  hiddenItems: Record<string, string[]>;
  /**
   * The writes it answered, each as `add Trip a,b`, `update road a,b`, `update road preset preset-1`, `rename road Trips`,
   * `reorder trip,road`, `delete road`, or `visibility road kids later`, with its status after it when refused.
   */
  summaries(): string[];
  /** While set, every write fails with this status and reason. */
  writeFailure: { status: number; error: string } | null;
}

/** Answers the playlist routes on `server` from the playlists it's given. */
export function keepPlaylists(server: FakeServer, initial: readonly FakePlaylist[], hiddenItems: Record<string, string[]> = {}): FakePlaylists {
  let created = initial.length;
  const writes: string[] = [];

  function shownAs(playlist: FakePlaylist, profileId: string | null | undefined): PlaylistResponse {
    const hidden = new Set(fake.hiddenItems[profileId ?? ""] ?? []);
    const itemIds = playlist.itemIds.filter((id) => !hidden.has(id));
    return { id: playlist.id, name: playlist.name, filterPresetId: playlist.filterPresetId, itemIds, hiddenItemCount: playlist.itemIds.length - itemIds.length };
  }

  function nameRefusal(name: unknown, own: FakePlaylist | null): Response | null {
    const trimmed = typeof name === "string" ? name.trim() : "";
    if (!trimmed) {
      return refused(400, "A playlist needs a name.");
    }
    const other = fake.list.find((playlist) => playlist !== own && playlist.name.toLowerCase() === trimmed.toLowerCase());
    return other ? refused(409, `Another playlist is named "${other.name}".`) : null;
  }

  function write(path: string, body: any): { response: Response; summary: string } {
    if (path === "/api/profiles/visibility") {
      const [change] = body.changes;
      const profiles: string[] = change.profileIds ?? [];
      const summary = `visibility ${change.id} ${profiles.length > 0 ? profiles.join(",") : "none"}${change.showsInNewProfiles ? " later" : ""}`;
      const found = fake.list.some((playlist) => playlist.id === change.id);
      return { response: found ? new Response(null, { status: 200 }) : refused(404, PLAYLIST_GONE), summary };
    }
    if (path === "/api/playlists/add") {
      const summary = `add ${body?.name} ${(body?.itemIds ?? []).join(",")}`;
      const refusal = nameRefusal(body?.name, null);
      if (refusal) {
        return { response: refusal, summary };
      }
      const playlist: FakePlaylist = { id: `playlist-${++created}`, name: body.name.trim(), filterPresetId: body.filterPresetId ?? null, itemIds: [...body.itemIds] };
      fake.list = [...fake.list, playlist];
      return { response: json(shownAs(playlist, body.profileId)), summary };
    }
    if (path === "/api/playlists/reorder") {
      const ids: string[] = body?.playlistIds ?? [];
      const summary = `reorder ${ids.join(",")}`;
      const ordered = ids.map((id) => fake.list.find((playlist) => playlist.id === id));
      if (ordered.length !== fake.list.length || new Set(ids).size !== ids.length || ordered.some((playlist) => !playlist)) {
        return { response: refused(409, PLAYLISTS_CHANGED), summary };
      }
      fake.list = ordered as FakePlaylist[];
      return { response: new Response(null, { status: 200 }), summary };
    }
    const match = /^\/api\/playlists\/([^/]+)\/(update|rename|delete)$/.exec(path);
    if (!match) {
      return { response: new Response(null, { status: 404 }), summary: path };
    }
    const id = decodeURIComponent(match[1]!);
    const action = match[2]!;
    const summary =
      action === "rename"
        ? `rename ${id} ${body?.name}`
        : action === "update"
          ? [`update ${id}`, ...(body?.itemIds ? [body.itemIds.join(",")] : []), ...(body?.filterPreset ? [`preset ${body.filterPreset.presetId}`] : [])].join(" ")
          : `delete ${id}`;
    const playlist = fake.list.find((candidate) => candidate.id === id);
    if (!playlist) {
      return { response: refused(404, PLAYLIST_GONE), summary };
    }
    if (action === "delete") {
      fake.list = fake.list.filter((candidate) => candidate !== playlist);
      return { response: new Response(null, { status: 200 }), summary };
    }
    const refusal = action === "rename" ? nameRefusal(body?.name, playlist) : null;
    if (refusal) {
      return { response: refusal, summary };
    }
    const written: FakePlaylist =
      action === "rename"
        ? { ...playlist, name: body.name.trim() }
        : {
            ...playlist,
            ...(body?.itemIds ? { itemIds: [...body.itemIds] } : {}),
            ...(body?.filterPreset ? { filterPresetId: body.filterPreset.presetId ?? null } : {})
          };
    fake.list = fake.list.map((candidate) => (candidate === playlist ? written : candidate));
    return { response: json(shownAs(written, body?.profileId)), summary };
  }

  const fake: FakePlaylists = {
    list: initial.map((playlist) => ({ ...playlist, itemIds: [...playlist.itemIds] })),
    hiddenItems,
    writeFailure: null,
    summaries: () => [...writes]
  };

  server.on("GET", "/api/playlists", (call) => json(fake.list.map((playlist) => shownAs(playlist, new URL(call.url).searchParams.get("profileId")))));
  server.fallback((call) => {
    const playlistVisibility = call.path === "/api/profiles/visibility" && call.body?.changes?.every((change: any) => change.kind === "playlist");
    if (call.method !== "POST" || !(call.path.startsWith("/api/playlists/") || playlistVisibility)) {
      return null;
    }
    const before = fake.list;
    const { response, summary } = write(call.path, call.body);
    const failure = fake.writeFailure;
    const answered = failure ? refused(failure.status, failure.error) : response;
    if (failure) {
      // A refused write changes nothing.
      fake.list = before;
    }
    writes.push(answered.status >= 400 ? `${summary} (${answered.status})` : summary);
    return answered;
  });
  return fake;
}

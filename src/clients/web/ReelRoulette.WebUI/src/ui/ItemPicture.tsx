import { useState } from "preact/hooks";
import { buildPosterUrl, buildThumbnailUrl } from "../library/libraryGridTile";
import { useApp } from "./appContext";

/**
 * An item's picture: a movie's poster at the version `poster` gives, or else its frame thumbnail at `version`, or
 * nothing once the thumbnail turns out to be missing, as a library read said (`exists` false), or once the picture fails
 * to load. A new version asks again.
 */
export function ItemPicture({
  itemId,
  version = null,
  exists = true,
  poster = null
}: {
  itemId: string;
  version?: string | null;
  exists?: boolean;
  poster?: string | null;
}) {
  const { config } = useApp();
  const url = poster ? buildPosterUrl(config.apiBaseUrl, itemId, poster) : buildThumbnailUrl(config.apiBaseUrl, itemId, version);
  const [failed, setFailed] = useState<string | null>(null);
  if ((!poster && !exists) || failed === url) {
    return null;
  }
  return <img src={url} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(url)} />;
}

import { useState } from "preact/hooks";
import { buildThumbnailUrl } from "../library/libraryGridTile";
import { useApp } from "./appContext";

/**
 * An item's frame thumbnail at `version`, or nothing once the item turns out to have none: a library read said so
 * (`exists` false), or the image failed to load. A new version asks again.
 */
export function ItemThumbnail({ itemId, version = null, exists = true }: { itemId: string; version?: string | null; exists?: boolean }) {
  const { config } = useApp();
  const url = buildThumbnailUrl(config.apiBaseUrl, itemId, version);
  const [failed, setFailed] = useState<string | null>(null);
  if (!exists || failed === url) {
    return null;
  }
  return <img src={url} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(url)} />;
}

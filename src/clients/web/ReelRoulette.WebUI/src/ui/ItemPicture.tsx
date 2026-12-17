import { useState } from "preact/hooks";
import { buildThumbnailUrl } from "../grid/tileGridTile";
import { useApp } from "./appContext";

/** An item's frame thumbnail, or nothing once it fails to load. */
export function ItemPicture({ itemId }: { itemId: string }) {
  const { config } = useApp();
  const url = buildThumbnailUrl(config.apiBaseUrl, itemId);
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === url) {
    return null;
  }
  return <img src={url} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(url)} />;
}

import { useRef, useState } from "preact/hooks";
import { deleteLabel, fileSizeText, folderOfPath, playsLine, reviewCounts, reviewSummary, tagsLine, type DuplicateFile, type ReviewGroup } from "../admin/duplicateReview";
import { buildThumbnailUrl } from "../library/libraryGridTile";
import { basenameFromPath } from "../playback/nowPlaying";
import { ratingText } from "../rating/rating";
import { countText } from "../text/countText";
import { useApp } from "./appContext";
import { Icon } from "./Icon";
import { useMenuSurface } from "./Menu";

/**
 * Duplicate review, in place of admin's contents while it shows: its own bar with a back arrow, the title, and the group
 * count; each group with Keep All and its files as cards; and a footer summing up what Apply deletes, with Cancel and the
 * red delete button, disabled while nothing would be deleted.
 */
export function DuplicateReview({ groups }: { groups: ReviewGroup[] }) {
  const { admin } = useApp();
  const review = admin.duplicates;
  const counts = reviewCounts(groups);
  return (
    <div class="admin-review" id="admin-review">
      <div class="admin-bar">
        <button id="admin-review-back" type="button" class="icon-btn" aria-label="Back to Admin" title="Back to Admin" onClick={() => review.close()}>
          <Icon name="arrow_back" />
        </button>
        <h2 class="admin-review-title">Duplicate review</h2>
        <span class="admin-review-count" id="admin-review-count">
          {countText(groups.length, "group")}
        </span>
      </div>
      <div class="admin-body themed-scrollbar" id="admin-review-groups">
        {groups.map((group, index) => (
          <ReviewGroupCard key={group.files.map((file) => file.itemId).join("\n")} group={group} index={index} total={groups.length} />
        ))}
      </div>
      <div class="review-footer">
        <span class="review-summary" id="admin-review-summary">
          {reviewSummary(counts)}
        </span>
        <button id="admin-review-cancel" type="button" class="btn" onClick={() => review.close()}>
          Cancel
        </button>
        <button id="admin-review-apply" type="button" class="btn btn-danger" disabled={counts.files === 0} onClick={() => void review.apply()}>
          {deleteLabel(counts.files)}
        </button>
      </div>
    </div>
  );
}

/** A group: its heading with Keep All beside it, then its files. Its radios share one name, so one is chosen. */
function ReviewGroupCard({ group, index, total }: { group: ReviewGroup; index: number; total: number }) {
  const { admin } = useApp();
  const name = `admin-review-group-${index}`;
  return (
    <section class="review-group">
      <h4>
        Group {index + 1} of {total}
        <label>
          <input type="radio" name={name} checked={group.keep === null} onChange={() => admin.duplicates.keep(index, null)} />
          Keep All
        </label>
      </h4>
      <div class="review-files">
        {group.files.map((file) => (
          <ReviewFileCard key={file.itemId} file={file} group={group} index={index} name={name} />
        ))}
      </div>
    </section>
  );
}

/**
 * A file's card: its thumbnail, name, folder and size, rating, plays with Favorite or Blacklisted, tags, and Keep this
 * one. The kept file is outlined green, and the others in a group that keeps one red, their thumbnails dimmed. Its menu
 * keeps it, copies its path, and shows it in the file manager while the server offers that to this browser.
 */
function ReviewFileCard({ file, group, index, name }: { file: DuplicateFile; group: ReviewGroup; index: number; name: string }) {
  const { admin, config, fileLocation } = useApp();
  const card = useRef<HTMLDivElement>(null);
  const [noThumbnail, setNoThumbnail] = useState(false);
  const fileName = basenameFromPath(file.fullPath);
  const state = group.keep === null ? "" : group.keep === file.itemId ? " is-kept" : " is-deleted";
  const keep = () => admin.duplicates.keep(index, file.itemId);
  useMenuSurface(card, () => [
    [{ label: "Keep this one", icon: "check_circle", onPick: keep }],
    fileLocation.menuItems({ itemId: file.itemId, path: file.fullPath, name: fileName })
  ]);
  const where = file.fileSizeBytes != null ? `${folderOfPath(file.fullPath)} · ${fileSizeText(file.fileSizeBytes)}` : folderOfPath(file.fullPath);
  return (
    <div class={`review-file menu-surface${state}`} ref={card} data-item-id={file.itemId}>
      <div class="review-art">
        {noThumbnail ? null : <img src={buildThumbnailUrl(config.apiBaseUrl, file.itemId)} alt="" loading="lazy" draggable={false} onError={() => setNoThumbnail(true)} />}
      </div>
      <div class="review-meta">
        <span class="review-name">{fileName}</span>
        <span class="review-detail">{where}</span>
        <span>{ratingText(file.rating ?? null)}</span>
        <span>{playsLine(file)}</span>
        <span>{tagsLine(file, admin.duplicates.tagCatalog.value)}</span>
        <label>
          <input type="radio" name={name} checked={group.keep === file.itemId} onChange={keep} />
          Keep this one
        </label>
      </div>
    </div>
  );
}

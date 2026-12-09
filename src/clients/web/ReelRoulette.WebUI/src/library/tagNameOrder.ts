import { tagNameFold } from "../tags/tagNameFold";

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Display order for tag and category names, the server's `TagNameComparer`'s, both locked to
 * `shared/fixtures/tag-name-order.json`: by their folds, then by the names themselves.
 */
export function compareTagNames(a: unknown, b: unknown): number {
  // Folding to lower case before comparing codes puts "_" and other ASCII punctuation between "Z" and "a" before
  // letters.
  const left = String(a ?? "");
  const right = String(b ?? "");
  return compareCodeUnits(tagNameFold(left), tagNameFold(right)) || compareCodeUnits(left, right);
}

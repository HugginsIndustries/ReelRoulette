/** Whether two names are the same, ignoring case. */
export function namesEqualIgnoringCase(a: string, b: string): boolean {
  return String(a || "").toLowerCase() === String(b || "").toLowerCase();
}

/** Parts of a sentence as a list, as `A and B` or `A, B, and C`. */
export function listText(parts: readonly string[]): string {
  return parts.length <= 2 ? parts.join(" and ") : `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;
}

/** Names in quotes, as `"A" and "B"` or `"A", "B", and "C"`. */
export function quotedNames(names: readonly string[]): string {
  return listText(names.map((name) => `"${name}"`));
}

/**
 * A tag's name as names are compared: trimmed, and lower-cased one code point at a time, as the server's
 * `TagNameFold.Fold` does with .NET's `ToLowerInvariant`, both locked to `shared/fixtures/tag-name-fold.json`. Two
 * names are the same name when their folds are equal.
 *
 * `toLowerCase` on the whole name would differ from .NET on two letters: it lower-cases a capital sigma at a word's
 * end to a final sigma by context, and it gives "İ" a lower case of two code points, which .NET leaves as it is. A
 * character whose lower case is more than one code point is kept as it is for the same reason.
 */
export function tagNameFold(name: unknown): string {
  let fold = "";
  for (const character of String(name ?? "").trim()) {
    const lower = character.toLowerCase();
    fold += [...lower].length === 1 ? lower : character;
  }
  return fold;
}

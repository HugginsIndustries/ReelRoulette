import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tagNameFold } from "../tags/tagNameFold";

// Core's TagNameFoldTests read the same fixture.
const cases: { name: string; text: string; fold: string }[] = JSON.parse(
  readFileSync(new URL("../../../../../../shared/fixtures/tag-name-fold.json", import.meta.url), "utf8")
);

describe("tagNameFold", () => {
  it.each(cases)("$name", ({ text, fold }) => {
    expect(tagNameFold(text)).toBe(fold);
  });
});

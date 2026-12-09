import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createDefaultFilterState } from "../filter/filterStateModel";
import { catalogTagsOf, tagsById } from "../tags/tagCatalog";
import {
  mergeTagId,
  removeTagId,
  reviseCategoryIds,
  reviseFilter,
  reviseTagIds,
  tagCatalogChange
} from "../tags/tagCatalogChange";

interface MergeDeleteCase {
  name: string;
  tagIds: string[];
  merge?: { fromId: string; intoId: string };
  delete?: string;
  expected: string[];
}

// Core reads the same fixture, for the server's merge and delete in the filters it stores.
const cases: MergeDeleteCase[] = JSON.parse(
  readFileSync(new URL("../../../../../../shared/fixtures/filter-tag-merge-delete.json", import.meta.url), "utf8")
);

describe("a tag's merge and delete in a list of ids", () => {
  it.each(cases)("$name", ({ tagIds, merge, delete: deleted, expected }) => {
    const revised = merge ? mergeTagId(tagIds, merge.fromId, merge.intoId) : removeTagId(tagIds, deleted ?? "");
    expect(revised).toEqual(expected);
  });
});

const catalog = {
  categories: [{ id: "people", name: "People", sortOrder: 0 }],
  tags: [
    { id: "t-ann", name: "Ann", categoryId: "people" },
    { id: "t-rob", name: "Robert", categoryId: "people" }
  ]
};

describe("a catalog change", () => {
  const change = tagCatalogChange({ ...catalog, merges: [{ fromId: "t-bob", intoId: "t-rob" }] });

  it("moves a merged tag's id to the tag it merged into and drops the ids the catalog lacks", () => {
    expect(reviseTagIds(["t-bob", "t-gone", "t-ann"], change)).toEqual(["t-rob", "t-ann"]);
  });

  it("keeps an id the catalog lacks that the caller keeps, such as a new tag not saved yet", () => {
    expect(reviseTagIds(["t-new", "t-gone"], change, (id) => id === "t-new")).toEqual(["t-new"]);
  });

  it("gives back the same list when nothing changes", () => {
    const ids = ["t-ann", "t-rob"];
    expect(reviseTagIds(ids, change)).toBe(ids);
  });

  it("revises a filter's tags and drops the match modes of categories the catalog lacks, keeping Uncategorized's", () => {
    const filter = {
      ...createDefaultFilterState(),
      includedTagIds: ["t-bob", "t-ann"],
      excludedTagIds: ["t-gone"],
      categoryLocalMatchModes: { people: 1 as const, deleted: 1 as const, "": 1 as const, Uncategorized: 1 as const }
    };
    expect(reviseFilter(filter, change)).toMatchObject({
      includedTagIds: ["t-rob", "t-ann"],
      excludedTagIds: [],
      categoryLocalMatchModes: { people: 1, "": 1, Uncategorized: 1 }
    });
  });

  it("revises a filter as the API gives it, leaving lists it doesn't have", () => {
    expect(reviseFilter({ includedTagIds: ["t-bob"] }, change)).toEqual({ includedTagIds: ["t-rob"], excludedTagIds: undefined, categoryLocalMatchModes: undefined });
  });

  it("gives back the same filter when nothing changes", () => {
    const filter = { ...createDefaultFilterState(), includedTagIds: ["t-ann"], categoryLocalMatchModes: { People: 1 as const } };
    expect(reviseFilter(filter, change)).toBe(filter);
  });

  it("drops the ids of categories the catalog lacks, as tag spread's", () => {
    expect(reviseCategoryIds(["people", "deleted"], change)).toEqual(["people"]);
  });
});

describe("tags by id", () => {
  it("names the catalog's tags of ids in their order, each once, skipping an id the catalog lacks", () => {
    expect(catalogTagsOf(["t-rob", "t-gone", "t-ann", "t-rob"], tagsById(catalog)).map((tag) => tag.name)).toEqual(["Robert", "Ann"]);
  });
});

import { describe, expect, it } from "vitest";
import { changesAny, changesField, clearInDraft, metadataEdit, startDraft, typeInDraft, yearProblem } from "../info/metadataEdit";
import { NO_METADATA, readTypedYear, YEAR_PROBLEM, type ItemMetadata } from "../library/itemMetadata";

const ITEM: ItemMetadata = { ...NO_METADATA, title: "Rooftop at sunset", year: 2019, genre: "Travel" };

describe("metadata editing", () => {
  it("starts one item's fields at its values, and several items' at Keep current", () => {
    expect(startDraft(ITEM).text).toEqual({ title: "Rooftop at sunset", year: "2019", genre: "Travel", creator: "", album: "", comment: "" });
    expect(startDraft(null)).toEqual({ text: { title: "", year: "", genre: "", creator: "", album: "", comment: "" }, cleared: [] });
  });

  it("reads a typed year as a whole number from 1 to 9999, empty as none, and anything else as not a year", () => {
    expect([readTypedYear("1"), readTypedYear(" 2019 "), readTypedYear("9999"), readTypedYear("0990"), readTypedYear("")]).toEqual([1, 2019, 9999, 990, null]);
    for (const text of ["0", "10000", "19.5", "-5", "1e3", "1,990", "year"]) {
      expect(readTypedYear(text), text).toBe("invalid");
    }
    expect(yearProblem(typeInDraft(startDraft(ITEM), "year", "20x9"))).toEqual({ message: YEAR_PROBLEM });
    expect(yearProblem(typeInDraft(startDraft(ITEM), "year", ""))).toBeNull();
  });

  it("sends only the fields one item's edit changed, trimmed, with an emptied field cleared", () => {
    let draft = startDraft(ITEM);
    expect(changesAny(draft, ITEM)).toBe(false);
    draft = typeInDraft(draft, "title", "  Rooftop at sunset  ");
    expect(changesField(draft, ITEM, "title")).toBe(false);
    draft = typeInDraft(typeInDraft(draft, "genre", ""), "creator", " Sam ");
    draft = typeInDraft(draft, "year", "2020");
    expect(metadataEdit(draft, ITEM)).toEqual({ year: 2020, genre: null, creator: "Sam" });
  });

  it("holds an edit whose year isn't one", () => {
    const draft = typeInDraft(startDraft(ITEM), "year", "20x9");
    expect(changesField(draft, ITEM, "year")).toBe(true);
    expect(metadataEdit(draft, ITEM)).toBeNull();
  });

  it("sends only the fields several items' edit typed in or cleared", () => {
    let draft = startDraft(null);
    expect(changesAny(draft, null)).toBe(false);
    draft = typeInDraft(draft, "genre", " Holiday ");
    draft = clearInDraft(draft, "comment", true);
    // Spaces alone are Keep current.
    draft = typeInDraft(draft, "creator", "  ");
    expect(metadataEdit(draft, null)).toEqual({ genre: "Holiday", comment: null });
    expect(changesField(draft, null, "creator")).toBe(false);
  });

  it("takes a cleared field back when it's typed in, and the undo takes it back to Keep current", () => {
    let draft = clearInDraft(startDraft(null), "title", true);
    expect(metadataEdit(draft, null)).toEqual({ title: null });
    draft = typeInDraft(draft, "title", "Part");
    expect(metadataEdit(draft, null)).toEqual({ title: "Part" });
    draft = clearInDraft(draft, "title", false);
    expect(changesAny(draft, null)).toBe(false);
    expect(draft.text.title).toBe("");
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  changesAny,
  changesField,
  clearInDraft,
  metadataEdit,
  releaseDateProblem,
  startDraft,
  typeInDraft,
  type ItemStart
} from "../info/metadataEdit";
import { fileNameStem, NOT_A_DAY, readTypedReleaseDate, RELEASE_DATE_PROBLEM } from "../library/itemMetadata";

const ITEM: ItemStart = { metadata: { title: "Rooftop at sunset", releaseDate: "2019-06-01" }, fileName: "rooftop.mp4" };

/** An item without a title or a release date, whose file's name has a dot before its extension. */
const UNTITLED: ItemStart = { metadata: { title: null, releaseDate: null }, fileName: "Holiday 2019.part1.mkv" };

/** A release date's text and what it reads as: the day's text, null for none, or "invalid". */
interface ReleaseDateTextCase {
  name: string;
  text: string;
  releaseDate: string | null | "invalid";
}

const releaseDateTextCases = JSON.parse(
  readFileSync(new URL("../../../../../../shared/fixtures/release-date-text.json", import.meta.url), "utf8")
) as ReleaseDateTextCase[];

describe("release date text", () => {
  it.each(releaseDateTextCases.map((entry) => [entry.name, entry] as const))("matches the shared fixture: %s", (_name, entry) => {
    const read = readTypedReleaseDate(entry.text);
    expect(read === NOT_A_DAY ? "invalid" : read).toBe(entry.releaseDate);
  });
});

describe("metadata editing", () => {
  it("starts one item's fields at its values, and several items' at Keep current", () => {
    expect(startDraft(ITEM).text).toEqual({ title: "Rooftop at sunset", releaseDate: "2019-06-01" });
    expect(startDraft(null)).toEqual({ text: { title: "", releaseDate: "" }, cleared: [] });
  });

  it("starts an item without a title at its file's name without the extension, as text to edit", () => {
    expect(startDraft(UNTITLED)).toEqual({ text: { title: "Holiday 2019.part1", releaseDate: "" }, cleared: [] });
    expect([fileNameStem("clip"), fileNameStem(".hidden"), fileNameStem("a.b.c")]).toEqual(["clip", ".hidden", "a.b"]);
  });

  it("keeps an item without a title untitled while its Title holds its file's name or is emptied, and saves an edited one", () => {
    let draft = startDraft(UNTITLED);
    expect(changesAny(draft, UNTITLED)).toBe(false);
    for (const text of ["", "  ", " Holiday 2019.part1 "]) {
      draft = typeInDraft(draft, "title", text);
      expect(changesField(draft, UNTITLED, "title"), text).toBe(false);
      expect(changesAny(draft, UNTITLED), text).toBe(false);
    }
    draft = typeInDraft(draft, "title", " Holiday ");
    expect(changesField(draft, UNTITLED, "title")).toBe(true);
    expect(metadataEdit(draft, UNTITLED)).toEqual({ title: "Holiday" });
    // The file's name with its extension is a title of its own.
    expect(metadataEdit(typeInDraft(draft, "title", "Holiday 2019.part1.mkv"), UNTITLED)).toEqual({ title: "Holiday 2019.part1.mkv" });
  });

  it("clears an emptied title on an item that has one, even when it is its file's name without the extension", () => {
    expect(metadataEdit(typeInDraft(startDraft(ITEM), "title", ""), ITEM)).toEqual({ title: null });
    const named = { metadata: { title: "Holiday 2019.part1", releaseDate: null }, fileName: UNTITLED.fileName };
    expect(metadataEdit(typeInDraft(startDraft(named), "title", " "), named)).toEqual({ title: null });
  });

  it("sends a title typed as the word invalid, which is text like any other, for one item and several", () => {
    expect(metadataEdit(typeInDraft(startDraft(ITEM), "title", "invalid"), ITEM)).toEqual({ title: "invalid" });
    expect(metadataEdit(typeInDraft(startDraft(null), "title", " invalid "), null)).toEqual({ title: "invalid" });
  });

  it("flags a release date that isn't a day, but not an empty one", () => {
    expect(releaseDateProblem(typeInDraft(startDraft(ITEM), "releaseDate", "2019-06"))).toEqual({ message: RELEASE_DATE_PROBLEM });
    expect(releaseDateProblem(typeInDraft(startDraft(ITEM), "releaseDate", " 2019-06-01 "))).toBeNull();
    expect(releaseDateProblem(typeInDraft(startDraft(ITEM), "releaseDate", ""))).toBeNull();
  });

  it("sends only the fields one item's edit changed, trimmed, with an emptied field cleared", () => {
    let draft = startDraft(ITEM);
    expect(changesAny(draft, ITEM)).toBe(false);
    draft = typeInDraft(draft, "title", "  Rooftop at sunset  ");
    expect(changesField(draft, ITEM, "title")).toBe(false);
    draft = typeInDraft(draft, "releaseDate", " 2019-06-01 ");
    expect(changesField(draft, ITEM, "releaseDate")).toBe(false);
    draft = typeInDraft(draft, "releaseDate", "");
    expect(metadataEdit(draft, ITEM)).toEqual({ releaseDate: null });
    draft = typeInDraft(draft, "title", " Sunset ");
    expect(metadataEdit(draft, ITEM)).toEqual({ title: "Sunset", releaseDate: null });
    draft = typeInDraft(draft, "releaseDate", " 1977-05-25 ");
    expect(metadataEdit(draft, ITEM)).toEqual({ title: "Sunset", releaseDate: "1977-05-25" });
  });

  it("holds an edit whose release date isn't a day", () => {
    const draft = typeInDraft(startDraft(ITEM), "releaseDate", "2019-02-30");
    expect(changesField(draft, ITEM, "releaseDate")).toBe(true);
    expect(metadataEdit(draft, ITEM)).toBeNull();
  });

  it("sends only the fields several items' edit typed in or cleared", () => {
    let draft = startDraft(null);
    expect(changesAny(draft, null)).toBe(false);
    draft = clearInDraft(draft, "releaseDate", true);
    // Spaces alone are Keep current.
    draft = typeInDraft(draft, "title", "  ");
    expect(metadataEdit(draft, null)).toEqual({ releaseDate: null });
    expect(changesField(draft, null, "title")).toBe(false);
    draft = typeInDraft(draft, "title", " Holiday ");
    expect(metadataEdit(draft, null)).toEqual({ title: "Holiday", releaseDate: null });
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

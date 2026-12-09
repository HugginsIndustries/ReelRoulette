import { describe, expect, it } from "vitest";
import { tagNameInText } from "../tags/tagNameText";

const CATEGORIES = [
  { id: "genre", name: "Genre" },
  { id: "mood", name: "Mood" }
];

const COMEDY = { id: "t-comedy", name: "Comedy", categoryId: "genre" };
const DRAMA = { id: "t-drama", name: "Drama", categoryId: "genre" };

describe("tagNameInText", () => {
  it("is the name alone while no other category has a tag of its name", () => {
    const among = { categories: CATEGORIES, tags: [COMEDY, DRAMA, { id: "t-calm", name: "Calm", categoryId: "mood" }] };
    expect(tagNameInText(COMEDY, among)).toBe(COMEDY.name);
  });

  it("adds the category's name while another category has a tag of its name, ignoring case and padding", () => {
    const mood = { id: "t-comedy-mood", name: " COMEDY ", categoryId: "mood" };
    const among = { categories: CATEGORIES, tags: [COMEDY, DRAMA, mood] };
    expect(tagNameInText(COMEDY, among)).toBe(`${COMEDY.name} (Genre)`);
    expect(tagNameInText(mood, among)).toBe(`${mood.name} (Mood)`);
    expect(tagNameInText(DRAMA, among)).toBe(DRAMA.name);
  });

  it("names Uncategorized for a tag without a category, whether or not the catalog lists it", () => {
    const loose = { id: "t-loose", name: "Comedy", categoryId: "" };
    const among = { categories: CATEGORIES, tags: [COMEDY, loose] };
    expect(tagNameInText(loose, among)).toBe(`${loose.name} (Uncategorized)`);
    expect(tagNameInText(COMEDY, among)).toBe(`${COMEDY.name} (Genre)`);
  });
});

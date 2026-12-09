import { categoryFold } from "../profiles/profileVisibility";
import type { CatalogTag } from "./tagEditorModel";
import { tagNameFold } from "./tagNameFold";
import { isUncategorizedCategoryId, UNCATEGORIZED_CATEGORY_NAME } from "./uncategorized";

/** The categories and tags a name is told apart among: the tag catalog's, or the Tags tab's with its held changes. */
export interface TagsAmong {
  categories: readonly { id: string; name: string }[];
  tags: readonly CatalogTag[];
}

/**
 * A tag's name in text that names it outside its category's list, such as a confirmation or a duplicate's card: its
 * name and its category's, as "Comedy (Genre)", when a tag in another category has its name, ignoring case, and
 * otherwise its name alone, so a library without shared names reads as it always has.
 */
export function tagNameInText(tag: CatalogTag, among: TagsAmong): string {
  // A category's tags have different names, so another tag of the name is in another category.
  const fold = tagNameFold(tag.name);
  if (!among.tags.some((other) => other.id !== tag.id && tagNameFold(other.name) === fold)) {
    return tag.name;
  }
  const categoryName = isUncategorizedCategoryId(tag.categoryId)
    ? UNCATEGORIZED_CATEGORY_NAME
    : among.categories.find((option) => categoryFold(option.id) === categoryFold(tag.categoryId))?.name;
  return categoryName ? `${tag.name} (${categoryName})` : tag.name;
}

/** The id of Uncategorized, the category of every tag without one of its own, which the server seeds and keeps last. */
export const UNCATEGORIZED_CATEGORY_ID = "uncategorized";

/** The name Uncategorized always shows by. */
export const UNCATEGORIZED_CATEGORY_NAME = "Uncategorized";

/** Whether a category id is Uncategorized's, ignoring case and spaces, or no id at all, which reads as it. */
export function isUncategorizedCategoryId(categoryId: unknown): boolean {
  const id = String(categoryId || "").trim().toLowerCase();
  return id === "" || id === UNCATEGORIZED_CATEGORY_ID;
}

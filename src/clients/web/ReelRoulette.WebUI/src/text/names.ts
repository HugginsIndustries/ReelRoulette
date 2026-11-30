/** Whether two names are the same, ignoring case. */
export function namesEqualIgnoringCase(a: string, b: string): boolean {
  return String(a || "").toLowerCase() === String(b || "").toLowerCase();
}

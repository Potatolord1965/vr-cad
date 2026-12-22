let counter = 0;
/** Persistent, collision-resistant id. Stored in the document and never reused. */
export function newId(prefix = "f"): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${rand}${(counter++).toString(36)}`;
}

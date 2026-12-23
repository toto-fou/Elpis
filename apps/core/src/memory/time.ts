// SPDX-License-Identifier: MIT
/** apps/core/src/memory/time.ts — day of a memory timestamp. */

/** `_iso_day`: local day YYYY-MM-DD of a timestamp in seconds, `""` when it is not one. */
export function isoDay(ts: unknown): string {
  if (typeof ts !== "number") return "";
  const d = new Date(ts * 1000);
  if (Number.isNaN(d.getTime())) return "";
  const deux = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;
}

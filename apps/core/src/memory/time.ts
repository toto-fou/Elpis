// SPDX-License-Identifier: MIT
/** apps/core/src/memory/time.ts — day of a memory timestamp. */
import { localDay } from "@elpis/common";

/** `_iso_day`: local day YYYY-MM-DD of a timestamp in seconds, `""` when it is not one. */
export function isoDay(ts: unknown): string {
  if (typeof ts !== "number") return "";
  const d = new Date(ts * 1000);
  return Number.isNaN(d.getTime()) ? "" : localDay(d);
}

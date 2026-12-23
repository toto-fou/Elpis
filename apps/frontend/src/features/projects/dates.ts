// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/projects/dates.ts — short date of a project row: the time today, else the day. */
import { formatDate, formatTime } from "../../platform/format";

/** `seconds`: epoch seconds, as the server sends them. */
export function shortDate(seconds: number): string {
  const at = new Date(seconds * 1000);
  return at.toDateString() === new Date().toDateString()
    ? formatTime(at, { hour: "2-digit", minute: "2-digit" })
    : formatDate(at, { day: "numeric", month: "short" });
}

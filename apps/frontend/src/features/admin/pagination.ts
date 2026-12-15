// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/pagination.ts — server-side pagination and sorting of the console lists: window (offset, limit), pages, sort direction. */

import { DECALAGE_MAX } from "@elpis/contracts";
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";

export const PER_PAGE = 50;

export interface Sort {
  col: string;
  dir: "asc" | "desc";
}

/** Columns whose first click sorts from A to Z; the others start with the largest or the most recent. */
const TEXT_COLUMNS: ReadonlySet<string> = new Set([
  "username",
  "kind",
  "status",
  "engine",
  "tool_name",
  "server_name",
  "run_id",
]);

/** Sort after a click on `col`: same column, reversed direction; other column, natural direction. */
export function sortBy(current: Sort, col: string): Sort {
  if (current.col === col) return { col, dir: current.dir === "asc" ? "desc" : "asc" };
  return { col, dir: TEXT_COLUMNS.has(col) ? "asc" : "desc" };
}

/** Value of `aria-sort` of a header. */
export function ariaSort(sort: Sort, col: string): "ascending" | "descending" | undefined {
  if (sort.col !== col) return undefined;
  return sort.dir === "asc" ? "ascending" : "descending";
}

/** `sort` and `dir` parameters of a request: absent for the server's default sort. */
export function sortParams(sort: Sort, byDefault: Sort): string[] {
  if (sort.col === byDefault.col && sort.dir === byDefault.dir) return [];
  return ["sort=" + encodeURIComponent(sort.col), "dir=" + sort.dir];
}

/** Number of reachable pages (the server bounds the offset). */
export function pageCount(total: number, perPage: number): number {
  const useful = Math.max(0, total);
  const reachable = Math.floor(DECALAGE_MAX / perPage) + 1;
  return Math.max(1, Math.min(Math.ceil(useful / perPage), reachable));
}

/** Page brought back into 1..pages. */
export function clampPage(page: number, total: number, perPage: number): number {
  return Math.max(1, Math.min(Math.floor(page) || 1, pageCount(total, perPage)));
}

/** Total larger than the part reachable with the maximum offset. */
export function exceedsLimit(total: number, perPage: number): boolean {
  return total > (Math.floor(DECALAGE_MAX / perPage) + 1) * perPage;
}

/** "1-50 of 1,284" (bounds and total in the French format). */
export function windowLabel(page: number, perPage: number, total: number, rowCount: number): string {
  if (total <= 0 || rowCount <= 0)
    return t("admin:common.pager.window_empty", { total: formatNumber(Math.max(0, total)) });
  const start = (page - 1) * perPage + 1;
  return t("admin:common.pager.window", {
    from: formatNumber(start),
    to: formatNumber(start + rowCount - 1),
    total: formatNumber(total),
  });
}

// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/period.ts — period shared by the Monitoring pages (24 h, 7 d, 30 d), remembered: choosing it on one page holds for the others. */
import type { TextKey } from "../../platform/i18n";
import { log } from "../../platform/log";

const STORAGE_KEY = "elpis_dashboard_scope_hours";
export const PERIODS: readonly { hours: number; label: TextKey }[] = Object.freeze([
  { hours: 24, label: "admin:common.periods.day" },
  { hours: 168, label: "admin:common.periods.week" },
  { hours: 720, label: "admin:common.periods.month" },
]);

/** Valid period (24, 168 or 720 h), 24 h otherwise. */
export function validPeriod(h: unknown): number {
  const n = typeof h === "number" ? h : parseInt(String(h ?? ""), 10);
  return n === 168 || n === 720 ? n : 24;
}

/** Source of truth in memory, read once from the storage: a failing storage or another window does not change it. */
let current: number | null = null;

export function readPeriod(): number {
  if (current === null) {
    try {
      current = validPeriod(localStorage.getItem(STORAGE_KEY));
    } catch {
      current = 24;
    }
  }
  return current;
}

export function writePeriod(h: number): void {
  current = validPeriod(h);
  try {
    localStorage.setItem(STORAGE_KEY, String(current));
  } catch (err) {
    log.debug("[admin-periode] period not stored", err);
  }
}

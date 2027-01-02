// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/formats.ts — console display formats: sizes. */
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

const BYTE_UNITS = [
  "admin:units.byte",
  "admin:units.kilobyte",
  "admin:units.megabyte",
  "admin:units.gigabyte",
  "admin:units.terabyte",
] as const satisfies readonly TextKey[];

/** Readable size, 1,024 of a unit to the next. */
export function formatBytes(n: number): string {
  let v = n;
  let i = 0;
  while (v >= 1024 && i < BYTE_UNITS.length - 1) {
    v /= 1024;
    i += 1;
  }
  const unit = t(BYTE_UNITS[i] ?? BYTE_UNITS[0]);
  return `${i === 0 ? v : formatNumber(v, { maximumFractionDigits: 1 })} ${unit}`;
}

// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/formats.ts — console display formats: sizes in binary units. */
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

const BYTE_UNITS = [
  "admin:common.units.byte",
  "admin:common.units.kibibyte",
  "admin:common.units.mebibyte",
  "admin:common.units.gibibyte",
  "admin:common.units.tebibyte",
] as const satisfies readonly TextKey[];

/** Readable size in binary units (KiB, MiB, GiB, TiB). */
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

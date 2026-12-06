// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/fs/since.ts — the `since=` forms of list_files: an epoch in seconds, a relative duration, a local date. */
import { BLANC_PY } from "@elpis/common";

/** What `since=` accepts, as the correction to the model names it. */
export const SINCE_FORMS =
  "a relative duration (30m, 1h, 7d, 2w), a date (2025-01-01 or 2025-01-01 12:30:00) or an epoch in seconds";

const DUREE = new RegExp(`^([0-9]+)${BLANC_PY}*([smhdw])$`, "u");
const UNITES: Readonly<Record<string, number>> = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
const D = "[0-9]";
const JOUR = `(3[01]|[12]${D}|0[1-9]|[1-9]| [1-9])`;
const DATE = `(${D}${D}${D}${D})-(1[0-2]|0[1-9]|[1-9])-${JOUR}`;
const HEURE = `(2[0-3]|[01]${D}|${D}):([0-5]${D}|${D}):(6[01]|[0-5]${D}|${D})`;
/** Formats de `datetime.strptime` essayés (`_strptime` : regex, IGNORECASE, espace → `\s+`). */
const FORMATS_ISO = [
  new RegExp(`^${DATE}`, "iu"),
  new RegExp(`^${DATE}T${HEURE}`, "iu"),
  new RegExp(`^${DATE}${BLANC_PY}+${HEURE}`, "iu"),
];

function bissextile(a: number): boolean {
  return (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;
}

/** `datetime(...).timestamp()` d'une date locale ; `null` hors bornes de `datetime`. */
function horodatageLocal(c: readonly number[]): number | null {
  const [a, mo, j, h = 0, mi = 0, s = 0] = c as [number, number, number, number?, number?, number?];
  const jours = [31, bissextile(a) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1] ?? 0;
  if (a < 1 || j > jours || s > 59) return null;
  const d = new Date(2000, 0, 1, 0, 0, 0, 0);
  d.setFullYear(a, mo - 1, j);
  d.setHours(h, mi, s, 0);
  return d.getTime() / 1000;
}

/** An epoch in seconds: a decimal number, sign and exponent allowed. */
const EPOCH = /^[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/u;

/** `_parse_since` : epoch, durée relative (`1h`, `7d`, `30m`) ou date ISO locale ; `null` sinon. */
export function parseSince(valeur: string, maintenant = Date.now() / 1000): number | null {
  if (!valeur) return null;
  const s = valeur.trim();
  if (EPOCH.test(s)) return Number(s);
  const m = DUREE.exec(s.toLowerCase());
  if (m) return maintenant - Number(m[1]) * (UNITES[m[2] as string] as number);
  for (const f of FORMATS_ISO) {
    const r = f.exec(s);
    if (r === null || r[0].length !== s.length) continue;
    const t = horodatageLocal(r.slice(1).map(Number));
    if (t !== null) return t;
  }
  return null;
}

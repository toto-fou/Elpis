// SPDX-License-Identifier: MIT
/** apps/core/src/observability/fuseau.ts — time zones of the charts, read in the zone files of the system: the ones SQL reads for `localtime`. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { bestEffort, isAbsent } from "@elpis/common";

const DAY = 86400;
const FOLDERS = ["/usr/share/zoneinfo", "/usr/lib/zoneinfo", "/usr/share/lib/zoneinfo", "/etc/zoneinfo"];

interface Local {
  /** Seconds east of UTC. */
  readonly offset: number;
  /** Abbreviation (`CET`). */
  readonly name: string;
}
type Change = Local & { readonly ts: number };

/** `±h[h][:mm[:ss]]` in seconds; nothing = 0. */
function seconds(text: string): number {
  const [h = 0, m = 0, s = 0] = text.replace(/^[+-]/u, "").split(":").map(Number);
  return (h * 3600 + m * 60 + s) * (text.startsWith("-") ? -1 : 1) || 0;
}

/** Wall-clock time of a yearly change: `M10.5.0/3` (month, week with 5 for the last, day, hour), `J60` (day of the year, 29 February never counted) or `59` (days after 1 January). */
function yearlyChange(text: string, year: number): number {
  const [date = "", time = "2"] = text.split("/");
  const at = (month: number, day: number): number => Date.UTC(year, month, day) / 1000 + seconds(time);
  const [n = 0, week = 0, weekday = 0] = date.replace(/^[JM]/u, "").split(".").map(Number);
  if (date.startsWith("J")) return n < 60 ? at(0, n) : at(2, n - 59);
  if (!date.startsWith("M")) return at(0, n + 1);
  const day = 1 + ((7 + weekday - new Date(Date.UTC(year, n - 1, 1)).getUTCDay()) % 7) + (week - 1) * 7;
  return at(n - 1, day > new Date(Date.UTC(year, n, 0)).getUTCDate() ? day - 7 : day);
}

/** What is in force at an instant by a rule (`CET-1CEST,M3.5.0,M10.5.0/3`), as zone files end with and as `TZ` can hold. */
function byRule(rule: string, ts: number): Local {
  const [zones = "", start = "M3.2.0", end = "M11.1.0"] = rule.split(",");
  const [std = "", west = "", summer, east] =
    /^(<.+?>|[A-Z]+)([+-]?[\d:]*)(?:(<.+?>|[A-Z]+)([+-]?[\d:]*))?/iu.exec(zones)?.slice(1) ?? [];
  const local = (name: string, offset: number): Local => ({
    name: name.replace(/[<>]/gu, ""),
    offset: offset || 0,
  });
  const winter = local(std, -seconds(west));
  if (summer === undefined) return winter;
  const other = local(summer, east ? -seconds(east) : winter.offset + 3600);
  const year = new Date(ts * 1000).getUTCFullYear();
  const [a, b] = [yearlyChange(start, year) - winter.offset, yearlyChange(end, year) - other.offset];
  return (a < b ? a <= ts && ts < b : a > b && (ts < b || a <= ts)) ? other : winter;
}

/** One block of a zone file (TZif), its times on `size` bytes: its changes after what was in force before them, and where it ends. */
function readBlock(d: Buffer, at: number, size: 4 | 8): { changes: Change[]; end: number } {
  const count = (i: number): number => d.readUInt32BE(at + 20 + 4 * i);
  const [utc, std, leaps, times, kinds, chars] = [count(0), count(1), count(2), count(3), count(4), count(5)];
  const indexes = at + 44 + times * size;
  const names = indexes + times + kinds * 6;
  const locals = Array.from({ length: kinds }, (_, i) => {
    const p = indexes + times + i * 6;
    const name = names + d.readUInt8(p + 5);
    const text = d.toString("latin1", name, d.indexOf(0, name));
    return { offset: d.readInt32BE(p), summer: d[p + 4] === 1, name: text };
  });
  const changes = Array.from({ length: times }, (_, i) => {
    const p = at + 44 + i * size;
    const ts = size === 8 ? Number(d.readBigInt64BE(p)) : d.readInt32BE(p);
    return { ts, ...(locals[d.readUInt8(indexes + i)] as Local) };
  });
  const before = locals.find((l) => !l.summer) ?? changes[0] ?? locals[0];
  if (!before) throw new Error("zone file without local time");
  return {
    changes: [{ ...before, ts: -Infinity }, ...changes],
    end: names + chars + leaps * (size + 4) + std + utc,
  };
}

/** A zone, from its file. */
export class Zone {
  private readonly changes: readonly Change[];
  /** What follows the last change of the file (2037 on Debian and Ubuntu); `""` when nothing does. */
  private readonly rule: string;

  constructor(file: string) {
    const d = readFileSync(file);
    if (d.toString("latin1", 0, 4) !== "TZif") throw new Error(`not a zone file: ${file}`);
    const first = readBlock(d, 0, 4);
    const { changes, end } = d[4] === 0 ? first : readBlock(d, first.end, 8);
    this.changes = changes;
    this.rule = d.toString("latin1", end).trim();
  }

  /** What is in force at a UTC instant. */
  at(ts: number): Local {
    const i = this.changes.findLastIndex((c) => c.ts <= ts);
    return this.rule && i === this.changes.length - 1 ? byRule(this.rule, ts) : (this.changes[i] as Change);
  }

  /** Offset of a wall-clock time: in a skipped or repeated hour, the one before the change, or after it with `fold` 1. */
  wallOffset(wall: number, fold: 0 | 1 = 0): number {
    const [a, b] = [this.at(wall - DAY).offset, this.at(wall + DAY).offset];
    return this.at(wall - (fold ? Math.min(a, b) : Math.max(a, b))).offset;
  }

  /** 1 in the second pass of a repeated hour. */
  fold(ts: number): 0 | 1 {
    const { offset } = this.at(ts);
    return this.wallOffset(ts + offset) === offset ? 0 : 1;
  }
}

/** File of a zone name; `null` when no folder has it or when the name leaves them. */
function zoneFile(name: string, folders: readonly string[]): string | null {
  if (!name || path.isAbsolute(name) || path.posix.normalize(name) !== name || name.startsWith(".."))
    return null;
  return folders.map((f) => path.join(f, name)).find((f) => existsSync(f)) ?? null;
}

/** A named zone; throws when it is unknown. */
export function namedZone(name: string, folders: readonly string[] = FOLDERS): Zone {
  const file = zoneFile(name, folders);
  if (file === null) throw new Error(`No time zone found with key ${name}`);
  return new Zone(file);
}

/** The zone of the server at an instant, as the libc reads it: the zone, the file or the rule in `TZ`, else /etc/localtime, else UTC. */
export function serverZone(ts: number, tz = process.env["TZ"]): Local {
  const key = tz === undefined ? "UTC0" : (tz || "Universal").replace(/^:/u, "");
  const file = tz === undefined ? "/etc/localtime" : path.isAbsolute(key) ? key : zoneFile(key, FOLDERS);
  const read = (): Local | null => (file === null ? null : new Zone(file).at(ts));
  return bestEffort("[observability] read the server zone", read, isAbsent) ?? byRule(key, ts);
}

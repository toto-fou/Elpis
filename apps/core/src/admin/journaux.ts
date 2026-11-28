// SPDX-License-Identifier: MIT
/** apps/core/src/admin/journaux.ts — fin du journal JSONL commun, filtrée (access_logging.read_recent_events). */
import { readFile } from "node:fs/promises";

import { estDict, isErrno, pyJsonLoads, warnThrottled } from "@elpis/common";

export interface FiltresJournal {
  readonly limit: number;
  readonly services: readonly string[] | null;
  readonly levels: readonly string[] | null;
  readonly categories: readonly string[] | null;
  readonly sinceTs: number | null;
}

const DECODEUR = new TextDecoder("utf-8", { ignoreBOM: true });

/** `bytes.splitlines()` : coupe sur `\n`, `\r\n` et `\r`. */
function lignes(octets: Buffer): Buffer[] {
  const out: Buffer[] = [];
  let debut = 0;
  for (let i = 0; i < octets.length; i++) {
    const c = octets[i];
    if (c !== 0x0a && c !== 0x0d) continue;
    out.push(octets.subarray(debut, i));
    if (c === 0x0d && octets[i + 1] === 0x0a) i++;
    debut = i + 1;
  }
  if (debut < octets.length) out.push(octets.subarray(debut));
  return out;
}

/** A text field of a log line: "" when absent, `null` when the line is not an object or the field is not text. */
function textField(rec: unknown, key: string): string | null {
  if (!estDict(rec)) return null;
  if (!Object.hasOwn(rec, key)) return "";
  const v = rec[key];
  return typeof v === "string" ? v : null;
}

/** The timestamp of a log line: 0 when absent, `null` when the line is not an object or the field is not a number (an integer past 2^53 and a float read from JSON count). */
function timestampField(rec: unknown): number | null {
  if (!estDict(rec)) return null;
  if (!Object.hasOwn(rec, "ts")) return 0;
  const v = rec["ts"];
  const n = typeof v === "object" && v !== null ? v.valueOf() : v;
  if (typeof n === "bigint") return Number(n);
  return typeof n === "number" ? n : null;
}

/** `read_recent_events` : journal courant puis `.1`, du plus récent au plus ancien, rendu dans l'ordre chronologique. */
export async function lireEvenementsRecents(chemin: string, f: FiltresJournal): Promise<unknown[]> {
  const services = f.services?.length ? new Set(f.services.map((s) => s.toLowerCase())) : null;
  const niveaux = f.levels?.length ? new Set(f.levels.map((l) => l.toUpperCase())) : null;
  const categories = f.categories?.length ? new Set(f.categories.map((c) => c.toLowerCase())) : null;
  const out: unknown[] = [];
  for (const fichier of [chemin, `${chemin}.1`]) {
    let octets: Buffer;
    try {
      octets = await readFile(fichier);
    } catch (e) {
      if (!isErrno(e, "ENOENT")) warnThrottled("[admin] log file unreadable", e);
      continue;
    }
    for (const ligne of lignes(octets).reverse()) {
      if (!ligne.length) continue;
      let rec: unknown;
      try {
        rec = pyJsonLoads(DECODEUR.decode(ligne));
      } catch {
        continue;
      }
      const service = services ? textField(rec, "service") : "";
      const level = niveaux ? textField(rec, "level") : "";
      const category = categories ? textField(rec, "category") : "";
      const ts = f.sinceTs !== null ? timestampField(rec) : 0;
      if (service === null || level === null || category === null || ts === null) {
        warnThrottled(
          "[admin] log line skipped by the filters",
          new Error("a filtered field is not readable"),
        );
        continue;
      }
      if (services && !services.has(service.toLowerCase())) continue;
      if (niveaux && !niveaux.has(level.toUpperCase())) continue;
      if (categories && !categories.has(category.toLowerCase())) continue;
      if (f.sinceTs !== null && ts < f.sinceTs) continue;
      out.push(rec);
      if (out.length >= f.limit) break;
    }
    if (out.length >= f.limit) break;
  }
  return out.reverse();
}

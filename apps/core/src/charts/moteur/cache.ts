// SPDX-License-Identifier: MIT
/** apps/core/src/charts/moteur/cache.ts — cache des options ECharts `<tmp>/elpis_charts/<compte>/<id>.json` : écriture au format que relisent `incrustation.ts` et `office` (port de chart_tools.py, persistance). */
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { modePartage, bestEffort, isErrno, suffixSignatureJson } from "@elpis/common";
import { envInt } from "@elpis/config";

import { ChartDataError } from "./errors";
import { baseGraphiques, idGraphiqueSur, lireCacheGraphique, nomSur } from "../incrustation";

/** `_safe_username`. */
export const safeUsername = nomSur;

/** `_charts_base` : `CHART_CACHE_DIR`, sinon `<tmp>/elpis_charts`. */
const chartsBase = baseGraphiques;

/** Nombre de configs gardées par compte (`TOOL_CHART_CACHE_MAX`, au moins 50 ; vide ou illisible : 1000). */
function chartCacheMax(): number {
  return Math.max(50, envInt(process.env, "TOOL_CHART_CACHE_MAX") ?? 1000);
}

/** `Path.unlink()` dont l'échec est ignoré. */
function supprimerSiPresent(p: string): void {
  bestEffort(
    "[charts] cache file removal",
    () => unlinkSync(p),
    (e) => isErrno(e, "ENOENT"),
  );
}

/** `_chmod_cross_writable` : 0700 (dossier) ou 0600 (fichier), lisibles par le groupe des données s'il y en a un (l'hôte d'outils y lit les graphiques d'Office), sans suivre les liens, sans jamais échouer. */
function chmodPrive(p: string, dossier: boolean): void {
  bestEffort(
    "[charts] cache chmod",
    () => {
      if (lstatSync(p).isSymbolicLink()) return;
      chmodSync(p, modePartage(dossier ? 0o700 : 0o600, true));
    },
    (e) => isErrno(e, "ENOENT"),
  );
}

/** `_charts_dir` : dossier du compte, créé au besoin, base et compte en 0700. */
export function chartsDir(username: string | null | undefined): string {
  const base = chartsBase();
  const d = path.join(base, safeUsername(username ?? ""));
  mkdirSync(d, { recursive: true });
  chmodPrive(base, true);
  chmodPrive(d, true);
  return d;
}

/** `_prune_charts` : supprime les configs les plus anciennes au-delà de `keep`. */
export function pruneCharts(d: string, keep: number = chartCacheMax()): void {
  bestEffort(
    "[charts] cache prune",
    () => {
      const fichiers = readdirSync(d)
        .filter((nom) => nom.endsWith(".json"))
        .map((nom) => ({ nom, mtime: statSync(path.join(d, nom)).mtimeMs }))
        .sort((a, b) => a.mtime - b.mtime);
      for (const { nom } of fichiers.slice(0, keep === 0 ? 0 : Math.max(0, fichiers.length - keep)))
        supprimerSiPresent(path.join(d, nom));
    },
    (e) => isErrno(e, "ENOENT"),
  );
}

/** JSON text of an option, a long integer as its nearest number; a number that is not finite or a text holding a lone surrogate cannot be written. */
function optionJson(cfg: unknown): string {
  return JSON.stringify(cfg, (key, v: unknown) => {
    if (!key.isWellFormed() || (typeof v === "string" && !v.isWellFormed()))
      throw new ChartDataError("the chart option holds a text that is not valid Unicode");
    if (typeof v === "number" && !Number.isFinite(v))
      throw new ChartDataError("the chart option holds a number that is not finite");
    return typeof v === "bigint" ? Number(v) : v;
  });
}

/** Id of an option: the first 12 hexadecimal digits of the SHA-1 of its JSON text with sorted keys and the separators `", "` and `": "`; an option keeps the id and file it had, except one holding a whole-number float (written `100`, once `100.0`), which gets a new id and file while the earlier file is still served. */
function chartIdOf(cfg: unknown): string {
  return createHash("sha1").update(suffixSignatureJson(cfg), "utf8").digest("hex").slice(0, 12);
}

/** `_save_chart_config`: writes the option as JSON text (when its file is absent) and returns its id; ChartDataError (a number that is not finite, a text that is not valid Unicode) or a file system error. */
export function saveChartConfig(cfg: unknown, username: string | null | undefined): string {
  const payload = optionJson(cfg);
  const chartId = chartIdOf(cfg);
  const d = chartsDir(username);
  const chemin = path.join(d, `${chartId}.json`);
  if (!existsSync(chemin)) {
    const tmp = `${chemin}.tmp`;
    try {
      writeFileSync(tmp, payload, "utf8");
      renameSync(tmp, chemin);
    } catch (e) {
      supprimerSiPresent(tmp);
      throw e;
    }
    chmodPrive(chemin, false);
    pruneCharts(d);
  }
  return chartId;
}

/** Ressource `chart://<compte>/<id>` : texte de l'option, ou l'enveloppe `chart_not_found`. */
export function chartResource(username: string, chartId: string): string {
  const octets = lireCacheGraphique(safeUsername(username), idGraphiqueSur(chartId));
  if (octets === null) return JSON.stringify({ ok: false, error: "chart_not_found", chart_id: chartId });
  return octets.toString("utf-8");
}

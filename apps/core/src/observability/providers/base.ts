// SPDX-License-Identifier: MIT
/** apps/core/src/observability/providers/base.ts — contract of a dashboard widget and shared queries: window, counters, averages, percentiles, sizes. */
import { statSync } from "node:fs";
import type { Dirent } from "node:fs";
import { lstat, opendir, stat } from "node:fs/promises";
import path from "node:path";

import { bestEffort, fixedText, isErrno } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { jsonGet } from "@elpis/db";
import type { Executeur } from "@elpis/db";
import { formatsFor } from "@elpis/i18n";
import type { TextKey } from "@elpis/i18n";

import { currentLanguage, decimals, t } from "../../language";
import { isFsAbsent } from "../expected-errors";
import { storedCount } from "../figures-schema";
import type { PointSysteme } from "../moniteur";
import type { FrequenceCpu, MemoireVirtuelle, UsageDisque } from "../sondes";

/** Mesures du système lues par les widgets « ressources » (sondes /proc par défaut, figées dans les tests). */
export interface SystemeMetriques {
  virtualMemory(): MemoireVirtuelle;
  diskUsage(chemin: string): UsageDisque;
  cpuCountLogical(): number | null;
  cpuCountCores(): number | null;
  cpuFreq(): FrequenceCpu | null;
  /** Date de création du process (`Process.create_time()`). */
  createTime(): number;
  /** `_db_size_bytes` : base SQLite et ses fichiers -wal/-shm. */
  tailleBase(): number;
  /** `_dir_size_bytes` d'un dossier (chemin relatif au répertoire courant du process). */
  tailleDossier(chemin: string): Promise<number>;
}

export interface ContexteMetriques {
  readonly base: Executeur;
  readonly systeme: SystemeMetriques;
  /** Historique du moniteur de fond (10 min) du process qui sert le tableau de bord. */
  readonly historique: () => readonly PointSysteme[];
  /** `get_llm_health_sync` du serveur d'inférence intégré. */
  readonly santeLlm: () => Promise<Dict>;
  /** Résultats gardés quelques secondes par widget et période (contexte du process ; absent = toujours recalculés). */
  readonly garderResultats?: boolean;
}

export interface Fournisseur {
  readonly id: string;
  readonly title: TextKey;
  readonly type: string;
  readonly width: string;
  readonly category: string;
  readonly purgeSpec: Dict | null;
  /** Durée de vie d'un résultat gardé, en ms ; absente = selon la période (20, 30 ou 60 s). */
  readonly ttlMs?: number;
  /** Vrai si le résultat ne dépend pas de la période : un seul résultat gardé pour toutes les périodes. */
  readonly sansPeriode?: boolean;
  getData(ctx: ContexteMetriques, scopeHours?: number): Promise<Dict>;
}

export interface DefinitionFournisseur {
  id: string;
  title: TextKey;
  type: string;
  width?: string;
  category?: string;
  eventTypes?: readonly string[];
  purgeSpec?: Dict | null;
  ttlMs?: number;
  sansPeriode?: boolean;
  getData(ctx: ContexteMetriques, scopeHours?: number): Promise<Dict>;
}

/** Valeurs par défaut de `MetricProvider` : demi-largeur, catégorie générale, purge par les types d'événements suivis. */
export function fournisseur(d: DefinitionFournisseur): Fournisseur {
  const eventTypes = d.eventTypes ?? [];
  return {
    id: d.id,
    title: d.title,
    type: d.type,
    width: d.width ?? "1/2",
    category: d.category ?? "general",
    purgeSpec:
      d.purgeSpec !== undefined
        ? d.purgeSpec
        : eventTypes.length
          ? { target: "metric_events", event_types: [...eventTypes] }
          : null,
    ...(d.ttlMs !== undefined ? { ttlMs: d.ttlMs } : {}),
    ...(d.sansPeriode ? { sansPeriode: true } : {}),
    getData: d.getData,
  };
}

/** What a figure tile shows: value and unit, then what the state adds (state, detail) or replaces (colour). */
export type Reading = Dict & { value: unknown; unit: unknown };

/** A figure tile, a quarter of the width: `read` receives the period of the list, then the one asked for as it came. */
export function tile(
  d: Omit<DefinitionFournisseur, "type" | "width" | "getData"> & {
    icon: string;
    color: string;
    read(ctx: ContexteMetriques, hours: number, asked?: number): Promise<Reading>;
  },
): Fournisseur {
  return fournisseur({
    ...d,
    type: "value",
    width: "1/4",
    getData: async (ctx, asked) => {
      const { value, unit, ...state } = await d.read(ctx, scopeHours(asked), asked);
      return { value, unit, color: d.color, icon: d.icon, ...state };
    },
  });
}

export const SCOPE_HOURS_CHOICES = [24, 168, 720] as const;

/** `_scope_hours` : 24, 168 ou 720 ; toute autre fenêtre retombe sur 24 h. */
export function scopeHours(override: number | null = null): number {
  const h = Math.trunc(override ?? 24);
  return (SCOPE_HOURS_CHOICES as readonly number[]).includes(h) ? h : 24;
}

const PERIODS: Readonly<Record<number, TextKey>> = {
  24: "admin:common.periods.day",
  168: "admin:common.periods.week",
  720: "admin:common.periods.month",
};

/** A period as it is read: `24 h`, `7 d`. */
export function scopeLabel(hours: number): string {
  const key = PERIODS[hours];
  return key === undefined ? t("server:metrics.period.hours", { hours }) : t(key);
}

/** The same without its space (`24h`, `7d`), after a unit. */
export function tightScopeLabel(hours: number): string {
  return scopeLabel(hours).replace(" ", "");
}

/** `12.3 %` as the language writes it. */
export function percent(value: number): string {
  return t("server:chart.percent", { value: decimals(value) });
}

/** Label of a day or hour bucket (`YYYY-MM-DD`, `YYYY-MM-DDTHH:MM`): day and month in the order of the language. */
export function bucketLabel(iso: string): string {
  if (iso.length < 10) return iso;
  const day = formatsFor(currentLanguage()).date(`${iso.slice(0, 10)}T00:00:00Z`, {
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  });
  return iso.length >= 16 ? `${day} ${iso.slice(11, 16)}` : day;
}

export function maintenant(): number {
  return Date.now() / 1000;
}

/** `_count_metric` : événements d'un type sur la fenêtre. */
export async function countMetric(x: Executeur, eventType: string, hours = 24): Promise<number> {
  const [r] = await x.valeurs("SELECT COUNT(*) FROM metric_events WHERE event_type=? AND created_at>?", [
    eventType,
    maintenant() - hours * 3600,
  ]);
  return r ? storedCount(r[0], "metric count") : 0;
}

/** `_avg_metric` : moyenne arrondie à 0,1 (flottant), 0 entier sans événement. */
export async function avgMetric(x: Executeur, eventType: string, hours = 24): Promise<number> {
  const [r] = await x.valeurs(
    "SELECT AVG(value) FROM metric_events WHERE event_type=? AND created_at>? AND value>0",
    [eventType, maintenant() - hours * 3600],
  );
  const v = r?.[0];
  return v === null || v === undefined ? 0 : Number(fixedText(Number(v), 1));
}

const BRUT_SQLITE = "CAST((SELECT n FROM c) * ? / 100.0 AS INTEGER)";
const RANG_SQLITE = `(CASE WHEN ${BRUT_SQLITE} > (SELECT n FROM c) - 1 THEN (SELECT n FROM c) - 1 ELSE ${BRUT_SQLITE} END)`;

/** Valeurs de rang `floor(n × p / 100)` des valeurs triées, arrondies à 0,01 (0 sans donnée) : le tri reste dans la base, seules les lignes visées remontent. */
export async function percentilesMetric(
  x: Executeur,
  eventType: string,
  hours: number,
  percentiles: readonly number[],
): Promise<number[]> {
  const filtre = "event_type=? AND created_at>? AND value>0";
  const params = [eventType, maintenant() - hours * 3600];
  const lignes =
    x.dialecte === "postgres"
      ? await x.valeurs(
          `WITH c AS (SELECT COUNT(*) AS n FROM metric_events WHERE ${filtre}), ` +
            `r AS (SELECT CASE WHEN FLOOR(c.n * v.p / 100.0) > c.n - 1 THEN c.n - 1 ELSE FLOOR(c.n * v.p / 100.0) END AS k ` +
            `FROM (${percentiles.map((_, i) => (i === 0 ? "SELECT CAST(? AS INTEGER) AS p" : "SELECT CAST(? AS INTEGER)")).join(" UNION ALL ")}) v CROSS JOIN c) ` +
            "SELECT t.rn, t.value, c.n FROM (SELECT value, ROW_NUMBER() OVER (ORDER BY value) - 1 AS rn " +
            `FROM metric_events WHERE ${filtre}) t JOIN r ON t.rn = r.k CROSS JOIN c`,
          [...params, ...percentiles, ...params],
        )
      : await x.valeurs(
          `WITH c AS (SELECT COUNT(*) AS n FROM metric_events WHERE ${filtre}) ` +
            "SELECT rn, value, (SELECT n FROM c) FROM (SELECT value, ROW_NUMBER() OVER (ORDER BY value) - 1 AS rn " +
            `FROM metric_events WHERE ${filtre}) t WHERE rn IN (${percentiles.map(() => RANG_SQLITE).join(",")})`,
          [...params, ...params, ...percentiles.flatMap((p) => [p, p])],
        );
  const n = lignes[0] ? storedCount(lignes[0][2], "metric count") : 0;
  if (n <= 0) return percentiles.map(() => 0);
  const rangs = percentiles.map((p) => Math.max(0, Math.min(n - 1, Math.trunc((n * p) / 100))));
  const parRang = new Map(lignes.map((l) => [Number(l[0]), l[1]]));
  return rangs.map((r) => {
    const v = parRang.get(r);
    return typeof v === "number" ? Number(fixedText(v, 2)) : 0;
  });
}

/** `_percentile_metric` : un seul percentile (voir `percentilesMetric`). */
export async function percentileMetric(
  x: Executeur,
  eventType: string,
  hours: number,
  percentile: number,
): Promise<number> {
  const [v] = await percentilesMetric(x, eventType, hours, [percentile]);
  return v ?? 0;
}

/** `_distinct_users` : comptes distincts (tag `user`) ayant envoyé un message sur la fenêtre. */
export async function distinctUsers(x: Executeur, hours: number): Promise<number> {
  const user = jsonGet("tags_json", "user", x.dialecte);
  const [r] = await x.valeurs(
    `SELECT COUNT(DISTINCT ${user}) FROM metric_events WHERE event_type='message_sent' AND created_at>? ` +
      `  AND ${user} IS NOT NULL   AND ${user} != ''`,
    [maintenant() - hours * 3600],
  );
  return r ? storedCount(r[0], "metric count") : 0;
}

/** `_db_size_bytes` : fichier SQLite et ses fichiers -wal et -shm ; 0 si illisible. */
export function dbSizeBytes(chemin: string): number {
  let total = 0;
  for (const suffixe of ["", "-wal", "-shm"]) {
    total +=
      bestEffort(
        "[observability] db file size",
        () => statSync(chemin + suffixe).size,
        (e) => isErrno(e, "ENOENT"),
      ) ?? 0;
  }
  return total;
}

/** `_dir_size_bytes` : parcours comme `os.walk` (liens vers des dossiers ni suivis ni comptés), arrêt dès 32 000 entrées lues (dossiers compris), 4 000 dossiers ouverts ou 1 s de parcours, la valeur partielle est alors rendue ; E/S asynchrones par lots, la boucle n'est jamais gelée. */
export async function dirSizeBytes(racine: string): Promise<number> {
  const PLAFOND = 32000;
  const MAX_DOSSIERS = 4000;
  const BUDGET_MS = 1000;
  const limite = performance.now() + BUDGET_MS;
  let total = 0;
  let vus = 0;
  let ouverts = 0;
  const parcourir = async (dossier: string): Promise<boolean> => {
    const entrees: Dirent[] = [];
    let plein = false;
    if (++ouverts > MAX_DOSSIERS || performance.now() > limite) return false;
    await bestEffort(
      "[observability] read folder size",
      async () => {
        for await (const e of await opendir(dossier, { bufferSize: 1024 })) {
          entrees.push(e);
          if (++vus >= PLAFOND) {
            plein = true;
            break;
          }
        }
      },
      isFsAbsent,
    );
    const sousDossiers: string[] = [];
    const fichiers: string[] = [];
    for (const e of entrees) {
      const p = path.join(dossier, e.name);
      let estDossier = e.isDirectory();
      if (!estDossier && e.isSymbolicLink())
        estDossier =
          (await bestEffort(
            "[observability] stat symlink",
            () => stat(p).then((x) => x.isDirectory()),
            isFsAbsent,
          )) ?? false;
      if (!estDossier) fichiers.push(p);
      else if (!e.isSymbolicLink()) sousDossiers.push(p);
    }
    for (let i = 0; i < fichiers.length; i += 64) {
      const tailles = await Promise.all(
        fichiers
          .slice(i, i + 64)
          .map((f) =>
            bestEffort("[observability] lstat file", () => lstat(f).then((x) => x.size), isFsAbsent).then(
              (taille) => taille ?? 0,
            ),
          ),
      );
      for (const t of tailles) total += t;
    }
    if (plein) return false;
    for (const d of sousDossiers) if (!(await parcourir(d))) return false;
    return true;
  };
  await parcourir(racine);
  return total;
}

/** `_fill_state` : remplissage d'une ressource → état affiché (`null` = normal). */
export function fillState(percent: number): string | null {
  if (percent >= 90) return "danger";
  if (percent >= 80) return "warn";
  return null;
}

/** Texte tronqué à 16 points de code suivis de « … » au-delà de 18. */
export function nomCourt(nom: string): string {
  const points = Array.from(nom);
  return points.length > 18 ? points.slice(0, 16).join("") + "…" : nom;
}

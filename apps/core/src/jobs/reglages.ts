// SPDX-License-Identifier: MIT
/** apps/core/src/jobs/reglages.ts — réglages des tâches de fond (section `jobs` de la configuration des exécuteurs) : défauts, bornes, lecture vivante. */
import { estDict, HttpError, integerFromText } from "@elpis/common";
import { configFile } from "@elpis/config";
import type { ExecutorsSection } from "@elpis/config";

export interface ReglagesJobs {
  readonly max_per_chat: number;
  readonly max_per_user: number;
  readonly max_depth: number;
  readonly wakes_per_hour: number;
  readonly max_runtime_h: number;
  readonly event_max_bytes: number;
  readonly wake_max_bytes: number;
  readonly wake_concurrency: number;
  readonly retention_days: number;
}

export const DEFAUTS_JOBS: ReglagesJobs = {
  max_per_chat: 3,
  max_per_user: 5,
  max_depth: 5,
  wakes_per_hour: 12,
  max_runtime_h: 24,
  event_max_bytes: 3072,
  wake_max_bytes: 8192,
  wake_concurrency: 1,
  retention_days: 7,
};

/** Bornes du formulaire de la console (L4), reprises par le serveur. */
export const BORNES_JOBS: Readonly<Record<keyof ReglagesJobs, readonly [number, number]>> = {
  max_per_chat: [1, 50],
  max_per_user: [1, 200],
  max_depth: [1, 50],
  wakes_per_hour: [1, 600],
  max_runtime_h: [1, 720],
  event_max_bytes: [256, 65536],
  wake_max_bytes: [1024, 262144],
  wake_concurrency: [1, 8],
  retention_days: [1, 365],
};

const CLES = Object.keys(DEFAUTS_JOBS) as (keyof ReglagesJobs)[];

/** Section validée pour config.json : entiers bornés, défaut pour une clé absente ; 400 hors bornes. */
export function assainirReglagesJobs(brut: unknown): ReglagesJobs {
  if (!estDict(brut)) throw new HttpError(400, "jobs doit être un objet");
  const out: Record<string, number> = {};
  for (const cle of CLES) {
    const value = Object.hasOwn(brut, cle) ? brut[cle] : DEFAUTS_JOBS[cle];
    const v =
      typeof value === "number"
        ? value
        : typeof value === "string"
          ? integerFromText(value, { zeroFraction: true })
          : undefined;
    if (v === undefined || !Number.isSafeInteger(v))
      throw new HttpError(400, `jobs.${cle} doit être un entier`);
    const [bas, haut] = BORNES_JOBS[cle];
    if (v < bas || v > haut) throw new HttpError(400, `jobs.${cle} doit être entre ${bas} et ${haut}`);
    out[cle] = v;
  }
  return out as unknown as ReglagesJobs;
}

/** Effective values of the section: a key that is absent, unreadable (already `null` through the config.json schema) or out of bounds takes its default. */
export function reglagesJobsDepuis(section: ExecutorsSection["jobs"]): ReglagesJobs {
  const out: Record<string, number> = {};
  for (const cle of CLES) {
    const v = section[cle] ?? DEFAUTS_JOBS[cle];
    const [bas, haut] = BORNES_JOBS[cle];
    out[cle] = v < bas || v > haut ? DEFAUTS_JOBS[cle] : v;
  }
  return out as unknown as ReglagesJobs;
}

/** Réglages en vigueur, relus dans la vue vivante de config.json. */
export function reglagesJobs(): ReglagesJobs {
  return reglagesJobsDepuis(configFile().executors.jobs);
}

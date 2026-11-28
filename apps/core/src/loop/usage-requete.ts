// SPDX-License-Identifier: MIT
/** apps/core/src/loop/usage-requete.ts — usage d'une requête coupée au moteur (échéance, délai dur, annulation) : seulement ce que le moteur a rapporté (usage, timings par jeton de llama.cpp, progression du préremplissage), jamais d'estimation. */
import type { Dict } from "@elpis/common";

import { cacheReported, readPromptProgress, readReportedTimings, readReportedUsage } from "../llm/usage";

/** Ce que le flux a reçu d'une requête coupée (`OptionsFlux.surFluxCoupe`) : usage, `timings` et `prompt_progress` du dernier morceau. */
export interface FluxCoupe {
  readonly usage: Dict;
  readonly timings: Dict;
  readonly progression: Dict;
}

/** Usage d'une requête rapporté par le moteur : entrée (part servie par le cache comprise), sortie (réflexion comprise), part en cache. */
export interface UsageRequete {
  readonly entree: number;
  readonly sortie: number;
  readonly cache: number;
}

/** Usage cumulé d'un run (`OptionsRun.surUsage`) : requêtes abouties et requêtes coupées rapportées par le moteur, réflexion seulement si le moteur la compte (zéro sinon). */
export interface UsageRun extends UsageRequete {
  readonly reflexion: number;
}

/** `cacheReported` of a raw usage report and timings, for callers that still hold them unread (the usage record of a turn). */
export function cacheRapporte(usage: unknown, timings: unknown = null): boolean {
  return cacheReported(readReportedUsage(usage), readReportedTimings(timings));
}

/** Usage d'une requête coupée tel que le moteur l'a rapporté : son usage s'il est arrivé, sinon les `timings` par jeton (llama.cpp), sinon la progression du préremplissage ; rien rapporté : zéro. */
export function usageRequeteCoupee(flux: FluxCoupe | null): UsageRequete {
  const u = readReportedUsage(flux?.usage);
  if (u.prompt > 0)
    return {
      entree: u.prompt,
      sortie: u.completion,
      cache: Math.min(u.prompt, u.cacheRead || u.cachedTokens),
    };
  const t = readReportedTimings(flux?.timings);
  const [prefill, cacheKv, generes] = [t.promptN ?? 0, t.cacheN ?? 0, t.predictedN ?? 0];
  if (prefill + cacheKv + generes > 0) return { entree: prefill + cacheKv, sortie: generes, cache: cacheKv };
  const progression = readPromptProgress(flux?.progression);
  return {
    entree: progression.processed,
    sortie: 0,
    cache: Math.min(progression.processed, progression.cache),
  };
}

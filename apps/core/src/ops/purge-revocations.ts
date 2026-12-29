// SPDX-License-Identifier: MIT
/** apps/core/src/ops/purge-revocations.ts — purge périodique dans main de `revoked_sessions` (une ligne dont la session a expiré ne sert plus) et des rattachements préparés périmés. */
import { DUREE_MAX_SESSION_S, purgerRevocations } from "@elpis/auth";
import type { DependancesAuth } from "@elpis/auth";
import { dormirMs, estErreurAnnulation } from "@elpis/common";

import type { CoreModule } from "../core-module";
import type { CycleDeVie } from "../cycle";
import { purgerFluxPerimes } from "../identity/oidc/flux";
import type { Journal } from "../journal";
import { purgerRattachementsPerimes } from "../identity/rattachement";

const INTERVALLE_PURGE_REVOCATIONS_MS = 3_600_000;
export const MARGE_PURGE_REVOCATIONS_S = 3_600;

interface OptionsPurgeRevocations {
  readonly intervalleMs?: number;
  readonly dormir?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** Une passe : supprime les révocations dont l'échéance est dépassée de la marge, puis les flux et sessions de connexion externe périmés ; une erreur est journalisée, jamais relancée. */
export async function purgerUnePasse(dep: DependancesAuth, journal: Journal): Promise<number> {
  try {
    const maintenant = dep.maintenant ? dep.maintenant() : Date.now() / 1000;
    const n = await purgerRevocations(dep.base, maintenant, MARGE_PURGE_REVOCATIONS_S, DUREE_MAX_SESSION_S);
    if (n > 0) journal.info(`${n} stale session revocation(s) purged`);
    await purgerRattachementsPerimes(dep.base, maintenant);
    const flux = await purgerFluxPerimes(dep.base, maintenant);
    if (flux > 0) journal.info(`${flux} stale external sign-in flow(s) or session(s) purged`);
    return n;
  } catch (e) {
    journal.warn({ err: e }, "session revocation purge failed");
    return 0;
  }
}

/** Purge au démarrage de main puis toutes les heures, arrêtée par le signal d'arrêt du process. */
export function brancherPurgeRevocations(
  cycle: CycleDeVie,
  dep: DependancesAuth,
  journal: Journal,
  options: OptionsPurgeRevocations = {},
): void {
  const dormir = options.dormir ?? dormirMs;
  const intervalle = options.intervalleMs ?? INTERVALLE_PURGE_REVOCATIONS_MS;
  cycle.auDemarrage(
    "session revocation purge",
    async () => {
      const signal = cycle.signalArret;
      while (!signal.aborted) {
        await purgerUnePasse(dep, journal);
        try {
          await dormir(intervalle, signal);
        } catch (e) {
          if (signal.aborted || estErreurAnnulation(e)) return;
          throw e;
        }
      }
    },
    { arrierePlan: true },
  );
}

export const module: CoreModule = {
  name: "session-purge",
  wire: {
    scheduler: (ctx) =>
      brancherPurgeRevocations(ctx.cycle, ctx.auth, ctx.journal.child({ domaine: "sessions" })),
  },
};

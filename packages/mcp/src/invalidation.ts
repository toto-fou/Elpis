// SPDX-License-Identifier: MIT
/** packages/mcp/src/invalidation.ts — registre de rappels d'invalidation des caches MCP du process (réglages d'un compte, rechargement du manifeste). */
import { canonicalJson } from "@elpis/common";
import type { ConfigMcp } from "./manifeste";

import { oublierManifeste } from "./manifeste";
import type { PoolMcp } from "./pool";
import { deConfiance, journalDe, marquerConfiance } from "./ports";

/** `reglages` : configs résolues (secrets du coffre compris) des serveurs perso d'un compte avant et après sauvegarde ; `partage` : serveur de la bibliothèque écrit (config résolue d'avant, `null` à la création) ; `manifeste` : `mcp.json` relu par l'administration. */
export type EvenementMcp =
  | { type: "reglages"; avant: ConfigMcp[]; apres: ConfigMcp[] }
  | { type: "partage"; avant: ConfigMcp | null }
  | { type: "manifeste" };

export type RappelInvalidation = (e: EvenementMcp) => void | Promise<void>;

const rappels = new Set<RappelInvalidation>();
const log = (): ReturnType<typeof journalDe> => journalDe("MCP_POOL");

/** Abonne un cache à l'invalidation ; rend la fonction de désabonnement. */
export function surInvalidationMcp(rappel: RappelInvalidation): () => void {
  rappels.add(rappel);
  return () => {
    rappels.delete(rappel);
  };
}

/** Diffuse l'événement à tous les caches abonnés ; une panne d'un rappel est journalisée, jamais levée. */
export async function invaliderMcp(e: EvenementMcp): Promise<void> {
  for (const rappel of [...rappels]) {
    try {
      await rappel(e);
    } catch (err) {
      log().warn(`Erreur invalidation pool: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** Configs keyed by their `id` (a non-empty text or a non-zero whole number); a config without one is left out. */
function parId(liste: readonly ConfigMcp[]): Map<string, ConfigMcp> {
  const out = new Map<string, ConfigMcp>();
  for (const s of liste) {
    const id = s.id;
    if ((typeof id === "string" && id !== "") || (typeof id === "number" && id !== 0)) out.set(String(id), s);
  }
  return out;
}

/** One text per config whatever its key order, as the pool keys are built (`makeKey`). */
function canonique(v: unknown): string {
  return canonicalJson(v ?? null);
}

/** Ferme la connexion de la config sous ses deux clés de pool : de confiance et gardée. */
async function invaliderVariantes(pool: PoolMcp, cfg: ConfigMcp): Promise<void> {
  await pool.invalidate(cfg);
  await pool.invalidate(deConfiance(cfg) ? { ...cfg } : marquerConfiance({ ...cfg }));
}

/** Invalidation ciblée des serveurs perso modifiés, secret compris (ancienne et nouvelle clé) : configs résolues d'avant et d'après ; recyclage large si l'une n'a pas d'id. */
export async function invaliderServeursPerso(
  pool: PoolMcp,
  avant: readonly ConfigMcp[],
  apres: readonly ConfigMcp[],
): Promise<void> {
  if (canonique(avant) === canonique(apres)) return;
  const anciens = parId(avant);
  const nouveaux = parId(apres);
  if (anciens.size !== avant.length || nouveaux.size !== apres.length) {
    await pool.reset();
    log().info("Pool reset (entrée MCP sans id).");
    return;
  }
  const touches = [...new Set([...anciens.keys(), ...nouveaux.keys()])].filter(
    (sid) => canonique(anciens.get(sid)) !== canonique(nouveaux.get(sid)),
  );
  let fermees = 0;
  for (const sid of touches) {
    for (const cfg of [anciens.get(sid), nouveaux.get(sid)]) {
      if (cfg === undefined || Object.keys(cfg).length === 0) continue;
      await invaliderVariantes(pool, cfg);
      fermees++;
    }
  }
  log().info(
    `${touches.length} serveur(s) MCP modifié(s) → ${fermees} clé(s) invalidée(s) ; les autres connexions du process sont conservées.`,
  );
}

/** Abonne le pool : réglages → invalidation ciblée ; serveur partagé → sa connexion d'avant fermée ; manifeste → cache purgé et connexions recyclées (pool toujours utilisable). */
export function brancherInvalidationPool(pool: PoolMcp): () => void {
  return surInvalidationMcp(async (e) => {
    if (e.type === "reglages") await invaliderServeursPerso(pool, e.avant, e.apres);
    else if (e.type === "partage") {
      if (e.avant !== null) await invaliderVariantes(pool, e.avant);
    } else {
      oublierManifeste();
      await pool.reset({ keepPersistent: false });
    }
  });
}

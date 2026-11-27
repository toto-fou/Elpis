// SPDX-License-Identifier: MIT
/** packages/config/src/index.ts — point d'entrée de @elpis/config : objet `config`, rechargement, surcharge de test et fonctions de config.py. */
import { config, remplacerConfig } from "./instance";
import type { Reglages } from "./reglages";
import { invalidateConfigCache, reinitialiserCaches } from "./vivant";

export { bootConfigFile, bootRaw, config, racineDepot } from "./instance";
export type { ConfigFile } from "./config-file-schema";
export { envFlag, envFloat, envInt, envText } from "./env";
export { reportEnvFallback } from "./report";
export * from "./contexte";
export {
  buildIdDepuis,
  buildIdValide,
  builtinLocalMcpDepuis,
  builtinLocalMcpUrlDepuis,
  calculerReglages,
  normalizeDesktopTargets,
  DB_BACKENDS_RETIRED,
  HOT_RELOAD_PATHS,
  HOT_RELOAD_PREFIXES,
  parseClientTokenFamilies,
  parseClientTokens,
  propagerEnv,
  retiredBackendMessage,
  typeMoteurLlama,
  urlChatLlama,
  WEAK_SESSION_SECRETS,
} from "./reglages";
export type { BuiltinLocalMcp, CibleDesktop, Reglages } from "./reglages";
export {
  asStr,
  deepGet,
  gelerProfond,
  parseJsonPy,
  pyJoin,
  pyParent,
  pyPath,
  readJsonFile,
  realpathPy,
  resolveConfigJsonPath,
  resolvePath,
  resolveRel,
} from "./brut";
export type { Dict, Env } from "./brut";
export * from "./vivant";
export { configRag, lireQuotasRag, QUOTAS_RAG_DEFAUT, QUOTAS_RAG_MAX } from "./rag";
export type { ConfigRag, QuotasRag } from "./rag";

/** Recalcule `config` depuis l'env et le disque, caches remis à neuf, comme `importlib.reload` (l'env déjà propagée prime). */
export function rechargerConfig(): void {
  reinitialiserCaches();
  remplacerConfig();
}

/** Aide de test : remplace des réglages et rend la fonction qui remet les précédents. */
export function surchargerConfig(partiel: Partial<Reglages>): () => void {
  const avant: Partial<Reglages> = {};
  for (const cle of Object.keys(partiel) as (keyof Reglages)[]) Object.assign(avant, { [cle]: config[cle] });
  Object.assign(config, partiel);
  invalidateConfigCache();
  return () => {
    Object.assign(config, avant);
    invalidateConfigCache();
  };
}
export * from "./config-json";

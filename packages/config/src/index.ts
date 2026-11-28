// SPDX-License-Identifier: MIT
/** packages/config/src/index.ts — point d'entrée de @elpis/config : objet `config`, rechargement, surcharge de test et fonctions de config.py. */
import { config, remplacerConfig } from "./instance";
import type { Reglages } from "./reglages";
import { invalidateConfigCache, reinitialiserCaches } from "./vivant";

export { bootConfigFile, bootRaw, config, racineDepot } from "./instance";
export {
  absentWhenNull,
  absentWhenUnset,
  booleanFromText,
  failClosed,
  int,
  intOrUnset,
  parseConfigFile,
  parseJsonFile,
  section,
  textOrUnset,
  UNREADABLE,
  UNREADABLE_FORM,
} from "./config-file-schema";
export type { ConfigFallback } from "./config-file-schema";
export {
  BUDGET_DEFAUTS,
  errorLabelOf,
  isTextPath,
  parseContextConfig,
  readTextNode,
  textNodeAt,
  toolEntryOf,
  toolsSwitchedOff,
  windowBudget,
} from "./context-config-schema";
export type {
  ContextConfigFile,
  ErrorLabel,
  TextNode,
  TextPath,
  ToolEntry,
  ValeursBudget,
} from "./context-config-schema";
/** The readers of white space and number text, for the packages that import them from @elpis/config. */
export { decimalFromText, integerFromText, trimWhiteSpace } from "@elpis/common";
export type { ConfigFile, ExecutorsSection, NetworkProfileEntry } from "./config-file-schema";
export { envFlag, envFloat, envInt, envText } from "./env";
export * from "./contexte";
export {
  buildIdDepuis,
  buildIdValide,
  builtinLocalMcpDepuis,
  builtinLocalMcpUrlDepuis,
  calculerReglages,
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
export type { CibleDesktop, Reglages } from "./reglages";
export {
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

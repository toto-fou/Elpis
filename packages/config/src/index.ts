// SPDX-License-Identifier: MIT
/** packages/config/src/index.ts — entry point of @elpis/config: `config` object, reload, test override, live reads of config.json. */
import { config, remplacerConfig } from "./instance";
import type { Settings } from "./settings";
import { invalidateConfigCache, resetCaches } from "./live";

export { bootConfigFile, config, racineDepot } from "./instance";
export {
  absentWhenNull,
  absentWhenUnset,
  booleanFromText,
  failClosed,
  int,
  intOrUnset,
  namedOrigins,
  parseConfigFile,
  parseJsonFile,
  section,
  textOrUnset,
  UNREADABLE,
  UNREADABLE_FORM,
} from "./config-file-schema";
export {
  BUDGET_DEFAUTS,
  errorLabelOf,
  parseContextConfig,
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
  ValeursBudget,
} from "./context-config-schema";
export type {
  ConfigFile,
  ExecutorsSection,
  NetworkGroupEntry,
  NetworkProfileEntry,
} from "./config-file-schema";
export { envFlag, envFloat, envInt, envText } from "./env";
export * from "./contexte";
export {
  buildIdFrom,
  isValidBuildId,
  computeSettings,
  desktopTargetsOf,
  DB_BACKENDS_RETIRED,
  HOT_RELOAD_PATHS,
  HOT_RELOAD_PREFIXES,
  propagateEnv,
  retiredBackendMessage,
  llamaEngineType,
  llamaChatUrl,
} from "./settings";
export type { DesktopTarget, Settings } from "./settings";
export { deepFreeze, readJsonFile, resolveRel } from "./raw";
export * from "./live";
export { promptFolders, promptSource } from "./system-prompts";

/** Recomputes `config` from env and disk with fresh caches, like `importlib.reload` (the env already propagated wins). */
export function reloadConfig(): void {
  resetCaches();
  remplacerConfig();
}

/** Test helper: replaces settings and returns the function that restores the previous ones. */
export function overrideConfig(partial: Partial<Settings>): () => void {
  const previous: Partial<Settings> = {};
  for (const key of Object.keys(partial) as (keyof Settings)[])
    Object.assign(previous, { [key]: config[key] });
  Object.assign(config, partial);
  invalidateConfigCache();
  return () => {
    Object.assign(config, previous);
    invalidateConfigCache();
  };
}
export * from "./config-json";

// SPDX-License-Identifier: MIT
/** packages/config/src/index.ts — entry point of @elpis/config: `config` object, reload, test override and the functions of config.py. */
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
export type { ConfigFallback, OriginsAsWritten } from "./config-file-schema";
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
export type { ConfigFile, ExecutorsSection, NetworkProfileEntry } from "./config-file-schema";
export { envFlag, envFloat, envInt, envText } from "./env";
export * from "./contexte";
export {
  buildIdFrom,
  isValidBuildId,
  builtinLocalMcpFrom,
  builtinLocalMcpUrlFrom,
  computeSettings,
  DB_BACKENDS_RETIRED,
  HOT_RELOAD_PATHS,
  HOT_RELOAD_PREFIXES,
  parseClientTokenFamilies,
  parseClientTokens,
  propagateEnv,
  retiredBackendMessage,
  llamaEngineType,
  llamaChatUrl,
  WEAK_SESSION_SECRETS,
} from "./settings";
export type { DesktopTarget, Settings } from "./settings";
export { deepFreeze, readJsonFile, resolveConfigJsonPath, resolveRel } from "./raw";
export type { Dict, Env } from "./raw";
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

// SPDX-License-Identifier: MIT
/** packages/sandbox/src/index.ts — entry point of @elpis/sandbox: sandbox shared by the core, the tool host and the tool families. */
export * from "./agent";
export * from "./capture";
export * from "./image-loader";
export * from "./cli";
export {
  RESTART_SANDBOX,
  CAPABILITIES,
  ExecError,
  loadAdminConfig,
  privateRoot,
  sandboxSettings,
  resolveNetworkProfileIdFromSettings,
  RUN_SPEC,
  sandboxAdminConfigFrom,
  UserSandbox,
} from "./container";
export type { SandboxConfig, ExecResult, ExecOptions } from "./container";
export * from "./cycle";
export { arreterReadinessCache, ReadinessCache } from "./disponibilite";
export * from "./docker";
export * from "./image";
export { agentDir, agentFingerprint, mountSettings, RELAY_DIR } from "./montages";
export {
  BROWSER_HOST_NAMES,
  BROWSER_MOUNTS,
  BROWSER_UID,
  browserMounts,
  browserMountSources,
} from "./browser";
export { isEntryAllowed, ENTRY_FORMAT, ACCOUNT_PATH, NPM_PREFIX, SYSTEM_PATH } from "./hardening";
export {
  adressesEpinglables,
  PLAGES_LOCALES,
  PLAGES_METADONNEES,
  plagesRefusees,
  PONT_BACS,
  releveHote,
  RESEAU_BACS,
} from "./reseau";
export * from "./run-options";
export * from "./suppression";
export {
  chargerConfigBac,
  configBacDepuis,
  DOMAIN_RE,
  domainesEpingles,
  domainesPerimes,
  etiquetteDomaines,
  etiquetteNetcfg,
  ipv4Canonique,
  netcfgHash,
  oublierSignalements,
  PROFILE_ID_RE,
  profilParId,
  protectionsDe,
  resolveurValide,
  serveurGitCanonique,
} from "./profils";
export type { Avertir, ConfigBac, ProfilReseau } from "./profils";
export * from "./registre";
export * from "./seuils-disque";
export * from "./usage";
export {
  ensureWorkSubdir,
  WORK_MARKER,
  WORK_RESERVED,
  AGENT_RUN_DIR,
  BROWSER_STATES_DIR,
  WORK_SUBDIR,
} from "./work";

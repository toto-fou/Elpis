// SPDX-License-Identifier: MIT
/** packages/sandbox/src/index.ts — entry point of @elpis/sandbox: sandbox shared by the core, the tool host and the tool families. */
export * from "./agent";
export * as bwrap from "./bwrap";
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
  resolveProfileDomains,
  RUN_SPEC,
  sandboxAdminConfigFrom,
  UserSandbox,
} from "./container";
export type {
  ImageLoader,
  SandboxConfig,
  ExecResult,
  ExecOptions,
  UserSandboxOptions,
  DomainResolver,
} from "./container";
export * from "./cycle";
export { arreterReadinessCache, getReadinessCache, ReadinessCache } from "./disponibilite";
export * from "./docker";
export * from "./image";
export {
  AGENT_MOUNT,
  AGENT_SOCKET,
  agentDir,
  agentFingerprint,
  mountSettings,
  RELAY_DIR,
  RELAY_MOUNT,
} from "./montages";
export {
  BROWSER_HOST_NAMES,
  BROWSER_MOUNTS,
  BROWSER_UID,
  browserMounts,
  browserMountSources,
} from "./browser";
export { isEntryAllowed, ENTRY_FORMAT, ACCOUNT_PATH, NPM_PREFIX, filteredProfile } from "./hardening";
export {
  adressesEpinglables,
  FORMAT_RESEAU,
  PLAGES_LOCALES,
  PLAGES_METADONNEES,
  plagesRefusees,
  PONT_BACS,
  releveHote,
  RESEAU_BACS,
  RESEAU_CONFORME,
  resoudreIpv4,
} from "./reseau";
export * from "./run-options";
export * from "./suppression";
export {
  ACCES_GIT,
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
  signalerUneFois,
} from "./profils";
export type { AccesGit, Avertir, ConfigBac, ProfilReseau } from "./profils";
export * from "./registre";
export * from "./seuils-disque";
export * from "./usage";
export {
  ensureWorkSubdir,
  MODES_MARKER,
  PERMS_MARKER_LEGACY,
  WORK_LOCK,
  WORK_MARKER,
  WORK_RESERVED,
  AGENT_RUN_DIR,
  BROWSER_STATES_DIR,
  WORK_SUBDIR,
} from "./work";

// SPDX-License-Identifier: MIT
/** packages/sandbox/src/index.ts — entry point of @elpis/sandbox: sandbox shared by the core, the tool host and the tool families. */
export * from "./agent";
export * from "./capture";
export * from "./image-loader";
export * from "./cli";
export {
  RESTART_SANDBOX,
  CAPABILITIES_SUDO,
  ExecError,
  loadAdminConfig,
  privateRoot,
  sandboxSettings,
  RUN_SPEC,
  UserSandbox,
} from "./container";
export type { SandboxConfig, ExecResult, ExecOptions } from "./container";
export * from "./cycle";
export { arreterReadinessCache, ReadinessCache } from "./disponibilite";
export * from "./docker";
export {
  closeNetwork,
  liveProfile,
  networkApproval,
  networkInPlace,
  networkSettings,
  reportEgress,
  reviewNetwork,
  setNetworkApproval,
  setProfileSource,
  sweepNetwork,
} from "./egress";
export type { AskedDestination } from "./egress";
export { proxySettings } from "./egress-proxy";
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
export { OWN_HOME } from "./closed";
export * from "./run-options";
export * from "./suppression";
export {
  chargerConfigBac,
  configBacDepuis,
  DOMAIN_RE,
  ipv4Canonique,
  oublierSignalements,
  PROFILE_ID_RE,
  profilParId,
  protectionsDe,
  resolveNetworkProfileIdFromSettings,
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

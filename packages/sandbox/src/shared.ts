// SPDX-License-Identifier: MIT
/** packages/sandbox/src/shared.ts — `./shared` entry for the core: sandbox settings and network-profile validators, texts, image name, mount checks, helpers that rename or delete sandbox folders and `du`-based usage. Re-exports leaf modules only; nothing here drives Docker. */
export {
  ACCES_GIT,
  chargerConfigBac,
  configBacDepuis,
  DOMAIN_RE,
  domainesEpingles,
  domainesPerimes,
  gitRuleFrom,
  ipv4Canonique,
  netcfgHash,
  networkProfileFrom,
  PROFILE_ID_RE,
  profilParId,
  protectionsDe,
  resolveNetworkProfileIdFromSettings,
  resolveurValide,
  serveurGitCanonique,
} from "./profils";
export { DEFAULT_IMAGE, effectiveImage } from "./image";
export { filteredProfile, RUN_SPEC } from "./hardening";
export { AGENT_RUN_DIR, BROWSER_STATES_DIR, WORK_SUBDIR } from "./work";
export { adressesEpinglables, PLAGES_LOCALES, PLAGES_METADONNEES, releveHote, resoudreIpv4 } from "./reseau";
export { allowedRunArgs, checkMounts } from "./run-options";
export { assainirSeuilsDisque, diskThresholdsFrom } from "./seuils-disque";
export {
  messageSuppression,
  mettreBacDeCote,
  nomMisDeCote,
  remettreBacMisDeCote,
  supprimerBacMisDeCote,
} from "./suppression";
export { oublierOccupations, sandboxUsageBytes, tailleBac } from "./occupation";
export type { ProfilReseau } from "./profils";
export { profileGitRule, ruleCovers, scopeCovers } from "./git-rule";
export type { GitRule, GitScope } from "./git-rule";
export { parseRepoUrl, RelayRefused } from "./repo-url";

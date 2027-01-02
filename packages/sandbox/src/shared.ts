// SPDX-License-Identifier: MIT
/** packages/sandbox/src/shared.ts — `./shared` entry for the core: sandbox settings and network-profile validators, texts, image name, mount checks, helpers that rename or delete sandbox folders and `du`-based usage. Re-exports leaf modules only; nothing here drives Docker. */
export {
  ACCES_GIT,
  chargerConfigBac,
  configBacDepuis,
  DOMAIN_RE,
  gitRuleFrom,
  ipv4Canonique,
  networkProfileFrom,
  PROFILE_ID_RE,
  profilParId,
  protectionsDe,
  resolveNetworkProfileIdFromSettings,
  resolveurValide,
  serveurGitCanonique,
} from "./profils";
export { DEFAULT_IMAGE, effectiveImage } from "./image";
export { egressJudge } from "./egress-rule";
export type { EgressJudge, EgressOptions, EgressOutcome, EgressVerdict } from "./egress-rule";
export { RUN_SPEC } from "./hardening";
export { AGENT_RUN_DIR, BROWSER_STATES_DIR, CLOSED_MARKER, WORK_SUBDIR } from "./work";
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

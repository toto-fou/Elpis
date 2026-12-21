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
  resolveurValide,
  serveurGitCanonique,
} from "./profils";
export { DEFAULT_IMAGE, effectiveImage } from "./image";
export { profilFiltre, RUN_SPEC } from "./durcissement";
export { AGENT_RUN_DIR, BROWSER_STATES_DIR, WORK_SUBDIR } from "./travail";
export { adressesEpinglables, PLAGES_LOCALES, PLAGES_METADONNEES, releveHote, resoudreIpv4 } from "./reseau";
export { argsRunPermis, verifierMontages } from "./options-run";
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
export { cleServeurGit, regleCouvre, regleDuProfil } from "./regle-git";
export type { PorteeGit, RegleGit } from "./regle-git";
export { amont, RelayRefused } from "./url-depot";

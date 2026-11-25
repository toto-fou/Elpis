// SPDX-License-Identifier: MIT
/** packages/bac/src/shared.ts — `./shared` entry for the core: sandbox settings and network-profile validators, texts, image name, mount checks, helpers that rename or delete sandbox folders, `du`-based usage, and the bubblewrap probe. Re-exports leaf modules only; nothing here drives Docker. */
export {
  ACCES_GIT,
  chargerConfigBac,
  DOMAIN_RE,
  domainesEpingles,
  domainesPerimes,
  ipv4Canonique,
  netcfgHash,
  PROFILE_ID_RE,
  profilParId,
  profilReseauDepuis,
  protectionsDe,
  regleGitDepuis,
  resolveurValide,
  serveurGitCanonique,
} from "./profils";
export { configuredImage, DEFAULT_IMAGE } from "./image";
export { profilFiltre, RUN_SPEC } from "./durcissement";
export { WORK_SUBDIR } from "./travail";
export { adressesEpinglables, PLAGES_LOCALES, PLAGES_METADONNEES, releveHote, resoudreIpv4 } from "./reseau";
export { argsRunPermis, verifierMontages } from "./options-run";
export { assainirSeuilsDisque, seuilsDisqueDepuis } from "./seuils-disque";
export {
  messageSuppression,
  mettreBacDeCote,
  nomMisDeCote,
  remettreBacMisDeCote,
  supprimerBacMisDeCote,
} from "./suppression";
export { oublierOccupations, sandboxUsageBytes, tailleBac } from "./occupation";
export { probe } from "./bwrap";
export type { ProfilReseau } from "./profils";

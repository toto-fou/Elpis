// SPDX-License-Identifier: MIT
/** packages/sandbox/src/index.ts — point d'entrée de @elpis/sandbox : bac à sable partagé par le core, l'hôte d'outils et les familles d'outils. */
export * from "./agent";
export * as bwrap from "./bwrap";
export * from "./capture";
export * from "./chargeur-image";
export * from "./cli";
export {
  CAPABILITIES,
  ExecError,
  loadAdminConfig,
  racinePrivee,
  reglagesBac,
  resolveNetworkProfileIdReglages,
  resolveProfileDomains,
  RUN_SPEC,
  sandboxAdminConfigDepuis,
  UserSandbox,
} from "./conteneur";
export type {
  ChargeurImage,
  ConfigSandbox,
  ExecResult,
  OptionsExec,
  OptionsUserSandbox,
  ResolveurDomaines,
} from "./conteneur";
export * from "./cycle";
export { arreterReadinessCache, getReadinessCache, ReadinessCache } from "./disponibilite";
export * from "./docker";
export * from "./image";
export {
  AGENT_MOUNT,
  AGENT_RUN_DIR,
  AGENT_SOCKET,
  agentDir,
  agentEmpreinte,
  reglagesMontages,
  RELAY_DIR,
  RELAY_MOUNT,
} from "./montages";
export {
  BROWSER_CA_CERT,
  BROWSER_DATA,
  BROWSER_DOWNLOADS,
  BROWSER_RELAY_SOCKET,
  BROWSER_SOCKET,
  empreinteNavigateur,
  MONTAGES_NAVIGATEUR,
  montagesNavigateur,
  NOMS_HOTE,
  reglagesNavigateurBac,
  SCRIPT_NAVIGATEUR,
  sourcesNavigateur,
} from "./navigateur";
export { entreePermise, FORMAT_ENTREE, PATH_COMPTE, PREFIXE_NPM, profilFiltre } from "./durcissement";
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
export * from "./options-run";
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
  gitRuleFrom,
  ipv4Canonique,
  netcfgHash,
  networkProfileFrom,
  oublierSignalements,
  PROFILE_ID_RE,
  profilParId,
  protectionsDe,
  resolveurValide,
  serveurGitCanonique,
  signalerUneFois,
} from "./profils";
export type { AccesGit, Avertir, ConfigBac, ProfilReseau } from "./profils";
export { configuredImage, profilReseauDepuis, regleGitDepuis, seuilsDisqueDepuis } from "./raw-section";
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
  WORK_SUBDIR,
} from "./travail";

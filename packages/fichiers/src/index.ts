// SPDX-License-Identifier: MIT
/** packages/fichiers/src/index.ts — point d'entrée de @elpis/fichiers : fichiers et Git d'un bac à sable côté hôte (routes de l'hôte, familles fs et git). */
export {
  AgentClient,
  AgentError,
  base64Strict,
  bilanArchive,
  decalagesEntre,
  decalagesHote,
  entreeValide,
  JOBS_LOT,
  LIGNE_MAX,
  lignesNdjson,
  lireBorne,
  objetJson,
  PETIT,
  reglagesAgent,
  relSous,
  surchargerVersionAttendue,
  TRAME_D,
  TRAME_J,
  tramesArchive,
  tronquerPy,
  versionAttendue,
} from "./agent";
export type { AgentListing, AgentRead, GrepFound, ResultatGitAgent } from "./agent";
export type {
  ExtractResult,
  FsopResult,
  GrepFileHit,
  GrepHit,
  GrepSummary,
  ListEntry,
  ReadStat,
  StatEntry,
  WriteResult,
} from "./agent-frames-schema";
export { parseGitCredential } from "./git-credential-schema";
export type { GitCredential } from "./git-credential-schema";
export * from "./ecritures";
export {
  connectorHosts,
  credential,
  findRepos,
  gardeDepot,
  GitResult,
  importLegacyCredentials,
  IMPORT_GARDE,
  installerImportAncien,
  oublierAnciensVus,
  pull,
  cleServeurGit,
  regleCouvre,
  regleDuProfil,
  REMOTE_SCHEMES,
  remoteBlockReason,
  remoteUrl,
  remoteUrls,
  run,
  runNetwork,
} from "./git";
export type {
  CompteRappel,
  GardeDepot,
  ImportAncien,
  OptionsReseau,
  PorteeGit,
  RegleGit,
  SourceGit,
} from "./git";
export {
  currentSession,
  dossierCompte,
  fileEntry,
  getBlob,
  KEEP_SESSIONS,
  MAX_FILE,
  MAX_VERSIONS,
  normRel,
  racineHistorique,
  recordMove,
  recordWrite,
  sessionInfo,
  shaOf,
  SOURCES,
  startSession,
  TOO_BIG,
  UNKNOWN,
  USER_CAP,
} from "./historique";
export type { ContenuHistorique } from "./historique";
export {
  amont,
  arreterRelais,
  autoritesGit,
  avecTicket,
  basicAuth,
  commandesPush,
  entierHexPy,
  montrer,
  RECEIVE,
  reglagesRelais,
  RelayRefused,
  serveurRelais,
  UPLOAD,
} from "./relais-git";
export type { GardeTicket, OptionsTicket, SpecRelais, VerdictDepot } from "./relais-git";
export * from "./verrou-ecriture";

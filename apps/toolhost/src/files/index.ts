// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/index.ts — entry point of the host-side files and Git client of a sandbox (routes of the host, fs and git tool families). */
export {
  AgentClient,
  AgentError,
  bilanArchive,
  decalagesEntre,
  entreeValide,
  LIGNE_MAX,
  lignesNdjson,
  objetJson,
  reglagesAgent,
  relSous,
  surchargerVersionAttendue,
  tramesArchive,
  versionAttendue,
} from "./agent";
export type { AgentListing, AgentRead, GrepFound, ResultatGitAgent } from "./agent";
export type {
  ExtractResult,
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
  credential,
  findRepos,
  forgetLegacySeen,
  GitResult,
  importLegacyCredentials,
  IMPORT_KEPT,
  overwriting,
  NOT_IN_INDEX,
  overwrittenBy,
  overwrittenByRebase,
  overwrittenByStash,
  pull,
  REMOTE_SCHEMES,
  remoteBlockReason,
  remoteUrl,
  remoteUrls,
  run,
  runNetwork,
  STASH,
  untrackedAt,
  untrackedInPlaceOf,
} from "./git";
export type { CallbackAccount, EnteredCredentials, GitSource, NetworkOptions, PullMode } from "./git";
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
  recordWrites,
  sessionInfo,
  shaOf,
  SOURCES,
  startSession,
  TOO_BIG,
  UNKNOWN,
  USER_CAP,
} from "./historique";
export type { ContenuHistorique, EcritureHistorique } from "./historique";
export { arreterRelais, commandesPush } from "./relais-git";
export * from "./verrou-ecriture";

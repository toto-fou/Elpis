// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/index.ts — entry point of the host-side files and Git client of a sandbox (routes of the host, fs and git tool families). */
export { AgentClient, AgentError, archiveFrames } from "./agent";
export type { AgentListing, AgentRead, GrepFound } from "./agent";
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
  fileEntry,
  forgetFiles,
  getBlob,
  MAX_FILE,
  recordMove,
  recordWrite,
  recordWrites,
  sessionInfo,
  shaOf,
  startSession,
  TOO_BIG,
  UNKNOWN,
} from "./history";
export type { HistoryContent, HistoryWrite } from "./history";
export { reviewTickets, stopRelays } from "./git-relay";
export { runProgram } from "./program";
export { quotaMb } from "./quota";
export type { QuotaSource } from "./quota";
export * from "./verrou-ecriture";

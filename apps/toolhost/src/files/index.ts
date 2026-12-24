// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/index.ts — entry point of the host-side files and Git client of a sandbox (routes of the host, fs and git tool families). */
export {
  AgentClient,
  AgentError,
  archiveReport,
  offsetsBetween,
  checkEntry,
  LINE_MAX,
  ndjsonLines,
  jsonObject,
  agentSettings,
  isUnder,
  overrideExpectedVersion,
  archiveFrames,
  expectedVersion,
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
  accountDir,
  fileEntry,
  getBlob,
  KEEP_SESSIONS,
  MAX_FILE,
  MAX_VERSIONS,
  normRel,
  historyRoot,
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
} from "./history";
export type { HistoryContent, HistoryWrite } from "./history";
export { stopRelays, readPushCommands } from "./git-relay";
export * from "./verrou-ecriture";

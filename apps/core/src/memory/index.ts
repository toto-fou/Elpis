// SPDX-License-Identifier: MIT
/** apps/core/src/memory/index.ts — API of the memory (Markdown stores, scopes, journal, notes of a turn) for the `memory` tool and the routes. */
export * as memoryJournal from "./journal";
export {
  computeEntryId,
  DEFAULT_LOCK_TIMEOUT_S,
  entryIds,
  MarkdownStore,
  parseEntries,
  storeTransaction,
  StoreBusyError,
} from "./magasin";
export type { StoreOpResult } from "./magasin";
export { migrateLegacyMemory } from "./migration";
export {
  isProjectFolder,
  LEGACY_MEMORY_SUBDIR,
  MEMORY_SUBDIR,
  projectScope,
  resolvePaths,
  safeUsername,
  scopeFolder,
  scopeHash,
  storeFor,
  storeIn,
} from "./portee";
export { comptesMemoire, indexSessions, installerComptesMemoire, installerIndexSessions } from "./ports";
export type { MessageIndexe } from "./ports";
export { indexTurn, turnMemoryBlock } from "./turn-memory";

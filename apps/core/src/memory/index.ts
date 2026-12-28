// SPDX-License-Identifier: MIT
/** apps/core/src/memory/index.ts — API de la mémoire unifiée (magasins Markdown, portées, journal, gestionnaire) pour l'outil `memory` et les routes. */
export { MarkdownMemoryProvider, MemoryProvider } from "./fournisseur";
export { buildDefaultManager, MemoryManager } from "./gestionnaire";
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

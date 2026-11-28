// SPDX-License-Identifier: MIT
/** packages/mcp/src/index.ts — point d'entrée de @elpis/mcp : pool unique, manifeste, familles, serveurs des comptes, origines, délégation. */
export * from "./familles";
export * from "./manifeste";
export type { HostDescriptor, Placement } from "./manifest-schema";
export {
  appliquerSecretsPerso,
  AUTH_MODES,
  CLES_HERITEES,
  clientBuiltinRef,
  completer as completerSecrets,
  createShared,
  DEFAULT_HEADER_NAME,
  deleteShared,
  drapeauReprise,
  drapeauSecret,
  entreeReprise,
  etatSansSecret,
  getShared,
  headerNameOk,
  HTTP_TYPES,
  ID_PREFIX,
  InvalidPair,
  listShared,
  mergePairs,
  mergePersonalMcp,
  normalizeSecret,
  oublierVerdictsUrl,
  pairsPublic,
  personalPublic,
  personalToConfig,
  prechaufferGardeUrl,
  publicId,
  rawShared,
  repriseHeritee,
  resolveConfig,
  resolveForAgents,
  resolvePersonal,
  sanitizePairs,
  secretsDeJson,
  secretsEnJson,
  secretsHerites,
  secretsPartage,
  secretsPerso,
  SERVER_TYPES,
  sharedId,
  signalerServeurIgnore,
  STDIO_REFUSE,
  StdioRefused,
  updateShared,
  UrlNotAllowed,
} from "./serveurs";
export type {
  ChampsPartage,
  EtatSecrets,
  FusionPerso,
  LecteurFernet,
  Paire,
  RepriseHeritee,
} from "./serveurs";
export * from "./coffre";
export {
  entryKey,
  idSecretServeur,
  objectKey,
  readStoredServer,
  readStoredServers,
  receivedEntryProblem,
  splitStoredServers,
  storedItems,
  unreadablePlaceholder,
} from "./stored-server-schema";
export type { StoredServer } from "./stored-server-schema";
export * from "./origines";
export * from "./delegation";
export {
  authFingerprint,
  CLEANUP_INTERVAL_SEC,
  codeMessageMcp,
  DRAINAGE_S,
  estAnnulation,
  estConfigIntegree,
  estErreurTransport,
  estNonEnvoyee,
  estSessionPerdue,
  EXCLUSIVITE_NETTOYAGE_S,
  IDLE_TIMEOUT_SEC,
  makeKey,
  MCP_HANDSHAKE_TIMEOUT_S,
  McpFileSaturee,
  messageErreur,
  metaText,
  PoolMcp,
} from "./pool";
export type { ClientMcp, OptionsAppel, OptionsAppelClient, OptionsPool, OutilMcp, SurJournal } from "./pool";
export {
  course,
  DelaiDepasse,
  delaiMinuterie,
  raisonAnnulation,
  Semaphore,
  signalBorne,
  Verrou,
  VerrouAsyncio,
} from "./concurrence";
export * from "./invalidation";
export { brancherGardeUrl, brancherJournal, deConfiance, marquerConfiance } from "./ports";
export * from "./schema-json";
export { toolCallResultSchema } from "./tool-result";
export type { ToolCallResult } from "./tool-result";
export type { FabriqueJournal, GardeUrl, Journal } from "./ports";

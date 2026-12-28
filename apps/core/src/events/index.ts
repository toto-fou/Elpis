// SPDX-License-Identifier: MIT
/** apps/core/src/events/index.ts — event bus in memory, internal channel main → admin, restart needed. */
import type { CoreModule } from "../core-module";
export { brancherEvenements, RECYCLAGE, urlMainInterne } from "./branchement";
export type { Evenements, OptionsAdmin, OptionsMain } from "./branchement";
export {
  AbonnementCanal,
  CanalInterne,
  delaiReconnexion,
  lireStatutMain,
  publierVersMain,
  servirCanal,
  TYPES_CONSOLE,
} from "./canal";
export type { AppelInterne, OptionsAbonnement } from "./canal";
export { cronMatches } from "./cron";
export { ABANDON, DELAI, FileAttente } from "./file";
export {
  sharedLogPath,
  sharedLogWriter,
  KEPT_ROTATIONS,
  logLine,
  LOG_MAX_BYTES,
  maskPreviewTokens,
  rotateIfFull,
} from "./shared-log";
export type { LogWriter } from "./shared-log";
export { FileTail, logRecordToEvent, SuiviJournalStaff } from "./journal-staff";
export {
  digest,
  digests,
  EmpreinteDemarrage,
  EXTRA_BOOT_PATHS,
  getChemin,
  MISSING,
  pending,
  restartPaths,
} from "./redemarrage";
export type { Empreinte, SourceRedemarrage, StatutMain } from "./redemarrage";
export { SOURCE_REDEMARRAGE } from "./restart-source";
export { guardRevalidation } from "./revalidation-guard";
export { applySessionRevocation } from "./revocation";
export type { BilanRevocation, CiblesRevocation } from "./revocation";
export { familleEvenements, identiteDeSession, TYPES_ADMIN, TYPES_CONTROLE } from "./routes";
export type { IdentiteFlux, ResoudreIdentite } from "./routes";
export {
  AnalyseurSse,
  encoderDonneeSse,
  encoderEvenementSse,
  ENTETES_SSE,
  horodatagePing,
  servirFluxSse,
  tramePing,
} from "./sse";
export type { EvenementSse } from "./sse";
export { CLIENT_CLOSED, SystemEvents } from "./systeme";
export type { EcrireJournal, LigneJournal, Message, OptionsListen, VerifierSession } from "./systeme";

/** System events stream (`/api/system-events`); the bus itself is built by the base. */
export const module: CoreModule = { name: "events", routes: (ctx) => ctx.events.famille };

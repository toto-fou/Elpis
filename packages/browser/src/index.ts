// SPDX-License-Identifier: MIT
/** packages/browser/src/index.ts — browser code shared by the core and the tool host: ownership of the Playwright sessions, guard of the destinations, AX memory of the sites, client of the browser service. */
export * from "./session";
export * from "./url";
export {
  cheminsNavigateurBac,
  dossierJetonsNavigateur,
  jetonDuBac,
  requeteService,
  serviceNavigateur,
} from "./mode";
export type { ServiceNavigateur } from "./mode";
export * from "./autorite";
export {
  defisAuth,
  formesValeur,
  Purgeur,
  reglagesRelaisNavigateur,
  RelaisNavigateur,
  remplacerOctets,
  reponseDigest,
  valeurPourCorps,
} from "./relais";
export type { IdentifiantsRelais, JugeRelais, LiaisonRelais, VerdictRelais } from "./relais";
export * from "./url-session";
export {
  AX_INJECT_MIN_SIGNAL,
  cheminInerte,
  cibleInerte,
  deleteCredentials,
  deleteOwnerCredentials,
  deleteSite,
  deleteSitesBulk,
  detectSessionUrl,
  detectSitesFromText,
  getSiteStats,
  getTreeJson,
  listSitesWithStats,
  loadDomTree,
  markSiteStale,
  nomInerte,
  normalizeUrl,
  origineExacte,
  renderFocusedDomForPrompt,
  renderFullDomForPrompt,
  renderSelector,
  renderSiteContextual,
  roleInerte,
  selecteurInerte,
  siteSignal,
  verrouAx,
  wipeAll,
} from "./ax";
export type {
  LireUrlSession,
  IdentifiantSite,
  IdentifiantsDesSites,
  NoeudDom,
  PageDom,
  Selecteur,
  Suppressions,
} from "./ax";
export * from "./ax-actions";
export {
  avecProprietaire,
  axExtractNodesFromInspect,
  budgetResultat,
  buildLocatorPayload,
  clampItems,
  classerErreur,
  ClientNavigateur,
  clipResult,
  codeNavigateur,
  DSL_KEYS,
  dslToByKw,
  dslToSelector,
  echapperDsl,
  encoderParams,
  errPw,
  first,
  mergeTarget,
  mergeValue,
  parseTargetDsl,
  rappelOnglet,
  refusSessionDAutrui,
  sansAnsi,
  screenshotResult,
  waitPayload,
} from "./client";
export type { Echec, Locateur, OptionsClientNavigateur, OptionsRequete } from "./client";
export {
  parsePageState,
  parseServiceError,
  parseSessionsList,
  parseStartReply,
} from "./service-reply-schema";

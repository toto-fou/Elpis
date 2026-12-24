// SPDX-License-Identifier: MIT
/** packages/browser/src/index.ts — browser code shared by the core and the tool host: ownership of the Playwright sessions, guard of the destinations, AX memory of the sites, client of the browser service. */
export * from "./session";
export * from "./url";
export { sandboxBrowserPaths, browserTokensDir, sandboxToken, serviceRequest, browserService } from "./mode";
export type { BrowserService } from "./mode";
export * from "./authority";
export {
  authChallenges,
  valueForms,
  Purger,
  browserRelaySettings,
  BrowserRelay,
  replaceBytes,
  digestResponse,
  valueForBody,
} from "./relay";
export type { RelayCredentials, RelayJudge, RelayBinding, RelayVerdict } from "./relay";
export * from "./url-session";
export {
  AX_INJECT_MIN_SIGNAL,
  inertPath,
  inertTarget,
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
  inertName,
  normalizeUrl,
  exactOrigin,
  renderFocusedDomForPrompt,
  renderFullDomForPrompt,
  renderSelector,
  renderSiteContextual,
  inertRole,
  inertSelector,
  siteSignal,
  axLock,
  wipeAll,
} from "./ax";
export type {
  LireUrlSession,
  SiteCredential,
  SiteCredentials,
  DomNode,
  PageDom,
  Selector,
  Removals,
} from "./ax";
export * from "./ax-actions";
export {
  withOwner,
  axExtractNodesFromInspect,
  resultBudget,
  buildLocatorPayload,
  clampItems,
  classifyError,
  BrowserClient,
  clipResult,
  browserCode,
  DSL_KEYS,
  dslToByKw,
  dslToSelector,
  escapeDsl,
  encoderParams,
  errPw,
  first,
  mergeTarget,
  mergeValue,
  parseTargetDsl,
  tabReminder,
  foreignSessionRefusal,
  withoutAnsi,
  screenshotResult,
  waitPayload,
} from "./client";
export type { Failure, TargetLocator, BrowserClientOptions, RequestOptions } from "./client";
export {
  parsePageState,
  parseServiceError,
  parseSessionsList,
  parseStartReply,
} from "./service-reply-schema";

// SPDX-License-Identifier: MIT
/** packages/browser/src/index.ts — browser code shared by the core and the tool host: ownership of the Playwright sessions, guard of the destinations, AX memory of the sites, client of the browser service. */
export * from "./session";
export * from "./url";
export { sandboxBrowserPaths, browserTokensDir, sandboxToken, serviceRequest, browserService } from "./mode";
export type { BrowserService } from "./mode";
export * from "./authority";
export { authChallenges, BrowserRelay, digestResponse } from "./relay";
export type { RelayCredentials, RelayJudge, RelayBinding } from "./relay";
export * from "./url-session";
export {
  inertPath,
  inertTarget,
  deleteOwnerCredentials,
  detectSessionUrl,
  detectSitesFromText,
  getSiteStats,
  getTreeJson,
  listSitesWithStats,
  loadDomTree,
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
} from "./ax";
export * from "./ax-actions";
export {
  axExtractNodesFromInspect,
  buildLocatorPayload,
  clampItems,
  classifyError,
  BrowserClient,
  dslToByKw,
  dslToSelector,
  errPw,
  first,
  mergeTarget,
  mergeValue,
  parseTargetDsl,
  tabReminder,
  foreignSessionRefusal,
  screenshotResult,
  waitPayload,
} from "./client";
export {
  parsePageState,
  parseServiceError,
  parseSessionsList,
  parseStartReply,
} from "./service-reply-schema";

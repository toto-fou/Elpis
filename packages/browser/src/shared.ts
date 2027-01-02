// SPDX-License-Identifier: MIT
/** packages/browser/src/shared.ts — `./shared` entry for the core: browser memory of known sites (database reads and writes), URL and site detection, judge of the destinations, Playwright session ownership tracking and output parsing. No call to the browser service, no Docker. */
export {
  deleteCredentials,
  deleteSite,
  deleteSitesBulk,
  detectSessionUrl,
  detectSitesFromText,
  listSitesWithStats,
  markSiteStale,
  normalizeUrl,
  renderFullDomForPrompt,
  renderSiteContextual,
  siteKnown,
  wipeAll,
} from "./ax";
export type { SiteCredential, SiteCredentials, LireUrlSession } from "./ax";
export { extractPwScreenshotUrl, extractPwVisionCapture, pwVerbOf, trackPwSessionOwnership } from "./session";
export { browserJudge } from "./url";

// SPDX-License-Identifier: MIT
/** packages/navigateur/src/shared.ts — `./shared` entry for the core: browser memory of known sites (database reads and writes), URL and site detection, Playwright session ownership tracking and output parsing. No call to the browser service, no Docker. */
export {
  deleteCredentials,
  deleteSite,
  deleteSitesBulk,
  detectSessionUrl,
  detectSitesFromText,
  getSiteStats,
  getTreeJson,
  listSitesWithStats,
  markSiteStale,
  normalizeUrl,
  renderFullDomForPrompt,
  renderSiteContextual,
  wipeAll,
} from "./ax";
export type { IdentifiantSite, IdentifiantsDesSites, LireUrlSession } from "./ax";
export { extractPwScreenshotUrl, extractPwVisionCapture, pwVerbOf, trackPwSessionOwnership } from "./session";

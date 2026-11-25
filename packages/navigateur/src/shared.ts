// SPDX-License-Identifier: MIT
/** packages/navigateur/src/shared.ts — `./shared` entry: browser memory, URL and session helpers the core may import (the rest drives the browser service and is reserved to the toolhost). */
export {
  deleteCredentials,
  deleteSite,
  deleteSitesBulk,
  detectSessionUrl,
  detectSitesFromText,
  extractPwScreenshotUrl,
  extractPwVisionCapture,
  getSiteStats,
  getTreeJson,
  listSitesWithStats,
  markSiteStale,
  normalizeUrl,
  pwVerbOf,
  renderFullDomForPrompt,
  renderSiteContextual,
  trackPwSessionOwnership,
  wipeAll,
} from "./index";
export type { IdentifiantSite, IdentifiantsDesSites, LireUrlSession } from "./index";

// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/common/logo.ts — the application's logo, the assistant's avatar everywhere: the one the administrator uploaded, otherwise Elpis'. */

export const ELPIS_LOGO = "/static/elpis-256.png";

const LOGO_URL_PATTERN = /^\/api\/app-logo\?v=[0-9a-f]{16}$/;

/** Address read from `/api/public-config` (`app_logo_url`): any other shape gives Elpis' logo. */
export function logoUrl(raw: unknown): string {
  return typeof raw === "string" && LOGO_URL_PATTERN.test(raw) ? raw : ELPIS_LOGO;
}

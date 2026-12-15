// SPDX-License-Identifier: MIT
/** apps/core/src/web/page-language.ts — language of a page the server writes: this browser's last language when the instance offers it, otherwise the instance's; texts read from the shared catalogues. */
import { join } from "node:path";

import { valeurCookie } from "@elpis/auth";
import { config, configFile } from "@elpis/config";
import { LANGUAGE_COOKIE, resolveLanguage } from "@elpis/i18n";
import type { Translate } from "@elpis/i18n";
import { createServerTranslator } from "@elpis/i18n/server";

let translator: ((code: string) => Translate) | undefined;

/** Language of the page asked with this `Cookie` header. */
export function pageLanguage(cookieHeader: string | undefined): string {
  return resolveLanguage(valeurCookie(cookieHeader, LANGUAGE_COOKIE), configFile().i18n);
}

/** `t` of a language; the catalogues are read at the first page. */
export function serverTexts(code: string): Translate {
  translator ??= createServerTranslator(join(config.PROJECT_ROOT, "packages", "i18n", "locales"));
  return translator(code);
}

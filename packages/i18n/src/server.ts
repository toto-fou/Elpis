// SPDX-License-Identifier: MIT
/** packages/i18n/src/server.ts — texts the server writes itself (its HTML pages): one i18next instance per language, catalogues read from disk once. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import i18next from "i18next";
import type { Resource, ResourceKey, ResourceLanguage } from "i18next";

import { findLanguage, LANGUAGES, REFERENCE_LANGUAGE } from "./languages";
import { I18N_OPTIONS, NAMESPACES } from "./namespaces";
import type { Translate } from "./namespaces";
import { pseudoCatalogue } from "./pseudo";

/** Catalogues of one language; a namespace a language in progress lacks is left out and falls back to English. */
function readLanguage(localesDir: string, code: string): ResourceLanguage {
  const l = findLanguage(code);
  const source = l?.status === "pseudo" ? (l.source ?? REFERENCE_LANGUAGE) : code;
  const out: ResourceLanguage = {};
  for (const ns of NAMESPACES) {
    const path = join(localesDir, source, `${ns}.json`);
    if (!existsSync(path)) continue;
    const content = JSON.parse(readFileSync(path, "utf8")) as ResourceKey;
    out[ns] = l?.status === "pseudo" ? (pseudoCatalogue(content) as ResourceKey) : content;
  }
  return out;
}

/** `t` fixed to each registered language; an unknown code gets English. Throws when a catalogue does not parse. */
export function createServerTranslator(localesDir: string): (code: string) => Translate {
  const resources: Resource = Object.fromEntries(
    LANGUAGES.map((l) => [l.code, readLanguage(localesDir, l.code)]),
  );
  const instance = i18next.createInstance();
  void instance.init({ ...I18N_OPTIONS, resources, lng: REFERENCE_LANGUAGE });
  const fixed = new Map(LANGUAGES.map((l) => [l.code, instance.getFixedT(l.code, NAMESPACES)]));
  const fallback = instance.getFixedT(REFERENCE_LANGUAGE, NAMESPACES);
  return (code) => fixed.get(code) ?? fallback;
}

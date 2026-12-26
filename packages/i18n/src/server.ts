// SPDX-License-Identifier: MIT
/** packages/i18n/src/server.ts — texts the server writes itself (its HTML pages): one i18next instance per language, catalogues read from disk once. */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import i18next from "i18next";
import type { Resource, ResourceKey, ResourceLanguage } from "i18next";

import { INSTANCE_LANGUAGE_CODES, REFERENCE_LANGUAGE } from "./languages";
import { I18N_OPTIONS, NAMESPACES, PARAMETERS } from "./namespaces";
import type { Namespace, Translate } from "./namespaces";

/** Catalogues of one language; a namespace a language in progress lacks is left out and falls back to English. */
function readLanguage(folder: string, namespaces: readonly Namespace[]): ResourceLanguage {
  const out: ResourceLanguage = {};
  for (const ns of namespaces) {
    const path = join(folder, `${ns}.json`);
    if (existsSync(path)) out[ns] = JSON.parse(readFileSync(path, "utf8")) as ResourceKey;
  }
  return out;
}

/** `t` fixed to each language an instance can take, over the namespaces the process writes; an unknown code gets English. Throws when a catalogue does not parse. */
export function createServerTranslator(
  localesDir: string,
  namespaces: readonly Namespace[] = NAMESPACES,
): (code: string) => Translate {
  const resources: Resource = Object.fromEntries(
    INSTANCE_LANGUAGE_CODES.map((code) => [code, readLanguage(join(localesDir, code), namespaces)]),
  );
  const instance = i18next.createInstance().use(PARAMETERS);
  void instance.init({ ...I18N_OPTIONS, resources, lng: REFERENCE_LANGUAGE });
  const fixed = new Map(INSTANCE_LANGUAGE_CODES.map((code) => [code, instance.getFixedT(code, NAMESPACES)]));
  const fallback = instance.getFixedT(REFERENCE_LANGUAGE, NAMESPACES);
  return (code) => fixed.get(code) ?? fallback;
}

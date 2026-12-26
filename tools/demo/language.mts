// SPDX-License-Identifier: MIT
/** tools/demo/language.mts — language of a recording: the texts of a scene and the labels of the interface, read from its catalogues. */
import { readFileSync } from "node:fs";
import path from "node:path";

const LANGUAGES = ["en", "fr"] as const;
export type Lang = (typeof LANGUAGES)[number];

export function readLanguage(value: string): Lang {
  const lang = LANGUAGES.find((l) => l === value);
  if (!lang) throw new Error(`language ${value}: expected ${LANGUAGES.join(" or ")}`);
  return lang;
}

/** Label of the interface (`namespace:key`) in the language recorded; an unknown key throws. */
export function label(lang: Lang, key: string): string {
  const [namespace, keys] = key.split(":") as [string, string];
  const file = path.join(import.meta.dirname, "../../packages/i18n/locales", lang, `${namespace}.json`);
  const text = keys
    .split(".")
    .reduce<unknown>(
      (node, k) => (node as Record<string, unknown> | undefined)?.[k],
      JSON.parse(readFileSync(file, "utf8")),
    );
  if (typeof text !== "string") throw new Error(`no text for ${key} in ${lang}`);
  return text;
}

// SPDX-License-Identifier: MIT
/** packages/i18n/src/languages.ts — language registry (languages.json), the `i18n` section of config.json and the language kept for an account or a browser. */
import registry from "../languages.json" with { type: "json" };

/** `stable`: offered to every account; `preview`: offered when the instance shows languages in progress; `pseudo`: test language built from `source`. */
export type LanguageStatus = "stable" | "preview" | "pseudo";

export interface Language {
  readonly code: string;
  /** Name written in the language itself. */
  readonly name: string;
  /** Locale given to `Intl` (plural rules, formats). */
  readonly intl: string;
  /** ECharts locale (`echarts/i18n/lang<code>`). */
  readonly echarts: string;
  /** Monaco's language pack, if Monaco ships one; English otherwise. */
  readonly monaco?: string;
  readonly dir: "ltr" | "rtl";
  readonly status: LanguageStatus;
  /** Catalogue a pseudo-language is built from. */
  readonly source?: string;
}

/** The `i18n` section of config.json, as the configuration schema reads it. */
export interface LanguageConfig {
  readonly default_language: string;
  readonly preview: boolean;
}

export const LANGUAGES: readonly Language[] = Object.freeze(registry as Language[]);

/** Language of the keys and of the fallback: every other catalogue translates it. */
export const REFERENCE_LANGUAGE = "en";

/** Language of an instance whose config.json does not choose one. */
export const DEFAULT_INSTANCE_LANGUAGE = "fr";

/** Cookie the interface writes: the language last shown in this browser, also read by the server for its pages. */
export const LANGUAGE_COOKIE = "elpis_lang";

/** Languages an instance can take as its own: every registered one except the pseudo-languages. */
export const INSTANCE_LANGUAGE_CODES = LANGUAGES.filter((l) => l.status !== "pseudo").map((l) => l.code);

export function findLanguage(code: unknown): Language | undefined {
  return typeof code === "string" ? LANGUAGES.find((l) => l.code === code) : undefined;
}

/** English name of a language ("French"), for the texts a model reads. */
export function englishName(code: string): string {
  const locale = findLanguage(code)?.intl ?? REFERENCE_LANGUAGE;
  return new Intl.DisplayNames("en", { type: "language" }).of(locale) ?? locale;
}

/** Language and region of a language's own country, for a browser (`fr` → `fr-FR`, `en` → `en-US`). */
export function regionalTag(code: string): string {
  const { language, region } = new Intl.Locale(findLanguage(code)?.intl ?? code).maximize();
  return `${language}-${region}`;
}

export function isLanguageCode(code: unknown): code is string {
  return findLanguage(code) !== undefined;
}

/** Languages each account can choose, in registry order: the stable ones and the instance's; with preview on, those in progress too. Never a pseudo-language (tests only). */
export function offeredLanguages(c: LanguageConfig): Language[] {
  return LANGUAGES.filter(
    (l) => l.status !== "pseudo" && (l.status === "stable" || l.code === c.default_language || c.preview),
  );
}

/** The choice when it is offered, otherwise the instance's language. */
export function resolveLanguage(choice: unknown, c: LanguageConfig): string {
  return offeredLanguages(c).some((l) => l.code === choice) ? (choice as string) : c.default_language;
}

/** An `i18n` section from outside (public configuration, browser storage): an unknown or pseudo default becomes the instance default, preview only when `true`. */
export function readLanguageConfig(raw: unknown): LanguageConfig {
  const s =
    raw !== null && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const d = s["default_language"];
  const usable = INSTANCE_LANGUAGE_CODES.includes(d as string);
  return {
    default_language: usable ? (d as string) : DEFAULT_INSTANCE_LANGUAGE,
    preview: s["preview"] === true,
  };
}

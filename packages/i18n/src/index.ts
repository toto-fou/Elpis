// SPDX-License-Identifier: MIT
/** packages/i18n/src/index.ts — entry point of @elpis/i18n: language registry, i18next options and typed keys, formats, pseudo-language, catalogue check. */
export {
  DEFAULT_INSTANCE_LANGUAGE,
  englishName,
  regionalTag,
  findLanguage,
  INSTANCE_LANGUAGE_CODES,
  isLanguageCode,
  LANGUAGE_COOKIE,
  LANGUAGES,
  offeredLanguages,
  readLanguageConfig,
  REFERENCE_LANGUAGE,
  resolveLanguage,
} from "./languages";
export type { Language, LanguageConfig, LanguageStatus } from "./languages";
export {
  APP_NAMESPACES,
  CONSOLE_NAMESPACES,
  I18N_OPTIONS,
  NAMESPACES,
  PARAMETERS,
  WEB_NAMESPACES,
} from "./namespaces";
export type { Namespace, TextKey, Translate } from "./namespaces";
export { formatsFor, formatsIn } from "./format";
export type { DateInput, Formats } from "./format";
export { PSEUDO_CLOSE, PSEUDO_OPEN, pseudoCatalogue, pseudoText } from "./pseudo";
export { baseKey, checkCatalogues } from "./check";
export type { Catalogues, CatalogueReport, KeysInCode } from "./check";

// SPDX-License-Identifier: MIT
/** apps/core/src/language.ts — interface texts the server writes (page, console view, message of a turn), read from the shared catalogues in the language of the person they are for: this browser's last one when the instance offers it, the account's away from a browser, otherwise the instance's. */
import { AsyncLocalStorage } from "node:async_hooks";
import { join } from "node:path";

import { valeurCookie } from "@elpis/auth";
import type { StoredSettings } from "@elpis/auth";
import { fixedText, scaledSize } from "@elpis/common";
import { config, configFile } from "@elpis/config";
import { formatsFor, LANGUAGE_COOKIE, REFERENCE_LANGUAGE, resolveLanguage } from "@elpis/i18n";
import type { TextKey, Translate } from "@elpis/i18n";
import { createServerTranslator } from "@elpis/i18n/server";
import type { FastifyInstance } from "fastify";

let translator: ((code: string) => Translate) | undefined;
/** Language of the request, turn or routine in progress, read when a text is written. */
const current = new AsyncLocalStorage<() => string>();
/** Language of the person a subagent works for. */
const person = new AsyncLocalStorage<string>();

/** Language of the page asked with this `Cookie` header. */
export function pageLanguage(cookieHeader: string | undefined): string {
  return resolveLanguage(valeurCookie(cookieHeader, LANGUAGE_COOKIE), configFile().i18n);
}

/** Language of an account away from its browser (turn of the assistant): its choice when the instance offers it, otherwise the instance's. */
export function accountLanguage(settings: Pick<StoredSettings, "ui_lang">): string {
  return resolveLanguage(settings.ui_lang, configFile().i18n);
}

/** `t` of a language; the catalogues are read at the first page. */
export function serverTexts(code: string): Translate {
  translator ??= createServerTranslator(join(config.PROJECT_ROOT, "packages", "i18n", "locales"));
  return translator(code);
}

/** Runs `work`, and all it starts, for a person who reads this language. */
export function inLanguage<T>(lang: string, work: () => T): T {
  return current.run(() => lang, work);
}

/** Runs a subagent in English, which its parent model reads; what it draws for the person stays in their language (`forPerson`). */
export function forParentModel<T>(work: () => T): T {
  return person.run(person.getStore() ?? currentLanguage(), () => inLanguage(REFERENCE_LANGUAGE, work));
}

/** Runs what is shown to the person as it is, whoever asked for it. */
export function forPerson<T>(work: () => T): T {
  return inLanguage(person.getStore() ?? currentLanguage(), work);
}

/** Language of the work in progress; away from any request, turn or routine, that of the instance. */
export function currentLanguage(): string {
  return current.getStore()?.() ?? configFile().i18n.default_language;
}

/** A figure with its decimals, always as many, as that language writes them. */
export function decimals(value: number, digits = 1): string {
  return formatsFor(currentLanguage()).number(Number(fixedText(value, digits)), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

const SIZES: readonly TextKey[] = [
  "server:size.b",
  "server:size.kb",
  "server:size.mb",
  "server:size.gb",
  "server:size.tb",
];
/** A size, 1,024 of a unit to the next: one decimal at most, from the megabyte. */
export function formatSize(bytes: number): string {
  const { value, rank } = scaledSize(bytes);
  const text = formatsFor(currentLanguage()).number(value, {
    maximumFractionDigits: rank < 2 ? 0 : 1,
    useGrouping: false,
  });
  return t(SIZES[rank] ?? "server:size.b", { value: text });
}

/** `t` of the work in progress. */
export const t = ((...args: unknown[]): unknown =>
  (serverTexts(currentLanguage()) as unknown as (...a: unknown[]) => unknown)(
    ...args,
  )) as unknown as Translate;

/** A text of the interface repeated in a log or to a model, which both read English. */
export function englishText(key: TextKey): string {
  return serverTexts(REFERENCE_LANGUAGE)(key);
}

/** Each request is handled in the language of its page; set once the body is read, whose stream leaves the context. */
export function installRequestLanguage(app: FastifyInstance): void {
  app.addHook("preValidation", (req, _rep, done) => {
    let lang: string | undefined;
    current.run(() => (lang ??= pageLanguage(req.headers.cookie)), done);
  });
}

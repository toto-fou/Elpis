// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/i18n.ts — the interface language: the page's i18next instance, a reactive `t`, catalogues loaded on demand, the `elpis_lang` cookie and `<html lang dir>`. */
import {
  CONSOLE_NAMESPACES,
  findLanguage,
  I18N_OPTIONS,
  LANGUAGE_COOKIE,
  offeredLanguages,
  PARAMETERS,
  pseudoCatalogue,
  readLanguageConfig,
  REFERENCE_LANGUAGE,
  resolveLanguage,
} from "@elpis/i18n";
import type { Language, LanguageConfig, Namespace, TextKey, Translate } from "@elpis/i18n";
import i18next from "i18next";
import I18NextVue from "i18next-vue";
import { computed, readonly, shallowRef } from "vue";
import type { App } from "vue";

import { log } from "./log";

export type { TextKey };

const instance = i18next.createInstance().use(PARAMETERS);
const revision = shallowRef(0);
const active = shallowRef(REFERENCE_LANGUAGE);
const instanceConfig = shallowRef<LanguageConfig>(readLanguageConfig(undefined));
/** Choice of the signed-in account: `undefined` until an account is loaded, `""` when it follows the instance. */
let accountChoice: string | undefined;
let requests = 0;
/** Language of the last request, shown or being loaded. */
let target: string = REFERENCE_LANGUAGE;
/** Key of the page title, applied again at each change (the console's). */
let titleKey: TextKey | undefined;
/** Namespaces this page loads (the main application leaves out the console's). */
let pageNamespaces: readonly Namespace[] = CONSOLE_NAMESPACES;
/** The `i18n` section kept in this browser's storage. */
const CONFIG_STORAGE_KEY = "elpis.i18n";

const loaders = import.meta.glob<Record<string, unknown>>(
  ["../../../../packages/i18n/locales/*/*.json", "!../../../../packages/i18n/locales/*/{server,pages}.json"],
  { import: "default" },
);

/** Language shown (registry code), reactive. */
export const activeLanguage = readonly(active);

/** Languages the account can choose. */
export const languagesOffered = computed<Language[]>(() => offeredLanguages(instanceConfig.value));

/** The instance's language (set by the installer or the console). */
export const instanceLanguage = computed(() => instanceConfig.value.default_language);

/** i18next's `t`, read again by Vue at each change of language or catalogue. */
export const t = ((...args: unknown[]): unknown => {
  void revision.value;
  return (instance.t as unknown as (...a: unknown[]) => unknown)(...args);
}) as unknown as Translate;

async function loadNamespaces(code: string): Promise<void> {
  const l = findLanguage(code);
  const source = l?.status === "pseudo" ? (l.source ?? REFERENCE_LANGUAGE) : code;
  let unreadable = false;
  await Promise.all(
    pageNamespaces.map(async (ns) => {
      if (instance.hasResourceBundle(code, ns)) return;
      const load = loaders[`../../../../packages/i18n/locales/${source}/${ns}.json`];
      if (!load) return;
      try {
        const content = await load();
        const bundle =
          l?.status === "pseudo" ? (pseudoCatalogue(content) as Record<string, unknown>) : content;
        instance.addResourceBundle(code, ns, bundle, true, true);
      } catch (e) {
        unreadable = true;
        log.warn(`[i18n] catalog ${source}/${ns} unreadable: English is shown`, e);
      }
    }),
  );
  if (code !== REFERENCE_LANGUAGE && (l?.status !== "stable" || unreadable))
    await loadNamespaces(REFERENCE_LANGUAGE);
}

function readCookie(): string | null {
  for (const part of document.cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === LANGUAGE_COOKIE) return rest.join("=");
  }
  return null;
}

function writeCookie(code: string): void {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${LANGUAGE_COOKIE}=${code}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}

/** Loads the catalogues then switches: the last request wins; an unreadable catalogue leaves the English fallback. */
export async function changeLanguage(code: string): Promise<void> {
  const l = findLanguage(code);
  if (!l) return;
  const n = ++requests;
  target = code;
  await loadNamespaces(code);
  if (n !== requests) return;
  await instance.changeLanguage(code);
  active.value = code;
  revision.value += 1;
  document.documentElement.lang = code;
  document.documentElement.dir = l.dir;
  if (titleKey) document.title = t(titleKey);
  writeCookie(code);
}

function resolve(): void {
  const wanted = resolveLanguage(accountChoice ?? readCookie(), instanceConfig.value);
  if (wanted !== target) void changeLanguage(wanted);
}

/** The last `i18n` section received, kept in this browser: the cookie is checked at start, without waiting for the server. */
function storeConfig(raw: unknown): void {
  try {
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(raw ?? null));
  } catch (e) {
    log.warnThrottled("i18n:storage", "[i18n] language settings not kept in this browser", e);
  }
}

function storedConfig(): LanguageConfig | null {
  try {
    const text = localStorage.getItem(CONFIG_STORAGE_KEY);
    return text === null ? null : readLanguageConfig(JSON.parse(text));
  } catch (e) {
    log.warnThrottled("i18n:storage", "[i18n] stored language settings unreadable", e);
    return null;
  }
}

/** The `i18n` section of `/api/public-config`: the language is resolved again with it. */
export function setLanguageConfig(raw: unknown): void {
  storeConfig(raw);
  instanceConfig.value = readLanguageConfig(raw);
  resolve();
}

/** `ui_lang` of the loaded account (`""`: the instance's language). */
export function setAccountChoice(choice: unknown): void {
  accountChoice = typeof choice === "string" ? choice : "";
  resolve();
}

/** First visit in this browser: the server's `i18n` section, at most three seconds before mounting anyway. */
async function fetchConfig(): Promise<LanguageConfig> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 3000);
  try {
    const r = await fetch("/api/public-config", { credentials: "same-origin", signal: stop.signal });
    if (!r.ok) throw new Error(`HTTP ${String(r.status)}`);
    const body = (await r.json()) as { i18n?: unknown };
    storeConfig(body.i18n);
    return readLanguageConfig(body.i18n);
  } catch (e) {
    log.warn("[i18n] language settings unavailable: the default language is used", e);
    return readLanguageConfig(undefined);
  } finally {
    clearTimeout(timer);
  }
}

function missingKey(_languages: readonly string[], ns: string, key: string): void {
  log.warnThrottled(`i18n:${ns}:${key}`, "[i18n] missing key", `${ns}:${key}`);
}

/** Before mounting: this browser's last language if the instance offers it, otherwise the instance's; `language` forces one (tests). */
export async function startI18n(
  options: { language?: string; title?: TextKey; namespaces?: readonly Namespace[] } = {},
): Promise<void> {
  titleKey = options.title;
  pageNamespaces = options.namespaces ?? CONSOLE_NAMESPACES;
  if (!instance.isInitialized) {
    await instance.init({ ...I18N_OPTIONS, resources: {}, saveMissing: true, missingKeyHandler: missingKey });
    instance.store.on("added", () => (revision.value += 1));
  }
  if (options.language) {
    await changeLanguage(options.language);
    return;
  }
  instanceConfig.value = storedConfig() ?? (await fetchConfig());
  await changeLanguage(resolveLanguage(readCookie(), instanceConfig.value));
}

/** i18next-vue: the `<i18next>` component (text with markup). */
export function installI18n(app: App): void {
  app.use(I18NextVue, { i18next: instance });
}

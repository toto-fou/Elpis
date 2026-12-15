// SPDX-License-Identifier: MIT
/** packages/i18n/src/check.ts — catalogues checked against English: missing or unknown keys, different parameters, the plural forms each language expects, keys the code does not use. */
import { REFERENCE_LANGUAGE } from "./languages";
import type { Language } from "./languages";

/** Catalogues read: `code → namespace → JSON content`. */
export type Catalogues = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

export interface CatalogueReport {
  /** Fail the check. */
  readonly errors: string[];
  /** Texts still to translate in a language in progress (`preview`): reported without failing. */
  readonly missing: string[];
}

const SUFFIXES = ["zero", "one", "two", "few", "many", "other"] as const;
const PLURAL = new RegExp(`^(.+)_(${SUFFIXES.join("|")})$`, "u");
/** `{{name}}` of a parameter, and `{slot}` of a text with markup (`slot:name`): a translation that drops one loses what it fills. */
const PARAMETER = /\{\{\s*([^,}\s]+)[^}]*\}\}|\{([A-Za-z][\w-]*)\}/gu;

/** `namespace:a.b.c → text`; a leaf that is not text is an error. */
function flatten(ns: string, value: unknown, errors: string[], prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    errors.push(`${ns}:${prefix || "(root)"}: object expected`);
    return out;
  }
  for (const [k, v] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out.set(`${ns}:${path}`, v);
    else if (v !== null && typeof v === "object" && !Array.isArray(v))
      for (const [ck, cv] of flatten(ns, v, errors, path)) out.set(ck, cv);
    else errors.push(`${ns}:${path}: text expected`);
  }
  return out;
}

function parameters(text: string): Set<string> {
  return new Set([...text.matchAll(PARAMETER)].map((m) => m[1] ?? `slot:${m[2] ?? ""}`));
}

const list = (p: ReadonlySet<string>): string => [...p].sort().join(", ");

/** Base key of a plural (`file_one` → `file`), otherwise the key. */
export function baseKey(key: string): string {
  return PLURAL.exec(key)?.[1] ?? key;
}

function forms(l: Language): readonly string[] {
  return new Intl.PluralRules(l.intl).resolvedOptions().pluralCategories;
}

/** Accepted forms: the language's, plus `zero`, which i18next looks up in any language when the count is 0. */
function acceptedForms(l: Language): readonly string[] {
  return [...forms(l), "zero"];
}

/** A flattened catalogue with its plurals grouped: `base → { suffix → text }`, `""` for a plain text. */
function group(keys: Map<string, string>): Map<string, Map<string, string>> {
  const g = new Map<string, Map<string, string>>();
  for (const [key, text] of keys) {
    const m = PLURAL.exec(key);
    const base = m?.[1] ?? key;
    if (!g.has(base)) g.set(base, new Map());
    g.get(base)?.set(m?.[2] ?? "", text);
  }
  return g;
}

/** Keys the code names: every quoted `ns:path` (a table of keys counts as a use), and those it passes to `t()` (which must exist). */
export interface KeysInCode {
  readonly quoted: ReadonlySet<string>;
  readonly called: ReadonlySet<string>;
}

export function checkCatalogues(
  catalogues: Catalogues,
  languages: readonly Language[],
  namespaces: readonly string[],
  keysInCode?: KeysInCode,
): CatalogueReport {
  const errors: string[] = [];
  const missing: string[] = [];
  const flat = (code: string): Map<string, string> => {
    const m = new Map<string, string>();
    for (const ns of namespaces) {
      const content = catalogues[code]?.[ns];
      if (content === undefined) continue;
      for (const [k, v] of flatten(ns, content, errors)) m.set(k, v);
    }
    return m;
  };
  const reference = languages.find((l) => l.code === REFERENCE_LANGUAGE);
  if (!reference)
    return { errors: [`reference language ${REFERENCE_LANGUAGE} missing from the registry`], missing };
  for (const ns of namespaces)
    if (catalogues[REFERENCE_LANGUAGE]?.[ns] === undefined)
      errors.push(`${REFERENCE_LANGUAGE}: namespace ${ns} missing`);
  const ref = group(flat(REFERENCE_LANGUAGE));
  for (const [base, variants] of ref) {
    if (variants.has("") && variants.size > 1)
      errors.push(`${REFERENCE_LANGUAGE} ${base}: both a plain text and a plural`);
    if (variants.has("")) continue;
    for (const f of forms(reference))
      if (!variants.has(f)) errors.push(`${REFERENCE_LANGUAGE} ${base}_${f}: plural form missing`);
    for (const f of variants.keys())
      if (!acceptedForms(reference).includes(f))
        errors.push(`${REFERENCE_LANGUAGE} ${base}_${f}: plural form unknown to ${REFERENCE_LANGUAGE}`);
  }
  for (const l of languages) {
    if (l.code === REFERENCE_LANGUAGE || l.status === "pseudo") continue;
    const report = l.status === "stable" ? errors : missing;
    const target = group(flat(l.code));
    for (const [base, variants] of ref) {
      const plain = variants.has("");
      // Plain text: the same parameters; plural: no parameter English lacks ("Un fichier" may leave out {{count}}).
      const expected = new Set([...variants.values()].flatMap((v) => [...parameters(v)]));
      const translated = target.get(base);
      const required = plain ? [""] : forms(l);
      const accepted = plain ? [""] : acceptedForms(l);
      for (const f of accepted) {
        const text = translated?.get(f);
        const key = f ? `${base}_${f}` : base;
        if (text === undefined || text === "") {
          if (required.includes(f)) report.push(`${l.code} ${key}: to translate`);
          continue;
        }
        const p = parameters(text);
        const matches = plain ? list(p) === list(expected) : [...p].every((x) => expected.has(x));
        if (!matches) errors.push(`${l.code} ${key}: parameters {${list(p)}} instead of {${list(expected)}}`);
      }
      for (const f of translated?.keys() ?? [])
        if (!accepted.includes(f)) errors.push(`${l.code} ${base}_${f}: plural form unknown to ${l.code}`);
    }
    for (const base of target.keys())
      if (!ref.has(base)) errors.push(`${l.code} ${base}: key missing from ${REFERENCE_LANGUAGE}`);
  }
  if (keysInCode) {
    for (const base of ref.keys())
      if (!keysInCode.quoted.has(base)) errors.push(`${base}: key the code does not use`);
    for (const key of keysInCode.called)
      if (!ref.has(key)) errors.push(`${key}: key used by the code, missing from ${REFERENCE_LANGUAGE}`);
  }
  return { errors, missing };
}

// SPDX-License-Identifier: MIT
/** services/browser/src/result_util.ts — shaping of the results: console and network logs, error codes, target expressions, escapes, suggestions, bounded values (pure). */
import { celluleRobot } from "./recorder_util.ts";

/** Entry of a page's network log: request (`REQ`) or response (`RES`). */
export interface EntreeReseau {
  ts: number;
  dir: "REQ" | "RES";
  url: string;
  type: string;
  host: string;
  same_origin: boolean;
  method?: string;
  status?: number;
  postData?: string | null;
}

interface ResumeReseau {
  logs: EntreeReseau[];
  count: number;
  total: number;
  by_host: Record<string, number>;
  prioritized: boolean;
}

/** Fields that resolve a target (`by_*`, `ref`, `selector`, `nth`, `filter_has_text`). */
export interface ParamsCible {
  ref?: string;
  by_role?: string;
  by_name?: string;
  exact?: boolean;
  by_text?: string;
  by_label?: string;
  by_placeholder?: string;
  by_alt?: string;
  by_title?: string;
  by_test_id?: string;
  by_css?: string;
  by_xpath?: string;
  selector?: string;
  filter_has_text?: string;
  nth?: number | null;
}

/** Target fields of a request body (`ref`, `by_*`, `nth`), the others left out. */
export const paramsDe = (b: ParamsCible): ParamsCible => ({
  ref: b.ref,
  by_role: b.by_role,
  by_name: b.by_name,
  by_text: b.by_text,
  by_label: b.by_label,
  by_placeholder: b.by_placeholder,
  by_test_id: b.by_test_id,
  by_alt: b.by_alt,
  by_title: b.by_title,
  by_css: b.by_css,
  by_xpath: b.by_xpath,
  nth: b.nth,
});

/** Whether a request body designates an element by `ref` or `by_*` (a name or a rank alone does not). */
export function aUneCible(b: ParamsCible): boolean {
  const { by_name: _name, nth: _nth, ...criteria } = paramsDe(b);
  return Object.values(criteria).some((v) => v !== undefined && v !== null && v !== "");
}

/** What `selectOptionArg` reads of a recorded `select` event. */
export interface EvenementSelect {
  selected?: { value?: unknown; label?: unknown; labels?: unknown[] } | null;
  option_label?: unknown;
  option_value?: unknown;
  value?: unknown;
}

/** Actionable node of an ARIA snapshot. */
interface NoeudAria {
  role: string;
  name: string;
}

/** Target offered for one that is not found, with its DSL form. */
export interface SuggestionCible extends NoeudAria {
  target: string;
}

/** Value held under a cap: cut or not, and what is missing. */
interface ValeurBornee<T> {
  value: T | null;
  truncated: boolean;
  omitted?: string;
}

type CorpsErreur = { error?: unknown; code?: unknown; status?: unknown };

/** Host of an address (host:port), '' when it cannot be read. */
export const hostOf = (url: unknown): string => URL.parse(String(url))?.host ?? "";

/** Compact console log: identical messages become one line that ends with "(×N)", ordered by LAST occurrence; `n` = lines returned. */
export function compactConsole(lines: readonly unknown[] | null | undefined, n = 5): string[] {
  const counts = new Map<string, number>(); // message → occurrences
  const order: string[] = []; // distinct messages, last occurrence first
  for (let i = (lines || []).length - 1; i >= 0; i--) {
    const l = String(lines![i]);
    if (!counts.has(l)) {
      counts.set(l, 0);
      order.push(l);
    }
    counts.set(l, counts.get(l)! + 1);
  }
  const out = order.slice(0, Math.max(1, n)).map((l) => {
    const c = counts.get(l)!;
    return c > 1 ? `${l} (×${c})` : l;
  });
  return out.reverse();
}

/** Summary of a network log: filter (types, substring of the address), `by_host` over ALL that matches, then at most `last` entries, documents and same-origin calls kept before the third-party noise. */
export function summarizeNetwork(
  logs: EntreeReseau[] | null | undefined,
  { last = 50, filter = "" }: { last?: number | string; filter?: string } = {},
): ResumeReseau {
  let l: EntreeReseau[] = Array.isArray(logs) ? logs : [];
  if (filter) l = l.filter((e) => String(e.url || "").includes(filter));
  const total = l.length;
  const by_host: Record<string, number> = {};
  for (const e of l) {
    const h = e.host || hostOf(e.url) || "(unknown)";
    by_host[h] = (by_host[h] || 0) + 1;
  }
  const n = Math.max(1, Math.min(parseInt(String(last), 10) || 50, 300));
  let picked = l,
    prioritized = false;
  if (l.length > n) {
    prioritized = true;
    const isPrio = (e: EntreeReseau): boolean => e.type === "document" || e.same_origin === true;
    const prio = l.filter(isPrio),
      rest = l.filter((e) => !isPrio(e));
    picked = prio.slice(-n);
    if (picked.length < n) picked = picked.concat(rest.slice(-(n - picked.length)));
    picked = picked.slice().sort((a, b) => (a.ts || 0) - (b.ts || 0));
  }
  return { logs: picked, count: picked.length, total, by_host, prioritized };
}

function _q(v: unknown): string {
  return `'${String(v).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}
function _escapeRegex(s: unknown): string {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** READABLE Playwright expression of the target that was used, a mirror of resolveOfficialLocator: the name is a case-insensitive RegExp unless `exact`. */
export function describeLocator(
  params: ParamsCible | null | undefined,
  { first = true, scope = "page" }: { first?: boolean; scope?: string } = {},
): string | null {
  const p: ParamsCible = params || {};
  let expr: string;
  if (p.ref) expr = `ref(${_q(p.ref)})`;
  else if (p.by_role) {
    const name = p.by_name ? (p.exact ? _q(p.by_name) : `/${_escapeRegex(p.by_name)}/i`) : null;
    expr = `${scope}.getByRole(${_q(p.by_role)}${name ? `, { name: ${name} }` : ""})`;
  } else if (p.by_text) expr = `${scope}.getByText(${_q(p.by_text)})`;
  else if (p.by_label) expr = `${scope}.getByLabel(${_q(p.by_label)})`;
  else if (p.by_placeholder) expr = `${scope}.getByPlaceholder(${_q(p.by_placeholder)})`;
  else if (p.by_alt) expr = `${scope}.getByAltText(${_q(p.by_alt)})`;
  else if (p.by_title) expr = `${scope}.getByTitle(${_q(p.by_title)})`;
  else if (p.by_test_id) expr = `${scope}.getByTestId(${_q(p.by_test_id)})`;
  else if (p.by_css) expr = `${scope}.locator(${_q(p.by_css)})`;
  else if (p.by_xpath) expr = `${scope}.locator(${_q("xpath=" + p.by_xpath)})`;
  else if (p.selector) expr = `${scope}.locator(${_q(p.selector)})`;
  else return null;
  if (p.filter_has_text) expr += `.filter({ hasText: ${_q(p.filter_has_text)} })`;
  if (p.nth !== undefined && p.nth !== null && p.nth >= 0) expr += `.nth(${p.nth})`;
  else if (first && !p.ref) expr += ".first()";
  return expr;
}

/** Selection argument of a recorded `select` event, by format: the option that was really chosen (`selected: {value, label}`). */
export function selectOptionArg(evt: EvenementSelect | null | undefined, fmt = "playwright"): string {
  const e: EvenementSelect = evt || {};
  const sel = e.selected || {};
  const label = e.option_label ?? sel.label;
  const hasValue = (v: unknown): boolean => v !== undefined && v !== null && v !== "";
  const value = hasValue(e.option_value) ? e.option_value : hasValue(sel.value) ? sel.value : e.value;
  // <select multiple>: every option kept.
  if (Array.isArray(sel.labels) && sel.labels.length > 1) {
    if (fmt === "playwright") return `[${sel.labels.map((l) => `{ label: ${_q(l)} }`).join(", ")}]`;
    if (fmt === "cypress") return `[${sel.labels.map(_q).join(", ")}]`;
    if (fmt === "robot") return `label    ${sel.labels.map(celluleRobot).join("    ")}`;
    return sel.labels.join(", ");
  }
  if (fmt === "playwright") {
    if (hasValue(label)) return `{ label: ${_q(label)} }`;
    if (hasValue(value)) return `{ value: ${_q(value)} }`;
    return `''`;
  }
  if (fmt === "cypress") return _q(hasValue(label) ? label : hasValue(value) ? value : "");
  if (fmt === "robot") {
    if (hasValue(label)) return `label    ${celluleRobot(label)}`;
    return `value    ${celluleRobot(hasValue(value) ? value : "")}`;
  }
  return hasValue(label) ? String(label) : hasValue(value) ? String(value) : "";
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;

/** Text without ANSI sequences (colours of Playwright's call logs). */
export function sansAnsi(texte: unknown): string {
  return String(texte ?? "").replace(ANSI, "");
}

// Stable code of an error message without one: known pattern, else `browser_error` (never a piece of the message).
const CODES_MESSAGE: [RegExp, string][] = [
  [/^Navigation (échouée|failed)|net::ERR_/, "navigation_failed"],
  [/^Address refused by the browser policy|^URL blocked/i, "url_blocked"],
  [/No <option> matching|^Option .+ (introuvable|not found)/, "option_not_found"],
  [/is not a native <select>/, "not_a_select"],
  [/select requires option_value/, "option_required"],
  [/strict mode violation/, "ambiguous_target"],
  [/^Ref expired or invalid/, "ref_expired"],
  [/Timeout \d+ms exceeded|TimeoutError/, "timeout"],
  [/Target (page, context or browser )?(has been )?closed|Browser has been closed/, "page_closed"],
  [/not attached to the DOM|Element is detached/i, "element_detached"],
  [/element is not visible/i, "element_not_visible"],
  [/element is not enabled|element is disabled/i, "element_disabled"],
  [/^Unknown chain action|^Type d'action inconnu|incompatible avec API Playwright/, "unknown_action"],
  [/^actions\[\] required/, "actions_required"],
  [/^Max \d+ actions per chain/, "too_many_actions"],
  [/^No target: provide/, "target_required"],
  [/^fill failed/, "fill_failed"],
  [/^smartClick failed/, "click_failed"],
  [/^drag failed/, "drag_failed"],
  [/^Unknown assertion/, "unknown_assertion"],
  [/^script \(string\) required/, "script_required"],
  [/^(page|frame)\.evaluate: /, "script_error"],
  [/^Session (introuvable|not found)/i, "session_not_found"],
  [/^Session expir/i, "session_expired"],
  [/^Session (queue full|busy)/, "session_busy"],
  [/PDF generation is only supported|Printing is not available/i, "pdf_unsupported"],
  [
    /Cannot (read|set) propert|is not a function|is not iterable|is not defined|undefined is not|null is not/,
    "internal_error",
  ],
];

/** Short machine code of an error: a clean code is kept, else the table of messages, else `browser_error`. */
export function codeErreur(message: unknown): string {
  const m = sansAnsi(message).trim();
  if (/^[a-z][a-z0-9_]*$/.test(m)) return m;
  for (const [motif, code] of CODES_MESSAGE) if (motif.test(m)) return code;
  return "browser_error";
}

// Keys whose value comes from the service (message, host path), never from the page; `result` (evaluate) is never walked.
const CLES_MESSAGES = new Set([
  "error",
  "fix",
  "warning",
  "nav_warning",
  "hint",
  "note",
  "tab_hint",
  "fail_reason",
]);
const estCleService = (k: string): boolean => CLES_MESSAGES.has(k) || k === "path" || k.endsWith("_path");

/** JSON reply without ANSI sequences in its messages and paths; page content and non-plain objects (Date, URL) untouched. */
export function nettoyerSortie(valeur: unknown, profondeur = 0, cle = ""): unknown {
  if (typeof valeur === "string")
    return estCleService(cle) && valeur.includes("\x1b") ? sansAnsi(valeur) : valeur;
  if (profondeur > 40 || valeur === null || typeof valeur !== "object") return valeur;
  if (Array.isArray(valeur)) return (valeur as unknown[]).map((v) => nettoyerSortie(v, profondeur + 1, cle));
  const proto: unknown = Object.getPrototypeOf(valeur);
  if (proto !== Object.prototype && proto !== null) return valeur;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(valeur as Record<string, unknown>))
    out[k] = k === "result" ? v : nettoyerSortie(v, profondeur + 1, k);
  return out;
}

/** Body of an error reply: a stable `code` added when missing (except 404/410 without code, session envelopes of the client). */
export function normaliserErreur(corps: unknown, status: number): unknown {
  if (status < 400 || !corps || typeof corps !== "object" || Array.isArray(corps)) return corps;
  if (
    typeof (corps as CorpsErreur).error !== "string" ||
    (typeof (corps as CorpsErreur).code === "string" && (corps as CorpsErreur).code)
  )
    return corps;
  if (status === 404 || status === 410) return corps;
  return {
    ...corps,
    code:
      (corps as CorpsErreur).status === "nav_error"
        ? "navigation_failed"
        : codeErreur((corps as CorpsErreur).error),
  };
}

const ROLES_CIBLES = new Set<string>([
  "button",
  "link",
  "checkbox",
  "radio",
  "textbox",
  "searchbox",
  "combobox",
  "listbox",
  "option",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "tab",
  "switch",
  "slider",
  "spinbutton",
  "treeitem",
  "gridcell",
]);

/** Actionable `{role, name}` nodes of a Playwright ARIA snapshot (`locator.ariaSnapshot()`), without duplicates. */
export function noeudsAria(yaml: unknown): NoeudAria[] {
  const out: NoeudAria[] = [];
  const vus = new Set();
  for (const ligne of String(yaml || "").split("\n")) {
    let s = ligne.trim();
    if (!s.startsWith("- ")) continue;
    s = s.slice(2);
    if (s.startsWith("'")) {
      const fin = s.lastIndexOf("'");
      if (fin <= 0) continue;
      s = s.slice(1, fin).replace(/''/g, "'");
    }
    const m = /^([a-z]+)(?: "((?:[^"\\]|\\.)*)")?/.exec(s);
    if (!m || !ROLES_CIBLES.has(m[1]!)) continue;
    let name = m[2] || "";
    try {
      name = JSON.parse(`"${name}"`) as string;
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      /* name kept as it is */
    }
    const cle = `${m[1]}\u0000${name}`;
    if (vus.has(cle)) continue;
    vus.add(cle);
    out.push({ role: m[1]!, name });
  }
  return out;
}

function _plat(s: unknown): string {
  return String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

// Length beyond which two names are no longer compared letter by letter.
const LONGUEUR_COMPAREE = 80;

/** Edit distance of two bounded strings; out of bounds (never from `ressemblance`), the largest. */
function _distance(a: unknown, b: unknown): number {
  if (
    typeof a !== "string" ||
    typeof b !== "string" ||
    a.length > LONGUEUR_COMPAREE ||
    b.length > LONGUEUR_COMPAREE
  )
    return LONGUEUR_COMPAREE;
  let prec = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cour = [i];
    for (let j = 1; j <= b.length; j++)
      cour[j] = Math.min(prec[j]! + 1, cour[j - 1]! + 1, prec[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prec = cour;
  }
  return prec[b.length]!;
}

/** Likeness of two names between 0 and 1: accents and case ignored; equality, inclusion, shared words, edit distance. */
export function ressemblance(a: unknown, b: unknown): number {
  const x = _plat(a).slice(0, LONGUEUR_COMPAREE),
    y = _plat(b).slice(0, LONGUEUR_COMPAREE);
  if (!x || !y) return 0;
  if (x === y) return 1;
  // Inclusion: a name of one or two Latin letters is in nearly all the others, it brings nothing closer.
  const [court, long] = x.length <= y.length ? [x, y] : [y, x];
  const parlant = court.length >= 3 || (court.length === 2 && /(?!\p{Script=Latin})\p{L}/u.test(court));
  if (parlant && long.includes(court)) return 0.8;
  const mx = new Set(x.split(" ")),
    my = y.split(" ");
  const communs = my.filter((w) => w.length > 2 && mx.has(w)).length;
  const mots = communs ? 0.5 + (0.3 * communs) / Math.max(mx.size, my.length) : 0;
  return Math.max(mots, 1 - _distance(x, y) / Math.max(x.length, y.length));
}

// A `|` that would separate two keys of the target DSL (packages/browser, parseTargetDsl): not escaped, followed by a known key and `=`.
const SEPARATEUR_DSL =
  /(?<!\\)\|(?=\s*(?:role|name|text|label|placeholder|test_id|css|xpath|ref|alt|title|nth)\s*=)/gi;

/** Value put in a DSL target: a `|` that would announce a key there is escaped (`\|`), the others stay readable. */
export function echapperDsl(valeur: unknown): string {
  return String(valeur ?? "").replace(SEPARATEUR_DSL, "\\|");
}

/** Value between double quotes in a CSS or Playwright selector: backslash and quote escaped (as Playwright does). */
export function echapperCss(valeur: unknown): string {
  return String(valeur ?? "").replace(/[\\"]/g, "\\$&");
}

/** XPath 1.0 literal, which has no escape: between apostrophes, between quotes, else concat(). */
export function litteralXPath(valeur: unknown): string {
  const s = String(valeur ?? "");
  if (!s.includes("'")) return `'${s}'`;
  if (!s.includes('"')) return `"${s}"`;
  return `concat('${s.split("'").join(`', "'", '`)}')`;
}

/** Targets offered for one that is not found: close names first (same role favoured), else the elements of the requested role. */
export function classerSuggestions(
  noeuds: readonly NoeudAria[] | null | undefined,
  { name = "", role = "" }: { name?: string; role?: string } = {},
  max = 5,
): SuggestionCible[] {
  const cible = (n: NoeudAria): SuggestionCible => ({
    role: n.role,
    name: n.name,
    target: n.name ? `role=${n.role}|name=${echapperDsl(n.name)}` : `role=${n.role}`,
  });
  const liste = Array.isArray(noeuds) ? noeuds : [];
  if (name) {
    const notes = liste
      .map((n) => ({ n, s: ressemblance(name, n.name) + (role && n.role === role ? 0.1 : 0) }))
      .filter((x) => x.s >= 0.5)
      .sort((a, b) => b.s - a.s);
    if (notes.length) return notes.slice(0, max).map((x) => cible(x.n));
  }
  const memeRole = role ? liste.filter((n) => n.role === role) : [];
  return (memeRole.length ? memeRole : liste).slice(0, max).map(cible);
}

/** Length of a value's JSON text as the client measures it (`JSON.stringify`); Infinity when it has none. */
export function jsonLength(value: unknown): number {
  try {
    return ((JSON.stringify(value) as string | undefined) ?? "null").length;
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    return Infinity;
  }
}

/** Characters `JSON.stringify` writes for one code point: two for a short escape or a surrogate pair, six for another control character or a lone surrogate, else one. */
function jsonWidth(code: number): number {
  if (code > 0xffff) return 2;
  if (code === 34 || code === 92 || code === 8 || code === 9 || code === 10 || code === 12 || code === 13)
    return 2;
  return code < 32 || (code >= 0xd800 && code <= 0xdfff) ? 6 : 1;
}

/** Longest start of `text` whose JSON text fits in `max` characters, counted as `jsonLength` counts them; a surrogate pair is never cut. */
export function couperTexte(text: string, max: number): string {
  let n = 2;
  let i = 0;
  while (i < text.length) {
    const code = text.codePointAt(i) ?? 0;
    const width = jsonWidth(code);
    if (n + width > max) break;
    n += width;
    i += code > 0xffff ? 2 : 1;
  }
  return text.slice(0, i);
}

/** Value held in `max` JSON characters: string cut, list or object reduced to its first items (the first one cut when it exceeds alone); `omitted` says what is missing. */
export function bornerValeur<T>(valeur: T, max: number): ValeurBornee<T> {
  if (jsonLength(valeur) <= max) return { value: valeur, truncated: false };
  if (typeof valeur === "string") {
    const garde = couperTexte(valeur, max);
    return {
      value: garde as T,
      truncated: true,
      omitted: `${valeur.length - garde.length} of ${valeur.length} characters`,
    };
  }
  const liste = Array.isArray(valeur);
  if (!liste && (valeur === null || typeof valeur !== "object"))
    return { value: null, truncated: true, omitted: "the whole value" };
  const cles = liste ? null : Object.keys(valeur as object);
  const total = liste ? (valeur as unknown[]).length : cles!.length;
  const debut = (k: number): T =>
    (liste
      ? (valeur as unknown[]).slice(0, k)
      : Object.fromEntries(cles!.slice(0, k).map((c) => [c, (valeur as Record<string, unknown>)[c]]))) as T;
  let bas = 0,
    haut = total;
  while (bas < haut) {
    const m = (bas + haut + 1) >> 1;
    if (jsonLength(debut(m)) <= max) bas = m;
    else haut = m - 1;
  }
  const unite = liste ? "items" : "keys";
  if (bas === 0 && total > 0) {
    const premier = liste ? (valeur as unknown[])[0] : (valeur as Record<string, unknown>)[cles![0]!];
    const coupe = bornerValeur(premier, Math.max(0, max - (liste ? 2 : jsonLength(cles![0]) + 4)));
    return {
      value: (liste ? [coupe.value] : { [cles![0]!]: coupe.value }) as T,
      truncated: true,
      omitted: `${total - 1} of ${total} ${unite}, and part of the first one`,
    };
  }
  return { value: debut(bas), truncated: true, omitted: `${total - bas} of ${total} ${unite}` };
}

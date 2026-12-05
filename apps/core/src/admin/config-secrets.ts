// SPDX-License-Identifier: MIT
/** apps/core/src/admin/config-secrets.ts — secrets of config.json as the console shows them: one masking rule shared with the audit log, masked views, and masks restored on save. */
import { copieDict, estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { masquerArgv, masquerCommandeShell } from "@elpis/security";

import { dig, estSecretMasque, MASQUE_SECRET, SECRETS_MASQUES, sameValue } from "./config";

/** Sets the own key `key` of `d` (`__proto__` included) where it stands. */
const setOwn = (d: Dict, key: string, value: unknown): void => {
  Object.defineProperty(d, key, { value, writable: true, enumerable: true, configurable: true });
};

/** Secret words: a key whose name holds one names a secret, unless its setting is one of `NOT_SECRET_SETTINGS`. */
const NOMS_SECRETS =
  "password|passwd|pwd|mot_?de_?passe|secret|token|api[_-]?key|key_enc|private[_-]?key|passphrase|credential|authorization|bindpw";
/** A key name that contains a secret word. */
export const MOTIF_SECRET = new RegExp(`${NOMS_SECRETS}|_pw$`, "iu");
/** A key name that ends with a secret word (`bind_password`, `api_token`, `bindDN_pw`); not `buffer_tokens` nor `token_on`. */
const FIN_SECRETE = new RegExp(`(?:${NOMS_SECRETS}|credentials|_pw)$`, "iu");
/** Last keys of the masked secrets (`encryption_key` holds no secret word). */
const CLES_SECRETES: ReadonlySet<string> = new Set(SECRETS_MASQUES.map((c) => c.at(-1) ?? ""));

/** A key that names a secret wherever it stands: the last key of a masked secret, or a name that ends with a secret word. */
export const isSecretKeyName = (key: string): boolean => CLES_SECRETES.has(key) || FIN_SECRETE.test(key);

/** Settings of config.json whose name holds a secret word but which hold no secret. */
export const NOT_SECRET_SETTINGS: ReadonlySet<string> = new Set([
  "llama.reasoning_soft_budget_tokens",
  "llama.thinking_budget_tokens",
  "agents.thinking_budget_tokens",
  "agents.max_child_tokens_per_turn",
  "llama.max_tokens_chat",
  "llama.max_tokens_thinking",
  "llama.think_resume_total_tokens",
  "llm.ctx_image_token_cost",
  "llm.compaction.buffer_tokens",
  "llm.compaction.threshold_tokens",
  "llm.prune.protect_tokens",
  "llm.prune.min_tokens",
  "desktop.tool_result_max_tokens",
  "mcp.tokens",
  "security.password_policy",
  "auth.providers.*.id_token_alg",
]);

/** Dotted setting of `path`, a list position written `*`. */
const settingOf = (path: readonly string[]): string =>
  path.map((p) => (/^\d+$/u.test(p) ? "*" : p)).join(".");

/** Objects whose every value is a secret, their keys readable (environment variables, HTTP headers). */
const CONTENEURS_SECRETS: ReadonlySet<string> = new Set(["env", "environment", "headers"]);
export const isSecretContainer = (key: string | undefined): boolean =>
  key !== undefined && CONTENEURS_SECRETS.has(key.toLowerCase());

/** Masking level of the value at `path` (`underContainer`: a value of an `env` or `headers` object): 2 any non-empty value, 1 text, lists and objects, 0 none. */
export function secretLevel(path: readonly string[], underContainer: boolean): 0 | 1 | 2 {
  const key = path.at(-1);
  if (key === undefined) return 0;
  if (underContainer || estSecretMasque(path)) return 2;
  if (NOT_SECRET_SETTINGS.has(settingOf(path))) return 0;
  if (isSecretKeyName(key)) return 2;
  return MOTIF_SECRET.test(key) ? 1 : 0;
}

/** A value shown for a secret of `level`: `null`, empty text, lists and objects, and at level 1 numbers and booleans, as they are; anything else `MASQUE_SECRET`. */
export function maskedAt(value: unknown, level: 1 | 2): unknown {
  if (value === null || value === undefined || value === "") return value;
  if (Array.isArray(value)) return value.length ? MASQUE_SECRET : value;
  if (estDict(value)) return Object.keys(value).length ? MASQUE_SECRET : value;
  return typeof value === "string" || level === 2 ? MASQUE_SECRET : value;
}

/** The scrape token: a secret the console shows, its own page already returns it. */
const SCRAPE_TOKEN = "metrics.scrape_token";

/** Level the console masks the value at `path` with (a value that is not an object under `env`/`headers` masked whole). */
function consoleLevel(path: readonly string[], underContainer: boolean, value: unknown): 0 | 1 | 2 {
  if (isSecretContainer(path.at(-1)) && !estDict(value)) return 2;
  return path.join(".") === SCRAPE_TOKEN ? 0 : secretLevel(path, underContainer);
}

/** Lists or texts read as a command line (`--token X`, `--password=X`). */
const COMMANDES: ReadonlySet<string> = new Set(["args", "argv", "command", "cmd"]);
export const isCommandKey = (key: string | undefined): boolean => key !== undefined && COMMANDES.has(key);
/** A URL parameter (`?token=…`, `&api_key=…`, `#access_token=…`), and the short secret names of URLs. */
const PARAMETRE_URL = /([?&#;])([^=&#?;\s]+)=([^&#;\s]*)/gu;
const PARAMETRE_SECRET = /^(?:key|sig|signature)$/iu;
/** A URL in a text read without its structure. */
const URL_TEXT = /[a-z][a-z0-9+.-]*:\/\/[^\s'"]+/giu;
/** The placeholder of a masked part of a text. */
const TEXT_MASK = "***";

/** A key whose value is a secret: the last key of a known secret, or a name that holds a secret word. */
const cleSecrete = (cle: string): boolean => isSecretKeyName(cle) || MOTIF_SECRET.test(cle);

/** A URL without its credentials: the user-info replaced by `***` when the URL reads, the whole text masked otherwise. */
function sansIdentifiants(s: string): string {
  const schema = s.indexOf("://");
  if (schema === -1 || s.indexOf("@", schema + 3) === -1) return s;
  let u: URL;
  try {
    u = new URL(s);
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    return MASQUE_SECRET;
  }
  const identifiants = u.username !== "" || u.password !== "";
  u.username = "";
  u.password = "";
  if (/:\/\/[^/?#]*@/u.test(u.href)) return MASQUE_SECRET;
  return identifiants ? u.href.replace("://", `://${TEXT_MASK}@`) : s;
}

/** A URL parameter name decoded (`api%5Fkey`), as written when it does not decode. */
function nomDecode(nom: string): string {
  try {
    return decodeURIComponent(nom.replace(/\+/gu, " "));
  } catch (e) {
    if (!(e instanceof URIError)) throw e;
    return nom;
  }
}

/** `s` with the value of every URL parameter of a secret name `***`. */
function sansParametresSecrets(s: string): string {
  return s.replace(PARAMETRE_URL, (tout, sep: string, nom: string, valeur: string) => {
    const n = nomDecode(nom);
    return valeur && (cleSecrete(n) || PARAMETRE_SECRET.test(n)) ? `${sep}${nom}=${TEXT_MASK}` : tout;
  });
}

/** A text as shown: URL credentials and secret URL parameters masked; a command line (`command`) has the values of its secret options masked first. */
export function presentedText(s: string, command: boolean): string {
  return sansParametresSecrets(sansIdentifiants(command ? masquerCommandeShell(s) : s));
}

/** Arguments of a command as shown: the value of each secret option masked, each argument presented. */
export function presentedArgv(argv: readonly string[]): string[] {
  return masquerArgv(argv).map((a) => presentedText(a, false));
}

const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((x) => typeof x === "string");

/** A text, or the arguments of a command, as the console shows them at `path`; the same value when nothing in it is masked. */
function shownText(value: string | string[], path: readonly string[]): string | string[] {
  const command = isCommandKey(path.at(-1));
  if (typeof value === "string") return presentedText(value, command);
  const shown = presentedArgv(value);
  return shown.some((x, i) => x !== value[i]) ? shown : value;
}

/** True when a text that shows no secret still holds a masked part where a secret was (its placeholder would be masked again if it were a value). */
function holdsMaskedPart(value: string | string[], path: readonly string[]): boolean {
  if (!sameValue(shownText(value, path), value)) return false;
  const unmasked =
    typeof value === "string"
      ? value.replaceAll(TEXT_MASK, "x")
      : value.map((x) => x.replaceAll(TEXT_MASK, "x"));
  return !sameValue(shownText(unmasked, path), unmasked);
}

/** `value` at `path` as the console shows it; the same value when nothing in it is masked. */
function shownValue(value: unknown, path: readonly string[], underContainer: boolean): unknown {
  const level = consoleLevel(path, underContainer, value);
  if (level !== 0) return maskedAt(value, level);
  if (typeof value === "string" || (isCommandKey(path.at(-1)) && isTextList(value)))
    return shownText(value, path);
  if (Array.isArray(value)) {
    const items = value.map((x, i) => shownValue(x, [...path, String(i)], false));
    return items.some((x, i) => x !== value[i]) ? items : value;
  }
  return estDict(value) ? shownDict(value, path) : value;
}

function shownDict(d: Dict, path: readonly string[]): Dict {
  const container = isSecretContainer(path.at(-1));
  let copy: Dict | null = null;
  for (const [key, x] of Object.entries(d)) {
    const shown = shownValue(x, [...path, key], container);
    if (shown === x) continue;
    copy ??= copieDict(d);
    setOwn(copy, key, shown);
  }
  return copy ?? d;
}

/** Copy where every secret is masked (`secretLevel` as `MASQUE_SECRET`, URL credentials, secret URL parameters and command options as `***`), but the scrape token; only what changes is copied: floats and big integers stay intact. */
export function masquerSecrets(cfg: Dict): [Dict, boolean] {
  const shown = shownDict(cfg, []);
  return [shown, shown !== cfg];
}

/** `value` written at `path` as the console would show it (a change's starting value, compared with the masked view). */
export const shownAt = (value: unknown, path: readonly string[]): unknown =>
  shownValue(value, path, isSecretContainer(path.at(-2)));

/** Value at `path` of the masked view `shown` of `disk`: below a masked value, the mask when the stored file has one there. */
export function shownPath(shown: Dict, disk: Dict, path: readonly string[]): [boolean, unknown] {
  const [found, value] = dig(shown, path);
  if (found) return [found, value];
  const below = path.some((_, n) => n > 0 && dig(shown, path.slice(0, n))[1] === MASQUE_SECRET);
  return below && dig(disk, path)[0] ? [true, MASQUE_SECRET] : [false, null];
}

/** A key and its colon in a JSON-like text, double or single quoted, escapes included. */
const KEY_TEXT = /"((?:[^"\\\n]|\\.)*)"\s*:\s*|'((?:[^'\\\n]|\\.)*)'\s*:\s*/gu;

/** A key as written in a JSON-like text, its escapes decoded when they read. */
function keyName(written: string): string {
  try {
    const name: unknown = JSON.parse(`"${written.replaceAll("\\'", "'")}"`);
    return typeof name === "string" ? name : written;
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return written;
  }
}

/** Values that hold no secret, kept as written. */
const EMPTY_VALUE_TEXTS: ReadonlySet<string> = new Set(['""', "''", "null", "[]", "{}"]);

/** End of the JSON-like value at `start`: a string, a bracketed value (its strings and nesting counted), or a bare token. */
function valueEnd(text: string, start: number): number {
  let depth = 0;
  let quote = "";
  for (let i = start; i < text.length; i++) {
    const c = text[i] ?? "";
    if (quote !== "") {
      if (c === "\\") i++;
      else if (c === quote) {
        quote = "";
        if (depth === 0) return i + 1;
      }
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") {
      if (depth === 0) return i;
      depth--;
      if (depth === 0) return i + 1;
    } else if (depth === 0 && (c === "," || /\s/u.test(c))) return i;
  }
  return text.length;
}

/** The written value of a command key in a text that does not parse: a JSON text or list of texts with its secret options masked, a number, boolean or null as written, anything else masked whole. */
function commandText(written: string): string {
  if (EMPTY_VALUE_TEXTS.has(written) || written === "") return written;
  let value: unknown;
  try {
    value = JSON.parse(written);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return `"${MASQUE_SECRET}"`;
  }
  if (typeof value === "string" || isTextList(value)) {
    const shown = shownText(value, ["command"]);
    return shown === value ? written : JSON.stringify(shown);
  }
  return value === null || typeof value === "number" || typeof value === "boolean"
    ? written
    : `"${MASQUE_SECRET}"`;
}

/** Masking level of a key in a text that does not parse, read from its name alone (the scrape token left readable). */
function textLevel(key: string): 0 | 1 | 2 {
  if (isSecretContainer(key) || isSecretKeyName(key)) return key === "scrape_token" ? 0 : 2;
  return MOTIF_SECRET.test(key) ? 1 : 0;
}

/** Text of a `config.json` read without its structure: the non-empty value of every secret-named key, and of every `env` or `headers` key, masked whatever its form (at level 1 numbers and booleans kept), every URL's credentials and secret parameters masked. */
export function masquerSecretsTexte(contenu: string): string {
  let out = "";
  let from = 0;
  for (const m of contenu.matchAll(KEY_TEXT)) {
    const key = keyName(m[1] ?? m[2] ?? "");
    const level = textLevel(key);
    const start = m.index + m[0].length;
    if ((level === 0 && !isCommandKey(key)) || start < from) continue;
    const end = valueEnd(contenu, start);
    const value = contenu.slice(start, end);
    const keep = EMPTY_VALUE_TEXTS.has(value) || value === "" || (level === 1 && !/^["'[{]/u.test(value));
    out +=
      contenu.slice(from, start) + (level === 0 ? commandText(value) : keep ? value : `"${MASQUE_SECRET}"`);
    from = end;
  }
  return sansParametresSecrets((out + contenu.slice(from)).replace(URL_TEXT, sansIdentifiants));
}

/** Lists of items that the reader also accepts written as one item alone. */
const ITEM_LIST_PATHS: ReadonlySet<string> = new Set(["desktop.targets"]);
const isItemListPath = (path: readonly string[]): boolean => ITEM_LIST_PATHS.has(path.join("."));

/** Why a machine's masked token has no stored value: renamed (its previous name), without a unique name (its position from 1), or neither. */
type MachineIssue =
  | { readonly kind: "renamed"; readonly previous: string }
  | { readonly kind: "unnamed"; readonly position: number }
  | { readonly kind: "missing"; readonly name: string };

/** Why a save is refused at a place: a mask without a stored value (`stored`), a mask where no secret is (`plain`), an address or a text whose masked part changed (`url`, `text`), a token typed for a machine without a unique name (`name`). */
type UnmatchedReason = "stored" | "plain" | "url" | "text" | "name";

/** A place where a save is refused, and the machine it belongs to when it is a machine's token. */
export interface UnmatchedMask {
  readonly path: readonly string[];
  readonly reason: UnmatchedReason;
  readonly machine?: MachineIssue;
}

/** Each mask of a saved file takes its stored value from `disk`; returns the masks that have none, left in place. */
export function restoreMasks(incoming: Dict, disk: unknown): UnmatchedMask[] {
  const unmatched: UnmatchedMask[] = [];
  restoreKeys(incoming, disk, [], unmatched);
  return unmatched;
}

/** Value a change writes at `path`, each mask taking its stored value from `disk`, and the masks that have none. */
export function restoreChangeMasks(
  value: unknown,
  disk: Dict,
  path: readonly string[],
): [unknown, UnmatchedMask[]] {
  const [found, stored] = dig(disk, path);
  const unmatched: UnmatchedMask[] = [];
  const restored = restoreIn(
    value,
    found ? stored : undefined,
    [...path],
    isSecretContainer(path.at(-2)),
    unmatched,
  );
  return [restored, unmatched];
}

function restoreIn(
  incoming: unknown,
  disk: unknown,
  path: string[],
  underContainer: boolean,
  unmatched: UnmatchedMask[],
  machine?: MachineIssue,
): unknown {
  const level = consoleLevel(path, underContainer, incoming);
  if (level !== 0) {
    if (incoming !== MASQUE_SECRET) {
      for (const at of maskPaths(incoming, path)) unmatched.push({ path: at, reason: "plain" });
      return incoming;
    }
    if (disk !== undefined && maskedAt(disk, level) === MASQUE_SECRET) return disk;
    unmatched.push(
      machine !== undefined && path.at(-1) === "agent_token"
        ? { path, reason: "stored", machine }
        : { path, reason: "stored" },
    );
    return incoming;
  }
  if (disk !== undefined) {
    const shownDisk = shownValue(disk, path, underContainer);
    if (shownDisk !== disk && sameValue(incoming, shownDisk)) return disk;
  }
  if (incoming === MASQUE_SECRET) {
    unmatched.push({ path, reason: "plain" });
    return incoming;
  }
  if (typeof incoming === "string" || (isCommandKey(path.at(-1)) && isTextList(incoming))) {
    if (holdsMaskedPart(incoming, path))
      unmatched.push({
        path,
        reason: typeof incoming === "string" && incoming.includes("://") ? "url" : "text",
      });
    return incoming;
  }
  if (Array.isArray(incoming)) restoreItems(incoming, incoming, disk, path, unmatched);
  else if (estDict(incoming) && isItemListPath(path)) restoreItems([incoming], null, disk, path, unmatched);
  else if (estDict(incoming)) restoreKeys(incoming, disk, path, unmatched);
  return incoming;
}

/** Items of a list (`list`, updated in place), or one item written alone (`list` null), each matched with its stored counterpart. */
function restoreItems(
  items: readonly unknown[],
  list: unknown[] | null,
  disk: unknown,
  path: string[],
  unmatched: UnmatchedMask[],
): void {
  const stored = Array.isArray(disk) ? disk : estDict(disk) && isItemListPath(path) ? [disk] : [];
  items.forEach((item, i) => {
    const at = list === null ? path : [...path, String(i)];
    const match = counterpart(items, i, stored, at);
    if (isItemListPath(path) && typedTokenWithoutName(items, i))
      unmatched.push({ path: [...at, "agent_token"], reason: "name" });
    if (estDict(item))
      restoreKeys(
        item,
        match,
        at,
        unmatched,
        isItemListPath(path) ? machineIssue(items, i, stored, match) : undefined,
      );
    else if (list !== null) list[i] = restoreIn(item, match, at, false, unmatched);
  });
}

function restoreKeys(
  incoming: Dict,
  disk: unknown,
  path: string[],
  unmatched: UnmatchedMask[],
  machine?: MachineIssue,
): void {
  const on = estDict(disk) ? disk : null;
  const container = isSecretContainer(path.at(-1));
  for (const [key, x] of Object.entries(incoming)) {
    const stored = on !== null && Object.hasOwn(on, key) ? on[key] : undefined;
    const restored = restoreIn(x, stored, [...path, key], container, unmatched, machine);
    if (restored !== x) setOwn(incoming, key, restored);
  }
}

const nameOf = (item: unknown): string | null =>
  estDict(item) && Object.hasOwn(item, "name") && typeof item["name"] === "string" && item["name"] !== ""
    ? item["name"]
    : null;

/** Stored item a list item stands for: the one of the same `name` when that name is unique in both lists, else the one at the same place when both lists have the same length and it shows the same. */
function counterpart(
  items: readonly unknown[],
  i: number,
  stored: readonly unknown[],
  at: readonly string[],
): unknown {
  const item = items[i];
  const name = nameOf(item);
  if (name !== null) {
    const onDisk = stored.filter((x) => nameOf(x) === name);
    if (onDisk.length === 1 && items.filter((x) => nameOf(x) === name).length === 1) return onDisk[0];
  }
  const same = stored[i];
  return items.length === stored.length && sameValue(shownValue(item, at, false), shownValue(same, at, false))
    ? same
    : undefined;
}

/** True when the machine at `i` has a token typed in but no name of its own. */
function typedTokenWithoutName(items: readonly unknown[], i: number): boolean {
  const item = items[i];
  if (!estDict(item) || !Object.hasOwn(item, "agent_token")) return false;
  const token = item["agent_token"];
  const name = nameOf(item);
  return (
    typeof token === "string" &&
    token !== "" &&
    token !== MASQUE_SECRET &&
    (name === null || items.filter((x) => nameOf(x) === name).length > 1)
  );
}

/** Why the token of the machine at `i` has no stored value. */
function machineIssue(
  items: readonly unknown[],
  i: number,
  stored: readonly unknown[],
  match: unknown,
): MachineIssue {
  const name = nameOf(items[i]);
  if (name === null || items.filter((x) => nameOf(x) === name).length > 1)
    return { kind: "unnamed", position: i + 1 };
  const previous = match === undefined && items.length === stored.length ? nameOf(stored[i]) : null;
  return previous !== null && previous !== name ? { kind: "renamed", previous } : { kind: "missing", name };
}

/** Paths of the masks standing as values anywhere in `value` (at `path`). */
function maskPaths(value: unknown, path: readonly string[]): string[][] {
  if (value === MASQUE_SECRET) return [[...path]];
  if (Array.isArray(value)) return value.flatMap((x, i) => maskPaths(x, [...path, String(i)]));
  return estDict(value) ? Object.entries(value).flatMap(([k, x]) => maskPaths(x, [...path, k])) : [];
}

/** True when the mask stands as a value anywhere in `value`. */
export const carriesMask = (value: unknown): boolean => maskPaths(value, []).length > 0;

/** True when a change at `path` would replace or remove stored masked values below it: a section (not a list, whose items are matched one by one, nor a masked value itself) holding one. */
export function replacesMaskedValues(disk: Dict, path: readonly string[]): boolean {
  const [found, stored] = dig(disk, path);
  if (!found || !estDict(stored) || isItemListPath(path)) return false;
  if (consoleLevel(path, isSecretContainer(path.at(-2)), stored) > 0) return false;
  return shownDict(stored, path) !== stored;
}

/** True when a path goes through a list on `disk` that holds a masked value (a change there would replace the list). */
export function isThroughSecretList(disk: Dict, parts: readonly string[]): boolean {
  return parts.some((_, n) => {
    const [found, value] = dig(disk, parts.slice(0, n));
    return n > 0 && found && Array.isArray(value) && shownValue(value, parts.slice(0, n), false) !== value;
  });
}

/** Refusal of a change to an item of a list that holds a secret (text for the administrator). */
export const listItemRefusal = (paths: readonly string[]): string =>
  `Élément de liste refusé : ${paths.join(", ")}. Modifiez la liste entière.`;

/** Refusal of masks without a stored value (text for the administrator): one sentence per machine, then the other places, named by `readable`. */
export function unmatchedMaskRefusal(
  unmatched: readonly UnmatchedMask[],
  readable: (path: readonly string[]) => string,
): string {
  const sentences = unmatched.flatMap(({ machine }) => {
    if (machine?.kind === "renamed")
      return [
        `Le jeton de la machine « ${machine.previous} » doit être saisi de nouveau : son nom a changé.`,
      ];
    if (machine?.kind === "unnamed")
      return [
        `Le jeton de la machine n° ${machine.position} doit être saisi de nouveau : donnez-lui un nom unique, puis saisissez son jeton.`,
      ];
    if (machine?.kind === "missing")
      return [`Le jeton de la machine « ${machine.name} » doit être saisi de nouveau.`];
    return [];
  });
  if (unmatched.some((u) => u.reason === "name"))
    sentences.push("Donnez un nom unique à chaque machine avant d'enregistrer son jeton.");
  for (const u of unmatched)
    if (u.reason === "plain")
      sentences.push(`Valeur masquée refusée à ${readable(u.path)} : saisissez la valeur réelle.`);
    else if (u.reason === "url")
      sentences.push(
        `Le secret de l'adresse ${readable(u.path)} doit être saisi de nouveau : l'adresse a changé.`,
      );
    else if (u.reason === "text")
      sentences.push(
        `Le secret masqué dans ${readable(u.path)} doit être saisi de nouveau : la valeur a changé.`,
      );
  const others = unmatched
    .filter((u) => u.reason === "stored" && u.machine === undefined)
    .map((u) => readable(u.path));
  if (others.length) sentences.push(`Secret masqué à saisir de nouveau : ${others.join(", ")}.`);
  return sentences.join(" ");
}

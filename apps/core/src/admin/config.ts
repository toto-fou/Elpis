// SPDX-License-Identifier: MIT
/** apps/core/src/admin/config.ts — propriété des sections de config.json et écritures champ par champ de la console (admin/config.py). */
import { copieDict, egalPy, estDict, FlottantPy, poserCle, pyJsonDumps } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { CHEMINS_SECRETS_CONFIG } from "@elpis/contracts";

/** `_OWNED_PATHS` : un seul endpoint en est l'auteur, la valeur du disque gagne toujours. */
export const OWNED_PATHS: readonly (readonly string[])[] = [
  ["security", "https"],
  ["security", "session", "https_only"],
  ["security", "listen"],
  ["security", "session", "global_min_ts"],
  // Propre au TS : conservation du journal de sécurité, écrite par `/api/admin/audit/settings` seulement.
  ["security", "audit"],
  ["database"],
  ["image", "api_key_enc"],
  // Propre au TS : réglages des sous-agents, écrits et validés par `/api/admin/agents` seulement.
  ["agents"],
  // Propre au TS : connexion d'entreprise, écrite et validée par `/api/admin/auth*` et `./elpis auth` seulement.
  ["auth"],
];

/** `_PRESERVE_IF_ABSENT` : restaurées seulement si le formulaire ne les porte pas (ou les porte vides). */
export const PRESERVE_IF_ABSENT: readonly (readonly string[])[] = [
  ["llm", "compression"],
  ["llm", "scheduling_mode"],
  ["llm", "allowed_provider_types"],
  ["executors"],
  ["backup"],
  ["skins"],
];

export const PATCH_PATH_RE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){0,7}$/u;
export const PATCH_MAX_CHANGES = 200;

/** `_dig` : `[trouvé, valeur]` au chemin pointé. */
export function dig(noeud: unknown, chemin: readonly string[]): [boolean, unknown] {
  let cur = noeud;
  for (const cle of chemin) {
    if (!estDict(cur) || !Object.hasOwn(cur, cle)) return [false, null];
    cur = cur[cle];
  }
  return [true, cur];
}

/** `_plant` : valeur posée au chemin, dicts manquants (ou d'un autre type) remplacés. */
export function plant(noeud: Dict, chemin: readonly string[], valeur: unknown): void {
  let cur = noeud;
  for (const cle of chemin.slice(0, -1)) {
    let suivant = Object.hasOwn(cur, cle) ? cur[cle] : undefined;
    if (!estDict(suivant)) {
      suivant = {};
      poserCle(cur, cle, suivant);
    }
    cur = suivant as Dict;
  }
  poserCle(cur, chemin[chemin.length - 1] as string, valeur);
}

/** `_remove_path` : clé retirée si son parent existe. */
export function removePath(noeud: Dict, chemin: readonly string[]): void {
  let cur: unknown = noeud;
  for (const cle of chemin.slice(0, -1)) {
    cur = estDict(cur) ? (Object.hasOwn(cur, cle) ? cur[cle] : null) : null;
    if (!estDict(cur)) return;
  }
  delete (cur as Dict)[chemin[chemin.length - 1] as string];
}

type Nombre = { entier: bigint } | { flottant: number };

function nombre(v: unknown): Nombre | null {
  if (typeof v === "boolean") return { entier: v ? 1n : 0n };
  if (typeof v === "bigint") return { entier: v };
  if (v instanceof FlottantPy) return { flottant: v.valeur };
  if (typeof v === "number") return Number.isInteger(v) ? { entier: BigInt(v) } : { flottant: v };
  return null;
}

/** `v in (None, {}, [], "")`. */
function vide(v: unknown): boolean {
  return (
    v === null ||
    v === "" ||
    (Array.isArray(v) && v.length === 0) ||
    (estDict(v) && Object.keys(v).length === 0)
  );
}

/** `_apply_section_ownership` : sections dont le formulaire n'est pas l'auteur réinjectées depuis le disque ; rend les chemins restaurés (`disqueLu` faux : disque illisible, rien n'y est pris pour absent, sauf `auth`). */
export function applySectionOwnership(entrant: Dict, disque: Dict, disqueLu = true): string[] {
  const restaures: string[] = [];
  for (const chemin of OWNED_PATHS) {
    const [surDisque, valeurDisque] = dig(disque, chemin);
    if (!surDisque) {
      // Propre au TS : une section réservée absente d'un disque lisible n'est jamais créée par l'éditeur ; `auth` ne l'est jamais, disque lisible ou non.
      const nom = chemin.join(".");
      if ((disqueLu ? PROPRES_AU_TS.has(nom) : JAMAIS_PAR_L_EDITEUR.has(nom)) && dig(entrant, chemin)[0]) {
        removePath(entrant, chemin);
        restaures.push(chemin.join("."));
      }
      continue;
    }
    const [present, valeur] = dig(entrant, chemin);
    if (present && egalPy(valeur, valeurDisque)) continue;
    plant(entrant, chemin, valeurDisque);
    restaures.push(chemin.join("."));
  }
  for (const chemin of PRESERVE_IF_ABSENT) {
    const [surDisque, valeurDisque] = dig(disque, chemin);
    if (!surDisque || vide(valeurDisque)) continue;
    const [present, valeur] = dig(entrant, chemin);
    if (present && !vide(valeur)) continue;
    plant(entrant, chemin, valeurDisque);
    restaures.push(chemin.join("."));
  }
  return restaures;
}

/** Sections réservées propres au TS (sans équivalent Python) : écrites seulement par leur route. */
const PROPRES_AU_TS: ReadonlySet<string> = new Set(["security.audit", "agents", "auth"]);

/** Parmi elles, celles que l'éditeur ne crée pas même sur un disque illisible (une réparation de config.json n'allume aucun fournisseur d'identité). */
const JAMAIS_PAR_L_EDITEUR: ReadonlySet<string> = new Set(["auth"]);

export const PROFONDEUR_MAX = 64;

/** Vrai si la valeur JSON s'imbrique de plus de `PROFONDEUR_MAX` niveaux (parcours sans récursion). */
export function tropProfond(valeur: unknown): boolean {
  let niveau: unknown[] = [valeur];
  for (let profondeur = 0; niveau.length > 0; profondeur++) {
    if (profondeur > PROFONDEUR_MAX) return true;
    const suivant: unknown[] = [];
    for (const v of niveau) {
      if (Array.isArray(v) || estDict(v)) for (const x of Object.values(v)) suivant.push(x);
    }
    niveau = suivant;
  }
  return false;
}

/** `_touches_owned` : le chemin est une zone possédée, est dedans, ou la contient. */
export function touchesOwned(parties: readonly string[]): boolean {
  return OWNED_PATHS.some((possede) => {
    const n = Math.min(possede.length, parties.length);
    return possede.slice(0, n).every((p, i) => p === parties[i]);
  });
}

/** `_same_value` : 1 et 1.0 égaux, True et 1 non ; le reste comparé en JSON trié. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === "boolean" || typeof b === "boolean") return a === b;
  const na = nombre(a);
  const nb = nombre(b);
  if (na !== null && nb !== null) {
    const f = (n: Nombre): number => ("entier" in n ? Number(n.entier) : n.flottant);
    return f(na) === f(nb);
  }
  const texte = (v: unknown): string => pyJsonDumps(v, { sortKeys: true, ensureAscii: false });
  return texte(a) === texte(b);
}

/** Secrets de `config.json` jamais rendus à la console : remplacés par `MASQUE_SECRET`, restaurés à l'écriture (liste de @elpis/contracts, commune au front) ; le jeton de scrape Prometheus en est exclu, sa page le montre à l'administrateur. */
export const SECRETS_MASQUES: readonly (readonly string[])[] = CHEMINS_SECRETS_CONFIG.map((c) =>
  c.split("."),
);
export const MASQUE_SECRET = "********";

/** Secret names, the single list of the console masks and of the audit log. */
const NOMS_SECRETS =
  "password|passwd|pwd|mot_?de_?passe|secret|token|api[_-]?key|key_enc|private[_-]?key|passphrase|credential|authorization|bindpw";
/** A key name that contains a secret name (`max_tokens` too: the audit log masks such a key's text only). */
export const MOTIF_SECRET = new RegExp(`${NOMS_SECRETS}|_pw$`, "iu");
/** A key name that ends with a secret name (`bind_password`, `api_token`, `bindDN_pw`); not `buffer_tokens` nor `token_on`. */
const FIN_SECRETE = new RegExp(`(?:${NOMS_SECRETS}|credentials|_pw)$`, "iu");
/** Last keys of the masked secrets. */
const CLES_SECRETES: ReadonlySet<string> = new Set(SECRETS_MASQUES.map((c) => c.at(-1) ?? ""));

/** A key that names a secret wherever it stands: the last key of a masked secret, or a name that ends with a secret name. */
export const isSecretKeyName = (key: string): boolean => CLES_SECRETES.has(key) || FIN_SECRETE.test(key);

/** Lists of items that the reader also accepts written as one item alone. */
const ITEM_LIST_PATHS: readonly (readonly string[])[] = [["desktop", "targets"]];
const ITEM_LIST_KEYS: ReadonlySet<string> = new Set(ITEM_LIST_PATHS.map((p) => p.at(-1) ?? ""));
const isItemListPath = (path: readonly string[]): boolean =>
  ITEM_LIST_PATHS.some((p) => p.length === path.length && p.every((x, i) => x === path[i]));

/** A key and its colon in a JSON-like text (a key holding a backslash is not read). */
const KEY_TEXT = /"([^"\\]*)"\s*:\s*/gu;

/** Reads a JSON-like text in order (strings skipped): whether an offset lies inside a list, or inside an object written alone for a list of items. */
function listScanner(text: string): {
  inListAt(offset: number): boolean;
  keyValueAt(start: number, key: string): void;
} {
  const open: boolean[] = [];
  let pos = 0;
  let inString = false;
  let itemListStart = -1;
  return {
    keyValueAt(start, key) {
      itemListStart = ITEM_LIST_KEYS.has(key) ? start : -1;
    },
    inListAt(offset) {
      for (; pos < offset; pos++) {
        const c = text[pos];
        if (inString) {
          if (c === "\\") pos++;
          else if (c === '"') inString = false;
        } else if (c === '"') inString = true;
        else if (c === "[" || c === "{") open.push(c === "[" || pos === itemListStart);
        else if (c === "]" || c === "}") open.pop();
      }
      return open.includes(true);
    },
  };
}

/** Values that hold no secret, kept as written. */
const EMPTY_VALUE_TEXTS: ReadonlySet<string> = new Set(['""', "null", "[]", "{}"]);

/** End of the JSON-like value at `start`: a string, a bracketed value (its strings and nesting counted), or a bare token. */
function valueEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') {
        inString = false;
        if (depth === 0) return i + 1;
      }
    } else if (c === '"') inString = true;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") {
      if (depth === 0) return i;
      depth--;
      if (depth === 0) return i + 1;
    } else if (depth === 0 && (c === "," || /\s/u.test(c ?? ""))) return i;
  }
  return text.length;
}

/** Text of a `config.json` that is not valid JSON, the non-empty value of a key masked whatever its form when the key is the last key of a masked secret or, inside a list or a list item written alone, a secret name. */
export function masquerSecretsTexte(contenu: string): string {
  let out = "";
  let from = 0;
  const scan = listScanner(contenu);
  for (const m of contenu.matchAll(KEY_TEXT)) {
    const key = m[1] ?? "";
    const start = m.index + m[0].length;
    const inList = scan.inListAt(m.index);
    scan.keyValueAt(start, key);
    if (!CLES_SECRETES.has(key) && !(isSecretKeyName(key) && inList)) continue;
    if (start < from) continue;
    const end = valueEnd(contenu, start);
    const value = contenu.slice(start, end);
    out +=
      contenu.slice(from, start) +
      (EMPTY_VALUE_TEXTS.has(value) || value === "" ? value : `"${MASQUE_SECRET}"`);
    from = end;
  }
  return out + contenu.slice(from);
}

/** A secret value worth masking: anything but `null`, empty text, an empty list or an empty object. */
function holdsSecret(value: unknown): boolean {
  if (value === null || value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  return !estDict(value) || Object.keys(value).length > 0;
}

/** Copy where every non-empty secret, whatever its form, is `MASQUE_SECRET`: at each secret path and, below a list or in a list item written alone, at each secret-named key (only what changes is copied: floats and big integers stay intact). */
export function masquerSecrets(cfg: Dict): [Dict, boolean] {
  let sortie = cfg;
  for (const chemin of SECRETS_MASQUES) {
    const [trouve, valeur] = dig(sortie, chemin);
    if (trouve && holdsSecret(valeur)) sortie = avecValeur(sortie, chemin, MASQUE_SECRET);
  }
  let shown = maskKeysInLists(sortie, false);
  for (const path of ITEM_LIST_PATHS) {
    const [found, item] = dig(shown, path);
    const masked = found && estDict(item) ? maskKeysInLists(item, true) : item;
    if (masked !== item) shown = avecValeur(shown, path, masked);
  }
  return [shown, shown !== cfg];
}

/** `value` with every secret-named key below a list masked; the same value when nothing is. */
function maskInLists(value: unknown, inList: boolean): unknown {
  if (Array.isArray(value)) {
    const items = value.map((x) => maskInLists(x, true));
    return items.some((x, i) => x !== value[i]) ? items : value;
  }
  return estDict(value) ? maskKeysInLists(value, inList) : value;
}

function maskKeysInLists(d: Dict, inList: boolean): Dict {
  let copy: Dict | null = null;
  for (const [key, x] of Object.entries(d)) {
    const shown =
      inList && isSecretKeyName(key) ? (holdsSecret(x) ? MASQUE_SECRET : x) : maskInLists(x, inList);
    if (shown === x) continue;
    copy ??= copieDict(d);
    poserCle(copy, key, shown);
  }
  return copy ?? d;
}

/** A place the console masks: a secret path, or a secret-named key inside a list. */
const isMaskedPlace = (path: readonly string[], inList: boolean): boolean =>
  estSecretMasque(path) || (inList && isSecretKeyName(path.at(-1) ?? ""));

/** Each mask of a saved file at a masked place takes its stored value from `disk`; returns the paths of the masks that have none, left in place. */
export function restoreMasks(incoming: Dict, disk: unknown): string[][] {
  const unmatched: string[][] = [];
  restoreIn(incoming, disk, [], false, unmatched);
  return unmatched;
}

/** Value a change writes at `path`, its masks at masked places taking their stored value from `disk`, and the paths of the masks that have none. */
export function restoreChangeMasks(
  value: unknown,
  disk: Dict,
  path: readonly string[],
): [unknown, string[][]] {
  const p = [...path];
  const inList = p.some(
    (_, n) => n > 0 && (isItemListPath(p.slice(0, n)) || Array.isArray(dig(disk, p.slice(0, n))[1])),
  );
  const [found, stored] = dig(disk, p);
  const unmatched: string[][] = [];
  if (!isMaskedPlace(p, inList)) restoreIn(value, found ? stored : undefined, p, inList, unmatched);
  else if (value === MASQUE_SECRET) {
    if (found && holdsSecret(stored)) return [stored, unmatched];
    unmatched.push(p);
  }
  return [value, unmatched];
}

function restoreIn(
  incoming: unknown,
  disk: unknown,
  path: string[],
  inList: boolean,
  unmatched: string[][],
): void {
  if (Array.isArray(incoming)) restoreItems(incoming, disk, path, false, unmatched);
  else if (!estDict(incoming)) return;
  else if (isItemListPath(path)) restoreItems([incoming], disk, path, true, unmatched);
  else restoreKeys(incoming, disk, path, inList || Array.isArray(disk), unmatched);
}

/** Items of a list, or one item written alone, each matched with its stored counterpart. */
function restoreItems(
  items: readonly unknown[],
  disk: unknown,
  path: string[],
  alone: boolean,
  unmatched: string[][],
): void {
  const stored = Array.isArray(disk) ? disk : estDict(disk) && isItemListPath(path) ? [disk] : [];
  items.forEach((item, i) => {
    const at = alone ? path : [...path, String(i)];
    const match = counterpart(items, i, stored);
    if (estDict(item)) restoreKeys(item, match, at, true, unmatched);
    else restoreIn(item, match, at, true, unmatched);
  });
}

function restoreKeys(
  incoming: Dict,
  disk: unknown,
  path: string[],
  inList: boolean,
  unmatched: string[][],
): void {
  const on = estDict(disk) ? disk : null;
  for (const [key, x] of Object.entries(incoming)) {
    const at = [...path, key];
    const stored = on !== null && Object.hasOwn(on, key) ? on[key] : undefined;
    if (!isMaskedPlace(at, inList)) restoreIn(x, stored, at, inList, unmatched);
    else if (x === MASQUE_SECRET) {
      if (stored !== undefined && holdsSecret(stored)) poserCle(incoming, key, stored);
      else unmatched.push(at);
    }
  }
}

/** True when a path goes through a list on `disk` that holds a secret (a change there would replace the list). */
export function isThroughSecretList(disk: Dict, parts: readonly string[]): boolean {
  return parts.some((_, n) => {
    const [found, value] = dig(disk, parts.slice(0, n));
    return n > 0 && found && Array.isArray(value) && maskInLists(value, true) !== value;
  });
}

/** True when the mask stands as a value anywhere in `value`. */
export function carriesMask(value: unknown): boolean {
  if (value === MASQUE_SECRET) return true;
  if (Array.isArray(value)) return value.some(carriesMask);
  return estDict(value) && Object.values(value).some(carriesMask);
}

/** Stored item a list item stands for: the one of the same `name` when that name is unique in both lists, else the one at the same place when both lists have the same length and it shows the same. */
function counterpart(items: readonly unknown[], i: number, stored: readonly unknown[]): unknown {
  const item = items[i];
  const name = estDict(item) && Object.hasOwn(item, "name") ? item["name"] : null;
  if (typeof name === "string" && name !== "") {
    const named = (x: unknown): boolean => estDict(x) && Object.hasOwn(x, "name") && x["name"] === name;
    const onDisk = stored.filter(named);
    if (onDisk.length === 1 && items.filter(named).length === 1) return onDisk[0];
  }
  const same = stored[i];
  return items.length === stored.length && sameValue(maskInLists(item, true), maskInLists(same, true))
    ? same
    : undefined;
}

function avecValeur(d: Dict, chemin: readonly string[], valeur: unknown): Dict {
  const [tete = "", ...reste] = chemin;
  const copie: Dict = { ...d };
  poserCle(copie, tete, reste.length ? avecValeur(copie[tete] as Dict, reste, valeur) : valeur);
  return copie;
}

/** Clés de la plateforme, posées par l'installation (un compte par service : remises par systemd) : jamais choisies par la console. */
export const CHEMINS_GERES_INSTALLATION: readonly (readonly string[])[] = [
  "app.session_secret",
  "app.encryption_key",
  "rag.service_token",
  "rag.qdrant_api_key",
  "agent_memory.qdrant_api_key",
].map((c) => c.split("."));

/** Clés de l'installation que `entrant` pose ou change par rapport à `disque` ; un masque, une valeur vide ou un retrait passent. */
export function cheminsGeresChanges(entrant: Dict, disque: Dict): string[] {
  return CHEMINS_GERES_INSTALLATION.filter((c) => {
    const [trouve, valeur] = dig(entrant, c);
    if (!trouve || valeur === MASQUE_SECRET || valeur === "") return false;
    const [surDisque, ancienne] = dig(disque, c);
    return !surDisque || !sameValue(valeur, ancienne);
  }).map((c) => c.join("."));
}

/** A path strictly above a masked secret or an installation-managed key: a change there would replace them with their section. */
export function isAboveProtectedKey(parts: readonly string[]): boolean {
  return [...SECRETS_MASQUES, ...CHEMINS_GERES_INSTALLATION].some(
    (p) => p.length > parts.length && parts.every((x, i) => x === p[i]),
  );
}

/** Refusal of a change to whole sections that hold such keys (text for the administrator). */
export const wholeSectionRefusal = (paths: readonly string[]): string =>
  `Section entière refusée : ${paths.join(", ")}. Modifiez les réglages un par un.`;

/** Refus de la console pour ces clés (texte pour l'administrateur). */
export const refusGereInstallation = (chemins: readonly string[]): string =>
  `Géré par l'installation, pas par la console : ${chemins.join(", ")}.`;

/** Refusal of a change to an item of a list that holds a secret (text for the administrator). */
export const listItemRefusal = (paths: readonly string[]): string =>
  `Élément de liste refusé : ${paths.join(", ")}. Modifiez la liste entière.`;

/** Refusal of masked values that match no stored value (text for the administrator). */
export const unmatchedMaskRefusal = (paths: readonly string[]): string =>
  `Secret masqué sans valeur enregistrée correspondante, à saisir de nouveau : ${paths.join(", ")}.`;

/** Chemin d'un secret masqué ? */
export function estSecretMasque(parties: readonly string[]): boolean {
  return SECRETS_MASQUES.some((c) => c.length === parties.length && c.every((p, i) => p === parties[i]));
}

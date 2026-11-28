// SPDX-License-Identifier: MIT
/** apps/core/src/admin/config.ts — propriété des sections de config.json et écritures champ par champ de la console (admin/config.py). */
import { egalPy, estDict, FlottantPy, poserCle, pyJsonDumps } from "@elpis/common";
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

/** A secret key and its colon in the text of a `config.json` that is not valid JSON. */
const SECRET_KEY_TEXT = new RegExp(
  `"(?:${[...new Set(SECRETS_MASQUES.map((c) => c.at(-1)))].join("|")})"\\s*:\\s*`,
  "gu",
);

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

/** Text of a `config.json` that is not valid JSON, with the non-empty value of every secret key masked, whatever its form. */
export function masquerSecretsTexte(contenu: string): string {
  let out = "";
  let from = 0;
  for (const m of contenu.matchAll(SECRET_KEY_TEXT)) {
    const start = m.index + m[0].length;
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

/** Copy where every non-empty secret, whatever its form, is `MASQUE_SECRET` (only its path is copied: floats and big integers stay intact). */
export function masquerSecrets(cfg: Dict): [Dict, boolean] {
  let sortie = cfg;
  for (const chemin of SECRETS_MASQUES) {
    const [trouve, valeur] = dig(sortie, chemin);
    if (trouve && holdsSecret(valeur)) sortie = avecValeur(sortie, chemin, MASQUE_SECRET);
  }
  return [sortie, sortie !== cfg];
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

/** Refus de la console pour ces clés (texte pour l'administrateur). */
export const refusGereInstallation = (chemins: readonly string[]): string =>
  `Géré par l'installation, pas par la console : ${chemins.join(", ")}.`;

/** Chemin d'un secret masqué ? */
export function estSecretMasque(parties: readonly string[]): boolean {
  return SECRETS_MASQUES.some((c) => c.length === parties.length && c.every((p, i) => p === parties[i]));
}

/** Secret revenu masqué de la console : la valeur du disque est gardée (supprimé si le disque n'en a pas). */
export function restaurerSecretsMasques(entrant: Dict, disque: Dict): void {
  for (const chemin of SECRETS_MASQUES) {
    const [trouve, valeur] = dig(entrant, chemin);
    if (!trouve || valeur !== MASQUE_SECRET) continue;
    const [surDisque, ancienne] = dig(disque, chemin);
    if (surDisque) plant(entrant, chemin, ancienne);
    else removePath(entrant, chemin);
  }
}

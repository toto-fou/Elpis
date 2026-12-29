// SPDX-License-Identifier: MIT
/** apps/core/src/secrets/stockage.ts — table `vault_secrets` : création, modification (« vide = inchangé »), rotation, vérification, suppression et liste, valeur chiffrée jamais relue par l'API et liée aux colonnes qui décident de son usage ; chaque écriture au journal de sécurité, sans valeur. */
import { nowSeconds, warnThrottled } from "@elpis/common";
import { POLITIQUE_SECRET_DEFAUT, SECRETS_PAR_PROPRIETAIRE_MAX } from "@elpis/contracts";
import type { EtatSecret, GenreSecret, PolitiqueSecret, PorteeSecret, Secret } from "@elpis/contracts";
import { apresValidation, ErreurIntegrite, NOM_CLE_IMAGES, tableColumns } from "@elpis/db";
import type { Base, Executeur, Valeur } from "@elpis/db";
import {
  auditEvent,
  chargerCleCoffre,
  chiffrerSecret,
  cleCoffre,
  dechiffrerSecret,
  kidCoffre,
  kidDe,
} from "@elpis/security";
import type { CleCoffre, AuditOutcome } from "@elpis/security";

import { ErreurSecret, refusDeCle } from "./erreurs";
import {
  secretAad,
  widensScope,
  isSecretKind,
  requireApplicablePolicy,
  mergePolicy,
  readPolicy,
  isReservedAuthName,
  normalizeScope,
  parseJsonObject,
  validateUsername,
  validateMeta,
  validateName,
  validateValue,
} from "./scope";
import type { BoundColumns } from "./scope";

/** Propriétaire d'un secret : un compte, ou `null` pour un secret d'instance (connecteurs partagés, moteur d'images). */
export type Proprietaire = number | null;

/** Qui agit, pour le journal de sécurité (compte de la session, de l'enveloppe signée, ou `null` pour la ligne de commande). */
export interface Acteur {
  userId: number | null;
  username: string | null;
  ip?: string | null;
}

export interface LigneSecret {
  id: number;
  user_id: number | null;
  kind: string;
  name: string;
  scope_json: string;
  username: string | null;
  secret_enc: string;
  kid: string;
  version: number;
  state: string;
  policy_json: string;
  meta_json: string;
  created_at: number;
  updated_at: number;
  rotated_at: number | null;
  last_used_at: number | null;
  use_count: number;
}

export const COLONNES_SECRET =
  "id, user_id, kind, name, scope_json, username, secret_enc, kid, version, state, policy_json, meta_json, created_at, updated_at, rotated_at, last_used_at, use_count";

/** Clause SQL du propriétaire. */
function clauseProprietaire(p: Proprietaire): { sql: string; params: Valeur[] } {
  return p === null ? { sql: "user_id IS NULL", params: [] } : { sql: "user_id = ?", params: [p] };
}

/** Une ligne au journal de sécurité ; jamais de valeur ni de chiffré dans `details`. */
export function journaliser(
  acteur: Acteur,
  action: string,
  details: Record<string, unknown>,
  outcome?: AuditOutcome,
): void {
  auditEvent({
    userId: acteur.userId,
    username: acteur.username,
    action,
    details,
    ip: acteur.ip ?? null,
    ...(outcome ? { outcome } : {}),
  });
}

/** Changement d'un secret au journal de sécurité, écrit une fois la transaction englobante validée ; annulée, rien n'est écrit. */
function journaliserChangement(
  base: Base,
  acteur: Acteur,
  action: string,
  details: Record<string, unknown>,
): void {
  apresValidation(base, () => journaliser(acteur, action, details));
}

/** `kid` de la clé courante, `null` sans clé ou si elle est illisible (la liste reste lisible). */
function kidCourant(): string | null {
  try {
    return kidCoffre();
  } catch (e) {
    warnThrottled("[vault] current key id unreadable", e);
    return null;
  }
}

const nombreOuNul = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

function genreDe(l: LigneSecret): GenreSecret {
  if (!isSecretKind(l.kind)) throw new ErreurSecret(409, "secret_request_invalid", "Unknown secret kind.");
  return l.kind;
}

/** Portée enregistrée relue selon le genre ; illisible : `{}`. */
export function porteeDe(l: LigneSecret): PorteeSecret {
  try {
    return normalizeScope(genreDe(l), parseJsonObject(l.scope_json), {
      proprietaire: nombreOuNul(l.user_id),
      nom: l.name,
    });
  } catch (e) {
    if (!(e instanceof ErreurSecret)) throw e;
    warnThrottled("[vault] stored scope invalid, treated as empty", e);
    return {};
  }
}

/** Vue publique d'une ligne : métadonnées seules. */
export function vueSecret(l: LigneSecret, kid: string | null = kidCourant()): Secret {
  return {
    id: Number(l.id),
    name: l.name,
    kind: genreDe(l),
    owner: l.user_id === null ? "instance" : "user",
    scope: porteeDe(l),
    username: l.username ?? null,
    state: l.state === "unverified" ? "unverified" : "active",
    version: Number(l.version),
    policy: readPolicy(l.policy_json),
    meta: parseJsonObject(l.meta_json),
    key_current: kid !== null && l.kid === kid,
    use_count: Number(l.use_count ?? 0),
    last_used_at: nombreOuNul(l.last_used_at),
    created_at: Number(l.created_at),
    updated_at: Number(l.updated_at),
    rotated_at: nombreOuNul(l.rotated_at),
  };
}

export async function lireLigne(x: Executeur, p: Proprietaire, id: number): Promise<LigneSecret | null> {
  const c = clauseProprietaire(p);
  return (
    (await x.get<LigneSecret & Record<string, unknown>>(
      `SELECT ${COLONNES_SECRET} FROM vault_secrets WHERE id = ? AND ${c.sql}`,
      [id, ...c.params],
    )) ?? null
  );
}

export async function lireLigneParNom(
  x: Executeur,
  p: Proprietaire,
  nom: string,
): Promise<LigneSecret | null> {
  const c = clauseProprietaire(p);
  return (
    (await x.get<LigneSecret & Record<string, unknown>>(
      `SELECT ${COLONNES_SECRET} FROM vault_secrets WHERE name = ? AND ${c.sql}`,
      [nom, ...c.params],
    )) ?? null
  );
}

/** Lignes d'un propriétaire, par nom ; les genres inconnus de cette version sont omis. */
export async function lignesDe(x: Executeur, p: Proprietaire, genre?: GenreSecret): Promise<LigneSecret[]> {
  const c = clauseProprietaire(p);
  const lignes = await x.all<LigneSecret & Record<string, unknown>>(
    `SELECT ${COLONNES_SECRET} FROM vault_secrets WHERE ${c.sql}${genre ? " AND kind = ?" : ""} ORDER BY name`,
    genre ? [...c.params, genre] : c.params,
  );
  return lignes.filter((l) => isSecretKind(l.kind));
}

/** `listerSecrets` : métadonnées des secrets d'un compte (ou de l'instance), sans valeur ni chiffré. */
export async function listerSecrets(x: Executeur, p: Proprietaire): Promise<Secret[]> {
  const kid = kidCourant();
  return (await lignesDe(x, p)).map((l) => vueSecret(l, kid));
}

function introuvable(): ErreurSecret {
  return new ErreurSecret(404, "secret_unknown", "Secret not found.");
}

/** Secret d'instance d'un fournisseur d'identité : invisible des routes ordinaires du coffre. */
function estSecretAuth(l: Pick<LigneSecret, "user_id" | "name">): boolean {
  return l.user_id === null && isReservedAuthName(l.name);
}

function nomPris(nom: string): ErreurSecret {
  return new ErreurSecret(
    409,
    "secret_name_taken",
    nom ? `A secret named '${nom}' already exists.` : "This secret name is already taken.",
  );
}

const proprio = (p: Proprietaire): "user" | "instance" => (p === null ? "instance" : "user");

/** AAD d'une ligne telle qu'enregistrée : propriétaire, genre, nom et colonnes liées. */
export function aadLigne(l: LigneSecret): string {
  return secretAad(l.user_id, genreDe(l), l.name, l);
}

/** Colonne des secrets de webhook des routines posée (absente entre la mise à jour du code et le redémarrage qui pose le schéma) ; lue sans requête en échec, qui romprait une transaction PostgreSQL. */
export async function colonneWebhooks(x: Executeur): Promise<boolean> {
  return (await tableColumns(x, "editor_routines")).includes("webhook_secret_enc");
}

/** Chiffrés posés par la clé du coffre : secrets du coffre et secrets de webhook des routines. */
export async function chiffresExistants(x: Executeur): Promise<number> {
  const n = await x.get<{ n: number }>("SELECT COUNT(*) AS n FROM vault_secrets");
  const w = (await colonneWebhooks(x))
    ? await x.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM editor_routines WHERE webhook_secret_enc IS NOT NULL",
      )
    : undefined;
  return Number(n?.n ?? 0) + Number(w?.n ?? 0);
}

/** Clé pour chiffrer : la courante ; à défaut, la clé de repli n'est posée que sur un coffre vide (secrets de webhook des routines compris), sinon ses secrets resteraient illisibles (refus 503). */
export async function cleDeChiffrement(x: Executeur): Promise<CleCoffre> {
  try {
    const cle = cleCoffre();
    if (cle !== null) return cle;
    if ((await chiffresExistants(x)) > 0)
      throw new ErreurSecret(
        503,
        "secret_key_unavailable",
        "The vault key is missing while secrets exist: restore /etc/elpis/vault.key, " +
          "or run sudo ./elpis vault setup and enter the secrets again.",
      );
    return chargerCleCoffre();
  } catch (e) {
    throw refusDeCle(e) ?? e;
  }
}

/** Chiffrement d'une valeur liée à son propriétaire, son genre, son nom et ses colonnes liées. */
function chiffrer(
  valeur: string,
  cle: CleCoffre,
  p: Proprietaire,
  genre: GenreSecret,
  nom: string,
  liees: BoundColumns,
): string {
  try {
    return chiffrerSecret(valeur, secretAad(p, genre, nom, liees), cle);
  } catch (e) {
    throw refusDeCle(e, nom) ?? e;
  }
}

/** Valeur claire d'une ligne (rechiffrement, résolution) ; une colonne liée changée hors du module, un autre chiffré ou une autre clé : refus `secret_undecryptable` ; sans clé : `secret_key_unavailable`. */
export function dechiffrerLigne(l: LigneSecret): string {
  try {
    return dechiffrerSecret(l.secret_enc, aadLigne(l));
  } catch (e) {
    throw refusDeCle(e, l.name) ?? e;
  }
}

export interface DonneesSecret {
  name: unknown;
  kind: unknown;
  scope?: unknown;
  username?: unknown;
  value: unknown;
  policy?: Partial<PolitiqueSecret> | undefined;
  meta?: unknown;
  /** `unverified` pour un secret importé (reprise des anciens identifiants). */
  state?: EtatSecret;
}

async function exigerNomLibre(x: Executeur, p: Proprietaire, nom: string, saufId?: number): Promise<void> {
  const c = clauseProprietaire(p);
  const pris = await x.get(
    `SELECT id FROM vault_secrets WHERE name = ? AND ${c.sql}${saufId === undefined ? "" : " AND id <> ?"}`,
    saufId === undefined ? [nom, ...c.params] : [nom, ...c.params, saufId],
  );
  if (pris) throw nomPris(nom);
}

/** Violation d'unicité (SQLite ou PostgreSQL 23505). */
function estDoublon(e: unknown): boolean {
  if (!(e instanceof ErreurIntegrite)) return false;
  return (
    e.sqlstate === "23505" || (e.cause as { code?: unknown } | undefined)?.code === "SQLITE_CONSTRAINT_UNIQUE"
  );
}

/** Écriture en base ; un nom pris entre-temps (index unique) devient `secret_name_taken`. */
async function ecrire<T>(base: Base, nom: string, f: (x: Executeur) => Promise<T>): Promise<T> {
  try {
    return await base.ecriture(f);
  } catch (e) {
    if (estDoublon(e)) throw nomPris(nom);
    throw e;
  }
}

/** `creerSecret` : nom libre, portée normalisée, politique complétée par les défauts, valeur chiffrée (clé de repli posée seulement sur un coffre vide) ; 200 secrets au plus par propriétaire. */
export async function creerSecret(
  base: Base,
  p: Proprietaire,
  d: DonneesSecret,
  acteur: Acteur,
): Promise<Secret> {
  if (!isSecretKind(d.kind)) throw new ErreurSecret(422, "secret_request_invalid", "Invalid secret kind.");
  const genre = d.kind;
  const nom = validateName(d.name);
  const portee = normalizeScope(genre, d.scope, { proprietaire: p, nom });
  const identifiant = validateUsername(d.username);
  const valeur = validateValue(d.value);
  requireApplicablePolicy(d.policy);
  const politique = mergePolicy(POLITIQUE_SECRET_DEFAUT, d.policy);
  const meta = validateMeta(d.meta);
  const etat: EtatSecret = d.state === "unverified" ? "unverified" : "active";
  const liees: BoundColumns = {
    scope_json: JSON.stringify(portee),
    policy_json: JSON.stringify(politique),
    state: etat,
    version: 1,
    username: identifiant,
  };
  const t = nowSeconds();
  const ligne = await ecrire(base, nom, async (x) => {
    const c = clauseProprietaire(p);
    const n = await x.get<{ n: number }>(`SELECT COUNT(*) AS n FROM vault_secrets WHERE ${c.sql}`, c.params);
    if (Number(n?.n ?? 0) >= SECRETS_PAR_PROPRIETAIRE_MAX)
      throw new ErreurSecret(409, "secret_limit", `${SECRETS_PAR_PROPRIETAIRE_MAX} secrets at most.`);
    await exigerNomLibre(x, p, nom);
    const enc = chiffrer(valeur, await cleDeChiffrement(x), p, genre, nom, liees);
    const id = await x.insertId(
      "INSERT INTO vault_secrets (user_id, kind, name, scope_json, username, secret_enc, kid, version, state, " +
        "policy_json, meta_json, created_at, updated_at, use_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)",
      [
        p,
        genre,
        nom,
        liees.scope_json,
        identifiant,
        enc,
        kidDe(enc) ?? "",
        liees.version,
        etat,
        liees.policy_json,
        JSON.stringify(meta),
        t,
        t,
      ],
    );
    return (await lireLigne(x, p, id)) as LigneSecret;
  });
  journaliserChangement(base, acteur, "vault.secret.created", {
    secret_id: Number(ligne.id),
    name: nom,
    kind: genre,
    owner: proprio(p),
    scope: portee,
    state: etat,
  });
  return vueSecret(ligne);
}

export interface ModifSecret {
  name?: unknown;
  scope?: unknown;
  username?: unknown;
  /** Absente ou vide : inchangée. */
  value?: unknown;
  policy?: Partial<PolitiqueSecret> | undefined;
  meta?: unknown;
}

/** `modifierSecret` : champs absents inchangés, valeur vide inchangée ; élargir la portée ou passer en TLS non vérifié exige la valeur ; une colonne liée changée (nom, portée, politique, identifiant) rechiffre ; une nouvelle valeur fait passer `version` à n+1. */
export async function modifierSecret(
  base: Base,
  p: Proprietaire,
  id: number,
  m: ModifSecret,
  acteur: Acteur,
  o: OptionsRoute = {},
): Promise<Secret> {
  const nom = m.name === undefined ? null : validateName(m.name);
  const identifiant = m.username === undefined ? undefined : validateUsername(m.username);
  const valeur = m.value === undefined || m.value === "" ? null : validateValue(m.value);
  const meta = m.meta === undefined ? null : validateMeta(m.meta);
  requireApplicablePolicy(m.policy);
  const t = nowSeconds();
  const r = await ecrire(base, nom ?? "", async (x) => {
    const l = await lireLigne(x, p, id);
    if (l === null) throw introuvable();
    if (o.refuserGeres && l.kind === "mcp" && valeur !== null)
      throw new ErreurSecret(
        409,
        "secret_managed",
        `${gereParConnecteur(l) ?? ""} A new value would replace them with a single value.`.trim(),
      );
    const genre = genreDe(l);
    const portee =
      m.scope === undefined
        ? porteeDe(l)
        : normalizeScope(genre, m.scope, { proprietaire: p, nom: nom ?? l.name });
    const avant = readPolicy(l.policy_json);
    const politique = mergePolicy(avant, m.policy);
    const insecure = politique.tls === "insecure" && avant.tls !== "insecure";
    if (valeur === null && (widensScope(genre, porteeDe(l), portee) || insecure))
      throw new ErreurSecret(
        422,
        "secret_value_required",
        "Widening the scope or allowing insecure TLS requires re-entering the secret value.",
      );
    const nouveauNom = nom ?? l.name;
    if (nouveauNom !== l.name) await exigerNomLibre(x, p, nouveauNom, id);
    const liees: BoundColumns = {
      scope_json:
        JSON.stringify(portee) === JSON.stringify(porteeDe(l)) ? l.scope_json : JSON.stringify(portee),
      policy_json:
        JSON.stringify(politique) === JSON.stringify(avant) ? l.policy_json : JSON.stringify(politique),
      state: l.state,
      version: Number(l.version) + (valeur === null ? 0 : 1),
      username: identifiant === undefined ? (l.username ?? null) : identifiant,
    };
    const champs: string[] = [];
    const sets: string[] = [];
    const params: Valeur[] = [];
    const poser = (champ: string, colonne: string, v: Valeur): void => {
      champs.push(champ);
      sets.push(`${colonne} = ?`);
      params.push(v);
    };
    if (nouveauNom !== l.name) poser("name", "name", nouveauNom);
    if (liees.scope_json !== l.scope_json) poser("scope", "scope_json", liees.scope_json);
    if (liees.username !== (l.username ?? null)) poser("username", "username", liees.username);
    if (liees.policy_json !== l.policy_json) poser("policy", "policy_json", liees.policy_json);
    if (meta !== null && JSON.stringify(meta) !== JSON.stringify(parseJsonObject(l.meta_json)))
      poser("meta", "meta_json", JSON.stringify(meta));
    if (valeur !== null) {
      champs.push("value");
      sets.push("version = ?", "rotated_at = ?");
      params.push(liees.version, t);
    }
    if (champs.some((c) => c !== "meta")) {
      const enc = chiffrer(
        valeur ?? dechiffrerLigne(l),
        await cleDeChiffrement(x),
        p,
        genre,
        nouveauNom,
        liees,
      );
      sets.push("secret_enc = ?", "kid = ?");
      params.push(enc, kidDe(enc) ?? "");
    }
    if (champs.length === 0) return { ligne: l, champs };
    await x.run(`UPDATE vault_secrets SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`, [
      ...params,
      t,
      id,
    ]);
    return { ligne: (await lireLigne(x, p, id)) as LigneSecret, champs };
  });
  if (r.champs.length > 0)
    journaliserChangement(base, acteur, "vault.secret.updated", {
      secret_id: id,
      name: r.ligne.name,
      kind: r.ligne.kind,
      owner: proprio(p),
      fields: r.champs,
      version: Number(r.ligne.version),
      ...(r.champs.includes("scope") ? { scope: porteeDe(r.ligne) } : {}),
      ...(r.champs.includes("policy") ? { tls: readPolicy(r.ligne.policy_json).tls } : {}),
    });
  return vueSecret(r.ligne);
}

/** Secret of kind `token` held by the instance: created, or given a new value and scope, in one write transaction; a name held by another kind is refused and nothing is touched. */
export async function storeInstanceToken(
  base: Base,
  s: { name: string; scope: unknown; value: string; policy: PolitiqueSecret },
  acteur: Acteur,
): Promise<void> {
  await base.ecriture(async () => {
    const l = await lireLigneParNom(base, null, s.name);
    if (l !== null && l.kind !== "token")
      throw new ErreurSecret(
        409,
        "secret_name_taken",
        `The instance secret '${s.name}' already exists with another kind.`,
      );
    if (l !== null)
      await modifierSecret(base, null, Number(l.id), { value: s.value, scope: s.scope }, acteur);
    else await creerSecret(base, null, { ...s, kind: "token" }, acteur);
  });
}

/** Secret tenu par un connecteur (clé LLM, jeton Git, serveur MCP, clé du moteur d'images) : où le gérer, en anglais ; `null` pour un secret libre. */
function gereParConnecteur(l: Pick<LigneSecret, "kind" | "user_id" | "name">): string | null {
  if (l.kind === "llm")
    return "This secret is the key of an LLM connector: change or delete it with the connector (Settings › AI models; Administration › Models and services for a shared connector).";
  if (l.kind === "git")
    return "This secret is the token of a Git account: change or delete it with the account (Settings › Secrets › Git accounts).";
  if (l.kind === "mcp")
    return "This secret holds the credentials of an MCP server: change or delete them with the server (MCP servers; Administration › Models and services › MCP for a shared server).";
  if (l.kind === "token" && l.user_id === null && l.name === NOM_CLE_IMAGES)
    return "This secret is the image engine key: change or delete it in Administration › Models and services › Images.";
  return null;
}

/** Options of the vault routes: a secret held by a connector is not deleted there, and an MCP server's secret takes no new value there (rotation or update); the connector keeps its own paths. */
interface OptionsRoute {
  readonly refuserGeres?: boolean;
}

/** `rotation` : nouvelle valeur, `version` à n+1, `rotated_at` posé ; depuis les routes, un secret MCP (JSON du serveur) est refusé (`secret_managed`). */
export async function rotation(
  base: Base,
  p: Proprietaire,
  id: number,
  valeur: unknown,
  acteur: Acteur,
  o: OptionsRoute = {},
): Promise<Secret> {
  const v = validateValue(valeur);
  const t = nowSeconds();
  const ligne = await base.ecriture(async (x) => {
    const l = await lireLigne(x, p, id);
    if (l === null || (o.refuserGeres && estSecretAuth(l))) throw introuvable();
    if (o.refuserGeres && l.kind === "mcp")
      throw new ErreurSecret(
        409,
        "secret_managed",
        `${gereParConnecteur(l) ?? ""} A rotation would replace them with a single value.`.trim(),
      );
    const version = Number(l.version) + 1;
    const enc = chiffrer(v, await cleDeChiffrement(x), p, genreDe(l), l.name, { ...l, version });
    await x.run(
      "UPDATE vault_secrets SET secret_enc = ?, kid = ?, version = ?, rotated_at = ?, updated_at = ? WHERE id = ?",
      [enc, kidDe(enc) ?? "", version, t, t, id],
    );
    return (await lireLigne(x, p, id)) as LigneSecret;
  });
  journaliserChangement(base, acteur, "vault.secret.rotated", {
    secret_id: id,
    name: ligne.name,
    kind: ligne.kind,
    owner: proprio(p),
    version: Number(ligne.version),
  });
  return vueSecret(ligne);
}

/** `verifierSecret` : un secret importé (`unverified`) devient utilisable (`active`), rechiffré pour son nouvel état ; déjà actif, rien ne change ; illisible : `secret_undecryptable` (le tourner). */
export async function verifierSecret(
  base: Base,
  p: Proprietaire,
  id: number,
  acteur: Acteur,
): Promise<Secret> {
  const r = await base.ecriture(async (x) => {
    const l = await lireLigne(x, p, id);
    if (l === null) throw introuvable();
    if (l.state === "active") return { ligne: l, change: false };
    const clair = dechiffrerLigne(l);
    const enc = chiffrer(clair, await cleDeChiffrement(x), p, genreDe(l), l.name, { ...l, state: "active" });
    await x.run(
      "UPDATE vault_secrets SET state = 'active', secret_enc = ?, kid = ?, updated_at = ? WHERE id = ?",
      [enc, kidDe(enc) ?? "", nowSeconds(), id],
    );
    return { ligne: (await lireLigne(x, p, id)) as LigneSecret, change: true };
  });
  if (r.change)
    journaliserChangement(base, acteur, "vault.secret.verified", {
      secret_id: id,
      name: r.ligne.name,
      kind: r.ligne.kind,
      owner: proprio(p),
      scope: porteeDe(r.ligne),
    });
  return vueSecret(r.ligne);
}

/** `supprimerSecret` : la ligne et son chiffré disparaissent ; depuis les routes, un secret tenu par un connecteur est refusé (`secret_managed`), le connecteur le supprime avec lui. */
export async function supprimerSecret(
  base: Base,
  p: Proprietaire,
  id: number,
  acteur: Acteur,
  o: OptionsRoute = {},
): Promise<void> {
  const l = await base.ecriture(async (x) => {
    const ligne = await lireLigne(x, p, id);
    if (ligne === null || (o.refuserGeres && estSecretAuth(ligne))) throw introuvable();
    const gere = o.refuserGeres ? gereParConnecteur(ligne) : null;
    if (gere !== null) throw new ErreurSecret(409, "secret_managed", gere);
    await x.run("DELETE FROM vault_secrets WHERE id = ?", [id]);
    return ligne;
  });
  journaliserChangement(base, acteur, "vault.secret.deleted", {
    secret_id: id,
    name: l.name,
    kind: l.kind,
    owner: proprio(p),
  });
}

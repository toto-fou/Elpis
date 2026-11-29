// SPDX-License-Identifier: MIT
/** packages/auth/src/etat-compte.ts — état d'un compte : suspendu dès que `suspended_at` est non nul et différent de 0 (valeur illisible comprise). */
import { bestEffort, journalDe } from "@elpis/common";

const ZERO_TEXTE = /^0(\.0+)?$/u;

/** Vrai si la ligne du compte porte une suspension : valeur absente, nulle ou 0 (nombre ou texte « 0 », « 0.0 ») = actif, toute autre (négative, vide, non numérique) = suspendu. */
export function compteSuspendu(ligne: { suspended_at?: unknown } | null | undefined): boolean {
  const brut = ligne?.suspended_at;
  if (brut === null || brut === undefined) return false;
  if (typeof brut === "string") return !ZERO_TEXTE.test(brut);
  return Number(brut) !== 0;
}

/** Role of an `is_admin` column: 0 for null, 1 full administrator, 2 moderator; `NaN` when the value is neither a number nor a bigint, so that it grants nothing. */
export function adminLevel(value: unknown): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === "number") return value;
  return typeof value === "bigint" ? Number(value) : Number.NaN;
}

/** True unless `must_change_pwd` is null or zero (number or bigint): any other value forces the change. */
export function mustChangePassword(value: unknown): boolean {
  return !(value === null || value === undefined || value === 0 || value === 0n);
}

const JOUR_S = 86_400;
const FRAICHEUR_MIN_JOURS = 1;
const FRAICHEUR_MAX_JOURS = 90;

/** Durée de fraîcheur validée (en jours) des fournisseurs actifs, par identifiant ; un fournisseur absent est inconnu, éteint, invalide ou tenu pour inactif. */
export type Fraicheurs = ReadonlyMap<string, number>;

/** Dépendance qui rend les fraîcheurs des fournisseurs actifs (fournie par le cœur) ; sans elle, tout compte externe est périmé. */
export interface PorteFraicheur {
  fraicheursFournisseurs?(): Promise<Fraicheurs>;
  /** Vrai quand le mode local « administrateurs seulement » est actif : les accès non interactifs d'un compte local non administrateur sont périmés. */
  localReserveAuxAdmins?(): boolean;
}

/** Colonnes et jointure qui rendent l'identité externe d'un compte (alias `u` = users) à côté de la ligne qui sert `accesPerime`. */
export const COLONNES_IDENTITE =
  "i.provider_id AS ident_provider_id, i.checked_at AS ident_checked_at, u.is_admin AS ident_is_admin";
export const JOINTURE_IDENTITE = "LEFT JOIN user_identities i ON i.user_id = u.id";

/** Fraîcheurs des fournisseurs actifs ; une panne ou l'absence de la dépendance rend une table vide (comptes externes périmés). */
export async function lireFraicheurs(dep: PorteFraicheur): Promise<Fraicheurs> {
  return (
    (await bestEffort("[auth] provider freshness read", async () => dep.fraicheursFournisseurs?.())) ??
    new Map()
  );
}

/** Mode local « administrateurs seulement » ; faux sans dépendance, vrai (restrictif) si elle échoue. */
export function localReserveDe(dep: PorteFraicheur): boolean {
  try {
    return dep.localReserveAuxAdmins?.() === true;
  } catch (e) {
    journalDe("auth").error(
      `local admin-only mode read failed, restricting local accounts: ${e instanceof Error ? e.name : "error"}`,
    );
    return true;
  }
}

/** Vrai si un accès sans session interactive est refusé faute de vérification récente : compte externe dont l'identité n'a pas été vue depuis la fraîcheur de son fournisseur (fournisseur inconnu, éteint ou inactif : périmé tout de suite) ; un compte local n'est concerné que s'il n'est pas administrateur en mode local réservé aux administrateurs. */
export function accesPerime(
  ligne:
    { ident_provider_id?: unknown; ident_checked_at?: unknown; ident_is_admin?: unknown } | null | undefined,
  fraicheurs: Fraicheurs,
  maintenant: number,
  localReserve = false,
): boolean {
  if (ligne === null || ligne === undefined) return false;
  const id = ligne.ident_provider_id;
  if (id === null || id === undefined) return localReserve && adminLevel(ligne.ident_is_admin) !== 1;
  const jours = typeof id === "string" ? fraicheurs.get(id) : undefined;
  if (jours === undefined || !(jours >= FRAICHEUR_MIN_JOURS && jours <= FRAICHEUR_MAX_JOURS)) return true;
  const brut = ligne.ident_checked_at;
  const vu = typeof brut === "number" ? brut : typeof brut === "bigint" ? Number(brut) : Number.NaN;
  return !Number.isFinite(vu) || vu <= 0 || maintenant - vu > jours * JOUR_S;
}

/** `accesPerime` avec les fraîcheurs et le mode local lus auprès de la dépendance (fraîcheurs lues pour un compte externe seulement). */
export async function accesPerimeDe(
  dep: PorteFraicheur,
  ligne:
    { ident_provider_id?: unknown; ident_checked_at?: unknown; ident_is_admin?: unknown } | null | undefined,
  maintenant: number,
): Promise<boolean> {
  const externe = ligne?.ident_provider_id !== null && ligne?.ident_provider_id !== undefined;
  return accesPerime(ligne, externe ? await lireFraicheurs(dep) : new Map(), maintenant, localReserveDe(dep));
}

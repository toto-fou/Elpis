// SPDX-License-Identifier: MIT
/** packages/auth/src/comptes.ts — accounts (all but the complete deletion) and the groups of an account. */
import { groupConcat } from "@elpis/db";
import type { Base, Executeur } from "@elpis/db";
import { completerCoutRefus, hachageAJour, hashPassword, tokenHex, verifyPassword } from "@elpis/security";

import { writeUserGroups } from "./groupes";
import type { LigneUtilisateur } from "./session";
import { reglagesDepuis, storedSettingsFromText } from "./stored-settings-schema";
import type { StoredSettings } from "./stored-settings-schema";

const NOM_CANONIQUE = /^[A-Za-z0-9_-]+$/u;
/** Names that collide with an internal folder of the sandboxes or with a fallback: `_snapshots`, `guest`, `user_<n>`. */
const NOM_RESERVE = /^(?:_snapshots|guest|user_[0-9]+)$/iu;

export class ErreurNomUtilisateur extends Error {
  override name = "ErreurNomUtilisateur";
}

/** Password hash of an account without a local password: no input produces it. */
export const MARQUEUR_SANS_MOT_DE_PASSE = "!";

/** Refusal to set a password on an account without a local password. */
export class ErreurSansMotDePasseLocal extends Error {
  override name = "ErreurSansMotDePasseLocal";
}

/** True if the account signs in with a local password (hash other than the marker). */
export function aMotDePasseLocal(ligne: Record<string, unknown> | null | undefined): boolean {
  return String(ligne?.pass_hash ?? "") !== MARQUEUR_SANS_MOT_DE_PASSE;
}

/** True if a session's sign-in method is still the account's: local password for `password` (or no method), identity from THIS provider for `oidc:<id>`. */
export function methodeDuCompte(auth: unknown, ligne: Record<string, unknown> | null | undefined): boolean {
  if (typeof auth === "string" && /^oidc:/u.test(auth))
    return ligne?.ident_provider_id === auth.slice(auth.indexOf(":") + 1);
  if (auth === undefined || auth === null || auth === "password") return aMotDePasseLocal(ligne);
  return false;
}

export type CompteResume = {
  id: number;
  username: string;
  is_admin: number | null;
  created_at: number;
  avatar: string | null;
};

export type CompteLite = {
  id: number;
  username: string;
  groups: string;
  /** External identifier of the linked account; absent for a local account. */
  ext_username?: string | null;
  /** Label of the linked account's provider, `null` if it is gone; absent for a local account. */
  provider_label?: string | null;
};

/** Raw query row: the provider is returned only as its label. */
type LigneLite = {
  id: number;
  username: string;
  groups: string | null;
  ext_username: string | null;
  provider_id: string | null;
};

export type Groupe = {
  id: number;
  name: string;
  description: string | null;
};

export async function getUser(x: Executeur, username: string): Promise<LigneUtilisateur | undefined> {
  return x.get<LigneUtilisateur>("SELECT * FROM users WHERE username=?", [username]);
}

export async function getAllUsers(x: Executeur): Promise<CompteResume[]> {
  return x.all<CompteResume>(
    "SELECT id, username, is_admin, created_at, avatar FROM users ORDER BY username ASC",
  );
}

export async function getUsernameById(x: Executeur, uid: number): Promise<string | null> {
  const r = await x.get<{ username: string }>("SELECT username FROM users WHERE id=?", [uid]);
  return r ? r.username : null;
}

/** `_canon_username`: the name as the sandbox and memory folders keep it. */
export function nomCanonique(username: string | null | undefined): string {
  return (username || "").replace(/[^A-Za-z0-9_-]/gu, "");
}

/** `validate_username`: canonical charset, and no existing account with the same canonical form (shared folder). */
export async function validerNomUtilisateur(x: Executeur, username: string): Promise<void> {
  if (!username || !username.trim()) throw new ErreurNomUtilisateur("empty username");
  if (!NOM_CANONIQUE.test(username)) {
    throw new ErreurNomUtilisateur(
      "invalid username: only the characters A-Z a-z 0-9 _ - are allowed (no space nor accent, they " +
        "would make the folder collide with another account's).",
    );
  }
  if (username.startsWith("_")) throw new ErreurNomUtilisateur("invalid username: it cannot start with _.");
  if (NOM_RESERVE.test(username)) throw new ErreurNomUtilisateur("reserved username: choose another name.");
  for (const u of await getAllUsers(x)) {
    const autre = u.username || "";
    if (autre !== username && nomCanonique(autre) === username) {
      throw new ErreurNomUtilisateur(
        `the username's folder collides with the existing account "${autre}" (same canonical form).`,
      );
    }
  }
}

/** Adds an account, in its groups: its password is hashed before the write, which checks the name then writes it all. */
export async function createUser(
  base: Base,
  username: string,
  password: string,
  options: {
    isAdmin?: number;
    mustChangePwd?: number;
    maintenant?: number;
    sansMotDePasse?: boolean;
    groupIds?: readonly number[] | undefined;
  } = {},
): Promise<number> {
  const sel = tokenHex(16);
  const empreinte =
    options.sansMotDePasse === true ? MARQUEUR_SANS_MOT_DE_PASSE : await hashPassword(password, sel);
  return base.ecriture(async (x) => {
    await validerNomUtilisateur(x, username);
    const id = await x.insertId(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin, settings_json, must_change_pwd) VALUES(?,?,?,?,?,?,?)",
      [
        username,
        sel,
        empreinte,
        options.maintenant ?? Date.now() / 1000,
        options.isAdmin ?? 0,
        "{}",
        options.mustChangePwd ?? 0,
      ],
    );
    if (options.groupIds?.length) await writeUserGroups(x, id, options.groupIds);
    return id;
  });
}

/** Account without a local password (`!` marker, random hexadecimal salt, user role), created like `createUser`; inside a write in progress, it becomes a savepoint of it. */
export function createExternalUser(
  base: Base,
  username: string,
  options: { maintenant?: number } = {},
): Promise<number> {
  return createUser(base, username, "", { ...options, sansMotDePasse: true });
}

/** Every refusal costs one current-format hash, whether or not the name exists; a text that cannot be encoded is compared with nothing. */
export async function verifyUser(x: Executeur, username: string, password: string): Promise<number | null> {
  if (!password.isWellFormed()) return null;
  const ligne = await getUser(x, username);
  if (!ligne) {
    await completerCoutRefus(password, null);
    return null;
  }
  if (!aMotDePasseLocal(ligne)) {
    await completerCoutRefus(password, null);
    return null;
  }
  const stocke = String(ligne.pass_hash);
  if (await verifyPassword(password, String(ligne.pass_salt), stocke)) return Number(ligne.id);
  await completerCoutRefus(password, stocke);
  return null;
}

/** Rehashes a verified password in the current format; no effect if the row changed in the meantime. */
export async function rehacherSiAncien(x: Executeur, uid: number, motDePasse: string): Promise<void> {
  const ligne = await x.get<LigneUtilisateur>("SELECT * FROM users WHERE id=?", [uid]);
  if (!ligne || !aMotDePasseLocal(ligne) || hachageAJour(String(ligne.pass_hash))) return;
  const sel = String(ligne.pass_salt);
  const empreinte = await hashPassword(motDePasse, sel);
  await x.run("UPDATE users SET pass_hash=? WHERE id=? AND pass_hash=? AND pass_salt=?", [
    empreinte,
    uid,
    String(ligne.pass_hash),
    sel,
  ]);
}

/** Sets a password; an account without a local password refuses it (`ErreurSansMotDePasseLocal`) unless `detacher`. */
export async function resetUserPassword(
  x: Executeur,
  uid: number,
  motDePasse: string,
  options: { detacher?: boolean } = {},
): Promise<boolean> {
  const sel = tokenHex(16);
  const empreinte = await hashPassword(motDePasse, sel);
  const garde = options.detacher === true ? "" : " AND pass_hash <> ?";
  const params = [sel, empreinte, uid, ...(options.detacher === true ? [] : [MARQUEUR_SANS_MOT_DE_PASSE])];
  if ((await x.run(`UPDATE users SET pass_salt=?, pass_hash=? WHERE id=?${garde}`, params)).changes > 0)
    return true;
  const ligne = await x.get<{ pass_hash: unknown }>("SELECT pass_hash FROM users WHERE id=?", [uid]);
  if (ligne && !aMotDePasseLocal(ligne)) throw new ErreurSansMotDePasseLocal();
  return false;
}

export async function updateUserAvatar(x: Executeur, uid: number, fichier: string | null): Promise<void> {
  await x.run("UPDATE users SET avatar=? WHERE id=?", [fichier, uid]);
}

/** Log line for a settings_json that cannot be read: the one text every reader of the column uses. */
export const corruptSettingsMessage = (uid: number): string =>
  `[users] settings_json corrupted for uid=${uid}: restrictive values in its place; the next save will overwrite the row`;

/** The stored column text of an account (`undefined` for a missing account): the one SELECT behind every read of the settings. */
async function settingsText(x: Executeur, uid: number): Promise<unknown> {
  return (await x.get<{ settings_json: unknown }>("SELECT settings_json FROM users WHERE id=?", [uid]))
    ?.settings_json;
}

/** Account settings read through their schema, to decide a behaviour; a corrupt settings_json is reported through `warn` (the next save overwrites it). */
export async function readUserSettings(
  x: Executeur,
  uid: number,
  warn?: (message: string) => void,
): Promise<StoredSettings> {
  return storedSettingsFromText(await settingsText(x, uid), uid, () => warn?.(corruptSettingsMessage(uid)));
}

/** The settings document as stored (for the GET, which serves it as is) with its typed reading, from one SELECT; a corrupt settings_json is reported through `warn`. */
export async function readUserSettingsDocument(
  x: Executeur,
  uid: number,
  warn?: (message: string) => void,
): Promise<{ document: Record<string, unknown>; settings: StoredSettings }> {
  const text = await settingsText(x, uid);
  let reported = false;
  const report = (): void => {
    if (!reported) warn?.(corruptSettingsMessage(uid));
    reported = true;
  };
  return { document: reglagesDepuis(text, report), settings: storedSettingsFromText(text, uid, report) };
}

/** `get_user_settings`: the document as stored, to rewrite it or serve it as is; a corrupt settings_json is reported through `warn` (the next save overwrites it). */
export async function getUserSettings(
  x: Executeur,
  uid: number,
  warn?: (message: string) => void,
): Promise<Record<string, unknown>> {
  return reglagesDepuis(await settingsText(x, uid), () => warn?.(corruptSettingsMessage(uid)));
}

export function reglagesEnJson(reglages: Record<string, unknown>): string {
  return JSON.stringify(reglages);
}

/** `merge_user_settings`: read, in-place `muter` and rewrite under a single write lock; `{}` if the account does not exist. */
export async function mergeUserSettings(
  base: Base,
  uid: number,
  muter: (reglages: Record<string, unknown>) => void | Promise<void>,
): Promise<Record<string, unknown>> {
  return base.ecriture(async (x) => {
    const r = await x.get<{ settings_json: unknown }>("SELECT settings_json FROM users WHERE id=?", [uid]);
    if (!r) return {};
    const reglages = reglagesDepuis(r.settings_json || "{}");
    await muter(reglages);
    await x.run("UPDATE users SET settings_json=? WHERE id=?", [reglagesEnJson(reglages), uid]);
    return reglages;
  });
}

/** `get_users_lite`: without groups or unrestricted, all the other accounts; otherwise those sharing at least one group; `libelle` gives a provider's label (absent: `null`). */
export async function getUsersLite(
  x: Executeur,
  exclu: number,
  respecterGroupes = true,
  libelle: (fournisseurId: string) => string | null = () => null,
): Promise<CompteLite[]> {
  const IDENT = `MAX(ui.ext_username) as ext_username, MAX(ui.provider_id) as provider_id`;
  const lite = (r: LigneLite): CompteLite => ({
    id: Number(r.id),
    username: r.username,
    groups: r.groups || "",
    // External identity present only for a linked account: the row of a local account does not change.
    ...(r.provider_id == null
      ? {}
      : { ext_username: r.ext_username ?? null, provider_label: libelle(String(r.provider_id)) }),
  });
  const tous = async (): Promise<CompteLite[]> =>
    (
      await x.all<LigneLite>(
        `SELECT u.id, u.username, ${groupConcat("g.name", x.dialecte, ", ")} as "groups", ${IDENT} FROM users u ` +
          `LEFT JOIN user_groups ug ON u.id = ug.user_id LEFT JOIN "groups" g ON ug.group_id = g.id ` +
          `LEFT JOIN user_identities ui ON ui.user_id = u.id ` +
          `WHERE u.id != ? GROUP BY u.id ORDER BY u.username ASC`,
        [exclu],
      )
    ).map(lite);
  if (!respecterGroupes) return tous();
  const miens = (await x.valeurs<[number]>("SELECT group_id FROM user_groups WHERE user_id=?", [exclu])).map(
    ([g]) => g,
  );
  if (!miens.length) return tous();
  const lignes = await x.all<LigneLite>(
    `SELECT u.id, u.username, ${groupConcat("g2.name", x.dialecte, ",", true)} as "groups", ${IDENT} FROM users u ` +
      `JOIN user_groups ug ON u.id = ug.user_id AND ug.group_id IN (${miens.map(() => "?").join(",")}) ` +
      `LEFT JOIN user_groups ug2 ON u.id = ug2.user_id LEFT JOIN "groups" g2 ON ug2.group_id = g2.id ` +
      `LEFT JOIN user_identities ui ON ui.user_id = u.id ` +
      `WHERE u.id != ? GROUP BY u.id ORDER BY u.username ASC`,
    [...miens, exclu],
  );
  return lignes.map(lite);
}

export async function getUserGroups(x: Executeur, uid: number): Promise<Groupe[]> {
  return x.all<Groupe>(
    `SELECT g.id, g.name, g.description FROM "groups" g JOIN user_groups ug ON g.id = ug.group_id WHERE ug.user_id=? ORDER BY g.name ASC`,
    [uid],
  );
}

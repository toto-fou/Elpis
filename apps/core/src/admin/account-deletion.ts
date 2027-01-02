// SPDX-License-Identifier: MIT
/** apps/core/src/admin/account-deletion.ts — full deletion of an account, of what belongs to it in the database and of its files. */
import path from "node:path";

import { nomCanonique, supprimerJetonsCompte, supprimerOauthCompte } from "@elpis/auth";
import { groupeDonnees } from "@elpis/common";
import { config, safeSandboxName } from "@elpis/config";
import { estTableAbsente } from "@elpis/db";
import type { Base, Executeur } from "@elpis/db";
import { deleteEntryUnder } from "@elpis/security";

import { writeRules } from "../accounts/rights";
import { purgerPersoCompte } from "../appearance/comptes-perso";
import { purgerCacheGraphique } from "../charts/incrustation";
import { deleteUserDir } from "../images/magasin";
import { journal } from "../journal";
import { exigerAdminLocal } from "../identity/etat";
import { LEGACY_MEMORY_SUBDIR, MEMORY_SUBDIR } from "../memory/portee";
import { racinePrecedentes } from "../skills/bibliotheque";

const log = journal("users");

/** Savepoint whose "missing table" failure (database older than the migration) is swallowed. */
async function toleree(base: Base, f: (x: Executeur) => Promise<unknown>): Promise<void> {
  try {
    await base.transaction(f);
  } catch (e) {
    if (!estTableAbsente(e)) throw e;
  }
}

/** The account's safe name is its own: not folded to "guest" (old name without an allowed character), not reserved (leading `_` or `.`), not shared with another account (except `sauf`), read again now. */
async function nomSurExclusif(base: Base, nom: string, sauf?: number): Promise<boolean> {
  if (!nomCanonique(nom)) return false;
  const sur = safeSandboxName(nom);
  if (sur.startsWith("_") || sur.startsWith(".")) return false;
  const autres = await base.all<{ username: string | null }>(
    sauf === undefined ? "SELECT username FROM users" : "SELECT username FROM users WHERE id<>?",
    sauf === undefined ? [] : [sauf],
  );
  return !autres.some((u) => safeSandboxName(u.username) === sur);
}

/** True when the sandbox folder of this name belongs to no other account: it can be set aside then deleted. */
export function bacDuNomMisDeCote(base: Base, uid: number, nom: string): Promise<boolean> {
  return nomSurExclusif(base, nom, uid);
}

/** Stores filed by account name (own skills, their kept versions and, in single-account mode, their mirror outside /work; memory, chart cache): purged, else an account recreated under this name would inherit them. */
async function purgerDossiersDuNom(nom: string): Promise<void> {
  const sur = safeSandboxName(nom);
  const bac = path.posix.join(config.SANDBOX_DIR, sur);
  const memoire = path.posix.join(config.MEMORY_DIR, sur);
  const skills = path.posix.join(config.USER_SKILLS_DIR, sur);
  const entrees = [
    skills,
    racinePrecedentes(skills),
    ...(groupeDonnees() === null
      ? [path.posix.join(bac, "skills"), path.posix.join(bac, ".skills-mirror.tmp")]
      : []),
    path.posix.join(memoire, MEMORY_SUBDIR),
    path.posix.join(memoire, LEGACY_MEMORY_SUBDIR),
  ];
  for (const entree of entrees) {
    try {
      await deleteEntryUnder(entree);
    } catch (e) {
      log.error({ err: e }, `[users] purge of ${entree} failed`);
    }
  }
  try {
    await purgerCacheGraphique(nom);
  } catch (e) {
    log.error({ err: e }, "[users] chart cache purge failed");
  }
}

/** Account folder in the removed RAG's store (originals, extracted texts, page images): drop once no install from before its removal is left. */
async function removeRagFolder(uid: number): Promise<void> {
  try {
    await deleteEntryUnder(path.join(path.dirname(config.DB_PATH), "rag", String(uid)));
  } catch (e) {
    log.error({ err: e }, "[users] removing the account's RAG folder failed");
  }
}

/** Conversations, prompts, groups, engine access, tokens, OAuth, images, site credentials and vault secrets in one transaction, then the files. */
export async function deleteUserFull(base: Base, uid: number): Promise<boolean> {
  let nom = "";
  const supprime = await base.ecriture(async (x) => {
    await exigerAdminLocal(x, { sauf: uid });
    const ligne = await x.get("SELECT username FROM users WHERE id=?", [uid]);
    nom = typeof ligne?.["username"] === "string" ? ligne["username"] : "";
    await x.run("DELETE FROM chats WHERE user_id=?", [uid]);
    await x.run("DELETE FROM saved_prompts WHERE user_id=?", [uid]);
    await x.run("DELETE FROM shared_prompts WHERE to_user_id=? OR from_user_id=?", [uid, uid]);
    await x.run("DELETE FROM user_groups WHERE user_id=?", [uid]);
    await toleree(base, (tx) => tx.run("DELETE FROM user_identities WHERE user_id=?", [uid]));
    await toleree(base, (tx) => tx.run("DELETE FROM auth_prelinks WHERE user_id=?", [uid]));
    await writeRules(x, `user:${uid}`, {});
    await toleree(base, (tx) => supprimerJetonsCompte(tx, uid));
    await toleree(base, (tx) => supprimerOauthCompte(tx, uid));
    await toleree(base, (tx) => tx.run("DELETE FROM generated_images WHERE user_id=?", [uid]));
    if (nom) await toleree(base, (tx) => tx.run("DELETE FROM ax_credentials WHERE owner=?", [nom]));
    await toleree(base, (tx) => tx.run("DELETE FROM vault_secrets WHERE user_id=?", [uid]));
    return (await x.run("DELETE FROM users WHERE id=?", [uid])).changes > 0;
  });
  if (!supprime) return false;
  await deleteUserDir(uid);
  try {
    await purgerPersoCompte(uid);
  } catch (e) {
    log.error({ err: e }, "[users] personal skins purge failed");
  }
  await removeRagFolder(uid);
  if (nom && (await nomSurExclusif(base, nom))) await purgerDossiersDuNom(nom);
  return true;
}

// SPDX-License-Identifier: MIT
/** apps/core/src/accounts/suppression.ts — suppression complète d'un compte et de ce qui lui appartient en base (users.delete_user_full). */
import path from "node:path";

import { nomCanonique, supprimerJetonsCompte, supprimerOauthCompte } from "@elpis/auth";
import { groupeDonnees } from "@elpis/common";
import { config, safeSandboxName } from "@elpis/config";
import { estTableAbsente } from "@elpis/db";
import type { Base, Executeur } from "@elpis/db";
import { supprimerEntreeSous } from "@elpis/security";

import { purgerPersoCompte } from "../appearance/comptes-perso";
import { purgerCacheGraphique } from "../charts/incrustation";
import { deleteUserDir } from "../images/magasin";
import { journal } from "../journal";
import { deletePrincipalRows } from "../llm/acces-moteurs";
import { exigerAdminLocal } from "../identity/etat";
import { LEGACY_MEMORY_SUBDIR, MEMORY_SUBDIR } from "../memory/portee";
import { racinePrecedentes } from "../skills/bibliotheque";

const log = journal("users");

/** Point de sauvegarde dont l'échec « table absente » (base antérieure à la migration) est avalé. */
async function toleree(base: Base, f: (x: Executeur) => Promise<unknown>): Promise<void> {
  try {
    await base.transaction(f);
  } catch (e) {
    if (!estTableAbsente(e)) throw e;
  }
}

/** Nom sûr du compte propre à lui seul : ni replié sur « guest » (nom ancien sans caractère admis), ni réservé (`_` ou `.` initial), ni partagé avec un autre compte (hors `sauf`), relu à l'instant. */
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

/** Vrai si le dossier du bac de ce nom n'appartient à aucun autre compte : il peut être mis de côté puis supprimé. */
export function bacDuNomMisDeCote(base: Base, uid: number, nom: string): Promise<boolean> {
  return nomSurExclusif(base, nom, uid);
}

/** Magasins rangés par nom de compte (skills perso, leurs versions gardées et, en compte unique, leur miroir hors /work ; mémoire, cache des graphiques) : purgés, sinon un compte recréé sous ce nom en hériterait. */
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
      await supprimerEntreeSous(entree);
    } catch (e) {
      log.error({ err: e }, `[users] purge de ${entree} échouée`);
    }
  }
  try {
    await purgerCacheGraphique(nom);
  } catch (e) {
    log.error({ err: e }, "[users] purge du cache des graphiques échouée");
  }
}

/** Account folder in the removed RAG's store (originals, extracted texts, page images): drop once no install from before its removal is left. */
async function removeRagFolder(uid: number): Promise<void> {
  try {
    await supprimerEntreeSous(path.join(path.dirname(config.DB_PATH), "rag", String(uid)));
  } catch (e) {
    log.error({ err: e }, "[users] removing the account's RAG folder failed");
  }
}

/** `delete_user_full` : conversations, prompts, groupes, accès aux moteurs, jetons, OAuth, images, identifiants de sites et secrets du coffre dans une transaction, puis les fichiers. */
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
    await deletePrincipalRows(x, "user", uid, base);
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
    log.error({ err: e }, "[users] purge des habillages personnels échouée");
  }
  await removeRagFolder(uid);
  if (nom && (await nomSurExclusif(base, nom))) await purgerDossiersDuNom(nom);
  return true;
}

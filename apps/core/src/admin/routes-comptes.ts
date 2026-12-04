// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-comptes.ts — console : comptes, groupes, accès aux serveurs d'inférence et clients OAuth (admin/users.py, groups.py, oauth.py). */
import {
  createGroup,
  createUser,
  deleteClient,
  deleteGroup,
  ErreurGroupe,
  getAllUsersWithGroups,
  getGroup,
  getUserGroups,
  getUser,
  getUsernameById,
  readUserSettings,
  leverMinSession,
  ligneUtilisateur,
  listClients,
  listerJetons,
  listGrants,
  listGroups,
  MARQUEUR_SANS_MOT_DE_PASSE,
  mergeUserSettings,
  resetUserPassword,
  ErreurSansMotDePasseLocal,
  setUserGroups,
  updateGroup,
  validerNomUtilisateur,
  ErreurNomUtilisateur,
} from "@elpis/auth";
import { chargerConfigBac } from "@elpis/sandbox/shared";
import type { DependancesAuth, DependancesJetons, StoredSettings } from "@elpis/auth";
import { comparePointsDeCode, fixedText, HttpError, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { configFile } from "@elpis/config";
import {
  schemaCorpsCreationCompte,
  schemaCorpsGroupe,
  schemaCorpsGroupesCompte,
  schemaCorpsMachinesCompte,
  schemaCorpsProfilReseau,
  schemaCorpsQuotaBac,
  schemaCorpsReinitialisationMotDePasse,
  schemaCorpsRoleCompte,
} from "@elpis/contracts";
import type { Role } from "@elpis/contracts";
import type { Base, Executeur } from "@elpis/db";
import type { FastifyReply, FastifyRequest } from "fastify";

import { auditer } from "./aides";
import { mettreBacDeCoteDuCompte, sandboxUsageBytes, travailBac } from "./bac";
import type { BacMisDeCote, PortBac } from "./bac";
import { purgerCompteSurHotes } from "./pilote-bac";
import { definirAccesBureau, lireCorpsAccesLlm, vueAccesLlm, vueCiblesBureau } from "./comptes";
import { reportRevocationFailure, revokeAccountAccess } from "../accounts/access-revocation";
import { validerMotDePasse } from "../accounts/aides";
import { reactiver, suspendre } from "../accounts/etat";
import { bacDuNomMisDeCote, deleteUserFull } from "../accounts/suppression";
import { estPlusHaut, roleDuNiveau } from "../identity/correspondance";
import { fournisseursAuRoleGere } from "../identity/droits";
import { exigerAdminLocal } from "../identity/etat";
import type { Journal } from "../journal";
import {
  deletePrincipalRows,
  describeUsers,
  getPolicy,
  invalidateCache,
  listEngineOptions,
  listPolicies,
  setPolicy,
} from "../llm/acces-moteurs";
import { invaliderAccesRag, purgerGroupeRag } from "../rag/acces";
import { profilReseauDesReglages } from "../relay/identite";
import type { DefinitionRoute, Famille, Traitement } from "../routes";
import { utilisateur } from "../accounts/routes";
import { boolParam, intParam, parseBody, parseParams, reponseJsonPy, textParam } from "@elpis/http";
import type { CoreModule } from "../core-module";
import { piloteBac } from "./pilote-bac";
import { brancherPurgeRevocations } from "../ops/purge-revocations";

export interface DependancesAdminComptes {
  readonly base: Base;
  readonly auth: DependancesAuth & DependancesJetons;
  readonly journal: Journal;
  /** `publish_event({"type": "session_revoked", "uid": …})` : flux du compte coupés dans tous les process. */
  readonly revoquer: (uid: number | null) => Promise<unknown>;
  /** Suspension propagée aux process (flux, terminaux, exécutions) ; absente : une simple révocation. */
  readonly publierSuspension?: (uid: number) => Promise<boolean>;
  readonly bac?: PortBac;
}

const MO = 1024 * 1024;

function route(
  methode: "GET" | "POST" | "PUT" | "DELETE",
  chemin: string,
  traiter: Traitement,
): DefinitionRoute {
  return { methode, chemin, processus: ["admin"], acces: "admin", traiter };
}

/** Level stored in `users.is_admin` for each role. */
const LEVELS: Readonly<Record<Role, number>> = { user: 0, admin: 1, moderator: 2 };
const SUSPENDED_GRANTS_KEPT =
  "Compte désactivé, mais ses applications autorisées n'ont pas pu être révoquées : utilisez « Tout révoquer ».";
const RESET_GRANTS_KEPT =
  "Mot de passe réinitialisé, mais les applications autorisées du compte n'ont pas pu être révoquées : utilisez « Tout révoquer ».";
const TOKENS_ONLY_REVOKED =
  "Jetons révoqués, mais les applications autorisées n'ont pas pu l'être : réessayez.";

function targetIdOf(requete: FastifyRequest): number {
  return parseParams(requete, { path: { target_id: intParam() } }).path.target_id;
}

function groupIdOf(requete: FastifyRequest): number {
  return parseParams(requete, { path: { group_id: intParam() } }).path.group_id;
}

export function creerFamilleAdminComptes(dep: DependancesAdminComptes): Famille {
  const { base, auth } = dep;
  const maintenant = (): number => (auth.maintenant ? auth.maintenant() : Date.now() / 1000);

  async function supprimerCompte(req: FastifyRequest): Promise<Dict> {
    const uid = utilisateur(req);
    const { path, query } = parseParams(req, {
      path: { target_id: intParam() },
      query: { delete_sandbox: boolParam().default(false) },
    });
    const cible = path.target_id;
    const avecBac = query.delete_sandbox;
    if (uid === cible) throw new HttpError(400, "Vous ne pouvez pas vous supprimer vous-même.");
    await exigerAdminLocal(base, { sauf: cible });
    const parti = await getUsernameById(base, cible);
    try {
      await dep.revoquer(cible);
    } catch (e) {
      dep.journal.error({ err: e }, "[admin] publication session_revoked (delete) échouée");
    }
    let misDeCote: BacMisDeCote | null = null;
    try {
      if (parti && (await bacDuNomMisDeCote(base, cible, parti)))
        misDeCote = await mettreBacDeCoteDuCompte(cible, parti, dep.bac);
    } catch (e) {
      dep.journal.error(
        { err: e },
        "[admin] espace de travail du compte non mis de côté, suppression refusée",
      );
      throw new HttpError(502, "Suppression impossible pour le moment : demandez à votre administrateur.");
    }
    const remettre = async (): Promise<void> => {
      await misDeCote
        ?.remettre()
        .catch((e: unknown) =>
          dep.journal.error({ err: e }, "[admin] espace de travail mis de côté non remis en place"),
        );
    };
    const echecsHotes = parti ? await purgerCompteSurHotes(cible, parti) : [];
    if (echecsHotes.length) {
      for (const echec of echecsHotes) dep.journal.error(`[admin] purge du compte échouée : ${echec}`);
      await remettre();
      throw new HttpError(502, "Suppression impossible pour le moment : demandez à votre administrateur.");
    }
    let supprimeDeLaBase: boolean;
    try {
      supprimeDeLaBase = await deleteUserFull(base, cible);
    } catch (e) {
      await remettre();
      throw e;
    }
    if (!supprimeDeLaBase) throw new HttpError(404, "Utilisateur introuvable");
    if (parti) {
      try {
        await definirAccesBureau(parti, new Set());
      } catch (e) {
        dep.journal.error({ err: e }, "[admin] nettoyage des accès desktop (delete) échoué");
      }
    }
    let supprime = false;
    let erreur: string | null = null;
    if (avecBac && misDeCote !== null) [supprime, erreur] = await misDeCote.supprimer();
    auditer(req, "admin.user.delete", { target_user_id: cible, target_username: parti });
    const reponse: Dict = { ok: true, sandbox_deleted: supprime };
    if (erreur) reponse["sandbox_error"] = erreur;
    return reponse;
  }

  /** Compte visé par une suspension : jamais l'opérateur. */
  async function cibleDeSuspension(req: FastifyRequest): Promise<number> {
    const operateur = utilisateur(req);
    const cible = targetIdOf(req);
    if (cible === operateur) throw new HttpError(400, "Vous ne pouvez pas suspendre votre propre compte.");
    if (!(await ligneUtilisateur(base, cible))) throw new HttpError(404, "Utilisateur introuvable");
    return cible;
  }

  async function suspendreCompte(req: FastifyRequest): Promise<Dict> {
    const cible = await cibleDeSuspension(req);
    const bilan = await suspendre(
      {
        base,
        acces: auth,
        maintenant,
        publierSuspension: dep.publierSuspension ?? (async (uid) => (await dep.revoquer(uid), true)),
        bac: dep.bac,
        journal: dep.journal,
      },
      cible,
      "admin",
    );
    const { access } = bilan;
    if (bilan.change)
      auditer(req, "admin.user.suspend", {
        target_user_id: cible,
        by: utilisateur(req),
        propagated: bilan.propage,
        sandbox_stopped: bilan.bacArrete,
        tokens_revoked: access.revoked ? access.tokens : access.failure.tokens,
        oauth_revoked: access.revoked ? access.oauth : null,
        ...(bilan.remplace === null ? {} : { replaced_origin: bilan.remplace }),
      });
    if (!access.revoked) {
      reportRevocationFailure(req, dep.journal, "suspend", access.failure);
      throw new HttpError(503, SUSPENDED_GRANTS_KEPT);
    }
    return {
      ok: true,
      propagated: bilan.propage,
      tokens_revoked: access.tokens,
      oauth_revoked: access.oauth,
    };
  }

  async function reactiverCompte(req: FastifyRequest): Promise<Dict> {
    const cible = await cibleDeSuspension(req);
    await reactiver({ base, maintenant }, cible);
    auditer(req, "admin.user.unsuspend", { target_user_id: cible, by: utilisateur(req) });
    return { ok: true };
  }

  async function creerCompte(req: FastifyRequest): Promise<Dict> {
    const body = parseBody(req, schemaCorpsCreationCompte);
    const username = body.username.trim();
    const password = body.password.trim();
    const niveau = LEVELS[body.role ?? "user"];
    if (!username || !password) throw new HttpError(400, "Données invalides");
    if (await getUser(base, username)) throw new HttpError(400, "L'utilisateur existe déjà");
    try {
      await validerNomUtilisateur(base, username);
    } catch (e) {
      if (e instanceof ErreurNomUtilisateur) throw new HttpError(400, e.message);
      throw e;
    }
    validerMotDePasse(password, auth.config());
    const cree = await createUser(base, username, password, {
      isAdmin: niveau,
      mustChangePwd: 1,
      maintenant: maintenant(),
    });
    auditer(req, "admin.user.create", {
      target_user_id: cree,
      target_username: username,
      role: roleDuNiveau(niveau),
    });
    return { ok: true };
  }

  async function changerRole(req: FastifyRequest): Promise<Dict> {
    const uid = utilisateur(req);
    const cible = targetIdOf(req);
    const { role } = parseBody(req, schemaCorpsRoleCompte);
    const niveau = LEVELS[role];
    const avant = await ligneUtilisateur(base, cible);
    if (!avant) throw new HttpError(404, "Utilisateur non trouvé");
    if (cible === uid && niveau !== 1)
      throw new HttpError(400, "Impossible de retirer vos propres droits admin");
    const rattache = await base.get<{ provider_id: string }>(
      "SELECT provider_id FROM user_identities WHERE user_id=?",
      [cible],
    );
    const gere = rattache !== undefined && fournisseursAuRoleGere().has(String(rattache.provider_id));
    if (gere && estPlusHaut(roleDuNiveau(niveau), roleDuNiveau(Number(avant.is_admin))))
      throw new HttpError(
        409,
        "Le rôle de ce compte est donné par votre fournisseur d'identité : vous pouvez seulement le rétrograder.",
      );
    await base.ecriture(async (x) => {
      if (niveau !== 1) await exigerAdminLocal(x, { sauf: cible });
      await x.run("UPDATE users SET is_admin=? WHERE id=?", [niveau, cible]);
    });
    invaliderAccesRag(base);
    auditer(req, "admin.user.role", {
      target_user_id: cible,
      before: roleDuNiveau(Number(avant.is_admin)),
      after: roleDuNiveau(niveau),
      ...(gere ? { role_managed: true } : {}),
    });
    return { ok: true, role };
  }

  async function reinitialiserMotDePasse(req: FastifyRequest): Promise<Dict> {
    const { target_id: cible, new_password: mdp } = parseBody(req, schemaCorpsReinitialisationMotDePasse);
    if (cible === 0 || mdp === "") throw new HttpError(400, "Missing data");
    validerMotDePasse(mdp, auth.config());
    // Compte inexistant : réponse `ok` comme le Python, sans ligne de succès au journal.
    let change: boolean;
    try {
      change = await resetUserPassword(base, cible, mdp);
    } catch (e) {
      if (e instanceof ErreurSansMotDePasseLocal)
        throw new HttpError(409, "Ce compte n'a pas de mot de passe local.");
      throw e;
    }
    await leverMinSession(base, cible, maintenant());
    try {
      await dep.revoquer(cible);
    } catch (e) {
      dep.journal.error({ err: e }, "[admin] publication session_revoked (reset-password) échouée");
    }
    await base.run("UPDATE users SET must_change_pwd=1 WHERE id=?", [cible]);
    if (change) auditer(req, "admin.user.password_reset", { target_user_id: cible, must_change: true });
    const cut = await revokeAccountAccess(auth, cible);
    if (!cut.revoked) {
      reportRevocationFailure(req, dep.journal, "password_reset", cut.failure);
      throw new HttpError(503, RESET_GRANTS_KEPT);
    }
    return { ok: true };
  }

  async function comptesEtGroupes(): Promise<Dict> {
    const quotaGlobal = configFile().app.sandbox_quota_mb;
    const profils = chargerConfigBac().network_profiles.map((p) => ({
      id: p.id,
      name: p.name,
      mode: p.mode,
      ips: [...p.ips],
      description: p.description,
      domains: [...p.domains],
      ports: [...p.ports],
      dns: [...p.dns],
    }));
    const comptes = await getAllUsersWithGroups(base);
    const rolesGeres = fournisseursAuRoleGere();
    const identites = new Map(
      (
        await base.all<{
          user_id: number;
          provider_id: string;
          ext_username: string | null;
        }>("SELECT user_id, provider_id, ext_username FROM user_identities")
      ).map((i) => [Number(i.user_id), i]),
    );
    const sansMotDePasse = new Set(
      (
        await base.valeurs<[number]>("SELECT id FROM users WHERE pass_hash=?", [MARQUEUR_SANS_MOT_DE_PASSE])
      ).map(([id]) => Number(id)),
    );
    for (const u of comptes) {
      const s = u["settings"] as StoredSettings;
      delete u["settings"];
      u["sandbox_quota_mb"] = s.sandbox_quota_mb ?? quotaGlobal;
      u["network_profile_id"] = profilReseauDesReglages(s);
      u["forced_network_profile_id"] = s.forced_network_profile_id;
      const id = u["id"] as number;
      const octets = await sandboxUsageBytes(id, travailBac(u["username"] as string, id));
      u["sandbox_used_mb"] = Number(fixedText(octets / MO, 2));
      const identite = identites.get(id);
      u["identity"] = identite
        ? {
            provider_id: identite.provider_id,
            ext_username: identite.ext_username,
          }
        : null;
      u["has_local_password"] = !sansMotDePasse.has(id);
      u["role_managed"] = identite !== undefined && rolesGeres.has(identite.provider_id);
    }
    await describeUsers(base, comptes);
    return { users: comptes, network_profiles: profils, desktop_targets: vueCiblesBureau() };
  }

  async function machinesDuCompte(req: FastifyRequest): Promise<Dict> {
    const cible = targetIdOf(req);
    const compte = await ligneUtilisateur(base, cible);
    if (!compte) throw new HttpError(404, "Utilisateur introuvable");
    const { targets: noms } = parseBody(req, schemaCorpsMachinesCompte);
    const connues = new Set(vueCiblesBureau().map((t) => t["name"]));
    const inconnues = noms.filter((n) => !connues.has(n));
    if (inconnues.length) throw new HttpError(400, `Machine inconnue : ${inconnues[0] ?? ""}`);
    const username = String(compte.username);
    const modifiees = await definirAccesBureau(username, new Set(noms));
    auditer(req, "admin.user.desktop_targets", {
      target_user_id: cible,
      target_username: username,
      targets: [...noms].sort(comparePointsDeCode),
      changed: modifiees,
    });
    return { ok: true, changed: modifiees, desktop_targets: vueCiblesBureau() };
  }

  async function accesLlmDuCompte(req: FastifyRequest): Promise<Dict> {
    const cible = targetIdOf(req);
    if (!(await ligneUtilisateur(base, cible))) throw new HttpError(404, "Utilisateur introuvable");
    return vueAccesLlm(base, cible);
  }

  async function definirAccesLlmDuCompte(req: FastifyRequest): Promise<Dict> {
    const cible = targetIdOf(req);
    const compte = await ligneUtilisateur(base, cible);
    if (!compte) throw new HttpError(404, "Utilisateur introuvable");
    const nouveau = await lireCorpsAccesLlm(base, req, await getPolicy(base, "user", cible));
    await setPolicy(base, "user", cible, nouveau);
    auditer(req, "admin.user.llm_access", {
      target_user_id: cible,
      target_username: compte.username,
      engine_keys: nouveau.engine_keys,
      can_manage_models: nouveau.can_manage_models,
    });
    return { ok: true, ...(await vueAccesLlm(base, cible)) };
  }

  async function quotaDuBac(req: FastifyRequest): Promise<Dict> {
    const cible = targetIdOf(req);
    const { quota_mb: quota } = parseBody(req, schemaCorpsQuotaBac);
    if (quota !== -1 && quota < 0) throw new HttpError(400, "quota_mb must be >= 0 or -1 to reset");
    await mergeUserSettings(base, cible, (s) => {
      if (quota === -1) delete s["sandbox_quota_mb"];
      else s["sandbox_quota_mb"] = quota;
    });
    return { ok: true, quota_mb: quota };
  }

  async function profilReseau(req: FastifyRequest): Promise<Dict> {
    const cible = targetIdOf(req);
    const profil = (parseBody(req, schemaCorpsProfilReseau).profile_id ?? "").trim();
    const connus = chargerConfigBac().network_profiles.map((p) => p.id);
    if (profil && !connus.includes(profil))
      throw new HttpError(
        400,
        `Profil réseau '${profil}' introuvable. Disponibles : [${connus.map((c) => `'${c}'`).join(", ")}]`,
      );
    const username = await getUsernameById(base, cible);
    if (!username) throw new HttpError(404, `User ${cible} introuvable`);
    const avant = profilReseauDesReglages(await readUserSettings(base, cible));
    await mergeUserSettings(base, cible, (s) => {
      if (profil) {
        s["forced_network_profile_id"] = profil;
        s["network_profile_id"] = profil;
      } else delete s["forced_network_profile_id"];
    });
    const apres = profilReseauDesReglages(await readUserSettings(base, cible));
    let detruit = false;
    if (apres !== avant) {
      try {
        if (!dep.bac) throw new Error("pas de pilote de bac à sable dans ce process");
        await dep.bac.detruireConteneur(cible, username, travailBac(username, cible), avant);
        detruit = true;
      } catch (e) {
        dep.journal.warn(
          `[admin] destruction container user_id=${cible} après changement de profil réseau : ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
    auditer(req, "admin.user.network_profile", {
      target_user_id: cible,
      target_username: username,
      forced: profil || null,
      effective: apres,
      container_destroyed: detruit,
    });
    return {
      ok: true,
      forced_network_profile_id: profil,
      network_profile_id: apres,
      container_destroyed: detruit,
    };
  }

  async function accesDuCompte(req: FastifyRequest): Promise<Dict> {
    const cible = targetIdOf(req);
    if (!(await ligneUtilisateur(base, cible))) throw new HttpError(404, "Utilisateur introuvable");
    const jetons = await listerJetons(base, cible);
    let autorisations: Dict[];
    try {
      autorisations = await listGrants(base, cible, maintenant());
    } catch (e) {
      warnThrottled("[admin] account grants unreadable", e);
      throw new HttpError(503, "Autorisations momentanément illisibles : réessayez plus tard.");
    }
    return {
      tokens: jetons.map((t) => ({
        id: t.id,
        kind: t.kind,
        name: t.name,
        families: t.families,
        created_at: t.created_at,
        expires_at: t.expires_at,
        last_used_at: t.last_used_at,
      })),
      grants: autorisations.map((g) => ({
        grant_id: g["grant_id"] ?? null,
        client_name: g["client_name"] ?? null,
        families: g["families"] ?? null,
        created_at: g["created_at"] ?? null,
        last_used_at: g["last_used_at"] ?? null,
      })),
    };
  }

  async function couperAcces(req: FastifyRequest): Promise<Dict> {
    const cible = targetIdOf(req);
    if (!(await ligneUtilisateur(base, cible))) throw new HttpError(404, "Utilisateur introuvable");
    const cut = await revokeAccountAccess(auth, cible);
    if (!cut.revoked) {
      reportRevocationFailure(req, dep.journal, "access_revoke", cut.failure);
      throw new HttpError(503, TOKENS_ONLY_REVOKED);
    }
    auditer(req, "admin.users.access.revoke", {
      target_user_id: cible,
      tokens: cut.tokens,
      oauth: cut.oauth,
    });
    return { ok: true, tokens: cut.tokens, oauth: cut.oauth };
  }

  async function groupes(): Promise<Dict> {
    const liste = await listGroups(base);
    let politiques: Map<string, { engine_keys: unknown; can_manage_models: unknown }>;
    try {
      politiques = await listPolicies(base, "group");
    } catch (e) {
      warnThrottled("[admin] group policies unreadable", e);
      throw new HttpError(503, "Politiques des groupes momentanément illisibles : réessayez plus tard.");
    }
    for (const g of liste) {
      const pol = politiques.get(`group:${String(g["id"])}`);
      g["llm_engine_keys"] = pol?.engine_keys ?? null;
      g["llm_can_manage_models"] = pol?.can_manage_models ?? null;
    }
    return { groups: liste };
  }

  /** Name and description of a group body, trimmed (no description: empty). */
  function groupBody(req: FastifyRequest): { nom: string; description: string } {
    const body = parseBody(req, schemaCorpsGroupe);
    return { nom: body.name.trim(), description: (body.description ?? "").trim() };
  }

  async function creerGroupe(req: FastifyRequest): Promise<Dict> {
    const { nom, description } = groupBody(req);
    if (!nom) throw new HttpError(400, "Nom requis");
    const id = await createGroup(base, nom, description, maintenant());
    auditer(req, "admin.group.create", { group_id: id, group_name: nom });
    return { ok: true, id };
  }

  async function modifierGroupe(req: FastifyRequest): Promise<Dict> {
    const gid = groupIdOf(req);
    const { nom, description } = groupBody(req);
    if (!nom) throw new HttpError(400, "Nom requis");
    const avant = await getGroup(base, gid);
    if (!(await updateGroup(base, gid, nom, description))) throw new HttpError(404, "Groupe introuvable");
    const before: Dict = {};
    const after: Dict = {};
    for (const [cle, valeur] of [
      ["name", nom],
      ["description", description],
    ] as const) {
      if (avant?.[cle] === valeur) continue;
      before[cle] = avant?.[cle] ?? null;
      after[cle] = valeur;
    }
    auditer(req, "admin.group.update", { group_id: gid, before, after });
    return { ok: true };
  }

  async function supprimerGroupe(req: FastifyRequest): Promise<Dict> {
    const gid = groupIdOf(req);
    const purger = async (x: Executeur): Promise<void> => {
      await deletePrincipalRows(x, "group", gid, base);
      await purgerGroupeRag(x, gid);
    };
    const nom = (await getGroup(base, gid))?.["name"] ?? null;
    const supprime = await deleteGroup(base, gid, purger);
    invaliderAccesRag(base);
    if (!supprime) throw new HttpError(404, "Groupe introuvable");
    auditer(req, "admin.group.delete", { group_id: gid, group_name: nom });
    return { ok: true };
  }

  async function groupesDuCompte(req: FastifyRequest): Promise<Dict> {
    const cible = targetIdOf(req);
    const { group_ids: entiers } = parseBody(req, schemaCorpsGroupesCompte);
    if (!(await ligneUtilisateur(base, cible))) throw new HttpError(404, "Compte introuvable");
    const avant = (await getUserGroups(base, cible)).map((g) => Number(g.id));
    try {
      await setUserGroups(base, cible, entiers);
    } catch (e) {
      if (e instanceof ErreurGroupe) throw new HttpError(400, e.message);
      throw e;
    }
    try {
      invalidateCache(base, cible);
    } catch (e) {
      dep.journal.debug({ err: e }, "[groups] invalidation du cache d'accès échouée");
    }
    invaliderAccesRag(base);
    auditer(req, "admin.user.groups", {
      target_user_id: cible,
      before: avant.sort((a, b) => a - b),
      after: [...new Set(entiers)].sort((a, b) => a - b),
    });
    return { ok: true, group_ids: [...new Set(entiers)] };
  }

  async function accesLlmDuGroupe(req: FastifyRequest): Promise<Dict> {
    const gid = groupIdOf(req);
    if (!(await getGroup(base, gid))) throw new HttpError(404, "Groupe introuvable");
    return { ...(await getPolicy(base, "group", gid)) };
  }

  async function definirAccesLlmDuGroupe(req: FastifyRequest): Promise<Dict> {
    const gid = groupIdOf(req);
    const groupe = await getGroup(base, gid);
    if (!groupe) throw new HttpError(404, "Groupe introuvable");
    const nouveau = await lireCorpsAccesLlm(base, req, await getPolicy(base, "group", gid));
    const enregistre = await setPolicy(base, "group", gid, nouveau);
    auditer(req, "admin.group.llm_access", { group_id: gid, group_name: groupe["name"], ...enregistre });
    return { ok: true, ...enregistre };
  }

  async function clientsOauth(_req: FastifyRequest, rep: FastifyReply): Promise<FastifyReply> {
    const t = maintenant();
    const items = (await listClients(base, t)).map((it) => ({
      ...it,
      age_days: Math.floor((t - Number(it["created_at"])) / 86400),
    }));
    return reponseJsonPy(rep, { items }, { "Cache-Control": "no-store" });
  }

  async function supprimerClientOauth(req: FastifyRequest): Promise<Dict> {
    const { client_id: clientId } = parseParams(req, { query: { client_id: textParam() } }).query;
    if (!(await deleteClient(base, clientId))) throw new HttpError(404, "Client introuvable.");
    auditer(req, "admin.oauth_client.delete", { client_id: clientId });
    return { ok: true };
  }

  return {
    nom: "admin-comptes",
    routes: [
      route("DELETE", "/api/admin/users/:target_id", supprimerCompte),
      route("POST", "/api/admin/users/new", creerCompte),
      route("POST", "/api/admin/users/:target_id/role", changerRole),
      route("POST", "/api/admin/users/:target_id/suspend", suspendreCompte),
      route("POST", "/api/admin/users/:target_id/unsuspend", reactiverCompte),
      route("POST", "/api/admin/reset-password", reinitialiserMotDePasse),
      route("GET", "/api/admin/users-with-groups", comptesEtGroupes),
      route("PUT", "/api/admin/users/:target_id/desktop-targets", machinesDuCompte),
      route("GET", "/api/admin/llm/engine-options", async () => ({ engines: await listEngineOptions(base) })),
      route("GET", "/api/admin/users/:target_id/llm-access", accesLlmDuCompte),
      route("PUT", "/api/admin/users/:target_id/llm-access", definirAccesLlmDuCompte),
      route("POST", "/api/admin/users/:target_id/sandbox-quota", quotaDuBac),
      route("POST", "/api/admin/users/:target_id/network-profile", profilReseau),
      route("GET", "/api/admin/users/:target_id/access", accesDuCompte),
      route("POST", "/api/admin/users/:target_id/access/revoke", couperAcces),
      route("GET", "/api/admin/groups", groupes),
      route("POST", "/api/admin/groups", creerGroupe),
      route("PUT", "/api/admin/groups/:group_id", modifierGroupe),
      route("DELETE", "/api/admin/groups/:group_id", supprimerGroupe),
      route("PUT", "/api/admin/users/:target_id/groups", groupesDuCompte),
      route("GET", "/api/admin/groups/:group_id/llm-access", accesLlmDuGroupe),
      route("PUT", "/api/admin/groups/:group_id/llm-access", definirAccesLlmDuGroupe),
      route("GET", "/api/admin/oauth/clients", clientsOauth),
      route("DELETE", "/api/admin/oauth/clients", supprimerClientOauth),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-accounts",
  wire: {
    scheduler: (ctx) =>
      brancherPurgeRevocations(ctx.mode, ctx.cycle, ctx.auth, ctx.journal.child({ domaine: "sessions" })),
  },
  routes: (ctx) =>
    creerFamilleAdminComptes({
      base: ctx.base,
      auth: ctx.auth,
      journal: ctx.journal.child({ domaine: "admin" }),
      revoquer: (uid) => ctx.events.revoquer(uid),
      publierSuspension: async (uid) => (await ctx.events.suspendre(uid)).propage,
      bac: piloteBac(),
    }),
};

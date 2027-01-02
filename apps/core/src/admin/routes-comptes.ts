// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-comptes.ts — console: accounts, groups and OAuth clients. */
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
  leverMinSession,
  ligneUtilisateur,
  listClients,
  listerJetons,
  listGrants,
  listGroups,
  MARQUEUR_SANS_MOT_DE_PASSE,
  resetUserPassword,
  ErreurSansMotDePasseLocal,
  setUserGroups,
  updateGroup,
  validerNomUtilisateur,
  ErreurNomUtilisateur,
} from "@elpis/auth";
import { sandboxUsageBytes } from "@elpis/sandbox/shared";
import type { DependancesAuth, DependancesJetons } from "@elpis/auth";
import { fixedText, HttpError, inParallel, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  schemaCorpsCreationCompte,
  schemaCorpsGroupe,
  schemaCorpsGroupesCompte,
  schemaCorpsReinitialisationMotDePasse,
  schemaCorpsRoleCompte,
} from "@elpis/contracts";
import type { Role } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import type { FastifyReply, FastifyRequest } from "fastify";

import { auditerRequete as auditer } from "../audit-log/auditer";
import { setAsideAccountSandbox } from "./sandbox-set-aside";
import type { SetAsideSandbox } from "./sandbox-set-aside";
import { forgetOnMachines } from "./machines";
import { reportRevocationFailure, revokeAccountAccess } from "../accounts/access-revocation";
import { validerMotDePasse } from "../accounts/aides";
import { reactiver, suspendre } from "../accounts/etat";
import { rulesChanged, writeRules } from "../accounts/rights";
import { bacDuNomMisDeCote, deleteUserFull } from "./account-deletion";
import { estPlusHaut, roleDuNiveau } from "../identity/correspondance";
import { fournisseursAuRoleGere } from "../identity/droits";
import { exigerAdminLocal } from "../identity/etat";
import type { Journal } from "../journal";
import { routesOf } from "../routes";
import type { Famille } from "../routes";
import { purgeAccountOnHosts, sandboxDriver, sandboxWorkDir } from "../sandbox";
import type { SandboxPort } from "../sandbox";
import { requestAccountId } from "../accounts/routes";
import { boolParam, intParam, parseBody, parseParams, textParam } from "@elpis/http";
import type { CoreModule } from "../core-module";

interface DependancesAdminComptes {
  readonly base: Base;
  readonly auth: DependancesAuth & DependancesJetons;
  readonly journal: Journal;
  /** `publish_event({"type": "session_revoked", "uid": …})`: streams of the account cut in every process. */
  readonly revoquer: (uid: number | null) => Promise<unknown>;
  /** Suspension propagated to the processes (streams, terminals, executions); absent: a plain revocation. */
  readonly publierSuspension?: (uid: number) => Promise<boolean>;
  readonly bac?: SandboxPort;
}

const MO = 1024 * 1024;

const route = routesOf(["admin"], "admin");

/** Level stored in `users.is_admin` for each role. */
const LEVELS: Readonly<Record<Role, number>> = { user: 0, admin: 1, moderator: 2 };
const SUSPENDED_GRANTS_KEPT =
  "Account disabled, but its authorized apps could not be revoked: use 'Revoke all'.";
const RESET_GRANTS_KEPT =
  "Password reset, but the account's authorized apps could not be revoked: use 'Revoke all'.";
const TOKENS_ONLY_REVOKED = "Tokens revoked, but the authorized apps could not be: try again.";

function targetIdOf(requete: FastifyRequest): number {
  return parseParams(requete, { path: { target_id: intParam() } }).path.target_id;
}

function groupIdOf(requete: FastifyRequest): number {
  return parseParams(requete, { path: { group_id: intParam() } }).path.group_id;
}

/** A write that names groups: one that is gone is told to the caller. */
async function withKnownGroups<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (e) {
    if (e instanceof ErreurGroupe) throw new HttpError(400, e.message);
    throw e;
  }
}

export function creerFamilleAdminComptes(dep: DependancesAdminComptes): Famille {
  const { base, auth } = dep;
  const maintenant = (): number => (auth.maintenant ? auth.maintenant() : Date.now() / 1000);

  async function supprimerCompte(req: FastifyRequest): Promise<Dict> {
    const uid = requestAccountId(req);
    const { path, query } = parseParams(req, {
      path: { target_id: intParam() },
      query: { delete_sandbox: boolParam().default(false) },
    });
    const cible = path.target_id;
    const avecBac = query.delete_sandbox;
    if (uid === cible) throw new HttpError(400, "You cannot delete yourself.");
    await exigerAdminLocal(base, { sauf: cible });
    const parti = await getUsernameById(base, cible);
    try {
      await dep.revoquer(cible);
    } catch (e) {
      dep.journal.error({ err: e }, "[admin] session_revoked publish failed (delete)");
    }
    let misDeCote: SetAsideSandbox | null = null;
    try {
      if (parti && (await bacDuNomMisDeCote(base, cible, parti)))
        misDeCote = await setAsideAccountSandbox(cible, parti, dep.bac);
    } catch (e) {
      dep.journal.error({ err: e }, "[admin] account workspace not set aside, deletion refused");
      throw new HttpError(502, "Deletion not possible right now: see the technical log.");
    }
    const remettre = async (): Promise<void> => {
      await misDeCote
        ?.restore()
        .catch((e: unknown) => dep.journal.error({ err: e }, "[admin] workspace set aside not restored"));
    };
    const echecsHotes = parti ? await purgeAccountOnHosts(cible, parti) : [];
    if (echecsHotes.length) {
      for (const echec of echecsHotes) dep.journal.error(`[admin] account purge failed: ${echec}`);
      await remettre();
      throw new HttpError(502, "Deletion not possible right now: see the technical log.");
    }
    let supprimeDeLaBase: boolean;
    try {
      supprimeDeLaBase = await deleteUserFull(base, cible);
    } catch (e) {
      await remettre();
      throw e;
    }
    if (!supprimeDeLaBase) throw new HttpError(404, "User not found");
    if (parti) {
      try {
        await forgetOnMachines(parti);
      } catch (e) {
        dep.journal.error({ err: e }, "[admin] desktop access cleanup (delete) failed");
      }
    }
    let supprime = false;
    let erreur: string | null = null;
    if (avecBac && misDeCote !== null) [supprime, erreur] = await misDeCote.discard();
    auditer(req, "admin.user.delete", { target_user_id: cible, target_username: parti });
    const reponse: Dict = { ok: true, sandbox_deleted: supprime };
    if (erreur) reponse["sandbox_error"] = erreur;
    return reponse;
  }

  /** Account targeted by a suspension: never the operator. */
  async function cibleDeSuspension(req: FastifyRequest): Promise<number> {
    const operateur = requestAccountId(req);
    const cible = targetIdOf(req);
    if (cible === operateur) throw new HttpError(400, "You cannot suspend your own account.");
    if (!(await ligneUtilisateur(base, cible))) throw new HttpError(404, "User not found");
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
        by: requestAccountId(req),
        propagated: bilan.propage,
        sandbox_stopped: bilan.bacArrete,
        tokens_revoked: access.revoked ? access.tokens : access.failure.tokens,
        oauth_revoked: access.revoked ? access.grants : null,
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
      oauth_revoked: access.grants,
    };
  }

  async function reactiverCompte(req: FastifyRequest): Promise<Dict> {
    const cible = await cibleDeSuspension(req);
    await reactiver({ base, maintenant }, cible);
    auditer(req, "admin.user.unsuspend", { target_user_id: cible, by: requestAccountId(req) });
    return { ok: true };
  }

  async function creerCompte(req: FastifyRequest): Promise<Dict> {
    const body = parseBody(req, schemaCorpsCreationCompte);
    const username = body.username.trim();
    const password = body.password.trim();
    const niveau = LEVELS[body.role ?? "user"];
    if (!username || !password) throw new HttpError(400, "Invalid data");
    if (await getUser(base, username)) throw new HttpError(400, "User already exists");
    try {
      await validerNomUtilisateur(base, username);
    } catch (e) {
      if (e instanceof ErreurNomUtilisateur) throw new HttpError(400, e.message);
      throw e;
    }
    validerMotDePasse(password, auth.config());
    const cree = await withKnownGroups(() =>
      createUser(base, username, password, {
        isAdmin: niveau,
        mustChangePwd: 1,
        maintenant: maintenant(),
        groupIds: body.group_ids,
      }),
    );
    auditer(req, "admin.user.create", {
      target_user_id: cree,
      target_username: username,
      role: roleDuNiveau(niveau),
      ...(body.group_ids?.length && { groups: body.group_ids }),
    });
    return { ok: true };
  }

  async function changerRole(req: FastifyRequest): Promise<Dict> {
    const uid = requestAccountId(req);
    const cible = targetIdOf(req);
    const { role } = parseBody(req, schemaCorpsRoleCompte);
    const niveau = LEVELS[role];
    const avant = await ligneUtilisateur(base, cible);
    if (!avant) throw new HttpError(404, "User not found");
    if (cible === uid && niveau !== 1) throw new HttpError(400, "Cannot remove your own admin rights");
    const rattache = await base.get<{ provider_id: string }>(
      "SELECT provider_id FROM user_identities WHERE user_id=?",
      [cible],
    );
    const gere = rattache !== undefined && fournisseursAuRoleGere().has(String(rattache.provider_id));
    if (gere && estPlusHaut(roleDuNiveau(niveau), roleDuNiveau(Number(avant.is_admin))))
      throw new HttpError(
        409,
        "This account's role is given by your identity provider: you can only demote it.",
      );
    await base.ecriture(async (x) => {
      if (niveau !== 1) await exigerAdminLocal(x, { sauf: cible });
      await x.run("UPDATE users SET is_admin=? WHERE id=?", [niveau, cible]);
    });
    rulesChanged(base);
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
    // Unknown account: `ok` reply, with no success line in the journal.
    let change: boolean;
    try {
      change = await resetUserPassword(base, cible, mdp);
    } catch (e) {
      if (e instanceof ErreurSansMotDePasseLocal)
        throw new HttpError(409, "This account has no local password.");
      throw e;
    }
    await leverMinSession(base, cible, maintenant());
    try {
      await dep.revoquer(cible);
    } catch (e) {
      dep.journal.error({ err: e }, "[admin] session_revoked publish failed (reset-password)");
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
    const accounts = await getAllUsersWithGroups(base);
    const managed = fournisseursAuRoleGere();
    const identities = new Map(
      (
        await base.all<{ user_id: number; provider_id: string; ext_username: string | null }>(
          "SELECT user_id, provider_id, ext_username FROM user_identities",
        )
      ).map(({ user_id: id, ...identity }) => [Number(id), identity]),
    );
    const withoutPassword = new Set(
      (
        await base.valeurs<[number]>("SELECT id FROM users WHERE pass_hash=?", [MARQUEUR_SANS_MOT_DE_PASSE])
      ).map(([id]) => Number(id)),
    );
    const users = await inParallel(accounts, 4, async ({ settings: _, ...account }) => {
      const { id, username } = account;
      const identity = identities.get(id) ?? null;
      const folder = sandboxWorkDir(username, id);
      const used = await sandboxUsageBytes(id, folder);
      return {
        ...account,
        sandbox_used_mb: Number(fixedText(used / MO, 2)),
        sandbox_dir: folder,
        identity,
        has_local_password: !withoutPassword.has(id),
        role_managed: identity !== null && managed.has(identity.provider_id),
      };
    });
    return { users };
  }

  async function accesDuCompte(req: FastifyRequest): Promise<Dict> {
    const cible = targetIdOf(req);
    if (!(await ligneUtilisateur(base, cible))) throw new HttpError(404, "User not found");
    const jetons = await listerJetons(base, cible);
    let autorisations: Dict[];
    try {
      autorisations = await listGrants(base, cible, maintenant());
    } catch (e) {
      warnThrottled("[admin] account grants unreadable", e);
      throw new HttpError(503, "Authorizations temporarily unreadable: try again later.");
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
    if (!(await ligneUtilisateur(base, cible))) throw new HttpError(404, "User not found");
    const cut = await revokeAccountAccess(auth, cible);
    if (!cut.revoked) {
      reportRevocationFailure(req, dep.journal, "access_revoke", cut.failure);
      throw new HttpError(503, TOKENS_ONLY_REVOKED);
    }
    auditer(req, "admin.users.access.revoke", {
      target_user_id: cible,
      tokens: cut.tokens,
      oauth: cut.grants,
    });
    return { ok: true, tokens: cut.tokens, oauth: cut.grants };
  }

  /** Name and description of a group body, trimmed (no description: empty). */
  function groupBody(req: FastifyRequest): { nom: string; description: string } {
    const body = parseBody(req, schemaCorpsGroupe);
    return { nom: body.name.trim(), description: (body.description ?? "").trim() };
  }

  async function creerGroupe(req: FastifyRequest): Promise<Dict> {
    const { nom, description } = groupBody(req);
    if (!nom) throw new HttpError(400, "Name required");
    const id = await createGroup(base, nom, description, maintenant());
    auditer(req, "admin.group.create", { group_id: id, group_name: nom });
    return { ok: true, id };
  }

  async function modifierGroupe(req: FastifyRequest): Promise<Dict> {
    const gid = groupIdOf(req);
    const { nom, description } = groupBody(req);
    if (!nom) throw new HttpError(400, "Name required");
    const avant = await getGroup(base, gid);
    if (!(await updateGroup(base, gid, nom, description))) throw new HttpError(404, "Group not found");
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
    const nom = (await getGroup(base, gid))?.["name"] ?? null;
    if (!(await deleteGroup(base, gid, (x) => writeRules(x, `group:${gid}`, {}))))
      throw new HttpError(404, "Group not found");
    rulesChanged(base);
    auditer(req, "admin.group.delete", { group_id: gid, group_name: nom });
    return { ok: true };
  }

  async function groupesDuCompte(req: FastifyRequest): Promise<Dict> {
    const cible = targetIdOf(req);
    const { group_ids: entiers } = parseBody(req, schemaCorpsGroupesCompte);
    if (!(await ligneUtilisateur(base, cible))) throw new HttpError(404, "Account not found");
    const avant = (await getUserGroups(base, cible)).map((g) => Number(g.id));
    await withKnownGroups(() => setUserGroups(base, cible, entiers));
    rulesChanged(base);
    auditer(req, "admin.user.groups", {
      target_user_id: cible,
      before: avant.sort((a, b) => a - b),
      after: [...new Set(entiers)].sort((a, b) => a - b),
    });
    return { ok: true, group_ids: [...new Set(entiers)] };
  }

  async function clientsOauth(_req: FastifyRequest, rep: FastifyReply): Promise<Dict> {
    const t = maintenant();
    const items = (await listClients(base, t)).map((it) => ({
      ...it,
      age_days: Math.floor((t - Number(it["created_at"])) / 86400),
    }));
    void rep.header("Cache-Control", "no-store");
    return { items };
  }

  async function supprimerClientOauth(req: FastifyRequest): Promise<Dict> {
    const { client_id: clientId } = parseParams(req, { query: { client_id: textParam() } }).query;
    if (!(await deleteClient(base, clientId))) throw new HttpError(404, "Client not found.");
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
      route("GET", "/api/admin/users/:target_id/access", accesDuCompte),
      route("POST", "/api/admin/users/:target_id/access/revoke", couperAcces),
      route("GET", "/api/admin/groups", async () => ({ groups: await listGroups(base) })),
      route("POST", "/api/admin/groups", creerGroupe),
      route("PUT", "/api/admin/groups/:group_id", modifierGroupe),
      route("DELETE", "/api/admin/groups/:group_id", supprimerGroupe),
      route("PUT", "/api/admin/users/:target_id/groups", groupesDuCompte),
      route("GET", "/api/admin/oauth/clients", clientsOauth),
      route("DELETE", "/api/admin/oauth/clients", supprimerClientOauth),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-accounts",
  routes: (ctx) =>
    creerFamilleAdminComptes({
      base: ctx.base,
      auth: ctx.auth,
      journal: ctx.journal.child({ domaine: "admin" }),
      revoquer: (uid) => ctx.events.revoquer(uid),
      publierSuspension: async (uid) => (await ctx.events.suspendre(uid)).propage,
      bac: sandboxDriver(),
    }),
};

// SPDX-License-Identifier: MIT
/** apps/core/src/identity/droits.ts — applies the Elpis role and groups from the groups of the SSO token, in one write at sign-in, sessions cut on demotion, audit of the changes. */
import { leverMinSession } from "@elpis/auth";
import { HttpError } from "@elpis/common";
import type { Base, Executeur } from "@elpis/db";
import { auditEvent } from "@elpis/security";

import { rulesChanged } from "../accounts/rights";
import type { Journal } from "../journal";
import {
  adminAdmis,
  decider,
  droitsActifs,
  estPlusHaut,
  NIVEAU_DU_ROLE,
  roleDuNiveau,
  rolesActifs,
} from "./correspondance";
import type { RoleElpis } from "./correspondance";
import { dernierAdminLocal } from "./etat";
import { lireReglagesAuth } from "./reglages";
import type { Fournisseur } from "./reglages";

export interface DependancesDroits {
  readonly base: Base;
  /** Seconds. */
  readonly maintenant: () => number;
  readonly journal: Journal;
  /** Streams cut and runs of the account stopped, in every process (demotion). */
  readonly publierSuspension: (uid: number) => Promise<unknown>;
}

export interface BilanDroits {
  readonly role: { readonly de: RoleElpis; readonly vers: RoleElpis } | null;
  readonly ajoutes: readonly number[];
  readonly retires: readonly number[];
}

interface EtatDroits {
  readonly l: { is_admin: unknown; username: string };
  readonly existants: ReadonlySet<number>;
  readonly membre: ReadonlySet<number>;
}

const disparus = new WeakMap<Base, Set<string>>();

/** Warns once per open database that a group quoted by a provider no longer exists. */
function signalerGroupeDisparu(dep: DependancesDroits, fournisseur: string, groupe: number): void {
  const vus = disparus.get(dep.base) ?? new Set<string>();
  disparus.set(dep.base, vus);
  const cle = `${fournisseur}:${groupe}`;
  if (vus.has(cle)) return;
  vus.add(cle);
  dep.journal.warn(`provider ${fournisseur}: group ${groupe} no longer exists, ignored`);
}

const RIEN: BilanDroits = { role: null, ajoutes: [], retires: [] };

/** Ids of the providers whose roles option is on: the role of their accounts is not changed by hand. */
export function fournisseursAuRoleGere(): ReadonlySet<string> {
  return new Set(
    lireReglagesAuth()
      .providers.filter(rolesActifs)
      .map((p) => p.id),
  );
}

const donneAdmin = (f: Fournisseur): boolean => f.roles.enabled && f.roles.admin_groups.length > 0;

const trier = (l: readonly string[]): string[] => [...l].sort();

/** What gives an administrator mapping its meaning: the groups and how they are read. */
function sensAdmin(f: Fournisseur): string {
  return JSON.stringify([
    trier(f.roles.admin_groups),
    [f.groups_claim, trier(f.required_acr), trier(f.required_amr), trier(f.mfa_acr)],
  ]);
}

/** 400 when the saved provider gives the administrator role without an enforced second factor; 409 when the meaning of the administrator mapping is new or changed and not explicitly confirmed. */
export function exigerConfirmationAdmin(
  actuel: Fournisseur | null,
  nouveau: Fournisseur,
  confirme: boolean,
): void {
  if (!donneAdmin(nouveau)) return;
  if (!adminAdmis(nouveau))
    throw new HttpError(
      400,
      "An administrator group requires this provider to enforce a second factor: a possession or " +
        "inherence method (for example 'otp'), 'mfa' or 'mca' in the methods (amr), or at least one " +
        "level that proves a second factor (acr).",
    );
  const identique = actuel !== null && donneAdmin(actuel) && sensAdmin(actuel) === sensAdmin(nouveau);
  if (!identique && !confirme)
    throw new HttpError(409, "Confirm that the members of these groups become administrators.");
}

/** Applies the token's groups to account `uid` linked to the provider; `connexion` may promote and add, `retrait` only demote and remove (first sign-in of an account linked by proof); unreadable groups change nothing. */
export async function appliquerDroits(
  dep: DependancesDroits,
  e: {
    readonly fournisseur: Fournisseur;
    readonly uid: number;
    /** Groups of the token; `null`: unreadable. */
    readonly groupes: readonly string[] | null;
    readonly mode: "connexion" | "retrait";
    /** False: the token received does not prove a second factor; an administrator group received then changes nothing. */
    readonly secondFacteur?: boolean;
    readonly ip?: string | null;
  },
): Promise<BilanDroits> {
  const montee = e.mode === "connexion";
  const f = e.fournisseur;
  if (!droitsActifs(f)) return RIEN;
  if (e.secondFacteur === false) {
    const admins = f.roles.admin_groups.filter((g) => e.groupes?.includes(g) === true);
    if (adminAdmis(f) && admins.length > 0) return RIEN;
  }
  const decision = decider(f, e.groupes);
  if (decision === null) {
    dep.journal.warn(`provider ${f.id}: unreadable membership, account role and groups left unchanged`);
    return RIEN;
  }
  const gerees = decision.groupes === null ? [] : [...decision.groupes.keys()];
  const lire = async (x: Executeur): Promise<EtatDroits | null> => {
    const l = await x.get<{ is_admin: unknown; username: string }>(
      "SELECT is_admin, username FROM users WHERE id=?",
      [e.uid],
    );
    if (l === undefined) return null;
    if (decision.groupes === null) return { l, existants: new Set(), membre: new Set() };
    const existants = new Set(
      (
        await x.valeurs<[unknown]>(
          `SELECT id FROM "groups" WHERE id IN (${gerees.map(() => "?").join(",")})`,
          gerees,
        )
      ).map(([g]) => Number(g)),
    );
    const membre = new Set(
      (await x.valeurs<[unknown]>("SELECT group_id FROM user_groups WHERE user_id=?", [e.uid])).map(([g]) =>
        Number(g),
      ),
    );
    return { l, existants, membre };
  };
  const roleVoulu = (l: EtatDroits["l"]): RoleElpis | null => {
    const actuel = roleDuNiveau(Number(l.is_admin));
    const voulu = decision.role;
    return voulu !== null && voulu !== actuel && (montee || !estPlusHaut(voulu, actuel)) ? voulu : null;
  };
  const groupeAChanger = (g: number, doit: boolean, lu: EtatDroits): boolean =>
    lu.existants.has(g) && doit !== lu.membre.has(g) && (doit ? montee : true);
  const vu = await lire(dep.base);
  if (vu === null) return RIEN;
  for (const g of gerees) if (!vu.existants.has(g)) signalerGroupeDisparu(dep, f.id, g);
  if (
    roleVoulu(vu.l) === null &&
    ![...(decision.groupes ?? [])].some(([g, doit]) => groupeAChanger(g, doit, vu))
  )
    return RIEN;
  const t = dep.maintenant();
  const { bilan, nom } = await dep.base.ecriture(async (x) => {
    const lu = await lire(x);
    if (lu === null) return { bilan: RIEN, nom: null };
    const { l } = lu;
    let role: BilanDroits["role"] = null;
    const actuel = roleDuNiveau(Number(l.is_admin));
    const voulu = roleVoulu(l);
    if (voulu !== null) {
      const permis = actuel !== "admin" || voulu === "admin" || !(await dernierAdminLocal(x, e.uid));
      if (permis) {
        const pose = await x.run("UPDATE users SET is_admin=? WHERE id=? AND is_admin=?", [
          NIVEAU_DU_ROLE[voulu],
          e.uid,
          Number(l.is_admin),
        ]);
        if (pose.changes > 0) {
          role = { de: actuel, vers: voulu };
          if (!estPlusHaut(voulu, actuel)) await leverMinSession(x, e.uid, t);
        }
      } else dep.journal.warn(`provider ${f.id}: demotion refused, last local administrator`);
    }
    const ajoutes: number[] = [];
    const retires: number[] = [];
    if (decision.groupes !== null)
      for (const [g, doit] of decision.groupes) {
        if (!groupeAChanger(g, doit, lu)) continue;
        if (doit) {
          await x.run("INSERT INTO user_groups(user_id, group_id) VALUES(?,?)", [e.uid, g]);
          ajoutes.push(g);
        } else {
          await x.run("DELETE FROM user_groups WHERE user_id=? AND group_id=?", [e.uid, g]);
          retires.push(g);
        }
      }
    return { bilan: { role, ajoutes, retires }, nom: String(l.username) };
  });
  if (bilan.role === null && bilan.ajoutes.length === 0 && bilan.retires.length === 0) return bilan;
  rulesChanged(dep.base);
  const base = { target_user_id: e.uid, provider_id: f.id };
  if (bilan.role !== null)
    auditEvent({
      userId: e.uid,
      username: nom,
      action: "auth.role.sync",
      ip: e.ip ?? null,
      details: { ...base, from: bilan.role.de, to: bilan.role.vers },
    });
  if (bilan.ajoutes.length > 0 || bilan.retires.length > 0)
    auditEvent({
      userId: e.uid,
      username: nom,
      action: "auth.groups.sync",
      ip: e.ip ?? null,
      details: { ...base, added: bilan.ajoutes, removed: bilan.retires },
    });
  if (bilan.role !== null && !estPlusHaut(bilan.role.vers, bilan.role.de)) {
    try {
      await dep.publierSuspension(e.uid);
    } catch (err) {
      dep.journal.warn({ err }, `provider ${f.id}: stream cut for a demoted account not published`);
    }
  }
  return bilan;
}

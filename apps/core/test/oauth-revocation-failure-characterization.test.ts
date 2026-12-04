// SPDX-License-Identifier: MIT
/** apps/core/test/oauth-revocation-failure-characterization.test.ts — callers of the account access revocation when the OAuth revocation fails: reply, journal, audit, tool tokens, account state. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  creerGardes,
  creerJeton,
  createUser,
  dependancesParDefaut,
  installerAuth,
  ligneUtilisateur,
  signerSession,
  verifyUser,
} from "@elpis/auth";
import type { DependancesAuth, DependancesJetons } from "@elpis/auth";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configureAudit, oublierConfigurationAudit } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { creerFamilleComptes } from "../src/accounts/routes";
import { creerFamilleAdminComptes } from "../src/admin/routes-comptes";
import { creerFamilleAdminRattachement } from "../src/admin/routes-rattachement";
import { creerFamilleAdminSecurite } from "../src/admin/routes-securite";
import { ancreIdentite } from "../src/identity/ancre";
import { resoudreIdentite } from "../src/identity/provisionnement";
import type { DependancesProvisionnement, ProfilIdentite } from "../src/identity/provisionnement";
import { preparerRattachement, prouverEtRattacher, rattacher } from "../src/identity/rattachement";
import { validerFournisseur } from "../src/identity/reglages";
import { Journal } from "../src/journal";
import { appTest, lignesAuditRecentes } from "./aides";
import { oidcValide } from "./identity/aides";

const T0 = 1_800_000_000;
const SECRET = "test-session-secret-0123456789abcdef";
const COOKIE = "mcpwebui_session";
const OAUTH_DOWN = "oauth store unavailable";
const ISSUER_URL = "https://idp.example.lan/realms/elpis";
const PROVIDER = validerFournisseur(
  oidcValide({ id: "sso", required_groups: ["elpis"], issuer: ISSUER_URL }),
);
const PROFILE: ProfilIdentite = { subject: "sub-alice", issuer: `oidc:${ISSUER_URL}`, extUsername: "alice" };

let t: BaseDeTest;
let dir: string;
let records: string[];
let oauthCalls: number[];
let published: (number | null)[];
let root: Journal;
let auth: DependancesAuth & DependancesJetons;
let chef = 0;
let alice = 0;

/** Journal records written since the last call: level and message, then the first line of the attached error. */
function takeJournal(): string[] {
  const out = records.map((r) => {
    const [head = "", cause] = r.split("\n");
    const line = head.replace(/^\S+ /u, "");
    return cause === undefined ? line : `${line} | ${cause.trim()}`;
  });
  records.length = 0;
  return out;
}

/** Audit rows of one action, newest first: author and details. */
function auditRows(action: string): unknown[] {
  return lignesAuditRecentes({ actionPrefix: action })
    .filter((l) => l["action"] === action)
    .map((l) => ({ user_id: l["user_id"], details: l["details"] }));
}

async function toolTokens(uid: number): Promise<number> {
  const [row] = await t.base.valeurs<[number]>("SELECT COUNT(*) FROM tool_tokens WHERE user_id=?", [uid]);
  return Number(row?.[0]);
}

async function identities(): Promise<Record<string, unknown>[]> {
  return t.base.all<Record<string, unknown>>(
    "SELECT user_id, provider_id, subject, linked_by FROM user_identities ORDER BY id",
  );
}

/** Message of a rejection and of its cause. */
async function rejection(p: Promise<unknown>): Promise<[string, string]> {
  try {
    await p;
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    return [e.message, e.cause instanceof Error ? e.cause.message : String(e.cause)];
  }
  throw new Error("the promise was fulfilled");
}

function sessionCookie(uid: number): string {
  return `${COOKIE}=${signerSession({ user_id: uid, _login_ts: T0 }, SECRET, T0)}`;
}

/** Console app with the account, security and identity-link families; every request is made by `chef`. */
async function consoleApp(): Promise<FastifyInstance> {
  const journal = root.child({ domaine: "admin" });
  const revoquer = async (uid: number | null): Promise<void> => void published.push(uid);
  const app = await appTest({
    mode: "admin",
    journal: root,
    familles: [
      creerFamilleAdminComptes({
        base: t.base,
        auth,
        journal,
        revoquer,
        publierSuspension: async () => true,
      }),
      creerFamilleAdminSecurite({ base: t.base, auth, journal, revoquer, diffuser: async () => undefined }),
      creerFamilleAdminRattachement({ base: t.base, auth, journal, revoquer }),
    ],
    gardes: {
      admin: (req) => {
        req.utilisateur = { id: chef, username: "chef" };
      },
    },
  });
  records.length = 0;
  return app;
}

async function mainApp(): Promise<FastifyInstance> {
  const app = await appTest({
    mode: "main",
    journal: root,
    extensions: [(instance) => installerAuth(instance, auth)],
    familles: [
      creerFamilleComptes({
        auth,
        racine: dir,
        mandataires: [],
        journal: root.child({ domaine: "comptes" }),
        mode: "main",
      }),
    ],
    gardes: creerGardes(auth),
  });
  records.length = 0;
  return app;
}

function provisioning(): DependancesProvisionnement {
  return {
    base: t.base,
    acces: auth,
    maintenant: () => T0,
    publierSuspension: async () => true,
    revoquer: async (uid) => void published.push(uid),
    journal: root.child({ domaine: "identite" }),
  };
}

async function prepareLink(waiver: boolean): Promise<void> {
  const r = await t.base.ecriture((x) =>
    preparerRattachement(x, {
      uid: alice,
      fournisseurId: PROVIDER.id,
      ancre: ancreIdentite(PROVIDER),
      attendu: "alice",
      dispense: waiver,
      confirmeAdmin: false,
      par: chef,
      t: T0,
    }),
  );
  if ("raison" in r) throw new Error(r.raison);
}

beforeEach(async () => {
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  dir = mkdtempSync(join(tmpdir(), "elpis-oauth-revocation-"));
  configureAudit({ service: "admin", auditDir: join(dir, "audit"), hmacKeyPath: join(dir, "no-key") });
  records = [];
  oauthCalls = [];
  published = [];
  root = new Journal({ niveau: "trace", sortie: (l) => records.push(l) });
  const accounts = root.child({ domaine: "comptes" });
  auth = {
    ...dependancesParDefaut(t.base),
    config: () => ({}),
    attributsCookie: () => ({ cookie_name: COOKIE, same_site: "lax", https_only: false, max_age: 86_400 }),
    secret: () => SECRET,
    jetonService: () => "",
    maintenant: () => T0,
    // The account journal, as `composer` wires these two.
    avertir: (message, error) => accounts.warn({ err: error }, message),
    informer: (message) => accounts.info(message),
    revoquerOauth: async (uid) => {
      oauthCalls.push(uid);
      throw new Error(OAUTH_DOWN);
    },
  };
  chef = await createUser(t.base, "chef", "Chef-pass-1", { isAdmin: 1, maintenant: T0 });
  alice = await createUser(t.base, "alice", "Alice-pass-1", { maintenant: T0 });
  await creerJeton(auth, alice, "tools", "t", ["fs"], 5);
  records.length = 0;
});

afterEach(async () => {
  oublierConfigurationAudit();
  await t.fermer();
  rmSync(dir, { recursive: true, force: true });
});

describe("routes that revoke an account's access while the OAuth revocation fails", () => {
  const warning = (): string =>
    `WARNING [comptes] [tokens] révocation OAuth du compte ${alice} impossible | Error: ${OAUTH_DOWN}`;
  const summary = (): string =>
    `INFO [comptes] [tokens] compte ${alice} : 1 jeton(s) et 0 application(s) révoqués`;

  it("own password change: 200, password changed, tool tokens deleted, a warning and a summary counting 0 applications", async () => {
    const app = await mainApp();
    try {
      const r = await app.inject({
        method: "POST",
        url: "/api/users/change-password",
        headers: { host: "lan.test:8000", cookie: sessionCookie(alice) },
        payload: { old_password: "Alice-pass-1", new_password: "Newpass-123" },
      });
      expect([r.statusCode, r.json()]).toEqual([200, { ok: true }]);
      expect(await verifyUser(t.base, "alice", "Newpass-123")).toBe(alice);
      expect(await toolTokens(alice)).toBe(0);
      expect(oauthCalls).toEqual([alice]);
      expect(takeJournal()).toEqual([warning(), summary()]);
      expect(auditRows("auth.password.change")).toEqual([{ user_id: alice, details: {} }]);
    } finally {
      await app.close();
    }
  });

  it("suspension: 200 with oauth_revoked 0, account suspended, tool tokens deleted, audited with oauth_revoked 0", async () => {
    const app = await consoleApp();
    try {
      const r = await app.inject({ method: "POST", url: `/api/admin/users/${alice}/suspend` });
      expect([r.statusCode, r.json()]).toEqual([
        200,
        { ok: true, propagated: true, tokens_revoked: 1, oauth_revoked: 0 },
      ]);
      expect(await ligneUtilisateur(t.base, alice)).toMatchObject({
        suspended_at: T0,
        suspended_by: "admin",
      });
      expect(await toolTokens(alice)).toBe(0);
      expect(oauthCalls).toEqual([alice]);
      expect(takeJournal()).toEqual([
        warning(),
        summary(),
        `WARNING [admin] [admin] destruction du conteneur user_id=${alice} à la suspension : pas de pilote de bac à sable dans ce process`,
      ]);
      expect(auditRows("admin.user.suspend")).toEqual([
        {
          user_id: chef,
          details: {
            target_user_id: alice,
            by: chef,
            propagated: true,
            sandbox_stopped: false,
            tokens_revoked: 1,
            oauth_revoked: 0,
          },
        },
      ]);
    } finally {
      await app.close();
    }
  });

  it("password reset by an administrator: 200, password reset, sessions cut, tool tokens deleted, audited", async () => {
    const app = await consoleApp();
    try {
      const r = await app.inject({
        method: "POST",
        url: "/api/admin/reset-password",
        payload: { target_id: alice, new_password: "Reset-pass-1" },
      });
      expect([r.statusCode, r.json()]).toEqual([200, { ok: true }]);
      expect(await verifyUser(t.base, "alice", "Reset-pass-1")).toBe(alice);
      expect(await ligneUtilisateur(t.base, alice)).toMatchObject({ must_change_pwd: 1, session_min_ts: T0 });
      expect(published).toEqual([alice]);
      expect(await toolTokens(alice)).toBe(0);
      expect(oauthCalls).toEqual([alice]);
      expect(takeJournal()).toEqual([warning(), summary()]);
      expect(auditRows("admin.user.password_reset")).toEqual([
        { user_id: chef, details: { target_user_id: alice, must_change: true } },
      ]);
    } finally {
      await app.close();
    }
  });

  it("access revocation from the accounts page: 200 counting 0 applications, audited with oauth 0", async () => {
    const app = await consoleApp();
    try {
      const r = await app.inject({ method: "POST", url: `/api/admin/users/${alice}/access/revoke` });
      expect([r.statusCode, r.json()]).toEqual([200, { ok: true, tokens: 1, oauth: 0 }]);
      expect(await toolTokens(alice)).toBe(0);
      expect(oauthCalls).toEqual([alice]);
      expect(takeJournal()).toEqual([warning(), summary()]);
      expect(auditRows("admin.users.access.revoke")).toEqual([
        { user_id: chef, details: { target_user_id: alice, tokens: 1, oauth: 0 } },
      ]);
    } finally {
      await app.close();
    }
  });

  it("session revocation of one account (security page): 200, journal and audit count oauth 0", async () => {
    const app = await consoleApp();
    try {
      const r = await app.inject({
        method: "POST",
        url: `/api/admin/security/sessions/revoke-user/${alice}`,
      });
      expect([r.statusCode, r.json()]).toEqual([
        200,
        { ok: true, user_id: alice, session_min_ts: T0, username: "alice" },
      ]);
      expect(await ligneUtilisateur(t.base, alice)).toMatchObject({ session_min_ts: T0 });
      expect(published).toEqual([alice]);
      expect(await toolTokens(alice)).toBe(0);
      expect(oauthCalls).toEqual([alice]);
      expect(takeJournal()).toEqual([
        warning(),
        summary(),
        `WARNING [admin] [security] per-user session revocation: uid=${alice} revoked by uid=${chef} (jetons=1, oauth=0)`,
      ]);
      expect(auditRows("admin.security.sessions.revoke_user")).toEqual([
        {
          user_id: chef,
          details: { target_user_id: alice, session_min_ts: T0, tokens_revoked: 1, oauth_revoked: 0 },
        },
      ]);
    } finally {
      await app.close();
    }
  });

  it("identity detach by an administrator: detached, audited and streams cut, then a 500", async () => {
    const linked = await t.base.ecriture((x) =>
      rattacher(
        x,
        alice,
        { fournisseurId: "sso", subject: "sub-alice", issuer: ancreIdentite(PROVIDER), extUsername: "alice" },
        { par: "auto", confirmeAdmin: false, t: T0 },
      ),
    );
    expect(linked).toBeNull();
    const app = await consoleApp();
    try {
      const r = await app.inject({
        method: "POST",
        url: `/api/admin/users/${alice}/identity/detach`,
        payload: { new_password: "Temp-pass-1" },
      });
      expect([r.statusCode, r.headers["content-type"], r.body]).toEqual([
        500,
        "text/plain; charset=utf-8",
        "Internal Server Error",
      ]);
      expect(await identities()).toEqual([]);
      expect(await verifyUser(t.base, "alice", "Temp-pass-1")).toBe(alice);
      expect(await ligneUtilisateur(t.base, alice)).toMatchObject({ must_change_pwd: 1, session_min_ts: T0 });
      expect(published).toEqual([alice]);
      expect(await toolTokens(alice)).toBe(0);
      expect(oauthCalls).toEqual([alice]);
      expect(takeJournal()).toEqual([
        warning(),
        `ERROR [admin] [identite] révocation des accès OAuth (rattachement) échouée | Error: ${OAUTH_DOWN}`,
        `ERROR 500 sur POST /api/admin/users/${alice}/identity/detach | Error: OAuth access revocation failed`,
      ]);
      expect(auditRows("auth.identity.unlink")).toEqual([
        { user_id: chef, details: { target_user_id: alice, provider_id: "sso", by: `admin:${chef}` } },
      ]);
    } finally {
      await app.close();
    }
  });
});

describe("identity links whose OAuth revocation fails", () => {
  const warning = (): string =>
    `WARNING [comptes] [tokens] révocation OAuth du compte ${alice} impossible | Error: ${OAUTH_DOWN}`;
  const linkError = (): string =>
    `ERROR [identite] [identite] révocation des accès OAuth (rattachement) échouée | Error: ${OAUTH_DOWN}`;

  it("link with a waiver at sign-in: identity written, password removed, tool tokens deleted; the resolution rejects, streams kept, nothing audited", async () => {
    await prepareLink(true);
    records.length = 0;
    const r = resoudreIdentite(provisioning(), {
      fournisseur: PROVIDER,
      profil: PROFILE,
      appartenance: "oui",
      maintenant: T0,
    });
    expect(await rejection(r)).toEqual(["OAuth access revocation failed", OAUTH_DOWN]);
    expect(await identities()).toEqual([
      { user_id: alice, provider_id: "sso", subject: "sub-alice", linked_by: `prelink:${chef}` },
    ]);
    expect(await ligneUtilisateur(t.base, alice)).toMatchObject({ pass_hash: "!", session_min_ts: T0 });
    expect(await t.base.valeurs("SELECT id FROM auth_prelinks")).toEqual([]);
    expect(await toolTokens(alice)).toBe(0);
    expect(oauthCalls).toEqual([alice]);
    expect(published).toEqual([]);
    expect(takeJournal()).toEqual([warning(), linkError()]);
    expect(lignesAuditRecentes()).toEqual([]);
  });

  it("link after the holder's password proof: identity written, password removed, tool tokens deleted; the proof rejects, streams kept, nothing audited", async () => {
    await prepareLink(false);
    const pending = await resoudreIdentite(provisioning(), {
      fournisseur: PROVIDER,
      profil: PROFILE,
      appartenance: "oui",
      maintenant: T0,
    });
    if (pending.type !== "preuve") throw new Error(`unexpected resolution ${pending.type}`);
    records.length = 0;
    const r = prouverEtRattacher(provisioning(), {
      fournisseur: PROVIDER,
      prelinkId: pending.prelinkId,
      profil: PROFILE,
      appartenance: "oui",
      motDePasse: "Alice-pass-1",
      ip: null,
    });
    expect(await rejection(r)).toEqual(["OAuth access revocation failed", OAUTH_DOWN]);
    expect(await identities()).toEqual([
      { user_id: alice, provider_id: "sso", subject: "sub-alice", linked_by: "proof" },
    ]);
    expect(await ligneUtilisateur(t.base, alice)).toMatchObject({ pass_hash: "!", session_min_ts: T0 });
    expect(await t.base.valeurs("SELECT id FROM auth_prelinks")).toEqual([]);
    expect(await toolTokens(alice)).toBe(0);
    expect(oauthCalls).toEqual([alice]);
    expect(published).toEqual([]);
    expect(takeJournal()).toEqual([warning(), linkError()]);
    expect(lignesAuditRecentes()).toEqual([]);
  });
});

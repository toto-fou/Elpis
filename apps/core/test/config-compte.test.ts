// SPDX-License-Identifier: MIT
/** apps/core/test/config-compte.test.ts — `/api/config` rejoué (vecteurs) ; sections rendues, uid de session, portes de session réelles. */
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUser, dependancesParDefaut, installerAuth, Session, signerSession } from "@elpis/auth";
import type { DependancesAuth } from "@elpis/auth";
import { parseJsonLongInts, stringifyExactInts } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerFamilleConfig, sessionUidAny, uidDeSession } from "../src/accounts/http-routes";
import { appTest } from "./aides";

/** Read with `parseJsonLongInts`: the config of step 25 holds an integer beyond 2^53, sent with its digits. */
const V = parseJsonLongInts(
  readFileSync(new URL("./vecteurs/config-compte.json", import.meta.url), "utf-8"),
) as {
  comptes: [string, number][];
  instance: string;
  sessions: Record<string, unknown>[];
  etapes: [string, string | null, unknown?][];
  ids: Record<string, number>;
  uids: (number | null)[];
  reponses: ({ statut: number; corps: string; cache: string | null } | null)[];
  fichiers: Record<string, string>;
};
const MOTEURS = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);

/** Écarts voulus : les clés héritées `uid` et `user` ne sont plus une identité, seul `user_id` compte. */
const SESSIONS_SANS_USER_ID = new Set([11, 12, 13]);

describe("uid de session (vecteurs)", () => {
  it("clé `user_id` seule, entier strictement positif ; `uid` et `user` hérités refusés", () => {
    for (const [i, s] of V.sessions.entries()) {
      const uid = uidDeSession((cle) => s[cle]) ?? null;
      expect(uid, `session ${i}`).toBe(V.uids[i]);
    }
  });
});

describe.each(MOTEURS)("/api/config (%s)", (moteur) => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let dossier: string;
  let restaurer: () => void;

  beforeAll(async () => {
    t = ouvrirBaseDeTest(moteur);
    await initialiserBase(t.base);
    for (const [nom, admin] of V.comptes) await createUser(t.base, nom, `mdp-${nom}`, { isAdmin: admin });
    dossier = mkdtempSync(join(tmpdir(), "elpis-config-compte-"));
    restaurer = surchargerConfig({ CONFIG_JSON_PATH: join(dossier, "config.json") });
    const auth = dependancesParDefaut(t.base);
    app = await appTest({
      familles: [
        creerFamilleConfig({
          auth,
          racine: dossier,
          uidSession: async (req) =>
            req.headers["x-uid"] === undefined ? null : Number(req.headers["x-uid"]),
        }),
      ],
      extensions: [(a) => installerAuth(a, auth)],
    });
  });

  afterAll(async () => {
    restaurer();
    await app.close();
    await t.fermer();
    rmSync(dossier, { recursive: true, force: true });
  });

  it("rejoue les étapes : mêmes réponses au texte près, mêmes fichiers écrits (vecteurs)", async () => {
    const instance = join(dossier, "config.json");
    writeFileSync(instance, V.instance);
    for (const [i, [nom, methode, corps]] of V.etapes.entries()) {
      if (nom === "<instance>") {
        if (methode === null) unlinkSync(instance);
        else writeFileSync(instance, methode);
        continue;
      }
      const entetes: Record<string, string> = {};
      if (nom !== "anonyme") entetes["x-uid"] = String(V.ids[nom]);
      let charge: string | undefined;
      if (typeof corps === "string" && corps.startsWith("<<")) charge = corps.slice(2, -2);
      else if (corps !== null && corps !== undefined) charge = stringifyExactInts(corps);
      if (charge !== undefined) entetes["content-type"] = "application/json";
      const r = await app.inject({
        method: methode as "GET" | "PUT",
        url: "/api/config",
        headers: entetes,
        payload: charge,
      });
      const obtenu = {
        statut: r.statusCode,
        corps: r.body.replaceAll(dossier, "<R>"),
        cache: (r.headers["cache-control"] as string | undefined) ?? null,
      };
      expect(obtenu, `étape ${i}`).toEqual(V.reponses[i]);
    }
    const dossierConfigs = join(dossier, "user_db", "configs");
    const fichiers = Object.fromEntries(
      readdirSync(dossierConfigs)
        .sort()
        .map((f) => [f, readFileSync(join(dossierConfigs, f), "utf-8")]),
    );
    expect(fichiers).toEqual(V.fichiers);
  });

  it("metrics.scrape_token n'est ni recopié dans le fichier du compte ni rendu, même présent dans un ancien fichier", async () => {
    const instance = join(dossier, "config.json");
    const uid = Object.values(V.ids)[0] ?? 0;
    const fichier = join(dossier, "user_db", "configs", `${uid}.json`);
    const sauvegarde = readFileSync(instance, "utf-8");
    const avant = existsSync(fichier) ? readFileSync(fichier, "utf-8") : null;
    const lire = async (): Promise<string> =>
      (await app.inject({ method: "GET", url: "/api/config", headers: { "x-uid": String(uid) } })).body;
    try {
      writeFileSync(instance, JSON.stringify({ metrics: { scrape_token: "jeton-prometheus" } }));
      rmSync(fichier, { force: true });
      expect(await lire()).not.toContain("jeton-prometheus");
      expect(readFileSync(fichier, "utf-8")).not.toContain("jeton-prometheus");
      writeFileSync(fichier, JSON.stringify({ metrics: { scrape_token: "jeton-prometheus", x: 1 } }));
      const corps = await lire();
      expect(corps).not.toContain("jeton-prometheus");
      expect(JSON.parse(corps)).toMatchObject({ config: {} });
    } finally {
      writeFileSync(instance, sauvegarde);
      if (avant === null) rmSync(fichier, { force: true });
      else writeFileSync(fichier, avant);
    }
  });
});

describe("`_session_uid_any` sur une vraie session", () => {
  let t: BaseDeTest;
  let auth: DependancesAuth;
  let uid: number;
  let dossier: string;
  let restaurer: () => void;

  beforeAll(async () => {
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    uid = await createUser(t.base, "dora", "mdp-dora", { isAdmin: 0 });
    auth = { ...dependancesParDefaut(t.base), secret: () => "secret-de-test" };
    dossier = mkdtempSync(join(tmpdir(), "elpis-config-session-"));
    restaurer = surchargerConfig({ CONFIG_JSON_PATH: join(dossier, "config.json") });
  });

  afterAll(async () => {
    restaurer();
    await t.fermer();
    rmSync(dossier, { recursive: true, force: true });
  });

  it("GET /api/config avec un vrai cookie : clés de la session dans l'ordre du cookie", async () => {
    const app = await appTest({
      familles: [creerFamilleConfig({ auth, racine: dossier })],
      extensions: [(a) => installerAuth(a, auth)],
    });
    try {
      const t0 = Date.now() / 1000;
      const session = { user_id: uid, _login_ts: t0 - 10, _sid: "sid-de-test", csrf: "x" };
      const cookie = `mcpwebui_session=${signerSession(session, "secret-de-test", t0)}`;
      const r = await app.inject({ method: "GET", url: "/api/config", headers: { cookie } });
      expect(r.statusCode).toBe(200);
      expect((r.json() as { session_keys: string[] }).session_keys).toEqual([
        "user_id",
        "_login_ts",
        "_sid",
        "csrf",
      ]);
      const sans = await app.inject({ method: "GET", url: "/api/config" });
      expect([sans.statusCode, sans.json()]).toEqual([401, { detail: "not logged in" }]);
    } finally {
      await app.close();
    }
  });

  const requete = (donnees: Record<string, unknown>, method = "GET"): FastifyRequest =>
    ({ session: new Session(donnees), method, url: "/api/config" }) as unknown as FastifyRequest;

  it("session valide, `uid` hérité refusé, portes de validité, mot de passe à changer sur une écriture seulement", async () => {
    const maintenant = Date.now() / 1000;
    expect(await sessionUidAny(requete({ user_id: uid, _login_ts: maintenant }), auth)).toBe(uid);
    expect(await sessionUidAny(requete({ uid: String(uid), _login_ts: maintenant }), auth)).toBeNull();
    expect(await sessionUidAny(requete({ user: uid, _login_ts: maintenant }), auth)).toBeNull();
    expect(await sessionUidAny(requete({ user_id: uid }), auth)).toBeNull();
    expect(
      await sessionUidAny(requete({ user_id: uid, _login_ts: maintenant - 10 * 86400 }), auth),
    ).toBeNull();
    expect(await sessionUidAny(requete({ user_id: "x", uid, _login_ts: maintenant }), auth)).toBeNull();
    await t.base.run("UPDATE users SET must_change_pwd=1 WHERE id=?", [uid]);
    expect(await sessionUidAny(requete({ user_id: uid, _login_ts: maintenant }), auth)).toBe(uid);
    expect(await sessionUidAny(requete({ user_id: uid, _login_ts: maintenant }, "PUT"), auth)).toBeNull();
  });

  it("a must_change_pwd that is neither 0 nor 1 forces the change like the guard says (null and 0 do not)", async () => {
    const maintenant = Date.now() / 1000;
    const put = (): Promise<number | null> =>
      sessionUidAny(requete({ user_id: uid, _login_ts: maintenant }, "PUT"), auth);
    for (const [value, expected] of [
      [2, null],
      ["yes", null],
      [0, uid],
    ] as const) {
      await t.base.run("UPDATE users SET must_change_pwd=? WHERE id=?", [value, uid]);
      expect(await put(), String(value)).toBe(expected);
    }
    await t.base.run("UPDATE users SET must_change_pwd=0 WHERE id=?", [uid]);
  });

  it("a failed account read on a write is a 503 (never let through, never a sign-out)", async () => {
    const maintenant = Date.now() / 1000;
    await t.base.run("UPDATE users SET must_change_pwd=0 WHERE id=?", [uid]);
    const base = Object.create(t.base, {
      get: {
        value: (sql: string, params: Parameters<typeof t.base.get>[1]) =>
          sql.startsWith("SELECT * FROM users")
            ? Promise.reject(new Error("base indisponible"))
            : t.base.get(sql, params),
      },
    }) as typeof t.base;
    const panne = { ...auth, base } as DependancesAuth;
    await expect(
      sessionUidAny(requete({ user_id: uid, _login_ts: maintenant }, "PUT"), panne),
    ).rejects.toMatchObject({
      statusCode: 503,
    });
    expect(await sessionUidAny(requete({ user_id: uid, _login_ts: maintenant }), panne)).toBe(uid);
  });
});

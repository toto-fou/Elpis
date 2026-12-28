// SPDX-License-Identifier: MIT
/** apps/core/test/bascule-session.test.ts — cutover des sessions (décision 3, E80) : un cookie de l'ancien format est refusé proprement par main et admin, sans trace au journal ; la reconnexion pose un cookie TS qui le remplace. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { analyserMandataires, createUser, dependancesParDefaut, lireSession } from "@elpis/auth";
import type { DependancesAuth, DependancesJetons } from "@elpis/auth";
import { invalidateConfigCache, overrideConfig } from "@elpis/config";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { forgetAuditConfiguration } from "@elpis/security";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { composeCore } from "../src/composition";
import { installerCrochetJournal } from "../src/journal";
import { installerRelaisModeles } from "../src/llm/cache-modeles";
import { installerDiffusion } from "../src/llm/ports";
import { logLine } from "../src/events/shared-log";
import type { LigneJournal } from "../src/events/systeme";
import { accessLog } from "../src/observability/access-log";
import { appTest, journalMuet, lignesJournal } from "./aides";

const V = JSON.parse(
  readFileSync(new URL("./vecteurs/legacy-session-cookie.json", import.meta.url), "utf-8"),
) as {
  secret: string;
  t: number;
  set_cookie: string;
  valeur: string;
  logout_cookie_illisible: [number, unknown, string[]];
  cookie_ts: string;
};
const NOM = "mcpwebui_session";
const ANCIEN = `${NOM}=${V.valeur}`;
const MOT_DE_PASSE = "mot-de-passe-de-la-bascule-1";
/** Fragments du cookie de l'ancien format qui ne doivent apparaître dans aucun journal. */
const FRAGMENTS = [V.valeur, ...V.valeur.split(".").filter((f) => f.length >= 6)];

/** Attributs d'un Set-Cookie, valeur retirée. */
const attributs = (entete: string): string => entete.split(";").slice(1).join(";").trim();

describe("cutover des sessions : cookie de l'ancien format présenté au core TS", () => {
  let dossier: string;
  let t: BaseDeTest;
  let restaurer: () => void;
  const apps: Partial<Record<"main" | "admin", FastifyInstance>> = {};
  const fermetures: (() => Promise<void> | void)[] = [];
  const acces: string[] = [];
  let debutJournal = 0;
  const auditAvant = process.env["ELPIS_AUDIT_DIR"];

  beforeAll(async () => {
    debutJournal = lignesJournal.length;
    dossier = mkdtempSync(join(tmpdir(), "elpis-bascule-session-"));
    writeFileSync(join(dossier, "config.json"), "{}");
    process.env["ELPIS_AUDIT_DIR"] = join(dossier, "audit");
    restaurer = overrideConfig({ CONFIG_JSON_PATH: join(dossier, "config.json") });
    invalidateConfigCache();
    t = ouvrirBaseDeTest("sqlite");
    await initDb(t.base);
    expect(await createUser(t.base, "alice", MOT_DE_PASSE, { maintenant: V.t })).toBe(1);
    const dep: DependancesAuth & DependancesJetons = {
      ...dependancesParDefaut(t.base),
      config: () => ({}),
      attributsCookie: () => ({ cookie_name: NOM, same_site: "lax", https_only: false, max_age: 86400 }),
      secret: () => V.secret,
      jetonService: () => "",
      maintenant: () => V.t,
    };
    for (const mode of ["main", "admin"] as const) {
      const c = await composeCore(mode, t.base, journalMuet, dep);
      const ecrire = (e: LigneJournal): void => void acces.push(logLine(e, mode));
      apps[mode] = await appTest({
        ...c,
        mode,
        extensions: [
          accessLog({
            service: mode,
            trustedProxies: analyserMandataires("127.0.0.0/8"),
            write: () => ecrire,
          }),
          ...(c.extensions ?? []),
        ],
      });
      fermetures.push(async () => {
        await apps[mode]?.close();
        c.events.systemEvents.fermer({ type: "fin" });
      });
    }
  });

  afterAll(async () => {
    for (const f of fermetures) await f();
    await t.fermer();
    restaurer();
    if (auditAvant === undefined) delete process.env["ELPIS_AUDIT_DIR"];
    else process.env["ELPIS_AUDIT_DIR"] = auditAvant;
    forgetAuditConfiguration();
    installerCrochetJournal(null);
    installerDiffusion(null);
    installerRelaisModeles(null);
    rmSync(dossier, { recursive: true, force: true });
  });

  const requete = (
    mode: "main" | "admin",
    method: "GET" | "POST",
    url: string,
    cookie: string,
    payload?: unknown,
  ) =>
    (apps[mode] as FastifyInstance).inject({
      method,
      url,
      headers: { host: "lan.test", origin: "http://lan.test", cookie },
      remoteAddress: "10.0.0.5",
      ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
    });

  it("vecteur : un cookie de l'ancien format n'est pas lu comme une session ; un cookie TS l'est", () => {
    expect(lireSession(V.valeur, V.secret, 86400, V.t)).toBeNull();
    expect(lireSession(V.cookie_ts, V.secret, 86400, V.t)).toMatchObject({ user_id: 1 });
  });

  it("main et admin : toute route GET sous session, staff ou admin répond 401 « pas connecté », jamais 500 ni 2xx, sans Set-Cookie", async () => {
    const vues: string[] = [];
    for (const mode of ["main", "admin"] as const) {
      const app = apps[mode] as FastifyInstance;
      const gardees = app.elpis.routes.filter(
        (r) =>
          ["session", "staff", "admin"].includes(String(r.acces)) &&
          r.methodes.includes("GET") &&
          !r.chemin.includes(":") &&
          !r.chemin.includes("*"),
      );
      expect(gardees.length, mode).toBeGreaterThan(10);
      for (const r of gardees) {
        const rep = await requete(mode, "GET", r.chemin, ANCIEN);
        vues.push(`${mode} ${r.chemin} ${rep.statusCode}`);
        expect([rep.statusCode, rep.headers["set-cookie"]], `${mode} ${r.chemin}`).toEqual([401, undefined]);
        // Shown in a frame of the editor: its refusal is a page.
        if (r.chemin === "/webview") expect(rep.headers["content-type"]).toContain("text/html");
        else expect(rep.json(), `${mode} ${r.chemin}`).toEqual({ detail: "not logged in" });
      }
    }
    expect(vues.length).toBeGreaterThan(40);
  });

  it("pages et état de connexion : SPA servie, me-lite « non connecté », auth/check 401, sans Set-Cookie", async () => {
    let rep = await requete("main", "GET", "/", ANCIEN);
    expect([rep.statusCode, String(rep.headers["content-type"])]).toEqual([200, "text/html; charset=utf-8"]);
    rep = await requete("admin", "GET", "/admin", ANCIEN);
    expect(rep.statusCode).toBe(200);
    rep = await requete("main", "GET", "/api/me-lite", ANCIEN);
    expect([rep.statusCode, rep.json(), rep.headers["set-cookie"]]).toEqual([
      200,
      { logged_in: false },
      undefined,
    ]);
    rep = await requete("main", "GET", "/api/auth/check", ANCIEN);
    expect([rep.statusCode, rep.json()]).toEqual([401, { detail: "not authenticated" }]);
  });

  it("déconnexion avec l'ancien cookie : 200, une seule suppression (celle de la route, forme unique du TS) ; aucun effacement du middleware pour une session illisible", async () => {
    const rep = await requete("main", "POST", "/api/logout-lite", ANCIEN);
    expect([rep.statusCode, rep.json(), ([] as string[]).concat(rep.headers["set-cookie"] ?? [])]).toEqual(
      V.logout_cookie_illisible,
    );
  });

  it("reconnexion : login-lite avec l'ancien cookie (même site) pose un cookie TS qui le remplace (même nom, chemin et attributs que l'ancien cookie), session ouverte", async () => {
    const rep: LightMyRequestResponse = await requete("main", "POST", "/api/login-lite", ANCIEN, {
      username: "alice",
      password: MOT_DE_PASSE,
    });
    expect([rep.statusCode, rep.json()]).toEqual([
      200,
      { ok: true, is_admin: false, must_change_password: false },
    ]);
    const poses = ([] as string[]).concat(rep.headers["set-cookie"] ?? []);
    expect(poses).toHaveLength(1);
    const pose = poses[0] ?? "";
    expect(pose.startsWith(`${NOM}=`)).toBe(true);
    expect(attributs(pose)).toBe(attributs(V.set_cookie));
    expect(pose.toLowerCase()).not.toContain("domain=");
    const nouveau = pose.split(";")[0] ?? "";
    expect(nouveau).not.toBe(ANCIEN);
    expect(lireSession(nouveau.slice(NOM.length + 1), V.secret, 86400, V.t)).toMatchObject({
      user_id: 1,
      _login_ts: V.t,
    });
    const moi = await requete("main", "GET", "/api/me-lite", nouveau);
    expect(moi.json()).toMatchObject({ logged_in: true, id: 1, username: "alice" });
    expect((await requete("main", "GET", "/api/auth/check", nouveau)).statusCode).toBe(204);
    const reservee = (apps.admin as FastifyInstance).elpis.routes.find(
      (r) => r.acces === "admin" && r.methodes.includes("GET") && !/[:*]/u.test(r.chemin),
    );
    const refus = await requete("admin", "GET", reservee?.chemin ?? "", nouveau);
    expect([refus.statusCode, refus.json()]).toEqual([403, { detail: "Admin required" }]);
  });

  it("journaux : ni le cookie de l'ancien format ni un fragment, aucune erreur ; les lignes d'accès de l'ancien cookie sont anonymes", () => {
    const journal = lignesJournal.slice(debutJournal);
    for (const ligne of [...journal, ...acces])
      for (const f of FRAGMENTS) expect(ligne.includes(f), ligne).toBe(false);
    expect(journal.filter((l) => / ERROR /u.test(l))).toEqual([]);
    expect(acces.length).toBeGreaterThan(40);
    expect(acces.filter((l) => /"status": 5\d\d/u.test(l))).toEqual([]);
  });
});

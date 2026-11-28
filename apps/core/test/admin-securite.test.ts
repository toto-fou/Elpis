// SPDX-License-Identifier: MIT
/** apps/core/test/admin-securite.test.ts — console : sessions, HTTPS, écoute, compression et config.json rejoués contre admin/security.py et config.py (vecteurs), sur SQLite et PostgreSQL. */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUser, dependancesParDefaut, ligneUtilisateur } from "@elpis/auth";
import { HttpError } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import type { Valeur } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configureAudit, oublierConfigurationAudit } from "@elpis/security";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { caddyEcoute, redemarrerApp } from "../src/admin/securite";
import { creerFamilleAdminConfig, shownFileText } from "../src/admin/routes-config";
import { creerFamilleAdminSecurite } from "../src/admin/routes-securite";
import { appTest, champsAuditV0, journalMuet, sansActionsTs } from "./aides";

interface Etape {
  compte?: string;
  m?: string;
  u?: string;
  corps?: string;
  local?: boolean;
  entetes?: Record<string, string>;
  config?: unknown;
  config_brut?: string;
  caddy?: number[];
  sql?: [string, Valeur[]];
}

interface Sortie {
  statut?: number;
  corps?: string;
  entetes?: Record<string, string>;
  audit: unknown[];
  evenements: unknown[][];
  config: string | null;
  bak: string | null;
}

/** A JSON text as `JSON.stringify` writes it (Python wrote a whole float `1.0`), or the text itself when it is not JSON. */
function asJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text));
  } catch (e) {
    if (e instanceof SyntaxError) return text;
    throw e;
  }
}

/** The JSON texts of a step (body, config.json and its copy) compared as values. */
function asValues(s: Partial<Sortie>): Partial<Sortie> {
  return {
    ...s,
    ...(typeof s.corps === "string" ? { corps: asJson(s.corps) } : {}),
    ...(typeof s.config === "string" ? { config: asJson(s.config) } : {}),
    ...(typeof s.bak === "string" ? { bak: asJson(s.bak) } : {}),
  };
}

const V = JSON.parse(readFileSync(new URL("./vecteurs/admin-securite.json", import.meta.url), "utf-8")) as {
  comptes: [string, number][];
  t0: number;
  entetes: string[];
  etapes: Etape[];
  ids: Record<string, number>;
  sorties: Sortie[];
};

const MOTEURS = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);

/** Steps of a malformed form that changes nothing on either side: not replayed; admin/http-inputs-characterization.test.ts pins what the native layer answers. */
const RETIRED_STEPS: ReadonlyMap<number, string> = new Map([
  [6, "path id `abc`: a 422 in the native shape"],
  [26, "body `[1]`: a 422, not a 500"],
  [32, "`listen` outside the enum: a 422"],
  [33, "`listen` absent: a 422"],
  [34, "unreadable body: the one 400"],
  [35, "`listen` a number: a 422"],
  [40, "unreadable body: the one 400"],
  [45, "`external_model` a number: a 422, not a 500"],
  [47, "body `[1]`: a 422, not a 500"],
  [48, "bare Infinity: the one 400"],
  [51, "`type` absent: a 422 in the native shape"],
  [55, "`content` null: a 422, not a 500"],
  [56, "`type` other than main: a 422"],
  [73, "invalid path: the refusal quotes it as JSON"],
  [74, "invalid path: the refusal quotes it as JSON"],
  [75, "`path` null: a 422"],
  [76, "invalid path: the refusal quotes it as JSON"],
  [79, "a change that is a number: a 422"],
  [81, "`changes` a text: a 422"],
  [83, "body `[1]`: a 422"],
]);

/** Steps of a malformed form Python coerced into an effect: replayed with the body a client sends for that effect. */
const NATIVE_BODIES: ReadonlyMap<number, string> = new Map([
  [21, '{"enabled": true}'],
  [25, '{"enabled": false}'],
  [27, '{"enabled": false}'],
  [28, '{"listen": "lan"}'],
  [
    41,
    '{"enabled": false, "keep_recent_turns": 100, "keep_bridge_turns": 1, "external_model": "  petit ", "endpoint_url": " http://h:8081/ ", "endpoint_model": "m", "endpoint_timeout_sec": 30, "max_per_chat": 7, "buffer_tokens": -5, "partial_target_ratio": 0.5, "threshold_pct": 10, "threshold_tokens": 1000}',
  ],
  [43, '{"endpoint_url": "http://h/V1/Chat/Completions", "threshold_pct": 0, "threshold_tokens": 5000000}'],
  [44, '{"partial_target_ratio": 0.9, "threshold_pct": -5}'],
  [70, '{"changes": [{"path": "metrics.scrape_token", "delete": true}, {"path": "x.y", "delete": true}]}'],
]);

/** Écart voulu au Python : la console ne reçoit pas les secrets de config.json, le vecteur Python les porte en clair. */
function avecSecretsMasques(corps: string | undefined): string | undefined {
  if (corps === undefined) return undefined;
  const { content } = JSON.parse(corps) as { content: string };
  return JSON.stringify({ content: shownFileText(content) });
}

function sansCharset(entetes: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(entetes).map(([k, v]) => [k, k === "content-type" ? (v.split(";")[0] ?? "") : v]),
  );
}

const COMPRESSION_DEFAULTS_ENABLED =
  '{"enabled":true,"keep_recent_turns":6,"keep_bridge_turns":3,"external_model":"","endpoint_url":"","endpoint_model":"","endpoint_timeout_sec":120,"max_per_chat":12,"buffer_tokens":0,"partial_target_ratio":0.6,"threshold_pct":0,"threshold_tokens":0}';

describe.each(MOTEURS)("console : sécurité et configuration (%s)", (moteur) => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let dossier: string;
  let audit: string;
  let configJson: string;
  let restaurer: () => void;
  const horloge = V.t0;
  const evenements: unknown[][] = [];
  const ouverts = new Set<number>();

  beforeAll(async () => {
    t = ouvrirBaseDeTest(moteur);
    await initialiserBase(t.base);
    for (const [nom, admin] of V.comptes)
      await createUser(t.base, nom, `mdp-${nom}`, { isAdmin: admin, maintenant: horloge });
    dossier = mkdtempSync(join(tmpdir(), "elpis-admin-securite-"));
    audit = join(dossier, "audit");
    configJson = join(dossier, "config.json");
    restaurer = surchargerConfig({ CONFIG_JSON_PATH: configJson });
    invalidateConfigCache();
    configureAudit({
      service: "admin",
      auditDir: audit,
      hmacKeyPath: join(dossier, "sans-cle"),
      maintenant: () => horloge,
    });
    const auth = { ...dependancesParDefaut(t.base), maintenant: () => horloge };
    const role = async (req: FastifyRequest, roles: number[], message: string): Promise<void> => {
      const uid = req.headers["x-uid"];
      if (!uid) throw new HttpError(401, "not logged in");
      const ligne = await ligneUtilisateur(t.base, Number(uid));
      req.utilisateur = { id: Number(uid), username: ligne ? String(ligne.username) : null };
      if (!ligne || !roles.includes(Number(ligne.is_admin))) throw new HttpError(403, message);
    };
    app = await appTest({
      mode: "admin",
      familles: [
        creerFamilleAdminSecurite({
          base: t.base,
          auth,
          journal: journalMuet,
          revoquer: async (uid) => {
            evenements.push(["session_revoked", uid]);
            return null;
          },
          diffuser: async (m) => {
            evenements.push([m["type"], m["message"]]);
            return true;
          },
          cycleVie: {
            redemarrerMain: async () => false,
            programmerRechargement: (delai) => {
              evenements.push(["recharger", delai]);
            },
          },
          sonderPort: async (port) => ouverts.has(port),
        }),
        creerFamilleAdminConfig({
          journal: journalMuet,
          fermerClientCompression: async () => {
            evenements.push(["fermer_client"]);
          },
        }),
      ],
      gardes: {
        admin: (req) => role(req, [1], "Admin required"),
        staff: (req) => role(req, [1, 2], "Staff required"),
      },
    });
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      restaurer?.();
      invalidateConfigCache();
      oublierConfigurationAudit();
      await t?.fermer();
      if (dossier) rmSync(dossier, { recursive: true, force: true });
    }
  });

  function lignesAudit(): unknown[] {
    if (!existsSync(audit)) return [];
    // Les actions ajoutées par le TS sont un écart voulu à la référence Python : retirées avant comparaison.
    return sansActionsTs(
      readdirSync(audit)
        .sort()
        .flatMap((f) =>
          readFileSync(join(audit, f), "utf-8")
            .split("\n")
            .filter((l) => l !== ""),
        ),
    ).map(champsAuditV0);
  }

  const lire = (p: string): string | null => (existsSync(p) ? readFileSync(p, "utf-8") : null);

  it("rejoue les étapes : réponses, audit, diffusions, config.json et sa copie (vecteurs)", async () => {
    let vus = 0;
    const avant: Record<"config" | "bak", string | null> = { config: null, bak: null };
    const bak = join(dossier, "config.json.bak");
    for (const [i, e] of V.etapes.entries()) {
      if (RETIRED_STEPS.has(i)) continue;
      evenements.length = 0;
      const res: Partial<Sortie> = {};
      const corps = NATIVE_BODIES.get(i) ?? e.corps;
      if (e.config !== undefined || e.config_brut !== undefined) {
        writeFileSync(configJson, e.config_brut ?? JSON.stringify(e.config, null, 2));
        invalidateConfigCache();
      } else if (e.caddy) {
        ouverts.clear();
        for (const p of e.caddy) ouverts.add(p);
      } else if (e.sql) await t.base.run(e.sql[0], e.sql[1]);
      else {
        const entetes: Record<string, string> = { host: "testserver", ...(e.entetes ?? {}) };
        if (corps !== undefined) entetes["content-type"] = "application/json";
        if (e.compte) entetes["x-uid"] = String(V.ids[e.compte]);
        const r = await app.inject({
          method: e.m as "GET",
          url: e.u ?? "",
          headers: entetes,
          remoteAddress: e.local ? "127.0.0.1" : "testclient",
          ...(corps !== undefined ? { payload: Buffer.from(corps) } : {}),
        });
        const vusEntetes: Record<string, string> = {};
        for (const k of V.entetes) {
          const v = r.headers[k];
          if (v !== undefined) vusEntetes[k] = String(v);
        }
        res.statut = r.statusCode;
        res.corps = r.body;
        res.entetes = sansCharset(vusEntetes);
      }
      const lignes = lignesAudit();
      res.audit = lignes.slice(vus);
      vus = lignes.length;
      res.evenements = evenements.map((x) => [...x]);
      const ecrit = e.config !== undefined || e.config_brut !== undefined;
      for (const [cle, chemin] of [
        ["config", configJson],
        ["bak", bak],
      ] as const) {
        const texte = lire(chemin);
        const prev = avant[cle];
        const changed = texte === null || prev === null ? texte !== prev : asJson(texte) !== asJson(prev);
        res[cle] = changed && !ecrit ? texte : null;
        avant[cle] = texte;
      }
      const recorded = V.sorties[i] as Sortie;
      // Deviation: a reload takes a key the file does not hold back to its default; the recording kept the values of an earlier file (step 94 follows a file without readable compression keys).
      let vecteur: Sortie = i === 94 ? { ...recorded, corps: COMPRESSION_DEFAULTS_ENABLED } : recorded;
      // Deviation: a security section that is not an object reads as the defaults (typed settings): the sessions screen answers instead of failing with a 500.
      if (i === 95)
        vecteur = {
          ...recorded,
          statut: 200,
          corps:
            '{"session_cfg":{"max_age_sec":86400,"idle_timeout_sec":0,"cookie_name":"mcpwebui_session","same_site":"lax","https_only":false,"global_min_ts":0.0},"revoked_user_count":2,"revoked_users":[{"user_id":2,"username":"bob","session_min_ts":1800000000.0},{"user_id":4,"username":"dave","session_min_ts":1800000000.0}]}',
          entetes: { ...recorded.entetes, "content-type": "application/json; charset=utf-8" },
        };
      // Deviation: the same section read by the HTTPS screen: HTTPS off, default ports, and the listen mode the start-up reads (loopback for a section it cannot read).
      if (i === 97)
        vecteur = {
          ...recorded,
          statut: 200,
          corps:
            '{"enabled":false,"ports":{"main":443,"admin":8443},"caddy":{"main":true,"admin":true},"current_scheme":"http","urls":{"main":"http://testserver:8001/","admin":"http://testserver:8002/admin"},"listen":"local","client_local":false}',
          entetes: { ...recorded.entetes, "content-type": "application/json; charset=utf-8" },
        };
      const lu: Sortie = { ...vecteur, audit: (vecteur.audit as string[]).map(champsAuditV0) };
      const attendu: Sortie =
        e.m === "GET" && e.u?.startsWith("/api/admin/config-file") && lu.statut === 200
          ? { ...lu, corps: avecSecretsMasques(lu.corps) as string }
          : lu;
      expect(asValues(res), `étape ${i} : ${JSON.stringify(e).slice(0, 160)}`).toEqual(
        asValues(attendu.entetes ? { ...attendu, entetes: sansCharset(attendu.entetes) } : attendu),
      );
    }
  });

  it("comptes des services : ELPIS_COMPTES des unités rendu tel quel ; absent ou inconnu : champ omis (sans unités)", async () => {
    writeFileSync(configJson, "{}");
    invalidateConfigCache();
    const etat = async (): Promise<Record<string, unknown>> =>
      (
        await app.inject({
          method: "GET",
          url: "/api/admin/security/https",
          headers: { host: "testserver", "x-uid": String(V.ids["alice"]) },
        })
      ).json();
    try {
      for (const mode of ["separes", "unique", "repli"]) {
        vi.stubEnv("ELPIS_COMPTES", mode);
        expect((await etat())["service_accounts"]).toBe(mode);
      }
      vi.stubEnv("ELPIS_COMPTES", "autre");
      expect(await etat()).not.toHaveProperty("service_accounts");
    } finally {
      vi.unstubAllEnvs();
    }
    expect(await etat()).not.toHaveProperty("service_accounts");
  });

  it("config.json illisible : jamais écrasé par les écrivains de la console (écart voulu au Python)", async () => {
    const brut = "{ pas du json";
    writeFileSync(configJson, brut);
    invalidateConfigCache();
    const appel = (m: "POST", u: string, corps?: unknown) =>
      app.inject({
        method: m,
        url: u,
        headers: { host: "testserver", "x-uid": String(V.ids["alice"]), "content-type": "application/json" },
        payload: JSON.stringify(corps ?? {}),
        remoteAddress: "127.0.0.1",
      });
    const illisible = { detail: "config.json est illisible : corrigez-le avant d'enregistrer." };
    for (const [u, corps] of [
      ["/api/admin/security/sessions/revoke-all", {}],
      ["/api/admin/security/https", { enabled: false }],
      ["/api/admin/security/listen", { listen: "lan" }],
    ] as const) {
      const r = await appel("POST", u, corps);
      expect([r.statusCode, r.json()], u).toEqual([500, illisible]);
    }
    const r = await appel("POST", "/api/admin/compression-config", { enabled: true });
    expect([r.statusCode, r.json()]).toEqual([500, illisible]);
    expect(readFileSync(configJson, "utf-8")).toBe(brut);
  });

  it("compression-config : une erreur de validation ne laisse aucun réglage modifié en mémoire", async () => {
    writeFileSync(configJson, "{}");
    invalidateConfigCache();
    const appel = (m: "GET" | "POST", corps?: unknown) =>
      app.inject({
        method: m,
        url: "/api/admin/compression-config",
        headers: { host: "testserver", "x-uid": String(V.ids["alice"]), "content-type": "application/json" },
        ...(corps === undefined ? {} : { payload: JSON.stringify(corps) }),
        remoteAddress: "127.0.0.1",
      });
    const avant = (await appel("GET")).json();
    const r = await appel("POST", { enabled: !avant.enabled, keep_recent_turns: 7, external_model: 1 });
    expect(r.statusCode).toBe(422);
    expect((await appel("GET")).json()).toEqual(avant);
  });
});

describe("sonde de Caddy et redémarrage", () => {
  it("port hors bornes ou fermé : faux ; port en écoute : vrai", async () => {
    const serveur = createServer((so) => so.end());
    await new Promise<void>((r) => serveur.listen(0, "127.0.0.1", r));
    try {
      expect(await caddyEcoute((serveur.address() as AddressInfo).port)).toBe(true);
      for (const p of [70000, -1, 2 ** 31, 1]) expect(await caddyEcoute(p), String(p)).toBe(false);
    } finally {
      serveur.close();
    }
  });

  it("sans cycle de vie : rien n'est diffusé, main n'est pas redémarré", async () => {
    const diffusions: unknown[] = [];
    const ok = await redemarrerApp(
      { journal: journalMuet, diffuser: async (m) => diffusions.push(m), maintenant: () => 1 },
      "message",
    );
    expect([ok, diffusions]).toEqual([false, []]);
  });
});

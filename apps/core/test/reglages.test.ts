// SPDX-License-Identifier: MIT
/** apps/core/test/reglages.test.ts — les 14 routes de la famille comptes rejouées (réponses, comptes, avatars), SQLite et PostgreSQL. */
import { createHash, randomBytes } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { createUser, dependancesParDefaut, signerSession } from "@elpis/auth";
import type { DependancesAuth, DependancesJetons } from "@elpis/auth";
import { estDict, parseJsonLongInts, stringifyExactInts } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { configView, invalidateConfigCache, overrideConfig } from "@elpis/config";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { Valeur } from "@elpis/db";
import { resolvePersonal, surInvalidationMcp } from "@elpis/mcp";
import type { EvenementMcp } from "@elpis/mcp";
import {
  configurerChiffrement,
  configurerCoffre,
  decryptStrict,
  forgetAuditConfiguration,
} from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";

import { composeCore } from "../src/composition";
import { categoriesCachePath, resetRegistry } from "../src/tools/categories";
import { installerCrochetJournal } from "../src/journal";
import { appTest, journalMuet } from "./aides";

type Fichier = { champ: string; nom: string; type: string; hex: string };
type Etape = {
  t?: number;
  u?: string;
  lt?: number;
  s?: Record<string, unknown>;
  m?: string;
  p?: string;
  c?: unknown;
  b?: string;
  h?: Record<string, string>;
  f?: Fichier;
  mode?: "admin";
  sc?: boolean;
  config?: unknown;
  sql?: [string, Valeur[]];
  doc?: [string, string];
};
type Reponse = {
  statut?: number;
  corps?: string | { sha256: string; taille: number };
  type?: string | null;
  cache?: string | null;
  location?: string | null;
  cookies?: string[];
};

/** Read with `parseJsonLongInts`: a step holds an integer beyond 2^53, sent with its digits. */
const V = parseJsonLongInts(readFileSync(new URL("./vecteurs/reglages.json", import.meta.url), "utf-8")) as {
  T0: number;
  secret: string;
  cle: string;
  comptes: [string, string, number, number][];
  sql: [string, Valeur[]][];
  etapes: Etape[];
  ids: Dict;
  reponses: Reponse[];
  comptes_finaux: unknown[][];
  avatars: [string, string][];
};
const T0 = V.T0;
const MOTEURS = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
const CHIFFRES = ["auth_enc", "headers_enc", "env_enc"];
const B = "frontiereDifferentiel";

let dossier: string;
const auditAvant = process.env["ELPIS_AUDIT_DIR"];

beforeAll(() => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-reglages-"));
  process.env["ELPIS_AUDIT_DIR"] = join(dossier, "audit");
  forgetAuditConfiguration();
});

afterAll(() => {
  if (auditAvant === undefined) delete process.env["ELPIS_AUDIT_DIR"];
  else process.env["ELPIS_AUDIT_DIR"] = auditAvant;
  forgetAuditConfiguration();
  rmSync(dossier, { recursive: true, force: true });
});

function multipart(f: Fichier): Buffer {
  return Buffer.concat([
    Buffer.from(
      `--${B}\r\nContent-Disposition: form-data; name="${f.champ}"; filename="${f.nom}"\r\nContent-Type: ${f.type}\r\n\r\n`,
    ),
    Buffer.from(f.hex, "hex"),
    Buffer.from(`\r\n--${B}--\r\n`),
  ]);
}

/** Le document de réglages d'un compte : secrets chiffrés (Fernet aléatoire) remplacés par leur clair, `secret_id` du coffre par un repère (ids propres au run). */
function reglagesNormalises(texte: unknown): unknown {
  if (typeof texte !== "string") return texte;
  let d: unknown;
  try {
    d = JSON.parse(texte);
  } catch (e) {
    if (e instanceof SyntaxError) return texte;
    throw e;
  }
  const serveurs = estDict(d) ? d["mcp_servers"] : undefined;
  if (Array.isArray(serveurs))
    for (const s of serveurs)
      if (estDict(s)) {
        for (const k of CHIFFRES)
          if (typeof s[k] === "string" && s[k]) s[k] = { $dechiffre: decryptStrict(s[k] as string) };
        if ("secret_id" in s) s["secret_id"] = "<coffre>";
      }
  return JSON.stringify(d);
}

describe.each(MOTEURS)("les routes de réglages, de bout en bout (%s)", (moteur) => {
  let t: BaseDeTest;
  let racine: string;
  let config: string;
  let sb: string;
  let principal: FastifyInstance;
  let console_: FastifyInstance;
  let restaurer: () => void;
  const horloge = { t: T0 };

  beforeAll(async () => {
    const ici = mkdtempSync(join(dossier, `${moteur}-`));
    racine = join(ici, "racine");
    sb = join(ici, "sb");
    config = join(ici, "config.json");
    mkdirSync(racine);
    writeFileSync(config, "{}");
    restaurer = overrideConfig({
      CONFIG_JSON_PATH: config,
      DATA_DIR: racine,
      SANDBOX_DIR: sb,
      SKINS_DIR: join(ici, "user_skins"),
    });
    invalidateConfigCache();
    configurerChiffrement({ cleEnv: V.cle, fichierCle: join(ici, ".encryption_key") });
    configurerCoffre({
      cleEnv: randomBytes(32).toString("base64"),
      systeme: join(ici, "absente.key"),
      repli: join(ici, ".vault.key"),
    });
    t = ouvrirBaseDeTest(moteur);
    await initDb(t.base);
    for (const [nom, mdp, admin, changer] of V.comptes)
      await createUser(t.base, nom, mdp, { isAdmin: admin, mustChangePwd: changer, maintenant: T0 });
    for (const [requete, params] of V.sql) await t.base.run(requete, params);
    const dep: DependancesAuth & DependancesJetons = {
      ...dependancesParDefaut(t.base),
      config: () => configView(),
      attributsCookie: () => ({
        cookie_name: "mcpwebui_session",
        same_site: "lax",
        https_only: false,
        max_age: 86400,
      }),
      secret: () => V.secret,
      jetonService: () => "",
      maintenant: () => horloge.t,
    };
    principal = await appTest({ ...(await composeCore("main", t.base, journalMuet, dep)) });
    console_ = await appTest({
      ...(await composeCore("admin", t.base, journalMuet, dep)),
      mode: "admin",
    });
  });

  afterAll(async () => {
    await principal.close();
    await console_.close();
    await t.fermer();
    restaurer();
    invalidateConfigCache();
  });

  it(`${V.etapes.length} étapes : statut, corps, type et cache ; puis comptes et avatars`, async () => {
    const prefixeSb = realpathSync(dirname(sb)) + "/sb";
    for (const [i, e] of V.etapes.entries()) {
      if (e.config !== undefined) {
        writeFileSync(config, stringifyExactInts(e.config));
        invalidateConfigCache();
        continue;
      }
      if (e.sql !== undefined) {
        await t.base.run(e.sql[0], e.sql[1]);
        continue;
      }
      if (e.doc !== undefined) {
        const chemin = join(racine, e.doc[0]);
        mkdirSync(dirname(chemin), { recursive: true });
        writeFileSync(chemin, Buffer.from(e.doc[1], "hex"));
        continue;
      }
      // The help reads the documents of the application: here, those the steps wrote.
      if (e.p?.startsWith("/api/help/")) onTestFinished(overrideConfig({ PROJECT_ROOT: racine }));
      horloge.t = T0 + Number(e.t ?? 0);
      const entetes: Record<string, string> = { host: "lan.test:8000", ...(e.h ?? {}) };
      if (e.u) {
        const uid = Number(V.ids[e.u]);
        const session = signerSession(
          { user_id: uid, _login_ts: horloge.t + Number(e.lt ?? 0) },
          V.secret,
          horloge.t,
        );
        entetes["cookie"] = `mcpwebui_session=${session}`;
      } else if (e.s !== undefined) {
        entetes["cookie"] = `mcpwebui_session=${signerSession(e.s, V.secret, horloge.t)}`;
      }
      let charge: Buffer | undefined;
      if (e.c !== undefined) {
        charge = Buffer.from(stringifyExactInts(e.c), "utf-8");
        entetes["content-type"] = "application/json";
      } else if (e.b !== undefined) {
        charge = Buffer.from(e.b, "utf-8");
        entetes["content-type"] = "application/json";
      } else if (e.f !== undefined) {
        charge = multipart(e.f);
        entetes["content-type"] = `multipart/form-data; boundary=${B}`;
      }
      const app = e.mode === "admin" ? console_ : principal;
      const r = await app.inject({
        method: e.m as "GET",
        url: e.p ?? "",
        headers: entetes,
        ...(charge === undefined ? {} : { payload: charge }),
      });
      const type = (r.headers["content-type"] as string | undefined) ?? null;
      const binaire = r.rawPayload.length > 6000 || (type ?? "").startsWith("image/");
      const obtenu: Reponse = {
        statut: r.statusCode,
        corps: binaire
          ? { sha256: createHash("sha256").update(r.rawPayload).digest("hex"), taille: r.rawPayload.length }
          : r.body
              .split(prefixeSb)
              .join("$SB")
              .replace(/"(token|hint)":"[^"]*"/g, '"$1":"<$1>"'),
        type: type === "application/json; charset=utf-8" ? "application/json" : type,
        cache: (r.headers["cache-control"] as string | undefined) ?? null,
        location: (r.headers["location"] as string | undefined) ?? null,
        ...(e.sc
          ? { cookies: ([] as string[]).concat((r.headers["set-cookie"] as string[] | string) ?? []) }
          : {}),
      };
      expect(obtenu, `${i} ${e.mode ?? ""} ${e.u ?? "-"} ${e.m} ${e.p}`).toEqual(V.reponses[i]);
    }
    const lignes = await t.base.valeurs<unknown[]>(
      "SELECT id, username, is_admin, avatar, must_change_pwd, session_min_ts, settings_json FROM users ORDER BY id",
    );
    const comptes = lignes.map(([id, nom, admin, avatar, changer, minimum, reglages]) => [
      Number(id),
      nom,
      Number(admin),
      avatar,
      Number(changer),
      minimum === null ? null : Number(minimum),
      reglagesNormalises(reglages),
    ]);
    expect(comptes).toEqual(V.comptes_finaux);
    const avatars = join(racine, "user_db", "avatars");
    const fichiers = readdirSync(avatars)
      .sort()
      .map((n) => [
        n,
        createHash("sha256")
          .update(readFileSync(join(avatars, n)))
          .digest("hex"),
      ]);
    expect(fichiers).toEqual(V.avatars);
  });
});

describe("réglages : chiffrement absent, nom hérité, invalidation, document illisible", () => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let ici: string;
  let restaurer: () => void;
  const T = 1_800_000_100;

  const requete = (uid: number, method: "GET" | "PUT", payload?: unknown) =>
    app.inject({
      method,
      url: "/api/settings",
      headers: {
        cookie: `mcpwebui_session=${signerSession({ user_id: uid, _login_ts: T }, "secret-unitaire", T)}`,
        ...(payload === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
    });

  beforeAll(async () => {
    ici = mkdtempSync(join(dossier, "unitaire-"));
    writeFileSync(join(ici, "config.json"), "{}");
    restaurer = overrideConfig({
      CONFIG_JSON_PATH: join(ici, "config.json"),
      SANDBOX_DIR: join(ici, "sb"),
    });
    invalidateConfigCache();
    t = ouvrirBaseDeTest("sqlite");
    await initDb(t.base);
    await createUser(t.base, "admin", "x", { isAdmin: 1 });
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin, settings_json) VALUES (?, 's', 'h', 0, 0, ?)",
      ["josé.d", '{"a": '],
    );
    const dep: DependancesAuth & DependancesJetons = {
      ...dependancesParDefaut(t.base),
      config: () => configView(),
      secret: () => "secret-unitaire",
      jetonService: () => "",
      maintenant: () => T,
    };
    app = await appTest({ ...(await composeCore("main", t.base, journalMuet, dep)) });
  });

  afterAll(async () => {
    await app.close();
    await t.fermer();
    restaurer();
    invalidateConfigCache();
  });

  it("sans clé du coffre, un secret MCP est refusé en 503 et rien n'est écrit (écart : secrets MCP au coffre)", async () => {
    configurerChiffrement({ cleEnv: "", fichierCle: join(ici, "config.json", ".encryption_key") });
    configurerCoffre({ fichier: join(ici, "vault.key.absente"), repli: join(ici, ".vault.key") });
    const r = await requete(1, "PUT", {
      dark_mode: true,
      mcp_servers: [
        { id: "s", name: "S", type: "sse", url: "https://8.8.8.8/x", auth_mode: "bearer", auth_secret: "k" },
      ],
    });
    expect([r.statusCode, r.json()]).toEqual([
      503,
      { detail: "Vault key unavailable: MCP secret not saved (see ./elpis doctor)." },
    ]);
    expect((await requete(1, "GET")).json<Dict>()["dark_mode"]).toBe(false);
    expect(await t.base.all("SELECT id FROM vault_secrets")).toEqual([]);
  });

  it("dossier sandbox affiché : celui de safe_sandbox_name, même pour un nom hérité (écart corrigé)", async () => {
    const d = (await requete(2, "GET")).json<Dict>();
    expect(d["sandbox_path_display"]).toBe(join(realpathSync(ici), "sb", "josd"));
  });

  it("document illisible : valeurs restrictives, erreur journalisée, puis écrites par la sauvegarde suivante", async () => {
    const lignes: string[] = [];
    installerCrochetJournal((niveau, message) => lignes.push(`${niveau} ${message}`));
    try {
      expect((await requete(2, "GET")).json<Dict>()["assistant_name"]).toBe("Elpis");
      expect(lignes.join("\n")).toContain(
        "ERROR [comptes] [users] settings_json corrupted for uid=2: restrictive values in its place; the next save will overwrite the row",
      );
      expect((await requete(2, "PUT", { system_prompt: "Ana" })).json()).toEqual({ ok: true });
      const [[stored] = []] = await t.base.valeurs<[string]>("SELECT settings_json FROM users WHERE id=2");
      expect(JSON.parse(stored ?? "")).toEqual({
        live_shell_enabled: false,
        enable_mcp: false,
        routine_tool_enabled: false,
        image_enabled: false,
        image_tool_enabled: false,
        jobs_wake: false,
        forced_network_profile_id: "isolated",
        system_prompt: "Ana",
      });
    } finally {
      installerCrochetJournal(null);
    }
  });

  it("jetons : libellé d'une famille tiré du registre des catégories (get_categories), sinon son nom", async () => {
    const cache = join(ici, "categories.json");
    writeFileSync(
      cache,
      JSON.stringify({
        descriptors: {
          fs: { name: "fs", label: "Files", icon: "", color: "", hidden: false, tools: [] },
          git: { name: "git", label: "", icon: "", color: "", hidden: true, tools: [] },
        },
        tool_to_category: {},
        tool_descriptions: {},
        tool_policy: {},
        source: "live",
      }),
    );
    const avant = categoriesCachePath();
    resetRegistry({ cachePath: cache });
    try {
      const r = await app.inject({
        method: "GET",
        url: "/api/tokens",
        headers: {
          cookie: `mcpwebui_session=${signerSession({ user_id: 1, _login_ts: T }, "secret-unitaire", T)}`,
        },
      });
      const familles = r.json<{ policy: { families: { name: string; label: string }[] } }>().policy.families;
      expect(familles.slice(0, 3)).toEqual([
        { name: "fs", label: "Files" },
        { name: "shell", label: "shell" },
        { name: "git", label: "git" },
      ]);
    } finally {
      resetRegistry({ cachePath: avant });
    }
  });

  it("serveurs perso : un seul événement d'invalidation, ancienne et nouvelle liste ; aucun sans changement", async () => {
    configurerChiffrement({ cleEnv: "cle-unitaire", fichierCle: join(ici, ".encryption_key") });
    const vus: EvenementMcp[] = [];
    const fin = surInvalidationMcp((e) => {
      vus.push(e);
    });
    try {
      const srv = { id: "s", name: "S", type: "sse", url: "https://8.8.8.8/x" };
      expect((await requete(1, "PUT", { mcp_servers: [srv] })).statusCode).toBe(200);
      expect((await requete(1, "PUT", { dark_mode: false })).statusCode).toBe(200);
      expect((await requete(1, "PUT", { mcp_servers: [srv] })).statusCode).toBe(200);
      expect(vus).toHaveLength(1);
      expect(vus[0]).toMatchObject({
        type: "reglages",
        avant: [],
        apres: [{ id: "s", url: "https://8.8.8.8/x" }],
      });
    } finally {
      fin();
    }
  });

  const ENTREES_ANCIENNES: [string, unknown][] = [
    ["authorization", { id: "a", name: "A", url: "https://8.8.8.8/x", authorization: "Bearer abc" }],
    [
      "headers en dict",
      { id: "b", name: "B", type: "sse", url: "https://8.8.8.8/x", headers: { "X-Api-Key": "k" } },
    ],
    [
      "basic_auth",
      {
        id: "c",
        name: "C",
        url: "https://8.8.8.8/x",
        visible: true,
        basic_auth: { username: "u", password: "p" },
      },
    ],
  ];

  const CONFIGS_ANCIENNES: Record<string, Dict> = {
    authorization: { authorization: "Bearer abc" },
    "headers en dict": { headers: { "X-Api-Key": "k" } },
    basic_auth: { basic_auth: { username: "u", token: "p" } },
  };

  it.each(ENTREES_ANCIENNES)(
    "entrée perso ancienne (%s) : le re-PUT de sa vue par un non-admin n'est plus refusé en 403 et garde ses secrets, repris au coffre",
    async (nom, entree) => {
      configurerChiffrement({ cleEnv: "cle-unitaire", fichierCle: join(ici, ".encryption_key") });
      configurerCoffre({
        cleEnv: randomBytes(32).toString("base64"),
        systeme: join(ici, "absente.key"),
        repli: join(ici, ".vault.key"),
      });
      const uid = await createUser(t.base, `ancien-${nom.replace(/\W/g, "")}`, "x", { isAdmin: 0 });
      await t.base.run("UPDATE users SET settings_json=? WHERE id=?", [
        JSON.stringify({ mcp_servers: [entree] }),
        uid,
      ]);
      for (let tour = 0; tour < 2; tour += 1) {
        const vue = (await requete(uid, "GET")).json<Dict>()["mcp_servers"];
        const r = await requete(uid, "PUT", { mcp_servers: vue });
        expect([r.statusCode, r.json()], `tour ${tour}`).toEqual([200, { ok: true }]);
      }
      const stocke = JSON.parse(
        String((await t.base.valeurs<[string]>("SELECT settings_json FROM users WHERE id=?", [uid]))[0]?.[0]),
      ) as Dict;
      const id = String((entree as Dict)["id"]);
      expect(await resolvePersonal(t.base, uid, stocke, id, { confiance: true })).toMatchObject(
        CONFIGS_ANCIENNES[nom] ?? {},
      );
    },
  );

  it("entrée perso modifiée par un non-admin : toujours refusée, même sur un compte à entrée ancienne", async () => {
    configurerChiffrement({ cleEnv: "cle-unitaire", fichierCle: join(ici, ".encryption_key") });
    const uid = await createUser(t.base, "ancien-modif", "x", { isAdmin: 0 });
    await t.base.run("UPDATE users SET settings_json=? WHERE id=?", [
      JSON.stringify({ mcp_servers: [ENTREES_ANCIENNES[0]?.[1]] }),
      uid,
    ]);
    const vue = (await requete(uid, "GET")).json<Dict>()["mcp_servers"] as Dict[];
    const r = await requete(uid, "PUT", {
      mcp_servers: vue.map((s) => ({ ...s, url: "https://1.1.1.1/y" })),
    });
    expect([r.statusCode, r.json()]).toEqual([
      403,
      { detail: "Only administrators can change an MCP server." },
    ]);
  });

  it("mcp_servers enregistré avec des entrées qui ne sont pas des objets : ignorées, ni 500 ni perte des autres", async () => {
    configurerChiffrement({ cleEnv: "cle-unitaire", fichierCle: join(ici, ".encryption_key") });
    const uid = await createUser(t.base, "entrees-mixtes", "x", { isAdmin: 0 });
    const bonne = { id: "ok", name: "OK", type: "sse", url: "https://8.8.8.8/x" };
    await t.base.run("UPDATE users SET settings_json=? WHERE id=?", [
      JSON.stringify({ mcp_servers: ["texte", 5, null, [1], bonne] }),
      uid,
    ]);
    const vue = (await requete(uid, "GET")).json<Dict>()["mcp_servers"] as Dict[];
    expect(vue.map((s) => s["id"])).toEqual(["ok"]);
    const r = await requete(uid, "PUT", { mcp_servers: vue });
    expect([r.statusCode, r.json()]).toEqual([200, { ok: true }]);
    // A received list holding entries that are not objects is refused by the body schema (422).
    const refused = await requete(uid, "PUT", { mcp_servers: ["texte", ...vue, 7] });
    expect(refused.statusCode).toBe(422);
    const stocke = JSON.parse(
      String((await t.base.valeurs<[string]>("SELECT settings_json FROM users WHERE id=?", [uid]))[0]?.[0]),
    ) as Dict;
    expect((stocke["mcp_servers"] as Dict[]).map((s) => s["id"])).toEqual(["ok"]);
  });

  it("welcome.scene qui n'est pas un objet : ignorée, le GET rend les défauts au lieu d'un 500", async () => {
    const config = join(ici, "config.json");
    const avant = readFileSync(config, "utf-8");
    try {
      for (const scene of ["texte", 5, [1, 2], true]) {
        writeFileSync(config, JSON.stringify({ welcome: { scene } }));
        invalidateConfigCache();
        const r = await requete(1, "GET");
        expect(r.statusCode, JSON.stringify(scene)).toBe(200);
        expect(r.json<Dict>()["mascottes_on"], JSON.stringify(scene)).toBe(true);
      }
    } finally {
      writeFileSync(config, avant);
      invalidateConfigCache();
    }
  });
});

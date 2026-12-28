// SPDX-License-Identifier: MIT
/** apps/core/test/chats.test.ts — conversations, prompts et templates rejoués sur des vecteurs figés, sur SQLite et PostgreSQL. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

import { createUser } from "@elpis/auth";
import { overrideConfig } from "@elpis/config";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { Dirent } from "node:fs";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  archiveChatsBeyondCap,
  cleanCtxUsage,
  clearChatCtxUsage,
  deleteChat,
  finalizeTurnMeta,
  getChat,
  getChatPlanMode,
  getChatTodos,
  listChats,
  setChatPlanMode,
  setChatTodos,
  setChatTools,
  setTitleIfDefault,
  unarchiveChat,
  upsertChat,
} from "../src/chat/stockage";
import { creerFamilleChats } from "../src/chat/routes-chats";
import { readStoredTodos } from "../src/chat/rows-schema";
import { creerFamillePrompts } from "../src/prompts/routes";
import { embedChartConfigs, idGraphiqueSur, nomSur, refsGraphiques } from "../src/charts/incrustation";
import { deleteForChats, root as racineImages } from "../src/images/magasin";
import { appTest } from "./aides";

/** [account, method, path, body, status on PostgreSQL when the step is SQLite's own]; `STORE`: messages a turn leaves in the conversation; `null`: a step of a route removed since, its turn in the clock kept. */
type Etape = [string, string, string, unknown, number?] | null;

const V = JSON.parse(readFileSync(new URL("./vecteurs/chats.json", import.meta.url), "utf-8")) as {
  comptes: [string, number][];
  groupes: [string, string[]][];
  graphiques: Record<string, Record<string, string>>;
  etapes: Etape[];
  ids: Record<string, number>;
  crees: string[];
  reponses: ({ statut: number; corps: string; entetes: Record<string, string> } | null)[];
  refus: Record<string, { statut: number; corps: string; suite: unknown }>;
  prealables: [number, string][];
  operations: [string, unknown[], Record<string, unknown>, string | null][];
  images: [string, string, string, string][];
  magasin: {
    resultat?: unknown;
    erreur?: string;
    message?: string;
    ligne?: Record<string, unknown> | null;
  }[];
  fichiers_restants: string[];
  refs: { texte: unknown; ids: string[] }[];
  noms: { nom: string; utilisateur: string; graphique: string }[];
};

type Args = unknown[] & [number, string, ...unknown[]];

const MOTEURS = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);

const T0 = 1_800_000_000;

/** `str.encode("utf-8", "surrogatepass")` : une demi-paire isolée s'écrit telle quelle (ED A0 80…). */
function octetsSurrogatepass(texte: string): Buffer {
  const octets: number[] = [];
  for (const c of texte) {
    const p = c.codePointAt(0) ?? 0;
    if (p < 0x80) octets.push(p);
    else if (p < 0x800) octets.push(0xc0 | (p >> 6), 0x80 | (p & 63));
    else if (p < 0x10000) octets.push(0xe0 | (p >> 12), 0x80 | ((p >> 6) & 63), 0x80 | (p & 63));
    else octets.push(0xf0 | (p >> 18), 0x80 | ((p >> 12) & 63), 0x80 | ((p >> 6) & 63), 0x80 | (p & 63));
  }
  return Buffer.from(octets);
}

/** JSON text with the lone surrogates written as raw characters (the escape `JSON.stringify` gives one is expanded), so that the bytes of the body hold them. */
function jsonWithRawSurrogates(valeur: unknown): string {
  return JSON.stringify(valeur).replace(
    /(\\\\)|\\u(d[89a-f][0-9a-f]{2})/giu,
    (_m, barre: string | undefined, h: string | undefined) =>
      barre ?? String.fromCharCode(Number.parseInt(h ?? "0", 16)),
  );
}

describe("références de graphiques et noms sûrs (vecteurs)", () => {
  it("blocs chart-ref et poignées !id ; lettres et chiffres Unicode", () => {
    for (const c of V.refs) expect([...refsGraphiques(c.texte)].sort(), String(c.texte)).toEqual(c.ids);
    for (const n of V.noms)
      expect([nomSur(n.nom), idGraphiqueSur(n.nom)], n.nom).toEqual([n.utilisateur, n.graphique]);
  });
});

describe.each(MOTEURS)("conversations, prompts et templates (%s)", (moteur) => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let graphiques: string;
  let restaurer: () => void;

  beforeAll(async () => {
    t = ouvrirBaseDeTest(moteur);
    await initDb(t.base);
    for (const [nom, admin] of V.comptes) await createUser(t.base, nom, `mdp-${nom}`, { isAdmin: admin });
    for (const [g, membres] of V.groupes) {
      const gid = await t.base.insertId('INSERT INTO "groups"(name, description, created_at) VALUES(?,?,?)', [
        g,
        "",
        0,
      ]);
      for (const m of membres)
        await t.base.run("INSERT INTO user_groups(user_id, group_id) VALUES(?,?)", [V.ids[m] ?? 0, gid]);
    }
    graphiques = mkdtempSync(join(tmpdir(), "elpis-graphiques-"));
    for (const [nom, fichiers] of Object.entries(V.graphiques)) {
      mkdirSync(join(graphiques, nom), { mode: 0o700 });
      for (const [cid, texte] of Object.entries(fichiers))
        writeFileSync(join(graphiques, nom, `${cid}.json`), texte);
    }
    vi.stubEnv("CHART_CACHE_DIR", graphiques);
    vi.stubEnv("APP_MAX_RECENT_CHATS", "4");
    restaurer = overrideConfig({ DB_PATH: join(graphiques, "user_db", "app.db") });
    app = await appTest({
      familles: [creerFamilleChats({ base: t.base }), creerFamillePrompts({ base: t.base })],
      gardes: {
        session: (req) => {
          req.utilisateur = { id: Number(req.headers["x-uid"]), username: null };
        },
      },
    });
  });

  afterAll(async () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    restaurer();
    await app.close();
    await t.fermer();
    rmSync(graphiques, { recursive: true, force: true });
  });

  it("rejoue les étapes et rend les mêmes réponses, au texte près (vecteurs)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const crees: string[] = [];
    const idsAsPlaceholders = (texte: string): string =>
      crees.reduce((s, id, k) => s.replaceAll(id, `{c${k}}`), texte);
    const versTs = (texte: string): string => crees.reduce((s, id, k) => s.replaceAll(`{c${k}}`, id), texte);
    for (const [k, [u, id]] of V.prealables.entries())
      await upsertChat(t.base, u, id, `Préalable ${id}`, [], 1_700_000_000 + k);
    const send = async (nom: string, methode: string, chemin: string, corps: unknown) => {
      const entetes: Record<string, string> = { "x-uid": String(V.ids[nom]) };
      let payload: Buffer | undefined;
      if (typeof corps === "string" && corps.startsWith("<<"))
        payload = octetsSurrogatepass(corps.slice(2, -2));
      else if (corps !== null) payload = octetsSurrogatepass(versTs(jsonWithRawSurrogates(corps)));
      if (payload !== undefined) entetes["content-type"] = "application/json";
      return app.inject({
        method: methode as "GET",
        url: versTs(chemin),
        headers: entetes,
        ...(payload ? { payload } : {}),
      });
    };
    // Messages stored as the end of a turn does it; the title stays when the step gives none.
    const store = async (uid: number, id: string, corps: unknown, updatedAt: number) => {
      const raw = typeof corps === "string" ? JSON.parse(corps.slice(2, -2)) : corps;
      const { title, messages } = raw as { title?: string; messages: unknown[] };
      const kept = title || (await getChat(t.base, uid, id))?.title || "";
      await upsertChat(t.base, uid, id, kept, await embedChartConfigs(t.base, uid, id, messages), updatedAt);
    };
    for (const [i, etape] of V.etapes.entries()) {
      if (etape === null) continue;
      const [nom, methode, chemin, corps, statutPg] = etape;
      vi.setSystemTime((T0 + 10 * i) * 1000);
      if (methode === "STORE") {
        await store(V.ids[nom] ?? 0, versTs(chemin), corps, T0 + 10 * i);
        continue;
      }
      let r = await send(nom, methode, chemin, corps);
      const refus = V.refus[String(i)];
      if (refus !== undefined) {
        expect([r.statusCode, idsAsPlaceholders(r.body)], `étape ${i} : refusée`).toEqual([
          refus.statut,
          refus.corps,
        ]);
        r = await send(nom, methode, chemin, refus.suite);
      }
      if (methode === "POST" && chemin === "/api/saved/chats/new" && r.statusCode === 200)
        crees.push((r.json() as { id: string }).id);
      const vus = Object.fromEntries(
        ["cache-control", "pragma", "expires"].flatMap((k) =>
          r.headers[k] ? [[k, String(r.headers[k])]] : [],
        ),
      );
      if (moteur === "postgres" && statutPg !== undefined) {
        expect(r.statusCode, `étape ${i} (postgres) : ${methode} ${chemin}`).toBe(statutPg);
        continue;
      }
      expect(
        { statut: r.statusCode, corps: idsAsPlaceholders(r.body), entetes: vus },
        `étape ${i} : ${methode} ${chemin}`,
      ).toEqual(V.reponses[i]);
    }
    expect(crees).toHaveLength(V.crees.length);
  });

  it("magasin : fin de tour, todos, clés élaguées, mesure du contexte, garde optimiste, images (vecteurs)", async () => {
    const b = t.base;
    const operations: Record<string, (a: Args, kw: Record<string, unknown>) => unknown> = {
      // A recorded float reaches the store as the number it reads as: the turn hands numbers, never a float wrapper.
      upsert_chat: ([u, c, titre, m, quand], kw) =>
        upsertChat(
          b,
          u,
          c,
          titre as string,
          m,
          Number(quand),
          kw["expected_updated_at"] === undefined || kw["expected_updated_at"] === null
            ? null
            : Number(kw["expected_updated_at"]),
        ),
      set_title_if_default: ([u, c, titre]) => setTitleIfDefault(b, u, c, String(titre)),
      set_chat_todos: ([u, c, todos]) =>
        setChatTodos(b, u, c, readStoredTodos(Array.isArray(todos) ? todos : [])),
      get_chat_todos: ([u, c]) => getChatTodos(b, u, c),
      add_chat_pruned_keys: ([u, c, cles], kw) =>
        finalizeTurnMeta(b, u, c, {
          prunedKeys: cles as unknown[],
          cap: kw["cap"] as number | undefined,
        }),
      clean_ctx_usage: ([brut]) => cleanCtxUsage(brut),
      finalize_turn_meta: ([u, c], kw) =>
        finalizeTurnMeta(b, u, c, {
          prunedKeys: kw["pruned_keys"] as unknown[] | undefined,
          tools: Array.isArray(kw["tools"]) ? kw["tools"] : undefined,
          planModeOff: kw["plan_mode_off"] as boolean | undefined,
          ctxUsage: kw["ctx_usage"],
          userSuffixes: kw["user_suffixes"] as Record<string, unknown> | undefined,
          suffixDropFromRank: kw["suffix_drop_from_rank"] as number | undefined,
        }),
      set_chat_tools: ([u, c, outils]) => setChatTools(b, u, c, Array.isArray(outils) ? outils : []),
      clear_chat_ctx_usage: ([u, c]) => clearChatCtxUsage(b, u, c),
      set_chat_plan_mode: ([u, c, v]) => setChatPlanMode(b, u, c, v === true),
      get_chat_plan_mode: ([u, c]) => getChatPlanMode(b, u, c),
      delete_for_chats: ([u, ids]) => deleteForChats(b, u as number, ids as unknown as string[]),
      delete_chat: ([u, c]) => deleteChat(b, u, c),
    };
    const racine = racineImages();
    for (const [id, chat, rel, vignette] of V.images) {
      for (const r of [rel, vignette].filter(Boolean)) {
        mkdirSync(dirname(join(racine, r)), { recursive: true });
        writeFileSync(join(racine, r), "x");
      }
      await b.run(
        "INSERT INTO generated_images(id, user_id, chat_id, mime, width, height, bytes, rel_path, thumb_rel_path, created_at) " +
          "VALUES(?,?,?,?,?,?,?,?,?,?)",
        [id, 4, chat, "image/png", 1, 1, 1, rel, vignette, 1],
      );
    }
    vi.useFakeTimers({ toFake: ["Date"] });
    for (const [i, [nom, args, kw, chat]] of V.operations.entries()) {
      vi.setSystemTime((1_900_000_000 + 10 * i) * 1000);
      const operation = operations[nom];
      if (!operation) throw new Error(`unknown operation: ${nom}`);
      let obtenu: (typeof V.magasin)[number];
      try {
        obtenu = { resultat: (await operation(args as Args, kw)) ?? null };
      } catch (e) {
        if (!(e instanceof Error)) throw e;
        obtenu = { erreur: e.name, message: e.message };
      }
      if (chat) {
        const ligne = await b.get(
          "SELECT title, meta_json, messages_json, updated_at FROM chats WHERE id=? AND user_id=4",
          [chat],
        );
        obtenu.ligne = ligne ? { ...ligne, updated_at: Number(ligne["updated_at"]) } : null;
      }
      expect(obtenu, `opération ${i} : ${nom}`).toEqual(V.magasin[i]);
    }
    const restants = (readdirSync(racine, { recursive: true, withFileTypes: true }) as Dirent[])
      .filter((d) => d.isFile())
      .map((d) => relative(racine, join(d.parentPath, d.name)))
      .sort();
    expect(restants).toEqual(V.fichiers_restants);
  });
});

describe.each(MOTEURS)("cap on active chats (%s)", (engine) => {
  let t: BaseDeTest;
  const ids = async (archived: number): Promise<string[]> =>
    (await listChats(t.base, 1, archived)).map((c) => c.id);

  beforeEach(async () => {
    t = ouvrirBaseDeTest(engine);
    await initDb(t.base);
    await createUser(t.base, "alice", "mdp-alice");
    vi.stubEnv("APP_MAX_RECENT_CHATS", "3");
    for (let i = 0; i < 5; i++)
      await upsertChat(t.base, 1, `c${i}`, `t${i}`, [{ role: "user", content: `m${i}` }], i + 1);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await t.fermer();
  });

  it("archives the chats used longest ago with all they hold, and deletes none", async () => {
    expect(await archiveChatsBeyondCap(t.base, 1)).toBe(2);
    expect([await ids(0), await ids(1)]).toEqual([
      ["c4", "c3", "c2"],
      ["c1", "c0"],
    ]);
    expect(await getChat(t.base, 1, "c0")).toMatchObject({
      title: "t0",
      archived: true,
      messages: [{ role: "user", content: "m0" }],
    });
    expect(await archiveChatsBeyondCap(t.base, 1)).toBe(0);
  });

  it("a restored chat keeps its place in the list and is not archived again at once", async () => {
    await archiveChatsBeyondCap(t.base, 1);
    await unarchiveChat(t.base, 1, "c0");
    expect(await archiveChatsBeyondCap(t.base, 1)).toBe(1);
    expect([await ids(0), await ids(1)]).toEqual([
      ["c4", "c3", "c0"],
      ["c2", "c1"],
    ]);
  });

  it("shows every active chat of a cap lowered since", async () => {
    vi.stubEnv("APP_MAX_RECENT_CHATS", "1");
    expect(await ids(0)).toEqual(["c4", "c3", "c2", "c1", "c0"]);
  });
});

describe("mesure du contexte enregistrée", () => {
  it("occupation réelle gardée au-delà de la fenêtre : seul le pourcentage est borné", () => {
    expect(cleanCtxUsage({ used: 150_000, total: 131_072, ts: 5 })).toMatchObject({
      used: 150_000,
      total: 131_072,
      pct: 100,
    });
  });
});

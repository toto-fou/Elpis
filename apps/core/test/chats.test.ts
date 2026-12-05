// SPDX-License-Identifier: MIT
/** apps/core/test/chats.test.ts — conversations, prompts et templates rejoués contre le routeur Python (vecteurs), sur SQLite et PostgreSQL. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

import { createUser } from "@elpis/auth";
import {
  ErreurCle,
  ErreurPython,
  pyJsonDumps,
  pyJsonLoads,
  Utf8EncodeError,
  versFlottantPy,
} from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { Dirent } from "node:fs";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  addChatPrunedKeys,
  cleanCtxUsage,
  ChatIdCollisionError,
  clearChatCtxUsage,
  deleteChat,
  finalizeTurnMeta,
  getChatPlanMode,
  getChatTodos,
  setChatPlanMode,
  setChatTodos,
  setChatTools,
  setTitleIfDefault,
  upsertChat,
} from "../src/chat/stockage";
import { creerFamilleChats } from "../src/chat/routes-chats";
import { readStoredTodos } from "../src/chat/rows-schema";
import { nativeLayerReply } from "./native-layer-replies";
import { creerFamillePrompts } from "../src/prompts/routes";
import { idGraphiqueSur, nomSur, refsGraphiques } from "../src/charts/incrustation";
import { deleteForChats, root as racineImages } from "../src/images/magasin";
import { appTest } from "./aides";
import { nativeJsonSpelling } from "./vecteurs-moteur";

/** [compte, méthode, chemin, corps, statut sous PostgreSQL si l'étape est propre à SQLite]. */
type Etape = [string, string, string, unknown, number?];

/** The vector step that reads a chat whose saved messages hold a NaN. */
const STORED_NAN_STEP = 112;

/** A store outcome whose result and JSON columns compare on parsed values (rows that differ only by JSON spelling). */
function columnsRespelled(
  o: { resultat?: string; ligne?: Record<string, unknown> | null } | undefined,
): unknown {
  if (o === undefined) return o;
  const resultat = o.resultat === undefined ? {} : { resultat: nativeJsonSpelling(o.resultat) };
  if (!o.ligne) return { ...o, ...resultat };
  const { meta_json, messages_json } = o.ligne;
  return {
    ...o,
    ...resultat,
    ligne: {
      ...o.ligne,
      meta_json: nativeJsonSpelling(meta_json),
      messages_json: nativeJsonSpelling(messages_json),
    },
  };
}

const V = pyJsonLoads(readFileSync(new URL("./vecteurs/chats.json", import.meta.url), "utf-8"), {
  mode: "valeurs",
}) as {
  comptes: [string, number][];
  groupes: [string, string[]][];
  graphiques: Record<string, Record<string, string>>;
  etapes: Etape[];
  ids: Record<string, number>;
  crees: string[];
  reponses: { statut: number; corps: string; entetes: Record<string, string> }[];
  prealables: [number, string][];
  operations: [string, unknown[], Record<string, unknown>, string | null][];
  images: [string, string, string, string][];
  magasin: { resultat?: string; erreur?: string; message?: string; ligne?: Record<string, unknown> | null }[];
  fichiers_restants: string[];
  refs: { texte: unknown; ids: string[] }[];
  noms: { nom: string; utilisateur: string; graphique: string }[];
};

type Args = unknown[] & [number, string, ...unknown[]];

const MOTEURS = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);

/** Recorded store operations that pin a side effect of Python's coercion on a value no caller passes, by index. */
const RETIRED_OPERATIONS: Readonly<Record<number, string>> = {
  10: "todo list given as an object: setChatTodos takes the list todowrite normalized",
  18: "usage figure given as numeric text: the turn's snapshot holds numbers",
  21: "usage percentage given as numeric text: the turn's snapshot holds numbers",
  22: "instant `nan` from text: a non-finite instant becomes now (D-4)",
  24: "usage percentage of an exact half (2.5 %): Math.round gives 3, Python's round gave 2",
  34: "plan mode set with 1: callers pass a boolean (the route refuses anything else)",
  35: "reads back the plan mode of the retired row 34",
};
/** Recorded set_chat_todos given items of other forms (numbers, objects, bare text): setChatTodos takes the text items todowrite normalized, so the items Python stored from them are passed. */
const TODOS_AS_STORED: ReadonlySet<number> = new Set([9]);

/** The todo list a recorded row holds in its `meta_json`. */
function recordedTodos(row: { ligne?: Record<string, unknown> | null } | undefined): unknown[] {
  const meta = row?.ligne?.["meta_json"];
  const decoded: unknown = typeof meta === "string" ? JSON.parse(meta) : null;
  const todos =
    typeof decoded === "object" && decoded !== null
      ? Object.getOwnPropertyDescriptor(decoded, "todos")?.value
      : null;
  return Array.isArray(todos) ? todos : [];
}
/** Recorded upsert_chat operations given their messages as text, by index: callers pass a list, so the list of letters Python stored is passed. */
const MESSAGES_AS_TEXT: ReadonlySet<number> = new Set([4]);
/** One 422 item of the native layer. */
const item = (loc: (string | number)[], msg: string, type = "invalid_type") => ({
  type,
  loc,
  msg,
  input: null,
});
const listOf = (...items: ReturnType<typeof item>[]) => ({ detail: items });
const UNREADABLE = { detail: "Corps JSON invalide." };
/** A recorded step whose answer the native HTTP layer changes (owner decisions D1-D3 of step 4.8): reason, new status and reply, and the readable request that leaves the state the recorded step left, so the later steps replay as recorded. */
interface ChangedStep {
  readonly reason: string;
  readonly outcome: readonly [number, unknown];
  readonly replay?: (recorded: unknown) => unknown;
}
const CHANGED_STEPS: Readonly<Record<number, ChangedStep>> = {
  3: {
    reason: "wrong type: the 422 list",
    outcome: [422, listOf(item(["body", "plan_mode"], "type invalide (booléen attendu)"))],
  },
  4: { reason: "unreadable body refused (was read as {})", outcome: [400, UNREADABLE], replay: () => ({}) },
  10: {
    reason: "wrong type: 422 (was 500)",
    outcome: [422, listOf(item(["body", "title"], "type invalide (texte attendu)"))],
  },
  11: {
    reason: "body not an object: 422 (was 500)",
    outcome: [422, listOf(item(["body"], "type invalide (objet attendu)"))],
  },
  12: { reason: "unreadable body: the one text", outcome: [400, UNREADABLE] },
  14: {
    reason: "wrong type: the 422 list",
    outcome: [422, listOf(item(["body", "tools"], "type invalide (liste attendu)"))],
  },
  15: {
    reason: "wrong item type: the 422 list",
    outcome: [422, listOf(item(["body", "tools", 1], "type invalide (texte attendu)"))],
  },
  18: {
    reason: "wrong type: the 422 list",
    outcome: [422, listOf(item(["body", "plan_mode"], "type invalide (booléen attendu)"))],
  },
  27: {
    reason: "lone surrogate refused by the reader (was 409 from the database)",
    outcome: [400, UNREADABLE],
  },
  28: {
    reason: "messages must be a list (Python stored the letters of the text)",
    outcome: [422, listOf(item(["body", "messages"], "type invalide (liste attendu)"))],
    replay: () => ({ messages: ["a", "b", "c"], title: "Titre posé" }),
  },
  33: {
    reason: "messages must be a list: 422 (was 500)",
    outcome: [422, listOf(item(["body", "messages"], "type invalide (liste attendu)"))],
  },
  38: {
    reason: "missing query text: the 422 list",
    outcome: [422, listOf(item(["query", "q"], "champ requis"))],
  },
  39: {
    reason: "query integer that is not digits: the 422 list",
    outcome: [422, listOf(item(["query", "archived"], "type invalide (entier attendu)"))],
  },
  45: {
    reason: "ids are texts (Python wrote 5 as '5')",
    outcome: [422, listOf(item(["body", "ids", 2], "type invalide (texte attendu)"))],
    replay: () => ({ ids: ["{c0}", "nope", "5"] }),
  },
  46: {
    reason: "ids must be a list: the 422 list",
    outcome: [422, listOf(item(["body", "ids"], "type invalide (liste attendu)"))],
  },
  52: {
    reason: "ids are texts (Python wrote null as 'None')",
    outcome: [422, listOf(item(["body", "ids", 2], "type invalide (texte attendu)"))],
    replay: () => ({ ids: ["{c2}", "x", "None"] }),
  },
  53: {
    reason: "ids must be a list: the 422 list",
    outcome: [422, listOf(item(["body", "ids"], "type invalide (liste attendu)"))],
  },
  61: {
    reason: "wrong type: 422 (was 500)",
    outcome: [422, listOf(item(["body", "content"], "type invalide (texte attendu)"))],
  },
  66: {
    reason: "user_ids must be a list: the 422 list",
    outcome: [422, listOf(item(["body", "user_ids"], "type invalide (liste attendu)"))],
  },
  67: {
    reason: "user_ids hold integers: the 422 list",
    outcome: [422, listOf(item(["body", "user_ids", 0], "type invalide (nombre attendu)"))],
  },
  68: {
    reason: "user_ids hold integers: the 422 list",
    outcome: [
      422,
      listOf(
        item(["body", "user_ids", 0], "type invalide (nombre attendu)"),
        item(["body", "user_ids", 1], "type invalide (entier attendu)"),
        item(["body", "user_ids", 2], "type invalide (nombre attendu)"),
      ),
    ],
  },
  79: {
    reason: "ids are numbers (Python read the text '4' as 4): the 422 list",
    outcome: [422, listOf(item(["body", "ids", 1], "type invalide (nombre attendu)"))],
  },
  92: {
    reason: "body not an object: 422 (was a 400 text)",
    outcome: [422, listOf(item(["body"], "type invalide (objet attendu)"))],
  },
  93: { reason: "unreadable body: the one text", outcome: [400, UNREADABLE] },
  101: {
    reason: "the name is a text: the 422 list",
    outcome: [422, listOf(item(["body", "name"], "type invalide (texte attendu)"))],
  },
  102: {
    reason: "content and title are texts (Python stored 1.0 as '1.0')",
    outcome: [
      422,
      listOf(
        item(["body", "content"], "type invalide (texte attendu)"),
        item(["body", "title"], "type invalide (texte attendu)"),
      ),
    ],
  },
  103: {
    reason: "content and title are texts (Python wrote its own spelling of 1e16 and a list)",
    outcome: [
      422,
      listOf(
        item(["body", "content"], "type invalide (texte attendu)"),
        item(["body", "title"], "type invalide (texte attendu)"),
      ),
    ],
  },
  105: {
    reason: "ids are texts (Python wrote 1.0 as '1.0')",
    outcome: [422, listOf(item(["body", "ids", 0], "type invalide (texte attendu)"))],
    replay: () => ({ ids: ["1.0"] }),
  },
  106: {
    reason: "ids are texts (Python wrote the numbers in its own spelling)",
    outcome: [
      422,
      listOf(
        item(["body", "ids", 0], "type invalide (texte attendu)"),
        item(["body", "ids", 1], "type invalide (texte attendu)"),
      ),
    ],
    replay: () => ({ ids: ["1e+16", "18446744073709551617"] }),
  },
  109: {
    reason: "a body nested 5,000 levels deep is out of bounds before any field is read (Python stored it)",
    outcome: [422, listOf(item(["body"], "hors bornes", "too_big"))],
  },
  110: {
    reason: "the chat holds no message, step 109 stored none",
    outcome: [
      200,
      {
        id: "1",
        title: "Préalable 1",
        updated_at: 1700000003,
        archived: false,
        messages: [],
        tools: null,
        plan_mode: false,
        todos: [],
        ctx_pruned_keys: [],
        ctx_usage: null,
        llm_user_suffixes: {},
      },
    ],
  },
  111: {
    reason: "NaN is not JSON: refused by the reader",
    outcome: [400, UNREADABLE],
    replay: (recorded) => String(recorded).replace("NaN", "null"),
  },
  113: {
    reason: "the title is a text (Python stored 5 as '5')",
    outcome: [422, listOf(item(["body", "title"], "type invalide (texte attendu)"))],
    replay: (recorded) => String(recorded).replace('"title": 5,', '"title": "5",'),
  },
  115: {
    reason: "the title is a text (Python stored true as '1')",
    outcome: [422, listOf(item(["body", "title"], "type invalide (texte attendu)"))],
    replay: (recorded) => String(recorded).replace('"title": true,', '"title": "1",'),
  },
  117: {
    reason: "the title is a text (Python stored 1.0 as '1.0')",
    outcome: [422, listOf(item(["body", "title"], "type invalide (texte attendu)"))],
    replay: (recorded) => String(recorded).replace('"title": 1.0,', '"title": "1.0",'),
  },
  119: {
    reason: "the title is a text: 422 (was 500)",
    outcome: [422, listOf(item(["body", "title"], "type invalide (texte attendu)"))],
  },
};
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

describe("références de graphiques et noms sûrs (vecteurs)", () => {
  it("`\\s` et `\\b` de Python, blocs chart-ref et poignées !id ; lettres et chiffres Unicode", () => {
    // Retired: U+001C to U+001F are white space for Python's `\s` only; a chart-ref block holding one is not a block (a model writes spaces and line breaks).
    const pythonOnlySpace = (t: unknown): boolean =>
      typeof t === "string" && [...t].some((ch) => ch >= "\u001c" && ch <= "\u001f");
    for (const c of V.refs) {
      const expected = pythonOnlySpace(c.texte) ? [] : c.ids;
      expect([...refsGraphiques(c.texte)].sort(), String(c.texte)).toEqual(expected);
    }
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
    await initialiserBase(t.base);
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
    restaurer = surchargerConfig({ DB_PATH: join(graphiques, "user_db", "app.db") });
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
    const versPython = (texte: string): string =>
      crees.reduce((s, id, k) => s.replaceAll(id, V.crees[k] ?? id), texte);
    const versTs = (texte: string): string => crees.reduce((s, id, k) => s.replaceAll(`{c${k}}`, id), texte);
    for (const [k, [u, id]] of V.prealables.entries())
      await upsertChat(t.base, u, id, `Préalable ${id}`, [], 1_700_000_000 + k);
    const send = async (nom: string, methode: string, chemin: string, corps: unknown) => {
      const entetes: Record<string, string> = { "x-uid": String(V.ids[nom]) };
      let payload: Buffer | undefined;
      if (typeof corps === "string" && corps.startsWith("<<"))
        payload = octetsSurrogatepass(corps.slice(2, -2));
      else if (corps !== null)
        payload = octetsSurrogatepass(versTs(pyJsonDumps(corps, { ensureAscii: false })));
      if (payload !== undefined) entetes["content-type"] = "application/json";
      return app.inject({
        method: methode as "GET",
        url: versTs(chemin),
        headers: entetes,
        ...(payload ? { payload } : {}),
      });
    };
    for (const [i, [nom, methode, chemin, corps, statutPg]] of V.etapes.entries()) {
      vi.setSystemTime((T0 + 10 * i) * 1000);
      let r = await send(nom, methode, chemin, corps);
      const changed = CHANGED_STEPS[i];
      if (changed !== undefined) {
        expect(
          [r.statusCode, r.statusCode === 500 ? r.body : r.json()],
          `étape ${i} : ${changed.reason}`,
        ).toEqual(changed.outcome);
        if (changed.replay === undefined) continue;
        r = await send(nom, methode, chemin, changed.replay(corps));
      }
      if (methode === "POST" && chemin === "/api/saved/chats/new" && r.statusCode === 200)
        crees.push((r.json() as { id: string }).id);
      const attendu = V.reponses[i] === undefined ? undefined : nativeLayerReply(V.reponses[i]);
      const vus = Object.fromEntries(
        ["cache-control", "pragma", "expires"].flatMap((k) =>
          r.headers[k] ? [[k, String(r.headers[k])]] : [],
        ),
      );
      // Changed: a NaN saved by the previous step is read back as null (stored rows), so this chat loads instead of failing with 500.
      if (i === STORED_NAN_STEP) {
        expect(attendu?.statut).toBe(500);
        expect([r.statusCode, (r.json() as { messages: unknown }).messages]).toEqual([
          200,
          [{ role: "user", content: "y".repeat(80), v: null }],
        ]);
        continue;
      }
      if (moteur === "postgres" && statutPg !== undefined) {
        expect(r.statusCode, `étape ${i} (postgres) : ${methode} ${chemin}`).toBe(statutPg);
        continue;
      }
      expect(
        { statut: r.statusCode, corps: nativeJsonSpelling(versPython(r.body)), entetes: vus },
        `étape ${i} : ${methode} ${chemin}`,
      ).toEqual({ ...attendu, corps: nativeJsonSpelling(attendu?.corps) });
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
        addChatPrunedKeys(b, u, c, cles as unknown[], (kw["cap"] as number) ?? 500),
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
      if (Object.hasOwn(RETIRED_OPERATIONS, i)) continue;
      vi.setSystemTime((1_900_000_000 + 10 * i) * 1000);
      const operation = operations[nom];
      if (!operation) throw new Error(`opération inconnue : ${nom}`);
      if (MESSAGES_AS_TEXT.has(i) && typeof args[3] === "string") args[3] = [...args[3]];
      if (TODOS_AS_STORED.has(i)) args[2] = recordedTodos(V.magasin[i]);
      let obtenu: (typeof V.magasin)[number];
      try {
        obtenu = {
          resultat: pyJsonDumps((await operation(args as Args, kw)) ?? null, { ensureAscii: false }),
        };
      } catch (e) {
        if (e instanceof ErreurPython) obtenu = { erreur: e.type, message: e.message };
        else if (e instanceof ChatIdCollisionError || e instanceof Utf8EncodeError)
          obtenu = { erreur: "ValueError", message: e.message };
        else if (e instanceof ErreurCle) obtenu = { erreur: "KeyError", message: e.message };
        else throw e;
      }
      if (chat) {
        const ligne = await b.get(
          "SELECT title, meta_json, messages_json, updated_at FROM chats WHERE id=? AND user_id=4",
          [chat],
        );
        obtenu.ligne = ligne ? { ...ligne, updated_at: versFlottantPy(Number(ligne["updated_at"])) } : null;
      }
      expect(columnsRespelled(obtenu), `opération ${i} : ${nom}`).toEqual(columnsRespelled(V.magasin[i]));
    }
    const restants = (readdirSync(racine, { recursive: true, withFileTypes: true }) as Dirent[])
      .filter((d) => d.isFile())
      .map((d) => relative(racine, join(d.parentPath, d.name)))
      .sort();
    expect(restants).toEqual(V.fichiers_restants);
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

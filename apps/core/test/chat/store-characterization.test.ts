// SPDX-License-Identifier: MIT
/** apps/core/test/chat/store-characterization.test.ts — how the chat store reads its rows and `meta_json`, what it answers the interface and whose chat each operation reaches, form by form. */
import { createUser } from "@elpis/auth";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { creerFamilleChats } from "../../src/chat/routes-chats";
import {
  archiveChat,
  deleteChat,
  deleteChatsByIds,
  finalizeTurnMeta,
  getChat,
  getChatPlanMode,
  getChatTodos,
  listChats,
  renameChat,
  searchChats,
  setChatPlanMode,
  setChatTodos,
  setChatTools,
  setTitleIfDefault,
  unarchiveChat,
  upsertChat,
} from "../../src/chat/stockage";
import { appTest } from "../aides";

const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);

/** One value per meta key and row, cycled: absent (`undefined`), then the forms writers produce, then odd ones. */
const META_FORMS: Record<string, unknown[]> = {
  tools: [undefined, ["fs", "-edit"], null, "fs", {}, 5],
  plan_mode: [undefined, true, false, null, 1, 0, "false", "", [], { a: 1 }],
  todos: [undefined, [{ content: "a", status: "pending", priority: "medium" }], null, "x", {}],
  ctx_pruned_keys: [undefined, ["k1"], [5, "k2"], "k", null],
  ctx_usage: [undefined, { used: 1, total: 2, pct: 50, model: "m", ts: 1.5 }, [], "x", null],
  llm_user_suffixes: [undefined, { "0:abc": "s" }, [], "x", { "1:def": 5 }],
  secrets: [undefined, [3, 4], {}, "x"],
};
const ROWS = 10;

function metaOfRow(i: number): Record<string, unknown> {
  const meta: Record<string, unknown> = { unknown_key: i };
  for (const [k, forms] of Object.entries(META_FORMS)) {
    const v = forms[i % forms.length];
    if (v !== undefined) meta[k] = v;
  }
  return meta;
}

describe.each(ENGINES)("chat store rows and meta (%s)", (engine) => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  const get = async (uid: number, path: string): Promise<[number, string]> => {
    const r = await app.inject({ method: "GET", url: path, headers: { "x-uid": String(uid) } });
    return [r.statusCode, r.body];
  };
  const insert = (uid: number, id: string, cols: Record<string, unknown>): Promise<unknown> =>
    t.base.run(
      "INSERT INTO chats(id, user_id, title, messages_json, updated_at, archived, meta_json) VALUES (?,?,?,?,?,?,?)",
      [
        id,
        uid,
        (cols["title"] ?? "T") as string,
        (cols["messages_json"] ?? "[]") as string,
        (cols["updated_at"] ?? 1_700_000_000.25) as number,
        (cols["archived"] ?? 0) as number,
        (cols["meta_json"] ?? "{}") as string,
      ],
    );

  beforeAll(async () => {
    t = ouvrirBaseDeTest(engine);
    await initialiserBase(t.base);
    for (const name of ["alice", "bob"]) await createUser(t.base, name, `pw-${name}`);
    vi.stubEnv("APP_MAX_RECENT_CHATS", "50");
    app = await appTest({
      familles: [creerFamilleChats({ base: t.base })],
      gardes: {
        session: (req) => {
          req.utilisateur = { id: Number(req.headers["x-uid"]), username: null };
        },
      },
    });
    for (let i = 0; i < ROWS; i++) await insert(1, `m${i}`, { meta_json: JSON.stringify(metaOfRow(i)) });
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await app.close();
    await t.fermer();
  });

  it("GET a chat answers each meta form as the interface reads it", async () => {
    const bodies: string[] = [];
    for (let i = 0; i < ROWS; i++) {
      const [status, body] = await get(1, `/api/saved/chats/m${i}`);
      bodies.push(`${status} ${body}`);
    }
    expect(bodies).toMatchInlineSnapshot(`
      [
        "200 {"id":"m0","title":"T","updated_at":1700000000.25,"archived":false,"project_id":null,"messages":[],"tools":null,"plan_mode":false,"todos":[],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{}}",
        "200 {"id":"m1","title":"T","updated_at":1700000000.25,"archived":false,"project_id":null,"messages":[],"tools":["fs","-edit"],"plan_mode":true,"todos":[{"content":"a","status":"pending","priority":"medium"}],"ctx_pruned_keys":["k1"],"ctx_usage":{"used":1,"total":2,"pct":50,"model":"m","ts":1.5},"llm_user_suffixes":{"0:abc":"s"},"secrets":[3,4]}",
        "200 {"id":"m2","title":"T","updated_at":1700000000.25,"archived":false,"project_id":null,"messages":[],"tools":null,"plan_mode":false,"todos":[],"ctx_pruned_keys":[5,"k2"],"ctx_usage":null,"llm_user_suffixes":{}}",
        "200 {"id":"m3","title":"T","updated_at":1700000000.25,"archived":false,"project_id":null,"messages":[],"tools":null,"plan_mode":false,"todos":[],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{}}",
        "200 {"id":"m4","title":"T","updated_at":1700000000.25,"archived":false,"project_id":null,"messages":[],"tools":null,"plan_mode":true,"todos":[],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{"1:def":5}}",
        "200 {"id":"m5","title":"T","updated_at":1700000000.25,"archived":false,"project_id":null,"messages":[],"tools":null,"plan_mode":false,"todos":[],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{},"secrets":[3,4]}",
        "200 {"id":"m6","title":"T","updated_at":1700000000.25,"archived":false,"project_id":null,"messages":[],"tools":null,"plan_mode":true,"todos":[{"content":"a","status":"pending","priority":"medium"}],"ctx_pruned_keys":["k1"],"ctx_usage":{"used":1,"total":2,"pct":50,"model":"m","ts":1.5},"llm_user_suffixes":{"0:abc":"s"}}",
        "200 {"id":"m7","title":"T","updated_at":1700000000.25,"archived":false,"project_id":null,"messages":[],"tools":["fs","-edit"],"plan_mode":true,"todos":[],"ctx_pruned_keys":[5,"k2"],"ctx_usage":null,"llm_user_suffixes":{}}",
        "200 {"id":"m8","title":"T","updated_at":1700000000.25,"archived":false,"project_id":null,"messages":[],"tools":null,"plan_mode":true,"todos":[],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{}}",
        "200 {"id":"m9","title":"T","updated_at":1700000000.25,"archived":false,"project_id":null,"messages":[],"tools":null,"plan_mode":true,"todos":[],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{"1:def":5},"secrets":[3,4]}",
      ]
    `);
  });

  it("meta_json text forms: blank, not JSON, not an object, NaN inside", async () => {
    // the stored todo list is read item by item; an item that is not a written todo (here `1`) is skipped.
    const texts = ["", "not json", "[1]", "null", '"x"', '{"plan_mode": true, "n": NaN}', '{"todos": [1.0]}'];
    const out: string[] = [];
    for (const [i, text] of texts.entries()) {
      await insert(1, `t${i}`, { meta_json: text });
      const [status, body] = await get(1, `/api/saved/chats/t${i}`);
      out.push(`${status} ${body}`);
      out.push(
        `plan=${String(await getChatPlanMode(t.base, 1, `t${i}`))} todos=${(await getChatTodos(t.base, 1, `t${i}`)).length}`,
      );
    }
    expect(out).toMatchInlineSnapshot(`
      [
        "200 {"id":"t0","title":"T","updated_at":1700000000.25,"archived":false,"project_id":null,"messages":[],"tools":null,"plan_mode":false,"todos":[],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{}}",
        "plan=false todos=0",
        "200 {"id":"t1","title":"T","updated_at":1700000000.25,"archived":false,"project_id":null,"messages":[],"tools":null,"plan_mode":false,"todos":[],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{}}",
        "plan=false todos=0",
        "200 {"id":"t2","title":"T","updated_at":1700000000.25,"archived":false,"project_id":null,"messages":[],"tools":null,"plan_mode":false,"todos":[],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{}}",
        "plan=false todos=0",
        "200 {"id":"t3","title":"T","updated_at":1700000000.25,"archived":false,"project_id":null,"messages":[],"tools":null,"plan_mode":false,"todos":[],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{}}",
        "plan=false todos=0",
        "200 {"id":"t4","title":"T","updated_at":1700000000.25,"archived":false,"project_id":null,"messages":[],"tools":null,"plan_mode":false,"todos":[],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{}}",
        "plan=false todos=0",
        "200 {"id":"t5","title":"T","updated_at":1700000000.25,"archived":false,"project_id":null,"messages":[],"tools":null,"plan_mode":true,"todos":[],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{}}",
        "plan=true todos=0",
        "200 {"id":"t6","title":"T","updated_at":1700000000.25,"archived":false,"project_id":null,"messages":[],"tools":null,"plan_mode":false,"todos":[1],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{}}",
        "plan=false todos=0",
      ]
    `);
  });

  it("messages_json forms and the spelling of numbers in a chat and in the lists", async () => {
    const forms = ["", "[]", "[1.0, 2, 18446744073709551617, NaN, -0.0, 1e16]", "{}", '"abc"', "[{"];
    const out: string[] = [];
    for (const [i, text] of forms.entries()) {
      await insert(2, `x${i}`, {
        messages_json: text,
        updated_at: i % 2 ? 1_700_000_100 : 1_700_000_100.5,
        archived: i % 3,
      });
      out.push((await get(2, `/api/saved/chats/x${i}`)).join(" "));
    }
    out.push((await get(2, "/api/saved/chats")).join(" "));
    out.push((await get(2, "/api/saved/chats?archived=1")).join(" "));
    out.push((await get(2, "/api/saved/chats/search?q=T")).join(" "));
    expect(out).toMatchInlineSnapshot(`
      [
        "200 {"id":"x0","title":"T","updated_at":1700000100.5,"archived":false,"project_id":null,"messages":[],"tools":null,"plan_mode":false,"todos":[],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{}}",
        "200 {"id":"x1","title":"T","updated_at":1700000100,"archived":true,"project_id":null,"messages":[],"tools":null,"plan_mode":false,"todos":[],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{}}",
        "200 {"id":"x2","title":"T","updated_at":1700000100.5,"archived":true,"project_id":null,"messages":[1,2,18446744073709552000,null,0,10000000000000000],"tools":null,"plan_mode":false,"todos":[],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{}}",
        "200 {"id":"x3","title":"T","updated_at":1700000100,"archived":false,"project_id":null,"messages":{},"tools":null,"plan_mode":false,"todos":[],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{}}",
        "200 {"id":"x4","title":"T","updated_at":1700000100.5,"archived":true,"project_id":null,"messages":"abc","tools":null,"plan_mode":false,"todos":[],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{}}",
        "500 Internal Server Error",
        "200 {"items":[{"id":"x0","title":"T","updated_at":1700000100.5,"archived":false,"project_id":null},{"id":"x3","title":"T","updated_at":1700000100,"archived":false,"project_id":null}]}",
        "200 {"items":[{"id":"x4","title":"T","updated_at":1700000100.5,"archived":true,"project_id":null},{"id":"x1","title":"T","updated_at":1700000100,"archived":true,"project_id":null}]}",
        "200 {"items":[{"id":"x0","title":"T","updated_at":1700000100.5,"archived":false,"project_id":null},{"id":"x3","title":"T","updated_at":1700000100,"archived":false,"project_id":null}]}",
      ]
    `);
  });

  it("whose chat each operation reaches: bob on alice's chat, alice on her own", async () => {
    await upsertChat(t.base, 1, "own", "Mine", [{ role: "user", content: "q" }], 1_700_000_500);
    const ops: [string, (uid: number) => Promise<unknown>][] = [
      ["getChat", async (u) => (await getChat(t.base, u, "own")) !== null],
      ["listChats", async (u) => (await listChats(t.base, u, 0)).some((c) => c.id === "own")],
      ["searchChats", async (u) => (await searchChats(t.base, u, "Mine")).some((c) => c.id === "own")],
      ["getChatPlanMode", (u) => getChatPlanMode(t.base, u, "own")],
      ["getChatTodos", (u) => getChatTodos(t.base, u, "own")],
      ["setChatPlanMode", (u) => setChatPlanMode(t.base, u, "own", true)],
      ["setChatTools", (u) => setChatTools(t.base, u, "own", ["fs"])],
      ["setChatTodos", (u) => setChatTodos(t.base, u, "own", [{ content: "c", status: "", priority: "" }])],
      ["finalizeTurnMeta", (u) => finalizeTurnMeta(t.base, u, "own", { planModeOff: true })],
      ["setTitleIfDefault", (u) => setTitleIfDefault(t.base, u, "own", "New", "Mine")],
      ["renameChat", (u) => renameChat(t.base, u, "own", "Renamed")],
      ["archiveChat", (u) => archiveChat(t.base, u, "own")],
      ["unarchiveChat", (u) => unarchiveChat(t.base, u, "own")],
      ["upsertChat guarded", (u) => upsertChat(t.base, u, "own", "X", [], 1_700_000_600, 1)],
      ["deleteChatsByIds", (u) => deleteChatsByIds(t.base, u, ["nope"])],
    ];
    const table: string[] = [];
    for (const [name, op] of ops) {
      const outcome = async (u: number): Promise<string> => {
        try {
          return JSON.stringify((await op(u)) ?? null);
        } catch (e) {
          return e instanceof Error ? `${e.name}: ${e.message}` : `throws ${String(e)}`;
        }
      };
      table.push(`${name}: bob=${await outcome(2)} alice=${await outcome(1)}`);
    }
    let collision: string;
    try {
      await upsertChat(t.base, 2, "own", "X", [], 1_700_000_700);
      collision = "written";
    } catch (e) {
      collision = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    }
    table.push(`upsertChat unguarded bob: ${collision}`);
    table.push(
      `deleteChat: bob=${String(await deleteChat(t.base, 2, "own"))} alice=${String(await deleteChat(t.base, 1, "own"))}`,
    );
    expect(table).toMatchInlineSnapshot(`
      [
        "getChat: bob=false alice=true",
        "listChats: bob=false alice=true",
        "searchChats: bob=false alice=true",
        "getChatPlanMode: bob=false alice=false",
        "getChatTodos: bob=[] alice=[]",
        "setChatPlanMode: bob=false alice=true",
        "setChatTools: bob=false alice=true",
        "setChatTodos: bob=false alice=true",
        "finalizeTurnMeta: bob=false alice=true",
        "setTitleIfDefault: bob=false alice=true",
        "renameChat: bob=false alice=true",
        "archiveChat: bob=false alice=true",
        "unarchiveChat: bob=false alice=true",
        "upsertChat guarded: bob=ChatIdCollisionError: chat_id collision: chat 'own' exists for a different user alice=false",
        "deleteChatsByIds: bob=0 alice=0",
        "upsertChat unguarded bob: ChatIdCollisionError: chat_id collision: chat 'own' exists for a different user",
        "deleteChat: bob=false alice=true",
      ]
    `);
  });

  it("finalizeTurnMeta keeps the keys it does not write and merges pruned keys, tools and suffixes", async () => {
    await insert(1, "fin", {
      meta_json: JSON.stringify({
        zz: 1,
        ctx_pruned_keys: ["a", "b"],
        llm_user_suffixes: { "0:aa": "s0", "1:bb": "s1", "2:cc": "s2", "x:dd": "sx" },
        rag: { collections: ["c"] },
      }),
    });
    const steps: [string, Parameters<typeof finalizeTurnMeta>[3]][] = [
      ["pruned", { prunedKeys: ["b", "c", 5, ""], cap: 3 }],
      ["tools", { tools: ["fs", "", "  ", 3, "x".repeat(70)] }],
      ["suffixes", { userSuffixes: { "3:dd": "new", "4:ee": "", "": "empty key" }, suffixDropFromRank: 1 }],
      ["usage", { ctxUsage: { used: 10, total: 40, model: "m", ts: 1_700_000_000.5 } }],
      ["plan off", { planModeOff: true }],
    ];
    const out: string[] = [];
    for (const [label, fin] of steps) {
      await finalizeTurnMeta(t.base, 1, "fin", fin);
      const row = await t.base.get<{ meta_json: string }>("SELECT meta_json FROM chats WHERE id='fin'");
      out.push(`${label}: ${row?.meta_json ?? "absent"}`);
    }
    await insert(1, "odd", { meta_json: JSON.stringify({ ctx_pruned_keys: [{ a: 1 }, "k"] }) });
    try {
      out.push(`odd pruned list: ${String(await finalizeTurnMeta(t.base, 1, "odd", { prunedKeys: ["n"] }))}`);
    } catch (e) {
      out.push(`odd pruned list: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
    }
    expect(out).toMatchInlineSnapshot(`
      [
        "pruned: {"zz":1,"ctx_pruned_keys":["a","b","c"],"llm_user_suffixes":{"0:aa":"s0","1:bb":"s1","2:cc":"s2","x:dd":"sx"},"rag":{"collections":["c"]}}",
        "tools: {"zz":1,"ctx_pruned_keys":["a","b","c"],"llm_user_suffixes":{"0:aa":"s0","1:bb":"s1","2:cc":"s2","x:dd":"sx"},"rag":{"collections":["c"]},"tools":["fs","xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"]}",
        "suffixes: {"zz":1,"ctx_pruned_keys":["a","b","c"],"llm_user_suffixes":{"0:aa":"s0","x:dd":"sx","3:dd":"new"},"rag":{"collections":["c"]},"tools":["fs","xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"]}",
        "usage: {"zz":1,"ctx_pruned_keys":["a","b","c"],"llm_user_suffixes":{"0:aa":"s0","x:dd":"sx","3:dd":"new"},"rag":{"collections":["c"]},"tools":["fs","xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"],"ctx_usage":{"used":10,"total":40,"pct":25,"model":"m","ts":1700000000.5}}",
        "plan off: {"zz":1,"ctx_pruned_keys":["a","b","c"],"llm_user_suffixes":{"0:aa":"s0","x:dd":"sx","3:dd":"new"},"rag":{"collections":["c"]},"tools":["fs","xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"],"ctx_usage":{"used":10,"total":40,"pct":25,"model":"m","ts":1700000000.5},"plan_mode":false}",
        "odd pruned list: true",
      ]
    `);
  });
});

describe("context usage report", () => {
  it("each figure of a report, as finalizeTurnMeta stores it", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    await createUser(t.base, "alice", "pw");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_800_000_000_500);
    const forms: unknown[] = [
      { used: 50, total: 100, pct: 50, model: "m", ts: 1_700_000_000.5 },
      { used: 50, total: 100 },
      { used: 150, total: 100, pct: 150 },
      { used: 3.9, total: 7.2 },
      { used: true, total: 4 },
      { used: "12", total: "40" },
      { used: 0, total: 10 },
      { used: -5, total: 10 },
      { used: 5, total: 10, pct: -1 },
      { used: 5, total: 10, pct: 30.7 },
      { used: 5, total: 10, pct: "30" },
      { used: 5, total: 10, ts: 0 },
      { used: 5, total: 10, ts: -3 },
      { used: 5, total: 10, ts: "nan" },
      { used: 5, total: 10, ts: Number.NaN },
      { used: 5, total: 10, ts: "x" },
      { used: 5, total: 10, ts: 1_700_000_000 },
      { used: 5, total: 10, model: "x".repeat(130) },
      { used: 5, total: 10, model: 7 },
      { used: 5, total: 10, model: "" },
      { used: 18446744073709551617n, total: 10 },
      { used: 5, total: Number.NaN },
      { used: null, total: 10 },
      [],
      null,
    ];
    const out: string[] = [];
    for (const [i, f] of forms.entries()) {
      await t.base.run(
        "INSERT INTO chats(id, user_id, title, messages_json, updated_at, archived, meta_json) VALUES (?, 1, 'T', '[]', 1, 0, '{}')",
        [`u${i}`],
      );
      try {
        await finalizeTurnMeta(t.base, 1, `u${i}`, { ctxUsage: f });
        const row = await t.base.get<{ meta_json: string }>("SELECT meta_json FROM chats WHERE id=?", [
          `u${i}`,
        ]);
        out.push(row?.meta_json ?? "absent");
      } catch (e) {
        out.push(e instanceof Error ? `${e.name}: ${e.message}` : `throws ${String(e)}`);
      }
    }
    vi.useRealTimers();
    await t.fermer();
    expect(out).toMatchInlineSnapshot(`
      [
        "{"ctx_usage":{"used":50,"total":100,"pct":50,"model":"m","ts":1700000000.5}}",
        "{"ctx_usage":{"used":50,"total":100,"pct":50,"model":"","ts":1800000000.5}}",
        "{"ctx_usage":{"used":150,"total":100,"pct":100,"model":"","ts":1800000000.5}}",
        "{"ctx_usage":{"used":3,"total":7,"pct":43,"model":"","ts":1800000000.5}}",
        "{}",
        "{}",
        "{}",
        "{}",
        "{"ctx_usage":{"used":5,"total":10,"pct":50,"model":"","ts":1800000000.5}}",
        "{"ctx_usage":{"used":5,"total":10,"pct":30,"model":"","ts":1800000000.5}}",
        "{"ctx_usage":{"used":5,"total":10,"pct":50,"model":"","ts":1800000000.5}}",
        "{"ctx_usage":{"used":5,"total":10,"pct":50,"model":"","ts":1800000000.5}}",
        "{"ctx_usage":{"used":5,"total":10,"pct":50,"model":"","ts":-3}}",
        "{"ctx_usage":{"used":5,"total":10,"pct":50,"model":"","ts":1800000000.5}}",
        "{"ctx_usage":{"used":5,"total":10,"pct":50,"model":"","ts":1800000000.5}}",
        "{"ctx_usage":{"used":5,"total":10,"pct":50,"model":"","ts":1800000000.5}}",
        "{"ctx_usage":{"used":5,"total":10,"pct":50,"model":"","ts":1700000000}}",
        "{"ctx_usage":{"used":5,"total":10,"pct":50,"model":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx","ts":1800000000.5}}",
        "{"ctx_usage":{"used":5,"total":10,"pct":50,"model":"","ts":1800000000.5}}",
        "{"ctx_usage":{"used":5,"total":10,"pct":50,"model":"","ts":1800000000.5}}",
        "{}",
        "{}",
        "{}",
        "{}",
        "{}",
      ]
    `);
  });
});

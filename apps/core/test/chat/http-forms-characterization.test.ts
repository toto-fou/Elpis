// SPDX-License-Identifier: MIT
/** apps/core/test/chat/http-forms-characterization.test.ts — how the chat routes read their bodies and parameters: each request form and its status and reply (saved chats, run control, manual compression). */
import "../moteur-environnement";

import { dependancesParDefaut } from "@elpis/auth";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { getChat, getChatPlanMode, upsertChat } from "../../src/chat/stockage";
import { creerFamilleChats } from "../../src/chat/routes-chats";
import { creerFamilleChatCompression, reglerCompressionPourTests } from "../../src/chat/routes-compression";
import { creerFamilleChatControle } from "../../src/chat/routes-controle";
import { brancherLlm } from "../../src/llm/branchement";
import { viderEtatPourTests } from "../../src/turn/etat";
import { appTest } from "../aides";

/** A request: method, URL, body bytes (a string is sent as UTF-8), content type. */
type Request = readonly [
  method: "GET" | "POST" | "PUT" | "PATCH",
  url: string,
  body?: string | Buffer,
  type?: string,
];

/** Status and reply of a request; a created chat id reads `<id>`. */
type Outcome = readonly [number, unknown];

const LONG_TEXT = "Bonjour, voici une conversation assez longue pour le garde de longueur.";
const HISTORY = [{ role: "user", content: LONG_TEXT }];
const RESUME = "## Contexte\n- tâche\n## Fait\n- rien\n## Suite\n- fin";

let t: BaseDeTest;
let app: FastifyInstance;

beforeAll(async () => {
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  brancherLlm(t.base);
  for (const name of ["alice", "bob"])
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES(?,?,?,?,?)",
      [name, "s", "h", 0, 0],
    );
  app = await appTest({
    familles: [
      creerFamilleChats({ base: t.base }),
      creerFamilleChatControle({ base: t.base, auth: dependancesParDefaut(t.base, () => "s") }),
      creerFamilleChatCompression({ base: t.base }),
    ],
    gardes: {
      session: (req) => {
        req.utilisateur = { id: 1, username: "alice" };
      },
    },
  });
});

afterAll(async () => {
  await app.close();
  await t.fermer();
});

afterEach(() => {
  reglerCompressionPourTests(null);
  viderEtatPourTests();
});

async function send([method, url, body, type = "application/json"]: Request): Promise<Outcome> {
  const r = await app.inject({
    method,
    url,
    headers: body === undefined ? {} : { "content-type": type },
    ...(body === undefined ? {} : { payload: body }),
  });
  let reply: unknown;
  try {
    reply = r.json();
  } catch {
    reply = r.body;
  }
  if (reply !== null && typeof reply === "object" && "id" in reply && typeof reply.id === "string")
    reply = { ...reply, id: "<id>" };
  return [r.statusCode, reply];
}

/** Outcomes of `rows`, by label, each on a chat `c` freshly saved with `HISTORY`. */
async function outcomes(rows: Readonly<Record<string, Request>>): Promise<Record<string, Outcome>> {
  const out: Record<string, Outcome> = {};
  for (const [label, row] of Object.entries(rows)) {
    await upsertChat(t.base, 1, "c", "Titre", HISTORY, 1_700_000_000);
    out[label] = await send(row);
  }
  return out;
}

const utf16 = (text: string): Buffer =>
  Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
const notUtf8 = Buffer.from([0x7b, 0x22, 0x74, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]);

describe("POST /api/saved/chats/new: body forms", () => {
  it("each form, its status and reply, and the plan mode it seals", async () => {
    const rows: Record<string, Request> = {
      absent: ["POST", "/api/saved/chats/new"],
      null: ["POST", "/api/saved/chats/new", "null"],
      list: ["POST", "/api/saved/chats/new", "[]"],
      invalid: ["POST", "/api/saved/chats/new", '{"plan_mode":'],
      notUtf8: ["POST", "/api/saved/chats/new", notUtf8],
      utf16: ["POST", "/api/saved/chats/new", utf16('{"plan_mode":true}')],
      nan: ["POST", "/api/saved/chats/new", '{"plan_mode":NaN}'],
      loneSurrogate: ["POST", "/api/saved/chats/new", '{"plan_mode":true,"x":"\\ud800"}'],
      textPlain: ["POST", "/api/saved/chats/new", '{"plan_mode":true}', "text/plain"],
      planTrue: ["POST", "/api/saved/chats/new", '{"plan_mode":true,"extra":1}'],
      planText: ["POST", "/api/saved/chats/new", '{"plan_mode":"true"}'],
      planNull: ["POST", "/api/saved/chats/new", '{"plan_mode":null}'],
      ragText: ["POST", "/api/saved/chats/new", '{"rag_collections":"x"}'],
      ragNull: ["POST", "/api/saved/chats/new", '{"rag_collections":null}'],
      ragNotUuid: ["POST", "/api/saved/chats/new", '{"rag_collections":["pas-un-uuid",1]}'],
    };
    const got: Record<string, unknown> = {};
    for (const [label, row] of Object.entries(rows)) {
      const r = await app.inject({
        method: row[0],
        url: row[1],
        headers: row[2] === undefined ? {} : { "content-type": row[3] ?? "application/json" },
        ...(row[2] === undefined ? {} : { payload: row[2] }),
      });
      const reply: unknown = r.json();
      const id = reply !== null && typeof reply === "object" && "id" in reply ? String(reply.id) : null;
      got[label] = [
        r.statusCode,
        id === null || typeof reply !== "object" ? reply : { ...reply, id: "<id>" },
        id === null ? null : await getChatPlanMode(t.base, 1, id),
      ];
    }
    expect(got).toEqual({
      absent: [200, { id: "<id>" }, false],
      null: [
        422,
        {
          detail: [
            { type: "invalid_type", loc: ["body"], msg: "type invalide (objet attendu)", input: null },
          ],
        },
        null,
      ],
      list: [
        422,
        {
          detail: [
            { type: "invalid_type", loc: ["body"], msg: "type invalide (objet attendu)", input: null },
          ],
        },
        null,
      ],
      invalid: [400, { detail: "Corps JSON invalide." }, null],
      notUtf8: [400, { detail: "Corps JSON invalide." }, null],
      utf16: [400, { detail: "Corps JSON invalide." }, null],
      nan: [400, { detail: "Corps JSON invalide." }, null],
      loneSurrogate: [400, { detail: "Corps JSON invalide." }, null],
      textPlain: [200, { id: "<id>" }, true],
      planTrue: [200, { id: "<id>" }, true],
      planText: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "plan_mode"],
              msg: "type invalide (booléen attendu)",
              input: null,
            },
          ],
        },
        null,
      ],
      planNull: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "plan_mode"],
              msg: "type invalide (booléen attendu)",
              input: null,
            },
          ],
        },
        null,
      ],
      ragText: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "rag_collections"],
              msg: "type invalide (liste attendu)",
              input: null,
            },
          ],
        },
        null,
      ],
      ragNull: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "rag_collections"],
              msg: "type invalide (liste attendu)",
              input: null,
            },
          ],
        },
        null,
      ],
      ragNotUuid: [
        422,
        {
          detail: [
            {
              type: "invalid_format",
              loc: ["body", "rag_collections", 0],
              msg: "valeur invalide",
              input: null,
            },
            {
              type: "invalid_type",
              loc: ["body", "rag_collections", 1],
              msg: "type invalide (texte attendu)",
              input: null,
            },
          ],
        },
        null,
      ],
    });
  });
});

describe("saved chat writes: body forms", () => {
  it("rename, tools, plan mode", async () => {
    const chat = "/api/saved/chats/c";
    expect(
      await outcomes({
        renameOk: ["PATCH", chat, '{"title":"T","extra":1}'],
        renameAbsent: ["PATCH", chat],
        renameNull: ["PATCH", chat, "null"],
        renameEmptyObject: ["PATCH", chat, "{}"],
        renameNumber: ["PATCH", chat, '{"title":5}'],
        renameTitleNull: ["PATCH", chat, '{"title":null}'],
        renameList: ["PATCH", chat, "[1]"],
        renameInvalid: ["PATCH", chat, '{"title":'],
        renameNan: ["PATCH", chat, '{"title":NaN}'],
        renameLoneSurrogate: ["PATCH", chat, '{"title":"a\\ud800"}'],
        renameNotUtf8: ["PATCH", chat, notUtf8],
        toolsOk: ["PUT", `${chat}/tools`, '{"tools":["fs","-edit_file"]}'],
        toolsText: ["PUT", `${chat}/tools`, '{"tools":"fs"}'],
        toolsNumberItem: ["PUT", `${chat}/tools`, '{"tools":["fs",1]}'],
        toolsMissing: ["PUT", `${chat}/tools`, "{}"],
        toolsAbsent: ["PUT", `${chat}/tools`],
        toolsUnknownChat: ["PUT", "/api/saved/chats/inconnu/tools", '{"tools":[]}'],
        planOk: ["PUT", `${chat}/plan-mode`, '{"plan_mode":false}'],
        planNumber: ["PUT", `${chat}/plan-mode`, '{"plan_mode":1}'],
        planMissing: ["PUT", `${chat}/plan-mode`, "{}"],
        planAbsent: ["PUT", `${chat}/plan-mode`],
        planUnknownChat: ["PUT", "/api/saved/chats/inconnu/plan-mode", '{"plan_mode":true}'],
      }),
    ).toEqual({
      renameOk: [200, { ok: true }],
      renameAbsent: [
        422,
        { detail: [{ type: "invalid_type", loc: ["body"], msg: "champ requis", input: null }] },
      ],
      renameNull: [
        422,
        {
          detail: [
            { type: "invalid_type", loc: ["body"], msg: "type invalide (objet attendu)", input: null },
          ],
        },
      ],
      renameEmptyObject: [
        422,
        { detail: [{ type: "invalid_type", loc: ["body", "title"], msg: "champ requis", input: null }] },
      ],
      renameNumber: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "title"],
              msg: "type invalide (texte attendu)",
              input: null,
            },
          ],
        },
      ],
      renameTitleNull: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "title"],
              msg: "type invalide (texte attendu)",
              input: null,
            },
          ],
        },
      ],
      renameList: [
        422,
        {
          detail: [
            { type: "invalid_type", loc: ["body"], msg: "type invalide (objet attendu)", input: null },
          ],
        },
      ],
      renameInvalid: [400, { detail: "Corps JSON invalide." }],
      renameNan: [400, { detail: "Corps JSON invalide." }],
      renameLoneSurrogate: [400, { detail: "Corps JSON invalide." }],
      renameNotUtf8: [400, { detail: "Corps JSON invalide." }],
      toolsOk: [200, { ok: true }],
      toolsText: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "tools"],
              msg: "type invalide (liste attendu)",
              input: null,
            },
          ],
        },
      ],
      toolsNumberItem: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "tools", 1],
              msg: "type invalide (texte attendu)",
              input: null,
            },
          ],
        },
      ],
      toolsMissing: [
        422,
        { detail: [{ type: "invalid_type", loc: ["body", "tools"], msg: "champ requis", input: null }] },
      ],
      toolsAbsent: [
        422,
        { detail: [{ type: "invalid_type", loc: ["body"], msg: "champ requis", input: null }] },
      ],
      toolsUnknownChat: [404, { detail: "chat not found" }],
      planOk: [200, { ok: true, plan_mode: false }],
      planNumber: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "plan_mode"],
              msg: "type invalide (booléen attendu)",
              input: null,
            },
          ],
        },
      ],
      planMissing: [
        422,
        { detail: [{ type: "invalid_type", loc: ["body", "plan_mode"], msg: "champ requis", input: null }] },
      ],
      planAbsent: [
        422,
        { detail: [{ type: "invalid_type", loc: ["body"], msg: "champ requis", input: null }] },
      ],
      planUnknownChat: [404, { detail: "chat not found" }],
    });
  });

  it("save-messages: the reply, and the title and messages then stored", async () => {
    const save = "/api/saved/chats/c/save-messages";
    const longer = JSON.stringify([{ role: "user", content: `${LONG_TEXT} Et une suite.` }]);
    const rows: Record<string, Request> = {
      ok: ["PUT", save, `{"messages":${longer},"title":"Nouveau titre"}`],
      noTitle: ["PUT", save, `{"messages":${longer}}`],
      titleNumber: ["PUT", save, `{"messages":${longer},"title":5}`],
      titleEmpty: ["PUT", save, `{"messages":${longer},"title":""}`],
      shorter: ["PUT", save, '{"messages":[{"role":"user","content":"Bon"}]}'],
      missing: ["PUT", save, "{}"],
      messagesText: ["PUT", save, '{"messages":"abc"}'],
      messagesNumber: ["PUT", save, '{"messages":5}'],
      itemsNotObjects: ["PUT", save, `{"messages":[1,"${"x".repeat(80)}"]}`],
      itemWithoutRole: ["PUT", save, `{"messages":[{"content":"${"y".repeat(80)}"}]}`],
      loneSurrogate: ["PUT", save, `{"messages":[{"role":"user","content":"${"z".repeat(80)}\\ud800"}]}`],
      absent: ["PUT", save],
      invalid: ["PUT", save, '{"messages":'],
      unknownChat: ["PUT", "/api/saved/chats/inconnu/save-messages", '{"messages":[]}'],
    };
    const got: Record<string, unknown> = {};
    for (const [label, row] of Object.entries(rows)) {
      await upsertChat(t.base, 1, "c", "Titre", HISTORY, 1_700_000_000);
      const outcome = await send(row);
      const stored = await getChat(t.base, 1, "c");
      got[label] = [...outcome, stored?.title, stored?.messages];
    }
    expect(got).toEqual({
      ok: [
        200,
        { ok: true },
        "Nouveau titre",
        [
          {
            role: "user",
            content: "Bonjour, voici une conversation assez longue pour le garde de longueur. Et une suite.",
          },
        ],
      ],
      noTitle: [
        200,
        { ok: true },
        "Titre",
        [
          {
            role: "user",
            content: "Bonjour, voici une conversation assez longue pour le garde de longueur. Et une suite.",
          },
        ],
      ],
      titleNumber: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "title"],
              msg: "type invalide (texte attendu)",
              input: null,
            },
          ],
        },
        "Titre",
        [
          {
            role: "user",
            content: "Bonjour, voici une conversation assez longue pour le garde de longueur.",
          },
        ],
      ],
      titleEmpty: [
        200,
        { ok: true },
        "Titre",
        [
          {
            role: "user",
            content: "Bonjour, voici une conversation assez longue pour le garde de longueur. Et une suite.",
          },
        ],
      ],
      shorter: [
        200,
        { ok: true, skipped: "stale" },
        "Titre",
        [
          {
            role: "user",
            content: "Bonjour, voici une conversation assez longue pour le garde de longueur.",
          },
        ],
      ],
      missing: [
        422,
        { detail: [{ type: "invalid_type", loc: ["body", "messages"], msg: "champ requis", input: null }] },
        "Titre",
        [
          {
            role: "user",
            content: "Bonjour, voici une conversation assez longue pour le garde de longueur.",
          },
        ],
      ],
      messagesText: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "messages"],
              msg: "type invalide (liste attendu)",
              input: null,
            },
          ],
        },
        "Titre",
        [
          {
            role: "user",
            content: "Bonjour, voici une conversation assez longue pour le garde de longueur.",
          },
        ],
      ],
      messagesNumber: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "messages"],
              msg: "type invalide (liste attendu)",
              input: null,
            },
          ],
        },
        "Titre",
        [
          {
            role: "user",
            content: "Bonjour, voici une conversation assez longue pour le garde de longueur.",
          },
        ],
      ],
      itemsNotObjects: [
        200,
        { ok: true, skipped: "stale" },
        "Titre",
        [
          {
            role: "user",
            content: "Bonjour, voici une conversation assez longue pour le garde de longueur.",
          },
        ],
      ],
      itemWithoutRole: [
        200,
        { ok: true },
        "Titre",
        [{ content: "yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy" }],
      ],
      loneSurrogate: [
        400,
        { detail: "Corps JSON invalide." },
        "Titre",
        [
          {
            role: "user",
            content: "Bonjour, voici une conversation assez longue pour le garde de longueur.",
          },
        ],
      ],
      absent: [
        422,
        { detail: [{ type: "invalid_type", loc: ["body"], msg: "champ requis", input: null }] },
        "Titre",
        [
          {
            role: "user",
            content: "Bonjour, voici une conversation assez longue pour le garde de longueur.",
          },
        ],
      ],
      invalid: [
        400,
        { detail: "Corps JSON invalide." },
        "Titre",
        [
          {
            role: "user",
            content: "Bonjour, voici une conversation assez longue pour le garde de longueur.",
          },
        ],
      ],
      unknownChat: [
        200,
        { ok: true, skipped: "absent" },
        "Titre",
        [
          {
            role: "user",
            content: "Bonjour, voici une conversation assez longue pour le garde de longueur.",
          },
        ],
      ],
    });
  });

  it("batch archive and delete: ids forms", async () => {
    expect(
      await outcomes({
        archiveOk: ["POST", "/api/saved/chats/archive-batch", '{"ids":["c","nope"]}'],
        archiveNumbers: ["POST", "/api/saved/chats/archive-batch", '{"ids":[1,null]}'],
        archiveText: ["POST", "/api/saved/chats/archive-batch", '{"ids":"c"}'],
        archiveMissing: ["POST", "/api/saved/chats/archive-batch", "{}"],
        archiveAbsent: ["POST", "/api/saved/chats/archive-batch"],
        deleteNumbers: ["POST", "/api/saved/chats/delete-batch", '{"ids":[1]}'],
        deleteText: ["POST", "/api/saved/chats/delete-batch", '{"ids":3}'],
        deleteOk: ["POST", "/api/saved/chats/delete-batch", '{"ids":["c"]}'],
      }),
    ).toEqual({
      archiveOk: [200, { ok: true, archived: 1 }],
      archiveNumbers: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "ids", 0],
              msg: "type invalide (texte attendu)",
              input: null,
            },
            {
              type: "invalid_type",
              loc: ["body", "ids", 1],
              msg: "type invalide (texte attendu)",
              input: null,
            },
          ],
        },
      ],
      archiveText: [
        422,
        {
          detail: [
            { type: "invalid_type", loc: ["body", "ids"], msg: "type invalide (liste attendu)", input: null },
          ],
        },
      ],
      archiveMissing: [
        422,
        { detail: [{ type: "invalid_type", loc: ["body", "ids"], msg: "champ requis", input: null }] },
      ],
      archiveAbsent: [
        422,
        { detail: [{ type: "invalid_type", loc: ["body"], msg: "champ requis", input: null }] },
      ],
      deleteNumbers: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "ids", 0],
              msg: "type invalide (texte attendu)",
              input: null,
            },
          ],
        },
      ],
      deleteText: [
        422,
        {
          detail: [
            { type: "invalid_type", loc: ["body", "ids"], msg: "type invalide (liste attendu)", input: null },
          ],
        },
      ],
      deleteOk: [200, { ok: true, deleted: 1 }],
    });
  });
});

describe("saved chat lists: query forms", () => {
  it("archived, q and deep", async () => {
    await t.base.run("DELETE FROM chats WHERE user_id=1");
    const rows: Record<string, Request> = {};
    for (const v of ["0", "1", " 1", "+1", "1.0", "1_0", "abc", "", "9007199254740993"])
      rows[`archived=${v}`] = ["GET", `/api/saved/chats?archived=${encodeURIComponent(v)}`];
    rows["repeated"] = ["GET", "/api/saved/chats?archived=1&archived=0"];
    rows["searchNoQ"] = ["GET", "/api/saved/chats/search"];
    rows["searchEmptyQ"] = ["GET", "/api/saved/chats/search?q="];
    rows["searchTitle"] = ["GET", "/api/saved/chats/search?q=titr"];
    rows["searchDeepWord"] = ["GET", "/api/saved/chats/search?q=conversation&deep=yes"];
    rows["searchDeep"] = ["GET", "/api/saved/chats/search?q=conversation&deep=1"];
    const got = await outcomes(rows);
    for (const o of Object.values(got)) {
      const reply = o[1];
      if (reply !== null && typeof reply === "object" && "items" in reply && Array.isArray(reply.items))
        for (const item of reply.items)
          if (typeof item === "object" && item !== null) Reflect.deleteProperty(item, "updated_at");
    }
    expect(got).toEqual({
      "archived=0": [200, { items: [{ id: "c", title: "Titre", archived: false }] }],
      "archived=1": [200, { items: [] }],
      "archived= 1": [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["query", "archived"],
              msg: "type invalide (entier attendu)",
              input: null,
            },
          ],
        },
      ],
      "archived=+1": [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["query", "archived"],
              msg: "type invalide (entier attendu)",
              input: null,
            },
          ],
        },
      ],
      "archived=1.0": [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["query", "archived"],
              msg: "type invalide (entier attendu)",
              input: null,
            },
          ],
        },
      ],
      "archived=1_0": [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["query", "archived"],
              msg: "type invalide (entier attendu)",
              input: null,
            },
          ],
        },
      ],
      "archived=abc": [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["query", "archived"],
              msg: "type invalide (entier attendu)",
              input: null,
            },
          ],
        },
      ],
      "archived=": [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["query", "archived"],
              msg: "type invalide (entier attendu)",
              input: null,
            },
          ],
        },
      ],
      "archived=9007199254740993": [
        422,
        { detail: [{ type: "too_big", loc: ["query", "archived"], msg: "hors bornes", input: null }] },
      ],
      repeated: [200, { items: [{ id: "c", title: "Titre", archived: false }] }],
      searchNoQ: [
        422,
        { detail: [{ type: "invalid_type", loc: ["query", "q"], msg: "champ requis", input: null }] },
      ],
      searchEmptyQ: [200, { items: [] }],
      searchTitle: [200, { items: [{ id: "c", title: "Titre", archived: false }] }],
      searchDeepWord: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["query", "deep"],
              msg: "type invalide (entier attendu)",
              input: null,
            },
          ],
        },
      ],
      searchDeep: [200, { items: [{ id: "c", title: "Titre", archived: false }] }],
    });
  });
});

describe("run control: body forms", () => {
  it("cancel, task cancel, reasoning end, the obsolete compress", async () => {
    expect(
      await outcomes({
        cancelAbsent: ["POST", "/api/chat/cancel"],
        cancelChat: ["POST", "/api/chat/cancel", '{"chat_id":"c"}'],
        cancelNumber: ["POST", "/api/chat/cancel", '{"chat_id":5}'],
        cancelEmpty: ["POST", "/api/chat/cancel", '{"chat_id":""}'],
        cancelInvalid: ["POST", "/api/chat/cancel", '{"chat_id":'],
        cancelList: ["POST", "/api/chat/cancel", "[1]"],
        cancelTextPlain: ["POST", "/api/chat/cancel", '{"chat_id":"c"}', "text/plain;charset=UTF-8"],
        taskAbsent: ["POST", "/api/chat/task-cancel"],
        taskEmpty: ["POST", "/api/chat/task-cancel", '{"child_id":""}'],
        taskOk: ["POST", "/api/chat/task-cancel", '{"child_id":"enfant"}'],
        taskNumber: ["POST", "/api/chat/task-cancel", '{"child_id":5}'],
        taskInvalid: ["POST", "/api/chat/task-cancel", "{"],
        reasoningAbsent: ["POST", "/api/chat/reasoning-end"],
        reasoningEmpty: ["POST", "/api/chat/reasoning-end", '{"chat_id":""}'],
        reasoningUnknown: ["POST", "/api/chat/reasoning-end", '{"chat_id":"nope"}'],
        reasoningNumber: ["POST", "/api/chat/reasoning-end", '{"chat_id":5}'],
        reasoningKnown: ["POST", "/api/chat/reasoning-end", '{"chat_id":"c"}'],
        compressAbsent: ["POST", "/api/chat/compress"],
        compressMessages: ["POST", "/api/chat/compress", '{"messages":[1,{"a":"b"}]}'],
        compressNoMessages: ["POST", "/api/chat/compress", '{"x":1}'],
        compressList: ["POST", "/api/chat/compress", "[1]"],
        compressNumber: ["POST", "/api/chat/compress", "5"],
        compressInvalid: ["POST", "/api/chat/compress", "{"],
        compressNan: ["POST", "/api/chat/compress", '{"messages":[NaN]}'],
        status: ["GET", "/api/chat/c/generation-status"],
      }),
    ).toEqual({
      cancelAbsent: [200, { status: "cancelled" }],
      cancelChat: [200, { status: "cancelled" }],
      cancelNumber: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "chat_id"],
              msg: "type invalide (texte attendu)",
              input: null,
            },
          ],
        },
      ],
      cancelEmpty: [200, { status: "cancelled" }],
      cancelInvalid: [400, { detail: "Corps JSON invalide." }],
      cancelList: [
        422,
        {
          detail: [
            { type: "invalid_type", loc: ["body"], msg: "type invalide (objet attendu)", input: null },
          ],
        },
      ],
      cancelTextPlain: [200, { status: "cancelled" }],
      taskAbsent: [
        422,
        { detail: [{ type: "invalid_type", loc: ["body"], msg: "champ requis", input: null }] },
      ],
      taskEmpty: [400, { detail: "child_id requis" }],
      taskOk: [200, { status: "cancelled", active: false }],
      taskNumber: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "child_id"],
              msg: "type invalide (texte attendu)",
              input: null,
            },
          ],
        },
      ],
      taskInvalid: [400, { detail: "Corps JSON invalide." }],
      reasoningAbsent: [200, { ok: false, reason: "no_chat" }],
      reasoningEmpty: [200, { ok: false, reason: "no_chat" }],
      reasoningUnknown: [404, { detail: "chat_not_found" }],
      reasoningNumber: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "chat_id"],
              msg: "type invalide (texte attendu)",
              input: null,
            },
          ],
        },
      ],
      reasoningKnown: [200, { ok: false, reason: "no_active_completion" }],
      compressAbsent: [
        200,
        {
          ok: true,
          compressed: false,
          messages: [],
          deprecated: true,
          reason: "Server-side compression now runs automatically during chat streaming.",
        },
      ],
      compressMessages: [
        200,
        {
          ok: true,
          compressed: false,
          messages: [1, { a: "b" }],
          deprecated: true,
          reason: "Server-side compression now runs automatically during chat streaming.",
        },
      ],
      compressNoMessages: [
        200,
        {
          ok: true,
          compressed: false,
          messages: [],
          deprecated: true,
          reason: "Server-side compression now runs automatically during chat streaming.",
        },
      ],
      compressList: [
        422,
        {
          detail: [
            { type: "invalid_type", loc: ["body"], msg: "type invalide (objet attendu)", input: null },
          ],
        },
      ],
      compressNumber: [
        422,
        {
          detail: [
            { type: "invalid_type", loc: ["body"], msg: "type invalide (objet attendu)", input: null },
          ],
        },
      ],
      compressInvalid: [400, { detail: "Corps JSON invalide." }],
      compressNan: [400, { detail: "Corps JSON invalide." }],
      status: [200, { generation_running: false, run_id: null, resumable: false }],
    });
  });
});

describe("manual compression: body forms", () => {
  it("model and connector_id, as the composer sends them and otherwise", async () => {
    reglerCompressionPourTests(async () => [RESUME, { model: "m" }]);
    const compress = "/api/chat/c/compress";
    const rows: Record<string, Request> = {
      absent: ["POST", compress],
      empty: ["POST", compress, "{}"],
      composer: ["POST", compress, '{"model":null,"connector_id":null}'],
      modelText: ["POST", compress, '{"model":"m","connector_id":null}'],
      modelNumber: ["POST", compress, '{"model":5}'],
      list: ["POST", compress, "[1]"],
      invalid: ["POST", compress, '{"model":'],
      nan: ["POST", compress, '{"connector_id":NaN}'],
    };
    for (const v of ['""', '"0"', "0", "false", '"abc"', '"7"', "7", "7.0", '" 7 "', "true", "[7]"])
      rows[`connector=${v}`] = ["POST", compress, `{"connector_id":${v}}`];
    const got: Record<string, unknown> = {};
    for (const [label, row] of Object.entries(rows)) {
      await upsertChat(t.base, 1, "c", "Titre", HISTORY, 1_700_000_000);
      const [status, reply] = await send(row);
      const r = reply !== null && typeof reply === "object" ? (reply as Record<string, unknown>) : {};
      got[label] = [status, status === 200 ? { ok: r["ok"], compressed: r["compressed"] } : reply];
    }
    expect(got).toEqual({
      absent: [200, { ok: true, compressed: false }],
      empty: [200, { ok: true, compressed: false }],
      composer: [200, { ok: true, compressed: false }],
      modelText: [200, { ok: true, compressed: false }],
      modelNumber: [
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "model"],
              msg: "type invalide (texte attendu)",
              input: null,
            },
          ],
        },
      ],
      list: [
        422,
        {
          detail: [
            { type: "invalid_type", loc: ["body"], msg: "type invalide (objet attendu)", input: null },
          ],
        },
      ],
      invalid: [400, { detail: "Corps JSON invalide." }],
      nan: [400, { detail: "Corps JSON invalide." }],
      'connector=""': [200, { ok: true, compressed: false }],
      'connector="0"': [200, { ok: true, compressed: false }],
      "connector=0": [200, { ok: true, compressed: false }],
      "connector=false": [
        422,
        {
          detail: [
            { type: "invalid_union", loc: ["body", "connector_id"], msg: "valeur invalide", input: null },
          ],
        },
      ],
      'connector="abc"': [
        422,
        {
          detail: [
            { type: "invalid_format", loc: ["body", "connector_id"], msg: "valeur invalide", input: null },
          ],
        },
      ],
      'connector="7"': [
        409,
        {
          detail: {
            code: "engine_unavailable",
            reason: "missing",
            message: "Le serveur sélectionné n'existe plus.",
          },
        },
      ],
      "connector=7": [
        409,
        {
          detail: {
            code: "engine_unavailable",
            reason: "missing",
            message: "Le serveur sélectionné n'existe plus.",
          },
        },
      ],
      "connector=7.0": [
        409,
        {
          detail: {
            code: "engine_unavailable",
            reason: "missing",
            message: "Le serveur sélectionné n'existe plus.",
          },
        },
      ],
      'connector=" 7 "': [
        422,
        {
          detail: [
            { type: "invalid_format", loc: ["body", "connector_id"], msg: "valeur invalide", input: null },
          ],
        },
      ],
      "connector=true": [
        422,
        {
          detail: [
            { type: "invalid_union", loc: ["body", "connector_id"], msg: "valeur invalide", input: null },
          ],
        },
      ],
      "connector=[7]": [
        422,
        {
          detail: [
            { type: "invalid_union", loc: ["body", "connector_id"], msg: "valeur invalide", input: null },
          ],
        },
      ],
    });
  });

  it("the path id of the compression state", async () => {
    await upsertChat(t.base, 1, "c", "Titre", HISTORY, 1_700_000_000);
    const [status, reply] = await send(["GET", "/api/chat/c/compression-state"]);
    expect([status, reply]).toEqual([
      200,
      {
        round: 0,
        max: 12,
        can_compress: false,
        reason: "too_short",
        turns: 1,
        tokens_estimate: 29,
        estimated: true,
        scope: "history_only",
      },
    ]);
    expect(await send(["GET", "/api/chat/nope/compression-state"])).toEqual([
      404,
      { detail: "chat not found" },
    ]);
  });
});

describe("upsertChat: the text stored for each message form", () => {
  it("spelling, removed reasoning, numbers, keys, an unwritable text", async () => {
    const forms: Record<string, unknown[]> = {
      plain: [{ role: "user", content: 'é \u2028 \u007f \u001f "q"' }],
      thinking: [
        { role: "assistant", content: "r", thinking: "t", metrics: { thinking: 3, output_tokens: 2 } },
      ],
      numbers: [
        {
          role: "assistant",
          content: "",
          metrics: { a: 1.5, b: 1e21, c: 1e-7, d: -0, e: Number.NaN, f: Infinity },
        },
      ],
      integerKeys: [{ role: "tool", content: "x", meta: { b: 1, "1": 2, "0": 3 } }],
      nested: [[1, [2, { z: null }]], "texte", 5, null, true],
      loneSurrogate: [{ role: "user", content: "a\ud800" }],
    };
    const got: Record<string, unknown> = {};
    for (const [label, messages] of Object.entries(forms)) {
      try {
        await upsertChat(t.base, 1, "s", "T", messages, 1_700_000_000);
        const row = await t.base.get<{ messages_json: string }>(
          "SELECT messages_json FROM chats WHERE id='s'",
        );
        got[label] = row?.messages_json;
      } catch (e) {
        got[label] = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      }
    }
    expect(got).toEqual({
      plain: '[{"role":"user","content":"é \u2028 \u007f \\u001f \\"q\\""}]',
      thinking: '[{"role":"assistant","content":"r","metrics":{"output_tokens":2}}]',
      numbers:
        '[{"role":"assistant","content":"","metrics":{"a":1.5,"b":1e+21,"c":1e-7,"d":0,"e":null,"f":null}}]',
      integerKeys: '[{"role":"tool","content":"x","meta":{"0":3,"1":2,"b":1}}]',
      nested: '[[1,[2,{"z":null}]],"texte",5,null,true]',
      loneSurrogate: '[{"role":"user","content":"a\\ud800"}]',
    });
  });
});

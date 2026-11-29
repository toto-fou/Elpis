// SPDX-License-Identifier: MIT
/** apps/core/test/chat/http-native-routes.test.ts — the chat write routes on the native HTTP layer: the keys each handler reads are in its body schema, a wrong-typed field is the 422 the interface decodes, an unreadable body is the one 400, path and query forms. */
import "../moteur-environnement";

import { dependancesParDefaut } from "@elpis/auth";
import {
  schemaCorpsAnnulation,
  schemaCorpsAnnulationTache,
  schemaCorpsCompressionChat,
  schemaCorpsCompressionObsolete,
  schemaCorpsFinRaisonnement,
  schemaCorpsIdsChats,
  schemaCorpsModePlan,
  schemaCorpsNouveauChat,
  schemaCorpsOutilsChat,
  schemaCorpsRenommage,
  schemaCorpsSauvegardeMessages,
  schemaErreur422,
} from "@elpis/contracts";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";

import { getChat, upsertChat } from "../../src/chat/stockage";
import { creerFamilleChats } from "../../src/chat/routes-chats";
import { creerFamilleChatCompression } from "../../src/chat/routes-compression";
import { creerFamilleChatControle } from "../../src/chat/routes-controle";
import { brancherLlm } from "../../src/llm/branchement";
import { appTest } from "../aides";

let t: BaseDeTest;
let app: FastifyInstance;

beforeAll(async () => {
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  brancherLlm(t.base);
  await t.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES('alice','s','h',0,0)",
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

async function send(method: "GET" | "POST" | "PUT" | "PATCH", url: string, payload?: string) {
  const r = await app.inject({
    method,
    url,
    headers: payload === undefined ? {} : { "content-type": "application/json" },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: r.statusCode, json: r.json<unknown>() };
}

/** A write route: its body schema, the keys its handler reads, and one field sent with the wrong type. */
interface WriteRoute {
  readonly method: "POST" | "PUT" | "PATCH";
  readonly url: string;
  readonly schema: z.ZodObject;
  readonly keysRead: readonly string[];
  readonly wrong: readonly [body: string, field: string, msg: string];
}

const ROUTES: Readonly<Record<string, WriteRoute>> = {
  new: {
    method: "POST",
    url: "/api/saved/chats/new",
    schema: schemaCorpsNouveauChat,
    keysRead: ["plan_mode", "rag_collections"],
    wrong: ['{"plan_mode":"true"}', "plan_mode", "type invalide (booléen attendu)"],
  },
  rename: {
    method: "PATCH",
    url: "/api/saved/chats/c",
    schema: schemaCorpsRenommage,
    keysRead: ["title"],
    wrong: ['{"title":5}', "title", "type invalide (texte attendu)"],
  },
  tools: {
    method: "PUT",
    url: "/api/saved/chats/c/tools",
    schema: schemaCorpsOutilsChat,
    keysRead: ["tools"],
    wrong: ['{"tools":"fs"}', "tools", "type invalide (liste attendu)"],
  },
  planMode: {
    method: "PUT",
    url: "/api/saved/chats/c/plan-mode",
    schema: schemaCorpsModePlan,
    keysRead: ["plan_mode"],
    wrong: ['{"plan_mode":1}', "plan_mode", "type invalide (booléen attendu)"],
  },
  save: {
    method: "PUT",
    url: "/api/saved/chats/c/save-messages",
    schema: schemaCorpsSauvegardeMessages,
    keysRead: ["messages", "title"],
    wrong: ['{"messages":[],"title":5}', "title", "type invalide (texte attendu)"],
  },
  deleteBatch: {
    method: "POST",
    url: "/api/saved/chats/delete-batch",
    schema: schemaCorpsIdsChats,
    keysRead: ["ids"],
    wrong: ['{"ids":"c"}', "ids", "type invalide (liste attendu)"],
  },
  archiveBatch: {
    method: "POST",
    url: "/api/saved/chats/archive-batch",
    schema: schemaCorpsIdsChats,
    keysRead: ["ids"],
    wrong: ['{"ids":3}', "ids", "type invalide (liste attendu)"],
  },
  cancel: {
    method: "POST",
    url: "/api/chat/cancel",
    schema: schemaCorpsAnnulation,
    keysRead: ["chat_id"],
    wrong: ['{"chat_id":5}', "chat_id", "type invalide (texte attendu)"],
  },
  taskCancel: {
    method: "POST",
    url: "/api/chat/task-cancel",
    schema: schemaCorpsAnnulationTache,
    keysRead: ["child_id"],
    wrong: ['{"child_id":5}', "child_id", "type invalide (texte attendu)"],
  },
  reasoningEnd: {
    method: "POST",
    url: "/api/chat/reasoning-end",
    schema: schemaCorpsFinRaisonnement,
    keysRead: ["chat_id"],
    wrong: ['{"chat_id":5}', "chat_id", "type invalide (texte attendu)"],
  },
  compressObsolete: {
    method: "POST",
    url: "/api/chat/compress",
    schema: schemaCorpsCompressionObsolete,
    keysRead: ["messages"],
    wrong: ["[1]", "", "type invalide (objet attendu)"],
  },
  compress: {
    method: "POST",
    url: "/api/chat/c/compress",
    schema: schemaCorpsCompressionChat,
    keysRead: ["model", "connector_id"],
    wrong: ['{"model":5}', "model", "type invalide (texte attendu)"],
  },
};

describe("chat write routes on the native HTTP layer", () => {
  it("consumer keys: every key each handler reads is in its body schema", () => {
    for (const [name, route] of Object.entries(ROUTES))
      expect(Object.keys(route.schema.shape), name).toEqual(expect.arrayContaining([...route.keysRead]));
  });

  it("a wrong-typed field is a 422 the interface decodes, with the French message and no input echoed", async () => {
    for (const [name, route] of Object.entries(ROUTES)) {
      await upsertChat(t.base, 1, "c", "Titre", [], 1_700_000_000);
      const [body, field, msg] = route.wrong;
      const r = await send(route.method, route.url, body);
      expect(r.status, name).toBe(422);
      expect(schemaErreur422.safeParse(r.json).success, name).toBe(true);
      const loc = field === "" ? ["body"] : ["body", field];
      expect(r.json, name).toEqual({ detail: [{ type: "invalid_type", loc, msg, input: null }] });
    }
  });

  it("an unreadable body is the one 400, on every write route", async () => {
    for (const [name, route] of Object.entries(ROUTES))
      for (const unreadable of ['{"x":', '{"x":NaN}', '{"x":"\\ud800"}']) {
        await upsertChat(t.base, 1, "c", "Titre", [], 1_700_000_000);
        expect(await send(route.method, route.url, unreadable), `${name} ${unreadable}`).toEqual({
          status: 400,
          json: { detail: "Corps JSON invalide." },
        });
      }
  });

  it("an absent body: required where the route needs one, the defaults elsewhere", async () => {
    const outcomes: Record<string, number> = {};
    for (const [name, route] of Object.entries(ROUTES)) {
      await upsertChat(t.base, 1, "c", "Titre", [], 1_700_000_000);
      outcomes[name] = (await send(route.method, route.url)).status;
    }
    expect(outcomes).toEqual({
      new: 200,
      rename: 422,
      tools: 422,
      planMode: 422,
      save: 422,
      deleteBatch: 422,
      archiveBatch: 422,
      cancel: 200,
      taskCancel: 422,
      reasoningEnd: 200,
      compressObsolete: 200,
      compress: 200,
    });
  });

  it("save-messages stores each message as sent: key order and values untouched, unknown body keys dropped", async () => {
    await upsertChat(t.base, 1, "c", "Titre", [], 1_700_000_000);
    const sent = '[{"content":"un long message","role":"user","x":{"b":1,"a":[1.5,null]}},"texte",3]';
    const r = await send(
      "PUT",
      "/api/saved/chats/c/save-messages",
      `{"messages":${sent},"title":"T","extra":1}`,
    );
    expect(r).toEqual({ status: 200, json: { ok: true } });
    const row = await t.base.get<{ messages_json: string; title: string }>(
      "SELECT messages_json, title FROM chats WHERE id='c'",
    );
    expect(row).toEqual({ messages_json: sent, title: "T" });
    expect((await getChat(t.base, 1, "c"))?.messages).toEqual(JSON.parse(sent));
  });

  it("save-messages: a message nested more than 128 levels is out of bounds (422), never a 500", async () => {
    const nested = (levels: number): string => "[".repeat(levels) + "]".repeat(levels);
    const save = async (levels: number) => {
      await upsertChat(t.base, 1, "c", "Titre", [], 1_700_000_000);
      const message = `{"role":"user","content":"${"x".repeat(80)}","extra":${nested(levels)}}`;
      return send(
        "PUT",
        "/api/saved/chats/c/save-messages",
        `{"messages":[{"role":"user","content":"a"},${message}]}`,
      );
    };
    const outOfBounds = {
      status: 422,
      json: { detail: [{ type: "too_big", loc: ["body", "messages", 1], msg: "hors bornes", input: null }] },
    };
    expect(await save(127)).toEqual({ status: 200, json: { ok: true } });
    expect(await save(128)).toEqual(outOfBounds);
    // Past 1,000 levels the shared body reader refuses the whole body before the schema reads a field.
    expect(await save(5_000)).toEqual({
      status: 422,
      json: { detail: [{ type: "too_big", loc: ["body"], msg: "hors bornes", input: null }] },
    });
    expect((await getChat(t.base, 1, "c"))?.messages).toEqual([]);
  });

  it("path and query forms: ASCII digits only, an unsafe integer is out of bounds", async () => {
    const outcomes: Record<string, unknown> = {};
    for (const v of ["abc", "1.0", "%2B1", "9007199254740993"])
      outcomes[v] = (await send("GET", `/api/saved/chats?archived=${v}`)).json;
    outcomes["deep=yes"] = (await send("GET", "/api/saved/chats/search?q=abc&deep=yes")).json;
    const item = (type: string, key: string, msg: string) => ({
      detail: [{ type, loc: ["query", key], msg, input: null }],
    });
    expect(outcomes).toEqual({
      abc: item("invalid_type", "archived", "type invalide (entier attendu)"),
      "1.0": item("invalid_type", "archived", "type invalide (entier attendu)"),
      "%2B1": item("invalid_type", "archived", "type invalide (entier attendu)"),
      "9007199254740993": item("too_big", "archived", "hors bornes"),
      "deep=yes": item("invalid_type", "deep", "type invalide (entier attendu)"),
    });
  });
});

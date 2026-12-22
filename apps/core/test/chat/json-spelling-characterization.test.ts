// SPDX-License-Identifier: MIT
/** apps/core/test/chat/json-spelling-characterization.test.ts — JSON the chat store and routes read (turn body, stored messages and meta) and write (meta column, chat answers): floats, long integers, non-finite numbers, invalid text. */
import { createUser } from "@elpis/auth";
import { HttpError } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { corpsDuTour } from "../../src/chat/routes";
import { creerFamilleChats } from "../../src/chat/routes-chats";
import { getChat, metaDe, setChatPlanMode } from "../../src/chat/stockage";
import { appTest } from "../aides";

const outcome = (f: () => unknown): unknown => {
  try {
    return f();
  } catch (e) {
    return e instanceof HttpError ? `HttpError ${e.statusCode} ${String(e.detail)}` : String(e);
  }
};

describe("turn body", () => {
  it("non-ASCII, a float written 1.0, a long integer, NaN, a BOM, invalid text and bytes", () => {
    const utf8 = (s: string): { corpsBrut: Buffer } => ({ corpsBrut: Buffer.from(s, "utf8") });
    const bytes = (b: Buffer): { corpsBrut: Buffer } => ({ corpsBrut: b });
    const lu = corpsDuTour(utf8('{"message": "é", "t": 1.0, "n": 12345678901234567890}'));
    expect(JSON.stringify(lu, (_k, v: unknown) => (typeof v === "bigint" ? `${v}n` : v))).toBe(
      '{"message":"é","t":1,"n":12345678901234567000}',
    );
    expect(outcome(() => corpsDuTour(utf8('{"t": NaN}')))).toBe("HttpError 400 Corps JSON invalide.");
    expect(outcome(() => corpsDuTour(utf8('\ufeff{"a": 1}')))).toStrictEqual({ a: 1 });
    expect(outcome(() => corpsDuTour(utf8("{")))).toBe("HttpError 400 Corps JSON invalide.");
    expect(outcome(() => corpsDuTour(utf8("[1]")))).toBe("HttpError 400 invalid_json");
    expect(outcome(() => corpsDuTour(bytes(Buffer.from([0x7b, 0xff, 0x7d]))))).toBe(
      "HttpError 400 Corps JSON invalide.",
    );
    const badText = Buffer.concat([Buffer.from('{"a": "'), Buffer.from([0xff]), Buffer.from('"}')]);
    expect(outcome(() => corpsDuTour(bytes(badText)))).toBe("HttpError 400 Corps JSON invalide.");
    expect(outcome(() => corpsDuTour(bytes(Buffer.alloc(0))))).toStrictEqual({});
    expect(outcome(() => corpsDuTour(utf8('{"a": "\\ud800"}')))).toBe("HttpError 400 Corps JSON invalide.");
  });
});

describe("stored meta_json read as an object", () => {
  it("a float, NaN, invalid text", () => {
    expect(metaDe('{"f": 1.0}')["f"]).toBe(1);
    expect(metaDe('{"z": NaN}')["z"]).toBeNull();
    expect(metaDe("{")).toStrictEqual({});
  });
});

describe("chat rows (sqlite)", () => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let uid = 0;

  beforeAll(async () => {
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    uid = await createUser(t.base, "alice", "pw-alice");
    app = await appTest({
      familles: [creerFamilleChats({ base: t.base })],
      gardes: {
        session: (req) => {
          req.utilisateur = { id: uid, username: null };
        },
      },
    });
    const ligne = (id: string, messages: string, meta: string): Promise<unknown> =>
      t.base.run(
        "INSERT INTO chats(id, user_id, title, messages_json, updated_at, archived, meta_json) VALUES (?,?,?,?,?,0,?)",
        [id, uid, "T", messages, 1_700_000_000, meta],
      );
    await ligne(
      "c1",
      '[{"role": "user", "content": "é", "x": 1.0, "n": 12345678901234567890, "z": NaN}]',
      '{"keep": "é", "f": 1.0}',
    );
    await ligne("c2", "[", "{}");
    await ligne("c3", '[{"role": "user", "content": "é", "x": 1.0, "n": 12345678901234567890}]', "{}");
  });

  afterAll(async () => {
    await app.close();
    await t.fermer();
  });

  it("stored messages: a float, a long integer, NaN; text that is not JSON", async () => {
    const c = await getChat(t.base, uid, "c1");
    const m = (c?.messages as Record<string, unknown>[])[0] ?? {};
    expect([m["x"], typeof m["n"], m["n"], m["z"]]).toStrictEqual([1, "number", 12345678901234567000, null]);
    await expect(getChat(t.base, uid, "c2")).rejects.toThrow(SyntaxError);
  });

  it("a chat as the interface reads it; a stored NaN", async () => {
    const r = await app.inject({ method: "GET", url: "/api/saved/chats/c3" });
    expect(r.body).toBe(
      '{"id":"c3","title":"T","updated_at":1700000000,"archived":false,"project_id":null,' +
        '"messages":[{"role":"user","content":"é","x":1,"n":12345678901234567000}],' +
        '"tools":null,"plan_mode":false,"todos":[],"ctx_pruned_keys":[],"ctx_usage":null,"llm_user_suffixes":{}}',
    );
    const withNan = await app.inject({ method: "GET", url: "/api/saved/chats/c1" });
    expect([withNan.statusCode, JSON.parse(withNan.body).messages]).toStrictEqual([
      200,
      [{ role: "user", content: "é", x: 1, n: 12345678901234567000, z: null }],
    ]);
  });

  it("meta column written back after a change", async () => {
    expect(await setChatPlanMode(t.base, uid, "c1", true)).toBe(true);
    const r = await t.base.get<{ meta_json: string }>("SELECT meta_json FROM chats WHERE id=?", ["c1"]);
    expect(r?.meta_json).toBe('{"keep":"é","f":1,"plan_mode":true}');
  });
});

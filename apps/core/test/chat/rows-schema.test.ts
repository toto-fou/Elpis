// SPDX-License-Identifier: MIT
/** apps/core/test/chat/rows-schema.test.ts — the typed readers of `chats` rows and `meta_json`: defaults and traces, the closed plan mode, a proof over arbitrary values, and writers that keep the stored meta. */
import { createUser } from "@elpis/auth";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  parseChatMeta,
  parseChatRow,
  parseChatSummaryRow,
  readStoredTodos,
  StoredChatUnreadable,
} from "../../src/chat/rows-schema";
import { finalizeTurnMeta, getChat, getChatPlanMode, metaDe, setChatTools } from "../../src/chat/stockage";

/** A value as the store decodes it from stored text (native JSON: `4.0` is 4, NaN is null). */
const decoded = (json: string): unknown => metaDe(`{"v": ${json}}`)["v"];
/** JSON text of a test value, big integers included. */
const text = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? `${x}n` : x)) ?? "undefined";

const ROW = {
  id: "c",
  title: "T",
  updated_at: 1.5,
  archived: 0,
  messages_json: "[]",
  meta_json: "{}",
  user_id: 1,
};

describe("parseChatRow and parseChatSummaryRow", () => {
  it("reads the columns both engines return, `archived` set when not 0", () => {
    expect(parseChatRow(ROW)).toEqual({
      id: "c",
      title: "T",
      updated_at: 1.5,
      archived: false,
      project_id: null,
      messages_json: "[]",
      meta_json: "{}",
    });
    expect(parseChatSummaryRow({ ...ROW, archived: 1 }).archived).toBe(true);
  });

  it("an unreadable title, flag or meta takes its default; an unreadable id, instant or history refuses the row", () => {
    expect(parseChatRow({ ...ROW, title: null, archived: "1", meta_json: 5 })).toMatchObject({
      title: "",
      archived: false,
      meta_json: "",
    });
    for (const [column, value] of [
      ["id", 5],
      ["updated_at", "1.5"],
      ["updated_at", Number.NaN],
      ["messages_json", null],
    ] as const) {
      expect(() => parseChatRow({ ...ROW, [column]: value }), column).toThrow(StoredChatUnreadable);
      expect(() => parseChatRow({ ...ROW, [column]: value }), column).toThrow(
        `chats.${column} cannot be read`,
      );
    }
  });
});

describe("parseChatMeta", () => {
  it("each key keeps its stored value when it has its writers' form", () => {
    const stored = {
      tools: ["fs"],
      plan_mode: true,
      todos: [{ content: "a" }],
      ctx_pruned_keys: ["k"],
      ctx_usage: { used: 1 },
      approval_grants: ["git_push:portal", "step:write_file"],
      approval_mode: "step",
      llm_user_suffixes: { "0:a": "s" },
      rag: { collections: [] },
      secrets: [1],
      memory_snapshot: { text: "# Memory", round: 2, seen: "0123456789abcdef" },
      head_date: "December 25, 2026",
      other: 1,
    };
    const meta = parseChatMeta(stored);
    expect(meta).toEqual({ ...stored, rag: undefined, other: undefined });
    expect(meta.todos).toBe(stored.todos);
    expect(meta.llm_user_suffixes).toBe(stored.llm_user_suffixes);
  });

  it("absent or null keys take their default; an unreadable one too, except plan mode which is set", () => {
    const defaults = {
      tools: null,
      plan_mode: false,
      todos: [],
      ctx_pruned_keys: [],
      ctx_usage: null,
      approval_grants: [],
      llm_user_suffixes: {},
      memory_snapshot: null,
      head_date: null,
    };
    expect(parseChatMeta({})).toEqual(defaults);
    expect(parseChatMeta(Object.fromEntries(Object.keys(defaults).map((k) => [k, null])))).toEqual(defaults);
    expect(
      parseChatMeta({
        tools: "fs",
        todos: {},
        ctx_pruned_keys: 5,
        ctx_usage: [],
        approval_grants: "x",
        llm_user_suffixes: "x",
        rag: [],
        secrets: {},
        memory_snapshot: { text: "# Memory", round: -1, seen: "x" },
        head_date: 5,
      }),
    ).toEqual(defaults);
    for (const form of [1, true]) expect(parseChatMeta({ plan_mode: form }).plan_mode).toBe(true);
    // Changed: a stored `0.0` is the number 0 (native JSON), off like 0.
    for (const form of [0, false, null, decoded("0.0")])
      expect(parseChatMeta({ plan_mode: form }).plan_mode).toBe(false);
    for (const form of ["false", "", [], {}, 2])
      expect(parseChatMeta({ plan_mode: form }).plan_mode, text(form)).toBe(true);
    for (const form of ["fast", "", 1, null, [], { a: 1 }])
      expect(parseChatMeta({ approval_mode: form }).approval_mode, text(form)).toBeUndefined();
  });

  it("proof: 10,000 arbitrary metas never throw, are never mutated and read as the declared types", () => {
    let seed = 7;
    const next = (): number => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    const values: (() => unknown)[] = [
      () => null,
      () => true,
      () => 0,
      () => 1,
      () => Math.floor(next() * 1e6) - 5e5,
      () => next(),
      () => Number.NaN,
      () => 12345678901234567890n,
      () => decoded(next() > 0.5 ? "1.0" : "0.0"),
      () => "",
      () => "x",
      () => [],
      () => ["k", 1],
      () => ({}),
      () => ({ a: 1 }),
    ];
    const pick = (): unknown => values[Math.floor(next() * values.length)]!();
    const keys = [
      "tools",
      "plan_mode",
      "todos",
      "ctx_pruned_keys",
      "ctx_usage",
      "llm_user_suffixes",
      "rag",
      "secrets",
      "memory_snapshot",
      "approval_mode",
      "constructor",
      "__proto__",
      "x",
    ];
    for (let i = 0; i < 10_000; i++) {
      const meta: Record<string, unknown> = {};
      for (const k of keys)
        if (next() < 0.5) Object.defineProperty(meta, k, { value: pick(), enumerable: true, writable: true });
      const before = text(meta);
      const r = parseChatMeta(meta);
      expect(text(meta)).toBe(before);
      expect(r.tools === null || Array.isArray(r.tools)).toBe(true);
      expect(typeof r.plan_mode).toBe("boolean");
      expect(Array.isArray(r.todos) && Array.isArray(r.ctx_pruned_keys)).toBe(true);
      expect(r.ctx_usage === null || (typeof r.ctx_usage === "object" && !Array.isArray(r.ctx_usage))).toBe(
        true,
      );
      expect(typeof r.llm_user_suffixes === "object" && !Array.isArray(r.llm_user_suffixes)).toBe(true);
      expect(r.secrets === undefined || Array.isArray(r.secrets)).toBe(true);
      expect(r.memory_snapshot === null || typeof r.memory_snapshot.text === "string").toBe(true);
      expect(r.approval_mode).toBeUndefined();
    }
  });
});

describe("writers keep the stored meta", () => {
  let t: BaseDeTest;
  beforeAll(async () => {
    t = ouvrirBaseDeTest("sqlite");
    await initDb(t.base);
    await createUser(t.base, "alice", "pw");
  });
  afterAll(async () => {
    await t.fermer();
  });

  it("an unreadable plan mode reads as set and stays stored as written; unknown keys survive", async () => {
    const stored = { plan_mode: "x", zz: [1.5], tools: "fs" };
    await t.base.run(
      "INSERT INTO chats(id, user_id, title, messages_json, updated_at, archived, meta_json) VALUES ('k', 1, 'T', '[]', 1, 0, ?)",
      [JSON.stringify(stored)],
    );
    expect(await getChatPlanMode(t.base, 1, "k")).toBe(true);
    expect((await getChat(t.base, 1, "k"))?.plan_mode).toBe(true);
    await finalizeTurnMeta(t.base, 1, "k", { prunedKeys: ["p"] });
    await setChatTools(t.base, 1, "k", ["web"]);
    const row = await t.base.get<{ meta_json: string }>("SELECT meta_json FROM chats WHERE id='k'");
    expect(row?.meta_json).toBe('{"plan_mode":"x","zz":[1.5],"tools":["web"],"ctx_pruned_keys":["p"]}');
  });
});

describe("stored todo items", () => {
  it("proof: 10,000 arbitrary lists never throw, are never mutated, keep exactly the items written as text, in order", () => {
    let seed = 11;
    const next = (): number => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    const fields: (() => unknown)[] = [
      () => undefined,
      () => null,
      () => "",
      () => "x",
      () => " in_progress ",
      () => 0,
      () => true,
      () => [],
      () => ({}),
      () => 12345678901234567890n,
    ];
    const pick = (): unknown => fields[Math.floor(next() * fields.length)]!();
    const item = (): unknown => {
      const roll = next();
      if (roll < 0.15) return pick();
      const o: Record<string, unknown> = {};
      for (const k of ["content", "status", "priority", "x", "__proto__"]) {
        const v = pick();
        if (v !== undefined) Object.defineProperty(o, k, { value: v, enumerable: true, writable: true });
      }
      return o;
    };
    const isText = (o: unknown, k: string, optional: boolean): boolean => {
      const v: unknown =
        typeof o === "object" && o !== null ? Object.getOwnPropertyDescriptor(o, k)?.value : 0;
      return typeof v === "string" || (optional && v === undefined);
    };
    for (let i = 0; i < 10_000; i++) {
      const items = Array.from({ length: Math.floor(next() * 5) }, item);
      const before = text(items);
      const read = readStoredTodos(items);
      expect(text(items)).toBe(before);
      const kept = items.filter(
        (o) =>
          typeof o === "object" &&
          o !== null &&
          !Array.isArray(o) &&
          isText(o, "content", false) &&
          isText(o, "status", true) &&
          isText(o, "priority", true),
      );
      expect(read.map((r) => r.content)).toStrictEqual(
        kept.map((o) => Object.getOwnPropertyDescriptor(o, "content")?.value),
      );
      for (const r of read)
        expect([typeof r.content, typeof r.status, typeof r.priority]).toStrictEqual([
          "string",
          "string",
          "string",
        ]);
    }
  });
});

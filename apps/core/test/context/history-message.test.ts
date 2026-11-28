// SPDX-License-Identifier: MIT
/** apps/core/test/context/history-message.test.ts — the history readers over 10,000 seeded values decoded by the stored-chat reader: no throw, no mutation, originals returned, the documented reading. */
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { estDict } from "@elpis/common";

import { getChat } from "../../src/chat/stockage";
import {
  callArguments,
  callFunction,
  callId,
  callName,
  callType,
  contentParts,
  hasFlag,
  isEmptyContent,
  isImageUrlPart,
  partText,
  reasoningContent,
  resultId,
  resultName,
  roleOf,
  textContent,
  toolCallsOf,
} from "../../src/context/history-message";

let db: BaseDeTest;
let chatNo = 0;

beforeAll(async () => {
  db = ouvrirBaseDeTest("sqlite");
  await initialiserBase(db.base);
  await db.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at) VALUES ('u', 's', 'h', 0)",
  );
});
afterAll(async () => {
  await db.fermer();
});

async function decoded(texts: readonly string[]): Promise<unknown[]> {
  chatNo += 1;
  const id = `c${chatNo}`;
  await db.base.run(
    "INSERT INTO chats(id, user_id, title, messages_json, updated_at, archived) VALUES (?, 1, 't', ?, 0, 0)",
    [id, `[${texts.join(", ")}]`],
  );
  const list = (await getChat(db.base, 1, id))?.["messages"];
  if (!Array.isArray(list)) throw new Error("stored messages are not a list");
  return list;
}

const SCALARS = [
  "null",
  "true",
  "false",
  "0",
  "-0",
  "1",
  "7",
  "1.0",
  "0.0",
  "-2.5",
  "1e-05",
  "18446744073709551616",
  "NaN",
  "Infinity",
  '""',
  '"c1"',
  '"é😀"',
  '"<runtime_context>"',
  '"image_url"',
  '"text"',
  '"assistant"',
  '"tool"',
];
const KEYS = [
  "role",
  "content",
  "tool_calls",
  "tool_call_id",
  "id",
  "type",
  "function",
  "name",
  "arguments",
  "text",
  "_ephemeral",
  "_task_anchor",
  "__proto__",
  "constructor",
  "x",
];

/** Seeded JSON text: scalars, lists, and objects built from the keys a history message holds. */
function generator(seed: number): (depth?: number) => string {
  let s = seed >>> 0;
  const rnd = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const call = (): string =>
    `{"id": ${pick(SCALARS)}, "type": ${pick(SCALARS)}, "function": {"name": ${pick(SCALARS)}, "arguments": ${value(2)}}}`;
  const message = (): string => {
    const role = pick(['"system"', '"user"', '"assistant"', '"tool"', '"notice"', ...SCALARS]);
    const calls =
      rnd() < 0.5 ? `[${Array.from({ length: Math.floor(rnd() * 3) }, call).join(", ")}]` : value(1);
    return (
      `{"role": ${role}, "content": ${value(1)}, "tool_calls": ${calls}, "tool_call_id": ${pick(SCALARS)}, ` +
      `"_ephemeral": ${pick(SCALARS)}, "_task_anchor": ${pick(SCALARS)}, "text": ${pick(SCALARS)}}`
    );
  };
  const value = (depth = 0): string => {
    const r = rnd();
    if (depth === 0 && r < 0.5) return message();
    if (depth > 3 || r < 0.45) return pick(SCALARS);
    if (r < 0.65)
      return `[${Array.from({ length: Math.floor(rnd() * 4) }, () => value(depth + 1)).join(", ")}]`;
    const keys = [...new Set(Array.from({ length: Math.floor(rnd() * 5) }, () => pick(KEYS)))];
    return `{${keys.map((k) => `"${k}": ${value(depth + 1)}`).join(", ")}}`;
  };
  return value;
}

/** Text of a value that keeps key order, number spelling and class instances, to see any mutation. */
function snapshot(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(snapshot).join(",")}]`;
  if (typeof v === "object" && v !== null) {
    if (!estDict(v)) return `<${v.constructor.name}:${String(Number(v))}>`;
    return `{${Object.keys(v)
      .map((k) => `${JSON.stringify(k)}:${snapshot(v[k])}`)
      .join(",")}}`;
  }
  return `${typeof v}:${String(v)}`;
}

/** The id reading, written out: non-empty text, or a non-zero integer as its digits. */
function idBySpec(v: unknown): string | null {
  if (typeof v === "string") return v === "" ? null : v;
  if (typeof v === "number" && Number.isSafeInteger(v) && v !== 0) return String(v);
  return typeof v === "bigint" && v !== 0n ? String(v) : null;
}

const text = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

const own = (v: unknown, k: string): unknown => (estDict(v) ? v[k] : undefined);

describe("history readers", () => {
  it("10,000 seeded values: no throw, no mutation, originals returned, the documented reading", async () => {
    const next = generator(44);
    const values = await decoded(Array.from({ length: 10_000 }, () => next()));
    let messages = 0;
    for (const v of values) {
      const before = snapshot(v);
      const role = roleOf(v);
      if (role !== null) messages++;
      expect(role).toBe(
        estDict(v) &&
          typeof v["role"] === "string" &&
          ["system", "user", "assistant", "tool"].includes(v["role"])
          ? v["role"]
          : null,
      );
      const content = own(v, "content");
      expect(textContent(v)).toBe(typeof content === "string" ? content : null);
      expect(contentParts(v)).toBe(Array.isArray(content) ? content : null);
      expect(partText(v)).toBe(typeof own(v, "text") === "string" ? own(v, "text") : null);
      expect(isImageUrlPart(v)).toBe(own(v, "type") === "image_url");
      const calls = own(v, "tool_calls");
      const listed = Array.isArray(calls) && calls.length ? calls : null;
      expect(toolCallsOf(v)).toBe(
        calls === undefined || calls === null || Array.isArray(calls) ? listed : "malformed",
      );
      const empty = content === undefined || content === null || content === "";
      expect(isEmptyContent(content)).toBe(empty || (Array.isArray(content) && !content.length));
      expect(callId(v)).toBe(idBySpec(own(v, "id")));
      expect(resultId(v)).toBe(idBySpec(own(v, "tool_call_id")));
      expect(callType(v)).toBe(text(own(v, "type")));
      expect(reasoningContent(v)).toBe(text(own(v, "reasoning_content")));
      expect(resultName(v)).toBe(text(own(v, "name")));
      const fn = own(v, "function");
      expect(callFunction(v)).toBe(estDict(fn) ? fn : null);
      const name = own(fn, "name");
      expect(callName(v)).toBe(text(name));
      const args = own(fn, "arguments");
      expect(callArguments(v)).toBe(typeof args === "string" || estDict(args) ? args : null);
      expect(hasFlag(v, "_ephemeral")).toBe(own(v, "_ephemeral") === true);
      expect(hasFlag(v, "_task_anchor")).toBe(own(v, "_task_anchor") === true);
      expect(snapshot(v)).toBe(before);
    }
    expect(messages).toBeGreaterThan(1_000);
  });

  it("ids as the stored-row reader gives them", async () => {
    const forms = [
      '"c1"',
      '""',
      "7",
      "-3",
      "0",
      "1.0",
      "1.5",
      "18446744073709551616",
      "true",
      "false",
      "null",
      '["c1"]',
      "{}",
    ];
    const values = await decoded(forms.map((f) => `{"id": ${f}, "tool_call_id": ${f}}`));
    // Changed: stored rows are read as native JSON: `1.0` is the id 1, 2^64 the nearest double (no id).
    expect(values.map(callId)).toStrictEqual([
      "c1",
      null,
      "7",
      "-3",
      null,
      "1",
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(values.map(resultId)).toStrictEqual(values.map(callId));
  });
});

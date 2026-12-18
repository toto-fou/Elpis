// SPDX-License-Identifier: MIT
/** apps/core/test/read-items-characterization.test.ts — call sites that read a list item by item, or one row or nothing: which items are kept, in which order, and what an unreadable one gives. */
import type { Executeur } from "@elpis/db";
import { describe, expect, it } from "vitest";

import { parseModelIds, readEngineLimits } from "../src/images/engine-reply-schema";
import { readCursor, readParams } from "../src/images/rows-schema";
import { sessionMessageByRef } from "../src/memory/sessions";
import { listNotifications } from "../src/notifications/stockage";
import { parseListedPlacement } from "../src/relay/placement-row-schema";
import { parseModelIds as parseVoiceModelIds } from "../src/voice/service-reply-schema";

/** A database that answers `get` and `all` by the table the query names, and records every query. */
function database(answers: { get?: (sql: string) => unknown; all?: (sql: string) => unknown[] }): {
  x: Executeur;
  queries: string[];
} {
  const queries: string[] = [];
  const x = {
    dialecte: "sqlite",
    get: async (sql: string) => {
      queries.push(sql);
      return answers.get?.(sql);
    },
    all: async (sql: string) => {
      queries.push(sql);
      return answers.all?.(sql) ?? [];
    },
  };
  return { x: x as unknown as Executeur, queries };
}

const notification = (id: number) => ({
  id,
  kind: "k",
  title: "t",
  body: null,
  ref_type: null,
  ref_id: null,
  read_at: null,
  created_at: 10,
});

describe("notifications", () => {
  it("a listing keeps the rows that read, in order", async () => {
    const { x } = database({
      all: () => [notification(1), { ...notification(2), id: "x" }, notification(3)],
    });
    expect((await listNotifications(x, 1)).map((r) => r["id"])).toEqual([1, 3]);
  });

  it("a cursor row that does not read falls back to the ids below it; one that reads pages by its instant", async () => {
    const unreadable = database({ get: () => ({ created_at: "x" }) });
    await listNotifications(unreadable.x, 1, 50, 9);
    expect(unreadable.queries[1]).toContain("AND id<?");
    expect(unreadable.queries[1]).not.toContain("created_at<?");
    const readable = database({ get: () => ({ created_at: 5 }) });
    await listNotifications(readable.x, 1, 50, 9);
    expect(readable.queries[1]).toContain("created_at<?");
  });
});

describe("memory: one passage by reference", () => {
  const passage = { id: 4, app: "chat", session_id: "s", role: "user", content: "c", ts: 1.5 };

  it("a passage row that does not read is no passage", async () => {
    const { x } = database({ get: () => ({ ...passage, content: null }) });
    expect(await sessionMessageByRef(x, 1, 4)).toBeNull();
  });

  it("a chat title row that does not read gives an empty title; one that reads gives its title", async () => {
    const unreadable = database({
      get: (sql) => (sql.includes("session_messages") ? passage : { title: 5 }),
    });
    expect(await sessionMessageByRef(unreadable.x, 1, 4)).toMatchObject({ ref: 4, title: "" });
    const readable = database({
      get: (sql) => (sql.includes("session_messages") ? passage : { title: "T" }),
    });
    expect(await sessionMessageByRef(readable.x, 1, 4)).toMatchObject({ ref: 4, title: "T" });
  });
});

describe("images", () => {
  it("model ids: each entry with a text id once, in order; no list is null", () => {
    expect(parseModelIds({ data: [{ id: "b" }, { id: 5 }, "x", { id: "a" }, { id: "b" }, {}] })).toEqual([
      "b",
      "a",
    ]);
    expect(parseModelIds({ data: "x" })).toBeNull();
  });

  it("cursor: the instant of a row that has one, null otherwise", () => {
    expect(readCursor({ created_at: 5.5 })).toBe(5.5);
    expect(readCursor({ created_at: "5" })).toBeNull();
    expect(readCursor({})).toBeNull();
    expect(readCursor(null)).toBeNull();
  });

  it("params_json: each field when it reads; anything else has none", () => {
    const none = { seed: null, revisedPrompt: "", requests: [], seconds: null, startImage: null };
    expect(readParams('{"seed": 7, "revised_prompt": "p"}')).toEqual({
      ...none,
      seed: 7,
      revisedPrompt: "p",
    });
    expect(readParams('{"seconds": 2.04, "start_image": "i"}')).toEqual({
      ...none,
      seconds: 2.04,
      startImage: "i",
    });
    expect(readParams('{"requests": ["a", "b"]}').requests).toEqual(["a", "b"]);
    expect(readParams('{"seed": "7", "revised_prompt": 5, "seconds": "2", "start_image": 1}')).toEqual(none);
    for (const text of ["[1]", "5", "{", ""]) expect(readParams(text)).toEqual(none);
  });

  it("engine limits: each limit that reads, its integer part; anything but an object of limits is no limit", () => {
    const none = { min_width: 0, max_width: 0, min_height: 0, max_height: 0, max_batch_count: 0 };
    expect(readEngineLimits({ limits: { max_width: 2048.9, min_width: "x", max_batch_count: 4 } })).toEqual({
      ...none,
      max_width: 2048,
      max_batch_count: 4,
    });
    for (const caps of [{ limits: [1] }, { limits: "x" }, {}, null])
      expect(readEngineLimits(caps)).toEqual(none);
  });
});

describe("relay", () => {
  it("a listed placement reads its four columns; a row of another form is null", () => {
    expect(parseListedPlacement({ user_id: 3n, host_id: "h", created_at: 1, updated_at: 2 })).toEqual({
      user_id: 3,
      host_id: "h",
      created_at: 1,
      updated_at: 2,
    });
    expect(parseListedPlacement({ user_id: "3", host_id: "h", created_at: 1, updated_at: 2 })).toBeNull();
    expect(parseListedPlacement(null)).toBeNull();
  });
});

describe("voice", () => {
  it("model ids: an entry of another shape is left out, the others are kept in order", () => {
    expect(parseVoiceModelIds({ data: [{ id: "a" }, 5, { id: 7 }, "b", null, { model: "m" }] })).toEqual([
      "a",
      "b",
      "m",
    ]);
  });
});

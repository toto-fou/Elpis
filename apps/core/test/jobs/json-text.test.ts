// SPDX-License-Identifier: MIT
/** apps/core/test/jobs/json-text.test.ts — the chat meta column the background jobs read (stored forms of the old core included) and the task envelopes they write for the model, compared on parsed values. */
import { initialiserBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { lireConversation } from "../../src/jobs/magasin";
import { enveloppePerdue } from "../../src/jobs/service";

const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);

describe.each(ENGINES)("chat meta read by the jobs (%s)", (engine) => {
  let t: BaseDeTest;
  let b: Base;
  beforeEach(async () => {
    t = ouvrirBaseDeTest(engine);
    b = t.base;
    await initialiserBase(b);
    await b.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at) VALUES ('alice', 's', 'h', 0)",
    );
  });
  afterEach(async () => {
    await t.fermer();
  });

  const meta = async (stored: string): Promise<unknown> => {
    await b.run("DELETE FROM chats");
    await b.run(
      "INSERT INTO chats(id, user_id, title, messages_json, updated_at, meta_json) VALUES ('c1', 1, 'Été', '[]', 5, ?)",
      [stored],
    );
    const conv = await lireConversation(b, 1, "c1");
    return conv === null ? null : [conv.title, conv.meta["wake_disabled"] ?? "absent"];
  };

  // stored meta_json -> [title, wake_disabled]
  const FORMS: [string, string, unknown][] = [
    ["empty", "", ["Été", "absent"]],
    ["not JSON", "{oops", ["Été", "absent"]],
    ["not an object", "[true]", ["Été", "absent"]],
    ["flag set", '{"wake_disabled": true}', ["Été", true]],
    ["with a whole-number float", '{"wake_disabled": false, "pinned_at": 1700000000.0}', ["Été", false]],
    ["with a bare NaN of the old core", '{"wake_disabled": true, "score": NaN}', ["Été", true]],
    ["with an integer beyond 2^53", '{"wake_disabled": true, "n": 12345678901234567890}', ["Été", true]],
    ["non-ASCII", '{"wake_disabled": true, "note": "réveil 日本"}', ["Été", true]],
  ];
  it.each(FORMS)("%s", async (_name, stored, read) => {
    expect(await meta(stored)).toEqual(read);
  });
});

describe("task envelopes written for the model", () => {
  it("an interrupted background agent: the envelope is a JSON object naming the task to resume", () => {
    const text = enveloppePerdue("t-1", "relecteur-été");
    expect(JSON.parse(text)).toMatchObject({
      ok: false,
      error: "task_lost",
      task_id: "t-1",
    });
    expect(text).toContain("relecteur-");
    expect(
      text.startsWith(
        '{"ok":false,"error":"task_lost","message":"background sub-agent \'relecteur-été\' was',
      ),
    ).toBe(true);
  });
});

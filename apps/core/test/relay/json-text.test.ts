// SPDX-License-Identifier: MIT
/** apps/core/test/relay/json-text.test.ts — the registered sandbox choice rewrites a stored settings row: what it keeps of the other keys, per stored form. */
import { parseStoredJson } from "@elpis/common";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { remplacerBase } from "../../src/base";
import { enregistrerChoixBac } from "../../src/relay/identite";

const REPLY = Buffer.from(JSON.stringify({ ok: true, mode: "docker", network_profile_id: "isolated" }));
const CHOICE = { sandbox_mode: "docker", network_profile_id: "isolated" };
/** In place of a text that is not a JSON object. */
const RESTRICTIVE = {
  live_shell_enabled: false,
  enable_mcp: false,
  routine_tool_enabled: false,
  image_enabled: false,
  image_tool_enabled: false,
  jobs_wake: false,
  forced_network_profile_id: "isolated",
};

describe("stored settings rewritten by the registered sandbox choice", () => {
  let t: BaseDeTest;
  beforeEach(async () => {
    t = ouvrirBaseDeTest("sqlite");
    await initDb(t.base);
    remplacerBase(t.base);
  });
  afterEach(async () => {
    remplacerBase(undefined);
    await t.fermer();
  });

  const registered = async (stored: string | null): Promise<unknown> => {
    await t.base.run("DELETE FROM users");
    await t.base.run(
      "INSERT INTO users(id, username, pass_salt, pass_hash, created_at, is_admin, settings_json) VALUES (5, 'u5', 's', 'h', 0, 0, ?)",
      [stored],
    );
    await enregistrerChoixBac(5, REPLY);
    const row = await t.base.get<{ settings_json: string | null }>(
      "SELECT settings_json FROM users WHERE id=5",
    );
    return row?.settings_json === null || row?.settings_json === undefined
      ? null
      : parseStoredJson(row.settings_json);
  };

  // stored settings_json -> settings after the choice (read back as plain values)
  const FORMS: [string, string | null, unknown][] = [
    ["absent", null, CHOICE],
    ["empty text", "", CHOICE],
    ["not JSON", "{corrupt", { ...RESTRICTIVE, ...CHOICE }],
    ["not an object", "[1, 2]", { ...RESTRICTIVE, ...CHOICE }],
    ["non-ASCII text", '{"theme": "Été 日本"}', { theme: "Été 日本", ...CHOICE }],
    ["whole-number float", '{"editor_font_size": 14.0}', { editor_font_size: 14, ...CHOICE }],
    ["bare NaN of the old core", '{"ratio": NaN, "theme": "x"}', { ratio: null, theme: "x", ...CHOICE }],
    ["Infinity of the old core", '{"ratio": -Infinity}', { ratio: null, ...CHOICE }],
    [
      "nested values",
      '{"mcp": {"a": [1, 2.5, null, true]}}',
      { mcp: { a: [1, 2.5, null, true] }, ...CHOICE },
    ],
  ];
  it.each(FORMS)("%s", async (_name, stored, after) => {
    expect(await registered(stored)).toEqual(after);
  });

  it("a bare NaN of the old core is written back as JSON null, never as NaN", async () => {
    await registered('{"ratio": NaN, "theme": "x"}');
    const row = await t.base.get<{ settings_json: string }>("SELECT settings_json FROM users WHERE id=5");
    expect(JSON.parse(row?.settings_json ?? "")).toMatchObject({ ratio: null, theme: "x" });
  });
});

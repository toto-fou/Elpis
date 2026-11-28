// SPDX-License-Identifier: MIT
/** apps/core/test/accounts/native-bodies.test.ts — the account, settings, account config, token and SSO bodies read by their contract schemas: every key the handler reads is in the schema, what the interface sends reaches the handler, a wrong type is the 422 the interface decodes. */
import { readFileSync } from "node:fs";

import { getUserSettings, verifyUser } from "@elpis/auth";
import {
  schemaCorpsChangementMotDePasse,
  schemaCorpsConfigCompte,
  schemaCorpsConnexion,
  schemaCorpsCreationJeton,
  schemaCorpsDepartOidc,
  schemaCorpsPreuveLien,
  schemaCorpsReglages,
  schemaErreur422,
} from "@elpis/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { cheminConfigCompte } from "../../src/accounts/http-routes";
import { call, openHarness } from "./http-harness";
import type { Call, Harness } from "./http-harness";

let h: Harness;

beforeAll(async () => {
  h = await openHarness();
});

afterAll(async () => {
  await h?.close();
});

function json(method: Call["method"], url: string, body: unknown, as?: Call["as"]): Call {
  return { method, url, body: JSON.stringify(body), as };
}

/** The 422 of one wrong-typed field, as the interface decodes it. */
async function wrongType(c: Call, loc: (string | number)[], expected: string): Promise<void> {
  const o = await call(h, h.main, c);
  expect(o.status).toBe(422);
  expect(schemaErreur422.safeParse(o.json).success).toBe(true);
  expect(o.json).toEqual({
    detail: [{ type: "invalid_type", loc, msg: `type invalide (${expected} attendu)`, input: null }],
  });
}

describe("consumer keys: every key a handler reads is in its body schema", () => {
  it.each([
    ["login", schemaCorpsConnexion, ["username", "password"]],
    ["password change", schemaCorpsChangementMotDePasse, ["old_password", "new_password"]],
    [
      "settings",
      schemaCorpsReglages,
      [
        "image_prefs",
        "compression_threshold_pct",
        "compression_threshold_tokens",
        "compression_max_rounds",
        "sampling_override",
        "skin",
        "skin_palette",
        "welcome_mascot",
        "custom_agents",
        "shared_mcp_visible",
        "mcp_servers",
      ],
    ],
    ["account config", schemaCorpsConfigCompte, ["config"]],
    ["token creation", schemaCorpsCreationJeton, ["kind", "name", "families", "days"]],
    ["SSO start", schemaCorpsDepartOidc, ["target", "oauth_next"]],
    ["SSO link proof", schemaCorpsPreuveLien, ["password"]],
  ] as const)("%s", (_name, schema, keys) => {
    expect(Object.keys(schema.shape)).toEqual(expect.arrayContaining([...keys]));
  });
});

describe("what the interface sends reaches the handler; an unknown key is dropped", () => {
  it("login: the account opens with an extra key", async () => {
    const o = await call(
      h,
      h.main,
      json("POST", "/api/login-lite", { username: " alice ", password: "Alice-pass-1", remember: true }),
    );
    expect([o.status, o.json]).toEqual([200, { ok: true, is_admin: false, must_change_password: false }]);
  });

  it("settings: each key the interface writes is stored as sent", async () => {
    const body = {
      dark_mode: true,
      dark_mode_auto: false,
      editor_font_size: 16,
      editor_tab_size: 2,
      editor_word_wrap: "on",
      chat_workflow: "timeline",
      thread_density: "compact",
      system_prompt: "Réponds en français.",
      selected_model: "m",
      shared_mcp_visible: [],
      jobs_wake: false,
      compression_threshold_tokens: 80000,
      not_a_setting: 1,
    };
    expect((await call(h, h.main, json("PUT", "/api/settings", body, "bob"))).status).toBe(200);
    const stored = await getUserSettings(h.t.base, h.ids.bob);
    const { not_a_setting: _dropped, ...kept } = body;
    expect(stored).toMatchObject({ ...kept, compression_threshold_pct: 0 });
    expect(stored).not.toHaveProperty("not_a_setting");
  });

  it("settings: a missing key leaves the stored value unchanged", async () => {
    expect((await call(h, h.main, json("PUT", "/api/settings", { editor_tab_size: 8 }, "bob"))).status).toBe(
      200,
    );
    expect(await getUserSettings(h.t.base, h.ids.bob)).toMatchObject({ dark_mode: true, editor_tab_size: 8 });
  });

  it("account config: the public sections are written as indented JSON", async () => {
    const config = { welcome: { type: "icon", size: 1.0 }, app_info: { name: "Elpis" }, llama: { ip: "x" } };
    const o = await call(h, h.main, json("PUT", "/api/config", { config, extra: 1 }, "carol"));
    expect(o.status).toBe(200);
    expect(readFileSync(cheminConfigCompte(h.root, h.ids.carol), "utf8")).toBe(
      '{\n  "welcome": {\n    "type": "icon",\n    "size": 1\n  },\n  "app_info": {\n    "name": "Elpis"\n  }\n}',
    );
  });

  it("token creation: name, families and days reach the token", async () => {
    const o = await call(
      h,
      h.main,
      json(
        "POST",
        "/api/tokens",
        { kind: "tools", name: "Poste", families: ["fs", "git"], days: 3, x: 1 },
        "alice",
      ),
    );
    expect(o.status).toBe(200);
    const item = (o.json as { item: { name: string; families: string[]; expires_at: number } }).item;
    expect(item).toMatchObject({
      name: "Poste",
      families: ["fs", "git"],
      expires_at: 1_800_000_000 + 3 * 86400,
    });
  });

  it("password change: the new password is the account's", async () => {
    const o = await call(
      h,
      h.main,
      json(
        "POST",
        "/api/users/change-password",
        { old_password: "Carol-pass-1", new_password: "Carol-pass-2" },
        "carol",
      ),
    );
    expect([o.status, o.json]).toEqual([200, { ok: true }]);
    expect(await verifyUser(h.t.base, "carol", "Carol-pass-2")).toBe(h.ids.carol);
  });
});

describe("a wrong-typed field is the 422 the interface decodes, the value never echoed", () => {
  it("login password", async () => {
    await wrongType(
      json("POST", "/api/login-lite", { username: "alice", password: 12345 }),
      ["body", "password"],
      "texte",
    );
  });

  it("password change", async () => {
    await wrongType(
      json("POST", "/api/users/change-password", { old_password: ["x"], new_password: "Bob-pass-2" }, "bob"),
      ["body", "old_password"],
      "texte",
    );
  });

  it("settings", async () => {
    await wrongType(
      json("PUT", "/api/settings", { dark_mode: "yes" }, "bob"),
      ["body", "dark_mode"],
      "booléen",
    );
  });

  it("account config", async () => {
    await wrongType(json("PUT", "/api/config", { config: "x" }, "bob"), ["body", "config"], "objet");
  });

  it("token creation", async () => {
    await wrongType(json("POST", "/api/tokens", { families: "fs" }, "alice"), ["body", "families"], "liste");
  });
});

describe("absent and unreadable bodies", () => {
  it.each([
    ["/api/login-lite", "POST", undefined],
    ["/api/users/change-password", "POST", "alice"],
    ["/api/settings", "PUT", "alice"],
    ["/api/config", "PUT", "alice"],
    ["/api/tokens", "POST", "alice"],
  ] as const)("%s: absent is 'champ requis', unreadable is the one 400", async (url, method, as) => {
    const absent = await call(h, h.main, { method, url, body: "", as });
    expect([absent.status, absent.json]).toEqual([
      422,
      { detail: [{ type: "invalid_type", loc: ["body"], msg: "champ requis", input: null }] },
    ]);
    for (const unreadable of ['{"a":', '{"a": NaN}', '{"a": "\\ud800"}']) {
      const o = await call(h, h.main, { method, url, body: unreadable, as });
      expect([o.status, o.json]).toEqual([400, { detail: "Corps JSON invalide." }]);
    }
  });
});

describe("token path parameters", () => {
  it("ASCII digits only; an unsafe integer is out of bounds", async () => {
    const outcomes: Record<string, unknown> = {};
    for (const id of ["abc", "5.0", "%2B5", "%205", "99999999999999999999"])
      outcomes[id] = (
        await call(h, h.main, { method: "DELETE", url: `/api/tokens/${id}`, as: "alice" })
      ).json;
    const notInteger = {
      detail: [
        {
          type: "invalid_type",
          loc: ["path", "token_id"],
          msg: "type invalide (entier attendu)",
          input: null,
        },
      ],
    };
    expect(outcomes).toEqual({
      abc: notInteger,
      "5.0": notInteger,
      "%2B5": notInteger,
      "%205": notInteger,
      "99999999999999999999": {
        detail: [{ type: "too_big", loc: ["path", "token_id"], msg: "hors bornes", input: null }],
      },
    });
  });
});

// SPDX-License-Identifier: MIT
/** apps/core/test/accounts/http-bodies-characterization.test.ts — what the account, settings, account config, token and SSO routes answer for each body form, field form and path form (status and detail). */
import { readFileSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { cheminConfigCompte } from "../../src/accounts/http-routes";
import { BODY_FORMS, call, openHarness, summary } from "./http-harness";
import type { Call, Harness } from "./http-harness";

let h: Harness;

beforeAll(async () => {
  h = await openHarness();
});

afterAll(async () => {
  await h?.close();
});

/** One case per body form of `BODY_FORMS` for a JSON route. */
function forms(method: Call["method"], url: string, as?: Call["as"]): Record<string, Call> {
  return Object.fromEntries(
    Object.entries(BODY_FORMS).map(([name, body]) => [`${method} ${url} ${name}`, { method, url, body, as }]),
  );
}

function json(method: Call["method"], url: string, body: unknown, as?: Call["as"]): Call {
  return { method, url, body: typeof body === "string" ? body : JSON.stringify(body), as };
}

const LOGIN: Record<string, Call> = {
  ...forms("POST", "/api/login-lite"),
  "login: password absent": json("POST", "/api/login-lite", { username: "nobody1" }),
  "login: username absent": json("POST", "/api/login-lite", { password: "x" }),
  "login: username a number": json("POST", "/api/login-lite", { username: 5, password: "x" }),
  "login: password a number": json("POST", "/api/login-lite", { username: "nobody2", password: 5 }),
  "login: password null": json("POST", "/api/login-lite", { username: "nobody3", password: null }),
  "login: username blank": json("POST", "/api/login-lite", { username: "  ", password: "x" }),
  "login: password empty": json("POST", "/api/login-lite", { username: "nobody4", password: "" }),
  "login: wrong password": json("POST", "/api/login-lite", { username: "nobody5", password: "bad" }),
  "login: extra key": json("POST", "/api/login-lite", { username: "alice", password: "Alice-pass-1", x: 1 }),
  "login: text/plain": {
    method: "POST",
    url: "/api/login-lite",
    body: JSON.stringify({ username: "alice", password: "Alice-pass-1" }),
    contentType: "text/plain",
  },
};

const PASSWORD: Record<string, Call> = {
  ...forms("POST", "/api/users/change-password", "alice"),
  "password: empty object": json("POST", "/api/users/change-password", {}, "alice"),
  "password: new a number": json("POST", "/api/users/change-password", { new_password: 5 }, "alice"),
  "password: old a number": json(
    "POST",
    "/api/users/change-password",
    { old_password: 5, new_password: "x" },
    "alice",
  ),
  "password: old empty": json(
    "POST",
    "/api/users/change-password",
    { old_password: "", new_password: "x" },
    "alice",
  ),
  "password: old null": json(
    "POST",
    "/api/users/change-password",
    { old_password: null, new_password: "x" },
    "alice",
  ),
  "password: old wrong": json(
    "POST",
    "/api/users/change-password",
    { old_password: "wrong", new_password: "Newpass-123" },
    "alice",
  ),
};

const SETTINGS: Record<string, Call> = {
  ...forms("PUT", "/api/settings", "bob"),
  "settings: boolean as text": json("PUT", "/api/settings", { agents_enabled: "oui" }, "bob"),
  "settings: boolean as 0": json("PUT", "/api/settings", { dark_mode_auto: 0 }, "bob"),
  "settings: uncoerced boolean as 1": json("PUT", "/api/settings", { dark_mode: 1 }, "bob"),
  "settings: number as text": json("PUT", "/api/settings", { editor_font_size: "14" }, "bob"),
  "settings: number as 1.0": json("PUT", "/api/settings", '{"editor_tab_size": 2.0}', "bob"),
  "settings: unsafe integer": json("PUT", "/api/settings", '{"editor_ratio": 99999999999999999999}', "bob"),
  "settings: skin a number": json("PUT", "/api/settings", { skin: 5 }, "bob"),
  "settings: unknown choice": json("PUT", "/api/settings", { chat_workflow: "nope" }, "bob"),
  "settings: mascot null": json("PUT", "/api/settings", { welcome_mascot: null }, "bob"),
  "settings: shared visibility a number": json("PUT", "/api/settings", { shared_mcp_visible: 7 }, "bob"),
  "settings: shared visibility a text": json("PUT", "/api/settings", { shared_mcp_visible: "abc" }, "bob"),
  "settings: agents a text": json("PUT", "/api/settings", { custom_agents: "x" }, "bob"),
  "settings: agents null": json("PUT", "/api/settings", { custom_agents: null }, "bob"),
  "settings: servers a text": json("PUT", "/api/settings", { mcp_servers: "abc" }, "bob"),
  "settings: servers a number": json("PUT", "/api/settings", { mcp_servers: 5 }, "bob"),
  "settings: threshold as text": json(
    "PUT",
    "/api/settings",
    { compression_threshold_tokens: "80000" },
    "bob",
  ),
  "settings: unknown and server keys": json(
    "PUT",
    "/api/settings",
    { foo: 1, sandbox_mode: "x", network_profile_id: 3, image_ready: true },
    "bob",
  ),
};

const CONFIG: Record<string, Call> = {
  ...forms("PUT", "/api/config", "carol"),
  "config: absent": json("PUT", "/api/config", {}, "carol"),
  "config: a list": json("PUT", "/api/config", { config: [] }, "carol"),
  "config: null": json("PUT", "/api/config", { config: null }, "carol"),
  "config: 199,992 characters, compact under the cap": json(
    "PUT",
    "/api/config",
    { config: { x: "a".repeat(199_992) } },
    "carol",
  ),
  "config: float and unsafe integer": json(
    "PUT",
    "/api/config",
    '{"config": {"welcome": {"size": 1.0, "n": 99999999999999999999}, "other": 1}}',
    "carol",
  ),
};

const TOKENS: Record<string, Call> = {
  ...forms("POST", "/api/tokens", "alice"),
  "tokens: kind unknown": json("POST", "/api/tokens", { kind: "opencode", families: ["fs"] }, "alice"),
  "tokens: kind empty": json("POST", "/api/tokens", { kind: "", families: ["fs"] }, "alice"),
  "tokens: families a text": json("POST", "/api/tokens", { families: "fs" }, "alice"),
  "tokens: families with a number": json("POST", "/api/tokens", { families: ["fs", 5] }, "alice"),
  "tokens: days as text": json("POST", "/api/tokens", { families: ["fs"], days: "3" }, "alice"),
  "tokens: days a float": json("POST", "/api/tokens", { families: ["fs"], days: 3.5 }, "alice"),
  "tokens: days empty": json("POST", "/api/tokens", { families: ["fs"], days: "" }, "alice"),
  "tokens: name a number": json("POST", "/api/tokens", { families: ["fs"], name: 5 }, "alice"),
  "tokens: regenerate abc": { method: "POST", url: "/api/tokens/abc/regenerate", as: "alice" },
  "tokens: regenerate +5": { method: "POST", url: "/api/tokens/%2B5/regenerate", as: "alice" },
  "tokens: regenerate 5.0": { method: "POST", url: "/api/tokens/5.0/regenerate", as: "alice" },
  "tokens: regenerate 1_000": { method: "POST", url: "/api/tokens/1_000/regenerate", as: "alice" },
  "tokens: regenerate space": { method: "POST", url: "/api/tokens/%205%20/regenerate", as: "alice" },
  "tokens: regenerate unsafe": {
    method: "POST",
    url: "/api/tokens/99999999999999999999/regenerate",
    as: "alice",
  },
  "tokens: regenerate 9999": { method: "POST", url: "/api/tokens/9999/regenerate", as: "alice" },
  "tokens: delete abc": { method: "DELETE", url: "/api/tokens/abc", as: "alice" },
  "tokens: delete 9999": { method: "DELETE", url: "/api/tokens/9999", as: "alice" },
  "tokens: schema of an unknown family": { method: "GET", url: "/api/tokens/schema/nope", as: "alice" },
};

const SSO: Record<string, Call> = {
  "sso start: no active provider, unreadable body": {
    method: "POST",
    url: "/api/auth/oidc/x/start",
    body: "{",
  },
  "sso proof: no active provider, unreadable body": {
    method: "POST",
    url: "/api/auth/oidc/link-proof",
    body: "{",
  },
};

const CASES: Readonly<Record<string, Call>> = {
  ...LOGIN,
  ...PASSWORD,
  ...SETTINGS,
  ...CONFIG,
  ...TOKENS,
  ...SSO,
};

const EXPECTED: Readonly<Record<string, [number, unknown]>> = {
  "POST /api/login-lite empty": [422, ["invalid_type body champ requis"]],
  "POST /api/login-lite null": [422, ["invalid_type body type invalide (objet attendu)"]],
  "POST /api/login-lite list": [422, ["invalid_type body type invalide (objet attendu)"]],
  "POST /api/login-lite text": [422, ["invalid_type body type invalide (objet attendu)"]],
  "POST /api/login-lite invalid": [400, "Corps JSON invalide."],
  "POST /api/login-lite nan": [400, "Corps JSON invalide."],
  "POST /api/login-lite surrogate": [400, "Corps JSON invalide."],
  "POST /api/login-lite utf16": [400, "Corps JSON invalide."],
  "POST /api/login-lite notUtf8": [400, "Corps JSON invalide."],
  "login: password absent": [422, ["invalid_type body.password champ requis"]],
  "login: username absent": [422, ["invalid_type body.username champ requis"]],
  "login: username a number": [422, ["invalid_type body.username type invalide (texte attendu)"]],
  "login: password a number": [422, ["invalid_type body.password type invalide (texte attendu)"]],
  "login: password null": [422, ["invalid_type body.password type invalide (texte attendu)"]],
  "login: username blank": [400, "username/password required"],
  "login: password empty": [400, "username/password required"],
  "login: wrong password": [401, "invalid credentials"],
  "login: extra key": [200, "ok"],
  "login: text/plain": [200, "ok"],
  "POST /api/users/change-password empty": [422, ["invalid_type body champ requis"]],
  "POST /api/users/change-password null": [422, ["invalid_type body type invalide (objet attendu)"]],
  "POST /api/users/change-password list": [422, ["invalid_type body type invalide (objet attendu)"]],
  "POST /api/users/change-password text": [422, ["invalid_type body type invalide (objet attendu)"]],
  "POST /api/users/change-password invalid": [400, "Corps JSON invalide."],
  "POST /api/users/change-password nan": [400, "Corps JSON invalide."],
  "POST /api/users/change-password surrogate": [400, "Corps JSON invalide."],
  "POST /api/users/change-password utf16": [400, "Corps JSON invalide."],
  "POST /api/users/change-password notUtf8": [400, "Corps JSON invalide."],
  "password: empty object": [422, ["invalid_type body.new_password champ requis"]],
  "password: new a number": [422, ["invalid_type body.new_password type invalide (texte attendu)"]],
  "password: old a number": [422, ["invalid_type body.old_password type invalide (texte attendu)"]],
  "password: old empty": [400, "Ancien mot de passe requis"],
  "password: old null": [422, ["invalid_type body.old_password type invalide (texte attendu)"]],
  "password: old wrong": [400, "Ancien mot de passe incorrect"],
  "PUT /api/settings empty": [422, ["invalid_type body champ requis"]],
  "PUT /api/settings null": [422, ["invalid_type body type invalide (objet attendu)"]],
  "PUT /api/settings list": [422, ["invalid_type body type invalide (objet attendu)"]],
  "PUT /api/settings text": [422, ["invalid_type body type invalide (objet attendu)"]],
  "PUT /api/settings invalid": [400, "Corps JSON invalide."],
  "PUT /api/settings nan": [400, "Corps JSON invalide."],
  "PUT /api/settings surrogate": [400, "Corps JSON invalide."],
  "PUT /api/settings utf16": [400, "Corps JSON invalide."],
  "PUT /api/settings notUtf8": [400, "Corps JSON invalide."],
  "settings: boolean as text": [422, ["invalid_type body.agents_enabled type invalide (booléen attendu)"]],
  "settings: boolean as 0": [422, ["invalid_type body.dark_mode_auto type invalide (booléen attendu)"]],
  "settings: uncoerced boolean as 1": [422, ["invalid_type body.dark_mode type invalide (booléen attendu)"]],
  "settings: number as text": [422, ["invalid_type body.editor_font_size type invalide (nombre attendu)"]],
  "settings: number as 1.0": [200, "ok"],
  "settings: unsafe integer": [200, "ok"],
  "settings: skin a number": [422, ["invalid_type body.skin type invalide (texte attendu)"]],
  "settings: unknown choice": [422, ["invalid_value body.chat_workflow valeur non permise"]],
  "settings: mascot null": [422, ["invalid_type body.welcome_mascot type invalide (texte attendu)"]],
  "settings: shared visibility a number": [
    422,
    ["invalid_type body.shared_mcp_visible type invalide (liste attendu)"],
  ],
  "settings: shared visibility a text": [
    422,
    ["invalid_type body.shared_mcp_visible type invalide (liste attendu)"],
  ],
  "settings: agents a text": [422, ["invalid_type body.custom_agents type invalide (liste attendu)"]],
  "settings: agents null": [422, ["invalid_type body.custom_agents type invalide (liste attendu)"]],
  "settings: servers a text": [422, ["invalid_type body.mcp_servers type invalide (liste attendu)"]],
  "settings: servers a number": [422, ["invalid_type body.mcp_servers type invalide (liste attendu)"]],
  "settings: threshold as text": [
    422,
    ["invalid_type body.compression_threshold_tokens type invalide (nombre attendu)"],
  ],
  "settings: unknown and server keys": [200, "ok"],
  "PUT /api/config empty": [422, ["invalid_type body champ requis"]],
  "PUT /api/config null": [422, ["invalid_type body type invalide (objet attendu)"]],
  "PUT /api/config list": [422, ["invalid_type body type invalide (objet attendu)"]],
  "PUT /api/config text": [422, ["invalid_type body type invalide (objet attendu)"]],
  "PUT /api/config invalid": [400, "Corps JSON invalide."],
  "PUT /api/config nan": [400, "Corps JSON invalide."],
  "PUT /api/config surrogate": [400, "Corps JSON invalide."],
  "PUT /api/config utf16": [400, "Corps JSON invalide."],
  "PUT /api/config notUtf8": [400, "Corps JSON invalide."],
  "config: absent": [422, ["invalid_type body.config champ requis"]],
  "config: a list": [422, ["invalid_type body.config type invalide (objet attendu)"]],
  "config: null": [422, ["invalid_type body.config type invalide (objet attendu)"]],
  "config: 199,992 characters, compact under the cap": [200, "ok"],
  "config: float and unsafe integer": [200, "ok"],
  "POST /api/tokens empty": [422, ["invalid_type body champ requis"]],
  "POST /api/tokens null": [422, ["invalid_type body type invalide (objet attendu)"]],
  "POST /api/tokens list": [422, ["invalid_type body type invalide (objet attendu)"]],
  "POST /api/tokens text": [422, ["invalid_type body type invalide (objet attendu)"]],
  "POST /api/tokens invalid": [400, "Corps JSON invalide."],
  "POST /api/tokens nan": [400, "Corps JSON invalide."],
  "POST /api/tokens surrogate": [400, "Corps JSON invalide."],
  "POST /api/tokens utf16": [400, "Corps JSON invalide."],
  "POST /api/tokens notUtf8": [400, "Corps JSON invalide."],
  "tokens: kind unknown": [422, ["invalid_value body.kind valeur non permise"]],
  "tokens: kind empty": [422, ["invalid_value body.kind valeur non permise"]],
  "tokens: families a text": [422, ["invalid_type body.families type invalide (liste attendu)"]],
  "tokens: families with a number": [422, ["invalid_type body.families.1 type invalide (texte attendu)"]],
  "tokens: days as text": [200, "ok"],
  "tokens: days a float": [422, ["invalid_union body.days valeur invalide"]],
  "tokens: days empty": [200, "ok"],
  "tokens: name a number": [422, ["invalid_type body.name type invalide (texte attendu)"]],
  "tokens: regenerate abc": [422, ["invalid_type path.token_id type invalide (entier attendu)"]],
  "tokens: regenerate +5": [422, ["invalid_type path.token_id type invalide (entier attendu)"]],
  "tokens: regenerate 5.0": [422, ["invalid_type path.token_id type invalide (entier attendu)"]],
  "tokens: regenerate 1_000": [422, ["invalid_type path.token_id type invalide (entier attendu)"]],
  "tokens: regenerate space": [422, ["invalid_type path.token_id type invalide (entier attendu)"]],
  "tokens: regenerate unsafe": [422, ["too_big path.token_id hors bornes"]],
  "tokens: regenerate 9999": [404, "Jeton introuvable."],
  "tokens: delete abc": [422, ["invalid_type path.token_id type invalide (entier attendu)"]],
  "tokens: delete 9999": [404, "Jeton introuvable."],
  "tokens: schema of an unknown family": [404, "Famille d'outils inconnue."],
  "sso start: no active provider, unreadable body": [404, "Not Found"],
  "sso proof: no active provider, unreadable body": [404, "Not Found"],
};

describe("account routes: the answer to each body, field and path form", () => {
  it("every case answers its recorded status and detail", async () => {
    const outcomes: Record<string, [number, unknown]> = {};
    for (const [name, c] of Object.entries(CASES)) outcomes[name] = summary(await call(h, h.main, c));
    expect(outcomes).toEqual(EXPECTED);
  });

  it("stored settings: the forms each key took", async () => {
    const doc = (await call(h, h.main, { method: "GET", url: "/api/settings", as: "bob" })).json as Record<
      string,
      unknown
    >;
    const keys = [
      "agents_enabled",
      "dark_mode_auto",
      "dark_mode",
      "editor_font_size",
      "editor_tab_size",
      "editor_ratio",
      "skin",
      "chat_workflow",
      "welcome_mascot",
      "shared_mcp_visible",
      "custom_agents",
      "compression_threshold_tokens",
      "foo",
      "sandbox_mode",
    ];
    expect(Object.fromEntries(keys.map((k) => [k, doc[k]]))).toEqual({
      agents_enabled: false,
      dark_mode_auto: false,
      dark_mode: false,
      editor_font_size: 14,
      editor_tab_size: 2,
      editor_ratio: 1e20,
      skin: "elpis",
      chat_workflow: undefined,
      welcome_mascot: "boite_or",
      shared_mcp_visible: [],
      custom_agents: [],
      compression_threshold_tokens: 0,
      foo: undefined,
      sandbox_mode: undefined,
    });
  });

  it("account config: the file text written", () => {
    expect(readFileSync(cheminConfigCompte(h.root, h.ids.carol), "utf8")).toBe(
      '{\n  "welcome": {\n    "size": 1,\n    "n": 100000000000000000000\n  }\n}',
    );
  });

  it("the console writes only appearance keys", async () => {
    const o = await call(
      h,
      h.console,
      json("PUT", "/api/settings", { system_prompt: "x", dark_mode: true }, "admin"),
    );
    expect(summary(o)).toEqual([403, "Préférence non modifiable depuis la console : system_prompt"]);
  });
});

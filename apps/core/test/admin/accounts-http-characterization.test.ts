// SPDX-License-Identifier: MIT
/** apps/core/test/admin/accounts-http-characterization.test.ts — what the console's account, group, SSO, attachment, sub-agent, database and skin routes answer for each body form, field form and parameter form (status and detail). */
import { writeFileSync } from "node:fs";

import { invalidateConfigCache } from "@elpis/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { BODY_FORMS, call, openHarness, summary } from "../accounts/http-harness";
import type { Call, Harness } from "../accounts/http-harness";
import { oidcValide } from "../identity/aides";

let h: Harness;

beforeAll(async () => {
  h = await openHarness();
  writeFileSync(h.configPath, JSON.stringify({ auth: { providers: [{ type: "oidc", ...oidcValide() }] } }));
  invalidateConfigCache();
});

afterAll(async () => {
  await h?.close();
});

function forms(method: Call["method"], url: string): Record<string, Call> {
  return Object.fromEntries(
    Object.entries(BODY_FORMS).map(([name, body]) => [
      `${method} ${url} ${name}`,
      { method, url, body, as: "admin" },
    ]),
  );
}

function json(method: Call["method"], url: string, body: unknown): Call {
  return { method, url, body: typeof body === "string" ? body : JSON.stringify(body), as: "admin" };
}

const bare = (method: Call["method"], url: string): Call => ({ method, url, as: "admin" });

const BOUNDARY = "characterizationBoundary";

/** A skin import form with only its `overwrite` field (no file part). */
function importForm(overwrite: string): Call {
  const body = `--${BOUNDARY}\r\nContent-Disposition: form-data; name="overwrite"\r\n\r\n${overwrite}\r\n--${BOUNDARY}--\r\n`;
  return {
    method: "POST",
    url: "/api/admin/skins/import",
    body,
    contentType: `multipart/form-data; boundary=${BOUNDARY}`,
    as: "admin",
  };
}

/** Path forms of an integer parameter, in a URL template where `{}` is the parameter. */
function pathForms(method: Call["method"], template: string, body?: string): Record<string, Call> {
  const values = {
    abc: "abc",
    plus: "%2B5",
    float: "5.0",
    underscore: "1_000",
    space: "%205%20",
    unsafe: "99999999999999999999",
  };
  return Object.fromEntries(
    Object.entries(values).map(([name, v]) => [
      `${method} ${template} path ${name}`,
      { method, url: template.replace("{}", v), body, as: "admin" as const },
    ]),
  );
}

const USERS: Record<string, Call> = {
  ...forms("POST", "/api/admin/users/new"),
  "new: username a number": json("POST", "/api/admin/users/new", { username: 5, password: "x" }),
  "new: password absent": json("POST", "/api/admin/users/new", { username: "dave" }),
  "new: username empty": json("POST", "/api/admin/users/new", { username: "", password: "x" }),
  "new: role a list": json("POST", "/api/admin/users/new", {
    username: "dave",
    password: "Dave-pass-12",
    role: ["admin"],
  }),
  "new: role unknown": json("POST", "/api/admin/users/new", {
    username: "dave1",
    password: "Dave-pass-12",
    role: "root",
  }),
  "new: role null": json("POST", "/api/admin/users/new", {
    username: "dave2",
    password: "Dave-pass-12",
    role: null,
  }),
  ...pathForms("POST", "/api/admin/users/{}/role", '{"role": "user"}'),
  "role: absent": json("POST", "/api/admin/users/4/role", {}),
  "role: a float": json("POST", "/api/admin/users/4/role", '{"role": 1.0}'),
  "role: unknown": json("POST", "/api/admin/users/4/role", { role: "root" }),
  "role: an object": json("POST", "/api/admin/users/4/role", { role: { a: 1 } }),
  ...forms("POST", "/api/admin/reset-password"),
  "reset: target 0": json("POST", "/api/admin/reset-password", {
    target_id: 0,
    new_password: "Longpass-123",
  }),
  "reset: target text": json("POST", "/api/admin/reset-password", {
    target_id: "9999",
    new_password: "Longpass-123",
  }),
  "reset: target not a number": json("POST", "/api/admin/reset-password", {
    target_id: "abc",
    new_password: "Longpass-123",
  }),
  "reset: target a float": json("POST", "/api/admin/reset-password", {
    target_id: 9999.5,
    new_password: "Longpass-123",
  }),
  "reset: target unsafe": json(
    "POST",
    "/api/admin/reset-password",
    '{"target_id": 99999999999999999999, "new_password": "Longpass-123"}',
  ),
  "reset: password a number": json("POST", "/api/admin/reset-password", {
    target_id: 9999,
    new_password: 12345678,
  }),
  "reset: password empty": json("POST", "/api/admin/reset-password", { target_id: 9999, new_password: "" }),
  ...pathForms("DELETE", "/api/admin/users/{}"),
  "delete: sandbox word abc": bare("DELETE", "/api/admin/users/9999?delete_sandbox=abc"),
  "delete: sandbox word 1": bare("DELETE", "/api/admin/users/9999?delete_sandbox=1"),
  ...pathForms("POST", "/api/admin/users/{}/suspend"),
  ...forms("PUT", "/api/admin/users/4/desktop-targets"),
  "targets: a text": json("PUT", "/api/admin/users/4/desktop-targets", { targets: "vm" }),
  "targets: a number item": json("PUT", "/api/admin/users/4/desktop-targets", { targets: [1] }),
  "targets: empty list": json("PUT", "/api/admin/users/4/desktop-targets", { targets: [] }),
  ...forms("PUT", "/api/admin/users/4/llm-access"),
  "llm: keys a text": json("PUT", "/api/admin/users/4/llm-access", { engine_keys: "builtin" }),
  "llm: manage a text": json("PUT", "/api/admin/users/4/llm-access", { can_manage_models: "oui" }),
  "llm: manage 1": json("PUT", "/api/admin/users/4/llm-access", { can_manage_models: 1 }),
  "llm: keys unknown": json("PUT", "/api/admin/users/4/llm-access", { engine_keys: ["conn:9"] }),
  "llm: empty object": json("PUT", "/api/admin/users/4/llm-access", {}),
  ...forms("POST", "/api/admin/users/4/sandbox-quota"),
  "quota: absent": json("POST", "/api/admin/users/4/sandbox-quota", {}),
  "quota: null": json("POST", "/api/admin/users/4/sandbox-quota", { quota_mb: null }),
  "quota: text": json("POST", "/api/admin/users/4/sandbox-quota", { quota_mb: "5" }),
  "quota: empty text": json("POST", "/api/admin/users/4/sandbox-quota", { quota_mb: "" }),
  "quota: a float": json("POST", "/api/admin/users/4/sandbox-quota", { quota_mb: 7.9 }),
  "quota: 1.0": json("POST", "/api/admin/users/4/sandbox-quota", '{"quota_mb": 1.0}'),
  "quota: true": json("POST", "/api/admin/users/4/sandbox-quota", { quota_mb: true }),
  "quota: unsafe": json("POST", "/api/admin/users/4/sandbox-quota", '{"quota_mb": 99999999999999999999}'),
  "quota: -5": json("POST", "/api/admin/users/4/sandbox-quota", { quota_mb: -5 }),
  "quota: -1": json("POST", "/api/admin/users/4/sandbox-quota", { quota_mb: -1 }),
  ...forms("POST", "/api/admin/users/4/network-profile"),
  "profile: null": json("POST", "/api/admin/users/4/network-profile", { profile_id: null }),
  "profile: a number": json("POST", "/api/admin/users/4/network-profile", { profile_id: 5 }),
  "profile: absent": json("POST", "/api/admin/users/4/network-profile", {}),
};

const GROUPS: Record<string, Call> = {
  ...forms("POST", "/api/admin/groups"),
  "group: name a number": json("POST", "/api/admin/groups", { name: 5 }),
  "group: name blank": json("POST", "/api/admin/groups", { name: " " }),
  "group: description null": json("POST", "/api/admin/groups", { name: "g1", description: null }),
  "group: description a number": json("POST", "/api/admin/groups", { name: "g2", description: 5 }),
  "group: created": json("POST", "/api/admin/groups", { name: "g3" }),
  ...pathForms("PUT", "/api/admin/groups/{}", '{"name": "x"}'),
  "group update: name absent": json("PUT", "/api/admin/groups/1", {}),
  ...forms("PUT", "/api/admin/users/4/groups"),
  "member: ids mixed": json("PUT", "/api/admin/users/4/groups", { group_ids: [1, "2", 2.7, true] }),
  "member: ids a text": json("PUT", "/api/admin/users/4/groups", { group_ids: "12" }),
  "member: ids absent": json("PUT", "/api/admin/users/4/groups", {}),
  "member: ids unsafe": json("PUT", "/api/admin/users/4/groups", '{"group_ids": [99999999999999999999]}'),
  ...forms("PUT", "/api/admin/groups/1/llm-access"),
  "oauth clients: id absent": bare("DELETE", "/api/admin/oauth/clients"),
  "oauth clients: id empty": bare("DELETE", "/api/admin/oauth/clients?client_id="),
};

const SSO: Record<string, Call> = {
  ...forms("PUT", "/api/admin/auth/settings"),
  "auth settings: url a number": json("PUT", "/api/admin/auth/settings", { public_url: 5 }),
  "auth settings: unknown key": json("PUT", "/api/admin/auth/settings", { x: 1 }),
  "auth settings: mode unknown": json("PUT", "/api/admin/auth/settings", { local: { mode: "x" } }),
  "auth settings: nested unknown key": json("PUT", "/api/admin/auth/settings", {
    local: { mode: "all", x: 1 },
  }),
  ...forms("POST", "/api/admin/auth/providers"),
  "provider: type unknown": json("POST", "/api/admin/auth/providers", { type: "saml" }),
  "provider: own __proto__ key": json(
    "POST",
    "/api/admin/auth/providers",
    '{"__proto__": {"x": 1}, "type": "saml"}',
  ),
  ...forms("PUT", "/api/admin/auth/providers/sso"),
  "provider update: confirmation a text": json("PUT", "/api/admin/auth/providers/sso", {
    confirm_admin_mapping: "yes",
  }),
  "provider update: unknown provider": json("PUT", "/api/admin/auth/providers/nope", { label: "x" }),
  ...forms("PUT", "/api/admin/auth/providers/sso/secret"),
  "secret: a number": json("PUT", "/api/admin/auth/providers/sso/secret", { secret: 5 }),
  "secret: an extra key": json("PUT", "/api/admin/auth/providers/sso/secret", { secret: "a", b: 1 }),
  "secret: unknown provider": json("PUT", "/api/admin/auth/providers/nope/secret", { secret: "" }),
  ...forms("POST", "/api/admin/auth/providers/test"),
  "trial: unknown provider": bare("POST", "/api/admin/auth/providers/nope/trial"),
  "trial: body not read": {
    method: "POST",
    url: "/api/admin/auth/providers/nope/trial",
    body: "{",
    as: "admin",
  },
  ...forms("POST", "/api/admin/users/4/identity/detach"),
  "detach: password empty": json("POST", "/api/admin/users/4/identity/detach", { new_password: "" }),
  "detach: password a number": json("POST", "/api/admin/users/4/identity/detach", { new_password: 5 }),
  ...pathForms("POST", "/api/admin/users/{}/identity/detach", '{"new_password": "Longpass-123"}'),
  ...forms("POST", "/api/admin/auth/providers/sso/prelinks"),
  "prelink: user id a text": json("POST", "/api/admin/auth/providers/sso/prelinks", {
    user_id: "4",
    expected: "carol",
  }),
  "prelink: expected empty": json("POST", "/api/admin/auth/providers/sso/prelinks", {
    user_id: 4,
    expected: "",
  }),
  "prelink: waiver a text": json("POST", "/api/admin/auth/providers/sso/prelinks", {
    user_id: 4,
    expected: "c",
    waiver: "yes",
  }),
  ...pathForms("DELETE", "/api/admin/auth/providers/sso/prelinks/{}"),
};

const AGENTS_BASE_SKINS: Record<string, Call> = {
  ...forms("POST", "/api/admin/agents"),
  "agents: absent": json("POST", "/api/admin/agents", {}),
  "agents: cap a float": json("POST", "/api/admin/agents", '{"agents": {"max_tasks_per_turn": 5.0}}'),
  "agents: cap a text": json("POST", "/api/admin/agents", { agents: { max_tasks_per_turn: "5" } }),
  "agents: unknown type": json("POST", "/api/admin/agents", {
    agents: { read_only: { defaults: { nope: true } } },
  }),
  ...forms("POST", "/api/admin/database/save"),
  "database: backend upper case": json("POST", "/api/admin/database/save", {
    backend: " POSTGRES ",
    host: "h",
    name: "n",
    user: "u",
  }),
  "database: host a number": json("POST", "/api/admin/database/save", {
    backend: "postgres",
    host: 5,
    name: "n",
    user: "u",
  }),
  "database: host blank": json("POST", "/api/admin/database/save", {
    backend: "postgres",
    host: " ",
    name: "n",
    user: "u",
  }),
  "database: port null": json("POST", "/api/admin/database/save", {
    backend: "postgres",
    host: "h",
    name: "n",
    user: "u",
    port: null,
  }),
  "database: port 0": json("POST", "/api/admin/database/save", {
    backend: "postgres",
    host: "h",
    name: "n",
    user: "u",
    port: 0,
  }),
  "database: port empty": json("POST", "/api/admin/database/save", {
    backend: "postgres",
    host: "h",
    name: "n",
    user: "u",
    port: "",
  }),
  "database: port text": json("POST", "/api/admin/database/save", {
    backend: "postgres",
    host: "h",
    name: "n",
    user: "u",
    port: "5433",
  }),
  "database: port not a number": json("POST", "/api/admin/database/save", {
    backend: "postgres",
    host: "h",
    name: "n",
    user: "u",
    port: "abc",
  }),
  "database: port a float": json("POST", "/api/admin/database/save", {
    backend: "postgres",
    host: "h",
    name: "n",
    user: "u",
    port: 5433.7,
  }),
  "database: port unsafe": json(
    "POST",
    "/api/admin/database/save",
    '{"backend": "postgres", "host": "h", "name": "n", "user": "u", "port": 99999999999999999999}',
  ),
  "database: tls empty": json("POST", "/api/admin/database/save", {
    backend: "postgres",
    host: "h",
    name: "n",
    user: "u",
    tls: "",
  }),
  "database: tls upper case": json("POST", "/api/admin/database/save", {
    backend: "postgres",
    host: "h",
    name: "n",
    user: "u",
    tls: "REQUIRE",
  }),
  "database: tls unknown": json("POST", "/api/admin/database/save", {
    backend: "postgres",
    host: "h",
    name: "n",
    user: "u",
    tls: "x",
  }),
  "database: backend sqlite": json("POST", "/api/admin/database/save", {
    backend: "sqlite",
    host: "h",
    name: "n",
    user: "u",
  }),
  ...forms("PUT", "/api/admin/skins"),
  "skins: enabled null": json("PUT", "/api/admin/skins", { enabled: null }),
  "skins: enabled a text": json("PUT", "/api/admin/skins", { enabled: "x" }),
  "skins: default a number": json("PUT", "/api/admin/skins", { default: 5 }),
  "skins: empty object": json("PUT", "/api/admin/skins", {}),
  ...forms("POST", "/api/admin/skins"),
  "skin editor: empty object": json("POST", "/api/admin/skins", {}),
  "skin import: overwrite yes": importForm("yes"),
  "skin import: overwrite maybe": importForm("maybe"),
  "skin import: overwrite with spaces": importForm(" true"),
  "skin import: overwrite empty": importForm(""),
};

const CASES: Readonly<Record<string, Call>> = { ...USERS, ...GROUPS, ...SSO, ...AGENTS_BASE_SKINS };

const EXPECTED: Readonly<Record<string, [number, unknown]>> = {
  "POST /api/admin/users/new empty": [422, ["invalid_type body field required"]],
  "POST /api/admin/users/new null": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/users/new list": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/users/new text": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/users/new invalid": [400, "Invalid JSON body."],
  "POST /api/admin/users/new nan": [400, "Invalid JSON body."],
  "POST /api/admin/users/new surrogate": [400, "Invalid JSON body."],
  "POST /api/admin/users/new utf16": [400, "Invalid JSON body."],
  "POST /api/admin/users/new notUtf8": [400, "Invalid JSON body."],
  "new: username a number": [422, ["invalid_type body.username invalid type (text expected)"]],
  "new: password absent": [422, ["invalid_type body.password field required"]],
  "new: username empty": [400, "Invalid data"],
  "new: role a list": [422, ["invalid_value body.role value not allowed"]],
  "new: role unknown": [422, ["invalid_value body.role value not allowed"]],
  "new: role null": [422, ["invalid_value body.role value not allowed"]],
  "POST /api/admin/users/{}/role path abc": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "POST /api/admin/users/{}/role path plus": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "POST /api/admin/users/{}/role path float": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "POST /api/admin/users/{}/role path underscore": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "POST /api/admin/users/{}/role path space": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "POST /api/admin/users/{}/role path unsafe": [422, ["too_big path.target_id out of bounds"]],
  "role: absent": [422, ["invalid_value body.role value not allowed"]],
  "role: a float": [422, ["invalid_value body.role value not allowed"]],
  "role: unknown": [422, ["invalid_value body.role value not allowed"]],
  "role: an object": [422, ["invalid_value body.role value not allowed"]],
  "POST /api/admin/reset-password empty": [422, ["invalid_type body field required"]],
  "POST /api/admin/reset-password null": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/reset-password list": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/reset-password text": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/reset-password invalid": [400, "Invalid JSON body."],
  "POST /api/admin/reset-password nan": [400, "Invalid JSON body."],
  "POST /api/admin/reset-password surrogate": [400, "Invalid JSON body."],
  "POST /api/admin/reset-password utf16": [400, "Invalid JSON body."],
  "POST /api/admin/reset-password notUtf8": [400, "Invalid JSON body."],
  "reset: target 0": [400, "Missing data"],
  "reset: target text": [422, ["invalid_type body.target_id invalid type (number expected)"]],
  "reset: target not a number": [422, ["invalid_type body.target_id invalid type (number expected)"]],
  "reset: target a float": [422, ["invalid_type body.target_id invalid type (integer expected)"]],
  "reset: target unsafe": [422, ["too_big body.target_id out of bounds"]],
  "reset: password a number": [422, ["invalid_type body.new_password invalid type (text expected)"]],
  "reset: password empty": [400, "Missing data"],
  "DELETE /api/admin/users/{} path abc": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "DELETE /api/admin/users/{} path plus": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "DELETE /api/admin/users/{} path float": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "DELETE /api/admin/users/{} path underscore": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "DELETE /api/admin/users/{} path space": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "DELETE /api/admin/users/{} path unsafe": [422, ["too_big path.target_id out of bounds"]],
  "delete: sandbox word abc": [422, ["invalid_type query.delete_sandbox invalid type (boolean expected)"]],
  "delete: sandbox word 1": [404, "User not found"],
  "POST /api/admin/users/{}/suspend path abc": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "POST /api/admin/users/{}/suspend path plus": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "POST /api/admin/users/{}/suspend path float": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "POST /api/admin/users/{}/suspend path underscore": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "POST /api/admin/users/{}/suspend path space": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "POST /api/admin/users/{}/suspend path unsafe": [422, ["too_big path.target_id out of bounds"]],
  "PUT /api/admin/users/4/desktop-targets empty": [422, ["invalid_type body field required"]],
  "PUT /api/admin/users/4/desktop-targets null": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/users/4/desktop-targets list": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/users/4/desktop-targets text": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/users/4/desktop-targets invalid": [400, "Invalid JSON body."],
  "PUT /api/admin/users/4/desktop-targets nan": [400, "Invalid JSON body."],
  "PUT /api/admin/users/4/desktop-targets surrogate": [400, "Invalid JSON body."],
  "PUT /api/admin/users/4/desktop-targets utf16": [400, "Invalid JSON body."],
  "PUT /api/admin/users/4/desktop-targets notUtf8": [400, "Invalid JSON body."],
  "targets: a text": [422, ["invalid_type body.targets invalid type (list expected)"]],
  "targets: a number item": [422, ["invalid_type body.targets.0 invalid type (text expected)"]],
  "targets: empty list": [200, "ok"],
  "PUT /api/admin/users/4/llm-access empty": [422, ["invalid_type body field required"]],
  "PUT /api/admin/users/4/llm-access null": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/users/4/llm-access list": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/users/4/llm-access text": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/users/4/llm-access invalid": [400, "Invalid JSON body."],
  "PUT /api/admin/users/4/llm-access nan": [400, "Invalid JSON body."],
  "PUT /api/admin/users/4/llm-access surrogate": [400, "Invalid JSON body."],
  "PUT /api/admin/users/4/llm-access utf16": [400, "Invalid JSON body."],
  "PUT /api/admin/users/4/llm-access notUtf8": [400, "Invalid JSON body."],
  "llm: keys a text": [422, ["invalid_type body.engine_keys invalid type (list expected)"]],
  "llm: manage a text": [422, ["invalid_type body.can_manage_models invalid type (boolean expected)"]],
  "llm: manage 1": [422, ["invalid_type body.can_manage_models invalid type (boolean expected)"]],
  "llm: keys unknown": [400, "Unknown servers: conn:9"],
  "llm: empty object": [200, "ok"],
  "POST /api/admin/users/4/sandbox-quota empty": [422, ["invalid_type body field required"]],
  "POST /api/admin/users/4/sandbox-quota null": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/users/4/sandbox-quota list": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/users/4/sandbox-quota text": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/users/4/sandbox-quota invalid": [400, "Invalid JSON body."],
  "POST /api/admin/users/4/sandbox-quota nan": [400, "Invalid JSON body."],
  "POST /api/admin/users/4/sandbox-quota surrogate": [400, "Invalid JSON body."],
  "POST /api/admin/users/4/sandbox-quota utf16": [400, "Invalid JSON body."],
  "POST /api/admin/users/4/sandbox-quota notUtf8": [400, "Invalid JSON body."],
  "quota: absent": [422, ["invalid_type body.quota_mb field required"]],
  "quota: null": [422, ["invalid_type body.quota_mb invalid type (number expected)"]],
  "quota: text": [422, ["invalid_type body.quota_mb invalid type (number expected)"]],
  "quota: empty text": [422, ["invalid_type body.quota_mb invalid type (number expected)"]],
  "quota: a float": [422, ["invalid_type body.quota_mb invalid type (integer expected)"]],
  "quota: 1.0": [200, "ok"],
  "quota: true": [422, ["invalid_type body.quota_mb invalid type (number expected)"]],
  "quota: unsafe": [422, ["too_big body.quota_mb out of bounds"]],
  "quota: -5": [400, "quota_mb must be >= 0 or -1 to reset"],
  "quota: -1": [200, "ok"],
  "POST /api/admin/users/4/network-profile empty": [422, ["invalid_type body field required"]],
  "POST /api/admin/users/4/network-profile null": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/users/4/network-profile list": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/users/4/network-profile text": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/users/4/network-profile invalid": [400, "Invalid JSON body."],
  "POST /api/admin/users/4/network-profile nan": [400, "Invalid JSON body."],
  "POST /api/admin/users/4/network-profile surrogate": [400, "Invalid JSON body."],
  "POST /api/admin/users/4/network-profile utf16": [400, "Invalid JSON body."],
  "POST /api/admin/users/4/network-profile notUtf8": [400, "Invalid JSON body."],
  "profile: null": [200, "ok"],
  "profile: a number": [422, ["invalid_type body.profile_id invalid type (text expected)"]],
  "profile: absent": [200, "ok"],
  "POST /api/admin/groups empty": [422, ["invalid_type body field required"]],
  "POST /api/admin/groups null": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/groups list": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/groups text": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/groups invalid": [400, "Invalid JSON body."],
  "POST /api/admin/groups nan": [400, "Invalid JSON body."],
  "POST /api/admin/groups surrogate": [400, "Invalid JSON body."],
  "POST /api/admin/groups utf16": [400, "Invalid JSON body."],
  "POST /api/admin/groups notUtf8": [400, "Invalid JSON body."],
  "group: name a number": [422, ["invalid_type body.name invalid type (text expected)"]],
  "group: name blank": [400, "Name required"],
  "group: description null": [422, ["invalid_type body.description invalid type (text expected)"]],
  "group: description a number": [422, ["invalid_type body.description invalid type (text expected)"]],
  "group: created": [200, "ok"],
  "PUT /api/admin/groups/{} path abc": [422, ["invalid_type path.group_id invalid type (integer expected)"]],
  "PUT /api/admin/groups/{} path plus": [422, ["invalid_type path.group_id invalid type (integer expected)"]],
  "PUT /api/admin/groups/{} path float": [
    422,
    ["invalid_type path.group_id invalid type (integer expected)"],
  ],
  "PUT /api/admin/groups/{} path underscore": [
    422,
    ["invalid_type path.group_id invalid type (integer expected)"],
  ],
  "PUT /api/admin/groups/{} path space": [
    422,
    ["invalid_type path.group_id invalid type (integer expected)"],
  ],
  "PUT /api/admin/groups/{} path unsafe": [422, ["too_big path.group_id out of bounds"]],
  "group update: name absent": [422, ["invalid_type body.name field required"]],
  "PUT /api/admin/users/4/groups empty": [422, ["invalid_type body field required"]],
  "PUT /api/admin/users/4/groups null": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/users/4/groups list": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/users/4/groups text": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/users/4/groups invalid": [400, "Invalid JSON body."],
  "PUT /api/admin/users/4/groups nan": [400, "Invalid JSON body."],
  "PUT /api/admin/users/4/groups surrogate": [400, "Invalid JSON body."],
  "PUT /api/admin/users/4/groups utf16": [400, "Invalid JSON body."],
  "PUT /api/admin/users/4/groups notUtf8": [400, "Invalid JSON body."],
  "member: ids mixed": [
    422,
    [
      "invalid_type body.group_ids.1 invalid type (number expected)",
      "invalid_type body.group_ids.2 invalid type (integer expected)",
      "invalid_type body.group_ids.3 invalid type (number expected)",
    ],
  ],
  "member: ids a text": [422, ["invalid_type body.group_ids invalid type (list expected)"]],
  "member: ids absent": [422, ["invalid_type body.group_ids field required"]],
  "member: ids unsafe": [422, ["too_big body.group_ids.0 out of bounds"]],
  "PUT /api/admin/groups/1/llm-access empty": [422, ["invalid_type body field required"]],
  "PUT /api/admin/groups/1/llm-access null": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/groups/1/llm-access list": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/groups/1/llm-access text": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/groups/1/llm-access invalid": [400, "Invalid JSON body."],
  "PUT /api/admin/groups/1/llm-access nan": [400, "Invalid JSON body."],
  "PUT /api/admin/groups/1/llm-access surrogate": [400, "Invalid JSON body."],
  "PUT /api/admin/groups/1/llm-access utf16": [400, "Invalid JSON body."],
  "PUT /api/admin/groups/1/llm-access notUtf8": [400, "Invalid JSON body."],
  "oauth clients: id absent": [422, ["invalid_type query.client_id field required"]],
  "oauth clients: id empty": [404, "Client not found."],
  "PUT /api/admin/auth/settings empty": [422, ["invalid_type body field required"]],
  "PUT /api/admin/auth/settings null": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/auth/settings list": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/auth/settings text": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/auth/settings invalid": [400, "Invalid JSON body."],
  "PUT /api/admin/auth/settings nan": [400, "Invalid JSON body."],
  "PUT /api/admin/auth/settings surrogate": [400, "Invalid JSON body."],
  "PUT /api/admin/auth/settings utf16": [400, "Invalid JSON body."],
  "PUT /api/admin/auth/settings notUtf8": [400, "Invalid JSON body."],
  "auth settings: url a number": [422, ["invalid_type body.public_url invalid type (text expected)"]],
  "auth settings: unknown key": [422, ["unrecognized_keys body invalid value"]],
  "auth settings: mode unknown": [422, ["invalid_value body.local.mode value not allowed"]],
  "auth settings: nested unknown key": [422, ["unrecognized_keys body.local invalid value"]],
  "POST /api/admin/auth/providers empty": [422, ["invalid_type body field required"]],
  "POST /api/admin/auth/providers null": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/auth/providers list": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/auth/providers text": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/auth/providers invalid": [400, "Invalid JSON body."],
  "POST /api/admin/auth/providers nan": [400, "Invalid JSON body."],
  "POST /api/admin/auth/providers surrogate": [400, "Invalid JSON body."],
  "POST /api/admin/auth/providers utf16": [400, "Invalid JSON body."],
  "POST /api/admin/auth/providers notUtf8": [400, "Invalid JSON body."],
  "provider: type unknown": [400, 'Field "type": oidc.'],
  "provider: own __proto__ key": [400, 'Field "type": oidc.'],
  "PUT /api/admin/auth/providers/sso empty": [422, ["invalid_type body field required"]],
  "PUT /api/admin/auth/providers/sso null": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/auth/providers/sso list": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/auth/providers/sso text": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/auth/providers/sso invalid": [400, "Invalid JSON body."],
  "PUT /api/admin/auth/providers/sso nan": [400, "Invalid JSON body."],
  "PUT /api/admin/auth/providers/sso surrogate": [400, "Invalid JSON body."],
  "PUT /api/admin/auth/providers/sso utf16": [400, "Invalid JSON body."],
  "PUT /api/admin/auth/providers/sso notUtf8": [400, "Invalid JSON body."],
  "provider update: confirmation a text": [400, "Field 'confirm_admin_mapping': true or false expected."],
  "provider update: unknown provider": [404, "Provider not found."],
  "PUT /api/admin/auth/providers/sso/secret empty": [422, ["invalid_type body field required"]],
  "PUT /api/admin/auth/providers/sso/secret null": [
    422,
    ["invalid_type body invalid type (object expected)"],
  ],
  "PUT /api/admin/auth/providers/sso/secret list": [
    422,
    ["invalid_type body invalid type (object expected)"],
  ],
  "PUT /api/admin/auth/providers/sso/secret text": [
    422,
    ["invalid_type body invalid type (object expected)"],
  ],
  "PUT /api/admin/auth/providers/sso/secret invalid": [400, "Invalid JSON body."],
  "PUT /api/admin/auth/providers/sso/secret nan": [400, "Invalid JSON body."],
  "PUT /api/admin/auth/providers/sso/secret surrogate": [400, "Invalid JSON body."],
  "PUT /api/admin/auth/providers/sso/secret utf16": [400, "Invalid JSON body."],
  "PUT /api/admin/auth/providers/sso/secret notUtf8": [400, "Invalid JSON body."],
  "secret: a number": [422, ["invalid_type body.secret invalid type (text expected)"]],
  "secret: an extra key": [422, ["unrecognized_keys body invalid value"]],
  "secret: unknown provider": [404, "Provider not found."],
  "POST /api/admin/auth/providers/test empty": [422, ["invalid_type body field required"]],
  "POST /api/admin/auth/providers/test null": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/auth/providers/test list": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/auth/providers/test text": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/auth/providers/test invalid": [400, "Invalid JSON body."],
  "POST /api/admin/auth/providers/test nan": [400, "Invalid JSON body."],
  "POST /api/admin/auth/providers/test surrogate": [400, "Invalid JSON body."],
  "POST /api/admin/auth/providers/test utf16": [400, "Invalid JSON body."],
  "POST /api/admin/auth/providers/test notUtf8": [400, "Invalid JSON body."],
  "trial: unknown provider": [404, "Provider not found."],
  "trial: body not read": [404, "Provider not found."],
  "POST /api/admin/users/4/identity/detach empty": [422, ["invalid_type body field required"]],
  "POST /api/admin/users/4/identity/detach null": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/users/4/identity/detach list": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/users/4/identity/detach text": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/users/4/identity/detach invalid": [400, "Invalid JSON body."],
  "POST /api/admin/users/4/identity/detach nan": [400, "Invalid JSON body."],
  "POST /api/admin/users/4/identity/detach surrogate": [400, "Invalid JSON body."],
  "POST /api/admin/users/4/identity/detach utf16": [400, "Invalid JSON body."],
  "POST /api/admin/users/4/identity/detach notUtf8": [400, "Invalid JSON body."],
  "detach: password empty": [422, ["too_small body.new_password out of bounds"]],
  "detach: password a number": [422, ["invalid_type body.new_password invalid type (text expected)"]],
  "POST /api/admin/users/{}/identity/detach path abc": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "POST /api/admin/users/{}/identity/detach path plus": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "POST /api/admin/users/{}/identity/detach path float": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "POST /api/admin/users/{}/identity/detach path underscore": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "POST /api/admin/users/{}/identity/detach path space": [
    422,
    ["invalid_type path.target_id invalid type (integer expected)"],
  ],
  "POST /api/admin/users/{}/identity/detach path unsafe": [422, ["too_big path.target_id out of bounds"]],
  "POST /api/admin/auth/providers/sso/prelinks empty": [422, ["invalid_type body field required"]],
  "POST /api/admin/auth/providers/sso/prelinks null": [
    422,
    ["invalid_type body invalid type (object expected)"],
  ],
  "POST /api/admin/auth/providers/sso/prelinks list": [
    422,
    ["invalid_type body invalid type (object expected)"],
  ],
  "POST /api/admin/auth/providers/sso/prelinks text": [
    422,
    ["invalid_type body invalid type (object expected)"],
  ],
  "POST /api/admin/auth/providers/sso/prelinks invalid": [400, "Invalid JSON body."],
  "POST /api/admin/auth/providers/sso/prelinks nan": [400, "Invalid JSON body."],
  "POST /api/admin/auth/providers/sso/prelinks surrogate": [400, "Invalid JSON body."],
  "POST /api/admin/auth/providers/sso/prelinks utf16": [400, "Invalid JSON body."],
  "POST /api/admin/auth/providers/sso/prelinks notUtf8": [400, "Invalid JSON body."],
  "prelink: user id a text": [422, ["invalid_type body.user_id invalid type (number expected)"]],
  "prelink: expected empty": [422, ["too_small body.expected out of bounds"]],
  "prelink: waiver a text": [422, ["invalid_type body.waiver invalid type (boolean expected)"]],
  "DELETE /api/admin/auth/providers/sso/prelinks/{} path abc": [
    422,
    ["invalid_type path.prelink_id invalid type (integer expected)"],
  ],
  "DELETE /api/admin/auth/providers/sso/prelinks/{} path plus": [
    422,
    ["invalid_type path.prelink_id invalid type (integer expected)"],
  ],
  "DELETE /api/admin/auth/providers/sso/prelinks/{} path float": [
    422,
    ["invalid_type path.prelink_id invalid type (integer expected)"],
  ],
  "DELETE /api/admin/auth/providers/sso/prelinks/{} path underscore": [
    422,
    ["invalid_type path.prelink_id invalid type (integer expected)"],
  ],
  "DELETE /api/admin/auth/providers/sso/prelinks/{} path space": [
    422,
    ["invalid_type path.prelink_id invalid type (integer expected)"],
  ],
  "DELETE /api/admin/auth/providers/sso/prelinks/{} path unsafe": [
    422,
    ["too_big path.prelink_id out of bounds"],
  ],
  "POST /api/admin/agents empty": [422, ["invalid_type body field required"]],
  "POST /api/admin/agents null": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/agents list": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/agents text": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/agents invalid": [400, "Invalid JSON body."],
  "POST /api/admin/agents nan": [400, "Invalid JSON body."],
  "POST /api/admin/agents surrogate": [400, "Invalid JSON body."],
  "POST /api/admin/agents utf16": [400, "Invalid JSON body."],
  "POST /api/admin/agents notUtf8": [400, "Invalid JSON body."],
  "agents: absent": [422, ["invalid_type body.agents field required"]],
  "agents: cap a float": [200, "ok"],
  "agents: cap a text": [422, ["invalid_union body.agents.max_tasks_per_turn invalid value"]],
  "agents: unknown type": [422, ["unrecognized_keys body.agents.read_only.defaults invalid value"]],
  "POST /api/admin/database/save empty": [422, ["invalid_type body field required"]],
  "POST /api/admin/database/save null": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/database/save list": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/database/save text": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/database/save invalid": [400, "Invalid JSON body."],
  "POST /api/admin/database/save nan": [400, "Invalid JSON body."],
  "POST /api/admin/database/save surrogate": [400, "Invalid JSON body."],
  "POST /api/admin/database/save utf16": [400, "Invalid JSON body."],
  "POST /api/admin/database/save notUtf8": [400, "Invalid JSON body."],
  "database: backend upper case": [422, ["invalid_value body.backend value not allowed"]],
  "database: host a number": [422, ["invalid_type body.host invalid type (text expected)"]],
  "database: host blank": [400, "Host, database and user required"],
  "database: port null": [200, "ok"],
  "database: port 0": [200, "ok"],
  "database: port empty": [422, ["invalid_type body.port invalid type (number expected)"]],
  "database: port text": [422, ["invalid_type body.port invalid type (number expected)"]],
  "database: port not a number": [422, ["invalid_type body.port invalid type (number expected)"]],
  "database: port a float": [422, ["invalid_type body.port invalid type (integer expected)"]],
  "database: port unsafe": [422, ["too_big body.port out of bounds"]],
  "database: tls empty": [422, ["invalid_value body.tls value not allowed"]],
  "database: tls upper case": [422, ["invalid_value body.tls value not allowed"]],
  "database: tls unknown": [422, ["invalid_value body.tls value not allowed"]],
  "database: backend sqlite": [422, ["invalid_value body.backend value not allowed"]],
  "PUT /api/admin/skins empty": [422, ["invalid_type body field required"]],
  "PUT /api/admin/skins null": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/skins list": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/skins text": [422, ["invalid_type body invalid type (object expected)"]],
  "PUT /api/admin/skins invalid": [400, "Invalid JSON body."],
  "PUT /api/admin/skins nan": [400, "Invalid JSON body."],
  "PUT /api/admin/skins surrogate": [400, "Invalid JSON body."],
  "PUT /api/admin/skins utf16": [400, "Invalid JSON body."],
  "PUT /api/admin/skins notUtf8": [400, "Invalid JSON body."],
  "skins: enabled null": [422, ["invalid_type body.enabled invalid type (object expected)"]],
  "skins: enabled a text": [422, ["invalid_type body.enabled invalid type (object expected)"]],
  "skins: default a number": [422, ["invalid_type body.default invalid type (text expected)"]],
  "skins: empty object": [200, "ok"],
  "POST /api/admin/skins empty": [422, ["invalid_type body field required"]],
  "POST /api/admin/skins null": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/skins list": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/skins text": [422, ["invalid_type body invalid type (object expected)"]],
  "POST /api/admin/skins invalid": [400, "Invalid JSON body."],
  "POST /api/admin/skins nan": [400, "Invalid JSON body."],
  "POST /api/admin/skins surrogate": [400, "Invalid JSON body."],
  "POST /api/admin/skins utf16": [400, "Invalid JSON body."],
  "POST /api/admin/skins notUtf8": [400, "Invalid JSON body."],
  "skin editor: empty object": [
    422,
    [
      "invalid_type body.id field required",
      "invalid_type body.label field required",
      "invalid_type body.swatch field required",
      "invalid_type body.tokens field required",
    ],
  ],
  "skin import: overwrite yes": [422, ["invalid_type body.file field required"]],
  "skin import: overwrite maybe": [
    422,
    ["invalid_type body.file field required", "invalid_type body.overwrite invalid type (boolean expected)"],
  ],
  "skin import: overwrite with spaces": [
    422,
    ["invalid_type body.file field required", "invalid_type body.overwrite invalid type (boolean expected)"],
  ],
  "skin import: overwrite empty": [422, ["invalid_type body.file field required"]],
};

/** The saved database target as the console shows it after each `database:` case that answered 200. */
const SAVED_EXPECTED: Readonly<Record<string, unknown>> = {
  "database: port null": ["postgres", "h", 5432, "off"],
  "database: port 0": ["postgres", "h", 5432, "off"],
};

describe("console account routes: the answer to each body, field and parameter form", () => {
  it("every case answers its recorded status and detail", async () => {
    const outcomes: Record<string, [number, unknown]> = {};
    const saved: Record<string, unknown> = {};
    for (const [name, c] of Object.entries(CASES)) {
      const o = await call(h, h.console, c);
      outcomes[name] = summary(o);
      if (name.startsWith("database: ") && o.status === 200) {
        const s = (o.json as { saved: Record<string, unknown> }).saved;
        saved[name] = [s["backend"], s["host"], s["port"], s["tls"]];
      }
    }
    expect(outcomes).toEqual(EXPECTED);
    expect(saved).toEqual(SAVED_EXPECTED);
  });
});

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
  "POST /api/admin/users/new empty": [400, "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)"],
  "POST /api/admin/users/new null": [500, "Internal Server Error"],
  "POST /api/admin/users/new list": [500, "Internal Server Error"],
  "POST /api/admin/users/new text": [500, "Internal Server Error"],
  "POST /api/admin/users/new invalid": [
    400,
    "Corps JSON invalide : Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
  ],
  "POST /api/admin/users/new nan": [400, "Données invalides"],
  "POST /api/admin/users/new surrogate": [400, "Données invalides"],
  "POST /api/admin/users/new utf16": [400, "Données invalides"],
  "POST /api/admin/users/new notUtf8": [500, "Internal Server Error"],
  "new: username a number": [500, "Internal Server Error"],
  "new: password absent": [400, "Données invalides"],
  "new: username empty": [400, "Données invalides"],
  "new: role a list": [500, "Internal Server Error"],
  "new: role unknown": [200, "ok"],
  "new: role null": [200, "ok"],
  "POST /api/admin/users/{}/role path abc": [
    422,
    ["int_parsing path.target_id Input should be a valid integer, unable to parse string as an integer"],
  ],
  "POST /api/admin/users/{}/role path plus": [200, "ok"],
  "POST /api/admin/users/{}/role path float": [200, "ok"],
  "POST /api/admin/users/{}/role path underscore": [404, "Utilisateur non trouvé"],
  "POST /api/admin/users/{}/role path space": [200, "ok"],
  "POST /api/admin/users/{}/role path unsafe": [400, "Paramètre hors bornes."],
  "role: absent": [200, "ok"],
  "role: a float": [200, "ok"],
  "role: unknown": [200, "ok"],
  "role: an object": [500, "Internal Server Error"],
  "POST /api/admin/reset-password empty": [
    400,
    "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)",
  ],
  "POST /api/admin/reset-password null": [500, "Internal Server Error"],
  "POST /api/admin/reset-password list": [500, "Internal Server Error"],
  "POST /api/admin/reset-password text": [500, "Internal Server Error"],
  "POST /api/admin/reset-password invalid": [
    400,
    "Corps JSON invalide : Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
  ],
  "POST /api/admin/reset-password nan": [400, "Missing data"],
  "POST /api/admin/reset-password surrogate": [400, "Missing data"],
  "POST /api/admin/reset-password utf16": [400, "Missing data"],
  "POST /api/admin/reset-password notUtf8": [500, "Internal Server Error"],
  "reset: target 0": [400, "Missing data"],
  "reset: target text": [200, "ok"],
  "reset: target not a number": [500, "Internal Server Error"],
  "reset: target a float": [200, "ok"],
  "reset: target unsafe": [400, "Paramètre hors bornes."],
  "reset: password a number": [500, "Internal Server Error"],
  "reset: password empty": [400, "Missing data"],
  "DELETE /api/admin/users/{} path abc": [
    422,
    ["int_parsing path.target_id Input should be a valid integer, unable to parse string as an integer"],
  ],
  "DELETE /api/admin/users/{} path plus": [200, "ok"],
  "DELETE /api/admin/users/{} path float": [404, "Utilisateur introuvable"],
  "DELETE /api/admin/users/{} path underscore": [404, "Utilisateur introuvable"],
  "DELETE /api/admin/users/{} path space": [404, "Utilisateur introuvable"],
  "DELETE /api/admin/users/{} path unsafe": [400, "Paramètre hors bornes."],
  "delete: sandbox word abc": [404, "Utilisateur introuvable"],
  "delete: sandbox word 1": [404, "Utilisateur introuvable"],
  "POST /api/admin/users/{}/suspend path abc": [
    422,
    ["int_parsing path.target_id Input should be a valid integer, unable to parse string as an integer"],
  ],
  "POST /api/admin/users/{}/suspend path plus": [404, "Utilisateur introuvable"],
  "POST /api/admin/users/{}/suspend path float": [404, "Utilisateur introuvable"],
  "POST /api/admin/users/{}/suspend path underscore": [404, "Utilisateur introuvable"],
  "POST /api/admin/users/{}/suspend path space": [404, "Utilisateur introuvable"],
  "POST /api/admin/users/{}/suspend path unsafe": [400, "Paramètre hors bornes."],
  "PUT /api/admin/users/4/desktop-targets empty": [400, "Corps JSON attendu"],
  "PUT /api/admin/users/4/desktop-targets null": [400, "targets : liste de noms de machines"],
  "PUT /api/admin/users/4/desktop-targets list": [400, "targets : liste de noms de machines"],
  "PUT /api/admin/users/4/desktop-targets text": [400, "targets : liste de noms de machines"],
  "PUT /api/admin/users/4/desktop-targets invalid": [400, "Corps JSON attendu"],
  "PUT /api/admin/users/4/desktop-targets nan": [400, "targets : liste de noms de machines"],
  "PUT /api/admin/users/4/desktop-targets surrogate": [400, "targets : liste de noms de machines"],
  "PUT /api/admin/users/4/desktop-targets utf16": [400, "targets : liste de noms de machines"],
  "PUT /api/admin/users/4/desktop-targets notUtf8": [400, "Corps JSON attendu"],
  "targets: a text": [400, "targets : liste de noms de machines"],
  "targets: a number item": [400, "targets : liste de noms de machines"],
  "targets: empty list": [200, "ok"],
  "PUT /api/admin/users/4/llm-access empty": [400, "Corps JSON attendu"],
  "PUT /api/admin/users/4/llm-access null": [400, "Corps JSON attendu"],
  "PUT /api/admin/users/4/llm-access list": [400, "Corps JSON attendu"],
  "PUT /api/admin/users/4/llm-access text": [400, "Corps JSON attendu"],
  "PUT /api/admin/users/4/llm-access invalid": [400, "Corps JSON attendu"],
  "PUT /api/admin/users/4/llm-access nan": [200, "ok"],
  "PUT /api/admin/users/4/llm-access surrogate": [200, "ok"],
  "PUT /api/admin/users/4/llm-access utf16": [200, "ok"],
  "PUT /api/admin/users/4/llm-access notUtf8": [400, "Corps JSON attendu"],
  "llm: keys a text": [400, "engine_keys doit être null ou une liste"],
  "llm: manage a text": [400, "can_manage_models doit être null, true ou false"],
  "llm: manage 1": [400, "can_manage_models doit être null, true ou false"],
  "llm: keys unknown": [400, "Serveurs inconnus : conn:9"],
  "llm: empty object": [200, "ok"],
  "POST /api/admin/users/4/sandbox-quota empty": [
    400,
    "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)",
  ],
  "POST /api/admin/users/4/sandbox-quota null": [500, "Internal Server Error"],
  "POST /api/admin/users/4/sandbox-quota list": [500, "Internal Server Error"],
  "POST /api/admin/users/4/sandbox-quota text": [500, "Internal Server Error"],
  "POST /api/admin/users/4/sandbox-quota invalid": [
    400,
    "Corps JSON invalide : Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
  ],
  "POST /api/admin/users/4/sandbox-quota nan": [400, "quota_mb required"],
  "POST /api/admin/users/4/sandbox-quota surrogate": [400, "quota_mb required"],
  "POST /api/admin/users/4/sandbox-quota utf16": [400, "quota_mb required"],
  "POST /api/admin/users/4/sandbox-quota notUtf8": [500, "Internal Server Error"],
  "quota: absent": [400, "quota_mb required"],
  "quota: null": [400, "quota_mb required"],
  "quota: text": [200, "ok"],
  "quota: empty text": [400, "quota_mb doit être un entier (Mo)"],
  "quota: a float": [200, "ok"],
  "quota: 1.0": [200, "ok"],
  "quota: true": [200, "ok"],
  "quota: unsafe": [200, "ok"],
  "quota: -5": [400, "quota_mb must be >= 0 or -1 to reset"],
  "quota: -1": [200, "ok"],
  "POST /api/admin/users/4/network-profile empty": [
    400,
    "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)",
  ],
  "POST /api/admin/users/4/network-profile null": [200, "ok"],
  "POST /api/admin/users/4/network-profile list": [200, "ok"],
  "POST /api/admin/users/4/network-profile text": [200, "ok"],
  "POST /api/admin/users/4/network-profile invalid": [
    400,
    "Corps JSON invalide : Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
  ],
  "POST /api/admin/users/4/network-profile nan": [200, "ok"],
  "POST /api/admin/users/4/network-profile surrogate": [200, "ok"],
  "POST /api/admin/users/4/network-profile utf16": [200, "ok"],
  "POST /api/admin/users/4/network-profile notUtf8": [500, "Internal Server Error"],
  "profile: null": [200, "ok"],
  "profile: a number": [400, "Profil réseau '5' introuvable. Disponibles : ['isolated']"],
  "profile: absent": [200, "ok"],
  "POST /api/admin/groups empty": [400, "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)"],
  "POST /api/admin/groups null": [500, "Internal Server Error"],
  "POST /api/admin/groups list": [500, "Internal Server Error"],
  "POST /api/admin/groups text": [500, "Internal Server Error"],
  "POST /api/admin/groups invalid": [
    400,
    "Corps JSON invalide : Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
  ],
  "POST /api/admin/groups nan": [400, "Nom requis"],
  "POST /api/admin/groups surrogate": [400, "Nom requis"],
  "POST /api/admin/groups utf16": [400, "Nom requis"],
  "POST /api/admin/groups notUtf8": [500, "Internal Server Error"],
  "group: name a number": [500, "Internal Server Error"],
  "group: name blank": [400, "Nom requis"],
  "group: description null": [200, "ok"],
  "group: description a number": [500, "Internal Server Error"],
  "PUT /api/admin/groups/{} path abc": [
    422,
    ["int_parsing path.group_id Input should be a valid integer, unable to parse string as an integer"],
  ],
  "PUT /api/admin/groups/{} path plus": [404, "Groupe introuvable"],
  "PUT /api/admin/groups/{} path float": [404, "Groupe introuvable"],
  "PUT /api/admin/groups/{} path underscore": [404, "Groupe introuvable"],
  "PUT /api/admin/groups/{} path space": [404, "Groupe introuvable"],
  "PUT /api/admin/groups/{} path unsafe": [400, "Paramètre hors bornes."],
  "group update: name absent": [400, "Nom requis"],
  "PUT /api/admin/users/4/groups empty": [
    400,
    "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)",
  ],
  "PUT /api/admin/users/4/groups null": [500, "Internal Server Error"],
  "PUT /api/admin/users/4/groups list": [500, "Internal Server Error"],
  "PUT /api/admin/users/4/groups text": [500, "Internal Server Error"],
  "PUT /api/admin/users/4/groups invalid": [
    400,
    "Corps JSON invalide : Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
  ],
  "PUT /api/admin/users/4/groups nan": [200, "ok"],
  "PUT /api/admin/users/4/groups surrogate": [200, "ok"],
  "PUT /api/admin/users/4/groups utf16": [200, "ok"],
  "PUT /api/admin/users/4/groups notUtf8": [500, "Internal Server Error"],
  "member: ids mixed": [400, "Groupe introuvable : 2, 2"],
  "member: ids a text": [400, "Groupe introuvable : 2"],
  "member: ids absent": [200, "ok"],
  "member: ids unsafe": [400, "Paramètre hors bornes."],
  "PUT /api/admin/groups/1/llm-access empty": [400, "Corps JSON attendu"],
  "PUT /api/admin/groups/1/llm-access null": [400, "Corps JSON attendu"],
  "PUT /api/admin/groups/1/llm-access list": [400, "Corps JSON attendu"],
  "PUT /api/admin/groups/1/llm-access text": [400, "Corps JSON attendu"],
  "PUT /api/admin/groups/1/llm-access invalid": [400, "Corps JSON attendu"],
  "PUT /api/admin/groups/1/llm-access nan": [200, "ok"],
  "PUT /api/admin/groups/1/llm-access surrogate": [200, "ok"],
  "PUT /api/admin/groups/1/llm-access utf16": [200, "ok"],
  "PUT /api/admin/groups/1/llm-access notUtf8": [400, "Corps JSON attendu"],
  "oauth clients: id absent": [422, ["missing query.client_id Field required"]],
  "oauth clients: id empty": [404, "Client introuvable."],
  "PUT /api/admin/auth/settings empty": [
    400,
    "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)",
  ],
  "PUT /api/admin/auth/settings null": [400, "Champ « corps » : objet attendu."],
  "PUT /api/admin/auth/settings list": [400, "Champ « corps » : objet attendu."],
  "PUT /api/admin/auth/settings text": [400, "Champ « corps » : objet attendu."],
  "PUT /api/admin/auth/settings invalid": [
    400,
    "Corps JSON invalide : Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
  ],
  "PUT /api/admin/auth/settings nan": [400, "Champ « corps.a » : champ inconnu."],
  "PUT /api/admin/auth/settings surrogate": [400, "Champ « corps.a » : champ inconnu."],
  "PUT /api/admin/auth/settings utf16": [200, "ok"],
  "PUT /api/admin/auth/settings notUtf8": [500, "Internal Server Error"],
  "auth settings: url a number": [
    400,
    "Champ « public_url » : vide, ou une origine https sans chemin ni identifiants.",
  ],
  "auth settings: unknown key": [400, "Champ « corps.x » : champ inconnu."],
  "auth settings: mode unknown": [400, "Champ « local.mode » : une valeur parmi all, admins."],
  "auth settings: nested unknown key": [400, "Champ « local.x » : champ inconnu."],
  "POST /api/admin/auth/providers empty": [
    400,
    "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)",
  ],
  "POST /api/admin/auth/providers null": [400, "Champ « corps » : objet attendu."],
  "POST /api/admin/auth/providers list": [400, "Champ « corps » : objet attendu."],
  "POST /api/admin/auth/providers text": [400, "Champ « corps » : objet attendu."],
  "POST /api/admin/auth/providers invalid": [
    400,
    "Corps JSON invalide : Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
  ],
  "POST /api/admin/auth/providers nan": [400, "Champ « type » : oidc."],
  "POST /api/admin/auth/providers surrogate": [400, "Champ « type » : oidc."],
  "POST /api/admin/auth/providers utf16": [400, "Champ « type » : oidc."],
  "POST /api/admin/auth/providers notUtf8": [500, "Internal Server Error"],
  "provider: type unknown": [400, "Champ « type » : oidc."],
  "provider: own __proto__ key": [400, "Champ « type » : oidc."],
  "PUT /api/admin/auth/providers/sso empty": [
    400,
    "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)",
  ],
  "PUT /api/admin/auth/providers/sso null": [400, "Champ « corps » : objet attendu."],
  "PUT /api/admin/auth/providers/sso list": [400, "Champ « corps » : objet attendu."],
  "PUT /api/admin/auth/providers/sso text": [400, "Champ « corps » : objet attendu."],
  "PUT /api/admin/auth/providers/sso invalid": [
    400,
    "Corps JSON invalide : Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
  ],
  "PUT /api/admin/auth/providers/sso nan": [400, "Champ « fournisseur.a » : champ inconnu."],
  "PUT /api/admin/auth/providers/sso surrogate": [400, "Champ « fournisseur.a » : champ inconnu."],
  "PUT /api/admin/auth/providers/sso utf16": [200, "ok"],
  "PUT /api/admin/auth/providers/sso notUtf8": [500, "Internal Server Error"],
  "provider update: confirmation a text": [400, "Champ « confirm_admin_mapping » : vrai ou faux attendu."],
  "provider update: unknown provider": [404, "Fournisseur introuvable."],
  "PUT /api/admin/auth/providers/sso/secret empty": [
    400,
    "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)",
  ],
  "PUT /api/admin/auth/providers/sso/secret null": [400, "Champ « secret » : texte attendu."],
  "PUT /api/admin/auth/providers/sso/secret list": [400, "Champ « secret » : texte attendu."],
  "PUT /api/admin/auth/providers/sso/secret text": [400, "Champ « secret » : texte attendu."],
  "PUT /api/admin/auth/providers/sso/secret invalid": [
    400,
    "Corps JSON invalide : Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
  ],
  "PUT /api/admin/auth/providers/sso/secret nan": [400, "Champ « secret » : texte attendu."],
  "PUT /api/admin/auth/providers/sso/secret surrogate": [400, "Champ « secret » : texte attendu."],
  "PUT /api/admin/auth/providers/sso/secret utf16": [400, "Champ « secret » : texte attendu."],
  "PUT /api/admin/auth/providers/sso/secret notUtf8": [500, "Internal Server Error"],
  "secret: a number": [400, "Champ « secret » : texte attendu."],
  "secret: an extra key": [400, "Champ « secret » : texte attendu."],
  "secret: unknown provider": [404, "Fournisseur introuvable."],
  "POST /api/admin/auth/providers/test empty": [
    400,
    "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)",
  ],
  "POST /api/admin/auth/providers/test null": [200, "ok"],
  "POST /api/admin/auth/providers/test list": [200, "ok"],
  "POST /api/admin/auth/providers/test text": [200, "ok"],
  "POST /api/admin/auth/providers/test invalid": [
    400,
    "Corps JSON invalide : Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
  ],
  "POST /api/admin/auth/providers/test nan": [200, "ok"],
  "POST /api/admin/auth/providers/test surrogate": [200, "ok"],
  "POST /api/admin/auth/providers/test utf16": [200, "ok"],
  "POST /api/admin/auth/providers/test notUtf8": [500, "Internal Server Error"],
  "trial: unknown provider": [404, "Fournisseur introuvable."],
  "trial: body not read": [404, "Fournisseur introuvable."],
  "POST /api/admin/users/4/identity/detach empty": [
    400,
    "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)",
  ],
  "POST /api/admin/users/4/identity/detach null": [400, "Requête invalide."],
  "POST /api/admin/users/4/identity/detach list": [400, "Requête invalide."],
  "POST /api/admin/users/4/identity/detach text": [400, "Requête invalide."],
  "POST /api/admin/users/4/identity/detach invalid": [
    400,
    "Corps JSON invalide : Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
  ],
  "POST /api/admin/users/4/identity/detach nan": [400, "Requête invalide."],
  "POST /api/admin/users/4/identity/detach surrogate": [400, "Requête invalide."],
  "POST /api/admin/users/4/identity/detach utf16": [400, "Requête invalide."],
  "POST /api/admin/users/4/identity/detach notUtf8": [500, "Internal Server Error"],
  "detach: password empty": [400, "Requête invalide."],
  "detach: password a number": [400, "Requête invalide."],
  "POST /api/admin/users/{}/identity/detach path abc": [
    422,
    ["int_parsing path.target_id Input should be a valid integer, unable to parse string as an integer"],
  ],
  "POST /api/admin/users/{}/identity/detach path plus": [404, "Utilisateur introuvable"],
  "POST /api/admin/users/{}/identity/detach path float": [404, "Utilisateur introuvable"],
  "POST /api/admin/users/{}/identity/detach path underscore": [404, "Utilisateur introuvable"],
  "POST /api/admin/users/{}/identity/detach path space": [404, "Utilisateur introuvable"],
  "POST /api/admin/users/{}/identity/detach path unsafe": [400, "Paramètre hors bornes."],
  "POST /api/admin/auth/providers/sso/prelinks empty": [
    400,
    "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)",
  ],
  "POST /api/admin/auth/providers/sso/prelinks null": [400, "Requête invalide."],
  "POST /api/admin/auth/providers/sso/prelinks list": [400, "Requête invalide."],
  "POST /api/admin/auth/providers/sso/prelinks text": [400, "Requête invalide."],
  "POST /api/admin/auth/providers/sso/prelinks invalid": [
    400,
    "Corps JSON invalide : Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
  ],
  "POST /api/admin/auth/providers/sso/prelinks nan": [400, "Requête invalide."],
  "POST /api/admin/auth/providers/sso/prelinks surrogate": [400, "Requête invalide."],
  "POST /api/admin/auth/providers/sso/prelinks utf16": [400, "Requête invalide."],
  "POST /api/admin/auth/providers/sso/prelinks notUtf8": [500, "Internal Server Error"],
  "prelink: user id a text": [400, "Requête invalide."],
  "prelink: expected empty": [400, "Requête invalide."],
  "prelink: waiver a text": [400, "Requête invalide."],
  "DELETE /api/admin/auth/providers/sso/prelinks/{} path abc": [
    422,
    ["int_parsing path.prelink_id Input should be a valid integer, unable to parse string as an integer"],
  ],
  "DELETE /api/admin/auth/providers/sso/prelinks/{} path plus": [404, "Rattachement préparé introuvable."],
  "DELETE /api/admin/auth/providers/sso/prelinks/{} path float": [404, "Rattachement préparé introuvable."],
  "DELETE /api/admin/auth/providers/sso/prelinks/{} path underscore": [
    404,
    "Rattachement préparé introuvable.",
  ],
  "DELETE /api/admin/auth/providers/sso/prelinks/{} path space": [404, "Rattachement préparé introuvable."],
  "DELETE /api/admin/auth/providers/sso/prelinks/{} path unsafe": [400, "Paramètre hors bornes."],
  "POST /api/admin/agents empty": [400, "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)"],
  "POST /api/admin/agents null": [400, "Body invalide : besoin de {agents: {...}}"],
  "POST /api/admin/agents list": [400, "Body invalide : besoin de {agents: {...}}"],
  "POST /api/admin/agents text": [400, "Body invalide : besoin de {agents: {...}}"],
  "POST /api/admin/agents invalid": [
    400,
    "Corps JSON invalide : Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
  ],
  "POST /api/admin/agents nan": [400, "Body invalide : besoin de {agents: {...}}"],
  "POST /api/admin/agents surrogate": [400, "Body invalide : besoin de {agents: {...}}"],
  "POST /api/admin/agents utf16": [400, "Body invalide : besoin de {agents: {...}}"],
  "POST /api/admin/agents notUtf8": [500, "Internal Server Error"],
  "agents: absent": [400, "Body invalide : besoin de {agents: {...}}"],
  "agents: cap a float": [400, "agents.max_tasks_per_turn doit être un entier"],
  "agents: cap a text": [400, "agents.max_tasks_per_turn doit être un entier"],
  "agents: unknown type": [400, "agents.read_only.defaults : type inconnu « nope »"],
  "POST /api/admin/database/save empty": [
    400,
    "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)",
  ],
  "POST /api/admin/database/save null": [500, "Internal Server Error"],
  "POST /api/admin/database/save list": [500, "Internal Server Error"],
  "POST /api/admin/database/save text": [500, "Internal Server Error"],
  "POST /api/admin/database/save invalid": [
    400,
    "Corps JSON invalide : Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
  ],
  "POST /api/admin/database/save nan": [400, "Moteur : postgres"],
  "POST /api/admin/database/save surrogate": [400, "Moteur : postgres"],
  "POST /api/admin/database/save utf16": [400, "Moteur : postgres"],
  "POST /api/admin/database/save notUtf8": [500, "Internal Server Error"],
  "database: backend upper case": [200, "ok"],
  "database: host a number": [200, "ok"],
  "database: host blank": [400, "Hôte, base et utilisateur requis"],
  "database: port null": [200, "ok"],
  "database: port 0": [200, "ok"],
  "database: port empty": [200, "ok"],
  "database: port text": [200, "ok"],
  "database: port not a number": [400, "Port invalide"],
  "database: port a float": [200, "ok"],
  "database: port unsafe": [200, "ok"],
  "database: tls empty": [200, "ok"],
  "database: tls upper case": [200, "ok"],
  "database: tls unknown": [400, "TLS : off, require ou verify"],
  "database: backend sqlite": [400, "Moteur : postgres"],
  "PUT /api/admin/skins empty": [400, "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)"],
  "PUT /api/admin/skins null": [400, "Objet JSON attendu."],
  "PUT /api/admin/skins list": [400, "Objet JSON attendu."],
  "PUT /api/admin/skins text": [400, "Objet JSON attendu."],
  "PUT /api/admin/skins invalid": [
    400,
    "Corps JSON invalide : Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
  ],
  "PUT /api/admin/skins nan": [200, "ok"],
  "PUT /api/admin/skins surrogate": [200, "ok"],
  "PUT /api/admin/skins utf16": [200, "ok"],
  "PUT /api/admin/skins notUtf8": [500, "Internal Server Error"],
  "skins: enabled null": [200, "ok"],
  "skins: enabled a text": [400, "enabled : objet {id: booléen} attendu."],
  "skins: default a number": [400, "Skin par défaut inconnu."],
  "skins: empty object": [200, "ok"],
  "POST /api/admin/skins empty": [400, "Corps JSON invalide : Expecting value: line 1 column 1 (char 0)"],
  "POST /api/admin/skins null": [400, "Objet JSON attendu."],
  "POST /api/admin/skins list": [400, "Objet JSON attendu."],
  "POST /api/admin/skins text": [400, "Objet JSON attendu."],
  "POST /api/admin/skins invalid": [
    400,
    "Corps JSON invalide : Expecting property name enclosed in double quotes: line 1 column 2 (char 1)",
  ],
  "POST /api/admin/skins nan": [
    400,
    "Identifiant invalide : 2 à 32 caractères, minuscule en tête, puis minuscules, chiffres, - ou _.",
  ],
  "POST /api/admin/skins surrogate": [
    400,
    "Identifiant invalide : 2 à 32 caractères, minuscule en tête, puis minuscules, chiffres, - ou _.",
  ],
  "POST /api/admin/skins utf16": [
    400,
    "Identifiant invalide : 2 à 32 caractères, minuscule en tête, puis minuscules, chiffres, - ou _.",
  ],
  "POST /api/admin/skins notUtf8": [500, "Internal Server Error"],
  "skin editor: empty object": [
    400,
    "Identifiant invalide : 2 à 32 caractères, minuscule en tête, puis minuscules, chiffres, - ou _.",
  ],
  "skin import: overwrite yes": [422, ["missing body.file Field required"]],
  "skin import: overwrite maybe": [
    422,
    [
      "missing body.file Field required",
      "bool_parsing body.overwrite Input should be a valid boolean, unable to interpret input",
    ],
  ],
  "skin import: overwrite with spaces": [
    422,
    [
      "missing body.file Field required",
      "bool_parsing body.overwrite Input should be a valid boolean, unable to interpret input",
    ],
  ],
  "skin import: overwrite empty": [422, ["missing body.file Field required"]],
};

/** The saved database target as the console shows it after each `database:` case that answered 200. */
const SAVED_EXPECTED: Readonly<Record<string, unknown>> = {
  "database: backend upper case": ["postgres", "h", 5432, "off"],
  "database: host a number": ["postgres", "5", 5432, "off"],
  "database: port null": ["postgres", "h", 5432, "off"],
  "database: port 0": ["postgres", "h", 5432, "off"],
  "database: port empty": ["postgres", "h", 5432, "off"],
  "database: port text": ["postgres", "h", 5433, "off"],
  "database: port a float": ["postgres", "h", 5433, "off"],
  "database: port unsafe": ["postgres", "h", null, "off"],
  "database: tls empty": ["postgres", "h", 5432, "off"],
  "database: tls upper case": ["postgres", "h", 5432, "require"],
};

describe("console account routes: today's answers to each body, field and parameter form", () => {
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

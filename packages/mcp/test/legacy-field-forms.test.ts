// SPDX-License-Identifier: MIT
/** packages/mcp/test/legacy-field-forms.test.ts — the fields written before the vault (personal entry or shared row), one form at a time: the flag that keeps a server unconnected, then what the vault migration takes (`auth`, pairs), finds unreadable, keeps in place (`kept`) or clears. */
import "./environnement";

import { describe, expect, it } from "vitest";

import { drapeauSecret, repriseHeritee } from "../src";
import type { LecteurFernet } from "../src";

const BASE: Record<string, unknown> = {
  id: "s1",
  name: "Srv",
  type: "http",
  url: "https://x.example/mcp",
  auth_mode: "bearer",
};

/** Fernet stand-in: `bad` does not decrypt, `nokey` has no key, anything else decrypts to `clear(<token>)`. */
const lire: LecteurFernet = (t) =>
  t === "bad"
    ? { erreur: "illisible" }
    : t === "nokey"
      ? { erreur: "cle_absente" }
      : { clair: `clear(${t})` };

/** Row builder: keeps each row on its own line. */
const r = (
  label: string,
  fields: Record<string, unknown>,
  expected: string,
): [string, Record<string, unknown>, string] => [label, fields, expected];

/** `flag | auth=… headers=… unreadable=… mode=… keep clear kept=…` (empty parts left out). */
function outcome(fields: Record<string, unknown>): string {
  const e = { ...BASE, ...fields };
  const flag = drapeauSecret(e) ?? "-";
  const reprise = repriseHeritee(e, lire);
  if (reprise === null) return `${flag} | no legacy field`;
  const { valeur: v, illisibles, mode, aReprendre, aVider, gardees } = reprise;
  const parts = [
    `auth=${JSON.stringify(v.auth)}`,
    v.headers.length > 0 ? `headers=${JSON.stringify(v.headers)}` : "",
    v.env.length > 0 ? `env=${JSON.stringify(v.env)}` : "",
    illisibles.length > 0 ? `unreadable=${illisibles.join(",")}` : "",
    mode === null ? "" : `mode=${mode.auth_mode}/${mode.auth_user}`,
    aReprendre ? "keep" : "",
    aVider ? "clear" : "",
    gardees.length > 0 ? `kept=${gardees.join(",")}` : "",
  ];
  return `${flag} | ${parts.filter((p) => p !== "").join(" ")}`;
}

const TABLES: Record<string, [string, Record<string, unknown>, string][]> = {
  auth_enc: [
    r("'v'", { auth_enc: "v", key_scheme: "plain" }, 'not_migrated | auth="v" keep clear'),
    r("''", { auth_enc: "", key_scheme: "plain" }, '- | auth=""'),
    r("null", { auth_enc: null, key_scheme: "plain" }, '- | auth=""'),
    r(
      "5",
      { auth_enc: 5, key_scheme: "plain" },
      'not_migrated | auth="" unreadable=auth clear kept=auth_enc,key_scheme',
    ),
    r(
      "0",
      { auth_enc: 0, key_scheme: "plain" },
      'not_migrated | auth="" unreadable=auth clear kept=auth_enc,key_scheme',
    ),
    r(
      "true",
      { auth_enc: true, key_scheme: "plain" },
      'not_migrated | auth="" unreadable=auth clear kept=auth_enc,key_scheme',
    ),
    r(
      "false",
      { auth_enc: false, key_scheme: "plain" },
      'not_migrated | auth="" unreadable=auth clear kept=auth_enc,key_scheme',
    ),
    r(
      "[]",
      { auth_enc: [], key_scheme: "plain" },
      'not_migrated | auth="" unreadable=auth clear kept=auth_enc,key_scheme',
    ),
    r(
      "['x']",
      { auth_enc: ["x"], key_scheme: "plain" },
      'not_migrated | auth="" unreadable=auth clear kept=auth_enc,key_scheme',
    ),
    r("{}", { auth_enc: {}, key_scheme: "plain" }, '- | auth=""'),
    r("fernet", { auth_enc: "s", key_scheme: "fernet" }, 'not_migrated | auth="clear(s)" keep clear'),
    r(
      "fernet unreadable",
      { auth_enc: "bad", key_scheme: "fernet" },
      'not_migrated | auth="" unreadable=auth clear kept=auth_enc,key_scheme',
    ),
    r(
      "fernet without key",
      { auth_enc: "nokey", key_scheme: "fernet" },
      'not_migrated | auth="" unreadable=auth clear kept=auth_enc,key_scheme',
    ),
    r("'FERNET'", { auth_enc: "s", key_scheme: "FERNET" }, 'not_migrated | auth="s" keep clear'),
    r("scheme 5", { auth_enc: "s", key_scheme: 5 }, 'not_migrated | auth="s" keep clear'),
  ],
  authorization: [
    r(
      "'Bearer x' (bearer mode)",
      { authorization: "Bearer x" },
      'not_migrated | auth="x" mode=bearer/ keep clear',
    ),
    r(
      "' raw ' (raw)",
      { authorization: " raw ", auth_mode: "" },
      'not_migrated | auth="raw" mode=raw/ keep clear',
    ),
    r("'v'", { authorization: "v" }, 'not_migrated | auth="v" mode=raw/ keep clear'),
    r("''", { authorization: "" }, '- | auth=""'),
    r("null", { authorization: null }, '- | auth=""'),
    r("5", { authorization: 5 }, 'not_migrated | auth="" clear'),
    r("0", { authorization: 0 }, 'not_migrated | auth="" clear'),
    r("true", { authorization: true }, 'not_migrated | auth="" clear'),
    r("false", { authorization: false }, 'not_migrated | auth="" clear'),
    r("[]", { authorization: [] }, 'not_migrated | auth="" clear'),
    r("['x']", { authorization: ["x"] }, 'not_migrated | auth="" clear'),
    r("{}", { authorization: {} }, '- | auth=""'),
  ],
  basic_auth: [
    r(
      "{u, p}",
      { basic_auth: { username: "u", password: "p" } },
      'not_migrated | auth="p" mode=basic/u keep clear',
    ),
    r(
      "{u, token}",
      { basic_auth: { username: "u", token: "t" } },
      'not_migrated | auth="t" mode=basic/u keep clear',
    ),
    r(
      "{' u ', ' p '}",
      { basic_auth: { username: " u ", password: " p " } },
      'not_migrated | auth="p" mode=basic/u keep clear',
    ),
    r("{u: 5, p}", { basic_auth: { username: 5, password: "p" } }, 'not_migrated | auth="" clear'),
    r("{u, p: 5}", { basic_auth: { username: "u", password: 5 } }, 'not_migrated | auth="" clear'),
    r(
      "{u, p: ''}",
      { basic_auth: { username: "u", password: "", token: "t" } },
      'not_migrated | auth="t" mode=basic/u keep clear',
    ),
    r("'v'", { basic_auth: "v" }, 'not_migrated | auth="" clear'),
    r("''", { basic_auth: "" }, '- | auth=""'),
    r("null", { basic_auth: null }, '- | auth=""'),
    r("5", { basic_auth: 5 }, 'not_migrated | auth="" clear'),
    r("0", { basic_auth: 0 }, 'not_migrated | auth="" clear'),
    r("true", { basic_auth: true }, 'not_migrated | auth="" clear'),
    r("false", { basic_auth: false }, 'not_migrated | auth="" clear'),
    r("[]", { basic_auth: [] }, 'not_migrated | auth="" clear'),
    r("['x']", { basic_auth: ["x"] }, 'not_migrated | auth="" clear'),
    r("{}", { basic_auth: {} }, '- | auth=""'),
  ],
  headers: [
    r(
      "{X: v}",
      { headers: { "X-A": "v" } },
      'not_migrated | auth="" headers=[{"name":"X-A","value":"v"}] keep clear',
    ),
    r(
      "{X: 5}",
      { headers: { "X-A": 5 } },
      'not_migrated | auth="" headers=[{"name":"X-A","value":""}] keep clear',
    ),
    r(
      "{X: null}",
      { headers: { "X-A": null } },
      'not_migrated | auth="" headers=[{"name":"X-A","value":""}] keep clear',
    ),
    r("[{X, v}]", { headers: [{ name: "X-A", value: "v" }] }, 'not_migrated | auth="" clear'),
    r("'v'", { headers: "v" }, 'not_migrated | auth="" clear'),
    r("''", { headers: "" }, '- | auth=""'),
    r("null", { headers: null }, '- | auth=""'),
    r("5", { headers: 5 }, 'not_migrated | auth="" clear'),
    r("0", { headers: 0 }, 'not_migrated | auth="" clear'),
    r("true", { headers: true }, 'not_migrated | auth="" clear'),
    r("false", { headers: false }, 'not_migrated | auth="" clear'),
    r("[]", { headers: [] }, 'not_migrated | auth="" clear'),
    r("['x']", { headers: ["x"] }, 'not_migrated | auth="" clear'),
    r("{}", { headers: {} }, '- | auth=""'),
  ],
  headers_enc: [
    r(
      "JSON list",
      { headers_enc: '[{"name": "X-A", "value": "v"}]', extra_scheme: "plain" },
      'not_migrated | auth="" headers=[{"name":"X-A","value":"v"}] keep clear',
    ),
    r(
      "JSON object",
      { headers_enc: '{"X-A": "v"}', extra_scheme: "plain" },
      'not_migrated | auth="" unreadable=headers clear kept=headers_enc,extra_scheme',
    ),
    r(
      "not JSON",
      { headers_enc: "pas du json", extra_scheme: "plain" },
      'not_migrated | auth="" unreadable=headers clear kept=headers_enc,extra_scheme',
    ),
    r(
      "odd items",
      {
        headers_enc: '[{"name": 5, "value": 6}, "x", {"name": "X-B"}, {"name": "X-C", "value": null}]',
        extra_scheme: "plain",
      },
      'not_migrated | auth="" headers=[{"name":"X-B","value":""},{"name":"X-C","value":""}] keep clear',
    ),
    r(
      "'v'",
      { headers_enc: "v", extra_scheme: "plain" },
      'not_migrated | auth="" unreadable=headers clear kept=headers_enc,extra_scheme',
    ),
    r("''", { headers_enc: "", extra_scheme: "plain" }, '- | auth=""'),
    r("null", { headers_enc: null, extra_scheme: "plain" }, '- | auth=""'),
    r(
      "5",
      { headers_enc: 5, extra_scheme: "plain" },
      'not_migrated | auth="" unreadable=headers clear kept=headers_enc,extra_scheme',
    ),
    r(
      "0",
      { headers_enc: 0, extra_scheme: "plain" },
      'not_migrated | auth="" unreadable=headers clear kept=headers_enc,extra_scheme',
    ),
    r(
      "true",
      { headers_enc: true, extra_scheme: "plain" },
      'not_migrated | auth="" unreadable=headers clear kept=headers_enc,extra_scheme',
    ),
    r(
      "false",
      { headers_enc: false, extra_scheme: "plain" },
      'not_migrated | auth="" unreadable=headers clear kept=headers_enc,extra_scheme',
    ),
    r(
      "[]",
      { headers_enc: [], extra_scheme: "plain" },
      'not_migrated | auth="" unreadable=headers clear kept=headers_enc,extra_scheme',
    ),
    r(
      "['x']",
      { headers_enc: ["x"], extra_scheme: "plain" },
      'not_migrated | auth="" unreadable=headers clear kept=headers_enc,extra_scheme',
    ),
    r("{}", { headers_enc: {}, extra_scheme: "plain" }, '- | auth=""'),
  ],
  auth_secret: [
    r("'v'", { auth_secret: "v" }, 'not_migrated | auth="" clear'),
    r("''", { auth_secret: "" }, '- | auth=""'),
    r("null", { auth_secret: null }, '- | auth=""'),
    r("5", { auth_secret: 5 }, 'not_migrated | auth="" clear'),
    r("0", { auth_secret: 0 }, 'not_migrated | auth="" clear'),
    r("true", { auth_secret: true }, 'not_migrated | auth="" clear'),
    r("false", { auth_secret: false }, 'not_migrated | auth="" clear'),
    r("[]", { auth_secret: [] }, 'not_migrated | auth="" clear'),
    r("['x']", { auth_secret: ["x"] }, 'not_migrated | auth="" clear'),
    r("{}", { auth_secret: {} }, '- | auth=""'),
  ],
  secret_error: [
    r("'not_migrated'", { secret_error: "not_migrated" }, "not_migrated | no legacy field"),
    r("'undecryptable'", { secret_error: "undecryptable" }, "undecryptable | no legacy field"),
    r("'v'", { secret_error: "v" }, "undecryptable | no legacy field"),
    r("''", { secret_error: "" }, "- | no legacy field"),
    r("null", { secret_error: null }, "- | no legacy field"),
    r("5", { secret_error: 5 }, "undecryptable | no legacy field"),
    r("0", { secret_error: 0 }, "undecryptable | no legacy field"),
    r("true", { secret_error: true }, "undecryptable | no legacy field"),
    r("false", { secret_error: false }, "undecryptable | no legacy field"),
    r("[]", { secret_error: [] }, "undecryptable | no legacy field"),
    r("['x']", { secret_error: ["x"] }, "undecryptable | no legacy field"),
    r("{}", { secret_error: {} }, "- | no legacy field"),
  ],
};

describe("fields written before the vault: one form at a time", () => {
  for (const [field, rows] of Object.entries(TABLES))
    it(field, () => {
      for (const [label, fields, expected] of rows)
        expect(outcome(fields), `${field} ${label}`).toBe(expected);
    });
});

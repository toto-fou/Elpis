// SPDX-License-Identifier: MIT
/** packages/security/test/identity-reading-pins.test.ts — how a verified identity payload, a call `_meta` and the registry lookups read each field: form → outcome. */
import { afterEach, describe, expect, it } from "vitest";

import {
  avecIdentite,
  creerIdentite,
  forgetAll,
  fromMeta,
  remember,
  resolveForcedNetworkProfileId,
  resolveNetworkProfileId,
  resolveUser,
  resolveUsername,
  verify,
} from "../src/identite";
import { envelope, KEY, NOW } from "./pin-identity-cases";
import { EXPECTED } from "./identity-reading-pins.expected";

/** A complete payload as the signer writes it, in the signer's field order (JSON text per field). */
const BASE_FIELDS: readonly (readonly [string, string])[] = [
  ["user_id", "7"],
  ["username", '"hugo"'],
  ["roles", '["admin"]'],
  ["network_profile_id", '"lan"'],
  ["chat_id", '"c-1"'],
  ["is_admin", "false"],
];

const INT_FORMS = [
  "7",
  "7.9",
  "7.0",
  '"7"',
  '" 7 "',
  '"1_0"',
  '"\\u0661\\u0662"',
  '"7.0"',
  "true",
  "false",
  "null",
  "ABSENT",
  "0",
  "-1",
  "1e999",
  "1152921504606846976",
  "[7]",
  '{"a":1}',
  '"abc"',
  '""',
];
const TEXT_FORMS = ['"lan"', '" lan "', '""', "0", "12", "true", "null", "ABSENT", '["a"]', '{"a":1}'];
const FIELD_FORMS: Record<string, readonly string[]> = {
  user_id: INT_FORMS,
  username: ['"hugo"', '" hugo "', '""', '"   "', "5", "true", "null", "ABSENT", '["a"]', '{"a":1}'],
  roles: ["ABSENT", "null", "[]", '["a","b"]', '"ab"', "[1,null]", '{"a":1}', "5", '[["x"]]'],
  network_profile_id: TEXT_FORMS,
  chat_id: TEXT_FORMS,
  is_admin: ["true", "false", "1", "0", "2", '"1"', '"true"', "null", "ABSENT", "1.0", "[1]", "-1"],
  forced_network_profile_id: ["ABSENT", "null", '""', '"lan"', '" lan "', "0", "7", "[]", '["lan"]', "true"],
  subagent: [
    "ABSENT",
    "null",
    '{"type":"explore","id":"c1","browser_session":"user"}',
    '{"type":"x y"}',
    '"str"',
    "[1]",
    '{"id":5}',
    '{"browser_session":"USER"}',
    "{}",
  ],
};

/** Payload text with one field replaced by the given JSON text (`ABSENT` removes it). */
function payload(field: string, form: string): string {
  const fields = BASE_FIELDS.filter(([k]) => k !== field).map(([k, v]) => [k, v] as const);
  const at = BASE_FIELDS.findIndex(([k]) => k === field);
  if (form !== "ABSENT") fields.splice(at < 0 ? fields.length : at, 0, [field, form]);
  return `{"ts":${NOW},"typ":"identite",${fields.map(([k, v]) => `"${k}":${v}`).join(",")}}`;
}

type Reading = Record<string, unknown>;

/** Outcome of reading `field`: the value it takes in the result, `refused`, or the name of the error thrown. */
function outcome(read: () => Reading | null, field: string): string {
  try {
    const r = read();
    if (r === null) return "refused";
    return JSON.stringify(r[field] === undefined ? null : r[field]);
  } catch (e) {
    return `throws ${e instanceof Error ? e.name : "?"}`;
  }
}

function table(
  read: (field: string, form: string) => Reading | null,
): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [field, forms] of Object.entries(FIELD_FORMS))
    out[field] = Object.fromEntries(forms.map((f) => [f, outcome(() => read(field, f), field)]));
  return out;
}

const viaEnvelope = (field: string, form: string): Reading | null =>
  verify(envelope(payload(field, form)), KEY, { now: NOW });
/** Fields `fromMeta` reads; roles, administrator flag and forced profile are never taken from a `_meta`. */
const META_FIELDS = ["user_id", "username", "network_profile_id", "chat_id", "subagent"];
const viaMeta = (field: string, form: string): Reading | null => {
  const meta: Record<string, unknown> = JSON.parse(payload(field, form)) as Record<string, unknown>;
  return fromMeta(meta);
};

afterEach(() => forgetAll());

describe("verified identity payload: field form → outcome", () => {
  const got = table(viaEnvelope);
  for (const field of Object.keys(FIELD_FORMS))
    it(`${field}`, () => expect(got[field]).toEqual(EXPECTED.envelope[field]));
  it("a complete payload is read as written", () => {
    expect(viaEnvelope("is_admin", "false")).toEqual({
      user_id: 7,
      username: "hugo",
      roles: ["admin"],
      network_profile_id: "lan",
      chat_id: "c-1",
      is_admin: false,
      forced_network_profile_id: null,
    });
  });
});

describe("call `_meta`: field form → outcome", () => {
  const got = table(viaMeta);
  for (const field of META_FIELDS) it(`${field}`, () => expect(got[field]).toEqual(EXPECTED.meta[field]));
});

describe("registry lookups: argument form → outcome", () => {
  const ID_ARGS: readonly unknown[] = [
    7,
    "7",
    7.9,
    true,
    null,
    undefined,
    "abc",
    Number.NaN,
    1e300,
    " 7 ",
    "٧",
  ];
  const NAME_ARGS: readonly unknown[] = ["hugo", " hugo ", 5, null, undefined, "", ["hugo"], "nobody"];
  const run = (fn: (a: unknown) => unknown, a: unknown): string => {
    try {
      return JSON.stringify(fn(a) ?? null);
    } catch (e) {
      return `throws ${e instanceof Error ? e.name : "?"}`;
    }
  };
  const label = (a: unknown): string =>
    a === undefined ? "undefined" : Number.isNaN(a) ? "NaN" : JSON.stringify(a);
  it("by id and by name", () => {
    remember(
      creerIdentite({
        user_id: 7,
        username: "hugo",
        network_profile_id: "lan",
        forced_network_profile_id: "",
      }),
    );
    const byId = (fn: (a: unknown) => unknown): Record<string, string> =>
      Object.fromEntries(ID_ARGS.map((a) => [label(a), run(fn, a)]));
    expect({
      username: byId((a) => resolveUsername(a)),
      network: byId((a) => resolveNetworkProfileId(a)),
      forced: byId((a) => resolveForcedNetworkProfileId(a)),
      user: Object.fromEntries(NAME_ARGS.map((a) => [label(a), run((x) => resolveUser(x)?.user_id, a)])),
    }).toEqual(EXPECTED.registry);
  });
  it("the current identity answers before the registry", () => {
    forgetAll();
    avecIdentite(creerIdentite({ user_id: 9, username: "zed" }), () => {
      expect(resolveUsername(9)).toBe("zed");
      expect(resolveUser("zed")?.user_id).toBe(9);
    });
  });
});

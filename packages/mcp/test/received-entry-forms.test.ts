// SPDX-License-Identifier: MIT
/** packages/mcp/test/received-entry-forms.test.ts — a personal MCP server as a client sends it, one field at a time: whether the save refuses the entry before the merge, otherwise what the merge writes (the field, the secret value). */
import "./environnement";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { brancherGardeUrl, receivedEntryProblem } from "../src";
import { mergePersonalMcp } from "./personal-aides";

const ABSENT = Symbol("absent");
const BASE: Record<string, unknown> = {
  id: "r1",
  name: "Srv",
  type: "http",
  url: "https://x.example/mcp",
  auth_mode: "bearer",
  auth_user: "",
  auth_secret: "tok",
};

/** Row builder: keeps each row on its own line. */
const r = (label: string, value: unknown, expected: Record<string, unknown>): [string, unknown, unknown] => [
  label,
  value,
  expected,
];

beforeAll(() => brancherGardeUrl(async () => null));
afterAll(() => brancherGardeUrl(null));

/** The field the table varies, as the merged entry or its secret value shows it. */
function projection(field: string, entry: Record<string, unknown>, auth: string, headers: unknown): unknown {
  if (field === "auth_mode") return { auth_mode: entry["auth_mode"], auth };
  if (field === "auth_secret") return { auth };
  if (field === "headers") return { headers };
  if (field === "auth_user(header)")
    return { auth_mode: entry["auth_mode"], auth_user: entry["auth_user"], auth };
  return { [field]: Object.hasOwn(entry, field) ? entry[field] : "(absent)" };
}

/** What a settings save does with the entry: refused (400 naming the field) before the merge, otherwise the merged field. */
async function outcome(field: string, value: unknown): Promise<unknown> {
  const key = field === "auth_user(header)" ? "auth_user" : field;
  const entry: Record<string, unknown> = {
    ...BASE,
    ...(field === "auth_user(header)" ? { auth_mode: "header" } : {}),
  };
  if (value === ABSENT) delete entry[key];
  else entry[key] = value;
  const problem = receivedEntryProblem(entry);
  if (problem !== null) return { refused: problem };
  try {
    const [merged] = await mergePersonalMcp([], [entry], { confiance: true });
    if (merged === undefined || merged.valeur === null) return { merged: "nothing" };
    return projection(field, merged.entree, merged.valeur.auth, merged.valeur.headers);
  } catch (e) {
    return { thrown: `${(e as Error).name}: ${(e as Error).message}` };
  }
}

const TABLES: { field: string; rows: [string, unknown, unknown][] }[] = [
  {
    field: "name",
    rows: [
      r("'t'", "t", { name: "t" }),
      r("''", "", { name: "" }),
      r("absent", ABSENT, { name: "" }),
      r("null", null, { name: "" }),
      r("5", 5, { refused: "name" }),
      r("true", true, { refused: "name" }),
      r("['a']", ["a"], { refused: "name" }),
      r("{a:1}", { a: 1 }, { refused: "name" }),
    ],
  },
  {
    field: "type",
    rows: [
      r("'HTTP'", "HTTP", { type: "http" }),
      r("' sse '", " sse ", { type: "sse" }),
      r("'t'", "t", { type: "sse" }),
      r("''", "", { type: "sse" }),
      r("absent", ABSENT, { type: "sse" }),
      r("null", null, { type: "sse" }),
      r("5", 5, { refused: "type" }),
      r("true", true, { refused: "type" }),
      r("['a']", ["a"], { refused: "type" }),
      r("{a:1}", { a: 1 }, { refused: "type" }),
    ],
  },
  {
    field: "url",
    rows: [
      r("'t'", "t", { url: "t" }),
      r("''", "", { url: "" }),
      r("absent", ABSENT, { url: "(absent)" }),
      r("null", null, { url: "" }),
      r("5", 5, { refused: "url" }),
      r("true", true, { refused: "url" }),
      r("['a']", ["a"], { refused: "url" }),
      r("{a:1}", { a: 1 }, { refused: "url" }),
    ],
  },
  {
    field: "command",
    rows: [
      r("'t'", "t", { command: "t" }),
      r("''", "", { command: "" }),
      r("absent", ABSENT, { command: "(absent)" }),
      r("null", null, { command: "" }),
      r("5", 5, { refused: "command" }),
      r("true", true, { refused: "command" }),
      r("['a']", ["a"], { refused: "command" }),
      r("{a:1}", { a: 1 }, { refused: "command" }),
    ],
  },
  {
    field: "auth_mode",
    rows: [
      r("'Bearer'", "Bearer", { auth_mode: "bearer", auth: "tok" }),
      r("'magique'", "magique", { auth_mode: "", auth: "" }),
      r("'t'", "t", { auth_mode: "", auth: "" }),
      r("''", "", { auth_mode: "", auth: "" }),
      r("absent", ABSENT, { auth_mode: "", auth: "" }),
      r("null", null, { auth_mode: "", auth: "" }),
      r("5", 5, { refused: "auth_mode" }),
      r("true", true, { refused: "auth_mode" }),
      r("['a']", ["a"], { refused: "auth_mode" }),
      r("{a:1}", { a: 1 }, { refused: "auth_mode" }),
    ],
  },
  {
    field: "auth_secret",
    rows: [
      r("'t'", "t", { auth: "t" }),
      r("''", "", { auth: "" }),
      r("absent", ABSENT, { auth: "" }),
      r("null", null, { auth: "" }),
      r("5", 5, { refused: "auth_secret" }),
      r("true", true, { refused: "auth_secret" }),
      r("['a']", ["a"], { refused: "auth_secret" }),
      r("{a:1}", { a: 1 }, { refused: "auth_secret" }),
    ],
  },
  {
    field: "headers",
    rows: [
      r("[{X,v}]", [{ name: "X-A", value: "v" }], { headers: [{ name: "X-A", value: "v" }] }),
      r("[]", [], { headers: [] }),
      r("absent", ABSENT, { headers: [] }),
      r("null", null, { headers: [] }),
      r("'texte'", "texte", { refused: "headers" }),
      r("{}", {}, { refused: "headers" }),
      r("{a:1}", { a: 1 }, { refused: "headers" }),
      r("5", 5, { refused: "headers" }),
      r("true", true, { refused: "headers" }),
      r("[5]", [5], { refused: "headers" }),
      r("name 5", [{ name: 5, value: "v" }], { refused: "headers" }),
      r("value 5", [{ name: "X-A", value: 5 }], { refused: "headers" }),
      r("value true", [{ name: "X-A", value: true }], { refused: "headers" }),
      r("value null", [{ name: "X-A", value: null }], { headers: [{ name: "X-A", value: "" }] }),
      r("no name", [{ value: "v" }], { headers: [] }),
    ],
  },
  {
    field: "auth_user(header)",
    rows: [
      r("'t'", "t", { auth_mode: "header", auth_user: "t", auth: "tok" }),
      r("''", "", { auth_mode: "header", auth_user: "X-API-Key", auth: "tok" }),
      r("absent", ABSENT, { auth_mode: "header", auth_user: "X-API-Key", auth: "tok" }),
      r("null", null, { auth_mode: "header", auth_user: "X-API-Key", auth: "tok" }),
      r("5", 5, { refused: "auth_user" }),
      r("true", true, { refused: "auth_user" }),
      r("['a']", ["a"], { refused: "auth_user" }),
      r("{a:1}", { a: 1 }, { refused: "auth_user" }),
    ],
  },
];

describe("received personal server: one field at a time", () => {
  for (const t of TABLES)
    it(t.field, async () => {
      for (const [label, value, expected] of t.rows)
        expect(await outcome(t.field, value), `${t.field} ${label}`).toEqual(expected);
    });
});

describe("the merge alone (a drafted server does not go through the settings check)", () => {
  it("reads a field that is not text as the empty text", async () => {
    const [named] = await mergePersonalMcp([], [{ ...BASE, name: 5, auth_secret: 5 }], { confiance: true });
    expect(named?.entree).toMatchObject({ name: "", auth_mode: "bearer" });
    expect(named?.valeur?.auth).toBe("");
    const [header] = await mergePersonalMcp([], [{ ...BASE, auth_mode: "header", auth_user: 5 }], {
      confiance: true,
    });
    expect(header?.entree).toMatchObject({ auth_mode: "header", auth_user: "X-API-Key" });
  });
});

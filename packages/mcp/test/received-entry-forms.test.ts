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
      r("5", 5, { name: "5" }),
      r("true", true, { name: "True" }),
      r("['a']", ["a"], { name: "['a']" }),
      r("{a:1}", { a: 1 }, { name: "{'a': 1}" }),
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
      r("5", 5, { type: "sse" }),
      r("true", true, { type: "sse" }),
      r("['a']", ["a"], { type: "sse" }),
      r("{a:1}", { a: 1 }, { type: "sse" }),
    ],
  },
  {
    field: "url",
    rows: [
      r("'t'", "t", { url: "t" }),
      r("''", "", { url: "" }),
      r("absent", ABSENT, { url: "(absent)" }),
      r("null", null, { url: "" }),
      r("5", 5, { url: "5" }),
      r("true", true, { url: "True" }),
      r("['a']", ["a"], { url: "['a']" }),
      r("{a:1}", { a: 1 }, { url: "{'a': 1}" }),
    ],
  },
  {
    field: "command",
    rows: [
      r("'t'", "t", { command: "t" }),
      r("''", "", { command: "" }),
      r("absent", ABSENT, { command: "(absent)" }),
      r("null", null, { command: "" }),
      r("5", 5, { command: "5" }),
      r("true", true, { command: "True" }),
      r("['a']", ["a"], { command: "['a']" }),
      r("{a:1}", { a: 1 }, { command: "{'a': 1}" }),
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
      r("5", 5, { auth_mode: "", auth: "" }),
      r("true", true, { auth_mode: "", auth: "" }),
      r("['a']", ["a"], { auth_mode: "", auth: "" }),
      r("{a:1}", { a: 1 }, { auth_mode: "", auth: "" }),
    ],
  },
  {
    field: "auth_secret",
    rows: [
      r("'t'", "t", { auth: "t" }),
      r("''", "", { auth: "" }),
      r("absent", ABSENT, { auth: "" }),
      r("null", null, { auth: "" }),
      r("5", 5, { auth: "5" }),
      r("true", true, { auth: "True" }),
      r("['a']", ["a"], { auth: "['a']" }),
      r("{a:1}", { a: 1 }, { auth: "{'a': 1}" }),
    ],
  },
  {
    field: "headers",
    rows: [
      r("[{X,v}]", [{ name: "X-A", value: "v" }], { headers: [{ name: "X-A", value: "v" }] }),
      r("[]", [], { headers: [] }),
      r("absent", ABSENT, { headers: [] }),
      r("null", null, { headers: [] }),
      r("'texte'", "texte", { headers: [] }),
      r("{}", {}, { headers: [] }),
      r("{a:1}", { a: 1 }, { thrown: "KeyError: slice(None, 80, None)" }),
      r("5", 5, { thrown: "Error: a list of pairs is expected, got number" }),
      r("true", true, { thrown: "Error: a list of pairs is expected, got boolean" }),
      r("[5]", [5], { headers: [] }),
      r("name 5", [{ name: 5, value: "v" }], { headers: [{ name: "5", value: "v" }] }),
      r("value 5", [{ name: "X-A", value: 5 }], { headers: [{ name: "X-A", value: "5" }] }),
      r("value true", [{ name: "X-A", value: true }], { headers: [{ name: "X-A", value: "True" }] }),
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
      r("5", 5, { auth_mode: "header", auth_user: "5", auth: "tok" }),
      r("true", true, { auth_mode: "header", auth_user: "True", auth: "tok" }),
      r("['a']", ["a"], { auth_mode: "", auth_user: "", auth: "" }),
      r("{a:1}", { a: 1 }, { auth_mode: "", auth_user: "", auth: "" }),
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

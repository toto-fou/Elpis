// SPDX-License-Identifier: MIT
/** packages/mcp/test/manifest-entry-forms.test.ts — how `normalizeEntry` reads every field of a manifest entry, form by form. */
import "./environnement";

import { describe, expect, it } from "vitest";

import { normalizeEntry } from "../src";
import { capturerJournal } from "./aides";

type Dict = Record<string, unknown>;

capturerJournal();

const ABSENT = Symbol("absent");

/** Row builder: keeps each `label, input, outcome` triple on its own line. */
const r = <T extends unknown[]>(...row: T): T => row;

interface EntryTable {
  title: string;
  base: Dict;
  /** Where the form goes: a top-level key, a key of `x-elpis` (next to `extra`), or the whole `x-elpis`. */
  where: { top?: string; xe?: string; extra?: Dict; xeWhole?: boolean };
  /** Fields of the parsed entry the outcome reports (one field: its value; several: a list). */
  fields: string[];
  rows: [string, unknown, unknown][];
}

function place(t: EntryTable, form: unknown): Dict {
  const w = t.where;
  if (w.top !== undefined) return form === ABSENT ? { ...t.base } : { ...t.base, [w.top]: form };
  if (w.xeWhole) return { ...t.base, "x-elpis": form === ABSENT ? {} : form };
  const key = w.xe ?? "";
  return { ...t.base, "x-elpis": form === ABSENT ? { ...w.extra } : { ...w.extra, [key]: form } };
}

/** `{ value }` (or `{ refused }` for a skipped entry, `{ thrown }` when the read raises) plus the warnings, when there are some. */
function read(raw: unknown, fields: string[], asObject = false): Dict {
  const warnings: string[] = [];
  let out: Dict;
  try {
    const e = normalizeEntry("n", raw, warnings) as unknown as Dict | null;
    if (e === null) out = { refused: true };
    else if (asObject) out = { value: Object.fromEntries(fields.map((f) => [f, e[f]])) };
    else out = { value: fields.length === 1 ? e[fields[0] ?? ""] : fields.map((f) => e[f]) };
  } catch (err) {
    out = { thrown: err instanceof Error ? `${err.name}: ${err.message}` : String(err) };
  }
  if (warnings.length > 0) out["w"] = warnings;
  return out;
}

export const ENTRY_TABLES: EntryTable[] = [
  {
    title: "url",
    base: { type: "http" },
    where: { top: "url" },
    fields: ["url"],
    rows: [
      r("text", "http://h/mcp", { value: "http://h/mcp" }),
      r("padded", " http://h/mcp ", { value: "http://h/mcp" }),
      r("empty", "", { refused: true, w: ["n : serveur réseau sans url — ignoré"] }),
      r("null", null, { refused: true, w: ["n : serveur réseau sans url — ignoré"] }),
      r("absent", ABSENT, { refused: true, w: ["n : serveur réseau sans url — ignoré"] }),
      r("integer", 5, {
        refused: true,
        w: ["n : entry skipped — n/url : Invalid input: expected string, received number"],
      }),
      r("true", true, {
        refused: true,
        w: ["n : entry skipped — n/url : Invalid input: expected string, received boolean"],
      }),
      r("list", ["a", 1], {
        refused: true,
        w: ["n : entry skipped — n/url : Invalid input: expected string, received array"],
      }),
      r(
        "object",
        { a: 1 },
        { refused: true, w: ["n : entry skipped — n/url : Invalid input: expected string, received object"] },
      ),
    ],
  },
  {
    title: "command",
    base: { type: "stdio" },
    where: { top: "command" },
    fields: ["command"],
    rows: [
      r("text", "value", { value: "value" }),
      r("padded", "  value  ", { value: "value" }),
      r("empty", "", { refused: true, w: ["n : serveur stdio sans command — ignoré"] }),
      r("null", null, { refused: true, w: ["n : serveur stdio sans command — ignoré"] }),
      r("absent", ABSENT, { refused: true, w: ["n : serveur stdio sans command — ignoré"] }),
      r("integer", 5, {
        refused: true,
        w: ["n : entry skipped — n/command : Invalid input: expected string, received number"],
      }),
      r("true", true, {
        refused: true,
        w: ["n : entry skipped — n/command : Invalid input: expected string, received boolean"],
      }),
      r("list", ["a", 1], {
        refused: true,
        w: ["n : entry skipped — n/command : Invalid input: expected string, received array"],
      }),
      r(
        "object",
        { a: 1 },
        {
          refused: true,
          w: ["n : entry skipped — n/command : Invalid input: expected string, received object"],
        },
      ),
    ],
  },
  {
    title: "description",
    base: { url: "http://h/mcp" },
    where: { top: "description" },
    fields: ["description"],
    rows: [
      r("padded", "  value  ", { value: "value" }),
      r("absent", ABSENT, { value: "" }),
      r("integer", 5, {
        value: "",
        w: ["n/description : ignored (Invalid input: expected string, received number)"],
      }),
      r("list", ["a", 1], {
        value: "",
        w: ["n/description : ignored (Invalid input: expected string, received array)"],
      }),
    ],
  },
  {
    title: "args",
    base: { command: "c" },
    where: { top: "args" },
    fields: ["args"],
    rows: [
      r("texts", ["a", "b"], { value: ["a", "b"] }),
      r("integers", ["--port", 8080], { value: ["--port", "8080"] }),
      r("float", ["a", 1.5], { value: ["a", "1.5"], w: ["n/args/1 : decimal number read as its text"] }),
      r("whole float", ["a", 2], { value: ["a", "2"] }),
      r("tiny float", ["a", 0.00001], {
        value: ["a", "0.00001"],
        w: ["n/args/1 : decimal number read as its text"],
      }),
      r("large float", ["a", 1e21], {
        value: ["a", "1e+21"],
        w: ["n/args/1 : decimal number read as its text"],
      }),
      r("negative zero", ["a", -0], { value: ["a", "0"] }),
      r("NaN", ["a", Number.NaN], {
        refused: true,
        w: ["n : entry skipped — n/args/1 : expected text or a number"],
      }),
      r("Infinity", ["a", Infinity], {
        refused: true,
        w: ["n : entry skipped — n/args/1 : expected text or a number"],
      }),
      r("booleans", ["a", true, false], {
        refused: true,
        w: ["n : entry skipped — n/args/1 : expected text or a number; n/args/2 : expected text or a number"],
      }),
      r("null item", ["a", null, "b"], {
        refused: true,
        w: ["n : entry skipped — n/args/1 : expected text or a number"],
      }),
      r("object item", ["a", { x: 1 }, "b"], {
        refused: true,
        w: ["n : entry skipped — n/args/1 : expected text or a number"],
      }),
      r("nested list", ["a", ["b"], "c"], {
        refused: true,
        w: ["n : entry skipped — n/args/1 : expected text or a number"],
      }),
      r("empty text item", ["a", "", "b"], { value: ["a", "", "b"] }),
      r("text with spaces", ["a b", "c"], { value: ["a b", "c"] }),
      r("empty list", [], { value: [] }),
      r("null", null, { value: [] }),
      r("absent", ABSENT, { value: [] }),
      r("text", "abc", {
        refused: true,
        w: ["n : entry skipped — n/args : Invalid input: expected array, received string"],
      }),
      r("zero", 0, {
        refused: true,
        w: ["n : entry skipped — n/args : Invalid input: expected array, received number"],
      }),
      r("integer", 5, {
        refused: true,
        w: ["n : entry skipped — n/args : Invalid input: expected array, received number"],
      }),
      r("true", true, {
        refused: true,
        w: ["n : entry skipped — n/args : Invalid input: expected array, received boolean"],
      }),
      r("false", false, {
        refused: true,
        w: ["n : entry skipped — n/args : Invalid input: expected array, received boolean"],
      }),
      r(
        "object",
        { k: "v", j: 1 },
        { refused: true, w: ["n : entry skipped — n/args : Invalid input: expected array, received object"] },
      ),
      r(
        "empty object",
        {},
        { refused: true, w: ["n : entry skipped — n/args : Invalid input: expected array, received object"] },
      ),
    ],
  },
  {
    title: "headers",
    base: { url: "http://h/mcp" },
    where: { top: "headers" },
    fields: ["headers"],
    rows: [
      r(
        "texts",
        { Authorization: "Bearer t", "X-A": "b" },
        { value: { Authorization: "Bearer t", "X-A": "b" } },
      ),
      r("integer value", { "X-A": 5 }, { value: { "X-A": "5" } }),
      r(
        "float value",
        { "X-A": 1.5 },
        { value: { "X-A": "1.5" }, w: ["n/headers/X-A : decimal number read as its text"] },
      ),
      r(
        "boolean value",
        { "X-A": true },
        { refused: true, w: ["n : entry skipped — n/headers/X-A : Invalid input"] },
      ),
      r("null value", { "X-A": null, "X-B": "b" }, { value: { "X-B": "b" } }),
      r(
        "list value",
        { "X-A": ["x"] },
        { refused: true, w: ["n : entry skipped — n/headers/X-A : Invalid input"] },
      ),
      r(
        "object value",
        { "X-A": { x: 1 } },
        { refused: true, w: ["n : entry skipped — n/headers/X-A : Invalid input"] },
      ),
      r(
        "empty name",
        { "": "x", "X-B": "b" },
        { value: { "X-B": "b" }, w: ["n/headers : entry with an empty name ignored"] },
      ),
      r(
        "own __proto__ key",
        { ["__proto__"]: "p", "X-B": "b" },
        { value: { "X-B": "b" }, w: ["n/headers : entry named __proto__ ignored"] },
      ),
      r(
        "pairs",
        [
          { name: "A", value: "1" },
          { name: "B", value: 2 },
        ],
        { value: { A: "1", B: "2" }, w: ["n/headers : pair list read as a table"] },
      ),
      r("pairs other shapes", [["A", "b"], "x", 5, null], {
        value: {},
        w: [
          "n/headers/0 : pair ignored (expected a text name and a text, number or empty value)",
          "n/headers/1 : pair ignored (expected a text name and a text, number or empty value)",
          "n/headers/2 : pair ignored (expected a text name and a text, number or empty value)",
          "n/headers/3 : pair ignored (expected a text name and a text, number or empty value)",
          "n/headers : pair list read as a table",
        ],
      }),
      r("empty list", [], { value: {} }),
      r("empty object", {}, { value: {} }),
      r("null", null, { value: {} }),
      r("absent", ABSENT, { value: {} }),
      r("text", "x", {
        refused: true,
        w: ["n : entry skipped — n/headers : Invalid input: expected record, received string"],
      }),
      r("integer", 5, {
        refused: true,
        w: ["n : entry skipped — n/headers : Invalid input: expected record, received number"],
      }),
    ],
  },
  {
    title: "env",
    base: { command: "c" },
    where: { top: "env" },
    fields: ["env"],
    rows: [
      r("texts", { A: "1", B: "two" }, { value: { A: "1", B: "two" } }),
      r("integer value", { A: 5 }, { value: { A: "5" } }),
      r("boolean value", { A: false }, { refused: true, w: ["n : entry skipped — n/env/A : Invalid input"] }),
      r("null value", { A: null }, { value: {} }),
      r("pairs", [{ name: "A", value: "1" }], {
        value: { A: "1" },
        w: ["n/env : pair list read as a table"],
      }),
      r("empty name", { "": "x" }, { value: {}, w: ["n/env : entry with an empty name ignored"] }),
      r("null", null, { value: {} }),
      r("absent", ABSENT, { value: {} }),
      r("text", "A=1", {
        refused: true,
        w: ["n : entry skipped — n/env : Invalid input: expected record, received string"],
      }),
    ],
  },
  {
    title: "enabled",
    base: { url: "http://h/mcp" },
    where: { top: "enabled" },
    fields: ["enabled"],
    rows: [
      r("true", true, { value: true }),
      r("false", false, { value: false }),
      r("absent", ABSENT, { value: true }),
      r("null", null, { value: true }),
      r("zero", 0, {
        refused: true,
        w: ["n : entry skipped — n/enabled : Invalid input: expected boolean, received number"],
      }),
      r("one", 1, {
        refused: true,
        w: ["n : entry skipped — n/enabled : Invalid input: expected boolean, received number"],
      }),
      r("text false", "false", {
        refused: true,
        w: ["n : entry skipped — n/enabled : Invalid input: expected boolean, received string"],
      }),
      r("text no", "no", {
        refused: true,
        w: ["n : entry skipped — n/enabled : Invalid input: expected boolean, received string"],
      }),
      r("text yes", "yes", {
        refused: true,
        w: ["n : entry skipped — n/enabled : Invalid input: expected boolean, received string"],
      }),
      r("empty text", "", {
        refused: true,
        w: ["n : entry skipped — n/enabled : Invalid input: expected boolean, received string"],
      }),
      r("empty list", [], {
        refused: true,
        w: ["n : entry skipped — n/enabled : Invalid input: expected boolean, received array"],
      }),
      r(
        "object",
        {},
        {
          refused: true,
          w: ["n : entry skipped — n/enabled : Invalid input: expected boolean, received object"],
        },
      ),
    ],
  },
  {
    title: "type",
    base: { url: "http://h/mcp" },
    where: { top: "type" },
    fields: ["type"],
    rows: [
      r("http", "http", { value: "http" }),
      r("streamable-http", "streamable-http", { value: "http" }),
      r("streamable_http", "streamable_http", { value: "http" }),
      r("streamablehttp", "streamablehttp", { value: "http" }),
      r("remote", "remote", { value: "http" }),
      r("sse", "sse", { value: "sse" }),
      r("stdio", "stdio", { refused: true, w: ["n : serveur stdio sans command — ignoré"] }),
      r("local", "local", { refused: true, w: ["n : serveur stdio sans command — ignoré"] }),
      r("inprocess", "inprocess", {
        refused: true,
        w: ["n : type inprocess réservé aux entrées intégrées — ignoré"],
      }),
      r("in-process", "in-process", {
        refused: true,
        w: ["n : type inprocess réservé aux entrées intégrées — ignoré"],
      }),
      r("upper case padded", " HTTP ", { value: "http", w: ["n/type : read in lower case"] }),
      r("unknown text", "magic", {
        value: "http",
        w: [
          'n/type : ignored (Invalid option: expected one of "http"|"streamable-http"|"streamable_http"|"streamablehttp"|"sse"|"stdio"|"inprocess"|"in-process"|"remote"|"local")',
        ],
      }),
      r("empty", "", {
        value: "http",
        w: [
          'n/type : ignored (Invalid option: expected one of "http"|"streamable-http"|"streamable_http"|"streamablehttp"|"sse"|"stdio"|"inprocess"|"in-process"|"remote"|"local")',
        ],
      }),
      r("null", null, { value: "http" }),
      r("absent", ABSENT, { value: "http" }),
      r("integer", 5, {
        value: "http",
        w: [
          'n/type : ignored (Invalid option: expected one of "http"|"streamable-http"|"streamable_http"|"streamablehttp"|"sse"|"stdio"|"inprocess"|"in-process"|"remote"|"local")',
        ],
      }),
      r("true", true, {
        value: "http",
        w: [
          'n/type : ignored (Invalid option: expected one of "http"|"streamable-http"|"streamable_http"|"streamablehttp"|"sse"|"stdio"|"inprocess"|"in-process"|"remote"|"local")',
        ],
      }),
      r("list", ["http"], {
        value: "http",
        w: [
          'n/type : ignored (Invalid option: expected one of "http"|"streamable-http"|"streamable_http"|"streamablehttp"|"sse"|"stdio"|"inprocess"|"in-process"|"remote"|"local")',
        ],
      }),
      r(
        "object",
        { type: "http" },
        {
          value: "http",
          w: [
            'n/type : ignored (Invalid option: expected one of "http"|"streamable-http"|"streamable_http"|"streamablehttp"|"sse"|"stdio"|"inprocess"|"in-process"|"remote"|"local")',
          ],
        },
      ),
    ],
  },
  {
    title: "x-elpis container",
    base: { url: "http://h/mcp" },
    where: { top: "x-elpis" },
    fields: ["role", "identity", "families"],
    rows: [
      r("object", { role: "toolhost", families: ["git"] }, { value: ["toolhost", "meta", ["git"]] }),
      r("empty object", {}, { value: ["external", "token", []] }),
      r("null", null, { value: ["external", "token", []] }),
      r("absent", ABSENT, { value: ["external", "token", []] }),
      r("list", ["role", "toolhost"], {
        refused: true,
        w: ["n : entry skipped — n/x-elpis : Invalid input: expected object, received array"],
      }),
      r("text", "toolhost", {
        refused: true,
        w: ["n : entry skipped — n/x-elpis : Invalid input: expected object, received string"],
      }),
      r("integer", 5, {
        refused: true,
        w: ["n : entry skipped — n/x-elpis : Invalid input: expected object, received number"],
      }),
      r("true", true, {
        refused: true,
        w: ["n : entry skipped — n/x-elpis : Invalid input: expected object, received boolean"],
      }),
    ],
  },
  {
    title: "x-elpis.role",
    base: { url: "http://h/mcp" },
    where: { xe: "role" },
    fields: ["role", "identity", "type"],
    rows: [
      r("toolhost", "toolhost", { value: ["toolhost", "meta", "http"] }),
      r("app", "app", { value: ["app", "meta", "http"] }),
      r("external", "external", { value: ["external", "token", "http"] }),
      r("upper case padded", " TOOLHOST ", {
        value: ["toolhost", "meta", "http"],
        w: ["n/x-elpis/role : read in lower case"],
      }),
      r("unknown text", "boss", {
        value: ["external", "token", "http"],
        w: ['n/x-elpis/role : ignored (Invalid option: expected one of "toolhost"|"app"|"external")'],
      }),
      r("empty", "", {
        value: ["external", "token", "http"],
        w: ['n/x-elpis/role : ignored (Invalid option: expected one of "toolhost"|"app"|"external")'],
      }),
      r("null", null, { value: ["external", "token", "http"] }),
      r("absent", ABSENT, { value: ["external", "token", "http"] }),
      r("integer", 5, {
        value: ["external", "token", "http"],
        w: ['n/x-elpis/role : ignored (Invalid option: expected one of "toolhost"|"app"|"external")'],
      }),
      r("true", true, {
        value: ["external", "token", "http"],
        w: ['n/x-elpis/role : ignored (Invalid option: expected one of "toolhost"|"app"|"external")'],
      }),
      r("false", false, {
        value: ["external", "token", "http"],
        w: ['n/x-elpis/role : ignored (Invalid option: expected one of "toolhost"|"app"|"external")'],
      }),
      r("list", ["toolhost"], {
        value: ["external", "token", "http"],
        w: ['n/x-elpis/role : ignored (Invalid option: expected one of "toolhost"|"app"|"external")'],
      }),
    ],
  },
  {
    title: "x-elpis.identity (role toolhost)",
    base: { url: "http://h/mcp" },
    where: { xe: "identity", extra: { role: "toolhost" } },
    fields: ["identity"],
    rows: [
      r("meta", "meta", { value: "meta" }),
      r("token", "token", { value: "token" }),
      r("upper case padded", " META ", { value: "meta", w: ["n/x-elpis/identity : read in lower case"] }),
      r("unknown text", "x", {
        value: "meta",
        w: ['n/x-elpis/identity : ignored (Invalid option: expected one of "meta"|"token")'],
      }),
      r("empty", "", {
        value: "meta",
        w: ['n/x-elpis/identity : ignored (Invalid option: expected one of "meta"|"token")'],
      }),
      r("null", null, { value: "meta" }),
      r("absent", ABSENT, { value: "meta" }),
      r("integer", 5, {
        value: "meta",
        w: ['n/x-elpis/identity : ignored (Invalid option: expected one of "meta"|"token")'],
      }),
      r("true", true, {
        value: "meta",
        w: ['n/x-elpis/identity : ignored (Invalid option: expected one of "meta"|"token")'],
      }),
    ],
  },
  {
    title: "x-elpis.identity (role external)",
    base: { url: "http://h/mcp" },
    where: { xe: "identity" },
    fields: ["identity"],
    rows: [
      r("meta", "meta", { value: "token", w: ["n : identity=meta refusée pour un serveur externe → token"] }),
      r("token", "token", { value: "token" }),
      r("unknown text", "x", {
        value: "token",
        w: ['n/x-elpis/identity : ignored (Invalid option: expected one of "meta"|"token")'],
      }),
      r("absent", ABSENT, { value: "token" }),
    ],
  },
  {
    title: "x-elpis.families (role toolhost)",
    base: { url: "http://h/mcp" },
    where: { xe: "families", extra: { role: "toolhost" } },
    fields: ["families"],
    rows: [
      r("list", ["git", "fs"], { value: ["fs", "git"] }),
      r("list padded upper case", [" GIT ", "Fs"], { value: ["fs", "git"] }),
      r("list unknown name", ["git", "nope"], {
        value: ["git"],
        w: ['n : famille d\'outils inconnue ignorée : "nope"'],
      }),
      r("list non-text items", ["git", 5, null, true, ["fs"]], {
        value: [],
        w: ["n/x-elpis/families : ignored (Invalid input)"],
      }),
      r("empty list", [], { value: [] }),
      r("text list", "git,fs", { value: ["fs", "git"] }),
      r("text all", "all", {
        value: [
          "fs",
          "shell",
          "git",
          "chart",
          "office",
          "memory",
          "skill",
          "skill_run",
          "todo",
          "browser",
          "desktop",
        ],
      }),
      r("text exclusion", "all,-git", {
        value: [
          "fs",
          "shell",
          "chart",
          "office",
          "memory",
          "skill",
          "skill_run",
          "todo",
          "browser",
          "desktop",
        ],
      }),
      r("empty text", "", {
        value: [
          "fs",
          "shell",
          "git",
          "chart",
          "office",
          "memory",
          "skill",
          "skill_run",
          "todo",
          "browser",
          "desktop",
        ],
      }),
      r("true", true, { value: [] }),
      r("false", false, { value: [] }),
      r("null", null, { value: [] }),
      r("absent", ABSENT, { value: [] }),
      r("integer", 3, { value: [], w: ["n/x-elpis/families : ignored (Invalid input)"] }),
      r("object", { fs: 1 }, { value: [], w: ["n/x-elpis/families : ignored (Invalid input)"] }),
    ],
  },
  {
    title: "x-elpis.default_on (role toolhost, families fs and git)",
    base: { url: "http://h/mcp" },
    where: { xe: "default_on", extra: { role: "toolhost", families: ["fs", "git"] } },
    fields: ["default_on", "default_on_self"],
    rows: [
      r("list", ["git"], { value: [["git"], false] }),
      r("list outside families", ["office"], { value: [[], false] }),
      r("text", "all,-git", { value: [["fs"], false] }),
      r("true", true, { value: [["fs", "git"], false] }),
      r("false", false, { value: [[], false] }),
      r("one", 1, { value: [[], false], w: ["n/x-elpis/default_on : ignored (Invalid input)"] }),
      r("null", null, { value: [[], false] }),
      r("absent", ABSENT, { value: [[], false] }),
      r("empty list", [], { value: [[], false] }),
      r("object", { a: 1 }, { value: [[], false], w: ["n/x-elpis/default_on : ignored (Invalid input)"] }),
    ],
  },
  {
    title: "x-elpis.default_on (role external)",
    base: { url: "http://h/mcp" },
    where: { xe: "default_on" },
    fields: ["default_on", "default_on_self"],
    rows: [
      r("true", true, { value: [[], true] }),
      r("false", false, { value: [[], false] }),
      r("one", 1, { value: [[], false], w: ["n/x-elpis/default_on : ignored (Invalid input)"] }),
      r("zero", 0, { value: [[], false], w: ["n/x-elpis/default_on : ignored (Invalid input)"] }),
      r("text", "no", { value: [[], true] }),
      r("empty text", "", { value: [[], false] }),
      r("list", ["x"], { value: [[], true] }),
      r("empty list", [], { value: [[], false] }),
      r("object", { a: 1 }, { value: [[], false], w: ["n/x-elpis/default_on : ignored (Invalid input)"] }),
      r("empty object", {}, { value: [[], false], w: ["n/x-elpis/default_on : ignored (Invalid input)"] }),
      r("null", null, { value: [[], false] }),
      r("absent", ABSENT, { value: [[], false] }),
    ],
  },
  {
    title: "x-elpis.fallback",
    base: { url: "http://h/mcp" },
    where: { xe: "fallback" },
    fields: ["fallback"],
    rows: [
      r("command only", { command: "py" }, { value: { type: "stdio", command: "py", args: [], env: {} } }),
      r(
        "command padded",
        { command: " py " },
        { value: { type: "stdio", command: "py", args: [], env: {} } },
      ),
      r(
        "texts",
        { command: "py", args: ["-m", "x"], env: { A: "1" } },
        { value: { type: "stdio", command: "py", args: ["-m", "x"], env: { A: "1" } } },
      ),
      r(
        "integer arg",
        { command: "py", args: ["-p", 80] },
        { value: { type: "stdio", command: "py", args: ["-p", "80"], env: {} } },
      ),
      r(
        "boolean arg",
        { command: "py", args: [true] },
        { value: null, w: ["n/x-elpis/fallback : ignored (Invalid input)"] },
      ),
      r(
        "null arg",
        { command: "py", args: [null, "a"] },
        { value: null, w: ["n/x-elpis/fallback : ignored (Invalid input)"] },
      ),
      r(
        "object arg",
        { command: "py", args: [{ a: 1 }] },
        { value: null, w: ["n/x-elpis/fallback : ignored (Invalid input)"] },
      ),
      r(
        "text args",
        { command: "py", args: "abc" },
        { value: null, w: ["n/x-elpis/fallback : ignored (Invalid input)"] },
      ),
      r(
        "integer env value",
        { command: "py", env: { A: 1, B: null } },
        { value: { type: "stdio", command: "py", args: [], env: { A: "1" } } },
      ),
      r(
        "env pairs",
        { command: "py", env: [{ name: "A", value: "1" }] },
        {
          value: { type: "stdio", command: "py", args: [], env: { A: "1" } },
          w: ["n/x-elpis/fallback/env : pair list read as a table"],
        },
      ),
      r(
        "with type",
        { type: "stdio", command: "py" },
        { value: { type: "stdio", command: "py", args: [], env: {} } },
      ),
      r(
        "integer command",
        { command: 5 },
        { value: null, w: ["n/x-elpis/fallback : ignored (Invalid input)"] },
      ),
      r(
        "without command",
        { args: [] },
        { value: null, w: ["n/x-elpis/fallback : ignored (Invalid input)"] },
      ),
      r(
        "empty command",
        { command: "" },
        { value: null, w: ["n : fallback invalide (command manquante) — ignoré"] },
      ),
      r("false", false, { value: null }),
      r("true", true, { value: null, w: ["n/x-elpis/fallback : ignored (Invalid input)"] }),
      r("null", null, { value: null }),
      r("absent", ABSENT, { value: null }),
      r("text", "stdio", { value: null, w: ["n/x-elpis/fallback : ignored (Invalid input)"] }),
      r("list", ["py"], { value: null, w: ["n/x-elpis/fallback : ignored (Invalid input)"] }),
    ],
  },
  {
    title: "x-elpis.sandbox and x-elpis.host",
    base: { url: "http://h/mcp" },
    where: { xeWhole: true },
    fields: ["sandbox", "host"],
    rows: [
      r("sandbox only", { sandbox: "sb" }, { value: ["sb", "sb"] }),
      r("host only", { host: "main" }, { value: ["", "main"] }),
      r("both", { sandbox: "sb", host: "main" }, { value: ["sb", "main"] }),
      r("padded", { sandbox: " sb ", host: " main " }, { value: ["sb", "main"] }),
      r("empty host falls to sandbox", { sandbox: "sb", host: "" }, { value: ["sb", "sb"] }),
      r(
        "integer",
        { sandbox: 5, host: 6 },
        {
          refused: true,
          w: [
            "n : entry skipped — n/x-elpis/sandbox : Invalid input: expected string, received number; n/x-elpis/host : Invalid input: expected string, received number",
          ],
        },
      ),
      r(
        "true",
        { sandbox: true },
        {
          refused: true,
          w: ["n : entry skipped — n/x-elpis/sandbox : Invalid input: expected string, received boolean"],
        },
      ),
      r("null", { sandbox: null, host: null }, { value: ["", ""] }),
      r(
        "list",
        { host: ["main"] },
        {
          refused: true,
          w: ["n : entry skipped — n/x-elpis/host : Invalid input: expected string, received array"],
        },
      ),
      r("absent", ABSENT, { value: ["", ""] }),
    ],
  },
  {
    title: "x-elpis.serve",
    base: { url: "http://h/mcp" },
    where: { xe: "serve" },
    fields: ["serve"],
    rows: [
      r(
        "object",
        { host: "127.0.0.1", port: 8765, transports: ["http", "sse"] },
        { value: { host: "127.0.0.1", port: 8765, transports: ["http", "sse"] } },
      ),
      r("unknown key", { extra: 1 }, { value: {}, w: ["n/x-elpis/serve : unknown key ignored (extra)"] }),
      r("empty object", {}, { value: {} }),
      r("null", null, { value: {} }),
      r("absent", ABSENT, { value: {} }),
      r("list", [1], {
        value: {},
        w: ["n/x-elpis/serve : ignored (Invalid input: expected object, received array)"],
      }),
      r("text", "x", {
        value: {},
        w: ["n/x-elpis/serve : ignored (Invalid input: expected object, received string)"],
      }),
      r("integer", 5, {
        value: {},
        w: ["n/x-elpis/serve : ignored (Invalid input: expected object, received number)"],
      }),
    ],
  },
  {
    title: "x-elpis.prompt_fragments",
    base: { url: "http://h/mcp" },
    where: { xe: "prompt_fragments" },
    fields: ["prompt_fragments"],
    rows: [
      r("texts", { git: "stem", fs: "other" }, { value: { git: "stem", fs: "other" } }),
      r(
        "integer value",
        { a: 1 },
        {
          value: {},
          w: ["n/x-elpis/prompt_fragments/a : ignored (Invalid input: expected string, received number)"],
        },
      ),
      r(
        "boolean value",
        { a: true },
        {
          value: {},
          w: ["n/x-elpis/prompt_fragments/a : ignored (Invalid input: expected string, received boolean)"],
        },
      ),
      r(
        "null value",
        { a: null },
        {
          value: {},
          w: ["n/x-elpis/prompt_fragments/a : ignored (Invalid input: expected string, received null)"],
        },
      ),
      r(
        "list value",
        { a: ["x"] },
        {
          value: {},
          w: ["n/x-elpis/prompt_fragments/a : ignored (Invalid input: expected string, received array)"],
        },
      ),
      r("empty name", { "": "x" }, { value: { "": "x" } }),
      r("empty object", {}, { value: {} }),
      r("null", null, { value: {} }),
      r("absent", ABSENT, { value: {} }),
      r("list", ["a"], {
        value: {},
        w: ["n/x-elpis/prompt_fragments : ignored (Invalid input: expected record, received array)"],
      }),
      r("text", "a", {
        value: {},
        w: ["n/x-elpis/prompt_fragments : ignored (Invalid input: expected record, received string)"],
      }),
    ],
  },
];

export const SHAPE_ROWS = [
  r("text", "text", { refused: true, w: ["n : entrée ignorée (pas un objet)"] }),
  r("integer", 5, { refused: true, w: ["n : entrée ignorée (pas un objet)"] }),
  r("null", null, { refused: true, w: ["n : entrée ignorée (pas un objet)"] }),
  r("list", [{ url: "u" }], { refused: true, w: ["n : entrée ignorée (pas un objet)"] }),
  r("empty object", {}, { refused: true, w: ["n : serveur réseau sans url — ignoré"] }),
  r("network without url", { type: "sse" }, { refused: true, w: ["n : serveur réseau sans url — ignoré"] }),
  r(
    "stdio without command",
    { type: "stdio" },
    { refused: true, w: ["n : serveur stdio sans command — ignoré"] },
  ),
  r(
    "inprocess external",
    { type: "inprocess" },
    { refused: true, w: ["n : type inprocess réservé aux entrées intégrées — ignoré"] },
  ),
  r(
    "inprocess toolhost",
    { type: "inprocess", "x-elpis": { role: "toolhost" } },
    { value: { type: "inprocess", url: "", command: "", role: "toolhost", identity: "meta", families: [] } },
  ),
  r(
    "url infers http",
    { url: "http://h" },
    {
      value: {
        type: "http",
        url: "http://h",
        command: "",
        role: "external",
        identity: "token",
        families: [],
      },
    },
  ),
  r(
    "command infers stdio",
    { command: "c" },
    { value: { type: "stdio", url: "", command: "c", role: "external", identity: "token", families: [] } },
  ),
  r(
    "url and command",
    { url: "http://h", command: "c" },
    {
      value: {
        type: "http",
        url: "http://h",
        command: "c",
        role: "external",
        identity: "token",
        families: [],
      },
    },
  ),
  r(
    "app without url or command",
    { "x-elpis": { role: "app", families: ["memory"] } },
    {
      value: { type: "inprocess", url: "", command: "", role: "app", identity: "meta", families: ["memory"] },
    },
  ),
  r(
    "app with command",
    { command: "c", "x-elpis": { role: "app" } },
    { value: { type: "stdio", url: "", command: "c", role: "app", identity: "meta", families: [] } },
  ),
  r(
    "toolhost stdio without command",
    { type: "stdio", "x-elpis": { role: "toolhost" } },
    { value: { type: "stdio", url: "", command: "", role: "toolhost", identity: "meta", families: [] } },
  ),
  r(
    "unknown top-level key",
    { url: "http://h", extra: { a: 1 } },
    {
      value: {
        type: "http",
        url: "http://h",
        command: "",
        role: "external",
        identity: "token",
        families: [],
      },
      w: ["n : unknown key ignored (extra)"],
    },
  ),
];

describe("manifest entry: one field at a time", () => {
  for (const t of ENTRY_TABLES)
    it(t.title, () => {
      for (const [label, form, expected] of t.rows)
        expect(read(place(t, form), t.fields), `${t.title} / ${label}`).toEqual(expected);
    });
});

describe("manifest entry: whole shapes", () => {
  it("entry shapes: kind inference, skipped entries and unknown keys", () => {
    const fields = ["type", "url", "command", "role", "identity", "families"];
    for (const [label, raw, expected] of SHAPE_ROWS) expect(read(raw, fields, true), label).toEqual(expected);
  });
});

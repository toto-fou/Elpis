// SPDX-License-Identifier: MIT
/** packages/http/test/native-layer-matrix.test.ts — what `readJsonBody`, `parseBody`, `parseParams` and the reply serializer give for the matrix of request forms. */
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe as group, expect, it } from "vitest";
import { z } from "zod";

import {
  boolParam,
  intParam,
  numberParam,
  parametreChemin,
  parseBody,
  parseParams,
  readJsonBody,
  textParam,
} from "../src";
import {
  BODY_FORMS,
  describe,
  FIELD_FORMS,
  FIELD_KINDS,
  fieldBody,
  fieldOf,
  get,
  PATH_FORMS,
  PATH_KINDS,
  post,
  probeApp,
  QUERY_FORMS,
  REPLY_FORMS,
  route,
} from "./http-matrix";
import type { FieldKind } from "./http-matrix";

const BODY_KINDS: Readonly<Record<FieldKind, z.ZodType>> = {
  int: z.number().int(),
  number: z.number(),
  text: z.string(),
  bool: z.boolean(),
};

const PARAM_KINDS: Readonly<Record<FieldKind, () => z.ZodType<unknown, string>>> = {
  int: intParam,
  number: numberParam,
  text: textParam,
  bool: boolParam,
};

function kindOf(raw: string): FieldKind {
  const kind = FIELD_KINDS.find((k) => k === raw);
  if (kind === undefined) throw new Error(`unknown kind ${raw}`);
  return kind;
}

let app: FastifyInstance;

beforeAll(async () => {
  app = await probeApp([
    route("POST", "/json", (req) => {
      const body = readJsonBody(req);
      return { seen: body.present ? describe(body.value) : "absent" };
    }),
    route("POST", "/body", (req) => ({
      seen: describe(parseBody(req, z.object({ n: z.number().int().default(0) }))),
    })),
    route("POST", "/body/:kind", (req) => {
      const kind = kindOf(parametreChemin(req, "kind"));
      return { seen: fieldOf(parseBody(req, z.object({ v: BODY_KINDS[kind] }))) };
    }),
    route("GET", "/query/:kind", (req) => {
      const kind = kindOf(parametreChemin(req, "kind"));
      return { seen: describe(parseParams(req, { query: { v: PARAM_KINDS[kind]() } }).query.v) };
    }),
    route("GET", "/path/int/:v", (req) => ({
      seen: describe(parseParams(req, { path: { v: intParam() } }).path.v),
    })),
    route("GET", "/path/text/:v", (req) => ({
      seen: describe(parseParams(req, { path: { v: textParam() } }).path.v),
    })),
    route("GET", "/reply/:name", (req) => REPLY_FORMS[parametreChemin(req, "name")]?.()),
  ]);
});

afterAll(async () => {
  await app.close();
});

group("native HTTP layer: whole-body forms", () => {
  it("readJsonBody and a parseBody object schema, per form", async () => {
    const table: Record<string, string[]> = {};
    for (const form of BODY_FORMS) {
      table[form.name] = [await post(app, "/json", form), await post(app, "/body", form, true)];
    }
    expect(table).toEqual(EXPECTED_BODY_FORMS);
  });
});

group("native HTTP layer: one body field", () => {
  it("what parseBody gives for an integer, number, text and boolean field", async () => {
    const table: Record<string, string[]> = {};
    for (const [name, json] of FIELD_FORMS) {
      const body = fieldBody(json);
      const row: string[] = [];
      for (const kind of FIELD_KINDS) row.push(await post(app, `/body/${kind}`, body, true));
      table[name] = row;
    }
    expect(table).toEqual(EXPECTED_FIELDS);
  });
});

group("native HTTP layer: query and path parameters", () => {
  it("a query parameter v read by intParam, numberParam, textParam and boolParam", async () => {
    const table: Record<string, string[]> = {};
    for (const [name, raw] of QUERY_FORMS) {
      const row: string[] = [];
      for (const kind of FIELD_KINDS)
        row.push(await get(app, `/query/${kind}${raw === null ? "" : `?${raw}`}`, true));
      table[name] = row;
    }
    expect(table).toEqual(EXPECTED_QUERY);
  });

  it("a path parameter v read by intParam and textParam", async () => {
    const table: Record<string, string[]> = {};
    for (const [name, segment] of PATH_FORMS) {
      const row: string[] = [];
      for (const kind of PATH_KINDS) row.push(await get(app, `/path/${kind}/${segment}`, true));
      table[name] = row;
    }
    expect(table).toEqual(EXPECTED_PATH);
  });
});

group("native HTTP layer: replies", () => {
  it("a returned value goes through JSON.stringify", async () => {
    const table: Record<string, string> = {};
    for (const name of Object.keys(REPLY_FORMS)) {
      const res = await app.inject({ method: "GET", url: `/reply/${encodeURIComponent(name)}` });
      table[name] = `${res.statusCode} ${res.body}`;
    }
    expect(table).toEqual(EXPECTED_REPLIES);
  });
});

const EXPECTED_BODY_FORMS: Record<string, string[]> = {
  object: ['200 object ["n"]', '200 object ["n"]'],
  empty: ["200 absent", '422 invalid_type@body "field required"'],
  "white space only": ["400 Invalid JSON body.", "400 Invalid JSON body."],
  null: ["200 null", '422 invalid_type@body "invalid type (object expected)"'],
  array: ["200 array 0", '422 invalid_type@body "invalid type (object expected)"'],
  "invalid JSON": ["400 Invalid JSON body.", "400 Invalid JSON body."],
  "not UTF-8": ["400 Invalid JSON body.", "400 Invalid JSON body."],
  "UTF-16 with BOM": ["400 Invalid JSON body.", "400 Invalid JSON body."],
  "UTF-16 without BOM": ["400 Invalid JSON body.", "400 Invalid JSON body."],
  "UTF-8 BOM": ['200 object ["n"]', '200 object ["n"]'],
  NaN: ["400 Invalid JSON body.", "400 Invalid JSON body."],
  Infinity: ["400 Invalid JSON body.", "400 Invalid JSON body."],
  "lone surrogate value": ["400 Invalid JSON body.", "400 Invalid JSON body."],
  "lone surrogate key": ["400 Invalid JSON body.", "400 Invalid JSON body."],
  "surrogate pair": ['200 object ["n","s"]', '200 object ["n"]'],
  "extra key": ['200 object ["n","extra"]', '200 object ["n"]'],
  "duplicated key": ['200 object ["n"]', '200 object ["n"]'],
  "text/plain": ['200 object ["n"]', '200 object ["n"]'],
};
const EXPECTED_FIELDS: Record<string, string[]> = {
  absent: [
    '422 invalid_type@body.v "field required"',
    '422 invalid_type@body.v "field required"',
    '422 invalid_type@body.v "field required"',
    '422 invalid_type@body.v "field required"',
  ],
  null: [
    '422 invalid_type@body.v "invalid type (number expected)"',
    '422 invalid_type@body.v "invalid type (number expected)"',
    '422 invalid_type@body.v "invalid type (text expected)"',
    '422 invalid_type@body.v "invalid type (boolean expected)"',
  ],
  true: [
    '422 invalid_type@body.v "invalid type (number expected)"',
    '422 invalid_type@body.v "invalid type (number expected)"',
    '422 invalid_type@body.v "invalid type (text expected)"',
    "200 boolean true",
  ],
  "integer 5": [
    "200 number 5",
    "200 number 5",
    '422 invalid_type@body.v "invalid type (text expected)"',
    '422 invalid_type@body.v "invalid type (boolean expected)"',
  ],
  "1.0": [
    "200 number 1",
    "200 number 1",
    '422 invalid_type@body.v "invalid type (text expected)"',
    '422 invalid_type@body.v "invalid type (boolean expected)"',
  ],
  "1.5": [
    '422 invalid_type@body.v "invalid type (integer expected)"',
    "200 number 1.5",
    '422 invalid_type@body.v "invalid type (text expected)"',
    '422 invalid_type@body.v "invalid type (boolean expected)"',
  ],
  'numeric text "5"': [
    '422 invalid_type@body.v "invalid type (number expected)"',
    '422 invalid_type@body.v "invalid type (number expected)"',
    '200 string "5"',
    '422 invalid_type@body.v "invalid type (boolean expected)"',
  ],
  'empty text ""': [
    '422 invalid_type@body.v "invalid type (number expected)"',
    '422 invalid_type@body.v "invalid type (number expected)"',
    '200 string ""',
    '422 invalid_type@body.v "invalid type (boolean expected)"',
  ],
  'text "abc"': [
    '422 invalid_type@body.v "invalid type (number expected)"',
    '422 invalid_type@body.v "invalid type (number expected)"',
    '200 string "abc"',
    '422 invalid_type@body.v "invalid type (boolean expected)"',
  ],
  "unsafe integer": [
    '422 too_big@body.v "out of bounds"',
    "200 number 9007199254740992",
    '422 invalid_type@body.v "invalid type (text expected)"',
    '422 invalid_type@body.v "invalid type (boolean expected)"',
  ],
  array: [
    '422 invalid_type@body.v "invalid type (number expected)"',
    '422 invalid_type@body.v "invalid type (number expected)"',
    '422 invalid_type@body.v "invalid type (text expected)"',
    '422 invalid_type@body.v "invalid type (boolean expected)"',
  ],
  object: [
    '422 invalid_type@body.v "invalid type (number expected)"',
    '422 invalid_type@body.v "invalid type (number expected)"',
    '422 invalid_type@body.v "invalid type (text expected)"',
    '422 invalid_type@body.v "invalid type (boolean expected)"',
  ],
};
const EXPECTED_QUERY: Record<string, string[]> = {
  "0": ["200 number 0", "200 number 0", '200 string "0"', "200 boolean false"],
  "1": ["200 number 1", "200 number 1", '200 string "1"', "200 boolean true"],
  "5": [
    "200 number 5",
    "200 number 5",
    '200 string "5"',
    '422 invalid_type@query.v "invalid type (boolean expected)"',
  ],
  "' 5 '": [
    '422 invalid_type@query.v "invalid type (integer expected)"',
    '422 invalid_type@query.v "invalid type (number expected)"',
    '200 string " 5 "',
    '422 invalid_type@query.v "invalid type (boolean expected)"',
  ],
  "+5": [
    '422 invalid_type@query.v "invalid type (integer expected)"',
    '422 invalid_type@query.v "invalid type (number expected)"',
    '200 string "+5"',
    '422 invalid_type@query.v "invalid type (boolean expected)"',
  ],
  "5.0": [
    '422 invalid_type@query.v "invalid type (integer expected)"',
    "200 number 5",
    '200 string "5.0"',
    '422 invalid_type@query.v "invalid type (boolean expected)"',
  ],
  "1_000": [
    '422 invalid_type@query.v "invalid type (integer expected)"',
    '422 invalid_type@query.v "invalid type (number expected)"',
    '200 string "1_000"',
    '422 invalid_type@query.v "invalid type (boolean expected)"',
  ],
  "-5": [
    "200 number -5",
    "200 number -5",
    '200 string "-5"',
    '422 invalid_type@query.v "invalid type (boolean expected)"',
  ],
  "007": [
    "200 number 7",
    "200 number 7",
    '200 string "007"',
    '422 invalid_type@query.v "invalid type (boolean expected)"',
  ],
  "1e3": [
    '422 invalid_type@query.v "invalid type (integer expected)"',
    "200 number 1000",
    '200 string "1e3"',
    '422 invalid_type@query.v "invalid type (boolean expected)"',
  ],
  "unsafe integer": [
    '422 too_big@query.v "out of bounds"',
    "200 number 9007199254740992",
    '200 string "9007199254740993"',
    '422 invalid_type@query.v "invalid type (boolean expected)"',
  ],
  abc: [
    '422 invalid_type@query.v "invalid type (integer expected)"',
    '422 invalid_type@query.v "invalid type (number expected)"',
    '200 string "abc"',
    '422 invalid_type@query.v "invalid type (boolean expected)"',
  ],
  empty: [
    '422 invalid_type@query.v "invalid type (integer expected)"',
    '422 invalid_type@query.v "invalid type (number expected)"',
    '200 string ""',
    '422 invalid_type@query.v "invalid type (boolean expected)"',
  ],
  absent: [
    '422 invalid_type@query.v "field required"',
    '422 invalid_type@query.v "field required"',
    '422 invalid_type@query.v "field required"',
    '422 invalid_type@query.v "field required"',
  ],
  "repeated 1 then 2": [
    "200 number 2",
    "200 number 2",
    '200 string "2"',
    '422 invalid_type@query.v "invalid type (boolean expected)"',
  ],
  inf: [
    '422 invalid_type@query.v "invalid type (integer expected)"',
    '422 invalid_type@query.v "invalid type (number expected)"',
    '200 string "inf"',
    '422 invalid_type@query.v "invalid type (boolean expected)"',
  ],
  nan: [
    '422 invalid_type@query.v "invalid type (integer expected)"',
    '422 invalid_type@query.v "invalid type (number expected)"',
    '200 string "nan"',
    '422 invalid_type@query.v "invalid type (boolean expected)"',
  ],
  true: [
    '422 invalid_type@query.v "invalid type (integer expected)"',
    '422 invalid_type@query.v "invalid type (number expected)"',
    '200 string "true"',
    "200 boolean true",
  ],
  False: [
    '422 invalid_type@query.v "invalid type (integer expected)"',
    '422 invalid_type@query.v "invalid type (number expected)"',
    '200 string "False"',
    "200 boolean false",
  ],
  YES: [
    '422 invalid_type@query.v "invalid type (integer expected)"',
    '422 invalid_type@query.v "invalid type (number expected)"',
    '200 string "YES"',
    "200 boolean true",
  ],
  on: [
    '422 invalid_type@query.v "invalid type (integer expected)"',
    '422 invalid_type@query.v "invalid type (number expected)"',
    '200 string "on"',
    "200 boolean true",
  ],
  off: [
    '422 invalid_type@query.v "invalid type (integer expected)"',
    '422 invalid_type@query.v "invalid type (number expected)"',
    '200 string "off"',
    "200 boolean false",
  ],
  t: [
    '422 invalid_type@query.v "invalid type (integer expected)"',
    '422 invalid_type@query.v "invalid type (number expected)"',
    '200 string "t"',
    "200 boolean true",
  ],
  n: [
    '422 invalid_type@query.v "invalid type (integer expected)"',
    '422 invalid_type@query.v "invalid type (number expected)"',
    '200 string "n"',
    "200 boolean false",
  ],
  "' true'": [
    '422 invalid_type@query.v "invalid type (integer expected)"',
    '422 invalid_type@query.v "invalid type (number expected)"',
    '200 string " true"',
    '422 invalid_type@query.v "invalid type (boolean expected)"',
  ],
  maybe: [
    '422 invalid_type@query.v "invalid type (integer expected)"',
    '422 invalid_type@query.v "invalid type (number expected)"',
    '200 string "maybe"',
    '422 invalid_type@query.v "invalid type (boolean expected)"',
  ],
};
const EXPECTED_PATH: Record<string, string[]> = {
  "5": ["200 number 5", '200 string "5"'],
  "' 5 '": ['422 invalid_type@path.v "invalid type (integer expected)"', '200 string " 5 "'],
  "+5": ['422 invalid_type@path.v "invalid type (integer expected)"', '200 string "+5"'],
  "5.0": ['422 invalid_type@path.v "invalid type (integer expected)"', '200 string "5.0"'],
  "1_000": ['422 invalid_type@path.v "invalid type (integer expected)"', '200 string "1_000"'],
  "-5": ["200 number -5", '200 string "-5"'],
  "unsafe integer": ['422 too_big@path.v "out of bounds"', '200 string "9007199254740993"'],
  abc: ['422 invalid_type@path.v "invalid type (integer expected)"', '200 string "abc"'],
  true: ['422 invalid_type@path.v "invalid type (integer expected)"', '200 string "true"'],
};
const EXPECTED_REPLIES: Record<string, string> = {
  plain: '200 {"a":1,"s":"é"}',
  NaN: '200 {"x":null}',
  Infinity: '200 {"x":[null]}',
  "lone surrogate": '200 {"x":"\\ud800"}',
  bigint: "500 Internal Server Error",
  "float wrapper 1.0": '200 {"x":1.0}',
  "-0": '200 {"x":0}',
};

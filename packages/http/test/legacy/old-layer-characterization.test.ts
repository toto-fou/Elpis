// SPDX-License-Identifier: MIT
/** packages/http/test/legacy/old-layer-characterization.test.ts — what the Python-compatible readers (`corpsJson`, `corpsJsonValeurs`, `entrees` with `py.*`) and replies give for the matrix of request forms. */
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe as group, expect, it } from "vitest";

import { parametreChemin } from "../../src";
// eslint-disable-next-line elpis/no-python-shim -- the Python-compatible layer is the subject of this characterization
import { corpsJson, corpsJsonValeurs, entrees, py, reponseJsonPy } from "../../src/legacy";
// eslint-disable-next-line elpis/no-python-shim -- the Python-compatible layer is the subject of this characterization
import type { SchemaPy } from "../../src/legacy";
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
} from "../http-matrix";
import type { FieldKind } from "../http-matrix";

const PY_KINDS: Readonly<Record<FieldKind, SchemaPy<unknown>>> = {
  int: py.int(),
  number: py.float(),
  text: py.str(),
  bool: py.bool(),
};

function kindOf(raw: string): FieldKind {
  const kind = FIELD_KINDS.find((k) => k === raw);
  if (kind === undefined) throw new Error(`unknown kind ${raw}`);
  return kind;
}

let app: FastifyInstance;

beforeAll(async () => {
  app = await probeApp([
    route("POST", "/json", (req) => ({ seen: describe(corpsJson(req)) })),
    route("POST", "/values", (req) => ({ seen: describe(corpsJsonValeurs(req)) })),
    route("POST", "/model", (req) => ({
      seen: describe(entrees(req, { body: py.model({ n: py.int().defaut(0) }) }).body),
    })),
    route("POST", "/values-field", (req) => ({ seen: fieldOf(corpsJsonValeurs(req)) })),
    route("POST", "/model/:kind", (req) => {
      const kind = kindOf(parametreChemin(req, "kind"));
      return { seen: fieldOf(entrees(req, { body: py.model({ v: PY_KINDS[kind] }) }).body) };
    }),
    route("GET", "/query/:kind", (req) => {
      const kind = kindOf(parametreChemin(req, "kind"));
      return { seen: describe(entrees(req, { query: { v: PY_KINDS[kind] } }).query.v) };
    }),
    route("GET", "/path/int/:v", (req) => ({
      seen: describe(entrees(req, { path: { v: py.int() } }).path.v),
    })),
    route("GET", "/path/text/:v", (req) => ({
      seen: describe(entrees(req, { path: { v: py.str() } }).path.v),
    })),
    route("GET", "/reply/:name", (req) => REPLY_FORMS[parametreChemin(req, "name")]?.()),
    route("GET", "/reply-py/:name", (req, rep) =>
      reponseJsonPy(rep, REPLY_FORMS[parametreChemin(req, "name")]?.()),
    ),
  ]);
});

afterAll(async () => {
  await app.close();
});

group("old HTTP layer: whole-body forms", () => {
  it("corpsJson, corpsJsonValeurs and an entrees body model, per form", async () => {
    const table: Record<string, string[]> = {};
    for (const form of BODY_FORMS) {
      table[form.name] = [
        await post(app, "/json", form),
        await post(app, "/values", form),
        await post(app, "/model", form),
      ];
    }
    expect(table).toEqual(EXPECTED_BODY_FORMS);
  });
});

group("old HTTP layer: one body field", () => {
  it("what corpsJsonValeurs hands the route, and what a py.* model field gives", async () => {
    const table: Record<string, string[]> = {};
    for (const [name, json] of FIELD_FORMS) {
      const body = fieldBody(json);
      const row = [await post(app, "/values-field", body)];
      for (const kind of FIELD_KINDS) row.push(await post(app, `/model/${kind}`, body));
      table[name] = row;
    }
    expect(table).toEqual(EXPECTED_FIELDS);
  });

  it("a 422 item names the Pydantic type, the location, the English message and echoes the input", async () => {
    const res = await app.inject({ method: "POST", url: "/model/int", payload: { v: "abc" } });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({
      detail: [
        {
          type: "int_parsing",
          loc: ["body", "v"],
          msg: "Input should be a valid integer, unable to parse string as an integer",
          input: "abc",
        },
      ],
    });
  });
});

group("old HTTP layer: query and path parameters", () => {
  it("a query parameter v read as int, float, str and bool", async () => {
    const table: Record<string, string[]> = {};
    for (const [name, raw] of QUERY_FORMS) {
      const row: string[] = [];
      for (const kind of FIELD_KINDS)
        row.push(await get(app, `/query/${kind}${raw === null ? "" : `?${raw}`}`));
      table[name] = row;
    }
    expect(table).toEqual(EXPECTED_QUERY);
  });

  it("a path parameter v read as int and str", async () => {
    const table: Record<string, string[]> = {};
    for (const [name, segment] of PATH_FORMS) {
      const row: string[] = [];
      for (const kind of PATH_KINDS) row.push(await get(app, `/path/${kind}/${segment}`));
      table[name] = row;
    }
    expect(table).toEqual(EXPECTED_PATH);
  });

  it("a missing query parameter and an empty path segment", async () => {
    expect(await get(app, "/query/int")).toBe("422 missing@query.v");
    expect(await get(app, "/path/int/")).toBe("404 Not Found");
  });
});

group("old HTTP layer: replies", () => {
  it("a returned value (the app's serializer) and reponseJsonPy, per payload", async () => {
    const table: Record<string, string[]> = {};
    for (const name of Object.keys(REPLY_FORMS)) {
      const direct = await app.inject({ method: "GET", url: `/reply/${encodeURIComponent(name)}` });
      const python = await app.inject({ method: "GET", url: `/reply-py/${encodeURIComponent(name)}` });
      table[name] = [`${direct.statusCode} ${direct.body}`, `${python.statusCode} ${python.body}`];
    }
    expect(table).toEqual(EXPECTED_REPLIES);
  });
});

const EXPECTED_BODY_FORMS: Record<string, string[]> = {
  object: ['200 object ["n"]', '200 object ["n"]', '200 object ["n"]'],
  empty: [
    "400 Corps JSON invalide : Expecting value: line 1 column 1 (char 0)",
    "400 Corps JSON invalide : Expecting value: line 1 column 1 (char 0)",
    "422 missing@body",
  ],
  "white space only": [
    "400 Corps JSON invalide : Expecting value: line 2 column 1 (char 3)",
    "400 Corps JSON invalide : Expecting value: line 2 column 1 (char 3)",
    "422 json_invalid@body.3",
  ],
  null: ["200 null", "200 null", "422 missing@body"],
  array: ["200 array 0", "200 array 0", "422 model_attributes_type@body"],
  "invalid JSON": [
    "400 Corps JSON invalide : Expecting value: line 1 column 6 (char 5)",
    "400 Corps JSON invalide : Expecting value: line 1 column 6 (char 5)",
    "422 json_invalid@body.5",
  ],
  "not UTF-8": [
    "500 text Internal Server Error",
    "500 text Internal Server Error",
    "400 There was an error parsing the body",
  ],
  "UTF-16 with BOM": ['200 object ["n"]', '200 object ["n"]', '200 object ["n"]'],
  "UTF-16 without BOM": ['200 object ["n"]', '200 object ["n"]', '200 object ["n"]'],
  "UTF-8 BOM": ['200 object ["n"]', '200 object ["n"]', '200 object ["n"]'],
  NaN: ['200 object ["n"]', '200 object ["n"]', "500 text Internal Server Error"],
  Infinity: ['200 object ["n"]', '200 object ["n"]', "400 Paramètre hors bornes."],
  "lone surrogate value": ['200 object ["n","s"]', '200 object ["n","s"]', '200 object ["n"]'],
  "lone surrogate key": ['200 object ["n","\\udc00"]', '200 object ["n","\\udc00"]', '200 object ["n"]'],
  "surrogate pair": ['200 object ["n","s"]', '200 object ["n","s"]', '200 object ["n"]'],
  "extra key": ['200 object ["n","extra"]', '200 object ["n","extra"]', '200 object ["n"]'],
  "duplicated key": ['200 object ["n"]', '200 object ["n"]', '200 object ["n"]'],
  "text/plain": ['200 object ["n"]', '200 object ["n"]', "422 model_attributes_type@body"],
};
const EXPECTED_FIELDS: Record<string, string[]> = {
  absent: [
    "200 undefined",
    "422 missing@body.v",
    "422 missing@body.v",
    "422 missing@body.v",
    "422 missing@body.v",
  ],
  null: [
    "200 null",
    "422 int_type@body.v",
    "422 float_type@body.v",
    "422 string_type@body.v",
    "422 bool_type@body.v",
  ],
  true: ["200 boolean true", "200 number 1", "200 number 1", "422 string_type@body.v", "200 boolean true"],
  "integer 5": [
    "200 number 5",
    "200 number 5",
    "200 number 5",
    "422 string_type@body.v",
    "422 bool_parsing@body.v",
  ],
  "1.0": ["200 float 1", "200 number 1", "200 number 1", "422 string_type@body.v", "200 boolean true"],
  "1.5": [
    "200 number 1.5",
    "422 int_from_float@body.v",
    "200 number 1.5",
    "422 string_type@body.v",
    "422 bool_type@body.v",
  ],
  'numeric text "5"': [
    '200 string "5"',
    "200 number 5",
    "200 number 5",
    '200 string "5"',
    "422 bool_parsing@body.v",
  ],
  'empty text ""': [
    '200 string ""',
    "422 int_parsing@body.v",
    "422 float_parsing@body.v",
    '200 string ""',
    "422 bool_parsing@body.v",
  ],
  'text "abc"': [
    '200 string "abc"',
    "422 int_parsing@body.v",
    "422 float_parsing@body.v",
    '200 string "abc"',
    "422 bool_parsing@body.v",
  ],
  "unsafe integer": [
    "200 bigint 9007199254740993",
    "400 Paramètre hors bornes.",
    "200 number 9007199254740992",
    "422 string_type@body.v",
    "422 bool_parsing@body.v",
  ],
  array: [
    "200 array 0",
    "422 int_type@body.v",
    "422 float_type@body.v",
    "422 string_type@body.v",
    "422 bool_type@body.v",
  ],
  object: [
    "200 object []",
    "422 int_type@body.v",
    "422 float_type@body.v",
    "422 string_type@body.v",
    "422 bool_type@body.v",
  ],
};
const EXPECTED_QUERY: Record<string, string[]> = {
  "0": ["200 number 0", "200 number 0", '200 string "0"', "200 boolean false"],
  "1": ["200 number 1", "200 number 1", '200 string "1"', "200 boolean true"],
  "5": ["200 number 5", "200 number 5", '200 string "5"', "422 bool_parsing@query.v"],
  "' 5 '": ["200 number 5", "200 number 5", '200 string " 5 "', "422 bool_parsing@query.v"],
  "+5": ["200 number 5", "200 number 5", '200 string "+5"', "422 bool_parsing@query.v"],
  "5.0": ["200 number 5", "200 number 5", '200 string "5.0"', "422 bool_parsing@query.v"],
  "1_000": ["200 number 1000", "200 number 1000", '200 string "1_000"', "422 bool_parsing@query.v"],
  "-5": ["200 number -5", "200 number -5", '200 string "-5"', "422 bool_parsing@query.v"],
  "007": ["200 number 7", "200 number 7", '200 string "007"', "422 bool_parsing@query.v"],
  "1e3": ["422 int_parsing@query.v", "200 number 1000", '200 string "1e3"', "422 bool_parsing@query.v"],
  "unsafe integer": [
    "400 Paramètre hors bornes.",
    "200 number 9007199254740992",
    '200 string "9007199254740993"',
    "422 bool_parsing@query.v",
  ],
  abc: [
    "422 int_parsing@query.v",
    "422 float_parsing@query.v",
    '200 string "abc"',
    "422 bool_parsing@query.v",
  ],
  empty: [
    "422 int_parsing@query.v",
    "422 float_parsing@query.v",
    '200 string ""',
    "422 bool_parsing@query.v",
  ],
  absent: ["422 missing@query.v", "422 missing@query.v", "422 missing@query.v", "422 missing@query.v"],
  "repeated 1 then 2": ["200 number 2", "200 number 2", '200 string "2"', "422 bool_parsing@query.v"],
  inf: ["422 int_parsing@query.v", "200 number Infinity", '200 string "inf"', "422 bool_parsing@query.v"],
  nan: ["422 int_parsing@query.v", "200 number NaN", '200 string "nan"', "422 bool_parsing@query.v"],
  true: ["422 int_parsing@query.v", "422 float_parsing@query.v", '200 string "true"', "200 boolean true"],
  False: ["422 int_parsing@query.v", "422 float_parsing@query.v", '200 string "False"', "200 boolean false"],
  YES: ["422 int_parsing@query.v", "422 float_parsing@query.v", '200 string "YES"', "200 boolean true"],
  on: ["422 int_parsing@query.v", "422 float_parsing@query.v", '200 string "on"', "200 boolean true"],
  off: ["422 int_parsing@query.v", "422 float_parsing@query.v", '200 string "off"', "200 boolean false"],
  t: ["422 int_parsing@query.v", "422 float_parsing@query.v", '200 string "t"', "200 boolean true"],
  n: ["422 int_parsing@query.v", "422 float_parsing@query.v", '200 string "n"', "200 boolean false"],
  "' true'": [
    "422 int_parsing@query.v",
    "422 float_parsing@query.v",
    '200 string " true"',
    "422 bool_parsing@query.v",
  ],
  maybe: [
    "422 int_parsing@query.v",
    "422 float_parsing@query.v",
    '200 string "maybe"',
    "422 bool_parsing@query.v",
  ],
};
const EXPECTED_PATH: Record<string, string[]> = {
  "5": ["200 number 5", '200 string "5"'],
  "' 5 '": ["200 number 5", '200 string " 5 "'],
  "+5": ["200 number 5", '200 string "+5"'],
  "5.0": ["200 number 5", '200 string "5.0"'],
  "1_000": ["200 number 1000", '200 string "1_000"'],
  "-5": ["200 number -5", '200 string "-5"'],
  "unsafe integer": ["400 Paramètre hors bornes.", '200 string "9007199254740993"'],
  abc: ["422 int_parsing@path.v", '200 string "abc"'],
  true: ["422 int_parsing@path.v", '200 string "true"'],
};
const EXPECTED_REPLIES: Record<string, string[]> = {
  plain: ['200 {"a":1,"s":"é"}', '200 {"a":1,"s":"é"}'],
  NaN: ['200 {"x":null}', "500 Internal Server Error"],
  Infinity: ['200 {"x":[null]}', "500 Internal Server Error"],
  "lone surrogate": ['200 {"x":"\\ud800"}', "500 Internal Server Error"],
  bigint: ["500 Internal Server Error", '200 {"x":10}'],
  "float wrapper 1.0": ['200 {"x":1.0}', '200 {"x":1.0}'],
  "-0": ['200 {"x":0}', '200 {"x":0}'],
};

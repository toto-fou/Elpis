// SPDX-License-Identifier: MIT
/** packages/http/test/http-matrix.ts — request forms of the HTTP layer matrix and a probe app that reports what a handler saw. */
// eslint-disable-next-line elpis/no-python-shim -- the float wrapper is a value the old readers hand a route and a reply form under test
import { FlottantPy } from "@elpis/common";
import type { FastifyInstance } from "fastify";

import { creerAppHttp, Journal } from "../src";
import type { DefinitionRoute } from "../src";

export interface BodyForm {
  readonly name: string;
  readonly bytes: Buffer;
  readonly contentType?: string;
}

const utf8 = (text: string): Buffer => Buffer.from(text, "utf8");

/** Whole-body forms (study 4.8, sections 2.2 and 3); the base object is `{"n":1}`. */
export const BODY_FORMS: readonly BodyForm[] = [
  { name: "object", bytes: utf8('{"n":1}') },
  { name: "empty", bytes: Buffer.alloc(0) },
  { name: "white space only", bytes: utf8("  \n") },
  { name: "null", bytes: utf8("null") },
  { name: "array", bytes: utf8("[]") },
  { name: "invalid JSON", bytes: utf8('{"n":') },
  { name: "not UTF-8", bytes: Buffer.from([0x7b, 0x22, 0x6e, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]) },
  {
    name: "UTF-16 with BOM",
    bytes: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('{"n":1}', "utf16le")]),
  },
  { name: "UTF-16 without BOM", bytes: Buffer.from('{"n":1}', "utf16le") },
  { name: "UTF-8 BOM", bytes: Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8('{"n":1}')]) },
  { name: "NaN", bytes: utf8('{"n":NaN}') },
  { name: "Infinity", bytes: utf8('{"n":Infinity}') },
  { name: "lone surrogate value", bytes: utf8('{"n":1,"s":"\\ud800"}') },
  { name: "lone surrogate key", bytes: utf8('{"n":1,"\\udc00":1}') },
  { name: "surrogate pair", bytes: utf8('{"n":1,"s":"\\ud83d\\ude00"}') },
  { name: "extra key", bytes: utf8('{"n":1,"extra":true}') },
  { name: "duplicated key", bytes: utf8('{"n":1,"n":2}') },
  { name: "text/plain", bytes: utf8('{"n":1}'), contentType: "text/plain" },
];

/** Forms of one body field `v` (`null` text: the key is absent). */
export const FIELD_FORMS: readonly (readonly [name: string, json: string | null])[] = [
  ["absent", null],
  ["null", "null"],
  ["true", "true"],
  ["integer 5", "5"],
  ["1.0", "1.0"],
  ["1.5", "1.5"],
  ['numeric text "5"', '"5"'],
  ['empty text ""', '""'],
  ['text "abc"', '"abc"'],
  ["unsafe integer", "9007199254740993"],
  ["array", "[]"],
  ["object", "{}"],
];

export const FIELD_KINDS = ["int", "number", "text", "bool"] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

/** Raw query-string forms of a parameter `v`, as the client sends them (`null`: no `v` at all). */
export const QUERY_FORMS: readonly (readonly [name: string, raw: string | null])[] = [
  ["5", "v=5"],
  ["' 5 '", "v=%205%20"],
  ["+5", "v=%2B5"],
  ["5.0", "v=5.0"],
  ["1_000", "v=1_000"],
  ["-5", "v=-5"],
  ["007", "v=007"],
  ["1e3", "v=1e3"],
  ["unsafe integer", "v=9007199254740993"],
  ["abc", "v=abc"],
  ["empty", "v="],
  ["absent", null],
  ["repeated 1 then 2", "v=1&v=2"],
  ["inf", "v=inf"],
  ["nan", "v=nan"],
  ["true", "v=true"],
  ["False", "v=False"],
  ["YES", "v=YES"],
  ["on", "v=on"],
  ["off", "v=off"],
  ["t", "v=t"],
  ["n", "v=n"],
  ["0", "v=0"],
  ["1", "v=1"],
  ["' true'", "v=%20true"],
  ["maybe", "v=maybe"],
];

/** Raw path segments of a parameter `v`. */
export const PATH_FORMS: readonly (readonly [name: string, segment: string])[] = [
  ["5", "5"],
  ["' 5 '", "%205%20"],
  ["+5", "+5"],
  ["5.0", "5.0"],
  ["1_000", "1_000"],
  ["-5", "-5"],
  ["unsafe integer", "9007199254740993"],
  ["abc", "abc"],
  ["true", "true"],
];

export const PATH_KINDS = ["int", "text"] as const;
export type PathKind = (typeof PATH_KINDS)[number];

/** Reply payloads whose serialization the layer decides. */
export const REPLY_FORMS: Readonly<Record<string, () => unknown>> = {
  plain: () => ({ a: 1, s: "é" }),
  NaN: () => ({ x: Number.NaN }),
  Infinity: () => ({ x: [Infinity] }),
  "lone surrogate": () => ({ x: "\ud800" }),
  bigint: () => ({ x: 10n }),
  "float wrapper 1.0": () => ({ x: new FlottantPy(1) }),
  "-0": () => ({ x: -0 }),
};

/** What a handler saw, as one short text: type tag then value. */
export function describe(v: unknown): string {
  if (v === undefined) return "undefined";
  if (v === null) return "null";
  if (typeof v === "bigint") return `bigint ${v}`;
  if (v instanceof FlottantPy) return `float ${v.valeur}`;
  if (Buffer.isBuffer(v)) return `bytes ${v.length}`;
  if (typeof v === "number") return `number ${Object.is(v, -0) ? "-0" : String(v)}`;
  if (typeof v === "string") return `string ${JSON.stringify(v)}`;
  if (typeof v === "boolean") return `boolean ${v}`;
  if (Array.isArray(v)) return `array ${v.length}`;
  if (typeof v === "object") return `object ${JSON.stringify(Object.keys(v))}`;
  return typeof v;
}

/** The field `v` of an object, or what the value is when it has none. */
export function fieldOf(v: unknown): string {
  return v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof FlottantPy)
    ? describe((v as Record<string, unknown>)["v"])
    : `no field (${describe(v)})`;
}

export const silentJournal = new Journal({ niveau: "silent", sortie: () => undefined });

/** A throw-away app of the real HTTP layer serving `routes` (public access, mode "test"). */
export function probeApp(routes: readonly DefinitionRoute<"test", "public">[]): Promise<FastifyInstance> {
  return creerAppHttp<"test", "public">({
    mode: "test",
    journal: silentJournal,
    familles: [{ nom: "probe", routes }],
  });
}

/** A route of the probe app. */
export function route(
  methode: "GET" | "POST",
  chemin: string,
  traiter: DefinitionRoute<"test", "public">["traiter"],
): DefinitionRoute<"test", "public"> {
  return { methode, chemin, processus: ["test"], acces: "public", traiter };
}

interface ValidationItem {
  readonly type: string;
  readonly loc: readonly (string | number)[];
  readonly msg: string;
}

function isItemList(v: unknown): v is ValidationItem[] {
  return Array.isArray(v) && v.every((i) => i !== null && typeof i === "object" && "loc" in i);
}

/** Status and what decides it: the handler's `seen` text (200), the 422 items, the `detail` text, or a non-JSON body. */
export function outcomeOf(
  res: { statusCode: number; body: string; headers: Record<string, unknown> },
  withMessages = false,
): string {
  const type = String(res.headers["content-type"] ?? "");
  if (!type.includes("json")) return `${res.statusCode} text ${res.body}`;
  const body: unknown = JSON.parse(res.body);
  if (body === null || typeof body !== "object") return `${res.statusCode} ${res.body}`;
  if (res.statusCode === 200 && "seen" in body) return `200 ${String(body.seen)}`;
  if (!("detail" in body)) return `${res.statusCode} ${res.body}`;
  const detail = body.detail;
  if (isItemList(detail)) {
    const items = detail.map((i) => `${i.type}@${i.loc.join(".")}${withMessages ? ` "${i.msg}"` : ""}`);
    return `${res.statusCode} ${items.join(" ")}`;
  }
  return `${res.statusCode} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`;
}

/** POST `bytes` to `url` (`application/json` unless the form says otherwise) and return its outcome. */
export async function post(
  app: FastifyInstance,
  url: string,
  form: BodyForm,
  withMessages = false,
): Promise<string> {
  const res = await app.inject({
    method: "POST",
    url,
    payload: form.bytes,
    headers: { "content-type": form.contentType ?? "application/json" },
  });
  return outcomeOf(res, withMessages);
}

/** GET `url` and return its outcome. */
export async function get(app: FastifyInstance, url: string, withMessages = false): Promise<string> {
  return outcomeOf(await app.inject({ method: "GET", url }), withMessages);
}

/** The body form `{"v": <json>}`, or `{}` when the field is absent. */
export function fieldBody(json: string | null): BodyForm {
  return { name: "field", bytes: utf8(json === null ? "{}" : `{"v":${json}}`) };
}

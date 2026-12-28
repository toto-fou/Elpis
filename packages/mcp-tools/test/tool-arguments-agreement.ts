// SPDX-License-Identifier: MIT
/** packages/mcp-tools/test/tool-arguments-agreement.ts — checks a tool's argument schema against the JSON Schema published to the model (names, values of each published type and enum, defaults, required and unknown arguments, `null` where published; values of the other types, numbers outside the published bounds, `null` elsewhere and text outside an enum refused; the lax forms accepted); the tests of each family call it. */
import { isDeepStrictEqual } from "node:util";

import type { Dict } from "@elpis/common";

import { publishedSchema } from "../src/published-schema";
import { readToolArguments } from "../src/tool-arguments-schema";
import type { ToolArgumentsSchema } from "../src/tool-arguments-schema";

const isObject = (v: unknown): v is Dict => v !== null && typeof v === "object" && !Array.isArray(v);

/** The published variants of a property: its `anyOf` branches, or itself. */
const variants = (p: Dict): Dict[] => (Array.isArray(p["anyOf"]) ? p["anyOf"].filter(isObject) : [p]);

/** The JSON types a property is published with (`null` included). */
const typesOf = (p: Dict): Set<string> =>
  new Set(variants(p).flatMap((b) => [b["type"]].flat().filter((t): t is string => typeof t === "string")));

/** A value the published schema of `p` allows: its first enum value, its default, its minimum, else one of its first non-null type. */
function sample(p: Dict): unknown {
  if (Array.isArray(p["enum"]) && p["enum"].length > 0) return p["enum"][0];
  if (Object.hasOwn(p, "default") && p["default"] !== null) return p["default"];
  const branch = variants(p).find((b) => b["type"] !== "null") ?? p;
  const type = Array.isArray(branch["type"]) ? branch["type"][0] : branch["type"];
  if (type === "integer" || type === "number")
    return typeof branch["minimum"] === "number" ? branch["minimum"] : type === "integer" ? 1 : 1.5;
  if (type === "boolean") return true;
  if (type === "array") return [];
  if (type === "object") return {};
  return "x";
}

/** One value of each JSON type, none of them a lax form of another type. */
const PROBES: readonly (readonly [string, unknown])[] = [
  ["string", "__probe__"],
  ["integer", 7],
  ["number", 1.5],
  ["boolean", true],
  ["array", []],
  ["object", {}],
];

/** The lax forms every family reads for a published type (the boundary's `integer()`, `number()`, `boolean()`), built from a published value. */
const LAX: Readonly<Record<string, (published: unknown) => readonly unknown[]>> = {
  integer: (v) => [String(v), ` ${String(v)} `, `${String(v)}.0`],
  number: (v) => [String(v)],
  boolean: () => ["true", "no", 1, 0],
};

/** Whether a probe of JSON type `probe` is a value of one of the `published` types (an integer is a number). */
const allowed = (probe: string, published: ReadonlySet<string>): boolean =>
  published.has(probe) || (probe === "integer" && published.has("number"));

const UNKNOWN = "__unpublished_argument__";

/** Every way `schema` disagrees with the published JSON Schema `published` of the same tool; empty when they agree. */
export function argumentsDisagreements(published: unknown, schema: ToolArgumentsSchema): string[] {
  if (!isObject(published) || !isObject(published["properties"])) return ["published schema: no properties"];
  const props = published["properties"];
  const required = Array.isArray(published["required"]) ? published["required"].map(String) : [];
  const declared = Object.keys(schema.shape);
  const out: string[] = [
    ...Object.keys(props)
      .filter((k) => !declared.includes(k))
      .map((k) => `${k}: published, not in the schema`),
    ...declared.filter((k) => !Object.hasOwn(props, k)).map((k) => `${k}: in the schema, not published`),
  ];
  const property = (k: string): Dict => {
    const p = props[k];
    return isObject(p) ? p : {};
  };
  const base: Dict = Object.fromEntries(required.map((k) => [k, sample(property(k))]));
  const read = (args: Dict): ReturnType<typeof readToolArguments> => readToolArguments(schema, args);
  const parsed = read(base);
  if (!parsed.ok)
    return [...out, `required arguments with published values refused: ${JSON.stringify(parsed.issues)}`];
  for (const k of required) {
    const { [k]: _absent, ...rest } = base;
    const r = read(rest);
    if (r.ok || !r.issues.some((i) => i.problem === "required" && isDeepStrictEqual(i.path, [k])))
      out.push(`${k}: published as required, accepted when absent`);
  }
  for (const k of Object.keys(props).filter((x) => declared.includes(x))) {
    const p = property(k);
    const enumValues = Array.isArray(p["enum"]) ? p["enum"] : null;
    if (!required.includes(k) && Object.hasOwn(p, "default")) {
      const absent: unknown = parsed.value[k];
      if (!isDeepStrictEqual(absent, p["default"]))
        out.push(
          `${k}: absent gives ${JSON.stringify(absent)}, published default ${JSON.stringify(p["default"])}`,
        );
    }
    const types = typesOf(p);
    const values = new Set([sample(p), ...(enumValues ?? [])]);
    if (types.has("null")) values.add(null);
    for (const v of values) {
      const r = read({ ...base, [k]: v });
      if (!r.ok) out.push(`${k}: published value ${JSON.stringify(v)} refused`);
      else if (enumValues?.includes(v) === true && r.value[k] !== v)
        out.push(`${k}: published value ${JSON.stringify(v)} read as ${JSON.stringify(r.value[k])}`);
    }
    const accepts = (v: unknown): boolean => read({ ...base, [k]: v }).ok;
    const refusedForms: unknown[] = [];
    if (types.size > 0 && !types.has("null")) refusedForms.push(null);
    for (const [type, probe] of PROBES) if (types.size > 0 && !allowed(type, types)) refusedForms.push(probe);
    for (const b of variants(p).filter((x) => x["type"] === "integer" || x["type"] === "number")) {
      const step = b["type"] === "integer" ? 1 : 0.5;
      if (typeof b["minimum"] === "number") refusedForms.push(b["minimum"] - step);
      if (typeof b["maximum"] === "number") refusedForms.push(b["maximum"] + step);
    }
    const items = isObject(p["items"]) ? typesOf(p["items"]) : new Set<string>();
    if (types.has("array") && items.size > 0)
      refusedForms.push(...PROBES.filter(([type]) => !allowed(type, items)).map(([, probe]) => [probe]));
    if (enumValues !== null) {
      refusedForms.push("__not_listed__");
      for (const v of enumValues.filter((x): x is string => typeof x === "string"))
        refusedForms.push(...[` ${v}`, v.toUpperCase()].filter((x) => !enumValues.includes(x)));
      const choices = variants(publishedSchema(schema.shape[k]!)).find((b) => Array.isArray(b["enum"]))?.[
        "enum"
      ];
      if (Array.isArray(choices) && !isDeepStrictEqual(new Set(choices), new Set(enumValues)))
        out.push(`${k}: schema values ${JSON.stringify(choices)}, published ${JSON.stringify(enumValues)}`);
    }
    for (const v of refusedForms)
      if (accepts(v)) out.push(`${k}: ${JSON.stringify(v)} accepted, not published`);
    for (const type of types)
      for (const v of enumValues === null ? (LAX[type]?.(sample(p)) ?? []) : [])
        if (!accepts(v)) out.push(`${k}: lax form ${JSON.stringify(v)} refused`);
  }
  const extra = read({ ...base, [UNKNOWN]: 1 });
  const refusesUnknown = !extra.ok && extra.issues.some((i) => i.problem === "unknown");
  if (published["additionalProperties"] === false && !refusesUnknown)
    out.push("unknown arguments: published as refused, accepted");
  if (published["additionalProperties"] !== false && refusesUnknown)
    out.push("unknown arguments: published as allowed, refused");
  return out;
}

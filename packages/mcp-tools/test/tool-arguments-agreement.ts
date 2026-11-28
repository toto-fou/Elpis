// SPDX-License-Identifier: MIT
/** packages/mcp-tools/test/tool-arguments-agreement.ts — checks a tool's argument schema against the JSON Schema published to the model (names, values of each published type and enum, defaults, required and unknown arguments, `null` where published); the tests of each family call it. */
import { isDeepStrictEqual } from "node:util";

import type { Dict } from "@elpis/common";

import { readToolArguments } from "../src/tool-arguments-schema";
import type { ToolArgumentsSchema } from "../src/tool-arguments-schema";

const isObject = (v: unknown): v is Dict => v !== null && typeof v === "object" && !Array.isArray(v);

/** The published variants of a property: its `anyOf` branches, or itself. */
const variants = (p: Dict): Dict[] => (Array.isArray(p["anyOf"]) ? p["anyOf"].filter(isObject) : [p]);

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
    if (!required.includes(k) && Object.hasOwn(p, "default")) {
      const absent: unknown = parsed.value[k];
      if (!isDeepStrictEqual(absent, p["default"]))
        out.push(
          `${k}: absent gives ${JSON.stringify(absent)}, published default ${JSON.stringify(p["default"])}`,
        );
    }
    const values = new Set([sample(p), ...(Array.isArray(p["enum"]) ? p["enum"] : [])]);
    if (variants(p).some((b) => b["type"] === "null")) values.add(null);
    for (const v of values) {
      const r = read({ ...base, [k]: v });
      if (!r.ok) out.push(`${k}: published value ${JSON.stringify(v)} refused`);
      else if (Array.isArray(p["enum"]) && p["enum"].includes(v) && r.value[k] !== v)
        out.push(`${k}: published value ${JSON.stringify(v)} read as ${JSON.stringify(r.value[k])}`);
    }
  }
  const extra = read({ ...base, [UNKNOWN]: 1 });
  const refusesUnknown = !extra.ok && extra.issues.some((i) => i.problem === "unknown");
  if (published["additionalProperties"] === false && !refusesUnknown)
    out.push("unknown arguments: published as refused, accepted");
  if (published["additionalProperties"] !== false && refusesUnknown)
    out.push("unknown arguments: published as allowed, refused");
  return out;
}

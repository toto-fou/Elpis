// SPDX-License-Identifier: MIT
/** packages/mcp-tools/src/published-schema.ts — the JSON Schema the model receives for a schema of ours: written once, on the reader itself. Key order is part of the text the model reads. */
import type { Dict } from "@elpis/common";
import type { z } from "zod";

/** The JSON Schema each reader publishes, by definition (`.describe()` clones a schema and keeps its definition). */
const PUBLISHED = new WeakMap<object, Dict>();

/** `schema`, published to the model as `json`, as written. */
export function published<S extends z.core.$ZodType>(json: Dict, schema: S): S {
  PUBLISHED.set(schema._zod.def, json);
  return schema;
}

const sorted = (json: Dict): Dict =>
  Object.fromEntries(Object.entries(json).sort(([a], [b]) => (a < b ? -1 : 1)));

interface Definition {
  readonly type: string;
  readonly shape?: Readonly<Record<string, z.core.$ZodType>>;
  readonly catchall?: z.core.$ZodType;
  readonly innerType?: z.core.$ZodType;
  readonly in?: z.core.$ZodType;
  readonly defaultValue?: unknown;
}

/** The JSON Schema of an object, or of a modifier (`.default()`, `.nullable()`, `.optional()`, `.transform()`) around a reader. */
function derived({ type, shape, catchall, innerType, in: source, defaultValue }: Definition): Dict {
  if (shape !== undefined) {
    const properties = Object.fromEntries(Object.entries(shape).map(([k, s]) => [k, publishedSchema(s)]));
    const required = Object.keys(shape).filter(
      (k) => !Object.hasOwn(properties[k] ?? {}, "default") && shape[k]?._zod.def.type !== "optional",
    );
    return {
      ...(catchall ? { additionalProperties: catchall._zod.def.type !== "never" } : {}),
      properties,
      ...(required.length > 0 ? { required } : {}),
      type: "object",
    };
  }
  if (source !== undefined) return publishedSchema(source);
  if (innerType === undefined) return {};
  const inner = publishedSchema(innerType);
  if (type === "default") return sorted({ ...inner, default: defaultValue });
  return type === "nullable" ? { anyOf: [inner, { type: "null" }] } : inner;
}

/** The JSON Schema the model receives for `schema`, its `.describe()` text included. */
export function publishedSchema(schema: z.core.$ZodType): Dict {
  const json = PUBLISHED.get(schema._zod.def) ?? derived(schema._zod.def as Definition);
  const { description } = schema as z.ZodType;
  return description === undefined ? json : sorted({ ...json, description });
}

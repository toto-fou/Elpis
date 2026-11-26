// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/fs/yaml-read.ts — YAML 1.1 reading shared by `read_file format=yaml` and the code tool: `yaml` package options, document parsing, JS value with non-string keys kept. */
import { parseAllDocuments } from "yaml";
import type { Document, ParseOptions, ScalarTag, Tags, ToJSOptions } from "yaml";

const BOOL_TAG = "tag:yaml.org,2002:bool";
const DROPPED_TAGS: ReadonlySet<string> = new Set([
  "tag:yaml.org,2002:omap",
  "tag:yaml.org,2002:pairs",
  "tag:yaml.org,2002:set",
]);
const TRUE_WORD = /^(?:yes|true|on)$/iu;

/** Booleans as in the files this tool has always read: yes/no/on/off/true/false in any case (the `yaml` 1.1 schema also takes `y` and `n`, which would turn a `y:` key into `true`). */
const boolTag: ScalarTag = {
  identify: (value) => typeof value === "boolean",
  default: true,
  tag: BOOL_TAG,
  test: /^(?:yes|Yes|YES|no|No|NO|true|True|TRUE|false|False|FALSE|on|On|ON|off|Off|OFF)$/u,
  resolve: (text) => TRUE_WORD.test(text),
  stringify: ({ source, value }) => (typeof source === "string" ? source : value ? "true" : "false"),
};

const tagName = (t: Tags[number]): string | undefined => (typeof t === "string" ? undefined : t.tag);

/** Plain maps only: no `!!omap`, `!!pairs` or `!!set` (a map written back must stay a map). */
export const YAML_TAGS = (tags: Tags): Tags =>
  tags.filter((t) => !DROPPED_TAGS.has(tagName(t) ?? "")).map((t) => (tagName(t) === BOOL_TAG ? boolTag : t));

export const YAML_PARSE_OPTIONS: ParseOptions = { version: "1.1", intAsBigInt: true };

const MAX_ALIAS_COUNT = 10_000;
const TO_JS_OPTIONS: ToJSOptions = { mapAsMap: true, maxAliasCount: MAX_ALIAS_COUNT };

/** Every document of `text`, parse errors and warnings left in `doc.errors` / `doc.warnings`. */
export function parseYamlDocuments(text: string): Document.Parsed[] {
  return parseAllDocuments(text, { ...YAML_PARSE_OPTIONS, customTags: YAML_TAGS });
}

/** A document that parses but cannot become a value: bad merge source, alias bomb, nesting too deep. */
export class YamlValueError extends Error {}

/** JS value of a document: maps as `Map` (keys keep their type), integers as `bigint`, aliases resolved and capped. */
export function yamlValue(doc: Document): unknown {
  try {
    return doc.toJS(TO_JS_OPTIONS);
  } catch (e) {
    if (e instanceof Error) throw new YamlValueError(e.message, { cause: e });
    throw e;
  }
}

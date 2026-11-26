// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/fs/yaml-read.ts — the one place that sets the `yaml` package up for `read_file format=yaml` and the code tool outline: YAML 1.1 (`on:` is a boolean key in the files read), integers as bigint, maps kept as `Map`. */
import { parseAllDocuments } from "yaml";
import type { Document, Tags } from "yaml";

const DROPPED_TAGS: ReadonlySet<string> = new Set([
  "tag:yaml.org,2002:omap",
  "tag:yaml.org,2002:pairs",
  "tag:yaml.org,2002:set",
]);

/** YAML 1.1 schema without `!!omap`, `!!pairs`, `!!set`: with them a `Map` is written back as `!!omap`. */
export const YAML_TAGS = (tags: Tags): Tags =>
  tags.filter((t) => typeof t === "string" || !DROPPED_TAGS.has(t.tag));

export const YAML_OPTIONS = { version: "1.1", intAsBigInt: true, customTags: YAML_TAGS } as const;

/** Every document of `text`, parse errors and warnings left in `doc.errors` / `doc.warnings`. */
export function parseYamlDocuments(text: string): Document.Parsed[] {
  return parseAllDocuments(text, YAML_OPTIONS);
}

/** JS value of a document (maps as `Map`: keys keep their type); throws on a bad merge source, an alias bomb, excess nesting. */
export function yamlValue(doc: Document): unknown {
  return doc.toJS({ mapAsMap: true, maxAliasCount: 10_000 });
}

// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/fs/yaml-read.ts — the one place that sets the `yaml` package up for `read_file format=yaml` and the code tool outline: library defaults (YAML 1.2), integers as bigint, maps kept as `Map`. */
import { parseAllDocuments } from "yaml";
import type { Document } from "yaml";

/** Every document of `text`, parse errors and warnings left in `doc.errors` / `doc.warnings`. */
export function parseYamlDocuments(text: string): Document.Parsed[] {
  return parseAllDocuments(text, { intAsBigInt: true });
}

/** JS value of a document (maps as `Map`: keys keep their type); throws on a bad merge source, an alias bomb, excess nesting. */
export function yamlValue(doc: Document): unknown {
  return doc.toJS({ mapAsMap: true, maxAliasCount: 10_000 });
}

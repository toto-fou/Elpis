// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/fs/structured-view.ts — pretty views for `read_file format=json|yaml`: returned only when faithful to the file, otherwise the raw text with a one-line note. */
import { isDeepStrictEqual } from "node:util";

import { stringify } from "yaml";

import { parseYamlDocuments, YAML_PARSE_OPTIONS, YAML_TAGS, YamlValueError, yamlValue } from "./yaml-read";

export type StructuredView =
  | { readonly kind: "pretty"; readonly content: string }
  | { readonly kind: "raw"; readonly note: string; readonly valid: boolean };

const rawView = (note: string, valid: boolean): StructuredView => ({ kind: "raw", note, valid });

/** Layout of the normalised view: sequences flush with their key, single quotes, long lines not folded. */
const YAML_DUMP_STYLE = { indentSeq: false, singleQuote: true, lineWidth: 0 } as const;

const INDEX_KEY = /^(?:0|[1-9]\d{0,9})$/u;

/** `JSON.stringify(v, null, 2)` when the file reads back exactly as written (numbers, key order), else the raw text and why. */
export function jsonView(text: string): StructuredView {
  let reason: string | undefined;
  let value: unknown;
  try {
    value = JSON.parse(text, (_key: string, v: unknown, context?: { source?: string }): unknown => {
      if (reason !== undefined) return v;
      if (typeof v === "number") {
        const written = context?.source;
        if (written !== JSON.stringify(v))
          reason = `The number ${written ?? "?"} would not be written back as is.`;
      } else if (typeof v === "object" && v !== null && !Array.isArray(v)) {
        const keys = Object.keys(v);
        if (keys.length > 1 && keys.some((k) => INDEX_KEY.test(k)))
          reason = "Integer-like object keys would be reordered.";
      }
      return v;
    });
  } catch (e) {
    if (e instanceof SyntaxError) return rawView(`Not valid JSON: ${e.message}`, false);
    if (e instanceof RangeError) return rawView("JSON nested too deeply for a pretty view.", true);
    throw e;
  }
  if (reason !== undefined) return rawView(`Raw text shown. ${reason}`, true);
  return { kind: "pretty", content: JSON.stringify(value, null, 2) };
}

/** First line of a `yaml` diagnostic with its trailing position removed. */
const firstLine = (message: string): string =>
  (message.split("\n")[0] ?? "").replace(/ at line \d+, column \d+:?$/u, "");

/** Normalised YAML dump when the single document parses cleanly and dumping then re-parsing gives the same value, else the raw text and why. */
export function yamlView(text: string): StructuredView {
  try {
    const docs = parseYamlDocuments(text);
    for (const doc of docs) {
      const error = doc.errors[0];
      if (error !== undefined) {
        const line = error.linePos?.[0].line;
        return rawView(`Not valid YAML: ${firstLine(error.message)}${line ? ` (line ${line})` : ""}`, false);
      }
      const warning = doc.warnings[0];
      if (warning !== undefined)
        return rawView(`Raw text shown. YAML warning: ${firstLine(warning.message)}`, true);
    }
    const [doc, ...others] = docs;
    if (doc === undefined) return rawView("Raw text shown. The file holds no YAML document.", true);
    if (others.length > 0) return rawView("Raw text shown. The file holds several YAML documents.", true);
    const value = yamlValue(doc);
    const dumped = stringify(value, { ...YAML_PARSE_OPTIONS, ...YAML_DUMP_STYLE, customTags: YAML_TAGS });
    const [again, ...extra] = parseYamlDocuments(dumped);
    const same =
      again !== undefined &&
      extra.length === 0 &&
      again.errors.length === 0 &&
      again.warnings.length === 0 &&
      isDeepStrictEqual(yamlValue(again), value);
    if (!same)
      return rawView("Raw text shown. The normalised YAML would not read back as the same value.", true);
    return { kind: "pretty", content: dumped };
  } catch (e) {
    if (e instanceof YamlValueError)
      return rawView(`Raw text shown. YAML cannot be read as a value: ${e.message}`, true);
    if (e instanceof RangeError)
      return rawView(`Raw text shown. YAML nested too deeply for a pretty view (${e.message}).`, true);
    throw e;
  }
}

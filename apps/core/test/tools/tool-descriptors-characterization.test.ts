// SPDX-License-Identifier: MIT
/** apps/core/test/tools/tool-descriptors-characterization.test.ts — pins how tool descriptors listed by MCP servers are read: categories, annotations, policy, the model-facing schema, the catalogue verdicts and the OpenAPI view. A `*_CHANGED` table holds the rows the typed reader reads differently from the recorded form, each under the reason. */
import "../moteur-environnement";
import { DOSSIER_MOTEUR } from "../moteur-environnement";

import { mkdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { toolCallResultSchema } from "@elpis/mcp";
import type { PoolMcp } from "@elpis/mcp";

import { collectMcpTools } from "../../src/tools/catalogue";
import {
  extractAnnotations,
  extractCategory,
  extractPolicy,
  getHiddenCategories,
  ingestTools,
  normalizeDescriptor,
  reinitialiserRegistre,
  toolInfo,
  toolsDeniedFor,
} from "../../src/tools/categories";
import { mcpToolToOpenai } from "../../src/tools/mcp/clients";
import { buildSpec, clearCache, familyTools, responseValue, validationErrors } from "../../src/tools/openapi";
import { installerManifesteMcp } from "../../src/tools/ports";
import { readToolDescriptors } from "../../src/tools/tool-descriptor-schema";
import { toolTraits } from "../../src/tools/traits";

type Dict = Record<string, unknown>;
type Row = [string, unknown, unknown];

const DIR = path.join(DOSSIER_MOTEUR, "descriptors");
mkdirSync(DIR, { recursive: true });
let n = 0;
const freshRegistry = (): void => reinitialiserRegistre({ cheminCache: path.join(DIR, `cache-${++n}.json`) });

function outcome(f: () => unknown): unknown {
  try {
    return { v: f() };
  } catch (e) {
    return { e: e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 120) : String(e) };
  }
}

/** Non-finite numbers are not JSON: they travel as `{ $num }`. */
function jsonable(v: unknown): unknown {
  return JSON.parse(
    JSON.stringify(v, (_k, x: unknown) =>
      typeof x === "number" && !Number.isFinite(x) ? { $num: String(x) } : x,
    ),
  );
}

/** The outcome of `f` on the descriptor `raw` stands for; `"SKIPPED"` when it does not read as a tool. */
function onTool(
  raw: unknown,
  f: (tool: NonNullable<ReturnType<typeof readToolDescriptors>[number]>) => unknown,
): unknown {
  const [tool] = readToolDescriptors([raw], "characterization");
  return tool === undefined ? "SKIPPED" : f(tool);
}

installerManifesteMcp({ defaultOnCategories: () => [] });

// category, annotations, policy and traits of one descriptor: label, descriptor, outcomes
// prettier-ignore
const EXTRACT: Row[] = [
  ["real fs tool", {"name": "read_file", "title": "Read File", "description": "d", "inputSchema": {"type": "object"}, "annotations": {"title": "Read", "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false}, "_meta": {"category": {"name": "fs", "label": "Fichiers", "icon": "ph-folder", "color": "orange"}, "policy": {"serial": true, "prune": "diff", "replay_safe": false}, "fastmcp": {"tags": ["fs"]}}}, {"category": {"v": ["fs", {"name": "fs", "label": "Fichiers", "icon": "ph-folder", "color": "orange"}]}, "annotations": {"v": {"title": "Read", "read_only": true}}, "policy": {"v": {"serial": true, "replay_safe": false, "prune": "diff"}}, "traits": {"v": {"s": false, "r": true, "ro": true, "m": false}}}],
  ["_meta category text", {"name": "x", "_meta": {"category": "Shell "}}, {"category": {"v": ["shell", null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["_meta category object, name padded", {"name": "x", "_meta": {"category": {"name": " FS "}}}, {"category": {"v": ["fs", {"name": " FS "}]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["_meta category object, blank name", {"name": "x", "_meta": {"category": {"name": "   "}}}, {"category": {"v": ["", {"name": "   "}]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["_meta category object, no name", {"name": "x", "_meta": {"category": {"label": "L"}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["_meta category empty object", {"name": "x", "_meta": {"category": {}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["_meta category empty text", {"name": "x", "_meta": {"category": ""}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["_meta category null", {"name": "x", "_meta": {"category": null}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["_meta category number", {"name": "x", "_meta": {"category": 5}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["_meta category list", {"name": "x", "_meta": {"category": ["fs"]}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["_meta category object, name number", {"name": "x", "_meta": {"category": {"name": 5}}}, {"category": {"v": ["5", {"name": 5}]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["_meta category object, name null", {"name": "x", "_meta": {"category": {"name": null}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["_meta only fastmcp tags", {"name": "x", "_meta": {"fastmcp": {"tags": ["fs"]}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["_meta._fastmcp.category text", {"name": "x", "_meta": {"_fastmcp": {"category": "Chart"}}}, {"category": {"v": ["chart", null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["_meta._fastmcp.category object", {"name": "x", "_meta": {"category": null, "_fastmcp": {"category": {"name": "Office", "hidden": true}}}}, {"category": {"v": ["office", {"name": "Office", "hidden": true}]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["_meta._fastmcp not an object", {"name": "x", "_meta": {"_fastmcp": "x", "category": ""}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["meta alias", {"name": "x", "meta": {"category": {"name": "git"}}}, {"category": {"v": ["git", {"name": "git"}]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["meta and _meta", {"name": "x", "meta": {"category": "a"}, "_meta": {"category": "b"}}, {"category": {"v": ["a", null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["meta empty object, _meta set", {"name": "x", "meta": {}, "_meta": {"category": "desktop"}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["meta null, _meta set", {"name": "x", "meta": null, "_meta": {"category": "desktop"}}, {"category": {"v": ["desktop", null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["meta text", {"name": "x", "meta": "texte", "tags": ["memory"]}, {"category": {"v": ["memory", null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["_meta text", {"name": "x", "_meta": "texte"}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["_meta list", {"name": "x", "_meta": [1]}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["tags list", {"name": "x", "tags": ["memory", "git"]}, {"category": {"v": ["git", null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["tags list, mixed items", {"name": "x", "tags": ["Zeta", " ", "alpha", "FS"]}, {"category": {"v": ["fs", null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["tags list with null and number", {"name": "x", "tags": [null, 3, "b"]}, {"category": {"v": ["3", null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["tags text", {"name": "x", "tags": "fs"}, {"category": {"v": ["f", null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["tags object", {"name": "x", "tags": {"git": 1, "fs": 2}}, {"category": {"v": ["fs", null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["tags number", {"name": "x", "tags": 5}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["tags empty", {"name": "x", "tags": []}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["tags known and unknown", {"name": "x", "tags": ["zz", "Browser"]}, {"category": {"v": ["browser", null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["nothing", {"name": "x"}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["annotations title padded", {"name": "x", "annotations": {"title": "  Lire   un\tfichier\n "}}, {"category": {"v": [null, null]}, "annotations": {"v": {"title": "Lire un fichier"}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["annotations title long", {"name": "x", "annotations": {"title": "ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab "}}, {"category": {"v": [null, null]}, "annotations": {"v": {"title": "ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab ab"}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["annotations title blank", {"name": "x", "annotations": {"title": "   "}}, {"category": {"v": [null, null]}, "annotations": {"v": {"title": ""}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["annotations title empty", {"name": "x", "annotations": {"title": ""}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["annotations title null", {"name": "x", "annotations": {"title": null}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["annotations title number", {"name": "x", "annotations": {"title": 5}}, {"category": {"v": [null, null]}, "annotations": {"v": {"title": "5"}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["annotations title zero", {"name": "x", "annotations": {"title": 0}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["annotations title list", {"name": "x", "annotations": {"title": ["a", "b"]}}, {"category": {"v": [null, null]}, "annotations": {"v": {"title": "['a', 'b']"}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["annotations title FS control", {"name": "x", "annotations": {"title": "a\u001cb c"}}, {"category": {"v": [null, null]}, "annotations": {"v": {"title": "a b c"}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["annotations title NBSP and BOM", {"name": "x", "annotations": {"title": "a\u00a0b\ufeffc"}}, {"category": {"v": [null, null]}, "annotations": {"v": {"title": "a b\ufeffc"}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["readOnlyHint true", {"name": "x", "annotations": {"readOnlyHint": true}}, {"category": {"v": [null, null]}, "annotations": {"v": {"read_only": true}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": true, "m": false}}}],
  ["readOnlyHint false", {"name": "x", "annotations": {"readOnlyHint": false}}, {"category": {"v": [null, null]}, "annotations": {"v": {"read_only": false}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": true}}}],
  ["readOnlyHint 1", {"name": "x", "annotations": {"readOnlyHint": 1}}, {"category": {"v": [null, null]}, "annotations": {"v": {"read_only": true}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": true, "m": false}}}],
  ["readOnlyHint 0", {"name": "x", "annotations": {"readOnlyHint": 0}}, {"category": {"v": [null, null]}, "annotations": {"v": {"read_only": false}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": true}}}],
  ["readOnlyHint text false", {"name": "x", "annotations": {"readOnlyHint": "false"}}, {"category": {"v": [null, null]}, "annotations": {"v": {"read_only": true}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": true, "m": false}}}],
  ["readOnlyHint text empty", {"name": "x", "annotations": {"readOnlyHint": ""}}, {"category": {"v": [null, null]}, "annotations": {"v": {"read_only": false}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": true}}}],
  ["readOnlyHint text yes", {"name": "x", "annotations": {"readOnlyHint": "yes"}}, {"category": {"v": [null, null]}, "annotations": {"v": {"read_only": true}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": true, "m": false}}}],
  ["readOnlyHint null", {"name": "x", "annotations": {"readOnlyHint": null}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["readOnlyHint empty list", {"name": "x", "annotations": {"readOnlyHint": []}}, {"category": {"v": [null, null]}, "annotations": {"v": {"read_only": false}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": true}}}],
  ["readOnlyHint empty object", {"name": "x", "annotations": {"readOnlyHint": {}}}, {"category": {"v": [null, null]}, "annotations": {"v": {"read_only": false}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": true}}}],
  ["read_only_hint true", {"name": "x", "annotations": {"read_only_hint": true}}, {"category": {"v": [null, null]}, "annotations": {"v": {"read_only": true}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": true, "m": false}}}],
  ["readOnlyHint null, read_only_hint true", {"name": "x", "annotations": {"readOnlyHint": null, "read_only_hint": true}}, {"category": {"v": [null, null]}, "annotations": {"v": {"read_only": true}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": true, "m": false}}}],
  ["readOnlyHint false, read_only_hint true", {"name": "x", "annotations": {"readOnlyHint": false, "read_only_hint": true}}, {"category": {"v": [null, null]}, "annotations": {"v": {"read_only": false}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": true}}}],
  ["annotations list", {"name": "x", "annotations": [1, 2]}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["annotations text", {"name": "x", "annotations": "x"}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["annotations null", {"name": "x", "annotations": null}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["annotations empty", {"name": "x", "annotations": {}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy timeout number", {"name": "x", "_meta": {"policy": {"timeout_s": 30}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"timeout_s": 30}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy timeout fraction", {"name": "x", "_meta": {"policy": {"timeout_s": 0.5}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"timeout_s": 0.5}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy timeout text", {"name": "x", "_meta": {"policy": {"timeout_s": "42"}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"timeout_s": 42}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy timeout text padded", {"name": "x", "_meta": {"policy": {"timeout_s": " 4.5 "}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"timeout_s": 4.5}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy timeout zero", {"name": "x", "_meta": {"policy": {"timeout_s": 0}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy timeout negative", {"name": "x", "_meta": {"policy": {"timeout_s": -1}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy timeout junk text", {"name": "x", "_meta": {"policy": {"timeout_s": "abc"}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy timeout empty text", {"name": "x", "_meta": {"policy": {"timeout_s": ""}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy timeout true", {"name": "x", "_meta": {"policy": {"timeout_s": true}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"timeout_s": 1}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy timeout list", {"name": "x", "_meta": {"policy": {"timeout_s": [1]}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy timeout null", {"name": "x", "_meta": {"policy": {"timeout_s": null}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy timeout 1e400 text", {"name": "x", "_meta": {"policy": {"timeout_s": "1e400"}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"timeout_s": {"$num": "Infinity"}}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy timeout nan text", {"name": "x", "_meta": {"policy": {"timeout_s": "nan"}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"timeout_s": {"$num": "NaN"}}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy serial true", {"name": "x", "_meta": {"policy": {"serial": true}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"serial": true}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy serial false", {"name": "x", "_meta": {"policy": {"serial": false}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"serial": false}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy serial 1", {"name": "x", "_meta": {"policy": {"serial": 1}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"serial": true}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy serial 0", {"name": "x", "_meta": {"policy": {"serial": 0}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"serial": false}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy serial text false", {"name": "x", "_meta": {"policy": {"serial": "false"}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"serial": true}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy serial empty text", {"name": "x", "_meta": {"policy": {"serial": ""}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"serial": false}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy serial list", {"name": "x", "_meta": {"policy": {"serial": [0]}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"serial": true}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy serial null", {"name": "x", "_meta": {"policy": {"serial": null}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy replay_safe true", {"name": "x", "_meta": {"policy": {"replay_safe": true}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"replay_safe": true}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy replay_safe false", {"name": "x", "_meta": {"policy": {"replay_safe": false}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"replay_safe": false}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy replay_safe text false", {"name": "x", "_meta": {"policy": {"replay_safe": "false"}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"replay_safe": true}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy replay_safe empty text", {"name": "x", "_meta": {"policy": {"replay_safe": ""}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"replay_safe": false}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy replay_safe 1", {"name": "x", "_meta": {"policy": {"replay_safe": 1}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"replay_safe": true}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy prune text", {"name": "x", "_meta": {"policy": {"prune": " Head_Tail "}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"prune": "head_tail"}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy prune number", {"name": "x", "_meta": {"policy": {"prune": 5}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"prune": "5"}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy prune null", {"name": "x", "_meta": {"policy": {"prune": null}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy prune list", {"name": "x", "_meta": {"policy": {"prune": ["a"]}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"prune": "['a']"}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy deny_for list", {"name": "x", "_meta": {"policy": {"deny_for": ["Routine", "subagent", "routine", " "]}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"deny_for": ["routine", "subagent"]}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy deny_for text", {"name": "x", "_meta": {"policy": {"deny_for": "SubAgent"}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"deny_for": ["subagent"]}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy deny_for list with null and number", {"name": "x", "_meta": {"policy": {"deny_for": ["a", null, 5]}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"deny_for": ["5", "a", "none"]}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy deny_for object", {"name": "x", "_meta": {"policy": {"deny_for": {"a": 1}}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"deny_for": ["{'a': 1}"]}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy deny_for number", {"name": "x", "_meta": {"policy": {"deny_for": 5}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"deny_for": ["5"]}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy deny_for empty list", {"name": "x", "_meta": {"policy": {"deny_for": []}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"deny_for": []}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy deny_for accents", {"name": "x", "_meta": {"policy": {"deny_for": ["Été", "ÉTÉ", "été"]}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"deny_for": ["été"]}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy unknown key", {"name": "x", "_meta": {"policy": {"junk": 1}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy empty", {"name": "x", "_meta": {"policy": {}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy text", {"name": "x", "_meta": {"policy": "x"}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy null, _fastmcp.policy", {"name": "x", "_meta": {"policy": null, "_fastmcp": {"policy": {"serial": true}}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"serial": true}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
  ["policy empty object, _fastmcp.policy", {"name": "x", "_meta": {"policy": {}, "_fastmcp": {"policy": {"serial": true}}}}, {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"serial": true}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}}],
];
// prettier-ignore
const EXTRACT_CHANGED: Record<string, unknown> = {
  // a category name that is not text is no name
  ["_meta category object, name number"]: {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}},
  // tags that are not a list of text are ignored, and a tag that is not text is skipped
  ["tags list with null and number"]: {"category": {"v": ["b", null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}},
  ["tags text"]: {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}},
  ["tags object"]: {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}},
  // a title that is not text is ignored
  ["annotations title number"]: {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}},
  ["annotations title list"]: {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}},
  // only the characters of the Unicode White_Space property collapse in a title
  ["annotations title FS control"]: {"category": {"v": [null, null]}, "annotations": {"v": {"title": "a\u001cb c"}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}},
  // a read-only hint that is not a boolean (or 0/1) does not make the tool read-only
  ["readOnlyHint text false"]: {"category": {"v": [null, null]}, "annotations": {"v": {"read_only": false}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": true}}},
  ["readOnlyHint text yes"]: {"category": {"v": [null, null]}, "annotations": {"v": {"read_only": false}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": true}}},
  // a timeout that is not a finite number or decimal text is ignored
  ["policy timeout true"]: {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}},
  ["policy timeout 1e400 text"]: {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}},
  ["policy timeout nan text"]: {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}},
  // a serial flag that is no boolean (or 0/1) serialises the tool
  ["policy serial empty text"]: {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"serial": true}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}},
  // a replay flag that is no boolean (or 0/1) forbids replay
  ["policy replay_safe text false"]: {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"replay_safe": false}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}},
  // a prune mode that is not text is ignored
  ["policy prune number"]: {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}},
  ["policy prune list"]: {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}},
  // a denied role that is not text is skipped
  ["policy deny_for list with null and number"]: {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"deny_for": ["a"]}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}},
  ["policy deny_for object"]: {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"deny_for": []}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}},
  ["policy deny_for number"]: {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {"deny_for": []}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}},
  // an empty policy object is a policy: the nested one is not used
  ["policy empty object, _fastmcp.policy"]: {"category": {"v": [null, null]}, "annotations": {"v": {}}, "policy": {"v": {}}, "traits": {"v": {"s": false, "r": true, "ro": false, "m": false}}},
};

// canonical display descriptor of a category: label, [name, shipped], outcome
// prettier-ignore
const NORMALIZE: Row[] = [
  ["shipped full", ["fs", {"name": "fs", "label": "L", "icon": "i", "color": "c", "hidden": false}], {"v": {"name": "fs", "label": "L", "icon": "i", "color": "c", "hidden": false, "tools": []}}],
  ["shipped hidden true", ["x", {"hidden": true}], {"v": {"name": "x", "label": "x", "icon": "ph-package", "color": "slate", "hidden": true, "tools": []}}],
  ["shipped hidden false over static hidden", ["task", {"hidden": false}], {"v": {"name": "task", "label": "Tâches", "icon": "ph-list-checks", "color": "emerald", "hidden": false, "tools": []}}],
  ["shipped hidden null over static hidden", ["task", {"hidden": null}], {"v": {"name": "task", "label": "Tâches", "icon": "ph-list-checks", "color": "emerald", "hidden": false, "tools": []}}],
  ["shipped hidden text no", ["x", {"hidden": "no"}], {"v": {"name": "x", "label": "x", "icon": "ph-package", "color": "slate", "hidden": true, "tools": []}}],
  ["shipped hidden text false", ["x", {"hidden": "false"}], {"v": {"name": "x", "label": "x", "icon": "ph-package", "color": "slate", "hidden": true, "tools": []}}],
  ["shipped hidden empty text", ["x", {"hidden": ""}], {"v": {"name": "x", "label": "x", "icon": "ph-package", "color": "slate", "hidden": false, "tools": []}}],
  ["shipped hidden 1", ["x", {"hidden": 1}], {"v": {"name": "x", "label": "x", "icon": "ph-package", "color": "slate", "hidden": true, "tools": []}}],
  ["shipped hidden 0", ["task", {"hidden": 0}], {"v": {"name": "task", "label": "Tâches", "icon": "ph-list-checks", "color": "emerald", "hidden": false, "tools": []}}],
  ["shipped hidden list", ["x", {"hidden": [1]}], {"v": {"name": "x", "label": "x", "icon": "ph-package", "color": "slate", "hidden": true, "tools": []}}],
  ["shipped hidden empty list", ["x", {"hidden": []}], {"v": {"name": "x", "label": "x", "icon": "ph-package", "color": "slate", "hidden": false, "tools": []}}],
  ["shipped hidden object", ["x", {"hidden": {}}], {"v": {"name": "x", "label": "x", "icon": "ph-package", "color": "slate", "hidden": false, "tools": []}}],
  ["no shipped, static hidden", ["task", null], {"v": {"name": "task", "label": "Tâches", "icon": "ph-list-checks", "color": "emerald", "hidden": true, "tools": []}}],
  ["no shipped, generic", ["zzz", null], {"v": {"name": "zzz", "label": "zzz", "icon": "ph-package", "color": "slate", "hidden": false, "tools": []}}],
  ["shipped label number", ["x", {"label": 5}], {"v": {"name": "x", "label": "5", "icon": "ph-package", "color": "slate", "hidden": false, "tools": []}}],
  ["shipped label empty", ["fs", {"label": ""}], {"v": {"name": "fs", "label": "Fichiers", "icon": "ph-folder", "color": "orange", "hidden": false, "tools": []}}],
  ["shipped label null", ["fs", {"label": null}], {"v": {"name": "fs", "label": "Fichiers", "icon": "ph-folder", "color": "orange", "hidden": false, "tools": []}}],
  ["shipped icon list", ["x", {"icon": ["a"]}], {"v": {"name": "x", "label": "x", "icon": "['a']", "color": "slate", "hidden": false, "tools": []}}],
  ["shipped color true", ["x", {"color": true}], {"v": {"name": "x", "label": "x", "icon": "ph-package", "color": "True", "hidden": false, "tools": []}}],
  ["shipped color zero", ["x", {"color": 0}], {"v": {"name": "x", "label": "x", "icon": "ph-package", "color": "slate", "hidden": false, "tools": []}}],
  ["shipped empty object", ["git", {}], {"v": {"name": "git", "label": "Git", "icon": "ph-git-branch", "color": "slate", "hidden": false, "tools": []}}],
];
// prettier-ignore
const NORMALIZE_CHANGED: Record<string, unknown> = {
  // only a JSON true hides a category
  ["shipped hidden text no"]: {"v": {"name": "x", "label": "x", "icon": "ph-package", "color": "slate", "hidden": false, "tools": []}},
  ["shipped hidden text false"]: {"v": {"name": "x", "label": "x", "icon": "ph-package", "color": "slate", "hidden": false, "tools": []}},
  ["shipped hidden 1"]: {"v": {"name": "x", "label": "x", "icon": "ph-package", "color": "slate", "hidden": false, "tools": []}},
  ["shipped hidden list"]: {"v": {"name": "x", "label": "x", "icon": "ph-package", "color": "slate", "hidden": false, "tools": []}},
  // a label, icon or colour that is not text is the default
  ["shipped label number"]: {"v": {"name": "x", "label": "x", "icon": "ph-package", "color": "slate", "hidden": false, "tools": []}},
  ["shipped icon list"]: {"v": {"name": "x", "label": "x", "icon": "ph-package", "color": "slate", "hidden": false, "tools": []}},
  ["shipped color true"]: {"v": {"name": "x", "label": "x", "icon": "ph-package", "color": "slate", "hidden": false, "tools": []}},
};

// registry built from a descriptor list: label, list, registry and what is read back from it
// prettier-ignore
const INGEST: Row[] = [
  ["plain", [{"name": "a", "description": "Hello  world", "_meta": {"category": "fs"}}], {"ingest": {"v": {"descriptors": {"fs": {"name": "fs", "label": "Fichiers", "icon": "ph-folder", "color": "orange", "hidden": false, "tools": ["a"]}}, "tool_to_category": {"a": "fs"}, "tool_descriptions": {"a": "Hello world"}, "tool_policy": {}, "tool_annotations": {}, "source": "live"}}, "hidden": {"v": []}, "denied": {"v": ["fb"]}, "traits": {"v": [["a", false, true, false, false]]}, "info": {"v": [{"name": "a", "description": "Hello world"}]}}],
  ["description forms", [{"name": "d1", "description": "", "_meta": {"category": "fs"}}, {"name": "d2", "description": null, "_meta": {"category": "fs"}}, {"name": "d3", "description": 5, "_meta": {"category": "fs"}}, {"name": "d4", "description": "   ", "_meta": {"category": "fs"}}, {"name": "d5", "description": "é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é ", "_meta": {"category": "fs"}}, {"name": "d6", "description": "a\u001cb\u00a0c\ufeffd\n\te", "_meta": {"category": "fs"}}, {"name": "d7", "description": ["x"], "_meta": {"category": "fs"}}, {"name": "d8", "_meta": {"category": "fs"}}], {"ingest": {"v": {"descriptors": {"fs": {"name": "fs", "label": "Fichiers", "icon": "ph-folder", "color": "orange", "hidden": false, "tools": ["d1", "d2", "d3", "d4", "d5", "d6", "d7", "d8"]}}, "tool_to_category": {"d1": "fs", "d2": "fs", "d3": "fs", "d4": "fs", "d5": "fs", "d6": "fs", "d7": "fs", "d8": "fs"}, "tool_descriptions": {"d3": "5", "d4": "", "d5": "é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é ", "d6": "a b c\ufeffd e", "d7": "['x']"}, "tool_policy": {}, "tool_annotations": {}, "source": "live"}}, "hidden": {"v": []}, "denied": {"v": ["fb"]}, "traits": {"v": [["d1", false, true, false, false], ["d2", false, true, false, false], ["d3", false, true, false, false], ["d4", false, true, false, false], ["d5", false, true, false, false], ["d6", false, true, false, false], ["d7", false, true, false, false], ["d8", false, true, false, false]]}, "info": {"v": [{"name": "d1"}, {"name": "d2"}, {"name": "d3", "description": "5"}, {"name": "d4"}, {"name": "d5", "description": "é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é "}, {"name": "d6", "description": "a b c\ufeffd e"}, {"name": "d7", "description": "['x']"}, {"name": "d8"}]}}],
  ["name forms", [{"name": "", "_meta": {"category": "fs"}}, {"name": null, "_meta": {"category": "fs"}}, {"_meta": {"category": "fs"}}, {"name": 5, "_meta": {"category": "fs"}}, {"name": " sp ", "_meta": {"category": "fs"}}, {"name": "ok", "_meta": {"category": "fs"}}], {"ingest": {"v": {"descriptors": {"fs": {"name": "fs", "label": "Fichiers", "icon": "ph-folder", "color": "orange", "hidden": false, "tools": ["5", " sp ", "ok"]}}, "tool_to_category": {"5": "fs", " sp ": "fs", "ok": "fs"}, "tool_descriptions": {}, "tool_policy": {}, "tool_annotations": {}, "source": "live"}}, "hidden": {"v": []}, "denied": {"v": ["fb"]}, "traits": {"v": [["", false, false, false, false], [null, false, false, false, false], [null, false, false, false, false], [5, false, false, false, false], [" sp ", false, true, false, false], ["ok", false, true, false, false]]}, "info": {"v": [{"name": ""}, {"name": ""}, {"name": ""}, {"name": "5"}, {"name": " sp "}, {"name": "ok"}]}}],
  ["non-object items", [null, 5, "s", [1], {"name": "z", "_meta": {"category": "fs"}}], {"ingest": {"v": {"descriptors": {"fs": {"name": "fs", "label": "Fichiers", "icon": "ph-folder", "color": "orange", "hidden": false, "tools": ["z"]}}, "tool_to_category": {"z": "fs"}, "tool_descriptions": {}, "tool_policy": {}, "tool_annotations": {}, "source": "live"}}, "hidden": {"v": []}, "denied": {"v": ["fb"]}, "traits": {"v": [[null, false, false, false, false], [null, false, false, false, false], [null, false, false, false, false], [null, false, false, false, false], ["z", false, true, false, false]]}, "info": {"v": [{"name": ""}, {"name": ""}, {"name": ""}, {"name": ""}, {"name": "z"}]}}],
  ["proto names", JSON.parse("[{\"name\": \"__proto__\", \"_meta\": {\"category\": \"__proto__\"}}, {\"name\": \"constructor\", \"_meta\": {\"category\": \"constructor\"}}, {\"name\": \"toString\", \"_meta\": {\"category\": \"fs\"}}]"), JSON.parse("{\"ingest\": {\"v\": {\"descriptors\": {\"__proto__\": {\"name\": \"__proto__\", \"label\": \"__proto__\", \"icon\": \"ph-package\", \"color\": \"slate\", \"hidden\": false, \"tools\": [\"__proto__\"]}, \"constructor\": {\"name\": \"constructor\", \"label\": \"constructor\", \"icon\": \"ph-package\", \"color\": \"slate\", \"hidden\": false, \"tools\": [\"constructor\"]}, \"fs\": {\"name\": \"fs\", \"label\": \"Fichiers\", \"icon\": \"ph-folder\", \"color\": \"orange\", \"hidden\": false, \"tools\": [\"toString\"]}}, \"tool_to_category\": {\"__proto__\": \"__proto__\", \"constructor\": \"constructor\", \"toString\": \"fs\"}, \"tool_descriptions\": {}, \"tool_policy\": {}, \"tool_annotations\": {}, \"source\": \"live\"}}, \"hidden\": {\"v\": []}, \"denied\": {\"v\": [\"fb\"]}, \"traits\": {\"v\": [[\"__proto__\", false, true, false, false], [\"constructor\", false, true, false, false], [\"toString\", false, true, false, false]]}, \"info\": {\"v\": [{\"name\": \"__proto__\"}, {\"name\": \"constructor\"}, {\"name\": \"toString\"}]}}")],
  ["category shipped twice", [{"name": "a", "_meta": {"category": {"name": "grp", "label": "One"}}}, {"name": "b", "_meta": {"category": "grp"}}, {"name": "c", "_meta": {"category": {"name": "grp", "label": "Two", "hidden": true}}}], {"ingest": {"v": {"descriptors": {"grp": {"name": "grp", "label": "Two", "icon": "ph-package", "color": "slate", "hidden": true, "tools": ["a", "b", "c"]}}, "tool_to_category": {"a": "grp", "b": "grp", "c": "grp"}, "tool_descriptions": {}, "tool_policy": {}, "tool_annotations": {}, "source": "live"}}, "hidden": {"v": ["grp"]}, "denied": {"v": ["fb"]}, "traits": {"v": [["a", false, true, false, false], ["b", false, true, false, false], ["c", false, true, false, false]]}, "info": {"v": [{"name": "a"}, {"name": "b"}, {"name": "c"}]}}],
  ["hidden forms", [{"name": "h1", "_meta": {"category": {"name": "g1", "hidden": true}}}, {"name": "h2", "_meta": {"category": {"name": "g2", "hidden": "no"}}}, {"name": "h3", "_meta": {"category": {"name": "g3", "hidden": 1}}}, {"name": "h4", "_meta": {"category": {"name": "g4", "hidden": null}}}, {"name": "h5", "_meta": {"category": {"name": "task", "hidden": null}}}, {"name": "h6", "_meta": {"category": {"name": "g6"}}}], {"ingest": {"v": {"descriptors": {"g1": {"name": "g1", "label": "g1", "icon": "ph-package", "color": "slate", "hidden": true, "tools": ["h1"]}, "g2": {"name": "g2", "label": "g2", "icon": "ph-package", "color": "slate", "hidden": true, "tools": ["h2"]}, "g3": {"name": "g3", "label": "g3", "icon": "ph-package", "color": "slate", "hidden": true, "tools": ["h3"]}, "g4": {"name": "g4", "label": "g4", "icon": "ph-package", "color": "slate", "hidden": false, "tools": ["h4"]}, "task": {"name": "task", "label": "Tâches", "icon": "ph-list-checks", "color": "emerald", "hidden": false, "tools": ["h5"]}, "g6": {"name": "g6", "label": "g6", "icon": "ph-package", "color": "slate", "hidden": false, "tools": ["h6"]}}, "tool_to_category": {"h1": "g1", "h2": "g2", "h3": "g3", "h4": "g4", "h5": "task", "h6": "g6"}, "tool_descriptions": {}, "tool_policy": {}, "tool_annotations": {}, "source": "live"}}, "hidden": {"v": ["g1", "g2", "g3"]}, "denied": {"v": ["fb"]}, "traits": {"v": [["h1", false, true, false, false], ["h2", false, true, false, false], ["h3", false, true, false, false], ["h4", false, true, false, false], ["h5", false, true, false, false], ["h6", false, true, false, false]]}, "info": {"v": [{"name": "h1"}, {"name": "h2"}, {"name": "h3"}, {"name": "h4"}, {"name": "h5"}, {"name": "h6"}]}}],
  ["policy and annotations", [{"name": "p1", "_meta": {"category": "fs", "policy": {"serial": true, "deny_for": ["Subagent"]}}, "annotations": {"title": "T", "readOnlyHint": true}}, {"name": "p2", "_meta": {"category": "fs", "policy": {"serial": "false"}}, "annotations": {"readOnlyHint": "false"}}], {"ingest": {"v": {"descriptors": {"fs": {"name": "fs", "label": "Fichiers", "icon": "ph-folder", "color": "orange", "hidden": false, "tools": ["p1", "p2"]}}, "tool_to_category": {"p1": "fs", "p2": "fs"}, "tool_descriptions": {}, "tool_policy": {"p1": {"serial": true, "deny_for": ["subagent"]}, "p2": {"serial": true}}, "tool_annotations": {"p1": {"title": "T", "read_only": true}, "p2": {"read_only": true}}, "source": "live"}}, "hidden": {"v": []}, "denied": {"v": ["p1"]}, "traits": {"v": [["p1", true, false, true, false], ["p2", true, false, true, false]]}, "info": {"v": [{"name": "p1", "title": "T", "read_only": true}, {"name": "p2", "read_only": true}]}}],
];
// prettier-ignore
const INGEST_CHANGED: Record<string, unknown> = {
  // a descriptor whose description is not text is skipped; white space collapses as in Unicode White_Space only
  ["description forms"]: {"ingest": {"v": {"descriptors": {"fs": {"name": "fs", "label": "Fichiers", "icon": "ph-folder", "color": "orange", "hidden": false, "tools": ["d1", "d2", "d4", "d5", "d6", "d8"]}}, "tool_to_category": {"d1": "fs", "d2": "fs", "d4": "fs", "d5": "fs", "d6": "fs", "d8": "fs"}, "tool_descriptions": {"d4": "", "d5": "é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é ", "d6": "a\u001cb c\ufeffd e"}, "tool_policy": {}, "tool_annotations": {}, "source": "live"}}, "hidden": {"v": []}, "denied": {"v": ["fb"]}, "traits": {"v": [["d1", false, true, false, false], ["d2", false, true, false, false], ["d3", false, true, false, false], ["d4", false, true, false, false], ["d5", false, true, false, false], ["d6", false, true, false, false], ["d7", false, true, false, false], ["d8", false, true, false, false]]}, "info": {"v": [{"name": "d1"}, {"name": "d2"}, {"name": "d3"}, {"name": "d4"}, {"name": "d5", "description": "é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é é "}, {"name": "d6", "description": "a\u001cb c\ufeffd e"}, {"name": "d7"}, {"name": "d8"}]}},
  // a descriptor whose name is not a non-empty text is skipped
  ["name forms"]: {"ingest": {"v": {"descriptors": {"fs": {"name": "fs", "label": "Fichiers", "icon": "ph-folder", "color": "orange", "hidden": false, "tools": [" sp ", "ok"]}}, "tool_to_category": {" sp ": "fs", "ok": "fs"}, "tool_descriptions": {}, "tool_policy": {}, "tool_annotations": {}, "source": "live"}}, "hidden": {"v": []}, "denied": {"v": ["fb"]}, "traits": {"v": [["", false, false, false, false], [null, false, false, false, false], [null, false, false, false, false], [5, false, false, false, false], [" sp ", false, true, false, false], ["ok", false, true, false, false]]}, "info": {"v": [{"name": ""}, {"name": ""}, {"name": ""}, {"name": "5"}, {"name": " sp "}, {"name": "ok"}]}},
  // only a JSON true hides a category
  ["hidden forms"]: {"ingest": {"v": {"descriptors": {"g1": {"name": "g1", "label": "g1", "icon": "ph-package", "color": "slate", "hidden": true, "tools": ["h1"]}, "g2": {"name": "g2", "label": "g2", "icon": "ph-package", "color": "slate", "hidden": false, "tools": ["h2"]}, "g3": {"name": "g3", "label": "g3", "icon": "ph-package", "color": "slate", "hidden": false, "tools": ["h3"]}, "g4": {"name": "g4", "label": "g4", "icon": "ph-package", "color": "slate", "hidden": false, "tools": ["h4"]}, "task": {"name": "task", "label": "Tâches", "icon": "ph-list-checks", "color": "emerald", "hidden": false, "tools": ["h5"]}, "g6": {"name": "g6", "label": "g6", "icon": "ph-package", "color": "slate", "hidden": false, "tools": ["h6"]}}, "tool_to_category": {"h1": "g1", "h2": "g2", "h3": "g3", "h4": "g4", "h5": "task", "h6": "g6"}, "tool_descriptions": {}, "tool_policy": {}, "tool_annotations": {}, "source": "live"}}, "hidden": {"v": ["g1"]}, "denied": {"v": ["fb"]}, "traits": {"v": [["h1", false, true, false, false], ["h2", false, true, false, false], ["h3", false, true, false, false], ["h4", false, true, false, false], ["h5", false, true, false, false], ["h6", false, true, false, false]]}, "info": {"v": [{"name": "h1"}, {"name": "h2"}, {"name": "h3"}, {"name": "h4"}, {"name": "h5"}, {"name": "h6"}]}},
  // a read-only hint that is not a boolean does not make the tool read-only
  ["policy and annotations"]: {"ingest": {"v": {"descriptors": {"fs": {"name": "fs", "label": "Fichiers", "icon": "ph-folder", "color": "orange", "hidden": false, "tools": ["p1", "p2"]}}, "tool_to_category": {"p1": "fs", "p2": "fs"}, "tool_descriptions": {}, "tool_policy": {"p1": {"serial": true, "deny_for": ["subagent"]}, "p2": {"serial": true}}, "tool_annotations": {"p1": {"title": "T", "read_only": true}, "p2": {"read_only": false}}, "source": "live"}}, "hidden": {"v": []}, "denied": {"v": ["p1"]}, "traits": {"v": [["p1", true, false, true, false], ["p2", true, false, false, true]]}, "info": {"v": [{"name": "p1", "title": "T", "read_only": true}, {"name": "p2", "read_only": false}]}},
};

// what the model is shown for one descriptor: label, descriptor, outcome
// prettier-ignore
const OPENAI: Row[] = [
  ["real tool", {"name": "read_file", "title": "T", "description": "Lit", "inputSchema": {"type": "object", "properties": {"a": true, "b": {"type": "string"}, "c": {"anyOf": [true, {"items": true}]}}, "$defs": {"d": true}, "additionalProperties": true, "required": ["a"]}, "annotations": {"readOnlyHint": true}, "_meta": {"category": "fs"}}, {"v": {"type": "function", "function": {"name": "read_file", "description": "Lit", "parameters": {"type": "object", "properties": {"a": {}, "b": {"type": "string"}, "c": {"anyOf": [{}, {"items": {}}]}}, "$defs": {"d": {}}, "additionalProperties": true, "required": ["a"]}}}}],
  ["description null", {"name": "a", "description": null, "inputSchema": {"type": "object"}}, {"v": {"type": "function", "function": {"name": "a", "description": "", "parameters": {"type": "object", "properties": {}}}}}],
  ["description empty", {"name": "a", "description": "", "inputSchema": {"type": "object"}}, {"v": {"type": "function", "function": {"name": "a", "description": "", "parameters": {"type": "object", "properties": {}}}}}],
  ["description number", {"name": "a", "description": 5, "inputSchema": {"type": "object"}}, {"v": {"type": "function", "function": {"name": "a", "description": "5", "parameters": {"type": "object", "properties": {}}}}}],
  ["description list", {"name": "a", "description": ["x"], "inputSchema": {"type": "object"}}, {"v": {"type": "function", "function": {"name": "a", "description": "['x']", "parameters": {"type": "object", "properties": {}}}}}],
  ["description absent", {"name": "a", "inputSchema": {"type": "object"}}, {"v": {"type": "function", "function": {"name": "a", "description": "", "parameters": {"type": "object", "properties": {}}}}}],
  ["schema absent", {"name": "a"}, {"v": {"type": "function", "function": {"name": "a", "description": "", "parameters": {"type": "object", "properties": {}}}}}],
  ["schema empty", {"name": "a", "inputSchema": {}}, {"v": {"type": "function", "function": {"name": "a", "description": "", "parameters": {"type": "object", "properties": {}}}}}],
  ["schema null", {"name": "a", "inputSchema": null}, {"v": {"type": "function", "function": {"name": "a", "description": "", "parameters": {"type": "object", "properties": {}}}}}],
  ["schema list", {"name": "a", "inputSchema": [1, 2]}, {"v": {"type": "function", "function": {"name": "a", "description": "", "parameters": {"type": "object", "properties": {}}}}}],
  ["schema text", {"name": "a", "inputSchema": "x"}, {"v": {"type": "function", "function": {"name": "a", "description": "", "parameters": {"type": "object", "properties": {}}}}}],
  ["schema snake", {"name": "a", "input_schema": {"type": "object", "properties": {"x": true}}}, {"v": {"type": "function", "function": {"name": "a", "description": "", "parameters": {"type": "object", "properties": {"x": {}}}}}}],
  ["schema both", {"name": "a", "inputSchema": {"properties": {"a": true}}, "input_schema": {"type": "x"}}, {"v": {"type": "function", "function": {"name": "a", "description": "", "parameters": {"properties": {"a": {}}, "type": "object"}}}}],
  ["schema empty and snake", {"name": "a", "inputSchema": {}, "input_schema": {"type": "x"}}, {"v": {"type": "function", "function": {"name": "a", "description": "", "parameters": {"type": "x", "properties": {}}}}}],
  ["schema type array", {"name": "a", "inputSchema": {"type": "array", "properties": null}}, {"v": {"type": "function", "function": {"name": "a", "description": "", "parameters": {"type": "array", "properties": null}}}}],
  ["schema no type", {"name": "a", "inputSchema": {"properties": {"q": {"type": "number"}}}}, {"v": {"type": "function", "function": {"name": "a", "description": "", "parameters": {"properties": {"q": {"type": "number"}}, "type": "object"}}}}],
  ["schema proto param", JSON.parse("{\"name\": \"a\", \"inputSchema\": {\"type\": \"object\", \"properties\": {\"__proto__\": {\"type\": \"string\"}, \"constructor\": true}}}"), JSON.parse("{\"v\": {\"type\": \"function\", \"function\": {\"name\": \"a\", \"description\": \"\", \"parameters\": {\"type\": \"object\", \"properties\": {\"__proto__\": {\"type\": \"string\"}, \"constructor\": {}}}}}}")],
  ["schema integer-like keys", {"name": "a", "inputSchema": {"type": "object", "properties": {"2": {}, "10": {}, "b": {}}}}, {"v": {"type": "function", "function": {"name": "a", "description": "", "parameters": {"type": "object", "properties": {"2": {}, "10": {}, "b": {}}}}}}],
  ["name absent", {"description": "d", "inputSchema": {"type": "object"}}, {"v": {"type": "function", "function": {"name": "unknown", "description": "d", "parameters": {"type": "object", "properties": {}}}}}],
  ["name null", {"name": null, "inputSchema": {}}, {"v": {"type": "function", "function": {"name": null, "description": "", "parameters": {"type": "object", "properties": {}}}}}],
  ["name empty", {"name": "", "description": "d", "inputSchema": {}}, {"v": {"type": "function", "function": {"name": "", "description": "d", "parameters": {"type": "object", "properties": {}}}}}],
  ["name number", {"name": 5, "inputSchema": {}}, {"v": {"type": "function", "function": {"name": 5, "description": "", "parameters": {"type": "object", "properties": {}}}}}],
  ["name unknown", {"name": "unknown", "description": "d"}, {"v": {"type": "function", "function": {"name": "unknown", "description": "d", "parameters": {"type": "object", "properties": {}}}}}],
  ["not an object", null, {"v": {"type": "function", "function": {"name": "unknown", "description": "", "parameters": {"type": "object", "properties": {}}}}}],
  ["list", [1], {"v": {"type": "function", "function": {"name": "unknown", "description": "", "parameters": {"type": "object", "properties": {}}}}}],
  ["text", "x", {"v": {"type": "function", "function": {"name": "unknown", "description": "", "parameters": {"type": "object", "properties": {}}}}}],
];
// prettier-ignore
const OPENAI_CHANGED: Record<string, unknown> = {
  // a descriptor whose description is not text is skipped
  ["description number"]: {"v": "SKIPPED"},
  ["description list"]: {"v": "SKIPPED"},
  // an empty inputSchema object is a schema: the snake-case alias is not read
  ["schema empty and snake"]: {"v": {"type": "function", "function": {"name": "a", "description": "", "parameters": {"type": "object", "properties": {}}}}},
  // a descriptor without a readable name is skipped, never named "unknown"
  ["name absent"]: {"v": "SKIPPED"},
  ["name null"]: {"v": "SKIPPED"},
  ["name empty"]: {"v": "SKIPPED"},
  ["name number"]: {"v": "SKIPPED"},
  ["not an object"]: {"v": "SKIPPED"},
  ["list"]: {"v": "SKIPPED"},
  ["text"]: {"v": "SKIPPED"},
};

// catalogue of one server: label, filter and options, outcome (names offered in order, server line, warnings)
// prettier-ignore
const COLLECT: Row[] = [
  ["no filter | default", {"filter": "(absent)", "opts": {}}, {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "git_log", "mem_tool", "mem_text", "hid_true", "hid_text", "hid_one", "nocat", "tagged", "memory", "execute_shell"], "connected": ["srv"]}}, "events": []}],
  ["no filter | readOnly", {"filter": "(absent)", "opts": {"readOnly": true}}, {"r": {"v": {"names": ["read_a", "txt_false", "one", "git_log"], "connected": ["srv"]}}, "events": []}],
  ["no filter | memory off", {"filter": "(absent)", "opts": {"memoryEnabled": false}}, {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "git_log", "hid_true", "hid_text", "hid_one", "nocat", "tagged", "execute_shell"], "connected": ["srv"]}}, "events": []}],
  ["no filter | allowed fs tools", {"filter": "(absent)", "opts": {"allowedToolNames": ["read_a", "git_log"]}}, {"r": {"v": {"names": ["read_a", "git_log", "mem_tool", "mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv"]}}, "events": []}],
  ["no filter | deny", {"filter": "(absent)", "opts": {"denyToolNames": ["read_a", "mem_tool"]}}, {"r": {"v": {"names": ["write_a", "undeclared_a", "txt_false", "one", "null_ro", "git_log", "mem_text", "hid_true", "hid_text", "hid_one", "nocat", "tagged", "memory", "execute_shell"], "connected": ["srv"]}}, "events": []}],
  ["no filter | sub-agent", {"filter": "(absent)", "opts": {"sousAgent": {"id": "sa", "deadline_ms": 0, "read_only": false}}}, {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "git_log", "mem_tool", "mem_text", "hid_true", "hid_text", "hid_one", "nocat", "tagged", "memory", "execute_shell"], "connected": ["srv"]}}, "events": []}],
  ["null | default", {"filter": "(absent)", "opts": {}}, {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "git_log", "mem_tool", "mem_text", "hid_true", "hid_text", "hid_one", "nocat", "tagged", "memory", "execute_shell"], "connected": ["srv"]}}, "events": []}],
  ["null | readOnly", {"filter": "(absent)", "opts": {"readOnly": true}}, {"r": {"v": {"names": ["read_a", "txt_false", "one", "git_log"], "connected": ["srv"]}}, "events": []}],
  ["null | memory off", {"filter": "(absent)", "opts": {"memoryEnabled": false}}, {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "git_log", "hid_true", "hid_text", "hid_one", "nocat", "tagged", "execute_shell"], "connected": ["srv"]}}, "events": []}],
  ["null | allowed fs tools", {"filter": "(absent)", "opts": {"allowedToolNames": ["read_a", "git_log"]}}, {"r": {"v": {"names": ["read_a", "git_log", "mem_tool", "mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv"]}}, "events": []}],
  ["null | deny", {"filter": "(absent)", "opts": {"denyToolNames": ["read_a", "mem_tool"]}}, {"r": {"v": {"names": ["write_a", "undeclared_a", "txt_false", "one", "null_ro", "git_log", "mem_text", "hid_true", "hid_text", "hid_one", "nocat", "tagged", "memory", "execute_shell"], "connected": ["srv"]}}, "events": []}],
  ["null | sub-agent", {"filter": "(absent)", "opts": {"sousAgent": {"id": "sa", "deadline_ms": 0, "read_only": false}}}, {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "git_log", "mem_tool", "mem_text", "hid_true", "hid_text", "hid_one", "nocat", "tagged", "memory", "execute_shell"], "connected": ["srv"]}}, "events": []}],
  ["fs | default", {"filter": ["fs"], "opts": {}}, {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "mem_tool", "mem_text", "hid_true", "hid_text", "hid_one", "tagged"], "connected": ["srv (fs)"]}}, "events": []}],
  ["fs | readOnly", {"filter": ["fs"], "opts": {"readOnly": true}}, {"r": {"v": {"names": ["read_a", "txt_false", "one"], "connected": ["srv (fs)"]}}, "events": []}],
  ["fs | memory off", {"filter": ["fs"], "opts": {"memoryEnabled": false}}, {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "hid_true", "hid_text", "hid_one", "tagged"], "connected": ["srv (fs)"]}}, "events": []}],
  ["fs | allowed fs tools", {"filter": ["fs"], "opts": {"allowedToolNames": ["read_a", "git_log"]}}, {"r": {"v": {"names": ["read_a", "mem_tool", "mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv (fs)"]}}, "events": []}],
  ["fs | deny", {"filter": ["fs"], "opts": {"denyToolNames": ["read_a", "mem_tool"]}}, {"r": {"v": {"names": ["write_a", "undeclared_a", "txt_false", "one", "null_ro", "mem_text", "hid_true", "hid_text", "hid_one", "tagged"], "connected": ["srv (fs)"]}}, "events": []}],
  ["fs | sub-agent", {"filter": ["fs"], "opts": {"sousAgent": {"id": "sa", "deadline_ms": 0, "read_only": false}}}, {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "mem_tool", "mem_text", "hid_true", "hid_text", "hid_one", "tagged"], "connected": ["srv (fs)"]}}, "events": []}],
  ["fs git | default", {"filter": ["fs", "git"], "opts": {}}, {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "git_log", "mem_tool", "mem_text", "hid_true", "hid_text", "hid_one", "tagged"], "connected": ["srv (fs, git)"]}}, "events": []}],
  ["fs git | readOnly", {"filter": ["fs", "git"], "opts": {"readOnly": true}}, {"r": {"v": {"names": ["read_a", "txt_false", "one", "git_log"], "connected": ["srv (fs, git)"]}}, "events": []}],
  ["fs git | memory off", {"filter": ["fs", "git"], "opts": {"memoryEnabled": false}}, {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "git_log", "hid_true", "hid_text", "hid_one", "tagged"], "connected": ["srv (fs, git)"]}}, "events": []}],
  ["fs git | allowed fs tools", {"filter": ["fs", "git"], "opts": {"allowedToolNames": ["read_a", "git_log"]}}, {"r": {"v": {"names": ["read_a", "git_log", "mem_tool", "mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv (fs, git)"]}}, "events": []}],
  ["fs git | deny", {"filter": ["fs", "git"], "opts": {"denyToolNames": ["read_a", "mem_tool"]}}, {"r": {"v": {"names": ["write_a", "undeclared_a", "txt_false", "one", "null_ro", "git_log", "mem_text", "hid_true", "hid_text", "hid_one", "tagged"], "connected": ["srv (fs, git)"]}}, "events": []}],
  ["fs git | sub-agent", {"filter": ["fs", "git"], "opts": {"sousAgent": {"id": "sa", "deadline_ms": 0, "read_only": false}}}, {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "git_log", "mem_tool", "mem_text", "hid_true", "hid_text", "hid_one", "tagged"], "connected": ["srv (fs, git)"]}}, "events": []}],
  ["empty list | default", {"filter": [], "opts": {}}, {"r": {"v": {"names": ["mem_tool", "mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv"]}}, "events": []}],
  ["empty list | readOnly", {"filter": [], "opts": {"readOnly": true}}, {"r": {"v": {"names": [], "connected": ["srv"]}}, "events": []}],
  ["empty list | memory off", {"filter": [], "opts": {"memoryEnabled": false}}, {"r": {"v": {"names": ["hid_true", "hid_text", "hid_one"], "connected": ["srv"]}}, "events": []}],
  ["empty list | allowed fs tools", {"filter": [], "opts": {"allowedToolNames": ["read_a", "git_log"]}}, {"r": {"v": {"names": ["mem_tool", "mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv"]}}, "events": []}],
  ["empty list | deny", {"filter": [], "opts": {"denyToolNames": ["read_a", "mem_tool"]}}, {"r": {"v": {"names": ["mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv"]}}, "events": []}],
  ["empty list | sub-agent", {"filter": [], "opts": {"sousAgent": {"id": "sa", "deadline_ms": 0, "read_only": false}}}, {"r": {"v": {"names": ["mem_tool", "mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv"]}}, "events": []}],
  ["unknown category | default", {"filter": ["nope"], "opts": {}}, {"r": {"v": {"names": ["mem_tool", "mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv (nope)"]}}, "events": []}],
  ["unknown category | readOnly", {"filter": ["nope"], "opts": {"readOnly": true}}, {"r": {"v": {"names": [], "connected": ["srv (nope)"]}}, "events": []}],
  ["unknown category | memory off", {"filter": ["nope"], "opts": {"memoryEnabled": false}}, {"r": {"v": {"names": ["hid_true", "hid_text", "hid_one"], "connected": ["srv (nope)"]}}, "events": []}],
  ["unknown category | allowed fs tools", {"filter": ["nope"], "opts": {"allowedToolNames": ["read_a", "git_log"]}}, {"r": {"v": {"names": ["mem_tool", "mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv (nope)"]}}, "events": []}],
  ["unknown category | deny", {"filter": ["nope"], "opts": {"denyToolNames": ["read_a", "mem_tool"]}}, {"r": {"v": {"names": ["mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv (nope)"]}}, "events": []}],
  ["unknown category | sub-agent", {"filter": ["nope"], "opts": {"sousAgent": {"id": "sa", "deadline_ms": 0, "read_only": false}}}, {"r": {"v": {"names": ["mem_tool", "mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv (nope)"]}}, "events": []}],
  ["text fs | default", {"filter": "fs", "opts": {}}, {"r": {"v": {"names": ["mem_tool", "mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv (f, s)"]}}, "events": []}],
  ["text fs | readOnly", {"filter": "fs", "opts": {"readOnly": true}}, {"r": {"v": {"names": [], "connected": ["srv (f, s)"]}}, "events": []}],
  ["text fs | memory off", {"filter": "fs", "opts": {"memoryEnabled": false}}, {"r": {"v": {"names": ["hid_true", "hid_text", "hid_one"], "connected": ["srv (f, s)"]}}, "events": []}],
  ["text fs | allowed fs tools", {"filter": "fs", "opts": {"allowedToolNames": ["read_a", "git_log"]}}, {"r": {"v": {"names": ["mem_tool", "mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv (f, s)"]}}, "events": []}],
  ["text fs | deny", {"filter": "fs", "opts": {"denyToolNames": ["read_a", "mem_tool"]}}, {"r": {"v": {"names": ["mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv (f, s)"]}}, "events": []}],
  ["text fs | sub-agent", {"filter": "fs", "opts": {"sousAgent": {"id": "sa", "deadline_ms": 0, "read_only": false}}}, {"r": {"v": {"names": ["mem_tool", "mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv (f, s)"]}}, "events": []}],
  ["list with number | default", {"filter": ["fs", 5], "opts": {}}, {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "mem_tool", "mem_text", "hid_true", "hid_text", "hid_one", "tagged"], "connected": []}}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]}],
  ["list with number | readOnly", {"filter": ["fs", 5], "opts": {"readOnly": true}}, {"r": {"v": {"names": ["read_a", "txt_false", "one"], "connected": []}}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]}],
  ["list with number | memory off", {"filter": ["fs", 5], "opts": {"memoryEnabled": false}}, {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "hid_true", "hid_text", "hid_one", "tagged"], "connected": []}}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]}],
  ["list with number | allowed fs tools", {"filter": ["fs", 5], "opts": {"allowedToolNames": ["read_a", "git_log"]}}, {"r": {"v": {"names": ["read_a", "mem_tool", "mem_text", "hid_true", "hid_text", "hid_one"], "connected": []}}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]}],
  ["list with number | deny", {"filter": ["fs", 5], "opts": {"denyToolNames": ["read_a", "mem_tool"]}}, {"r": {"v": {"names": ["write_a", "undeclared_a", "txt_false", "one", "null_ro", "mem_text", "hid_true", "hid_text", "hid_one", "tagged"], "connected": []}}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]}],
  ["list with number | sub-agent", {"filter": ["fs", 5], "opts": {"sousAgent": {"id": "sa", "deadline_ms": 0, "read_only": false}}}, {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "mem_tool", "mem_text", "hid_true", "hid_text", "hid_one", "tagged"], "connected": []}}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]}],
  ["number | default", {"filter": 5, "opts": {}}, {"r": {"e": "Impossible de se connecter aux serveurs MCP : srv. Vérifiez la configuration dans Paramètres → MCP."}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]}],
  ["number | readOnly", {"filter": 5, "opts": {"readOnly": true}}, {"r": {"e": "Impossible de se connecter aux serveurs MCP : srv. Vérifiez la configuration dans Paramètres → MCP."}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]}],
  ["number | memory off", {"filter": 5, "opts": {"memoryEnabled": false}}, {"r": {"e": "Impossible de se connecter aux serveurs MCP : srv. Vérifiez la configuration dans Paramètres → MCP."}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]}],
  ["number | allowed fs tools", {"filter": 5, "opts": {"allowedToolNames": ["read_a", "git_log"]}}, {"r": {"e": "Impossible de se connecter aux serveurs MCP : srv. Vérifiez la configuration dans Paramètres → MCP."}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]}],
  ["number | deny", {"filter": 5, "opts": {"denyToolNames": ["read_a", "mem_tool"]}}, {"r": {"e": "Impossible de se connecter aux serveurs MCP : srv. Vérifiez la configuration dans Paramètres → MCP."}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]}],
  ["number | sub-agent", {"filter": 5, "opts": {"sousAgent": {"id": "sa", "deadline_ms": 0, "read_only": false}}}, {"r": {"e": "Impossible de se connecter aux serveurs MCP : srv. Vérifiez la configuration dans Paramètres → MCP."}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]}],
  ["object | default", {"filter": {"fs": 1}, "opts": {}}, {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "mem_tool", "mem_text", "hid_true", "hid_text", "hid_one", "tagged"], "connected": ["srv (fs)"]}}, "events": []}],
  ["object | readOnly", {"filter": {"fs": 1}, "opts": {"readOnly": true}}, {"r": {"v": {"names": ["read_a", "txt_false", "one"], "connected": ["srv (fs)"]}}, "events": []}],
  ["object | memory off", {"filter": {"fs": 1}, "opts": {"memoryEnabled": false}}, {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "hid_true", "hid_text", "hid_one", "tagged"], "connected": ["srv (fs)"]}}, "events": []}],
  ["object | allowed fs tools", {"filter": {"fs": 1}, "opts": {"allowedToolNames": ["read_a", "git_log"]}}, {"r": {"v": {"names": ["read_a", "mem_tool", "mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv (fs)"]}}, "events": []}],
  ["object | deny", {"filter": {"fs": 1}, "opts": {"denyToolNames": ["read_a", "mem_tool"]}}, {"r": {"v": {"names": ["write_a", "undeclared_a", "txt_false", "one", "null_ro", "mem_text", "hid_true", "hid_text", "hid_one", "tagged"], "connected": ["srv (fs)"]}}, "events": []}],
  ["object | sub-agent", {"filter": {"fs": 1}, "opts": {"sousAgent": {"id": "sa", "deadline_ms": 0, "read_only": false}}}, {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "mem_tool", "mem_text", "hid_true", "hid_text", "hid_one", "tagged"], "connected": ["srv (fs)"]}}, "events": []}],
  ["blank text item | default", {"filter": [""], "opts": {}}, {"r": {"v": {"names": ["mem_tool", "mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv ()"]}}, "events": []}],
  ["blank text item | readOnly", {"filter": [""], "opts": {"readOnly": true}}, {"r": {"v": {"names": [], "connected": ["srv ()"]}}, "events": []}],
  ["blank text item | memory off", {"filter": [""], "opts": {"memoryEnabled": false}}, {"r": {"v": {"names": ["hid_true", "hid_text", "hid_one"], "connected": ["srv ()"]}}, "events": []}],
  ["blank text item | allowed fs tools", {"filter": [""], "opts": {"allowedToolNames": ["read_a", "git_log"]}}, {"r": {"v": {"names": ["mem_tool", "mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv ()"]}}, "events": []}],
  ["blank text item | deny", {"filter": [""], "opts": {"denyToolNames": ["read_a", "mem_tool"]}}, {"r": {"v": {"names": ["mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv ()"]}}, "events": []}],
  ["blank text item | sub-agent", {"filter": [""], "opts": {"sousAgent": {"id": "sa", "deadline_ms": 0, "read_only": false}}}, {"r": {"v": {"names": ["mem_tool", "mem_text", "hid_true", "hid_text", "hid_one"], "connected": ["srv ()"]}}, "events": []}],
];
// prettier-ignore
const COLLECT_CHANGED: Record<string, unknown> = {
  // verdicts: `readOnlyHint` written as text is not read-only; a category is hidden only when it ships JSON true (hidden categories pass every filter); a server filter that is no list offers nothing and warns; a filter list with an item that is not text stays connected
  ["no filter | readOnly"]: {"r": {"v": {"names": ["read_a", "one", "git_log"], "connected": ["srv"]}}, "events": []},
  ["no filter | allowed fs tools"]: {"r": {"v": {"names": ["read_a", "git_log", "hid_true"], "connected": ["srv"]}}, "events": []},
  ["null | readOnly"]: {"r": {"v": {"names": ["read_a", "one", "git_log"], "connected": ["srv"]}}, "events": []},
  ["null | allowed fs tools"]: {"r": {"v": {"names": ["read_a", "git_log", "hid_true"], "connected": ["srv"]}}, "events": []},
  ["fs | default"]: {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "mem_tool", "mem_text", "hid_true", "tagged"], "connected": ["srv (fs)"]}}, "events": []},
  ["fs | readOnly"]: {"r": {"v": {"names": ["read_a", "one"], "connected": ["srv (fs)"]}}, "events": []},
  ["fs | memory off"]: {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "hid_true", "tagged"], "connected": ["srv (fs)"]}}, "events": []},
  ["fs | allowed fs tools"]: {"r": {"v": {"names": ["read_a", "hid_true"], "connected": ["srv (fs)"]}}, "events": []},
  ["fs | deny"]: {"r": {"v": {"names": ["write_a", "undeclared_a", "txt_false", "one", "null_ro", "mem_text", "hid_true", "tagged"], "connected": ["srv (fs)"]}}, "events": []},
  ["fs | sub-agent"]: {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "mem_tool", "mem_text", "hid_true", "tagged"], "connected": ["srv (fs)"]}}, "events": []},
  ["fs git | default"]: {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "git_log", "mem_tool", "mem_text", "hid_true", "tagged"], "connected": ["srv (fs, git)"]}}, "events": []},
  ["fs git | readOnly"]: {"r": {"v": {"names": ["read_a", "one", "git_log"], "connected": ["srv (fs, git)"]}}, "events": []},
  ["fs git | memory off"]: {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "git_log", "hid_true", "tagged"], "connected": ["srv (fs, git)"]}}, "events": []},
  ["fs git | allowed fs tools"]: {"r": {"v": {"names": ["read_a", "git_log", "hid_true"], "connected": ["srv (fs, git)"]}}, "events": []},
  ["fs git | deny"]: {"r": {"v": {"names": ["write_a", "undeclared_a", "txt_false", "one", "null_ro", "git_log", "mem_text", "hid_true", "tagged"], "connected": ["srv (fs, git)"]}}, "events": []},
  ["fs git | sub-agent"]: {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "git_log", "mem_tool", "mem_text", "hid_true", "tagged"], "connected": ["srv (fs, git)"]}}, "events": []},
  ["empty list | default"]: {"r": {"v": {"names": ["mem_tool", "mem_text", "hid_true"], "connected": ["srv"]}}, "events": []},
  ["empty list | memory off"]: {"r": {"v": {"names": ["hid_true"], "connected": ["srv"]}}, "events": []},
  ["empty list | allowed fs tools"]: {"r": {"v": {"names": ["hid_true"], "connected": ["srv"]}}, "events": []},
  ["empty list | deny"]: {"r": {"v": {"names": ["mem_text", "hid_true"], "connected": ["srv"]}}, "events": []},
  ["empty list | sub-agent"]: {"r": {"v": {"names": ["mem_tool", "mem_text", "hid_true"], "connected": ["srv"]}}, "events": []},
  ["unknown category | default"]: {"r": {"v": {"names": ["mem_tool", "mem_text", "hid_true"], "connected": ["srv (nope)"]}}, "events": []},
  ["unknown category | memory off"]: {"r": {"v": {"names": ["hid_true"], "connected": ["srv (nope)"]}}, "events": []},
  ["unknown category | allowed fs tools"]: {"r": {"v": {"names": ["hid_true"], "connected": ["srv (nope)"]}}, "events": []},
  ["unknown category | deny"]: {"r": {"v": {"names": ["mem_text", "hid_true"], "connected": ["srv (nope)"]}}, "events": []},
  ["unknown category | sub-agent"]: {"r": {"v": {"names": ["mem_tool", "mem_text", "hid_true"], "connected": ["srv (nope)"]}}, "events": []},
  ["text fs | default"]: {"r": {"e": "Impossible de se connecter aux serveurs MCP : srv. Vérifiez la configuration dans Paramètres → MCP."}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]},
  ["text fs | readOnly"]: {"r": {"e": "Impossible de se connecter aux serveurs MCP : srv. Vérifiez la configuration dans Paramètres → MCP."}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]},
  ["text fs | memory off"]: {"r": {"e": "Impossible de se connecter aux serveurs MCP : srv. Vérifiez la configuration dans Paramètres → MCP."}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]},
  ["text fs | allowed fs tools"]: {"r": {"e": "Impossible de se connecter aux serveurs MCP : srv. Vérifiez la configuration dans Paramètres → MCP."}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]},
  ["text fs | deny"]: {"r": {"e": "Impossible de se connecter aux serveurs MCP : srv. Vérifiez la configuration dans Paramètres → MCP."}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]},
  ["text fs | sub-agent"]: {"r": {"e": "Impossible de se connecter aux serveurs MCP : srv. Vérifiez la configuration dans Paramètres → MCP."}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]},
  ["list with number | default"]: {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "mem_tool", "mem_text", "hid_true", "tagged"], "connected": ["srv (fs)"]}}, "events": []},
  ["list with number | readOnly"]: {"r": {"v": {"names": ["read_a", "one"], "connected": ["srv (fs)"]}}, "events": []},
  ["list with number | memory off"]: {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "hid_true", "tagged"], "connected": ["srv (fs)"]}}, "events": []},
  ["list with number | allowed fs tools"]: {"r": {"v": {"names": ["read_a", "hid_true"], "connected": ["srv (fs)"]}}, "events": []},
  ["list with number | deny"]: {"r": {"v": {"names": ["write_a", "undeclared_a", "txt_false", "one", "null_ro", "mem_text", "hid_true", "tagged"], "connected": ["srv (fs)"]}}, "events": []},
  ["list with number | sub-agent"]: {"r": {"v": {"names": ["read_a", "write_a", "undeclared_a", "txt_false", "one", "null_ro", "mem_tool", "mem_text", "hid_true", "tagged"], "connected": ["srv (fs)"]}}, "events": []},
  ["object | default"]: {"r": {"e": "Impossible de se connecter aux serveurs MCP : srv. Vérifiez la configuration dans Paramètres → MCP."}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]},
  ["object | readOnly"]: {"r": {"e": "Impossible de se connecter aux serveurs MCP : srv. Vérifiez la configuration dans Paramètres → MCP."}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]},
  ["object | memory off"]: {"r": {"e": "Impossible de se connecter aux serveurs MCP : srv. Vérifiez la configuration dans Paramètres → MCP."}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]},
  ["object | allowed fs tools"]: {"r": {"e": "Impossible de se connecter aux serveurs MCP : srv. Vérifiez la configuration dans Paramètres → MCP."}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]},
  ["object | deny"]: {"r": {"e": "Impossible de se connecter aux serveurs MCP : srv. Vérifiez la configuration dans Paramètres → MCP."}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]},
  ["object | sub-agent"]: {"r": {"e": "Impossible de se connecter aux serveurs MCP : srv. Vérifiez la configuration dans Paramètres → MCP."}, "events": ["Serveur d'outils « srv » injoignable — ses outils sont absents de ce t"]},
  ["blank text item | default"]: {"r": {"v": {"names": ["mem_tool", "mem_text", "hid_true"], "connected": ["srv ()"]}}, "events": []},
  ["blank text item | memory off"]: {"r": {"v": {"names": ["hid_true"], "connected": ["srv ()"]}}, "events": []},
  ["blank text item | allowed fs tools"]: {"r": {"v": {"names": ["hid_true"], "connected": ["srv ()"]}}, "events": []},
  ["blank text item | deny"]: {"r": {"v": {"names": ["mem_text", "hid_true"], "connected": ["srv ()"]}}, "events": []},
  ["blank text item | sub-agent"]: {"r": {"v": {"names": ["mem_tool", "mem_text", "hid_true"], "connected": ["srv ()"]}}, "events": []},
};

// every descriptor of the catalogue list, and what the model is shown for it, byte for byte
// prettier-ignore
const COLLECT_LIST: Dict[] = [{"name": "read_a", "inputSchema": {"type": "object"}, "annotations": {"readOnlyHint": true}, "_meta": {"category": "fs"}}, {"name": "write_a", "inputSchema": {"type": "object"}, "annotations": {"readOnlyHint": false}, "_meta": {"category": "fs"}}, {"name": "undeclared_a", "inputSchema": {"type": "object"}, "_meta": {"category": "fs"}}, {"name": "txt_false", "inputSchema": {"type": "object"}, "annotations": {"readOnlyHint": "false"}, "_meta": {"category": "fs"}}, {"name": "one", "inputSchema": {"type": "object"}, "annotations": {"readOnlyHint": 1}, "_meta": {"category": "fs"}}, {"name": "null_ro", "inputSchema": {"type": "object"}, "annotations": {"readOnlyHint": null}, "_meta": {"category": "fs"}}, {"name": "git_log", "inputSchema": {"type": "object"}, "annotations": {"readOnlyHint": true}, "_meta": {"category": "git"}}, {"name": "mem_tool", "inputSchema": {"type": "object"}, "_meta": {"category": {"name": "memory", "hidden": true}}}, {"name": "mem_text", "inputSchema": {"type": "object"}, "_meta": {"category": {"name": "memory", "hidden": "no"}}}, {"name": "hid_true", "inputSchema": {"type": "object"}, "_meta": {"category": {"name": "secret", "hidden": true}}}, {"name": "hid_text", "inputSchema": {"type": "object"}, "_meta": {"category": {"name": "secret2", "hidden": "yes"}}}, {"name": "hid_one", "inputSchema": {"type": "object"}, "_meta": {"category": {"name": "secret3", "hidden": 1}}}, {"name": "nocat", "inputSchema": {"type": "object"}}, {"name": "tagged", "inputSchema": {"type": "object"}, "tags": ["fs"]}, {"name": "memory", "inputSchema": {"type": "object"}, "_meta": {"category": "other"}}, {"name": "execute_shell", "inputSchema": {"type": "object", "properties": {"cmd": {}, "on_timeout": {}, "background": {}}, "required": ["cmd", "background"]}, "_meta": {"category": "shell"}}];
// prettier-ignore
const PAYLOAD = "[{\"type\":\"function\",\"function\":{\"name\":\"read_a\",\"description\":\"\",\"parameters\":{\"type\":\"object\",\"properties\":{}}}},{\"type\":\"function\",\"function\":{\"name\":\"write_a\",\"description\":\"\",\"parameters\":{\"type\":\"object\",\"properties\":{}}}},{\"type\":\"function\",\"function\":{\"name\":\"undeclared_a\",\"description\":\"\",\"parameters\":{\"type\":\"object\",\"properties\":{}}}},{\"type\":\"function\",\"function\":{\"name\":\"txt_false\",\"description\":\"\",\"parameters\":{\"type\":\"object\",\"properties\":{}}}},{\"type\":\"function\",\"function\":{\"name\":\"one\",\"description\":\"\",\"parameters\":{\"type\":\"object\",\"properties\":{}}}},{\"type\":\"function\",\"function\":{\"name\":\"null_ro\",\"description\":\"\",\"parameters\":{\"type\":\"object\",\"properties\":{}}}},{\"type\":\"function\",\"function\":{\"name\":\"git_log\",\"description\":\"\",\"parameters\":{\"type\":\"object\",\"properties\":{}}}},{\"type\":\"function\",\"function\":{\"name\":\"mem_tool\",\"description\":\"\",\"parameters\":{\"type\":\"object\",\"properties\":{}}}},{\"type\":\"function\",\"function\":{\"name\":\"mem_text\",\"description\":\"\",\"parameters\":{\"type\":\"object\",\"properties\":{}}}},{\"type\":\"function\",\"function\":{\"name\":\"hid_true\",\"description\":\"\",\"parameters\":{\"type\":\"object\",\"properties\":{}}}},{\"type\":\"function\",\"function\":{\"name\":\"hid_text\",\"description\":\"\",\"parameters\":{\"type\":\"object\",\"properties\":{}}}},{\"type\":\"function\",\"function\":{\"name\":\"hid_one\",\"description\":\"\",\"parameters\":{\"type\":\"object\",\"properties\":{}}}},{\"type\":\"function\",\"function\":{\"name\":\"nocat\",\"description\":\"\",\"parameters\":{\"type\":\"object\",\"properties\":{}}}},{\"type\":\"function\",\"function\":{\"name\":\"tagged\",\"description\":\"\",\"parameters\":{\"type\":\"object\",\"properties\":{}}}},{\"type\":\"function\",\"function\":{\"name\":\"memory\",\"description\":\"\",\"parameters\":{\"type\":\"object\",\"properties\":{}}}},{\"type\":\"function\",\"function\":{\"name\":\"execute_shell\",\"description\":\"\",\"parameters\":{\"type\":\"object\",\"properties\":{\"cmd\":{},\"on_timeout\":{},\"background\":{}},\"required\":[\"cmd\",\"background\"]}}}]";
// prettier-ignore
const PAYLOAD_SUB_AGENT_SHELL = "[{\"type\":\"function\",\"function\":{\"name\":\"execute_shell\",\"description\":\"\",\"parameters\":{\"type\":\"object\",\"properties\":{\"cmd\":{}},\"required\":[\"cmd\"]}}}]";

// OpenAPI view of one descriptor (paths and schemas): label, descriptor, outcome
// prettier-ignore
const SPEC: Row[] = [
  ["real tool", {"name": "read_file", "title": "Read File", "description": "Lit", "inputSchema": {"type": "object", "properties": {"p": {"$ref": "#/$defs/P"}}, "$defs": {"P": {"type": "string"}}}, "outputSchema": {"type": "object", "properties": {"ok": {"type": "boolean"}}}, "annotations": {"title": "Read", "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false}, "meta": {"category": {"name": "fs"}}}, {"v": {"paths": {"/read_file": {"post": {"operationId": "read_file", "summary": "Read File", "description": "Lit", "tags": ["fs"], "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/read_file.input"}}}}, "responses": {"200": {"description": "Tool result. A TOOL failure also returns 200, with \"ok: false\" (see ToolError).", "content": {"application/json": {"schema": {"anyOf": [{"$ref": "#/components/schemas/read_file.out.output"}, {"$ref": "#/components/schemas/ToolError"}]}}}}, "401": {"$ref": "#/components/responses/E401"}, "404": {"$ref": "#/components/responses/E404"}, "422": {"$ref": "#/components/responses/E422"}, "429": {"$ref": "#/components/responses/E429"}, "502": {"$ref": "#/components/responses/E502"}}, "x-elpis-annotations": {"readOnlyHint": true, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false}}}}, "schemas": {"read_file.P": {"type": "string"}, "read_file.input": {"type": "object", "properties": {"p": {"$ref": "#/components/schemas/read_file.P"}}}, "read_file.out.output": {"type": "object", "properties": {"ok": {"type": "boolean"}}}}}}],
  ["wrapped output", {"name": "w", "inputSchema": {"type": "object"}, "outputSchema": {"type": "object", "x-fastmcp-wrap-result": true, "properties": {"result": {"type": "integer"}}, "$defs": {"Z": {}}}}, {"v": {"paths": {"/w": {"post": {"operationId": "w", "summary": "w", "description": "w", "tags": ["fs"], "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/w.input"}}}}, "responses": {"200": {"description": "Tool result. A TOOL failure also returns 200, with \"ok: false\" (see ToolError).", "content": {"application/json": {"schema": {"anyOf": [{"$ref": "#/components/schemas/w.out.output"}, {"$ref": "#/components/schemas/ToolError"}]}}}}, "401": {"$ref": "#/components/responses/E401"}, "404": {"$ref": "#/components/responses/E404"}, "422": {"$ref": "#/components/responses/E422"}, "429": {"$ref": "#/components/responses/E429"}, "502": {"$ref": "#/components/responses/E502"}}}}}, "schemas": {"w.input": {"type": "object", "properties": {}}, "w.out.Z": {}, "w.out.output": {"type": "integer"}}}}],
  ["wrapped output, no result", {"name": "w2", "inputSchema": {"type": "object"}, "outputSchema": {"type": "object", "x-fastmcp-wrap-result": true, "properties": {}}}, {"v": {"paths": {"/w2": {"post": {"operationId": "w2", "summary": "w2", "description": "w2", "tags": ["fs"], "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/w2.input"}}}}, "responses": {"200": {"description": "Tool result. A TOOL failure also returns 200, with \"ok: false\" (see ToolError).", "content": {"application/json": {"schema": {"anyOf": [{"$ref": "#/components/schemas/w2.out.output"}, {"$ref": "#/components/schemas/ToolError"}]}}}}, "401": {"$ref": "#/components/responses/E401"}, "404": {"$ref": "#/components/responses/E404"}, "422": {"$ref": "#/components/responses/E422"}, "429": {"$ref": "#/components/responses/E429"}, "502": {"$ref": "#/components/responses/E502"}}}}}, "schemas": {"w2.input": {"type": "object", "properties": {}}, "w2.out.output": {"type": "object", "x-fastmcp-wrap-result": true, "properties": {}}}}}],
  ["no schema", {"name": "n"}, {"v": {"paths": {"/n": {"post": {"operationId": "n", "summary": "n", "description": "n", "tags": ["fs"], "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/n.input"}}}}, "responses": {"200": {"description": "Tool result. A TOOL failure also returns 200, with \"ok: false\" (see ToolError).", "content": {"application/json": {"schema": {"description": "Tool result (JSON; plain text under \"text\")."}}}}, "401": {"$ref": "#/components/responses/E401"}, "404": {"$ref": "#/components/responses/E404"}, "422": {"$ref": "#/components/responses/E422"}, "429": {"$ref": "#/components/responses/E429"}, "502": {"$ref": "#/components/responses/E502"}}}}}, "schemas": {"n.input": {"type": "object", "properties": {}}}}}],
  ["title absent, ann title", {"name": "t", "annotations": {"title": "AT"}}, {"v": {"paths": {"/t": {"post": {"operationId": "t", "summary": "AT", "description": "AT", "tags": ["fs"], "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/t.input"}}}}, "responses": {"200": {"description": "Tool result. A TOOL failure also returns 200, with \"ok: false\" (see ToolError).", "content": {"application/json": {"schema": {"description": "Tool result (JSON; plain text under \"text\")."}}}}, "401": {"$ref": "#/components/responses/E401"}, "404": {"$ref": "#/components/responses/E404"}, "422": {"$ref": "#/components/responses/E422"}, "429": {"$ref": "#/components/responses/E429"}, "502": {"$ref": "#/components/responses/E502"}}}}}, "schemas": {"t.input": {"type": "object", "properties": {}}}}}],
  ["title and ann title", {"name": "t", "title": "T", "annotations": {"title": "AT"}}, {"v": {"paths": {"/t": {"post": {"operationId": "t", "summary": "T", "description": "T", "tags": ["fs"], "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/t.input"}}}}, "responses": {"200": {"description": "Tool result. A TOOL failure also returns 200, with \"ok: false\" (see ToolError).", "content": {"application/json": {"schema": {"description": "Tool result (JSON; plain text under \"text\")."}}}}, "401": {"$ref": "#/components/responses/E401"}, "404": {"$ref": "#/components/responses/E404"}, "422": {"$ref": "#/components/responses/E422"}, "429": {"$ref": "#/components/responses/E429"}, "502": {"$ref": "#/components/responses/E502"}}}}}, "schemas": {"t.input": {"type": "object", "properties": {}}}}}],
  ["description absent", {"name": "d", "title": "T"}, {"v": {"paths": {"/d": {"post": {"operationId": "d", "summary": "T", "description": "T", "tags": ["fs"], "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/d.input"}}}}, "responses": {"200": {"description": "Tool result. A TOOL failure also returns 200, with \"ok: false\" (see ToolError).", "content": {"application/json": {"schema": {"description": "Tool result (JSON; plain text under \"text\")."}}}}, "401": {"$ref": "#/components/responses/E401"}, "404": {"$ref": "#/components/responses/E404"}, "422": {"$ref": "#/components/responses/E422"}, "429": {"$ref": "#/components/responses/E429"}, "502": {"$ref": "#/components/responses/E502"}}}}}, "schemas": {"d.input": {"type": "object", "properties": {}}}}}],
  ["description null", {"name": "d", "description": null}, {"v": {"paths": {"/d": {"post": {"operationId": "d", "summary": "d", "description": "d", "tags": ["fs"], "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/d.input"}}}}, "responses": {"200": {"description": "Tool result. A TOOL failure also returns 200, with \"ok: false\" (see ToolError).", "content": {"application/json": {"schema": {"description": "Tool result (JSON; plain text under \"text\")."}}}}, "401": {"$ref": "#/components/responses/E401"}, "404": {"$ref": "#/components/responses/E404"}, "422": {"$ref": "#/components/responses/E422"}, "429": {"$ref": "#/components/responses/E429"}, "502": {"$ref": "#/components/responses/E502"}}}}}, "schemas": {"d.input": {"type": "object", "properties": {}}}}}],
  ["definitions", {"name": "df", "inputSchema": {"definitions": {"A": {"type": "string"}}, "properties": {"a": {"$ref": "#/definitions/A"}}}}, {"v": {"paths": {"/df": {"post": {"operationId": "df", "summary": "df", "description": "df", "tags": ["fs"], "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/df.input"}}}}, "responses": {"200": {"description": "Tool result. A TOOL failure also returns 200, with \"ok: false\" (see ToolError).", "content": {"application/json": {"schema": {"description": "Tool result (JSON; plain text under \"text\")."}}}}, "401": {"$ref": "#/components/responses/E401"}, "404": {"$ref": "#/components/responses/E404"}, "422": {"$ref": "#/components/responses/E422"}, "429": {"$ref": "#/components/responses/E429"}, "502": {"$ref": "#/components/responses/E502"}}}}}, "schemas": {"df.A": {"type": "string"}, "df.input": {"properties": {"a": {"$ref": "#/components/schemas/df.A"}}, "type": "object"}}}}],
  ["defs empty", {"name": "de", "inputSchema": {"$defs": {}, "definitions": {"B": {}}}}, {"v": {"paths": {"/de": {"post": {"operationId": "de", "summary": "de", "description": "de", "tags": ["fs"], "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/de.input"}}}}, "responses": {"200": {"description": "Tool result. A TOOL failure also returns 200, with \"ok: false\" (see ToolError).", "content": {"application/json": {"schema": {"description": "Tool result (JSON; plain text under \"text\")."}}}}, "401": {"$ref": "#/components/responses/E401"}, "404": {"$ref": "#/components/responses/E404"}, "422": {"$ref": "#/components/responses/E422"}, "429": {"$ref": "#/components/responses/E429"}, "502": {"$ref": "#/components/responses/E502"}}}}}, "schemas": {"de.B": {}, "de.input": {"type": "object", "properties": {}}}}}],
  ["defs list", {"name": "dl", "inputSchema": {"$defs": [1]}}, {"e": "TypeError: 'object' object has no attribute 'items'"}],
  ["input list", {"name": "il", "inputSchema": [1]}, {"v": {"paths": {"/il": {"post": {"operationId": "il", "summary": "il", "description": "il", "tags": ["fs"], "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/il.input"}}}}, "responses": {"200": {"description": "Tool result. A TOOL failure also returns 200, with \"ok: false\" (see ToolError).", "content": {"application/json": {"schema": {"description": "Tool result (JSON; plain text under \"text\")."}}}}, "401": {"$ref": "#/components/responses/E401"}, "404": {"$ref": "#/components/responses/E404"}, "422": {"$ref": "#/components/responses/E422"}, "429": {"$ref": "#/components/responses/E429"}, "502": {"$ref": "#/components/responses/E502"}}}}}, "schemas": {"il.input": {"type": "object", "properties": {}}}}}],
  ["input empty", {"name": "ie", "inputSchema": {}}, {"v": {"paths": {"/ie": {"post": {"operationId": "ie", "summary": "ie", "description": "ie", "tags": ["fs"], "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/ie.input"}}}}, "responses": {"200": {"description": "Tool result. A TOOL failure also returns 200, with \"ok: false\" (see ToolError).", "content": {"application/json": {"schema": {"description": "Tool result (JSON; plain text under \"text\")."}}}}, "401": {"$ref": "#/components/responses/E401"}, "404": {"$ref": "#/components/responses/E404"}, "422": {"$ref": "#/components/responses/E422"}, "429": {"$ref": "#/components/responses/E429"}, "502": {"$ref": "#/components/responses/E502"}}}}}, "schemas": {"ie.input": {"type": "object", "properties": {}}}}}],
  ["annotations list", {"name": "al", "annotations": [1]}, {"e": "TypeError: 'object' object has no attribute 'get'"}],
  ["annotations hints text", {"name": "ah", "annotations": {"readOnlyHint": "x", "openWorldHint": null}}, {"v": {"paths": {"/ah": {"post": {"operationId": "ah", "summary": "ah", "description": "ah", "tags": ["fs"], "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/ah.input"}}}}, "responses": {"200": {"description": "Tool result. A TOOL failure also returns 200, with \"ok: false\" (see ToolError).", "content": {"application/json": {"schema": {"description": "Tool result (JSON; plain text under \"text\")."}}}}, "401": {"$ref": "#/components/responses/E401"}, "404": {"$ref": "#/components/responses/E404"}, "422": {"$ref": "#/components/responses/E422"}, "429": {"$ref": "#/components/responses/E429"}, "502": {"$ref": "#/components/responses/E502"}}, "x-elpis-annotations": {"readOnlyHint": "x", "openWorldHint": null}}}}, "schemas": {"ah.input": {"type": "object", "properties": {}}}}}],
  ["output list", {"name": "ol", "outputSchema": [1]}, {"v": {"paths": {"/ol": {"post": {"operationId": "ol", "summary": "ol", "description": "ol", "tags": ["fs"], "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/ol.input"}}}}, "responses": {"200": {"description": "Tool result. A TOOL failure also returns 200, with \"ok: false\" (see ToolError).", "content": {"application/json": {"schema": {"description": "Tool result (JSON; plain text under \"text\")."}}}}, "401": {"$ref": "#/components/responses/E401"}, "404": {"$ref": "#/components/responses/E404"}, "422": {"$ref": "#/components/responses/E422"}, "429": {"$ref": "#/components/responses/E429"}, "502": {"$ref": "#/components/responses/E502"}}}}}, "schemas": {"ol.input": {"type": "object", "properties": {}}}}}],
  ["name with space", {"name": "a b/c", "inputSchema": {"type": "object", "$defs": {"x y": {}}}}, {"v": {"paths": {"/a b/c": {"post": {"operationId": "a b/c", "summary": "a b/c", "description": "a b/c", "tags": ["fs"], "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/a_b_c.input"}}}}, "responses": {"200": {"description": "Tool result. A TOOL failure also returns 200, with \"ok: false\" (see ToolError).", "content": {"application/json": {"schema": {"description": "Tool result (JSON; plain text under \"text\")."}}}}, "401": {"$ref": "#/components/responses/E401"}, "404": {"$ref": "#/components/responses/E404"}, "422": {"$ref": "#/components/responses/E422"}, "429": {"$ref": "#/components/responses/E429"}, "502": {"$ref": "#/components/responses/E502"}}}}}, "schemas": {"a_b_c.x_y": {}, "a_b_c.input": {"type": "object", "properties": {}}}}}],
];
// prettier-ignore
const SPEC_CHANGED: Record<string, unknown> = {
  // a `$defs` or `annotations` that is no object is ignored
  ["defs list"]: {"v": {"paths": {"/dl": {"post": {"operationId": "dl", "summary": "dl", "description": "dl", "tags": ["fs"], "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/dl.input"}}}}, "responses": {"200": {"description": "Tool result. A TOOL failure also returns 200, with \"ok: false\" (see ToolError).", "content": {"application/json": {"schema": {"description": "Tool result (JSON; plain text under \"text\")."}}}}, "401": {"$ref": "#/components/responses/E401"}, "404": {"$ref": "#/components/responses/E404"}, "422": {"$ref": "#/components/responses/E422"}, "429": {"$ref": "#/components/responses/E429"}, "502": {"$ref": "#/components/responses/E502"}}}}}, "schemas": {"dl.input": {"type": "object", "properties": {}}}}},
  ["annotations list"]: {"v": {"paths": {"/al": {"post": {"operationId": "al", "summary": "al", "description": "al", "tags": ["fs"], "requestBody": {"required": true, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/al.input"}}}}, "responses": {"200": {"description": "Tool result. A TOOL failure also returns 200, with \"ok: false\" (see ToolError).", "content": {"application/json": {"schema": {"description": "Tool result (JSON; plain text under \"text\")."}}}}, "401": {"$ref": "#/components/responses/E401"}, "404": {"$ref": "#/components/responses/E404"}, "422": {"$ref": "#/components/responses/E422"}, "429": {"$ref": "#/components/responses/E429"}, "502": {"$ref": "#/components/responses/E502"}}}}}, "schemas": {"al.input": {"type": "object", "properties": {}}}}},
};

// body of the 200 reply for one tool result: label, [result, descriptor], outcome
// prettier-ignore
const RESPONSE_VALUE: Row[] = [
  ["structured plain", [{"content": [], "structuredContent": {"a": 1}}, {}], {"v": {"a": 1}}],
  ["structured wrapped", [{"content": [], "structuredContent": {"result": 5}}, {"outputSchema": {"x-fastmcp-wrap-result": true, "properties": {"result": {"type": "integer"}}}}], {"v": 5}],
  ["structured wrapped no result", [{"content": [], "structuredContent": {"other": 5}}, {"outputSchema": {"x-fastmcp-wrap-result": true, "properties": {"result": {}}}}], {"v": {"other": 5}}],
  ["text json object", [{"content": [{"type": "text", "text": "{\"a\":1}"}]}, {}], {"v": {"a": 1}}],
  ["text json list", [{"content": [{"type": "text", "text": "[1,2]"}]}, {}], {"v": [1, 2]}],
  ["text plain", [{"content": [{"type": "text", "text": "hi"}]}, {}], {"v": {"text": "hi"}}],
  ["text json number", [{"content": [{"type": "text", "text": "5"}]}, {}], {"v": {"text": "5"}}],
  ["text json null", [{"content": [{"type": "text", "text": "null"}]}, {}], {"v": {"text": "null"}}],
  ["image", [{"content": [{"type": "image", "data": "QQ==", "mimeType": "image/png"}]}, {}], {"v": {"text": "[image image/png, ~0 KB — not shown]"}}],
  ["error", [{"content": [{"type": "text", "text": "bad"}], "isError": true}, {}], {"v": {"ok": false, "error": "bad"}}],
  ["empty", [{"content": []}, {}], {"v": []}],
  ["structured null", [{"content": [{"type": "text", "text": "t"}], "structuredContent": null}, {}], {"v": {"text": "t"}}],
  ["null", [null, {}], {"v": {"text": "null"}}],
  ["isError text", [{"content": [{"type": "text", "text": "x"}], "isError": "false"}, {}], {"v": {"ok": false, "error": "x"}}],
];
// prettier-ignore
const RESPONSE_VALUE_CHANGED: Record<string, unknown> = {
  // refused by the SDK result schema before the payload is picked
  ["null"]: {"v": "WIRE-REFUSED"},
  ["isError text"]: {"v": "WIRE-REFUSED"},
};

// arguments checked against the input schema: label, [descriptor, arguments], outcome
// prettier-ignore
const VALIDATION: Row[] = [
  ["ok", [{"name": "v", "inputSchema": {"type": "object", "properties": {"n": {"type": "integer"}}, "required": ["n"]}}, {"n": 1}], {"v": []}],
  ["missing", [{"name": "v", "inputSchema": {"type": "object", "properties": {"n": {"type": "integer"}}, "required": ["n"]}}, {}], {"v": [{"path": "(racine)", "message": "'n' is a required property"}]}],
  ["wrong type", [{"name": "v", "inputSchema": {"type": "object", "properties": {"n": {"type": "integer"}}}}, {"n": "x"}], {"v": [{"path": "n", "message": "'x' is not of type 'integer'"}]}],
  ["no schema", [{"name": "v"}, {"anything": 1}], {"v": []}],
  ["empty schema", [{"name": "v", "inputSchema": {}}, {"anything": 1}], {"v": []}],
  ["schema list", [{"name": "v", "inputSchema": [1]}, {}], {"v": []}],
  ["many errors", [{"name": "v", "inputSchema": {"type": "object", "properties": {"p0": {"type": "integer"}, "p1": {"type": "integer"}, "p2": {"type": "integer"}, "p3": {"type": "integer"}, "p4": {"type": "integer"}, "p5": {"type": "integer"}, "p6": {"type": "integer"}, "p7": {"type": "integer"}, "p8": {"type": "integer"}, "p9": {"type": "integer"}, "p10": {"type": "integer"}, "p11": {"type": "integer"}}}}, {"p0": "s", "p1": "s", "p2": "s", "p3": "s", "p4": "s", "p5": "s", "p6": "s", "p7": "s", "p8": "s", "p9": "s", "p10": "s", "p11": "s"}], {"v": [{"path": "p0", "message": "'s' is not of type 'integer'"}, {"path": "p1", "message": "'s' is not of type 'integer'"}, {"path": "p10", "message": "'s' is not of type 'integer'"}, {"path": "p11", "message": "'s' is not of type 'integer'"}, {"path": "p2", "message": "'s' is not of type 'integer'"}, {"path": "p3", "message": "'s' is not of type 'integer'"}, {"path": "p4", "message": "'s' is not of type 'integer'"}, {"path": "p5", "message": "'s' is not of type 'integer'"}, {"path": "p6", "message": "'s' is not of type 'integer'"}, {"path": "p7", "message": "'s' is not of type 'integer'"}]}],
];

// tools of a family through a fake pool: family, listed descriptors, outcome
// prettier-ignore
const FAMILY_TOOLS: Row[] = [
  ["fs", [{"name": "zeta", "_meta": {"category": "fs"}}, {"name": "alpha", "_meta": {"category": "fs"}}, {"name": "git_x", "_meta": {"category": "git"}}, {"name": "skill_run_a", "_meta": {"category": "skill"}}, {"name": "skill_save", "_meta": {"category": "skill"}}, {"name": "", "_meta": {"category": "fs"}}, {"name": "nocat"}, {"name": "tag_fs", "tags": ["fs"]}, {"name": "meta_alias", "meta": {"category": "fs"}}], {"v": [{"name": "alpha", "meta": {"category": "fs"}}, {"name": "meta_alias", "meta": {"category": "fs"}}, {"name": "tag_fs", "tags": ["fs"]}, {"name": "zeta", "meta": {"category": "fs"}}]}],
  ["skill_run", [{"name": "zeta", "_meta": {"category": "fs"}}, {"name": "alpha", "_meta": {"category": "fs"}}, {"name": "git_x", "_meta": {"category": "git"}}, {"name": "skill_run_a", "_meta": {"category": "skill"}}, {"name": "skill_save", "_meta": {"category": "skill"}}, {"name": "", "_meta": {"category": "fs"}}, {"name": "nocat"}, {"name": "tag_fs", "tags": ["fs"]}, {"name": "meta_alias", "meta": {"category": "fs"}}], {"v": [{"name": "skill_run_a", "meta": {"category": "skill"}}]}],
  ["git", [{"name": "zeta", "_meta": {"category": "fs"}}, {"name": "alpha", "_meta": {"category": "fs"}}, {"name": "git_x", "_meta": {"category": "git"}}, {"name": "skill_run_a", "_meta": {"category": "skill"}}, {"name": "skill_save", "_meta": {"category": "skill"}}, {"name": "", "_meta": {"category": "fs"}}, {"name": "nocat"}, {"name": "tag_fs", "tags": ["fs"]}, {"name": "meta_alias", "meta": {"category": "fs"}}], {"v": [{"name": "git_x", "meta": {"category": "git"}}]}],
];
// prettier-ignore
const FAMILY_TOOLS_CHANGED: Record<string, unknown> = {
  // the descriptors are returned as the server sent them (`_meta` keeps its name)
  ["fs"]: {"v": [{"name": "alpha", "_meta": {"category": "fs"}}, {"name": "meta_alias", "meta": {"category": "fs"}}, {"name": "tag_fs", "tags": ["fs"]}, {"name": "zeta", "_meta": {"category": "fs"}}]},
  ["skill_run"]: {"v": [{"name": "skill_run_a", "_meta": {"category": "skill"}}]},
  ["git"]: {"v": [{"name": "git_x", "_meta": {"category": "git"}}]},
};

const FS_CLIENT_CONFIG = { name: "srv", type: "http", url: "u" };

function fakePool(tools: Dict[]): PoolMcp {
  return { getOrConnect: async () => [{}, tools.map((t) => ({ ...t }))] } as unknown as PoolMcp;
}

/** Each row of a `*_CHANGED` table names a row of its table. */
function checkChanged(now: Record<string, unknown>, rows: Row[]): void {
  const labels = new Set(rows.map(([label]) => label));
  expect(Object.keys(now).filter((label) => !labels.has(label))).toEqual([]);
}

describe("descriptors listed by MCP servers: how they are read", () => {
  it("category, annotations, policy and traits", () => {
    checkChanged(EXTRACT_CHANGED, EXTRACT);
    for (const [label, d, expected] of EXTRACT) {
      const got = jsonable({
        category: outcome(() => onTool(d, (t) => extractCategory(t))),
        annotations: outcome(() => onTool(d, (t) => extractAnnotations(t))),
        policy: outcome(() => onTool(d, (t) => extractPolicy(t))),
        traits: outcome(() => {
          freshRegistry();
          return onTool(d, (td) => {
            const t = toolTraits("x", td);
            return { s: t.serial, r: t.replaySafe, ro: t.readOnly, m: t.mutates };
          });
        }),
      });
      expect(got, label).toEqual(EXTRACT_CHANGED[label] ?? expected);
    }
  });

  it("display descriptor of a category", () => {
    checkChanged(NORMALIZE_CHANGED, NORMALIZE);
    for (const [label, input, expected] of NORMALIZE) {
      const [name, shipped] = input as [string, Dict | null];
      expect(jsonable(outcome(() => normalizeDescriptor(name, shipped))), label).toEqual(
        NORMALIZE_CHANGED[label] ?? expected,
      );
    }
  });

  it("registry built from a list", () => {
    checkChanged(INGEST_CHANGED, INGEST);
    for (const [label, list, expected] of INGEST) {
      freshRegistry();
      const ingest = outcome(() => ingestTools(list as unknown[], "s"));
      const items = Array.isArray(list) ? (list as unknown[]) : [];
      const nameOf = (x: unknown): unknown => (x as Dict | null)?.["name"];
      const got = jsonable({
        ingest,
        hidden: outcome(() => getHiddenCategories()),
        denied: outcome(() => [...toolsDeniedFor("subagent", ["fb"])].sort()),
        traits: outcome(() =>
          items.map((x) => {
            const nm = nameOf(x);
            const t = toolTraits(typeof nm === "string" ? nm : null);
            return [nm, t.serial, t.replaySafe, t.readOnly, t.mutates];
          }),
        ),
        info: outcome(() => items.map((x) => toolInfo(String(nameOf(x) ?? "")))),
      });
      expect(got, label).toEqual(INGEST_CHANGED[label] ?? expected);
    }
  });

  it("what the model is shown for a descriptor", () => {
    checkChanged(OPENAI_CHANGED, OPENAI);
    for (const [label, d, expected] of OPENAI)
      expect(jsonable(outcome(() => onTool(d, (t) => mcpToolToOpenai(t)))), label).toEqual(
        OPENAI_CHANGED[label] ?? expected,
      );
  });
});

describe("catalogue verdicts", () => {
  it("tools offered for a server filter and the turn options", async () => {
    checkChanged(COLLECT_CHANGED, COLLECT);
    for (const [label, input, expected] of COLLECT) {
      const { filter, opts } = input as { filter: unknown; opts: Dict };
      freshRegistry();
      ingestTools(COLLECT_LIST, "s");
      const cfg: Dict = { ...FS_CLIENT_CONFIG };
      if (filter !== "(absent)") cfg["filter_categories"] = filter;
      const events: unknown[] = [];
      const options: Dict = { ...opts, pool: fakePool(COLLECT_LIST) };
      if (Array.isArray(options["allowedToolNames"]))
        options["allowedToolNames"] = new Set(options["allowedToolNames"] as string[]);
      let r: unknown;
      try {
        const c = await collectMcpTools([cfg], null, (e) => events.push(e), options);
        r = {
          v: {
            names: c.toolsPayload.map((d) => String(((d["function"] ?? {}) as Dict)["name"])),
            connected: c.connectedServerNames,
          },
        };
      } catch (e) {
        r = { e: e instanceof Error ? e.message.slice(0, 100) : String(e) };
      }
      const got = jsonable({ r, events: events.map((e) => String((e as Dict)["text"]).slice(0, 70)) });
      expect(got, label).toEqual(COLLECT_CHANGED[label] ?? expected);
    }
  });

  it("the payload of real descriptors, in order, byte for byte", async () => {
    freshRegistry();
    ingestTools(COLLECT_LIST, "s");
    const all = await collectMcpTools([FS_CLIENT_CONFIG], null, null, { pool: fakePool(COLLECT_LIST) });
    expect(JSON.stringify(all.toolsPayload)).toBe(PAYLOAD);
    const sub = await collectMcpTools([FS_CLIENT_CONFIG], null, null, {
      pool: fakePool(COLLECT_LIST),
      sousAgent: { id: "sa", deadline_ms: 0, read_only: false } as never,
    });
    expect(
      JSON.stringify(sub.toolsPayload.filter((d) => (d["function"] as Dict)["name"] === "execute_shell")),
    ).toBe(PAYLOAD_SUB_AGENT_SHELL);
  });
});

describe("OpenAPI view of the tools", () => {
  it("spec of one descriptor", () => {
    checkChanged(SPEC_CHANGED, SPEC);
    for (const [label, d, expected] of SPEC) {
      const got = outcome(() =>
        onTool(d, (t) => {
          const doc = buildSpec("fs", [t], "http://h");
          const { ToolError: _a, HTTPError: _b, ...schemas } = (doc["components"] as Dict)["schemas"] as Dict;
          return { paths: doc["paths"], schemas };
        }),
      );
      expect(jsonable(got), label).toEqual(SPEC_CHANGED[label] ?? expected);
    }
  });

  it("body of the 200 reply", () => {
    checkChanged(RESPONSE_VALUE_CHANGED, RESPONSE_VALUE);
    for (const [label, input, expected] of RESPONSE_VALUE) {
      const [result, tool] = input as [unknown, Dict];
      const read = toolCallResultSchema.safeParse(result);
      const got = outcome(() =>
        read.success ? onTool({ name: "t", ...tool }, (t) => responseValue(read.data, t)) : "WIRE-REFUSED",
      );
      expect(jsonable(got), label).toEqual(RESPONSE_VALUE_CHANGED[label] ?? expected);
    }
  });

  it("arguments checked against the input schema", () => {
    for (const [label, input, expected] of VALIDATION) {
      const [tool, args] = input as [Dict, unknown];
      expect(jsonable(outcome(() => onTool(tool, (t) => validationErrors(t, args)))), label).toEqual(
        expected,
      );
    }
  });

  it("tools of a family, filtered and sorted", async () => {
    checkChanged(FAMILY_TOOLS_CHANGED, FAMILY_TOOLS);
    for (const [family, listed, expected] of FAMILY_TOOLS) {
      clearCache();
      const pool = fakePool(listed as Dict[]) as unknown as Parameters<typeof familyTools>[1];
      let r: unknown;
      try {
        r = { v: await familyTools(family, pool) };
      } catch (e) {
        r = { e: e instanceof Error ? `${e.name}: ${e.message}`.slice(0, 80) : String(e) };
      }
      expect(jsonable(r), family).toEqual(FAMILY_TOOLS_CHANGED[family] ?? expected);
    }
  });
});

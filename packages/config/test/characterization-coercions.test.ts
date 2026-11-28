// SPDX-License-Identifier: MIT
/** packages/config/test/characterization-coercions.test.ts — today's reading of config.json and env values (boot settings, live readers, boot read paths, unchanged save), pinned as literals before one schema replaces the coercion helpers. */
import { DOSSIER_TEST } from "./environnement";

import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  calculerReglages,
  config,
  featureEnabled,
  httpsEnabled,
  httpsPorts,
  maxRecentChats,
  mettreAJourConfigJson,
  reinitialiserCaches,
  reloadCompressionConfigFromDisk,
  reloadDesktopConfigFromDisk,
  reloadMemoryConfigFromDisk,
  sandboxImportMaxPct,
  sessionCookieAttrs,
  surchargerConfig,
} from "../src/index";
import type { Reglages } from "../src/index";

const RACINE = realpathSync(path.resolve(import.meta.dirname, "..", "..", ".."));
const NINES = "9".repeat(400);

/** Row order of every table: the forms a hand-edited config.json value can take. */
// prettier-ignore
const FILE_VALUES: readonly (readonly [label: string, value: unknown])[] = [
  ["true", true], ["false", false], ['"true"', "true"], ['"false"', "false"], ['"1"', "1"], ['"0"', "0"],
  ['"on"', "on"], ['"off"', "off"], ['"oui"', "oui"], ['""', ""], ["null", null], ["12", 12], ['"12"', "12"],
  ['" 12 "', " 12 "], ['"12.5"', "12.5"], ["12.5", 12.5], ['"nan"', "nan"], ['"inf"', "inf"], ["NINES", NINES],
  ['"1_000"', "1_000"], ["[]", []], ["{}", {}],
];

/** Column order of the boot tables: `undefined` is an unset variable. */
const ENV_VALUES: readonly (string | undefined)[] = [
  undefined,
  "",
  "1",
  "true",
  "on",
  "0",
  "false",
  "off",
  "12",
  "abc",
];

type Rows = readonly (readonly [file: string, cells: readonly unknown[]])[];

interface BootTable {
  key: keyof Reglages;
  path: string;
  /** Env variable read for the key; `null`: the file alone (one cell, env unset). */
  env: string | null;
  rows: Rows;
}

/**
 * Settings computed by `calculerReglages` with the file value at `path` and the env value in `env`.
 * Each row comment gives what `deploy/configure.py` `as_bool` reads for the same file value.
 * env columns: unset, "", "1", "true", "on", "0", "false", "off", "12", "abc".
 */
// prettier-ignore
const BOOT: readonly BootTable[] = [
  // boolean: an env boolean word decides, else the file value (a boolean, 0/1 or a boolean word; unset or unreadable: default)
  { key: "LLAMA_RETURN_PROGRESS", path: "llama.return_progress", env: "LLAMA_RETURN_PROGRESS", rows: [
    ['true', [true, true, true, true, true, false, false, false, true, true]], // as_bool: true
    ['false', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"true"', [true, true, true, true, true, false, false, false, true, true]], // as_bool: true
    ['"false"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"1"', [true, true, true, true, true, false, false, false, true, true]], // as_bool: true
    ['"0"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"on"', [true, true, true, true, true, false, false, false, true, true]], // as_bool: true
    ['"off"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"oui"', [true, true, true, true, true, false, false, false, true, true]], // as_bool: true
    ['""', [true, true, true, true, true, false, false, false, true, true]], // as_bool: false
    ['null', [true, true, true, true, true, false, false, false, true, true]], // as_bool: false
    ['12', [true, true, true, true, true, false, false, false, true, true]], // as_bool: false
    ['"12"', [true, true, true, true, true, false, false, false, true, true]], // as_bool: false
    ['" 12 "', [true, true, true, true, true, false, false, false, true, true]], // as_bool: false
    ['"12.5"', [true, true, true, true, true, false, false, false, true, true]], // as_bool: false
    ['12.5', [true, true, true, true, true, false, false, false, true, true]], // as_bool: false
    ['"nan"', [true, true, true, true, true, false, false, false, true, true]], // as_bool: false
    ['"inf"', [true, true, true, true, true, false, false, false, true, true]], // as_bool: false
    ['NINES', [true, true, true, true, true, false, false, false, true, true]], // as_bool: false
    ['"1_000"', [true, true, true, true, true, false, false, false, true, true]], // as_bool: false
    ['[]', [true, true, true, true, true, false, false, false, true, true]], // as_bool: false
    ['{}', [true, true, true, true, true, false, false, false, true, true]], // as_bool: false
  ] },
  // boolean switch: an env boolean word decides (the file is then not read), else the file value
  { key: "DESKTOP_EXPOSE_RAW_TOOLS", path: "desktop.expose_raw_tools", env: "APP_DESKTOP_EXPOSE_RAW_TOOLS", rows: [
    ['true', [true, true, true, true, true, false, false, false, true, true]], // as_bool: true
    ['false', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"true"', [true, true, true, true, true, false, false, false, true, true]], // as_bool: true
    ['"false"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"1"', [true, true, true, true, true, false, false, false, true, true]], // as_bool: true
    ['"0"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"on"', [true, true, true, true, true, false, false, false, true, true]], // as_bool: true
    ['"off"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"oui"', [true, true, true, true, true, false, false, false, true, true]], // as_bool: true
    ['""', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['null', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['12', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"12"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['" 12 "', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"12.5"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['12.5', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"nan"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"inf"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['NINES', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"1_000"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['[]', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['{}', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
  ] },
  // debug capture: unset env reads the file, a boolean word decides, other env text turns it off; an unreadable file value turns it off
  { key: "LLM_DEBUG_ENABLED", path: "llm.debug.enabled", env: "APP_LLM_DEBUG_ENABLED", rows: [
    ['true', [true, true, true, true, true, false, false, false, false, false]], // as_bool: true
    ['false', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"true"', [true, true, true, true, true, false, false, false, false, false]], // as_bool: true
    ['"false"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"1"', [true, true, true, true, true, false, false, false, false, false]], // as_bool: true
    ['"0"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"on"', [true, true, true, true, true, false, false, false, false, false]], // as_bool: true
    ['"off"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"oui"', [true, true, true, true, true, false, false, false, false, false]], // as_bool: true
    ['""', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['null', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['12', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"12"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['" 12 "', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"12.5"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['12.5', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"nan"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"inf"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['NINES', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"1_000"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['[]', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['{}', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
  ] },
  // boolean: an env boolean word decides, else the file value
  { key: "DETACH_RUN_ON_DISCONNECT", path: "llm.detach_run_on_disconnect", env: "APP_DETACH_RUN_ON_DISCONNECT", rows: [
    ['true', [true, true, true, true, true, false, false, false, true, true]], // as_bool: true
    ['false', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"true"', [true, true, true, true, true, false, false, false, true, true]], // as_bool: true
    ['"false"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"1"', [true, true, true, true, true, false, false, false, true, true]], // as_bool: true
    ['"0"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"on"', [true, true, true, true, true, false, false, false, true, true]], // as_bool: true
    ['"off"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"oui"', [true, true, true, true, true, false, false, false, true, true]], // as_bool: true
    ['""', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['null', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['12', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"12"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['" 12 "', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"12.5"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['12.5', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"nan"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"inf"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['NINES', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['"1_000"', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['[]', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
    ['{}', [false, false, true, true, true, false, false, false, false, false]], // as_bool: false
  ] },
  // boolean read from the file only
  { key: "COMPRESSION_ENABLED", path: "llm.compression.enabled", env: null, rows: [
    ['true', [true]], // as_bool: true
    ['false', [false]], // as_bool: false
    ['"true"', [true]], // as_bool: true
    ['"false"', [false]], // as_bool: false
    ['"1"', [true]], // as_bool: true
    ['"0"', [false]], // as_bool: false
    ['"on"', [true]], // as_bool: true
    ['"off"', [false]], // as_bool: false
    ['"oui"', [true]], // as_bool: true
    ['""', [true]], // as_bool: false
    ['null', [true]], // as_bool: false
    ['12', [true]], // as_bool: false
    ['"12"', [true]], // as_bool: false
    ['" 12 "', [true]], // as_bool: false
    ['"12.5"', [true]], // as_bool: false
    ['12.5', [true]], // as_bool: false
    ['"nan"', [true]], // as_bool: false
    ['"inf"', [true]], // as_bool: false
    ['NINES', [true]], // as_bool: false
    ['"1_000"', [true]], // as_bool: false
    ['[]', [true]], // as_bool: false
    ['{}', [true]], // as_bool: false
  ] },
  // integer
  { key: "LLAMA_TIMEOUT_SEC", path: "llama.timeout_sec", env: "LLAMA_TIMEOUT_SEC", rows: [
    ['true', [600, 600, 1, 600, 600, 0, 600, 600, 12, 600]],
    ['false', [600, 600, 1, 600, 600, 0, 600, 600, 12, 600]],
    ['"true"', [600, 600, 1, 600, 600, 0, 600, 600, 12, 600]],
    ['"false"', [600, 600, 1, 600, 600, 0, 600, 600, 12, 600]],
    ['"1"', [1, 1, 1, 1, 1, 0, 1, 1, 12, 1]],
    ['"0"', [0, 0, 1, 0, 0, 0, 0, 0, 12, 0]],
    ['"on"', [600, 600, 1, 600, 600, 0, 600, 600, 12, 600]],
    ['"off"', [600, 600, 1, 600, 600, 0, 600, 600, 12, 600]],
    ['"oui"', [600, 600, 1, 600, 600, 0, 600, 600, 12, 600]],
    ['""', [600, 600, 1, 600, 600, 0, 600, 600, 12, 600]],
    ['null', [600, 600, 1, 600, 600, 0, 600, 600, 12, 600]],
    ['12', [12, 12, 1, 12, 12, 0, 12, 12, 12, 12]],
    ['"12"', [12, 12, 1, 12, 12, 0, 12, 12, 12, 12]],
    ['" 12 "', [12, 12, 1, 12, 12, 0, 12, 12, 12, 12]],
    ['"12.5"', [600, 600, 1, 600, 600, 0, 600, 600, 12, 600]],
    ['12.5', [12, 12, 1, 12, 12, 0, 12, 12, 12, 12]],
    ['"nan"', [600, 600, 1, 600, 600, 0, 600, 600, 12, 600]],
    ['"inf"', [600, 600, 1, 600, 600, 0, 600, 600, 12, 600]],
    ['NINES', [600, 600, 1, 600, 600, 0, 600, 600, 12, 600]],
    ['"1_000"', [600, 600, 1, 600, 600, 0, 600, 600, 12, 600]],
    ['[]', [600, 600, 1, 600, 600, 0, 600, 600, 12, 600]],
    ['{}', [600, 600, 1, 600, 600, 0, 600, 600, 12, 600]],
  ] },
  // integer bounded to [5, 300]
  { key: "VISION_TIMEOUT_SEC", path: "vision.timeout_sec", env: "APP_VISION_TIMEOUT_SEC", rows: [
    ['true', [30, 30, 5, 30, 30, 5, 30, 30, 12, 30]],
    ['false', [30, 30, 5, 30, 30, 5, 30, 30, 12, 30]],
    ['"true"', [30, 30, 5, 30, 30, 5, 30, 30, 12, 30]],
    ['"false"', [30, 30, 5, 30, 30, 5, 30, 30, 12, 30]],
    ['"1"', [5, 5, 5, 5, 5, 5, 5, 5, 12, 5]],
    ['"0"', [5, 5, 5, 5, 5, 5, 5, 5, 12, 5]],
    ['"on"', [30, 30, 5, 30, 30, 5, 30, 30, 12, 30]],
    ['"off"', [30, 30, 5, 30, 30, 5, 30, 30, 12, 30]],
    ['"oui"', [30, 30, 5, 30, 30, 5, 30, 30, 12, 30]],
    ['""', [30, 30, 5, 30, 30, 5, 30, 30, 12, 30]],
    ['null', [30, 30, 5, 30, 30, 5, 30, 30, 12, 30]],
    ['12', [12, 12, 5, 12, 12, 5, 12, 12, 12, 12]],
    ['"12"', [12, 12, 5, 12, 12, 5, 12, 12, 12, 12]],
    ['" 12 "', [12, 12, 5, 12, 12, 5, 12, 12, 12, 12]],
    ['"12.5"', [30, 30, 5, 30, 30, 5, 30, 30, 12, 30]],
    ['12.5', [12, 12, 5, 12, 12, 5, 12, 12, 12, 12]],
    ['"nan"', [30, 30, 5, 30, 30, 5, 30, 30, 12, 30]],
    ['"inf"', [30, 30, 5, 30, 30, 5, 30, 30, 12, 30]],
    ['NINES', [30, 30, 5, 30, 30, 5, 30, 30, 12, 30]],
    ['"1_000"', [30, 30, 5, 30, 30, 5, 30, 30, 12, 30]],
    ['[]', [30, 30, 5, 30, 30, 5, 30, 30, 12, 30]],
    ['{}', [30, 30, 5, 30, 30, 5, 30, 30, 12, 30]],
  ] },
  // float
  { key: "LLAMA_RETRY_BACKOFF_SEC", path: "llama.retry_backoff_sec", env: "LLAMA_RETRY_BACKOFF_SEC", rows: [
    ['true', [0.6, 0.6, 1, 0.6, 0.6, 0, 0.6, 0.6, 12, 0.6]],
    ['false', [0.6, 0.6, 1, 0.6, 0.6, 0, 0.6, 0.6, 12, 0.6]],
    ['"true"', [0.6, 0.6, 1, 0.6, 0.6, 0, 0.6, 0.6, 12, 0.6]],
    ['"false"', [0.6, 0.6, 1, 0.6, 0.6, 0, 0.6, 0.6, 12, 0.6]],
    ['"1"', [1, 1, 1, 1, 1, 0, 1, 1, 12, 1]],
    ['"0"', [0, 0, 1, 0, 0, 0, 0, 0, 12, 0]],
    ['"on"', [0.6, 0.6, 1, 0.6, 0.6, 0, 0.6, 0.6, 12, 0.6]],
    ['"off"', [0.6, 0.6, 1, 0.6, 0.6, 0, 0.6, 0.6, 12, 0.6]],
    ['"oui"', [0.6, 0.6, 1, 0.6, 0.6, 0, 0.6, 0.6, 12, 0.6]],
    ['""', [0.6, 0.6, 1, 0.6, 0.6, 0, 0.6, 0.6, 12, 0.6]],
    ['null', [0.6, 0.6, 1, 0.6, 0.6, 0, 0.6, 0.6, 12, 0.6]],
    ['12', [12, 12, 1, 12, 12, 0, 12, 12, 12, 12]],
    ['"12"', [12, 12, 1, 12, 12, 0, 12, 12, 12, 12]],
    ['" 12 "', [12, 12, 1, 12, 12, 0, 12, 12, 12, 12]],
    ['"12.5"', [12.5, 12.5, 1, 12.5, 12.5, 0, 12.5, 12.5, 12, 12.5]],
    ['12.5', [12.5, 12.5, 1, 12.5, 12.5, 0, 12.5, 12.5, 12, 12.5]],
    ['"nan"', [0.6, 0.6, 1, 0.6, 0.6, 0, 0.6, 0.6, 12, 0.6]],
    ['"inf"', [0.6, 0.6, 1, 0.6, 0.6, 0, 0.6, 0.6, 12, 0.6]],
    ['NINES', [0.6, 0.6, 1, 0.6, 0.6, 0, 0.6, 0.6, 12, 0.6]],
    ['"1_000"', [0.6, 0.6, 1, 0.6, 0.6, 0, 0.6, 0.6, 12, 0.6]],
    ['[]', [0.6, 0.6, 1, 0.6, 0.6, 0, 0.6, 0.6, 12, 0.6]],
    ['{}', [0.6, 0.6, 1, 0.6, 0.6, 0, 0.6, 0.6, 12, 0.6]],
  ] },
  // float bounded to [0.2, 0.9]
  { key: "COMPACTION_PARTIAL_TARGET_RATIO", path: "llm.compaction.partial_target_ratio", env: "APP_COMPACTION_PARTIAL_TARGET_RATIO", rows: [
    ['true', [0.6, 0.6, 0.9, 0.6, 0.6, 0.2, 0.6, 0.6, 0.9, 0.6]],
    ['false', [0.6, 0.6, 0.9, 0.6, 0.6, 0.2, 0.6, 0.6, 0.9, 0.6]],
    ['"true"', [0.6, 0.6, 0.9, 0.6, 0.6, 0.2, 0.6, 0.6, 0.9, 0.6]],
    ['"false"', [0.6, 0.6, 0.9, 0.6, 0.6, 0.2, 0.6, 0.6, 0.9, 0.6]],
    ['"1"', [0.9, 0.9, 0.9, 0.9, 0.9, 0.2, 0.9, 0.9, 0.9, 0.9]],
    ['"0"', [0.2, 0.2, 0.9, 0.2, 0.2, 0.2, 0.2, 0.2, 0.9, 0.2]],
    ['"on"', [0.6, 0.6, 0.9, 0.6, 0.6, 0.2, 0.6, 0.6, 0.9, 0.6]],
    ['"off"', [0.6, 0.6, 0.9, 0.6, 0.6, 0.2, 0.6, 0.6, 0.9, 0.6]],
    ['"oui"', [0.6, 0.6, 0.9, 0.6, 0.6, 0.2, 0.6, 0.6, 0.9, 0.6]],
    ['""', [0.6, 0.6, 0.9, 0.6, 0.6, 0.2, 0.6, 0.6, 0.9, 0.6]],
    ['null', [0.6, 0.6, 0.9, 0.6, 0.6, 0.2, 0.6, 0.6, 0.9, 0.6]],
    ['12', [0.9, 0.9, 0.9, 0.9, 0.9, 0.2, 0.9, 0.9, 0.9, 0.9]],
    ['"12"', [0.9, 0.9, 0.9, 0.9, 0.9, 0.2, 0.9, 0.9, 0.9, 0.9]],
    ['" 12 "', [0.9, 0.9, 0.9, 0.9, 0.9, 0.2, 0.9, 0.9, 0.9, 0.9]],
    ['"12.5"', [0.9, 0.9, 0.9, 0.9, 0.9, 0.2, 0.9, 0.9, 0.9, 0.9]],
    ['12.5', [0.9, 0.9, 0.9, 0.9, 0.9, 0.2, 0.9, 0.9, 0.9, 0.9]],
    ['"nan"', [0.6, 0.6, 0.9, 0.6, 0.6, 0.2, 0.6, 0.6, 0.9, 0.6]],
    ['"inf"', [0.6, 0.6, 0.9, 0.6, 0.6, 0.2, 0.6, 0.6, 0.9, 0.6]],
    ['NINES', [0.6, 0.6, 0.9, 0.6, 0.6, 0.2, 0.6, 0.6, 0.9, 0.6]],
    ['"1_000"', [0.6, 0.6, 0.9, 0.6, 0.6, 0.2, 0.6, 0.6, 0.9, 0.6]],
    ['[]', [0.6, 0.6, 0.9, 0.6, 0.6, 0.2, 0.6, 0.6, 0.9, 0.6]],
    ['{}', [0.6, 0.6, 0.9, 0.6, 0.6, 0.2, 0.6, 0.6, 0.9, 0.6]],
  ] },
  // float with a floor of 5
  { key: "DB_TIMEOUT", path: "database.timeout", env: "APP_DB_TIMEOUT", rows: [
    ['true', [60, 60, 5, 60, 60, 5, 60, 60, 12, 60]],
    ['false', [60, 60, 5, 60, 60, 5, 60, 60, 12, 60]],
    ['"true"', [60, 60, 5, 60, 60, 5, 60, 60, 12, 60]],
    ['"false"', [60, 60, 5, 60, 60, 5, 60, 60, 12, 60]],
    ['"1"', [5, 5, 5, 5, 5, 5, 5, 5, 12, 5]],
    ['"0"', [5, 5, 5, 5, 5, 5, 5, 5, 12, 5]],
    ['"on"', [60, 60, 5, 60, 60, 5, 60, 60, 12, 60]],
    ['"off"', [60, 60, 5, 60, 60, 5, 60, 60, 12, 60]],
    ['"oui"', [60, 60, 5, 60, 60, 5, 60, 60, 12, 60]],
    ['""', [60, 60, 5, 60, 60, 5, 60, 60, 12, 60]],
    ['null', [60, 60, 5, 60, 60, 5, 60, 60, 12, 60]],
    ['12', [12, 12, 5, 12, 12, 5, 12, 12, 12, 12]],
    ['"12"', [12, 12, 5, 12, 12, 5, 12, 12, 12, 12]],
    ['" 12 "', [12, 12, 5, 12, 12, 5, 12, 12, 12, 12]],
    ['"12.5"', [12.5, 12.5, 5, 12.5, 12.5, 5, 12.5, 12.5, 12, 12.5]],
    ['12.5', [12.5, 12.5, 5, 12.5, 12.5, 5, 12.5, 12.5, 12, 12.5]],
    ['"nan"', [60, 60, 5, 60, 60, 5, 60, 60, 12, 60]],
    ['"inf"', [60, 60, 5, 60, 60, 5, 60, 60, 12, 60]],
    ['NINES', [60, 60, 5, 60, 60, 5, 60, 60, 12, 60]],
    ['"1_000"', [60, 60, 5, 60, 60, 5, 60, 60, 12, 60]],
    ['[]', [60, 60, 5, 60, 60, 5, 60, 60, 12, 60]],
    ['{}', [60, 60, 5, 60, 60, 5, 60, 60, 12, 60]],
  ] },
  // text
  { key: "LLAMA_MODEL", path: "llama.model", env: "LLAMA_MODEL", rows: [
    ['true', ["local-model", "local-model", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['false', ["local-model", "local-model", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"true"', ["true", "true", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"false"', ["false", "false", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"1"', ["1", "1", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"0"', ["0", "0", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"on"', ["on", "on", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"off"', ["off", "off", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"oui"', ["oui", "oui", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['""', ["local-model", "local-model", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['null', ["local-model", "local-model", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['12', ["local-model", "local-model", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"12"', ["12", "12", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['" 12 "', [" 12 ", " 12 ", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"12.5"', ["12.5", "12.5", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['12.5', ["local-model", "local-model", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"nan"', ["nan", "nan", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"inf"', ["inf", "inf", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['NINES', [NINES, NINES, "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"1_000"', ["1_000", "1_000", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['[]', ["local-model", "local-model", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['{}', ["local-model", "local-model", "1", "true", "on", "0", "false", "off", "12", "abc"]],
  ] },
  // port: an integer in the file, text in the setting
  { key: "LLAMA_PORT", path: "llama.port", env: "LLAMA_PORT", rows: [
    ['true', ["8080", "8080", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['false', ["8080", "8080", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"true"', ["8080", "8080", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"false"', ["8080", "8080", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"1"', ["1", "1", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"0"', ["0", "0", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"on"', ["8080", "8080", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"off"', ["8080", "8080", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"oui"', ["8080", "8080", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['""', ["8080", "8080", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['null', ["8080", "8080", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['12', ["12", "12", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"12"', ["12", "12", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['" 12 "', ["12", "12", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"12.5"', ["8080", "8080", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['12.5', ["12", "12", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"nan"', ["8080", "8080", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"inf"', ["8080", "8080", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['NINES', ["8080", "8080", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['"1_000"', ["8080", "8080", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['[]', ["8080", "8080", "1", "true", "on", "0", "false", "off", "12", "abc"]],
    ['{}', ["8080", "8080", "1", "true", "on", "0", "false", "off", "12", "abc"]],
  ] },
  // list, file only
  { key: "DESKTOP_TARGETS", path: "desktop.targets", env: null, rows: [
    ['true', [[]]],
    ['false', [[]]],
    ['"true"', [[]]],
    ['"false"', [[]]],
    ['"1"', [[]]],
    ['"0"', [[]]],
    ['"on"', [[]]],
    ['"off"', [[]]],
    ['"oui"', [[]]],
    ['""', [[]]],
    ['null', [[]]],
    ['12', [[]]],
    ['"12"', [[]]],
    ['" 12 "', [[]]],
    ['"12.5"', [[]]],
    ['12.5', [[]]],
    ['"nan"', [[]]],
    ['"inf"', [[]]],
    ['NINES', [[]]],
    ['"1_000"', [[]]],
    ['[]', [[]]],
    ['{}', [[]]],
  ] },
  // dict, file only
  { key: "VISION_RESPONSE_MAP", path: "vision.response_map", env: null, rows: [
    ['true', [{}]],
    ['false', [{}]],
    ['"true"', [{}]],
    ['"false"', [{}]],
    ['"1"', [{}]],
    ['"0"', [{}]],
    ['"on"', [{}]],
    ['"off"', [{}]],
    ['"oui"', [{}]],
    ['""', [{}]],
    ['null', [{}]],
    ['12', [{}]],
    ['"12"', [{}]],
    ['" 12 "', [{}]],
    ['"12.5"', [{}]],
    ['12.5', [{}]],
    ['"nan"', [{}]],
    ['"inf"', [{}]],
    ['NINES', [{}]],
    ['"1_000"', [{}]],
    ['[]', [{}]],
    ['{}', [{}]],
  ] },
];

/** Live readers and hot reloads, one column each (the value written alone at the column's key); the reloads start from a current value no file value gives. */
const LIVE_COLUMNS: readonly (readonly [path: string, read: () => unknown])[] = [
  ["security.https.enabled", () => httpsEnabled()],
  ["security.https.main_port", () => httpsPorts().main],
  ["security.session.https_only", () => sessionCookieAttrs().https_only],
  ["security.session.max_age_sec", () => sessionCookieAttrs().max_age],
  ["security.session.cookie_name", () => sessionCookieAttrs().cookie_name],
  ["features.x", () => featureEnabled("x")],
  ["app.max_recent_chats", () => maxRecentChats()],
  ["app.sandbox_import_max_pct", () => sandboxImportMaxPct()],
  [
    "vision.timeout_sec",
    () => reloaded({ VISION_TIMEOUT_SEC: 77 }, reloadDesktopConfigFromDisk).VISION_TIMEOUT_SEC,
  ],
  [
    "llm.compaction.partial_target_ratio",
    () =>
      reloaded({ COMPACTION_PARTIAL_TARGET_RATIO: 0.45 }, reloadCompressionConfigFromDisk)
        .COMPACTION_PARTIAL_TARGET_RATIO,
  ],
  [
    "llm.compression.enabled",
    () => reloaded({ COMPRESSION_ENABLED: false }, reloadCompressionConfigFromDisk).COMPRESSION_ENABLED,
  ],
  [
    "llm.compression.external_model",
    () =>
      reloaded({ COMPRESSION_EXTERNAL_MODEL: "current-model" }, reloadCompressionConfigFromDisk)
        .COMPRESSION_EXTERNAL_MODEL,
  ],
  [
    "memory.memory_char_limit",
    () => reloaded({ MEMORY_MD_CHAR_LIMIT: 777 }, reloadMemoryConfigFromDisk).MEMORY_MD_CHAR_LIMIT,
  ],
];

/**
 * Columns: httpsEnabled, httpsPorts().main, https_only, max_age, cookie_name, featureEnabled("x"),
 * maxRecentChats (boot value 40), sandboxImportMaxPct (default 60), then after a forced reload:
 * VISION_TIMEOUT_SEC (from 77), COMPACTION_PARTIAL_TARGET_RATIO (from 0.45), COMPRESSION_ENABLED (from false),
 * COMPRESSION_EXTERNAL_MODEL (from "current-model"), MEMORY_MD_CHAR_LIMIT (from 777).
 * The comment gives what `as_bool` reads, for the boolean columns.
 */
// prettier-ignore
const LIVE: Rows = [
  ['true', [true, 443, true, 86400, "mcpwebui_session", true, 100, 60, 30, 0.6, true, "", 2200]], // as_bool: true
  ['false', [false, 443, false, 86400, "mcpwebui_session", false, 100, 60, 30, 0.6, false, "", 2200]], // as_bool: false
  ['"true"', [true, 443, true, 86400, "true", true, 100, 60, 30, 0.6, true, "true", 2200]], // as_bool: true
  ['"false"', [false, 443, false, 86400, "false", false, 100, 60, 30, 0.6, false, "false", 2200]], // as_bool: false
  ['"1"', [true, 1, true, 1, "1", true, 1, 1, 5, 0.9, true, "1", 200]], // as_bool: true
  ['"0"', [false, 0, false, 86400, "0", false, 1, 1, 5, 0.2, false, "0", 200]], // as_bool: false
  ['"on"', [true, 443, true, 86400, "on", true, 100, 60, 30, 0.6, true, "on", 2200]], // as_bool: true
  ['"off"', [false, 443, false, 86400, "off", false, 100, 60, 30, 0.6, false, "off", 2200]], // as_bool: false
  ['"oui"', [true, 443, true, 86400, "oui", true, 100, 60, 30, 0.6, true, "oui", 2200]], // as_bool: true
  ['""', [true, 443, true, 86400, "mcpwebui_session", true, 100, 60, 30, 0.6, true, "", 2200]], // as_bool: false
  ['null', [false, 443, false, 86400, "mcpwebui_session", true, 100, 60, 30, 0.6, true, "", 2200]], // as_bool: false
  ['12', [true, 12, true, 12, "mcpwebui_session", true, 12, 12, 12, 0.9, true, "", 200]], // as_bool: false
  ['"12"', [true, 12, true, 12, "12", true, 12, 12, 12, 0.9, true, "12", 200]], // as_bool: false
  ['" 12 "', [true, 12, true, 12, " 12 ", true, 12, 12, 12, 0.9, true, "12", 200]], // as_bool: false
  ['"12.5"', [true, 443, true, 86400, "12.5", true, 100, 60, 30, 0.9, true, "12.5", 2200]], // as_bool: false
  ['12.5', [true, 12, true, 12, "mcpwebui_session", true, 12, 12, 12, 0.9, true, "", 200]], // as_bool: false
  ['"nan"', [true, 443, true, 86400, "nan", true, 100, 60, 30, 0.6, true, "nan", 2200]], // as_bool: false
  ['"inf"', [true, 443, true, 86400, "inf", true, 100, 60, 30, 0.6, true, "inf", 2200]], // as_bool: false
  ['NINES', [true, 443, true, 86400, NINES, true, 100, 60, 30, 0.6, true, NINES, 2200]], // as_bool: false
  ['"1_000"', [true, 443, true, 86400, "1_000", true, 100, 60, 30, 0.6, true, "1_000", 2200]], // as_bool: false
  ['[]', [true, 443, true, 86400, "mcpwebui_session", true, 100, 60, 30, 0.6, true, "", 2200]], // as_bool: false
  ['{}', [true, 443, true, 86400, "mcpwebui_session", true, 100, 60, 30, 0.6, true, "", 2200]], // as_bool: false
];

/** config.json paths read by `calculerReglages`, sorted (`BOOT_READ_PATHS`, the restart detector's input). */
// prettier-ignore
const BOOT_READ_PATHS_TODAY: readonly string[] = [
  "app.db_path", "app.max_recent_chats", "app.max_upload_mb", "app.memory_dir", "app.sandbox_dir",
  "app.session_secret", "app.system_prompts.ax_memory_header", "app.system_prompts.compressor",
  "app.system_prompts.default",
  "database.backend", "database.generation", "database.host", "database.name", "database.pool_max",
  "database.port", "database.timeout", "database.tls", "database.user",
  "desktop.act_settle_poll_ms", "desktop.act_settle_quiet_ms", "desktop.agent_timeout_sec",
  "desktop.disable_shell", "desktop.expose_raw_tools", "desktop.frame_strict_owner", "desktop.max_elements",
  "desktop.max_elements_chat", "desktop.observe_scope", "desktop.replay_self_heal_max",
  "desktop.screenshot_format", "desktop.screenshot_quality", "desktop.stale_frame_ham",
  "desktop.studio_act_settle_ms", "desktop.studio_max_nodes", "desktop.targets",
  "desktop.tool_result_max_chars", "desktop.tool_result_max_tokens", "desktop.transport_retries",
  "llama.api_key", "llama.content_resume_max", "llama.engine", "llama.ip", "llama.loading_wait_s",
  "llama.max_concurrency", "llama.max_models", "llama.max_tokens_chat", "llama.max_tokens_thinking",
  "llama.max_tool_iterations", "llama.model", "llama.port", "llama.reasoning_control",
  "llama.reasoning_soft_budget_tokens", "llama.resumable_stream", "llama.retries", "llama.retry_backoff_cap_s",
  "llama.retry_backoff_sec", "llama.return_progress", "llama.sse_ping_interval_s", "llama.think_resume_max",
  "llama.think_resume_total_tokens", "llama.thinking_budget_tokens", "llama.thinking_output_uncapped",
  "llama.timeout_sec", "llama.tool_loop_max_s", "llama.tool_timeout_s", "llama.url",
  "llm.compaction.buffer_tokens", "llm.compaction.partial_target_ratio", "llm.compaction.per_run_max",
  "llm.compaction.threshold_pct", "llm.compaction.threshold_tokens", "llm.compression.enabled",
  "llm.compression.endpoint_model", "llm.compression.endpoint_timeout_sec", "llm.compression.endpoint_url",
  "llm.compression.external_model", "llm.compression.keep_bridge_turns", "llm.compression.keep_recent_turns",
  "llm.compression.max_per_chat", "llm.ctx_image_token_cost", "llm.debug.enabled", "llm.debug.max_body_chars",
  "llm.debug.max_entries", "llm.detach_run_on_disconnect", "llm.prune.enabled", "llm.prune.every_iters",
  "llm.prune.min_tokens", "llm.prune.protect_tokens", "llm.scheduling_mode", "llm.task.child_timeout_s",
  "llm.task.enabled", "llm.task.max_iters.custom", "llm.task.max_iters.explore", "llm.task.max_iters.general",
  "llm.task.max_iters.implement", "llm.task.max_iters.pr", "llm.task.max_iters.verify",
  "llm.task.max_iters.web", "llm.task.resume_max", "llm.task.resume_ttl_s", "llm.task.subagent_depth",
  "llm.thinking.history_max_chars",
  "maintenance.daily_report_retention_days", "maintenance.hour", "maintenance.metrics_retention_days",
  "maintenance.routine_runs_retention_days", "maintenance.session_messages_retention_days",
  "maintenance.tool_metrics_retention_days", "maintenance.usage_events_retention_days",
  "mcp.local_client_tokens", "mcp.local_host", "mcp.local_port", "mcp.local_servers", "mcp.local_token",
  "mcp.local_tool_families", "mcp.local_url", "mcp.servers_dir", "mcp.tools_cache_ttl_sec",
  "memory.enabled", "memory.memory_char_limit", "memory.user_char_limit",
  "metrics.business_hours.days", "metrics.business_hours.end", "metrics.business_hours.start",
  "metrics.timezone",
  "skills.char_budget", "skills.dir", "skills.index_max", "skills.min_score", "skills.user_dir",
  "skins.dir",
  "tools.git.timeout_s",
  "vision.a11y_skip_min", "vision.endpoint_url", "vision.format", "vision.model", "vision.passes",
  "vision.prompt", "vision.response_map", "vision.timeout_sec",
];

/** A file of the Python-era writer (`json.dumps(indent=2, ensure_ascii=False)`): floats written `30.0` and `1e-05`, an integer beyond 2^53, integer-like keys in insertion order. */
const WRITER_FORMAT = [
  "{",
  '  "llama": {',
  '    "port": "8080",',
  '    "timeout_sec": 600',
  "  },",
  '  "database": {',
  '    "timeout": 30.0,',
  '    "ratio": 0.6,',
  '    "tiny": 1e-05,',
  '    "big": 12345678901234567890,',
  '    "schema": null',
  "  },",
  '  "llm": {',
  '    "slots": {',
  '      "b": 1,',
  '      "10": 2,',
  '      "2": 3',
  "    }",
  "  },",
  '  "app": {',
  '    "name": "Élpis   \u{1f600}",',
  '    "list": [],',
  '    "empty": {}',
  "  }",
  "}",
].join("\n");

/** The same settings as the native writer writes them. */
const NATIVE_FORMAT = [
  "{",
  '  "llama": {',
  '    "port": "8080",',
  '    "timeout_sec": 600',
  "  },",
  '  "database": {',
  '    "timeout": 30,',
  '    "ratio": 0.6,',
  '    "tiny": 0.00001,',
  '    "big": 12345678901234567000,',
  '    "schema": null',
  "  },",
  '  "llm": {',
  '    "slots": {',
  '      "2": 3,',
  '      "10": 2,',
  '      "b": 1',
  "    }",
  "  },",
  '  "app": {',
  '    "name": "Élpis \u2028 \u{1f600}",',
  '    "list": [],',
  '    "empty": {}',
  "  }",
  "}",
  "",
].join("\n");

let tmp = "";
let baseEnv: Record<string, string> = {};
let configPath = "";

beforeAll(() => {
  tmp = realpathSync(mkdtempSync(path.join(DOSSIER_TEST, "characterization-")));
  configPath = path.join(tmp, "config.json");
  baseEnv = {
    APP_SERVICE: "toolhost",
    APP_DB_PATH: path.join(tmp, "db", "app.db"),
    MCP_SERVERS_DIR: path.join(tmp, "mcp"),
    APP_SANDBOX_DIR: path.join(tmp, "sandboxes"),
    APP_SKILLS_DIR: path.join(tmp, "skills"),
    APP_USER_SKILLS_DIR: path.join(tmp, "user_skills"),
    APP_SKINS_DIR: path.join(tmp, "skins"),
    APP_MEMORY_DIR: path.join(tmp, "memory"),
  };
});

afterAll(() => {
  rmSync(DOSSIER_TEST, { recursive: true, force: true });
});

/** `{a: {b: value}}` for the path `"a.b"`, merged into `into`. */
function nested(dotted: string, value: unknown, into: Record<string, unknown> = {}): Record<string, unknown> {
  const parts = dotted.split(".");
  let node = into;
  for (const part of parts.slice(0, -1)) {
    const next = node[part];
    const child: Record<string, unknown> = typeof next === "object" && next !== null ? { ...next } : {};
    node[part] = child;
    node = child;
  }
  node[parts[parts.length - 1] ?? ""] = value;
  return into;
}

/** Boot settings with every table's key set to `fileValue` and every table's variable to `envValue`. */
function boot(fileValue: unknown, envValue: string | undefined): Reglages {
  const brut: Record<string, unknown> = {};
  for (const table of BOOT) nested(table.path, structuredClone(fileValue), brut);
  const env: Record<string, string> = { ...baseEnv };
  if (envValue !== undefined) for (const table of BOOT) if (table.env !== null) env[table.env] = envValue;
  return calculerReglages(env, brut, RACINE, configPath).reglages;
}

/** Settings after `reload(true)` from the `current` values. */
function reloaded(current: Partial<Reglages>, reload: (force: boolean) => boolean): Reglages {
  const restore = surchargerConfig(current);
  try {
    reload(true);
    return { ...config };
  } finally {
    restore();
  }
}

describe("calculerReglages: one key per family, file value × env value", () => {
  let grid: Reglages[][] = [];
  beforeAll(() => {
    grid = FILE_VALUES.map(([, value]) => ENV_VALUES.map((env) => boot(value, env)));
  });

  for (const table of BOOT) {
    it(`${table.key} (${table.path})`, () => {
      const rows = FILE_VALUES.map(([label], i) => {
        const cells = (grid[i] ?? []).map((reglages) => reglages[table.key]);
        return [label, table.env === null ? cells.slice(0, 1) : cells] as const;
      });
      expect(rows).toEqual(table.rows);
    });
  }
});

describe("live readers and hot reloads of config.json", () => {
  let file = "";
  let restore: () => void = () => undefined;
  const envBefore = process.env["APP_MAX_RECENT_CHATS"];

  beforeAll(() => {
    file = path.join(realpathSync(mkdtempSync(path.join(tmp, "live-"))), "config.json");
  });

  afterEach(() => {
    restore();
    reinitialiserCaches();
    if (envBefore === undefined) delete process.env["APP_MAX_RECENT_CHATS"];
    else process.env["APP_MAX_RECENT_CHATS"] = envBefore;
  });

  function useFile(content: unknown): void {
    writeFileSync(file, JSON.stringify(content));
    reinitialiserCaches();
  }

  it("each reader over every file value", () => {
    restore = surchargerConfig({
      CONFIG_JSON_PATH: file,
      DB_PATH: path.join(tmp, "app.db"),
      MAX_RECENT_CHATS: 40,
    });
    delete process.env["APP_MAX_RECENT_CHATS"];
    const rows = FILE_VALUES.map(([label, value]) => {
      const cells = LIVE_COLUMNS.map(([dotted, read]) => {
        useFile(nested(dotted, value));
        return read();
      });
      return [label, cells] as const;
    });
    expect(rows).toEqual(LIVE);
  });

  it("maxRecentChats: an integer APP_MAX_RECENT_CHATS wins; blank or not an integer, the file is read", () => {
    restore = surchargerConfig({ CONFIG_JSON_PATH: file, MAX_RECENT_CHATS: 40 });
    useFile({ app: { max_recent_chats: 12 } });
    const values = ENV_VALUES.map((env) => {
      if (env === undefined) delete process.env["APP_MAX_RECENT_CHATS"];
      else process.env["APP_MAX_RECENT_CHATS"] = env;
      return maxRecentChats();
    });
    expect(values).toEqual([12, 12, 1, 12, 12, 1, 12, 12, 12, 12]);
  });
});

describe("BOOT_READ_PATHS", () => {
  it("lists exactly the config.json paths calculerReglages reads when no variable overrides them", () => {
    const fileOnly = {
      app: {
        db_path: baseEnv["APP_DB_PATH"],
        sandbox_dir: baseEnv["APP_SANDBOX_DIR"],
        memory_dir: baseEnv["APP_MEMORY_DIR"],
      },
      mcp: { servers_dir: baseEnv["MCP_SERVERS_DIR"] },
      skills: { dir: baseEnv["APP_SKILLS_DIR"], user_dir: baseEnv["APP_USER_SKILLS_DIR"] },
      skins: { dir: baseEnv["APP_SKINS_DIR"] },
    };
    const { reglages, lectures } = calculerReglages(
      { APP_SERVICE: "toolhost" },
      fileOnly,
      RACINE,
      configPath,
    );
    expect([...lectures].sort()).toEqual(BOOT_READ_PATHS_TODAY);
    expect(reglages.BOOT_READ_PATHS).toBe(lectures);
  });

  it("a key the environment decides is not a boot read", () => {
    const { lectures } = calculerReglages(baseEnv, {}, RACINE, configPath);
    expect(BOOT_READ_PATHS_TODAY.filter((p) => !lectures.has(p))).toEqual([
      "app.db_path",
      "app.memory_dir",
      "app.sandbox_dir",
      "mcp.servers_dir",
      "skills.dir",
      "skills.user_dir",
      "skins.dir",
    ]);
  });

  it("an env on-word skips both desktop switches' file reads; an off-word skips only expose_raw_tools (the shell switch is never relaxed by env)", () => {
    const read = (env: string): string[] => [
      ...calculerReglages(
        { ...baseEnv, APP_DESKTOP_EXPOSE_RAW_TOOLS: env, APP_DESKTOP_DISABLE_SHELL: env },
        {},
        RACINE,
        configPath,
      ).lectures,
    ];
    const skipped = (env: string): string[] =>
      read("")
        .filter((p) => !read(env).includes(p))
        .sort();
    expect(skipped("1")).toEqual(["desktop.disable_shell", "desktop.expose_raw_tools"]);
    expect(skipped("on")).toEqual(["desktop.disable_shell", "desktop.expose_raw_tools"]);
    expect(skipped("0")).toEqual(["desktop.expose_raw_tools"]);
    expect(skipped("false")).toEqual(["desktop.expose_raw_tools"]);
  });
});

describe("mettreAJourConfigJson: an unchanged save", () => {
  let file = "";
  let restore: () => void = () => undefined;

  beforeAll(() => {
    file = path.join(realpathSync(mkdtempSync(path.join(tmp, "save-"))), "config.json");
    restore = surchargerConfig({ CONFIG_JSON_PATH: file });
  });

  afterAll(() => {
    restore();
    reinitialiserCaches();
  });

  async function saveUnchanged(text: string): Promise<string> {
    writeFileSync(file, text);
    reinitialiserCaches();
    await mettreAJourConfigJson(
      () => undefined,
      (message) => new Error(message),
    );
    return readFileSync(file, "utf8");
  }

  it("leaves a file in the writer's format byte-identical (two-space indent, final newline, null, Unicode)", async () => {
    expect(await saveUnchanged(NATIVE_FORMAT)).toBe(NATIVE_FORMAT);
  });

  it("rewrites a Python-era file: 30.0 written 30, 1e-05 written 0.00001, the big integer as its nearest double, integer-like keys first, a final newline", async () => {
    expect(await saveUnchanged(WRITER_FORMAT)).toBe(NATIVE_FORMAT);
    expect(await saveUnchanged(`${WRITER_FORMAT}\n`)).toBe(NATIVE_FORMAT);
  });
});

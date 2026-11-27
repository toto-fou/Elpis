// SPDX-License-Identifier: MIT
/** packages/fichiers/test/characterization-history.test.ts — how the session file history reads `index.json` and `session.json`, through the public functions only: each field of a complete real entry takes every wrong form. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { brancherJournal, journalStderr } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  currentSession,
  dossierCompte,
  fileEntry,
  recordMove,
  recordWrite,
  sessionInfo,
} from "../src/historique";
import { dossierTemporaire } from "./aides";

const SID = "20260101-000000-aaaaaa";
const NOW_MS = 1_700_000_000_000;
const sha = (t: string): string => createHash("sha256").update(t).digest("hex");
const SHA_OLD = "a".repeat(64);
const MASKS: readonly [string, string][] = [
  [sha("x"), "<sha x>"],
  [sha("y"), "<sha y>"],
  [SHA_OLD, "<sha old>"],
];
const mask = (t: string): string => MASKS.reduce((s, [h, m]) => s.split(h).join(m), t);

// ── complete real shapes, as `noterEcriture` and the Python service wrote them ──────────
const snapshot = (over: Record<string, string | undefined> = {}): string => {
  const fields: Record<string, string> = {
    exists: "true",
    sha: `"${SHA_OLD}"`,
    size: "1",
    ts: "1.5",
    source: '"editor"',
  };
  for (const [k, v] of Object.entries(over))
    if (v === undefined) delete fields[k];
    else fields[k] = v;
  return `{${Object.entries(fields)
    .map(([k, v]) => `"${k}": ${v}`)
    .join(", ")}}`;
};
const ORIGINAL = '{"exists": true, "sha": "' + SHA_OLD + '", "size": 1}';
const entry = (over: { original?: string; versions?: string; created?: string } = {}): string => {
  const parts = [
    ["original", over.original ?? ORIGINAL],
    ["versions", over.versions ?? `[${snapshot()}]`],
    ["created", over.created ?? "1.5"],
  ] as const;
  return `{${parts
    .filter(([, v]) => v !== "ABSENT")
    .map(([k, v]) => `"${k}": ${v}`)
    .join(", ")}}`;
};
const GOOD = entry();
const index = (...pairs: readonly (readonly [string, string])[]): string =>
  `{${pairs.map(([k, v]) => `${JSON.stringify(k)}: ${v}`).join(", ")}}`;

// ── harness ───────────────────────────────────────────────────────────────────────────
let racine: string;
let nettoyer: () => void;
let logs: string[] = [];

beforeEach(() => {
  [racine, nettoyer] = dossierTemporaire("elpis-carac-historique-");
  vi.stubEnv("APP_FILE_HISTORY_DIR", racine);
  vi.spyOn(Date, "now").mockReturnValue(NOW_MS);
  logs = [];
  brancherJournal((d) => ({
    ...journalStderr(d),
    warn: () => undefined,
    error: () => logs.push("error"),
  }));
});

afterEach(() => {
  brancherJournal(null);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  nettoyer();
});

const indexPath = (): string => path.join(dossierCompte(1), SID, "index.json");

/** A session of account 1 with the given `session.json` text and `index.json` content (`null`: no file). */
function seed(indexRaw: string | Buffer | null, sessionRaw = `{"id": "${SID}", "started": 100.5}`): void {
  mkdirSync(path.join(dossierCompte(1), SID), { recursive: true });
  writeFileSync(path.join(dossierCompte(1), "session.json"), sessionRaw);
  if (indexRaw !== null) writeFileSync(indexPath(), indexRaw);
}

/** JSON text as the Python service writes it (`, ` and `: ` separators, whole floats as `1.0`, bigint exact, NaN and Infinity bare). */
function dump(v: unknown): string {
  if (typeof v === "bigint") return String(v);
  if (typeof v === "number") return String(v);
  if (v !== null && typeof v === "object" && v.constructor.name === "FlottantPy") {
    const n = (v as { valeur: number }).valeur;
    return Number.isInteger(n) ? `${n}.0` : String(n);
  }
  if (Array.isArray(v)) return `[${v.map(dump).join(", ")}]`;
  if (v !== null && typeof v === "object")
    return `{${Object.entries(v)
      .map(([k, x]) => `${JSON.stringify(k)}: ${dump(x)}`)
      .join(", ")}}`;
  return JSON.stringify(v);
}

/** Deterministic text of a result: Python JSON, thrown errors as `throws Name: message`. */
async function shown(f: () => Promise<unknown>): Promise<string> {
  try {
    const v = await f();
    return v === null ? "null" : mask(dump(v));
  } catch (e) {
    const x = e as Error;
    return `throws ${x.name}: ${x.message}`;
  }
}

/** What a write leaves in `index.json`: `unchanged` or the new text, then how many things were logged. */
async function written(raw: string | Buffer | null, f: () => Promise<unknown>): Promise<string> {
  logs = [];
  await f();
  const after = existsSync(indexPath()) ? readFileSync(indexPath()) : null;
  const before = raw === null ? null : Buffer.from(raw);
  const same = after === null ? before === null : before !== null && after.equals(before);
  const text = same ? "unchanged" : mask((after ?? Buffer.from("<no file>")).toString("utf-8"));
  return logs.length ? `${text} + ${logs.length} log(s)` : text;
}

type Op = "fileEntry" | "sessionInfo" | "recordWrite" | "recordMove";
const OPS: Record<Op, (raw: string | Buffer | null) => Promise<string>> = {
  fileEntry: (_raw) => shown(() => fileEntry(1, "a")),
  sessionInfo: (_raw) => shown(() => sessionInfo(1)),
  recordWrite: (raw) => written(raw, () => recordWrite(1, "a", Buffer.from("x"), Buffer.from("y"), "editor")),
  recordMove: (raw) => written(raw, () => recordMove(1, "a", "b")),
};

type Rows = readonly (readonly [string, string | Buffer | null])[];
/** outcome → labels, per operation. */
type Grouped = Record<string, string[]>;

const recorded: Record<string, Record<string, Grouped>> = {};
const EXPECTED: Record<string, Record<string, Grouped>> = {
  index: {
    fileEntry: {
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["complete entry", "no file", "duplicate key, last wins", "integer-like keys around"],
      null: [
        "empty file",
        "truncated",
        "not UTF-8",
        "BOM then dict",
        "array",
        "array of numbers",
        "null",
        "number",
        "text",
        "true",
        "empty dict",
        "NaN value",
      ],
    },
    sessionInfo: {
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 1.5, "last_source": "editor"}]}':
        ["complete entry", "no file", "duplicate key, last wins"],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": []}': [
        "empty file",
        "truncated",
        "not UTF-8",
        "BOM then dict",
        "array",
        "array of numbers",
        "null",
        "number",
        "text",
        "true",
        "empty dict",
        "NaN value",
      ],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "b", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 1.5, "last_source": "editor"}, {"path": "10", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 1.5, "last_source": "editor"}, {"path": "2", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 1.5, "last_source": "editor"}, {"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 1.5, "last_source": "editor"}]}':
        ["integer-like keys around"],
    },
    recordWrite: {
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["complete entry", "duplicate key, last wins"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["no file"],
      '{"a": {"original": {"exists": true, "sha": "<sha x>", "size": 1}, "versions": [{"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1700000000.0}} + 1 log(s)':
        [
          "empty file",
          "truncated",
          "not UTF-8",
          "BOM then dict",
          "array",
          "array of numbers",
          "null",
          "number",
          "text",
          "true",
        ],
      '{"a": {"original": {"exists": true, "sha": "<sha x>", "size": 1}, "versions": [{"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1700000000.0}}':
        ["empty dict"],
      "unchanged + 1 log(s)": ["NaN value"],
      '{"b": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5}, "10": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5}, "2": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5}, "a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["integer-like keys around"],
    },
    recordMove: {
      '{"b": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5, "moved_from": "a"}}':
        ["complete entry", "no file", "duplicate key, last wins"],
      unchanged: [
        "empty file",
        "truncated",
        "not UTF-8",
        "BOM then dict",
        "array",
        "array of numbers",
        "null",
        "number",
        "text",
        "true",
        "empty dict",
        "NaN value",
        "integer-like keys around",
      ],
    },
  },
  neighbour: {
    fileEntry: {
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5, "path": "a"}':
        [
          "number",
          "text",
          "null",
          "array",
          "empty dict",
          "versions text",
          "versions of numbers",
          "last version ts text",
        ],
    },
    sessionInfo: {
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 1.5, "last_source": "editor"}]}':
        [
          "number",
          "text",
          "null",
          "array",
          "empty dict",
          "versions text",
          "versions of numbers",
          "last version ts text",
        ],
    },
    recordWrite: {
      '{"b": 5, "a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["number"],
      '{"b": "x", "a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["text"],
      '{"b": null, "a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["null"],
      '{"b": [], "a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["array"],
      '{"b": {}, "a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["empty dict"],
      '{"b": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": "abc", "created": 1.5}, "a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["versions text"],
      '{"b": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [5], "created": 1.5}, "a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["versions of numbers"],
      '{"b": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": "x", "source": "editor"}], "created": 1.5}, "a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["last version ts text"],
    },
    recordMove: {
      unchanged: [
        "number",
        "text",
        "null",
        "array",
        "empty dict",
        "versions text",
        "versions of numbers",
        "last version ts text",
      ],
    },
  },
  entry: {
    fileEntry: {
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["complete"],
      null: [
        "null",
        "false",
        "zero",
        "empty text",
        "empty array",
        "empty dict",
        "text",
        "number",
        "true",
        "array",
      ],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [], "created": 1.5, "extra": {"k": [1, 2.0]}, "path": "a"}':
        ["unknown keys kept"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [], "created": 1.5, "moved_from": "z", "path": "a"}':
        ["moved_from"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "path": "a"}':
        ["no created"],
    },
    sessionInfo: {
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 1.5, "last_source": "editor"}]}':
        ["complete", "no created"],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": []}': [
        "null",
        "false",
        "zero",
        "empty text",
        "empty array",
        "empty dict",
        "text",
        "number",
        "true",
        "array",
      ],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 0, "original_exists": true, "deleted": false, "last_ts": null, "last_source": null}]}':
        ["unknown keys kept", "moved_from"],
    },
    recordWrite: {
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["complete"],
      "unchanged + 1 log(s)": [
        "null",
        "false",
        "zero",
        "empty text",
        "empty array",
        "empty dict",
        "text",
        "number",
        "true",
        "array",
      ],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5, "extra": {"k": [1, 2.0]}}}':
        ["unknown keys kept"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5, "moved_from": "z"}}':
        ["moved_from"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}]}}':
        ["no created"],
    },
    recordMove: {
      '{"b": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5, "moved_from": "a"}}':
        ["complete"],
      unchanged: [
        "null",
        "false",
        "zero",
        "empty text",
        "empty array",
        "empty dict",
        "text",
        "number",
        "true",
        "array",
      ],
      '{"b": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [], "created": 1.5, "extra": {"k": [1, 2.0]}, "moved_from": "a"}}':
        ["unknown keys kept"],
      '{"b": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [], "created": 1.5, "moved_from": "a"}}':
        ["moved_from"],
      '{"b": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "moved_from": "a"}}':
        ["no created"],
    },
  },
  versions: {
    sessionInfo: {
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": []}': [
        "absent",
        "null",
        "text",
        "empty text",
        "number",
        "zero",
        "empty dict",
        "dict",
        "array of null",
        "array of number",
        "array of text",
        "array of array",
        "array of empty dict",
        "version then null",
        "null then version",
      ],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 0, "original_exists": true, "deleted": false, "last_ts": null, "last_source": null}]}':
        ["empty array"],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 1.5, "last_source": "editor"}]}':
        ["one version"],
    },
    recordWrite: {
      "unchanged + 1 log(s)": [
        "absent",
        "null",
        "text",
        "empty text",
        "number",
        "zero",
        "empty dict",
        "dict",
        "array of null",
        "array of number",
        "array of text",
        "array of array",
        "array of empty dict",
        "version then null",
        "null then version",
      ],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["empty array"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["one version"],
    },
    recordMove: {
      unchanged: [
        "absent",
        "null",
        "text",
        "empty text",
        "number",
        "zero",
        "empty dict",
        "dict",
        "array of null",
        "array of number",
        "array of text",
        "array of array",
        "array of empty dict",
        "version then null",
        "null then version",
      ],
      '{"b": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [], "created": 1.5, "moved_from": "a"}}':
        ["empty array"],
      '{"b": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5, "moved_from": "a"}}':
        ["one version"],
    },
  },
  original: {
    sessionInfo: {
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": []}': [
        "absent",
        "null",
        "empty dict",
        "exists 1",
        "exists text",
        "text",
        "number",
        "array",
        "array of number",
      ],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 0, "original_exists": true, "deleted": false, "last_ts": null, "last_source": null}]}':
        ["exists", "sha equal to the written one"],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 0, "original_exists": false, "deleted": false, "last_ts": null, "last_source": null}]}':
        ["does not exist"],
    },
    recordWrite: {
      "unchanged + 1 log(s)": [
        "absent",
        "null",
        "empty dict",
        "exists 1",
        "exists text",
        "text",
        "number",
        "array",
        "array of number",
      ],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["exists"],
      '{"a": {"original": {"exists": false, "sha": null, "size": 0}, "versions": [{"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["does not exist"],
      '{"a": {"original": {"exists": true, "sha": "<sha x>", "size": 1}, "versions": [{"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["sha equal to the written one"],
    },
    recordMove: {
      unchanged: [
        "absent",
        "null",
        "empty dict",
        "exists 1",
        "exists text",
        "text",
        "number",
        "array",
        "array of number",
      ],
      '{"b": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [], "created": 1.5, "moved_from": "a"}}':
        ["exists"],
      '{"b": {"original": {"exists": false, "sha": null, "size": 0}, "versions": [], "created": 1.5, "moved_from": "a"}}':
        ["does not exist"],
      '{"b": {"original": {"exists": true, "sha": "<sha x>", "size": 1}, "versions": [], "created": 1.5, "moved_from": "a"}}':
        ["sha equal to the written one"],
    },
  },
  "last version exists": {
    fileEntry: {
      null: ["absent", "zero", "one", "text false", "empty text", "null", "empty array"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": false, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["false"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["true"],
    },
    sessionInfo: {
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": []}': [
        "absent",
        "zero",
        "one",
        "text false",
        "empty text",
        "null",
        "empty array",
      ],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": true, "last_ts": 1.5, "last_source": "editor"}]}':
        ["false"],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 1.5, "last_source": "editor"}]}':
        ["true"],
    },
    recordWrite: {
      "unchanged + 1 log(s)": ["absent", "zero", "one", "text false", "empty text", "null", "empty array"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": false, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["false"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["true"],
    },
  },
  "last version sha": {
    fileEntry: {
      null: ["absent", "number", "array"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": null, "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["null"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["empty text"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha x>", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["equal to the written one"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "2D711642B726B04401627CA9FBAC32F5C8530FB1903CC4DB02258717921A4881", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["upper case of the written one"],
    },
    sessionInfo: {
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": []}': ["absent", "number", "array"],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 1.5, "last_source": "editor"}]}':
        ["null", "empty text", "equal to the written one", "upper case of the written one"],
    },
    recordWrite: {
      "unchanged + 1 log(s)": ["absent", "number", "array"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": null, "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["null"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["empty text"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha x>", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["equal to the written one"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "2D711642B726B04401627CA9FBAC32F5C8530FB1903CC4DB02258717921A4881", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["upper case of the written one"],
    },
  },
  "last version ts": {
    fileEntry: {
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["absent"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": null, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["null"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 0, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["zero"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["float"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 2, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["integer"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 2.0, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["whole float"],
      null: ["text", "true", "false", "infinite", "dict", "array"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 9007199254740993, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["integer beyond 2^53"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 9007199254740992.0, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["whole float beyond 2^53"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": NaN, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["NaN"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": -1, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["negative"],
    },
    sessionInfo: {
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": null, "last_source": "editor"}]}':
        ["absent", "null"],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 0, "last_source": "editor"}]}':
        ["zero"],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 1.5, "last_source": "editor"}]}':
        ["float"],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 2, "last_source": "editor"}]}':
        ["integer"],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 2.0, "last_source": "editor"}]}':
        ["whole float"],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": []}': [
        "text",
        "true",
        "false",
        "infinite",
        "dict",
        "array",
      ],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 9007199254740993, "last_source": "editor"}]}':
        ["integer beyond 2^53"],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 9007199254740992.0, "last_source": "editor"}]}':
        ["whole float beyond 2^53"],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": NaN, "last_source": "editor"}]}':
        ["NaN"],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": -1, "last_source": "editor"}]}':
        ["negative"],
    },
    recordWrite: {
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["absent"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": null, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["null"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 0, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["zero"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["float"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 2, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["integer"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 2.0, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["whole float"],
      "unchanged + 1 log(s)": ["text", "true", "false", "infinite", "dict", "array"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 9007199254740993, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["integer beyond 2^53"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 9007199254740992.0, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["whole float beyond 2^53"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": NaN, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["NaN"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": -1, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["negative"],
    },
  },
  "last version source": {
    fileEntry: {
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5}], "created": 1.5, "path": "a"}':
        ["absent"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": null}], "created": 1.5, "path": "a"}':
        ["null"],
      null: ["number", "array"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": ""}], "created": 1.5, "path": "a"}':
        ["empty text"],
    },
    sessionInfo: {
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 1.5, "last_source": null}]}':
        ["absent", "null"],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": []}': ["number", "array"],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 1.5, "last_source": ""}]}':
        ["empty text"],
    },
    recordWrite: {
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["absent"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": null}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["null"],
      "unchanged + 1 log(s)": ["number", "array"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": ""}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["empty text"],
    },
  },
  "last version size": {
    fileEntry: {
      null: ["absent", "null", "integer beyond 2^53", "text", "float"],
      '{"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": -1, "ts": 1.5, "source": "editor"}], "created": 1.5, "path": "a"}':
        ["minus one"],
    },
    sessionInfo: {
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": []}': [
        "absent",
        "null",
        "integer beyond 2^53",
        "text",
        "float",
      ],
      '{"session": "20260101-000000-aaaaaa", "started": 100.5, "files": [{"path": "a", "versions": 1, "original_exists": true, "deleted": false, "last_ts": 1.5, "last_source": "editor"}]}':
        ["minus one"],
    },
    recordWrite: {
      "unchanged + 1 log(s)": ["absent", "null", "integer beyond 2^53", "text", "float"],
      '{"a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": -1, "ts": 1.5, "source": "editor"}, {"exists": true, "sha": "<sha x>", "size": 1, "ts": 1700000000.0, "source": "other"}, {"exists": true, "sha": "<sha y>", "size": 1, "ts": 1700000000.0, "source": "editor"}], "created": 1.5}}':
        ["minus one"],
    },
  },
  started: {
    sessionInfo: {
      "100": ["integer"],
      null: ["absent", "null", "text", "true", "array"],
      "100.5": ["float"],
      "100.0": ["whole float"],
      "9007199254740993": ["integer beyond 2^53"],
      NaN: ["NaN"],
    },
  },
  id: {
    currentSession: {
      "20260101-000000-aaaaaa": ["valid"],
      "<new>": [
        "empty text",
        "number",
        "null",
        "absent",
        "array",
        "text",
        "parent folder",
        "with a slash",
        "__proto__",
      ],
    },
  },
  keys: {
    recordWrite: {
      '{"keys":["z","constructor","toString","__proto__","12","1e3","-1","hasOwnProperty"],"listed":["z","constructor","toString","__proto__","12","1e3","-1","hasOwnProperty"],"found":[true,true,true,true]}':
        ["all"],
    },
  },
  move: {
    recordMove: {
      '{"d/a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5}, "db": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5}, "e/a": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5}, "z": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5}, "e/b": {"original": {"exists": true, "sha": "<sha old>", "size": 1}, "versions": [{"exists": true, "sha": "<sha old>", "size": 1, "ts": 1.5, "source": "editor"}], "created": 1.5, "moved_from": "d/b"}}':
        ["all"],
    },
  },
};

/** Records the grouped outcomes (RECORD_OUT) or compares them with the pinned ones. */
function check(table: string, op: string, groups: Grouped): void {
  (recorded[table] ??= {})[op] = groups;
  if (!process.env["RECORD_OUT"]) expect(groups, `${table} / ${op}`).toEqual(EXPECTED[table]?.[op]);
}

async function run(table: string, rows: Rows, ops: readonly Op[]): Promise<void> {
  for (const op of ops) {
    const groups: Grouped = {};
    for (const [label, raw] of rows) {
      seed(raw);
      const out = await OPS[op](raw);
      (groups[out] ??= []).push(label);
    }
    check(table, op, groups);
  }
}

afterEach(() => {
  if (process.env["RECORD_OUT"]) writeFileSync(process.env["RECORD_OUT"], JSON.stringify(recorded, null, 1));
});

const ALL: readonly Op[] = ["fileEntry", "sessionInfo", "recordWrite", "recordMove"];
/** `fileEntry` only echoes the raw entry: left out where the field read is not the point. */
const NO_ECHO: readonly Op[] = ["sessionInfo", "recordWrite", "recordMove"];

// ── tables ────────────────────────────────────────────────────────────────────────────
describe("index.json as a whole (the key `a` holds a complete entry when the file is a dict)", () => {
  const rows: Rows = [
    ["complete entry", index(["a", GOOD])],
    ["no file", null],
    ["empty file", ""],
    ["truncated", "{"],
    ["not UTF-8", Buffer.from([0xff, 0xfe])],
    ["BOM then dict", "﻿" + index(["a", GOOD])],
    ["array", "[]"],
    ["array of numbers", "[1, 2]"],
    ["null", "null"],
    ["number", "5"],
    ["text", '"s"'],
    ["true", "true"],
    ["empty dict", "{}"],
    ["NaN value", '{"a": NaN}'],
    ["duplicate key, last wins", index(["a", "5"]).replace("}", `, "a": ${GOOD}}`)],
    ["integer-like keys around", index(["b", GOOD], ["10", GOOD], ["2", GOOD], ["a", GOOD])],
  ];
  it("every public function", async () => {
    await run("index", rows, ALL);
  });
});

describe("one unreadable entry beside a readable one (`a` is readable, `b` takes each form)", () => {
  const bad: readonly [string, string][] = [
    ["number", "5"],
    ["text", '"x"'],
    ["null", "null"],
    ["array", "[]"],
    ["empty dict", "{}"],
    ["versions text", entry({ versions: '"abc"' })],
    ["versions of numbers", entry({ versions: "[5]" })],
    ["last version ts text", entry({ versions: `[${snapshot({ ts: '"x"' })}]` })],
  ];
  const rows: Rows = bad.map(([l, v]) => [l, index(["b", v], ["a", GOOD])] as const);
  it("every public function", async () => {
    await run("neighbour", rows, ALL);
  });
});

describe("the value of the key `a`", () => {
  const forms: readonly [string, string][] = [
    ["complete", GOOD],
    ["null", "null"],
    ["false", "false"],
    ["zero", "0"],
    ["empty text", '""'],
    ["empty array", "[]"],
    ["empty dict", "{}"],
    ["text", '"x"'],
    ["number", "5"],
    ["true", "true"],
    ["array", "[1]"],
    [
      "unknown keys kept",
      '{"original": ' + ORIGINAL + ', "versions": [], "created": 1.5, "extra": {"k": [1, 2.0]}}',
    ],
    ["moved_from", '{"original": ' + ORIGINAL + ', "versions": [], "created": 1.5, "moved_from": "z"}'],
    ["no created", entry({ created: "ABSENT" })],
  ];
  it("every public function", async () => {
    await run(
      "entry",
      forms.map(([l, v]) => [l, index(["a", v])] as const),
      ALL,
    );
  });
});

describe("`versions` of an entry", () => {
  const forms: readonly [string, string][] = [
    ["absent", "ABSENT"],
    ["null", "null"],
    ["empty array", "[]"],
    ["text", '"abc"'],
    ["empty text", '""'],
    ["number", "5"],
    ["zero", "0"],
    ["empty dict", "{}"],
    ["dict", '{"a": 1}'],
    ["array of null", "[null]"],
    ["array of number", "[5]"],
    ["array of text", '["s"]'],
    ["array of array", "[[]]"],
    ["array of empty dict", "[{}]"],
    ["one version", `[${snapshot()}]`],
    ["version then null", `[${snapshot()}, null]`],
    ["null then version", `[null, ${snapshot()}]`],
  ];
  it("every public function", async () => {
    await run(
      "versions",
      forms.map(([l, v]) => [l, index(["a", entry({ versions: v })])] as const),
      NO_ECHO,
    );
  });
});

describe("`original` of an entry without versions", () => {
  const forms: readonly [string, string][] = [
    ["absent", "ABSENT"],
    ["null", "null"],
    ["empty dict", "{}"],
    ["exists", ORIGINAL],
    ["does not exist", '{"exists": false, "sha": null, "size": 0}'],
    ["exists 1", '{"exists": 1, "sha": null, "size": 0}'],
    ["exists text", '{"exists": "false", "sha": null, "size": 0}'],
    ["sha equal to the written one", `{"exists": true, "sha": "${sha("x")}", "size": 1}`],
    ["text", '"x"'],
    ["number", "5"],
    ["array", "[]"],
    ["array of number", "[1]"],
  ];
  it("every public function", async () => {
    await run(
      "original",
      forms.map(([l, v]) => [l, index(["a", entry({ original: v, versions: "[]" })])] as const),
      NO_ECHO,
    );
  });
});

describe("a field of the last version (the other fields are those of a complete version)", () => {
  const fields: Record<string, readonly [string, string | undefined][]> = {
    exists: [
      ["absent", undefined],
      ["false", "false"],
      ["true", "true"],
      ["zero", "0"],
      ["one", "1"],
      ["text false", '"false"'],
      ["empty text", '""'],
      ["null", "null"],
      ["empty array", "[]"],
    ],
    sha: [
      ["absent", undefined],
      ["null", "null"],
      ["number", "5"],
      ["empty text", '""'],
      ["equal to the written one", `"${sha("x")}"`],
      ["upper case of the written one", `"${sha("x").toUpperCase()}"`],
      ["array", "[]"],
    ],
    ts: [
      ["absent", undefined],
      ["null", "null"],
      ["zero", "0"],
      ["float", "1.5"],
      ["integer", "2"],
      ["whole float", "2.0"],
      ["text", '"1.5"'],
      ["true", "true"],
      ["false", "false"],
      ["integer beyond 2^53", "9007199254740993"],
      ["whole float beyond 2^53", "9007199254740993.0"],
      ["infinite", "1e999"],
      ["NaN", "NaN"],
      ["negative", "-1"],
      ["dict", "{}"],
      ["array", "[]"],
    ],
    source: [
      ["absent", undefined],
      ["null", "null"],
      ["number", "5"],
      ["empty text", '""'],
      ["array", '["a"]'],
    ],
    size: [
      ["absent", undefined],
      ["null", "null"],
      ["minus one", "-1"],
      ["integer beyond 2^53", "9007199254740993"],
      ["text", '"1"'],
      ["float", "1.5"],
    ],
  };
  for (const [field, forms] of Object.entries(fields))
    it(field, async () => {
      const rows: Rows = forms.map(
        ([l, v]) => [l, index(["a", entry({ versions: `[${snapshot({ [field]: v })}]` })])] as const,
      );
      await run(`last version ${field}`, rows, ["fileEntry", "sessionInfo", "recordWrite"]);
    });
});

describe("`started` and `id` of session.json", () => {
  const started: readonly [string, string | undefined][] = [
    ["absent", undefined],
    ["null", "null"],
    ["float", "100.5"],
    ["whole float", "100.0"],
    ["integer", "100"],
    ["text", '"x"'],
    ["true", "true"],
    ["array", "[]"],
    ["integer beyond 2^53", "9007199254740993"],
    ["NaN", "NaN"],
  ];
  it("started, through sessionInfo", async () => {
    const groups: Grouped = {};
    for (const [l, v] of started) {
      seed(index(), v === undefined ? `{"id": "${SID}"}` : `{"id": "${SID}", "started": ${v}}`);
      (groups[await shown(async () => (await sessionInfo(1))["started"])] ??= []).push(l);
    }
    check("started", "sessionInfo", groups);
  });

  const ids: readonly [string, string][] = [
    ["valid", `{"id": "${SID}"}`],
    ["empty text", '{"id": ""}'],
    ["number", '{"id": 5}'],
    ["null", '{"id": null}'],
    ["absent", "{}"],
    ["array", "[]"],
    ["text", '"x"'],
    ["parent folder", '{"id": "../x"}'],
    ["with a slash", '{"id": "a/b"}'],
    ["__proto__", '{"id": "x", "__proto__": 1}'],
  ];
  it("id, through currentSession (a refused id makes a new session: `<new>`)", async () => {
    const groups: Grouped = {};
    for (const [l, raw] of ids) {
      seed(null, raw);
      const sid = await currentSession(1);
      const out = /^\d{8}-\d{6}-[0-9a-f]{6}$/u.test(sid) && sid !== SID ? "<new>" : sid;
      (groups[out] ??= []).push(l);
    }
    check("id", "currentSession", groups);
  });
});

describe("paths as keys and the order of the file", () => {
  it("prototype names and integer-like names are plain keys; the file keeps its order", async () => {
    seed(index());
    for (const k of ["z", "constructor", "toString", "__proto__", "12", "1e3", "-1", "hasOwnProperty"])
      await recordWrite(1, k, Buffer.from("x"), Buffer.from("y"), "editor");
    const text = readFileSync(indexPath(), "utf-8");
    const keys = [...text.matchAll(/"([^"]+)": \{"original"/gu)].map((m) => m[1]);
    const listed = ((await sessionInfo(1))["files"] as { path: string }[]).map((f) => f.path);
    const found = await Promise.all(
      ["constructor", "toString", "__proto__", "12"].map(async (k) => (await fileEntry(1, k)) !== null),
    );
    check("keys", "recordWrite", { [JSON.stringify({ keys, listed, found })]: ["all"] });
  });

  it("a moved key takes the place of Python order; collisions and prefixes", async () => {
    seed(index(["d/a", GOOD], ["d/b", GOOD], ["db", GOOD], ["e/a", GOOD], ["z", GOOD]));
    await recordMove(1, "d", "e");
    const out = mask(readFileSync(indexPath(), "utf-8"));
    check("move", "recordMove", { [out]: ["all"] });
  });
});

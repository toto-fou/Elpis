// SPDX-License-Identifier: MIT
/** packages/security/test/legacy-key-refusals.test.ts — the read-only master key lookup traces each refused source with its reason class, throttled, and never the key nor the file content. */
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { resetWarnThrottle } from "@elpis/common";
import { UNREADABLE } from "@elpis/config";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { cleFernetPresente, configurerChiffrement, Fernet } from "../src/chiffrement";
import type { SourceCle } from "../src/chiffrement";
import { brancherJournal } from "../src/ports";
import { capturerJournal } from "./aides";

const folder = mkdtempSync(join(tmpdir(), "elpis-legacy-key-refusals-"));
const KEY = Fernet.generateKey();
const refused = (source: string, reason: string): string[] => [
  "WARNING",
  `[encryption] legacy master key: ${source} refused (${reason}): Error: no master key`,
];
const CONFIG = "app.encryption_key (config.json)";
const KEY_FILE = "the key file next to the database";

let lines: string[][];
let n = 0;

beforeEach(() => {
  resetWarnThrottle();
  lines = capturerJournal();
});

afterEach(() => {
  brancherJournal(null);
});

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** A fresh file path in the test folder, written with `content` unless it is `null`. */
function file(content: string | Buffer | null): string {
  const path = join(folder, `k${++n}`);
  if (content !== null) writeFileSync(path, content);
  return path;
}

/** The lines logged by one lookup of `source`, after checking that it gives no key and that no line holds part of the key. */
function refusalsOf(source: SourceCle): string[][] {
  configurerChiffrement(source);
  expect(cleFernetPresente()).toBe(false);
  const text = lines.map((l) => l.join(" ")).join("\n");
  for (let i = 0; i + 8 <= KEY.length; i++) expect(text).not.toContain(KEY.slice(i, i + 8));
  return lines;
}

const notUtf8 = Buffer.concat([Buffer.from(KEY), Buffer.from([0xff, 0xfe])]);

describe("refused key source → one warning naming the source and the reason class", () => {
  const CASES: [string, () => SourceCle, string[] | null][] = [
    [
      "environment text with a lone surrogate",
      () => ({ cleEnv: `${KEY}\ud800`, fichierCle: file(null) }),
      refused("APP_ENCRYPTION_KEY", "malformed"),
    ],
    [
      "config.json value that is not text",
      () => ({ cleConfig: UNREADABLE, fichierCle: file(null) }),
      refused(CONFIG, "malformed"),
    ],
    [
      "config.json text with a lone surrogate",
      () => ({ cleConfig: `${KEY}\ud800`, fichierCle: file(null) }),
      refused(CONFIG, "malformed"),
    ],
    [
      "explicit file: relative path",
      () => ({ fichierCle: file(null), fichierExplicite: "relative/encryption.key" }),
      refused("APP_ENCRYPTION_KEY_PATH", "malformed"),
    ],
    [
      "explicit file: missing",
      () => ({ fichierCle: file(null), fichierExplicite: file(null) }),
      refused("APP_ENCRYPTION_KEY_PATH", "missing"),
    ],
    [
      "explicit file: not UTF-8",
      () => ({ fichierCle: file(null), fichierExplicite: file(notUtf8) }),
      refused("APP_ENCRYPTION_KEY_PATH", "malformed"),
    ],
    [
      "explicit file: blank",
      () => ({ fichierCle: file(null), fichierExplicite: file(" \n") }),
      refused("APP_ENCRYPTION_KEY_PATH", "malformed"),
    ],
    ["key file next to the database: missing (no legacy key)", () => ({ fichierCle: file(null) }), null],
    [
      "key file next to the database: relative path",
      () => ({ fichierCle: "user_db/.encryption_key" }),
      refused(KEY_FILE, "malformed"),
    ],
    [
      "key file next to the database: not UTF-8",
      () => ({ fichierCle: file(notUtf8) }),
      refused(KEY_FILE, "malformed"),
    ],
    [
      "key file next to the database: blank",
      () => ({ fichierCle: file("") }),
      refused(KEY_FILE, "malformed"),
    ],
    [
      "key file next to the database: a folder",
      () => ({ fichierCle: folder }),
      refused(KEY_FILE, "unreadable"),
    ],
  ];
  for (const [label, source, line] of CASES) {
    it(label, () => {
      expect(refusalsOf(source())).toEqual(line === null ? [] : [line]);
    });
  }

  it.skipIf(process.getuid?.() === 0)("explicit file that cannot be read (chmod 000): unreadable", () => {
    const path = file(KEY);
    chmodSync(path, 0o000);
    try {
      expect(refusalsOf({ fichierCle: file(null), fichierExplicite: path })).toEqual([
        refused("APP_ENCRYPTION_KEY_PATH", "unreadable"),
      ]);
    } finally {
      chmodSync(path, 0o600);
    }
  });

  it("a usable key logs nothing", () => {
    configurerChiffrement({ fichierCle: file(""), fichierExplicite: file(`${KEY}\n`) });
    expect(cleFernetPresente()).toBe(true);
    expect(lines).toEqual([]);
  });

  it("throttled: the same refusal again logs nothing more; another reason logs its own line", () => {
    const missing = file(null);
    refusalsOf({ fichierCle: file(null), fichierExplicite: missing });
    refusalsOf({ fichierCle: file(null), fichierExplicite: missing });
    refusalsOf({ fichierCle: file(null), fichierExplicite: file("") });
    expect(lines).toEqual([
      refused("APP_ENCRYPTION_KEY_PATH", "missing"),
      refused("APP_ENCRYPTION_KEY_PATH", "malformed"),
    ]);
  });
});

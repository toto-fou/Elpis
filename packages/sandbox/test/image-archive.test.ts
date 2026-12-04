// SPDX-License-Identifier: MIT
/** packages/sandbox/test/image-archive.test.ts — findImageArchive: an absent candidate is skipped quietly, a candidate unreadable for another reason is logged, and the next candidate is still tried. */
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { brancherJournal, journalStderr, resetWarnThrottle } from "@elpis/common";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { findImageArchive } from "../src/index";

/** Temporary root: a repository with the shipped archive, a folder without access, a plain file. */
let T = "";
let archive = "";
const warnings: string[] = [];

beforeAll(() => {
  T = realpathSync.native(mkdtempSync(path.join(tmpdir(), "elpis-image-archive-")));
  archive = path.join(T, "repo", "sandbox_images", "elpis-sandbox-1.8.0.tar.gz");
  mkdirSync(path.dirname(archive), { recursive: true });
  writeFileSync(archive, "archive");
  mkdirSync(path.join(T, "closed"));
  writeFileSync(path.join(T, "file"), "");
});

afterAll(() => {
  chmodSync(path.join(T, "closed"), 0o700);
  rmSync(T, { recursive: true, force: true });
});

beforeEach(() => {
  warnings.length = 0;
  resetWarnThrottle();
  brancherJournal((d) => ({ ...journalStderr(d), warn: (...a: unknown[]) => warnings.push(a.join(" ")) }));
  vi.stubEnv("ELPIS_RACINE", path.join(T, "repo"));
});

afterEach(() => {
  brancherJournal(null);
  vi.unstubAllEnvs();
});

describe("findImageArchive: ELPIS_SANDBOX_IMAGE_TAR, then the repository's candidates", () => {
  it("an absent candidate, or one under a plain file, is skipped without a warning", () => {
    for (const value of [path.join(T, "absent.tar"), path.join(T, "file", "x.tar")]) {
      vi.stubEnv("ELPIS_SANDBOX_IMAGE_TAR", value);
      expect(findImageArchive("elpis/sandbox:1.8.0")).toBe(archive);
    }
    expect(warnings).toEqual([]);
  });

  it.skipIf(process.getuid?.() === 0)(
    "a candidate that cannot be read is logged, then the next one is tried",
    () => {
      chmodSync(path.join(T, "closed"), 0);
      vi.stubEnv("ELPIS_SANDBOX_IMAGE_TAR", path.join(T, "closed", "x.tar"));
      expect(findImageArchive("elpis/sandbox:1.8.0")).toBe(archive);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("[sandbox] image archive candidate unreadable");
      expect(warnings[0]).toContain("EACCES");
    },
  );
});

// SPDX-License-Identifier: MIT
/** packages/sandbox/test/image-archive.test.ts — findImageArchive: an absent candidate is skipped quietly, a candidate unreadable for another reason is logged, and the next candidate is still tried. */
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { brancherJournal, journalStderr, resetWarnThrottle } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { findImageArchive } from "../src/index";

/** Temporary root: a data folder with the administrator's archive, a folder without access, a plain file. */
let T = "";
let archive = "";
let restoreDataDir: () => void;
const warnings: string[] = [];

beforeAll(() => {
  T = realpathSync.native(mkdtempSync(path.join(tmpdir(), "elpis-image-archive-")));
  archive = path.join(T, "data", "sandbox_images", "elpis-sandbox-1.8.0.tar.gz");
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
  restoreDataDir = surchargerConfig({ DATA_DIR: path.join(T, "data") });
});

afterEach(() => {
  brancherJournal(null);
  restoreDataDir();
  vi.unstubAllEnvs();
});

describe("findImageArchive: ELPIS_SANDBOX_IMAGE_TAR, then the data folder, then the archive shipped with the code", () => {
  it("the archive shipped with the code is found when the data folder has none", () => {
    const shipped = path.join(T, "repo", "deploy", "docker", "sandbox", "elpis-sandbox-9.9.9.tar.gz");
    mkdirSync(path.dirname(shipped), { recursive: true });
    writeFileSync(shipped, "archive");
    expect(findImageArchive("elpis/sandbox:9.9.9")).toBe(shipped);
  });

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

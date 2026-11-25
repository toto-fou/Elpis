// SPDX-License-Identifier: MIT
/** apps/core/test/relais/tar.test.ts — exact bytes of the skills mirror tar archive (ustar, long and accented names in pax, 10 KiB padding). */
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { archiverDossier } from "../../src/relais/tar";

const root = mkdtempSync(join(tmpdir(), "tar-relais-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function write(relative: string, content: string): void {
  const path = join(root, relative);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content, { mode: 0o644 });
  chmodSync(path, 0o644);
  utimesSync(path, 1_700_000_000, 1_700_000_000);
}

describe("relay archiverDossier", () => {
  it("stable bytes: sorting, pax for long or accented names, __pycache__ excluded, padded end of archive", () => {
    write("SKILL.md", "# skill\n");
    write("sous/b.txt", "b".repeat(700));
    write("sous/a.txt", "a");
    write("__pycache__/x.pyc", "x");
    write("é.txt", "accent");
    write(`${"long/".repeat(25)}fin.txt`, "long");
    const archive = archiverDossier(root);
    expect(archive.length % 10240).toBe(0);
    expect(archive.subarray(257, 262).toString("latin1")).toBe("ustar");
    expect(createHash("sha256").update(archive).digest("hex")).toBe(
      "dff4d47ab8bc05be7be9524366cbce09497778d1d023fbea706ff863fd8c7d74",
    );
  });
});

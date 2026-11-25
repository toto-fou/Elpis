// SPDX-License-Identifier: MIT
/** tools/test/version.test.ts — filing of `changes/` fragments into a version section, and fragment validation. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
<<<<<<< HEAD
import { describe, expect, it } from "vitest";
import { assembleChangelog, availableFragments, fragmentProblems, internalProblems } from "../version.mts";
=======
import { afterAll, describe, expect, it } from "vitest";
import { assembleChangelog, availableFragments, fragmentProblems } from "../version.mts";
>>>>>>> rf/0.2-changelog-fragments

describe("assembleChangelog", () => {
  it("creates the headings in type order", () => {
    const out = assembleChangelog("", { fixed: ["- b"], added: ["- a1", "- a2"] });
    expect(out).toBe("\n### Added\n\n- a1\n- a2\n\n### Fixed\n\n- b\n");
  });

  it("keeps existing text and completes a present heading", () => {
    const body = "\n### Added\n\n- old\n\n### Fixed\n\n- f\n";
    const out = assembleChangelog(body, { added: ["- new"], security: ["- s"] });
    expect(out).toBe("\n### Added\n\n- old\n- new\n\n### Fixed\n\n- f\n\n### Security\n\n- s\n");
  });

  it("returns the body unchanged without fragments", () => {
    expect(assembleChangelog("\n- x\n", {})).toBe("\n- x\n");
  });

  it("finds a heading right under the section title, or with trailing blanks", () => {
    expect(assembleChangelog("### Added\n\n- old\n", { added: ["- new"] })).toBe(
      "\n### Added\n\n- old\n- new\n",
    );
    expect(assembleChangelog("\n### Fixed \t\n\n- f\n", { fixed: ["- g"] })).toBe(
      "\n### Fixed \t\n\n- f\n- g\n",
    );
  });

  it("inserts a missing heading before the first later type", () => {
    const out = assembleChangelog("\n### Fixed\n\n- f\n", { added: ["- a"], changed: ["- c"] });
    expect(out).toBe("\n### Added\n\n- a\n\n### Changed\n\n- c\n\n### Fixed\n\n- f\n");
  });

  it("normalises CRLF in the body", () => {
    expect(assembleChangelog("\r\n### Added\r\n\r\n- old\r\n", { added: ["- n"] })).toBe(
      "\n### Added\n\n- old\n- n\n",
    );
  });
});

const made: string[] = [];
afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

function racine(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "version-test-"));
  made.push(dir);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(dir, f, ".."), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  return dir;
}

describe("fragments", () => {
  it("accepts README.md and well-formed fragments", () => {
    const dir = racine({
      "changes/README.md": "# x",
      "changes/fixed/a.md": "- ok\n",
      "changes/added/b.md": "- ok\r\n- two\r\n",
    });
    expect(fragmentProblems(dir)).toEqual([]);
  });

  it.each([
    ["changes/other/a.md", "- x"],
    ["changes/notes.txt", "- x"],
    ["changes/fixed/a.txt", "- x"],
    ["changes/fixed/a.md", ""],
    ["changes/fixed/a.md", "text"],
    ["changes/fixed/a.md", "- x\n## Title"],
  ])("rejects %s with %j", (file, text) => {
    expect(fragmentProblems(racine({ [file]: text }))).toHaveLength(1);
  });

  it("gathers fragments by type with LF endings, in name order", () => {
    const dir = racine({
      "changes/fixed/b.md": "- b\r\n",
      "changes/fixed/a.md": "- a\n",
      "changes/added/c.md": "- c\n",
    });
    const { files, byType } = availableFragments(dir);
    expect(byType).toEqual({ added: ["- c"], fixed: ["- a", "- b"] });
    expect(files).toHaveLength(3);
  });
});

describe("internalProblems", () => {
  const pkg = (o: Record<string, unknown>): string =>
    JSON.stringify({ private: true, version: "0.0.0", ...o });
  const ok = {
    "packages/a/package.json": pkg({ name: "@elpis/a" }),
    "apps/b/package.json": pkg({ name: "@elpis/b", dependencies: { "@elpis/a": "*" } }),
    "frontend/package.json": pkg({ name: "@elpis/web" }),
    "package-lock.json": JSON.stringify({ packages: { "node_modules/@elpis/a": { link: true } } }),
  };

  it("accepts a consistent workspace", () => {
    expect(internalProblems(racine(ok))).toEqual([]);
  });

  it.each([
    ["a version", { "packages/a/package.json": pkg({ name: "@elpis/a", version: "0.2.0" }) }],
    ["a public package", { "packages/a/package.json": pkg({ name: "@elpis/a", private: false }) }],
    [
      "a pinned spec",
      { "apps/b/package.json": pkg({ name: "@elpis/b", dependencies: { "@elpis/a": "0.0.0" } }) },
    ],
    [
      "an unknown workspace",
      { "apps/b/package.json": pkg({ name: "@elpis/b", devDependencies: { "@elpis/zz": "*" } }) },
    ],
    [
      "a registry lock entry",
      {
        "package-lock.json": JSON.stringify({ packages: { "node_modules/@elpis/a": { version: "1.0.0" } } }),
      },
    ],
  ])("flags %s", (_, change) => {
    expect(internalProblems(racine({ ...ok, ...change }))).toHaveLength(1);
  });
});

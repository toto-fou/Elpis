// SPDX-License-Identifier: MIT
/** packages/common/test/failure-paths.test.ts — fingerprint, group directory and MIME table fallbacks keep their value and are traced. */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type * as FsModule from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fsFaults = vi.hoisted(() => ({ code: "" as string }));

vi.mock("node:fs", async (original) => {
  const real = await original<typeof FsModule>();
  const fault = (file: unknown): void => {
    if (fsFaults.code !== "" && (file === "/etc/group" || String(file).startsWith("/etc/mime"))) {
      throw Object.assign(new Error("injected"), { code: fsFaults.code });
    }
  };
  return {
    ...real,
    readFileSync: ((file: Parameters<typeof real.readFileSync>[0], ...rest: unknown[]) => {
      fault(file);
      return (real.readFileSync as (...a: unknown[]) => unknown)(file, ...rest);
    }) as typeof real.readFileSync,
    statSync: ((file: Parameters<typeof real.statSync>[0], ...rest: unknown[]) => {
      fault(file);
      return (real.statSync as (...a: unknown[]) => unknown)(file, ...rest);
    }) as typeof real.statSync,
  };
});

import { gidGroupeCle } from "../src/droits";
import { empreinteSources } from "../src/empreinte";
import { brancherJournal } from "../src/journal";
import { contentTypeOf } from "../src/mimetypes";

let dir: string;
let lines: string[];

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "elpis-commun-failures-"));
  lines = [];
  const note =
    (level: string) =>
    (...args: unknown[]): void => {
      lines.push(`${level} ${args.map(String).join(" ")}`);
    };
  brancherJournal(() => ({
    debug: note("DEBUG"),
    info: note("INFO"),
    warn: note("WARNING"),
    error: note("ERROR"),
  }));
});

afterEach(() => {
  fsFaults.code = "";
  vi.unstubAllEnvs();
  brancherJournal(null);
  rmSync(dir, { recursive: true, force: true });
});

const expected = (entries: readonly (readonly [string, string])[]): string => {
  const total = createHash("sha256");
  for (const [rel, content] of entries) total.update(`${rel}\0${content}\n`);
  return total.digest("hex");
};

describe("empreinteSources", () => {
  it("a present file keeps its hash, with no trace", () => {
    writeFileSync(path.join(dir, "a.ts"), "x");
    const sha = createHash("sha256").update("x").digest("hex");
    expect(empreinteSources(dir, ["a.ts"])).toBe(expected([["a.ts", sha]]));
    expect(lines).toEqual([]);
  });

  it("a missing file counts as absent (debug trace only)", () => {
    expect(empreinteSources(dir, ["missing.ts"])).toBe(expected([["missing.ts", "absent"]]));
    expect(lines.map((l) => l.split(" ")[0])).toEqual(["DEBUG"]);
  });

  it("an unreadable file counts as absent and is warned about", () => {
    mkdirSync(path.join(dir, "folder"));
    expect(empreinteSources(dir, ["folder"])).toBe(expected([["folder", "absent"]]));
    expect(lines.map((l) => l.split(" ")[0])).toEqual(["WARNING"]);
  });
});

describe("group directory (/etc/group)", () => {
  it("no /etc/group: the group is unknown (null), debug trace only", () => {
    vi.stubEnv("ELPIS_GROUPE_CLE", "elpis-test-group-a");
    fsFaults.code = "ENOENT";
    expect(gidGroupeCle()).toBeNull();
    expect(lines.map((l) => l.split(" ")[0])).toEqual(["DEBUG"]);
  });

  it("unreadable /etc/group (EACCES): the group is unknown (null) and a warning is logged", () => {
    vi.stubEnv("ELPIS_GROUPE_CLE", "elpis-test-group-b");
    fsFaults.code = "EACCES";
    expect(gidGroupeCle()).toBeNull();
    expect(lines.map((l) => l.split(" ")[0])).toEqual(["WARNING"]);
  });
});

describe("MIME type tables", () => {
  it("a system table failing with an I/O error is skipped with a warning; the built-in types still answer", () => {
    fsFaults.code = "EIO";
    expect(contentTypeOf("file.html")).toBe("text/html");
    expect(lines.some((l) => l.startsWith("WARNING"))).toBe(true);
  });
});

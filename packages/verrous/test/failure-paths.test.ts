// SPDX-License-Identifier: MIT
/** packages/verrous/test/failure-paths.test.ts — lock-table reads and lock-content decoding: refusals stay refusals, unexpected failures are traced. */
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { brancherJournal } from "@elpis/common";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { inodesVerrouilles, retirerVerrousLibres } from "../src/balayage";
import { systemesDistants } from "../src/distants";
import { executerSync } from "../src/es";
import { decoderContenu, existeLienP } from "../src/verrou";

let dir: string;
let lines: string[];
const readonlyDirs: string[] = [];
const isRoot = process.getuid?.() === 0;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "elpis-locks-failures-"));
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
  brancherJournal(null);
  for (const d of readonlyDirs) chmodSync(d, 0o700);
  readonlyDirs.length = 0;
  rmSync(dir, { recursive: true, force: true });
});

describe("inodesVerrouilles", () => {
  it("missing table: null (nothing may be swept), traced at debug only", async () => {
    expect(await inodesVerrouilles(path.join(dir, "absent"))).toBeNull();
    expect(lines.map((l) => l.split(" ")[0])).toEqual(["DEBUG"]);
  });

  it.skipIf(isRoot)("a table that exists but is not readable (EACCES) is warned about", async () => {
    const table = path.join(dir, "locks");
    writeFileSync(table, "");
    chmodSync(table, 0o000);
    expect(await inodesVerrouilles(table)).toBeNull();
    expect(lines.map((l) => l.split(" ")[0])).toEqual(["WARNING"]);
  });
});

describe("retirerVerrousLibres", () => {
  it.skipIf(isRoot)(
    "a stale file that cannot be unlinked (EACCES) is warned about, not swallowed",
    async () => {
      const locks = path.join(dir, "locks");
      mkdirSync(locks);
      writeFileSync(path.join(locks, "stale.lock"), "");
      chmodSync(locks, 0o500);
      readonlyDirs.push(locks);
      expect(await retirerVerrousLibres(locks, 0, new Set(), Date.now() / 1000 + 10)).toBe(0);
      expect(lines.map((l) => l.split(" ")[0])).toEqual(["WARNING"]);
    },
  );

  it("missing directory: nothing removed, traced at debug only", async () => {
    expect(await retirerVerrousLibres(path.join(dir, "absent"), 0, new Set(), 0)).toBe(0);
    expect(lines.map((l) => l.split(" ")[0])).toEqual(["DEBUG"]);
  });
});

describe("decoderContenu", () => {
  it("content that is not JSON or not UTF-8 is refused without any warning", () => {
    expect(decoderContenu(new TextEncoder().encode("{not json"))).toBeNull();
    expect(decoderContenu(new Uint8Array([0xff, 0xfe, 0x00]))).toBeNull();
    expect(lines).toEqual([]);
  });
});

describe("existeLienP", () => {
  it("absent path: false, no trace", () => {
    expect(executerSync(existeLienP(path.join(dir, "absent")))).toBe(false);
    expect(lines).toEqual([]);
  });

  it.skipIf(isRoot)("a path whose state cannot be read counts as present, with a warning", () => {
    const sealed = path.join(dir, "sealed");
    mkdirSync(sealed);
    writeFileSync(path.join(sealed, "lock"), "");
    chmodSync(sealed, 0o000);
    readonlyDirs.push(sealed);
    expect(executerSync(existeLienP(path.join(sealed, "lock")))).toBe(true);
    expect(lines.map((l) => l.split(" ")[0])).toEqual(["WARNING"]);
  });
});

describe("systemesDistants", () => {
  it("unreadable mount table: null (not 'no network mount') and a warning", () => {
    expect(systemesDistants(["/srv"], undefined, path.join(dir, "no-mounts"))).toBeNull();
    expect(lines.map((l) => l.split(" ")[0])).toEqual(["WARNING"]);
  });

  it("given text: no read, no trace", () => {
    expect(systemesDistants(["/srv"], "/dev/sda1 / ext4 rw 0 0\n")).toEqual([]);
    expect(lines).toEqual([]);
  });
});

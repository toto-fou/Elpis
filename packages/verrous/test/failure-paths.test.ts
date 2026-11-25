// SPDX-License-Identifier: MIT
/** packages/verrous/test/failure-paths.test.ts — lock-table reads and lock-content decoding: refusals stay refusals, unexpected failures are traced. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { brancherJournal } from "@elpis/commun";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { inodesVerrouilles, retirerVerrousLibres } from "../src/balayage";
import { decoderContenu } from "../src/verrou";

let dir: string;
let lines: string[];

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
  rmSync(dir, { recursive: true, force: true });
});

describe("inodesVerrouilles", () => {
  it("missing table: null (nothing may be swept), traced at debug only", async () => {
    expect(await inodesVerrouilles(path.join(dir, "absent"))).toBeNull();
    expect(lines.map((l) => l.split(" ")[0])).toEqual(["DEBUG"]);
  });

  it("unreadable table (a directory): null and a warning", async () => {
    expect(await inodesVerrouilles(dir)).toBeNull();
    expect(lines.map((l) => l.split(" ")[0])).toEqual(["WARNING"]);
  });
});

describe("retirerVerrousLibres", () => {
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

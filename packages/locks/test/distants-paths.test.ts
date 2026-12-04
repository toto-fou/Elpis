// SPDX-License-Identifier: MIT
/** packages/locks/test/distants-paths.test.ts — systemesDistants on odd path forms: links, `..` after a link, a missing tail, a trailing `/`, a leading `//`, NUL and lone surrogates. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { systemesDistants } from "../src/distants";

/** Temporary root, written `{T}` in the rows: `nfs` and `data/mnt` are network mounts in the table below. */
let T = "";
let mounts = "";

beforeAll(() => {
  T = realpathSync.native(mkdtempSync(path.join(tmpdir(), "elpis-distants-paths-")));
  for (const d of ["nfs/a", "data/mnt", "deep/z", "deep/nfs/a"])
    mkdirSync(path.join(T, d), { recursive: true });
  symlinkSync(path.join(T, "nfs", "a"), path.join(T, "lnk"));
  symlinkSync(path.join(T, "deep", "z"), path.join(T, "dlink"));
  mounts = `/dev/sda1 / ext4 rw 0 0\nsrv:/x ${T}/nfs nfs4 rw 0 0\nsrv:/y ${T}/data/mnt nfs rw 0 0\n`;
});

afterAll(() => {
  rmSync(T, { recursive: true, force: true });
});

/** The outcome as text: the result as JSON with the temporary root written `{T}`, or `<error name>: <message>`. */
function outcome(f: () => unknown): string {
  try {
    return JSON.stringify(f()).replaceAll(T, "{T}");
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    return `${e.name}: ${e.message}`.replaceAll(T, "{T}");
  }
}

describe("systemesDistants: data folder → [path, network type] found", () => {
  const rows: [string, string][] = [
    ["{T}/nfs/a", '[["{T}/nfs/a","nfs4"]]'],
    ["{T}/lnk", '[["{T}/lnk","nfs4"]]'],
    ["{T}/lnk/", '[["{T}/lnk/","nfs4"]]'],
    ["{T}/nfs/./a//", '[["{T}/nfs/./a//","nfs4"]]'],
    ["/{T}/nfs/a", '[["/{T}/nfs/a","nfs4"]]'],
    ["{T}/nfs/absent/x", '[["{T}/nfs/absent/x","nfs4"]]'],
    ["{T}/data", '[["{T}/data/mnt","nfs"]]'],
    ["{T}/dlink/../nfs/a", "[]"],
    ["{T}/nfsx", "[]"],
    ["/x\0", "UnresolvablePathError: lstat: embedded null character in path"],
    [
      "/\ud800",
      "UnresolvablePathError: 'utf-8' codec can't encode character '\\ud800' in position 1: surrogates not allowed",
    ],
  ];
  it.each(rows)("%j → %s", (folder, expected) => {
    expect(outcome(() => systemesDistants([folder.replaceAll("{T}", T)], mounts))).toBe(expected);
  });
});

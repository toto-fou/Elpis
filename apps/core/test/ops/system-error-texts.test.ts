// SPDX-License-Identifier: MIT
/** apps/core/test/ops/system-error-texts.test.ts — the text of an error in the backup report, the restore errors and the CLI's last line, for real system errors of Node and for the errors Elpis raises. */
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  constants,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { ErreurZip } from "@elpis/common";
import { ErreurCheminBac } from "@elpis/security";

import { errorLine, errorText } from "../../src/ops/erreurs-os";
import { executerCommande } from "../../src/ops/sauvegarde-distante";

/** The text after a path in the backup report and after an entry in the restore errors. */
const text = (e: unknown): string => errorText(e);
/** The last line of a CLI command that fails. */
const line = (e: unknown): string => errorLine(e);

const d = mkdtempSync(path.join(tmpdir(), "elpis-error-texts-"));
writeFileSync(path.join(d, "f"), "x");
mkdirSync(path.join(d, "dir"));
mkdirSync(path.join(d, "full"));
writeFileSync(path.join(d, "full", "x"), "x");
symlinkSync(path.join(d, "f"), path.join(d, "link"));
writeFileSync(path.join(d, "locked"), "x");
chmodSync(path.join(d, "locked"), 0);

afterAll(() => {
  chmodSync(path.join(d, "locked"), 0o600);
  rmSync(d, { recursive: true, force: true });
});

function thrown(f: () => unknown): unknown {
  try {
    f();
  } catch (e) {
    return e;
  }
  throw new Error("expected a failure");
}

describe("system errors of Node", () => {
  // [case, failing call, text, CLI line]
  const cases: readonly (readonly [string, () => unknown, string, string])[] = [
    [
      "ENOENT",
      () => readFileSync(path.join(d, "missing")),
      `ENOENT: no such file or directory, open '${d}/missing'`,
      `ENOENT: no such file or directory, open '${d}/missing'`,
    ],
    [
      "EISDIR, no path",
      () => readFileSync(d),
      "EISDIR: illegal operation on a directory, read",
      "EISDIR: illegal operation on a directory, read",
    ],
    [
      "ENOTDIR",
      () => readdirSync(path.join(d, "f")),
      `ENOTDIR: not a directory, scandir '${d}/f'`,
      `ENOTDIR: not a directory, scandir '${d}/f'`,
    ],
    [
      "EEXIST",
      () => mkdirSync(path.join(d, "dir")),
      `EEXIST: file already exists, mkdir '${d}/dir'`,
      `EEXIST: file already exists, mkdir '${d}/dir'`,
    ],
    [
      "ELOOP",
      () => openSync(path.join(d, "link"), constants.O_RDONLY | constants.O_NOFOLLOW),
      `ELOOP: too many symbolic links encountered, open '${d}/link'`,
      `ELOOP: too many symbolic links encountered, open '${d}/link'`,
    ],
    [
      "ENOTEMPTY, with a destination",
      () => renameSync(path.join(d, "dir"), path.join(d, "full")),
      `ENOTEMPTY: directory not empty, rename '${d}/dir' -> '${d}/full'`,
      `ENOTEMPTY: directory not empty, rename '${d}/dir' -> '${d}/full'`,
    ],
    [
      "ENOENT of a command",
      () => execFileSync(path.join(d, "missing-command")),
      `spawnSync ${d}/missing-command ENOENT`,
      `spawnSync ${d}/missing-command ENOENT`,
    ],
    ["ESRCH, a code without a known text", () => process.kill(2 ** 22 + 12345), "kill ESRCH", "kill ESRCH"],
  ];

  it.each(cases)("%s", (_name, call, expectedText, expectedLine) => {
    const e = thrown(call);
    expect([text(e), line(e)]).toEqual([expectedText, expectedLine]);
  });

  it.skipIf(process.getuid?.() === 0)("EACCES", () => {
    const e = thrown(() => readFileSync(path.join(d, "locked")));
    expect([text(e), line(e)]).toEqual([
      `EACCES: permission denied, open '${d}/locked'`,
      `EACCES: permission denied, open '${d}/locked'`,
    ]);
  });

  it("ECONNREFUSED of a connection, and the empty message of a failed connection to several addresses", async () => {
    const e = await new Promise<unknown>((resolve) => {
      net.connect(1, "127.0.0.1").on("error", resolve);
    });
    expect([text(e), line(e)]).toEqual([
      "connect ECONNREFUSED 127.0.0.1:1",
      "connect ECONNREFUSED 127.0.0.1:1",
    ]);
    const several = Object.assign(new AggregateError([e, e], ""), { code: "ECONNREFUSED" });
    expect([text(several), line(several)]).toEqual(["ECONNREFUSED", "ECONNREFUSED"]);
  });
});

describe("remote backup command", () => {
  it("a command that cannot be found", async () => {
    expect(await executerCommande([path.join(d, "missing-command")], 5)).toEqual([
      false,
      `Commande introuvable : spawn ${d}/missing-command ENOENT`,
    ]);
  });
});

describe("other errors", () => {
  // [case, error, text, CLI line]
  const cases: readonly (readonly [string, unknown, string, string])[] = [
    [
      "an error named after its type",
      Object.assign(new Error("bad value"), { name: "ValueError" }),
      "bad value",
      "ValueError: bad value",
    ],
    [
      "zip",
      new ErreurZip("BadZipFile", "File is not a zip file"),
      "File is not a zip file",
      "BadZipFile: File is not a zip file",
    ],
    [
      "sandbox path",
      new ErreurCheminBac("symlink or non-directory on the path: 'a'"),
      "symlink or non-directory on the path: 'a'",
      "SandboxPathError: symlink or non-directory on the path: 'a'",
    ],
    ["Error", new Error("boom"), "boom", "Error: boom"],
    ["TypeError", new TypeError("wrong type"), "wrong type", "TypeError: wrong type"],
    ["empty message", new RangeError(""), "", "RangeError: "],
    ["not an Error", "plain text", "plain text", "plain text"],
  ];

  it.each(cases)("%s", (_name, e, expectedText, expectedLine) => {
    expect([text(e), line(e)]).toEqual([expectedText, expectedLine]);
  });
});

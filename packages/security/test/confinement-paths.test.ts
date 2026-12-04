// SPDX-License-Identifier: MIT
/** packages/security/test/confinement-paths.test.ts — lexicalRel and relUnder on odd path forms: escapes through `..` and links, absolute targets, a leading `//`, a trailing `/`, a missing base, NUL and lone surrogates. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { lexicalRel, relUnder } from "../src/confinement";
import type { OptionsLexical } from "../src/confinement";

/** Temporary root: `sb/u/work` (the sandbox root) with `out` linking outside, `link` to the root, `ulink` to `sb/u`. */
let T = "";

beforeAll(() => {
  T = realpathSync.native(mkdtempSync(path.join(tmpdir(), "elpis-confinement-paths-")));
  mkdirSync(path.join(T, "sb", "u", "work", "a"), { recursive: true });
  mkdirSync(path.join(T, "other"));
  symlinkSync(path.join(T, "sb", "u", "work"), path.join(T, "link"));
  symlinkSync(path.join(T, "other"), path.join(T, "sb", "u", "work", "out"));
  symlinkSync(path.join(T, "sb", "u"), path.join(T, "ulink"));
});

afterAll(() => {
  rmSync(T, { recursive: true, force: true });
});

/** `{T}` in a row stands for the temporary root. */
const at = (s: string): string => s.replaceAll("{T}", T);

/** The outcome as text: `rel:<result>`, or `<error name>: <message>` with the temporary root written `{T}`. */
function outcome(f: () => string): string {
  try {
    return `rel:${f()}`;
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    return `${e.name}: ${e.message}`.replaceAll(T, "{T}");
  }
}

const W = "{T}/sb/u/work";
const STRICT: OptionsLexical = { allowRoot: false, tilde: false };

describe("lexicalRel: base, target, options → outcome", () => {
  const rows: [string, string, OptionsLexical, string][] = [
    [W, "a/../b", {}, "rel:b"],
    [W, "../x", {}, 'SandboxPathError: path outside the sandbox root: "../x"'],
    [W, "a/../../x", {}, 'SandboxPathError: path outside the sandbox root: "a/../../x"'],
    [W, "./a//b/", {}, "rel:a/b"],
    [W, "", {}, "rel:"],
    [W, "", STRICT, "SandboxPathError: operation requires a path inside the sandbox, not its root"],
    [W, "~/a", {}, "rel:a"],
    [W, "~/a", STRICT, "rel:~/a"],
    [W, "/work/a", {}, "rel:a"],
    [W, `${W}/a`, {}, "rel:a"],
    [W, `${W}/`, {}, "rel:"],
    [W, `${W}/`, STRICT, "SandboxPathError: operation requires a path inside the sandbox, not its root"],
    [W, `${W}/../x`, {}, 'SandboxPathError: path outside the sandbox root: "{T}/sb/u/work/../x"'],
    [W, `${W}x`, {}, 'SandboxPathError: path outside the sandbox root: "{T}/sb/u/workx"'],
    [W, `/${W}/a`, {}, 'SandboxPathError: path outside the sandbox root: "/{T}/sb/u/work/a"'],
    [W, "{T}/link/a", {}, 'SandboxPathError: path outside the sandbox root: "{T}/link/a"'],
    [W, `${W}/out/f`, {}, "rel:out/f"],
    [W, "{T}/sb/u/./work/a", {}, 'SandboxPathError: path outside the sandbox root: "{T}/sb/u/./work/a"'],
    [W, "{T}/sb//u/work/a", {}, 'SandboxPathError: path outside the sandbox root: "{T}/sb//u/work/a"'],
    [W, "a\0b", {}, "SandboxPathError: null byte in path"],
    [W, `${W}/a\0`, {}, "SandboxPathError: null byte in path"],
    [W, "a\ud800", {}, "rel:a\ud800"],
    [W, `${W}/\ud800`, {}, "rel:\ud800"],
    ["{T}/link", `${W}/a`, {}, "rel:a"],
    ["{T}/link", "{T}/link/a", {}, "rel:a"],
    [
      "{T}/link",
      "{T}/ulink/work/a",
      {},
      'SandboxPathError: path outside the sandbox root: "{T}/ulink/work/a"',
    ],
    [`${W}/`, `${W}/a`, {}, "rel:a"],
    [`${W}/`, "{T}/link/a", {}, 'SandboxPathError: path outside the sandbox root: "{T}/link/a"'],
    [`/${W}`, `/${W}/a`, {}, "rel:a"],
    [`/${W}`, `${W}/a`, {}, "rel:a"],
    ["{T}/ulink/../u/work", `${W}/a`, {}, "rel:a"],
    ["{T}/ulink/../u/work", "{T}/ulink/../u/work/a", {}, "rel:a"],
    [
      "{T}/ulink/../u/work",
      "{T}/u/work/a",
      {},
      'SandboxPathError: path outside the sandbox root: "{T}/u/work/a"',
    ],
    ["{T}/absent/work", "{T}/absent/work/a", {}, "rel:a"],
    ["{T}/absent/work", `${W}/a`, {}, 'SandboxPathError: path outside the sandbox root: "{T}/sb/u/work/a"'],
    ["/x\0", "a", {}, "rel:a"],
    ["/x\0", "/y", {}, "UnresolvablePathError: lstat: embedded null character in path"],
    ["/\ud800", "a", {}, "rel:a"],
    [
      "/\ud800",
      "/\ud800/a",
      {},
      "UnresolvablePathError: 'utf-8' codec can't encode character '\\ud800' in position 1: surrogates not allowed",
    ],
    ["/", "/etc/passwd", {}, 'SandboxPathError: path outside the sandbox root: "/etc/passwd"'],
    ["/", "//etc", {}, "rel:etc"],
  ];
  it.each(rows)("%j, %j, %j → %j", (base, target, options, expected) => {
    expect(outcome(() => lexicalRel(at(base), at(target), options))).toBe(expected);
  });
});

describe("relUnder: base, target → outcome", () => {
  const rows: [string, string, string][] = [
    [W, "x/../..", "rel:x/../.."],
    [W, "..", "rel:.."],
    [W, "", "rel:."],
    [W, `${W}/a/`, "rel:a"],
    [W, `${W}/../etc`, "rel:../etc"],
    [W, `${W}x`, 'SandboxPathError: path outside the sandbox root: "{T}/sb/u/workx"'],
    [W, `/${W}/a`, 'SandboxPathError: path outside the sandbox root: "/{T}/sb/u/work/a"'],
    [W, "{T}/link/a", 'SandboxPathError: path outside the sandbox root: "{T}/link/a"'],
    ["{T}/link", `${W}/a`, "rel:a"],
    [
      "{T}/ulink/../u/work",
      "{T}/u/work/a",
      'SandboxPathError: path outside the sandbox root: "{T}/u/work/a"',
    ],
    ["{T}/absent/work", "{T}/absent/work/a", "rel:a"],
    ["/x\0", "/y", "UnresolvablePathError: lstat: embedded null character in path"],
    ["/\ud800", "/\ud800/a", "rel:a"],
    ["/", "/etc/passwd", "rel:etc/passwd"],
    ["/", "//etc", 'SandboxPathError: path outside the sandbox root: "//etc"'],
  ];
  it.each(rows)("%j, %j → %j", (base, target, expected) => {
    expect(outcome(() => relUnder(at(base), at(target)))).toBe(expected);
  });
});

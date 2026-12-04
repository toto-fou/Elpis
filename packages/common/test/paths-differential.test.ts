// SPDX-License-Identifier: MIT
/** packages/common/test/paths-differential.test.ts — each Python-shaped path and file helper (reference copy) against its native candidate on seeded cases: where they agree, and every class of difference with a pinned example. */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import type { Stats } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { decoderUtf8, ErreurDecodage, UnresolvablePathError } from "../src";
import {
  referenceErrorMessage,
  referenceExists,
  referenceIsDirectory,
  referenceIsFile,
  referenceJoin,
  referenceMtime,
  referenceNormpath,
  referenceParent,
  referencePurePath,
  referenceReadText,
  referenceRealpath,
  referenceWildcard,
} from "./reference-paths";

const CASES = 10_000;
const posix = path.posix;

/** Seeded generator (mulberry32): the same cases on every run. */
function generator(seed: number): { next: () => number; pick: <T>(xs: readonly T[]) => T } {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(xs: readonly T[]): T => {
    const x = xs[Math.floor(next() * xs.length)];
    if (x === undefined) throw new Error("empty choice");
    return x;
  };
  return { next, pick };
}

/** Number of cases per class. */
function tally<T>(cases: readonly T[], classify: (c: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of cases) {
    const k = classify(c);
    out[k] = (out[k] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** Names of the class of a difference: the input features present, `unexplained` when none is. */
function explained(flags: Record<string, boolean>): string {
  const on = Object.keys(flags).filter((k) => flags[k]);
  return on.length ? on.join("+") : "unexplained";
}

const NAMES = ["a", "b", "..", ".", "", "x y", "...", "é", "a\\b", "~"] as const;
const PLAIN = ["a", "b", "x y", "...", "é", "a\\b", "~", ".hidden", "name.tar.gz"] as const;

/** Any path shape: no root, `/`, `//` or `///`, odd components, doubled separators, a trailing `/`. */
function anyPath(g: ReturnType<typeof generator>): string {
  const parts: string[] = [];
  for (let n = Math.floor(g.next() * 5); n > 0; n--) parts.push(g.pick(NAMES));
  return (
    g.pick(["", "", "/", "//", "///"]) + parts.join(g.pick(["/", "/", "/", "//"])) + g.pick(["", "", "/"])
  );
}

/** An absolute path as a real path is written: `/` or `/name/…` with plain names. */
function canonicalPath(g: ReturnType<typeof generator>): string {
  const parts: string[] = [];
  for (let n = Math.floor(g.next() * 4); n > 0; n--) parts.push(g.pick(PLAIN));
  return `/${parts.join("/")}`;
}

const dotDot = (p: string): boolean => p.split("/").includes("..");
const twoSlashRoot = (p: string): boolean => p.startsWith("//") && !p.startsWith("///");
const trailingSlash = (p: string): boolean => p.length > 1 && p.endsWith("/");
/** A component other than the root and a final `/` is empty or `.`. */
const nonCanonical = (p: string): boolean =>
  p
    .replace(/^\/+/u, "")
    .replace(/\/$/u, "")
    .split("/")
    .some((c, _i, all) => c === "." || (c === "" && all.length > 1));

describe("pyPath against path.posix.normalize", () => {
  it("agree on real-path shapes; differ only by `..`, a `//` root or a trailing `/`", () => {
    const g = generator(1);
    const canonical = Array.from({ length: CASES }, () => canonicalPath(g));
    expect(canonical.filter((p) => referencePurePath(p) !== posix.normalize(p))).toEqual([]);
    const cases = Array.from({ length: CASES }, () => anyPath(g));
    const classes = tally(cases, (p) =>
      referencePurePath(p) === posix.normalize(p)
        ? "equal"
        : explained({ dotDot: dotDot(p), twoSlashRoot: twoSlashRoot(p), trailingSlash: trailingSlash(p) }),
    );
    expect(classes).toEqual({
      dotDot: 719,
      "dotDot+trailingSlash": 545,
      "dotDot+twoSlashRoot": 220,
      "dotDot+twoSlashRoot+trailingSlash": 131,
      equal: 4999,
      trailingSlash: 1760,
      twoSlashRoot: 736,
      "twoSlashRoot+trailingSlash": 890,
    });
    expect([
      [referencePurePath("/a/../b"), posix.normalize("/a/../b")],
      [referencePurePath("//a/b"), posix.normalize("//a/b")],
      [referencePurePath("/a/b/"), posix.normalize("/a/b/")],
      [referencePurePath(""), posix.normalize("")],
    ]).toEqual([
      ["/a/../b", "/b"],
      ["//a/b", "/a/b"],
      ["/a/b", "/a/b/"],
      [".", "."],
    ]);
  });
});

describe("pyJoin against path.posix.join and path.posix.resolve", () => {
  it("agree for a real-path base and a plain name; every difference has a named cause", () => {
    const g = generator(2);
    const plain = Array.from({ length: CASES }, () => [canonicalPath(g), g.pick(PLAIN)] as const);
    expect(plain.filter(([a, b]) => referenceJoin(a, b) !== posix.join(a, b))).toEqual([]);
    const cases = Array.from({ length: CASES }, () => [anyPath(g), anyPath(g)] as const);
    const classes = tally(cases, ([a, b]) =>
      referenceJoin(a, b) === posix.join(a, b)
        ? "equal"
        : explained({
            absoluteSecond: b.startsWith("/"),
            emptyFirst: a === "",
            dotDot: dotDot(a) || dotDot(b),
            twoSlashRoot: twoSlashRoot(a) || (b.startsWith("/") && twoSlashRoot(b)),
            trailingSlash: trailingSlash(b) || (b === "" && trailingSlash(a)),
          }),
    );
    expect(classes).toEqual({
      absoluteSecond: 1017,
      "absoluteSecond+dotDot": 618,
      "absoluteSecond+dotDot+trailingSlash": 390,
      "absoluteSecond+dotDot+twoSlashRoot": 476,
      "absoluteSecond+dotDot+twoSlashRoot+trailingSlash": 422,
      "absoluteSecond+emptyFirst+dotDot": 26,
      "absoluteSecond+emptyFirst+dotDot+trailingSlash": 12,
      "absoluteSecond+emptyFirst+dotDot+twoSlashRoot": 17,
      "absoluteSecond+emptyFirst+dotDot+twoSlashRoot+trailingSlash": 11,
      "absoluteSecond+emptyFirst+trailingSlash": 62,
      "absoluteSecond+emptyFirst+twoSlashRoot": 49,
      "absoluteSecond+emptyFirst+twoSlashRoot+trailingSlash": 60,
      "absoluteSecond+trailingSlash": 855,
      "absoluteSecond+twoSlashRoot": 820,
      "absoluteSecond+twoSlashRoot+trailingSlash": 943,
      dotDot: 520,
      "dotDot+trailingSlash": 347,
      "dotDot+twoSlashRoot": 140,
      "dotDot+twoSlashRoot+trailingSlash": 99,
      emptyFirst: 97,
      "emptyFirst+dotDot": 26,
      "emptyFirst+dotDot+trailingSlash": 12,
      "emptyFirst+trailingSlash": 49,
      equal: 1884,
      trailingSlash: 580,
      twoSlashRoot: 263,
      "twoSlashRoot+trailingSlash": 205,
    });
    const absolute = cases.filter(([a]) => a.startsWith("/"));
    const resolved = tally(absolute, ([a, b]) =>
      referenceJoin(a, b) === posix.resolve(a, b)
        ? "equal"
        : explained({ dotDot: dotDot(a) || dotDot(b), twoSlashRoot: twoSlashRoot(a) || twoSlashRoot(b) }),
    );
    expect(resolved).toEqual({ dotDot: 818, "dotDot+twoSlashRoot": 828, equal: 3503, twoSlashRoot: 1377 });
    expect([
      [referenceJoin("/a", "/b"), posix.join("/a", "/b"), posix.resolve("/a", "/b")],
      [referenceJoin("", "x"), posix.join("", "x"), posix.resolve("/", "x")],
      [referenceJoin("", ""), posix.join("", ""), posix.resolve("/", "")],
      [referenceJoin("/a", "../b"), posix.join("/a", "../b"), posix.resolve("/a", "../b")],
      [referenceJoin("//a", "b"), posix.join("//a", "b"), posix.resolve("//a", "b")],
      [referenceJoin("/a", "b/"), posix.join("/a", "b/"), posix.resolve("/a", "b/")],
    ]).toEqual([
      ["/b", "/a/b", "/b"],
      ["/x", "x", "/x"],
      ["/", ".", "/"],
      ["/a/../b", "/b", "/b"],
      ["//a/b", "/a/b", "/a/b"],
      ["/a/b", "/a/b/", "/a/b"],
    ]);
  });
});

describe("pyParent against path.posix.dirname", () => {
  it("agree on real-path shapes; differ only on non-canonical forms and odd roots", () => {
    const g = generator(3);
    const canonical = Array.from({ length: CASES }, () => canonicalPath(g));
    expect(canonical.filter((p) => referenceParent(p) !== posix.dirname(p))).toEqual([]);
    const cases = Array.from({ length: CASES }, () => anyPath(g));
    const classes = tally(cases, (p) =>
      referenceParent(p) === posix.dirname(p)
        ? "equal"
        : explained({
            nonCanonical: nonCanonical(p),
            twoSlashRoot: twoSlashRoot(p),
            manyLeadingSlashes: p.startsWith("///"),
          }),
    );
    expect(classes).toEqual({
      equal: 5671,
      manyLeadingSlashes: 1035,
      nonCanonical: 1527,
      "nonCanonical+manyLeadingSlashes": 721,
      "nonCanonical+twoSlashRoot": 579,
      twoSlashRoot: 467,
    });
    expect(
      ["a//b", "a/./b", "a/b/.", "//", "///a", "/a/..", "a"].map((p) => [
        referenceParent(p),
        posix.dirname(p),
      ]),
    ).toEqual([
      ["a", "a/"],
      ["a", "a/."],
      ["a", "a/b"],
      ["//", "/"],
      ["/", "//"],
      ["/a", "/a"],
      [".", "."],
    ]);
  });
});

describe("normpathPy against path.posix.normalize", () => {
  it("differ only by a `//` root or a trailing `/`", () => {
    const g = generator(4);
    const cases = Array.from({ length: CASES }, () => anyPath(g));
    const classes = tally(cases, (p) =>
      referenceNormpath(p) === posix.normalize(p)
        ? "equal"
        : explained({ twoSlashRoot: twoSlashRoot(p), trailingSlash: trailingSlash(p) }),
    );
    expect(classes).toEqual({
      equal: 5690,
      trailingSlash: 2224,
      twoSlashRoot: 996,
      "twoSlashRoot+trailingSlash": 1090,
    });
    expect([
      [referenceNormpath("//a/../b"), posix.normalize("//a/../b")],
      [referenceNormpath("a/b/"), posix.normalize("a/b/")],
    ]).toEqual([
      ["//b", "/b"],
      ["a/b", "a/b/"],
    ]);
  });
});

type Attempt = { ok: true; value: string } | { ok: false; error: string };

function attempt(f: () => string): Attempt {
  try {
    return { ok: true, value: f() };
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    const code = "code" in e && typeof e.code === "string" ? e.code : e.name;
    return { ok: false, error: code };
  }
}

describe("on a temporary tree: links, loops, files, a missing tail", () => {
  /** `d/e`, file `d/f`, relative link `rel` → d/e, absolute `abs` → d, `d/e/up` → ../d, loop `loopa` ↔ `loopb`, `dangling`, `d/tofile` → f, a file named U+FFFD. */
  let T = "";
  const FS_NAMES = [
    "d",
    "e",
    "f",
    "rel",
    "abs",
    "up",
    "loopa",
    "dangling",
    "tofile",
    "absent",
    "..",
    ".",
    "",
    "a\0b",
    "\ud800",
    "\ufffd",
  ] as const;

  beforeAll(() => {
    T = realpathSync.native(mkdtempSync(path.join(tmpdir(), "elpis-paths-differential-")));
    mkdirSync(path.join(T, "d", "e"), { recursive: true });
    writeFileSync(path.join(T, "d", "f"), "");
    writeFileSync(path.join(T, "\ufffd"), "");
    symlinkSync("d/e", path.join(T, "rel"));
    symlinkSync(path.join(T, "d"), path.join(T, "abs"));
    symlinkSync("../d", path.join(T, "d", "e", "up"));
    symlinkSync("loopb", path.join(T, "loopa"));
    symlinkSync("loopa", path.join(T, "loopb"));
    symlinkSync("nowhere", path.join(T, "dangling"));
    symlinkSync("f", path.join(T, "d", "tofile"));
  });

  afterAll(() => {
    rmSync(T, { recursive: true, force: true });
  });

  function treePaths(seed: number): string[] {
    const g = generator(seed);
    return Array.from({ length: CASES }, () => {
      const parts: string[] = [];
      for (let n = 1 + Math.floor(g.next() * 4); n > 0; n--) parts.push(g.pick(FS_NAMES));
      return `${T}/${parts.join("/")}${g.pick(["", "", "/"])}`;
    });
  }

  it("realpathPy against realpathSync.native: the same path whenever native resolves", () => {
    const classes = tally(treePaths(5), (p) => {
      const helper = attempt(() => referenceRealpath(p));
      const native = attempt(() => realpathSync.native(p));
      if (helper.ok && native.ok) return helper.value === native.value ? "equal" : "unexplained";
      if (helper.ok && !native.ok) return `helper path, native ${native.error}`;
      if (!helper.ok && native.ok) return `helper ${helper.error}, native path`;
      return `helper ${helper.ok ? "" : helper.error}, native ${native.ok ? "" : native.error}`;
    });
    expect(classes).toEqual({
      equal: 1332,
      "helper UnresolvablePathError, native ELOOP": 59,
      "helper UnresolvablePathError, native ENOENT": 518,
      "helper UnresolvablePathError, native ENOTDIR": 575,
      "helper UnresolvablePathError, native ERR_INVALID_ARG_VALUE": 1505,
      "helper UnresolvablePathError, native path": 130,
      "helper path, native ELOOP": 585,
      "helper path, native ENOENT": 4725,
      "helper path, native ENOTDIR": 571,
    });
    expect(
      [`${T}/absent/x`, `${T}/loopa/x`, `${T}/d/f/x`, `${T}/rel/../x`].map((p) => [
        referenceRealpath(p).replace(T, "{T}"),
        attempt(() => realpathSync.native(p)),
      ]),
    ).toEqual([
      ["{T}/absent/x", { ok: false, error: "ENOENT" }],
      ["{T}/loopa/x", { ok: false, error: "ELOOP" }],
      ["{T}/d/f/x", { ok: false, error: "ENOTDIR" }],
      ["{T}/d/x", { ok: false, error: "ENOENT" }],
    ]);
    expect(() => referenceRealpath(`${T}/a\0b`)).toThrow(UnresolvablePathError);
    expect(() => referenceRealpath(`${T}/\ud800`)).toThrow(UnresolvablePathError);
  });

  it("realpathSync (JavaScript) applies `..` before following a link: never the physical form", () => {
    expect(
      [`${T}/rel/..`, `${T}/rel/../tofile`].map((p) => [
        referenceRealpath(p).replace(T, "{T}"),
        realpathSync.native(p).replace(T, "{T}"),
        attempt(() => realpathSync(p).replace(T, "{T}")),
      ]),
    ).toEqual([
      ["{T}/d", "{T}/d", { ok: true, value: "{T}" }],
      ["{T}/d/f", "{T}/d/f", { ok: false, error: "ENOENT" }],
    ]);
  });

  it("a path resolves the same written raw or as pyPath writes it, except a `.` or a final `/` after a file", () => {
    const classes = tally(treePaths(6), (p) => {
      const raw = attempt(() => realpathSync.native(p));
      const pure = attempt(() => realpathSync.native(referencePurePath(p)));
      if (raw.ok && pure.ok) return raw.value === pure.value ? "equal" : "unexplained";
      if (!raw.ok && !pure.ok) return "both refused";
      return explained({ trailingSlash: p.endsWith("/"), dotComponent: p.split("/").includes(".") });
    });
    expect(classes).toEqual({
      "both refused": 8274,
      dotComponent: 22,
      equal: 1550,
      trailingSlash: 131,
      "trailingSlash+dotComponent": 23,
    });
  });

  it("existePy, estFichierPy, estDossierPy against existsSync and statSync without throwing on a missing entry", () => {
    const native = (p: string, f: (s: Stats) => boolean): string => {
      try {
        const s = statSync(p, { throwIfNoEntry: false });
        return s === undefined ? "false" : String(f(s));
      } catch (e) {
        if (!(e instanceof Error)) throw e;
        return "code" in e && typeof e.code === "string" ? e.code : e.name;
      }
    };
    const classes = tally(treePaths(7), (p) => {
      const exists =
        String(referenceExists(p)) === String(existsSync(p))
          ? ""
          : `exists ${referenceExists(p)}/${existsSync(p)}`;
      const file = String(referenceIsFile(p));
      const nativeFile = native(p, (s) => s.isFile());
      const isFile = file === nativeFile ? "" : `file ${file}/${nativeFile}`;
      const dir = String(referenceIsDirectory(p));
      const nativeDir = native(p, (s) => s.isDirectory());
      const isDir = dir === nativeDir ? "" : `dir ${dir}/${nativeDir}`;
      return [exists, isFile, isDir].filter(Boolean).join(", ") || "equal";
    });
    expect(classes).toEqual({
      equal: 7841,
      "exists false/true, file false/true": 105,
      "file false/ELOOP, dir false/ELOOP": 626,
      "file false/ERR_INVALID_ARG_VALUE, dir false/ERR_INVALID_ARG_VALUE": 1428,
    });
  });

  it.skipIf(process.getuid?.() === 0)(
    "existePy raises on a folder it may not traverse; existsSync says no",
    () => {
      const closed = path.join(T, "closed");
      mkdirSync(path.join(closed, "in"), { recursive: true });
      chmodSync(closed, 0);
      try {
        expect([
          attempt(() => String(referenceExists(path.join(closed, "in")))),
          existsSync(path.join(closed, "in")),
        ]).toEqual([{ ok: false, error: "EACCES" }, false]);
      } finally {
        chmodSync(closed, 0o700);
      }
    },
  );

  it("messageErreurPy against the message of the error: the same text only for a non-system error", () => {
    const classes = tally(treePaths(8), (p) => {
      try {
        readFileSync(p);
        return "read";
      } catch (e) {
        if (!(e instanceof Error)) throw e;
        return referenceErrorMessage(e, p) === e.message ? "same text" : "differs";
      }
    });
    expect(classes).toEqual({ differs: 8269, read: 246, "same text": 1485 });
    const failure = attempt(() => readFileSync(`${T}/absent`, "utf8"));
    let caught: unknown = null;
    try {
      readFileSync(`${T}/absent`);
    } catch (e) {
      caught = e;
    }
    expect([failure, referenceErrorMessage(caught, "ignored").replace(T, "{T}")]).toEqual([
      { ok: false, error: "ENOENT" },
      "[Errno 2] No such file or directory: '{T}/absent'",
    ]);
  });

  it("lireTextePy against readFileSync as UTF-8: differ by line ends and invalid bytes", () => {
    const g = generator(9);
    const BYTES = [0x61, 0x0d, 0x0a, 0xc3, 0xa9, 0xff, 0xe2, 0x82, 0xac, 0xef, 0xbb, 0xbf] as const;
    const file = path.join(T, "text");
    const classes = tally(
      Array.from({ length: CASES }, () =>
        Buffer.from(Array.from({ length: Math.floor(g.next() * 6) }, () => g.pick(BYTES))),
      ),
      (b) => {
        writeFileSync(file, b);
        const helper = attempt(() => referenceReadText(file));
        const native = readFileSync(file, "utf8");
        if (helper.ok)
          return helper.value === native ? "equal" : explained({ carriageReturn: b.includes(0x0d) });
        return explained({ invalidUtf8: native.includes("\ufffd") });
      },
    );
    expect(classes).toEqual({ carriageReturn: 261, equal: 2163, invalidUtf8: 7576 });
  });
});

describe("fnmatchPy against path.matchesGlob", () => {
  const TOKENS = [
    "*",
    "?",
    "a",
    "b",
    ".",
    "/",
    "-",
    "[ab]",
    "[!a]",
    "[a-c]",
    "[]a]",
    "[!]",
    "[",
    "]",
    "\\",
    "{a,b}",
    "**",
    "!",
    "é",
    "+(a)",
  ] as const;
  const CHARS = ["a", "b", "c", ".", "/", "-", "]", "[", "\\", "é", "{", "}", ",", "!", "\n"] as const;

  it("native globbing differs on many shapes, `*` across `/` among them", () => {
    const g = generator(10);
    const fill = (t: string): string => {
      if (t === "*" || t === "**")
        return Array.from({ length: Math.floor(g.next() * 3) }, () => g.pick(CHARS)).join("");
      if (t === "?") return g.pick(CHARS);
      if (t.startsWith("[") && t.length > 1) return g.pick(["a", "b", "c", "]", "!", "-", "z"]);
      return g.next() < 0.8 ? t : g.pick(CHARS);
    };
    const cases = Array.from({ length: CASES }, () => {
      const tokens = Array.from({ length: 1 + Math.floor(g.next() * 4) }, () => g.pick(TOKENS));
      const name = g.next() < 0.85 ? tokens.map(fill).join("") : tokens.map(() => g.pick(CHARS)).join("");
      return [name, tokens.join("")] as const;
    });
    const classes = tally(cases, ([name, pattern]) => {
      const helper = referenceWildcard(name, pattern);
      const native = path.matchesGlob(name, pattern);
      return helper === native ? `both ${helper}` : helper ? "helper only" : "native only";
    });
    expect(classes).toEqual({
      "both false": 5777,
      "both true": 2768,
      "helper only": 1419,
      "native only": 36,
    });
    expect(
      [
        ["release/a/b", "release/*"],
        [".env", "*"],
        ["{a,b}", "{a,b}"],
        ["a", "{a,b}"],
        ["a\\b", "a\\b"],
        ["ab", "[!a]b"],
        ["x/y", "x?y"],
      ].map(([n = "", p = ""]) => [referenceWildcard(n, p), path.matchesGlob(n, p)]),
    ).toEqual([
      [true, false],
      [true, false],
      [true, false],
      [false, true],
      [true, false],
      [false, false],
      [true, false],
    ]);
  });
});

describe("decoderUtf8 (strict, CPython message) against TextDecoder fatal", () => {
  it("the same text or the same refusal; only the error differs", () => {
    const g = generator(11);
    const BYTES = [
      0x00, 0x41, 0x7f, 0x80, 0xbf, 0xc0, 0xc2, 0xdf, 0xe0, 0xed, 0xef, 0xf0, 0xf4, 0xf5, 0xff, 0xa0, 0x9f,
      0x90, 0x8f, 0xbb,
    ] as const;
    const fatal = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    const cases = Array.from({ length: CASES }, () =>
      Buffer.from(Array.from({ length: Math.floor(g.next() * 7) }, () => g.pick(BYTES))),
    );
    const classes = tally(cases, (b) => {
      const helper = attempt(() => decoderUtf8(b));
      const native = attempt(() => fatal.decode(b));
      if (helper.ok && native.ok) return helper.value === native.value ? "same text" : "unexplained";
      if (!helper.ok && !native.ok) return `refused: ${helper.error} / ${native.error}`;
      return "unexplained";
    });
    expect(classes).toEqual({
      "refused: ErreurDecodage / ERR_ENCODING_INVALID_ENCODED_DATA": 8291,
      "same text": 1709,
    });
    expect(() => decoderUtf8(Buffer.from([0xff]))).toThrow(ErreurDecodage);
    expect(attempt(() => decoderUtf8(Buffer.from([0x61, 0xff])))).toEqual({
      ok: false,
      error: "ErreurDecodage",
    });
  });
});

describe("stMtimePy against Number(mtimeNs) / 1e9", () => {
  it("equal or one unit in the last place apart", () => {
    const g = generator(12);
    const cases = Array.from({ length: CASES }, () => {
      const sec = BigInt(Math.floor(g.next() * 4e9)) - (g.next() < 0.1 ? 2_000_000_000n : 0n);
      return sec * 1_000_000_000n + BigInt(Math.floor(g.next() * 1e9));
    });
    const classes = tally(cases, (ns) => {
      const helper = referenceMtime(ns);
      const native = Number(ns) / 1e9;
      if (helper === native) return "equal";
      return Math.abs(helper - native) <= 2 ** -21 ? "within 2^-21 s" : "unexplained";
    });
    expect(classes).toEqual({ equal: 7407, "within 2^-21 s": 2593 });
  });
});

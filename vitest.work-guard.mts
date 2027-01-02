// SPDX-License-Identifier: MIT
/** vitest.work-guard.mts — invariant 9: host code (apps/*\/src, packages/*\/src) never touches the content of a sandbox's /work (`<P>/work`), only the sandbox agent does; a test where it happens fails. */
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach } from "vitest";

const require = createRequire(import.meta.url);
const fs = require("node:fs") as Record<string, unknown> & {
  promises: Record<string, unknown>;
  constants: { O_DIRECTORY: number };
};
const originalReadlink = fs["readlinkSync"] as (p: string) => string;
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const THIS_FILE = fileURLToPath(import.meta.url);
/** Folders where the repository and the tests live: a `work` above them (CI runner) is not a sandbox. */
const ANCHORS = [ROOT, tmpdir()];

/** Descriptor-based primitives (no link followed): the access is charged to their caller. */
const PRIMITIVES: ReadonlySet<string> = new Set(["packages/security/src/confinement.ts"]);

/** Exceptions of the host: source → operations allowed, and why. */
export const EXCEPTIONS: Readonly<
  Record<string, { readonly ops: readonly string[]; readonly reason: string }>
> = {
  "packages/sandbox/src/work.ts": {
    ops: ["mkdir", "rename"],
    reason: "creates P/work and migrates the former flat layout, before any use of the container",
  },
  "packages/sandbox/src/container.ts": {
    ops: ["mkdir"],
    reason: "creates P/work before the container starts",
  },
  "packages/sandbox/src/closed.ts": {
    ops: ["realpath", "open-folder"],
    reason: "whether what the account's rules close still is: owner and rights, links not followed",
  },
  "packages/sandbox/src/occupation.ts": {
    ops: ["readdir"],
    reason: "disk use (du): names and metadata, links not followed",
  },
  "apps/toolhost/src/sandbox/console.ts": {
    ops: ["readdir"],
    reason: "last activity (stop of idle containers): mtime of the .bg logs, links not followed",
  },
  "packages/sandbox/src/suppression.ts": {
    ops: ["readdir", "open-folder", "unlink", "rmdir"],
    reason:
      "account deletion (console, tool host): /work emptied through descriptors (supprimerArbreSous), otherwise by the container's root",
  },
};

/** Operations on a path: name → positions of the path arguments. */
const OPERATIONS: Readonly<Record<string, readonly number[]>> = {
  open: [0],
  readFile: [0],
  writeFile: [0],
  appendFile: [0],
  readdir: [0],
  opendir: [0],
  rm: [0],
  rmdir: [0],
  cp: [0, 1],
  copyFile: [0, 1],
  rename: [0, 1],
  unlink: [0],
  chmod: [0],
  chown: [0],
  lchown: [0],
  mkdir: [0],
  symlink: [1],
  link: [0, 1],
  truncate: [0],
  utimes: [0],
  mkdtemp: [0],
  createReadStream: [0],
  createWriteStream: [0],
  openAsBlob: [0],
  realpath: [0],
  readlink: [0],
  watch: [0],
  watchFile: [0],
};

const violations: string[] = [];
/** Calls made by Node itself within an operation already noted (readFileSync → openSync). */
let depth = 0;

/** Real absolute path of an argument; `/proc/self/fd/N/…` brought back to the folder of the descriptor. */
function toPath(arg: unknown): string | null {
  let p: string;
  if (typeof arg === "string") p = path.resolve(arg);
  else if (arg instanceof URL && arg.protocol === "file:") p = fileURLToPath(arg);
  else if (Buffer.isBuffer(arg)) p = path.resolve(arg.toString());
  else return null;
  const m = /^\/proc\/self\/fd\/(\d+)(\/.*)?$/.exec(p);
  if (!m) return p;
  try {
    return path.join(originalReadlink(`/proc/self/fd/${m[1]}`), m[2] ?? "");
  } catch {
    return null;
  }
}

/** `<P>/work` that contains `file` (or is it), or `null`; a `work` above an anchor is not one. */
export function workRoot(file: string, anchors: readonly string[] = ANCHORS): string | null {
  for (let d = file; path.dirname(d) !== d; d = path.dirname(d))
    if (path.basename(d) === "work" && !anchors.some((a) => a.startsWith(d + path.sep))) return d;
  return null;
}

/** First caller outside this file, Node and the primitives: a production source (`apps|packages/<x>/src/…`) or `null`. */
function productionCaller(): string | null {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = Infinity;
  const stack = new Error().stack ?? "";
  Error.stackTraceLimit = limit;
  for (const line of stack.split("\n").slice(2)) {
    const m = /\(?(?:file:\/\/)?(\/[^():]+):\d+:\d+\)?$/.exec(line.trim());
    if (!m?.[1] || m[1].includes("/node_modules/") || m[1] === THIS_FILE) continue;
    const source = path.relative(ROOT, m[1]);
    if (PRIMITIVES.has(source)) continue;
    return /^(apps|packages)\/[^/]+\/src\//.test(source) ? source : null;
  }
  return null;
}

function note(name: string, args: readonly unknown[], positions: readonly number[]): void {
  const op =
    name === "open" && typeof args[1] === "number" && (args[1] & fs.constants.O_DIRECTORY) !== 0
      ? "open-folder"
      : name;
  for (const i of positions) {
    const file = toPath(args[i]);
    const work = file === null ? null : workRoot(file);
    if (work === null) continue;
    const source = productionCaller();
    if (source !== null && !EXCEPTIONS[source]?.ops.includes(op))
      violations.push(`${source}: ${op}(${file}) under ${work}`);
  }
}

function wrap(target: Record<string, unknown>, name: string, op: string, positions: readonly number[]): void {
  const original = target[name];
  if (typeof original !== "function") return;
  const guarded = (f: (...a: unknown[]) => unknown) =>
    function (this: unknown, ...args: unknown[]) {
      if (depth === 0) note(op, args, positions);
      depth++;
      try {
        return f.apply(this, args);
      } finally {
        depth--;
      }
    };
  const native = (original as { native?: unknown }).native;
  target[name] = Object.assign(
    guarded(original as (...a: unknown[]) => unknown),
    typeof native === "function" ? { native: guarded(native as (...a: unknown[]) => unknown) } : {},
  );
}

for (const [op, positions] of Object.entries(OPERATIONS)) {
  wrap(fs, op, op, positions);
  wrap(fs, `${op}Sync`, op, positions);
  wrap(fs.promises, op, op, positions);
}
syncBuiltinESMExports();

/** Accesses noted so far, and forgotten (the tests of the guard itself read them). */
export function takeViolations(): string[] {
  return violations.splice(0);
}

function failOnViolation(): void {
  const list = takeViolations();
  if (list.length > 0)
    throw new Error(
      `invariant 9: host code touched the content of a /work outside the agent:\n${list.join("\n")}`,
    );
}

afterEach(failOnViolation);
afterAll(failOnViolation);

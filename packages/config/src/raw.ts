// SPDX-License-Identifier: MIT
/** packages/config/src/raw.ts — raw config.json (location, tolerant read) and the paths of the application. */
import { readFileSync, statSync, writeSync } from "node:fs";

import {
  bestEffort,
  UnresolvablePathError,
  estDict,
  parseJsonNonFinite,
  realpathLenient,
  UTF8,
  isAbsent,
  isDecodeError,
} from "@elpis/common";
import type { Dict } from "@elpis/common";

export type { Dict };

export type Env = Readonly<Record<string, string | undefined>>;

/** System error (an OS-level failure), as opposed to a programming or decoding error. */
export function isSystemError(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  return e instanceof Error && typeof code === "string" && !code.startsWith("ERR_");
}

/** Writes the whole buffer (a `writeSync` may write less than asked). */
export function writeAll(fd: number, data: Buffer): void {
  let written = 0;
  while (written < data.length) written += writeSync(fd, data, written, data.length - written);
}

/** Failures a config read may legitimately hit: filesystem errors, undecodable or invalid files. */
export function isExpectedReadError(e: unknown): boolean {
  if (isDecodeError(e) || e instanceof UnresolvablePathError || e instanceof SyntaxError) return true;
  return isSystemError(e);
}

/** `fn()`, or `fallback` when it throws: an expected failure is traced at debug, an unexpected one is warned. */
export function withFallback<T>(
  label: string,
  fn: () => T,
  fallback: T,
  expected: (e: unknown) => boolean = isExpectedReadError,
): T {
  let done = false;
  const value = bestEffort(
    label,
    () => {
      const out = fn();
      done = true;
      return out;
    },
    expected,
  );
  return done ? (value as T) : fallback;
}

/** Empty: itself; absolute: as written without its empty and `.` segments (`..` kept, the file system applies it after links), the spelling the config vectors pin; relative: resolved physically under `racine`. */
export function resolveRel(p: string, root: string): string {
  if (!p) return p;
  if (!p.startsWith("/")) return realpathLenient(`${root}/${p}`);
  return `/${p
    .split("/")
    .filter((s) => s !== "" && s !== ".")
    .join("/")}`;
}

/** `fallback` when the file is missing, unreadable, not JSON or not an object; a refused stat or a link loop throws. */
export function readJsonFile(filePath: string, fallback: Dict = {}): Dict {
  if (statSync(filePath, { throwIfNoEntry: false }) === undefined) return fallback;
  return withFallback(
    "[config] read json file",
    () => {
      const data = parseJsonNonFinite(UTF8.strict.decode(readFileSync(filePath)));
      return estDict(data) ? data : fallback;
    },
    fallback,
    isAbsent,
  );
}

/** `APP_CONFIG_PATH` > `<racine>/config.json`, links followed. */
export function resolveConfigJsonPath(env: Env, root: string): string {
  return realpathLenient(env["APP_CONFIG_PATH"] || `${root}/config.json`);
}

/** Freezes an object and everything it holds (a shared view must not be modifiable). */
export function deepFreeze<T>(v: T): T {
  if (typeof v === "object" && v !== null && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const x of Object.values(v)) deepFreeze(x);
  }
  return v;
}

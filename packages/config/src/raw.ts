// SPDX-License-Identifier: MIT
/** packages/config/src/raw.ts — raw config.json (location, tolerant read) and the paths of the application. */
import { readFileSync, statSync, writeSync } from "node:fs";

import {
  bestEffort,
  UnresolvablePathError,
  estDict,
  isErrno,
  parseJsonNonFinite,
  realpathLenient,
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

/** Refusal of `STRICT_UTF8`: the bytes are not UTF-8. */
export function isDecodeError(e: unknown): boolean {
  return isErrno(e, "ERR_ENCODING_INVALID_ENCODED_DATA");
}

/** A missing file or folder: the normal "nothing there yet", traced at debug only. */
export function isAbsence(e: unknown): boolean {
  return isErrno(e, "ENOENT") || isErrno(e, "ENOTDIR");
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

/** Strict UTF-8 of the config files: an invalid byte throws (`isDecodeError`), a BOM is kept. */
export const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** `{}` when the file is missing, unreadable, not JSON or not an object; a refused stat or a link loop throws. */
export function readJsonFile(filePath: string): Dict {
  if (statSync(filePath, { throwIfNoEntry: false }) === undefined) return {};
  return withFallback(
    "[config] read json file",
    () => {
      const data = parseJsonNonFinite(STRICT_UTF8.decode(readFileSync(filePath)));
      return estDict(data) ? data : {};
    },
    {},
    isAbsence,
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

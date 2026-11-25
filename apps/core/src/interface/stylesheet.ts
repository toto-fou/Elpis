// SPDX-License-Identifier: MIT
/** apps/core/src/interface/stylesheet.ts — `css/style.css` served as one file: its `@import` parts expanded in memory, version = that of the parts. */
import { existsSync, readFileSync, statSync } from "node:fs";
import type { Stats } from "node:fs";
import { join } from "node:path";

import { compresser } from "./compression";
import type { Encodage } from "./compression";

/** Main stylesheet (relative to `frontend/`): an ordered list of `@import`s of parts in the same folder. */
export const MAIN_STYLESHEET = "css/style.css";

const IMPORT = /^@import "([a-z][a-z0-9-]*\.css)";$/gm;

/** Parts of the main stylesheet in cascade order; an `@import` of any other form is not a part. */
export function stylesheetParts(frontend: string): string[] {
  const path = join(frontend, MAIN_STYLESHEET);
  if (!existsSync(path)) return [];
  const text = readFileSync(path, "utf8");
  return [...text.matchAll(IMPORT)].map((m) => `css/${m[1] ?? ""}`);
}

/** True when the main stylesheet is a list of parts (otherwise it is an ordinary file, served as is). */
export function isSplitStylesheet(frontend: string): boolean {
  return stylesheetParts(frontend).length > 0;
}

/** Files the served content of `rel` depends on: the main stylesheet and its parts, else the file alone. */
export function servedSources(frontend: string, rel: string): string[] {
  return rel === MAIN_STYLESHEET ? [rel, ...stylesheetParts(frontend)] : [rel];
}

/** Date and size served for `rel`: the file's own, or for the main stylesheet the newest date and the summed sizes of its parts. */
export function servedStat(frontend: string, rel: string): Pick<Stats, "mtimeMs" | "size"> {
  let mtimeMs = 0;
  let size = 0;
  for (const f of servedSources(frontend, rel)) {
    const st = statSync(join(frontend, f));
    mtimeMs = Math.max(mtimeMs, st.mtimeMs);
    size += st.size;
  }
  return { mtimeMs, size };
}

interface Entry {
  key: string;
  body: Buffer;
  variants: Partial<Record<Encodage, Promise<Buffer>>>;
}

/** Body of the main stylesheet (the parts back to back, byte for byte) and its compressed variants, rebuilt when a part changes. */
export class SplitStylesheet {
  private entry: Entry | null = null;

  private readonly frontend: string;

  constructor(frontend: string) {
    this.frontend = frontend;
  }

  get(encoding: Encodage | null): { version: Pick<Stats, "mtimeMs" | "size">; body: Promise<Buffer> } {
    const version = servedStat(this.frontend, MAIN_STYLESHEET);
    const key = `${version.mtimeMs}:${version.size}`;
    if (this.entry?.key !== key) {
      const body = Buffer.concat(
        stylesheetParts(this.frontend).map((p) => readFileSync(join(this.frontend, p))),
      );
      this.entry = { key, body, variants: {} };
    }
    const e = this.entry;
    if (encoding === null) return { version, body: Promise.resolve(e.body) };
    return { version, body: (e.variants[encoding] ??= compresser(e.body, encoding, false)) };
  }
}

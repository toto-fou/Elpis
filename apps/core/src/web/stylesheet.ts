// SPDX-License-Identifier: MIT
/** apps/core/src/web/stylesheet.ts — `css/style.css` served as one file: its `@import` parts expanded in memory, versioned by a hash of the expanded bytes. */
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { join, sep } from "node:path";

import { compresser } from "./compression";
import type { Encodage } from "./compression";

/** Main stylesheet (relative to `apps/frontend/`): an ordered list of `@import`s of parts in the same folder. */
export const MAIN_STYLESHEET = "css/style.css";

/** One valid line of that list. */
export const IMPORT_LINE = /^@import "([a-z][a-z0-9-]*\.css)";$/;

/** Parts of the list in cascade order; anything but comments, blank lines and valid imports (CRLF included) throws. */
export function parseImports(text: string, file = MAIN_STYLESHEET): string[] {
  if (text.includes("\r")) throw new Error(`${file}: CR characters are not allowed in the import list`);
  const parts: string[] = [];
  for (const line of text.replace(/\/\*[\s\S]*?\*\//g, "").split("\n")) {
    if (line.trim() === "") continue;
    const m = IMPORT_LINE.exec(line);
    if (m === null)
      throw new Error(`${file}: only comments and \`@import "x.css";\` lines are allowed, found: ${line}`);
    parts.push(`css/${m[1] ?? ""}`);
  }
  if (parts.length === 0) throw new Error(`${file}: no @import found`);
  return parts;
}

export interface Snapshot {
  version: string;
  body: Buffer;
  sources: string[];
  key: string;
  variants: Partial<Record<Encodage, Promise<Buffer>>>;
}

/** Expanded main stylesheet of a `apps/frontend/` folder: rebuilt when a source changes, `version` = sha256 of the body (10 hex). */
export class ExpandedStylesheet {
  private snapshot: Snapshot | null = null;
  private readonly frontend: string;
  private readonly realRoot: string;

  constructor(frontend: string) {
    this.frontend = frontend;
    this.realRoot = realpathSync(frontend);
  }

  /** Per-file key (path, mtime, ctime, size): ctime survives copy tools that preserve mtime and size. */
  private keyOf(files: readonly string[]): string {
    return files
      .map((f) => {
        const st = statSync(join(this.frontend, f), { bigint: true });
        return `${f}:${st.mtimeNs}:${st.ctimeNs}:${st.size}`;
      })
      .join("|");
  }

  private read(file: string): Buffer {
    const absolute = join(this.frontend, file);
    if (!realpathSync(absolute).startsWith(this.realRoot + sep))
      throw new Error(`${file}: outside apps/frontend/`);
    return readFileSync(absolute);
  }

  /** Current snapshot; throws when the list is malformed or a part is missing. */
  current(): Snapshot {
    const listKey = this.keyOf([MAIN_STYLESHEET]);
    const known = this.snapshot;
    const parts =
      known?.key.startsWith(`${listKey}|`) === true
        ? known.sources.slice(1)
        : parseImports(this.read(MAIN_STYLESHEET).toString("utf8"));
    const sources = [MAIN_STYLESHEET, ...parts];
    const key = this.keyOf(sources);
    if (known?.key === key) return known;
    const body = Buffer.concat(parts.map((p) => this.read(p)));
    this.snapshot = {
      version: createHash("sha256").update(body).digest("hex").slice(0, 10),
      body,
      sources,
      key,
      variants: {},
    };
    return this.snapshot;
  }

  /** Compressed body of a snapshot, computed once; a failed compression is not kept. */
  variant(snap: Snapshot, encoding: Encodage): Promise<Buffer> {
    const pending = (snap.variants[encoding] ??= compresser(snap.body, encoding, false).catch(
      (e: unknown) => {
        delete snap.variants[encoding];
        throw e;
      },
    ));
    return pending;
  }
}

const SHARED = new Map<string, ExpandedStylesheet>();

/** The one `ExpandedStylesheet` of a `apps/frontend/` folder, shared by the static route and the pages. */
export function expandedStylesheet(frontend: string): ExpandedStylesheet {
  let shared = SHARED.get(frontend);
  if (shared === undefined) SHARED.set(frontend, (shared = new ExpandedStylesheet(frontend)));
  return shared;
}

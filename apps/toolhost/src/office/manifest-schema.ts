// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/manifest-schema.ts — the preview manifest kept in the cache (`manifest.json`), read part by part: a part that does not fit is left out with one throttled warning naming its key path, the rest of the manifest stays usable. */
import { z } from "zod";

import { estDict, readOne, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";

const count = z.number().int();
const identitySchema = z.object({ key: z.string(), rel: z.string() });
const pagesSchema = z.object({
  rev: count.nullish(),
  partial: z.boolean().nullish(),
  truncated: z.boolean().nullish(),
});
const sheetSchema = z.object({ rows: count, cols: count, chunks: count, complete: z.boolean() });
const sourceSchema = z.object({ member: z.string(), date1904: z.boolean(), no_dim: z.boolean() });

/** Where one sheet of a workbook lives in the archive. */
export type SheetSource = z.infer<typeof sourceSchema>;

/** A sheet of the grid: `raw` is the object of the manifest (the one a writer updates), the other fields are what the readers decide on. */
export interface SheetEntry {
  readonly raw: Dict;
  readonly rows: number;
  readonly cols: number;
  readonly chunks: number;
  readonly complete: boolean;
}

export interface Manifest {
  /** The object as it was read: the one a writer updates and writes back. */
  readonly raw: Dict;
  readonly key: string;
  readonly rel: string;
  /** The page block: `raw` is forwarded to the front as written. */
  readonly pages: {
    readonly raw: Dict;
    readonly rev: number;
    readonly partial: boolean;
    readonly truncated: boolean;
  } | null;
  /** The grid's sheets, one slot per sheet of the manifest (`null`: unreadable); `null` itself: no grid. */
  readonly sheets: readonly (SheetEntry | null)[] | null;
  /** Where each sheet of the grid is read from, one slot per sheet (`null`: unreadable). */
  readonly sources: readonly (SheetSource | null)[];
}

/** A block that is absent, null or an empty object is not there. */
function present(block: unknown): boolean {
  return block !== undefined && block !== null && !(estDict(block) && Object.keys(block).length === 0);
}

/** One label per part left out, so the throttle keys on the part and never on an index. */
const LEFT_OUT = {
  identity: "[office] preview manifest: identity left out",
  pages: "[office] preview manifest: pages left out",
  grid: "[office] preview manifest: grid left out",
  sheet: "[office] preview manifest: grid sheet left out",
  sources: "[office] preview manifest: grid_src left out",
  source: "[office] preview manifest: grid_src entry left out",
} as const;

/** A part of another shape than its schema reads (not a plain object, not a list). */
function skipped(label: string): void {
  warnThrottled(label, new Error("(value)"));
}

/** What the readers need of a manifest, or `null` when it does not say which document it is. The input is never changed; `raw` is that same object. */
export function parseManifest(raw: Dict): Manifest | null {
  const identity = readOne(identitySchema, raw, LEFT_OUT.identity);
  if (identity === null) return null;
  let pages: Manifest["pages"] = null;
  const rawPages = raw["pages"];
  if (present(rawPages)) {
    const r = readOne(pagesSchema, rawPages, LEFT_OUT.pages);
    if (r !== null && estDict(rawPages))
      pages = {
        raw: rawPages,
        rev: r.rev ?? 0,
        partial: r.partial === true,
        truncated: r.truncated === true,
      };
    else if (r !== null) skipped(LEFT_OUT.pages);
  }
  let sheets: Manifest["sheets"] = null;
  const rawGrid = raw["grid"];
  if (present(rawGrid)) {
    const list = estDict(rawGrid) ? rawGrid["sheets"] : undefined;
    if (Array.isArray(list)) sheets = list.map((item: unknown) => sheetEntry(item));
    else skipped(LEFT_OUT.grid);
  }
  const rawSources = raw["grid_src"];
  const sources: (SheetSource | null)[] = [];
  if (Array.isArray(rawSources)) {
    const entries: readonly unknown[] = rawSources;
    for (const item of entries) sources.push(readOne(sourceSchema, item, LEFT_OUT.source));
  } else if (rawSources !== undefined && rawSources !== null) skipped(LEFT_OUT.sources);
  return { raw, key: identity.key, rel: identity.rel, pages, sheets, sources };
}

function sheetEntry(item: unknown): SheetEntry | null {
  const r = readOne(sheetSchema, item, LEFT_OUT.sheet);
  if (r !== null && estDict(item)) return { raw: item, ...r };
  if (r !== null) skipped(LEFT_OUT.sheet);
  return null;
}

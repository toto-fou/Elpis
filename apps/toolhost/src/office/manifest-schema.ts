// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/manifest-schema.ts — the preview manifest kept in the cache (`manifest.json`), read part by part: a part that does not fit is left out with one throttled warning naming its key path, the rest of the manifest stays usable. */
import { z } from "zod";

import { estDict, warnThrottled } from "@elpis/common";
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

function skipped(part: string, issue: z.core.$ZodIssue | undefined): void {
  warnThrottled(`[office] preview manifest: ${part} left out`, new Error(issue?.path.join(".") || "(value)"));
}

/** What the readers need of a manifest, or `null` when it does not say which document it is. The input is never changed; `raw` is that same object. */
export function parseManifest(raw: Dict): Manifest | null {
  const identity = identitySchema.safeParse(raw);
  if (!identity.success) {
    skipped("identity", identity.error.issues[0]);
    return null;
  }
  let pages: Manifest["pages"] = null;
  const rawPages = raw["pages"];
  if (present(rawPages)) {
    const r = pagesSchema.safeParse(rawPages);
    if (r.success && estDict(rawPages))
      pages = {
        raw: rawPages,
        rev: r.data.rev ?? 0,
        partial: r.data.partial === true,
        truncated: r.data.truncated === true,
      };
    else skipped("pages", r.success ? undefined : r.error.issues[0]);
  }
  let sheets: Manifest["sheets"] = null;
  const rawGrid = raw["grid"];
  if (present(rawGrid)) {
    const list = estDict(rawGrid) ? rawGrid["sheets"] : undefined;
    if (Array.isArray(list)) sheets = list.map((item: unknown, i) => sheetEntry(item, i));
    else skipped("grid", undefined);
  }
  const rawSources = raw["grid_src"];
  const sources: (SheetSource | null)[] = [];
  if (Array.isArray(rawSources))
    for (const [i, item] of rawSources.entries()) {
      const r = sourceSchema.safeParse(item);
      if (r.success) sources.push(r.data);
      else {
        skipped(`grid_src.${i}`, r.error.issues[0]);
        sources.push(null);
      }
    }
  else if (rawSources !== undefined && rawSources !== null) skipped("grid_src", undefined);
  return { raw, key: identity.data.key, rel: identity.data.rel, pages, sheets, sources };
}

function sheetEntry(item: unknown, index: number): SheetEntry | null {
  const r = sheetSchema.safeParse(item);
  if (r.success && estDict(item)) return { raw: item, ...r.data };
  skipped(`grid.sheets.${index}`, r.success ? undefined : r.error.issues[0]);
  return null;
}

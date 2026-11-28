// SPDX-License-Identifier: MIT
/** packages/common/src/read-items.ts — a list read item by item and a single value read with a schema: what does not read is left out with one throttled warning naming where and the issue paths, never a value. */
import { warnThrottled } from "./errors";
import type { Journal } from "./journal";

interface Issue {
  readonly path: readonly PropertyKey[];
}

/** The part of a Zod schema the readers use: `safeParse` and the paths of its issues. */
interface ItemSchema<T> {
  safeParse(
    value: unknown,
  ):
    | { readonly success: true; readonly data: T }
    | { readonly success: false; readonly error: { readonly issues: readonly Issue[] } };
}

const MAX_PATHS = 5;

/** Dotted paths of the issues, each once, `(root)` for the value itself; the first five, then how many more. */
function issuePaths(issues: readonly Issue[]): string {
  const paths = [...new Set(issues.map((i) => i.path.map(String).join(".") || "(root)"))];
  const more = paths.length > MAX_PATHS ? `, +${paths.length - MAX_PATHS} more` : "";
  return `${paths.slice(0, MAX_PATHS).join(", ")}${more}`;
}

/** The items `schema` reads, in order; each other one is left out with one throttled warning labelled `where` (to `logger`, the best-effort journal by default) that names its position and issue paths. */
export function readEach<T>(
  schema: ItemSchema<T>,
  items: Iterable<unknown> & object,
  where: string,
  logger?: Pick<Journal, "warn">,
): T[] {
  const out: T[] = [];
  let position = 0;
  for (const item of items) {
    const r = schema.safeParse(item);
    if (r.success) out.push(r.data);
    else
      warnThrottled(
        where,
        new Error(`item ${position} skipped, unreadable at ${issuePaths(r.error.issues)}`),
        logger,
      );
    position++;
  }
  return out;
}

/** `value` as `schema` reads it, or `null` with one throttled warning labelled `where` (to `logger`, the best-effort journal by default) that names the issue paths (a schema whose output may be `null` cannot tell the two apart). */
export function readOne<T>(
  schema: ItemSchema<T>,
  value: unknown,
  where: string,
  logger?: Pick<Journal, "warn">,
): T | null {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  warnThrottled(where, new Error(`skipped, unreadable at ${issuePaths(r.error.issues)}`), logger);
  return null;
}

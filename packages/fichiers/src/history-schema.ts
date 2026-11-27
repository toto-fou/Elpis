// SPDX-License-Identifier: MIT
/** packages/fichiers/src/history-schema.ts — what a session's `index.json` and `session.json` may hold, read for MEANING from the plain JSON decode (timestamps are finite numbers, sizes safe integers); the raw lossless decode stays the only thing written or forwarded. */
import { z } from "zod";

const timestamp = z.number().finite();

const snapshotShape = {
  exists: z.boolean(),
  sha: z.string().nullable(),
  /** `-1` marks a content that was not kept (too big or unknown). */
  size: z.number().int().min(-1),
  unknown: z.boolean().optional(),
  too_big: z.boolean().optional(),
};
const snapshotSchema = z.object(snapshotShape);
const versionSchema = z.object({
  ...snapshotShape,
  ts: timestamp.nullish(),
  source: z.string().nullish(),
});
const entrySchema = z.object({
  original: snapshotSchema,
  versions: z.array(versionSchema),
  created: timestamp.nullish(),
  moved_from: z.string().optional(),
});
export type HistoryEntry = z.infer<typeof entrySchema>;

export interface HistoryIndexView {
  /** The entries that parse, by path. */
  readonly entries: ReadonlyMap<string, HistoryEntry>;
  /** The paths that do not, with the path of the first problem inside the entry (never a value). */
  readonly unreadable: readonly { readonly path: string; readonly at: string }[];
}

/** An `index.json` decoded as plain JSON, entry by entry: one that does not parse is listed, the others are served. `null` when the index is not an object. */
export function parseHistoryIndex(plain: unknown): HistoryIndexView | null {
  if (plain === null || typeof plain !== "object" || Array.isArray(plain)) return null;
  const entries = new Map<string, HistoryEntry>();
  const unreadable: { path: string; at: string }[] = [];
  for (const [path, value] of Object.entries(plain)) {
    const r = entrySchema.safeParse(value);
    if (r.success) entries.set(path, r.data);
    else unreadable.push({ path, at: r.error.issues[0]?.path.join(".") ?? "" });
  }
  return { entries, unreadable };
}

/** Folder name of a session (`nouvelIdSession`): it becomes a path segment, so nothing else is accepted. */
const sessionId = z.string().regex(/^\d{8}-\d{6}-[0-9a-f]{6}$/u);
const sessionMetaSchema = z.object({ id: sessionId, started: timestamp.nullish() });

export interface SessionMetaView {
  readonly id: string | null;
  /** `started` parses (absent or null count): the raw value may be forwarded. */
  readonly startedValid: boolean;
  /** Keys that do not parse (never their values). */
  readonly badKeys: readonly string[];
}

/** `session.json` decoded as plain JSON: each key is read on its own, so a bad `started` never loses the `id`. */
export function parseSessionMeta(plain: unknown): SessionMetaView {
  if (plain === null || typeof plain !== "object" || Array.isArray(plain))
    return { id: null, startedValid: false, badKeys: ["(file)"] };
  const idOk = sessionMetaSchema.shape.id.safeParse(Reflect.get(plain, "id"));
  const startedOk = sessionMetaSchema.shape.started.safeParse(Reflect.get(plain, "started"));
  const badKeys = [...(idOk.success ? [] : ["id"]), ...(startedOk.success ? [] : ["started"])];
  return { id: idOk.success ? idOk.data : null, startedValid: startedOk.success, badKeys };
}

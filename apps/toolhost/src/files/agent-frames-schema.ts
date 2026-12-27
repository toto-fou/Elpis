// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/agent-frames-schema.ts — one schema per frame the sandbox agent (`services/sandbox-agent/server.py`) sends back; each is parsed once, where the response is decoded (`parseFrame` in agent.ts). */
import { z } from "zod";

/** An integer taken from `stat` that can pass 2^53 (`mtime_ns`), written by the agent as decimal text (`str(int)`), so no JSON reader rounds it: canonical digits, kept as text, 40 characters at most (64-bit values have 20 digits at most). */
const decimal = z
  .string()
  .max(40)
  .regex(/^(?:0|-?[1-9][0-9]*)$/u);
/** Same, never negative (`size`, `ino`, the `bytes` total of `du`). */
const unsignedDecimal = z
  .string()
  .max(40)
  .regex(/^(?:0|[1-9][0-9]*)$/u);

/** A JSON number the agent counts itself (entries, bytes bounded by the request, device numbers): a safe integer, never negative. */
const count = z.number().int().nonnegative();
const path = z.string();
const specialKind = z.enum(["fifo", "socket", "char_device", "block_device"]);

/** `{"error", "message"}`: a refusal of the agent in the middle of a stream or of an archive. */
export const errorFrameSchema = z.object({ error: z.string(), message: z.string() });
export type ErrorFrame = z.infer<typeof errorFrameSchema>;

/** `GET /v1/hello`: only the version is read. A handshake must read the hello of any agent version (an older one is relaunched), so nothing else is required. */
export const helloSchema = z.object({ version: z.string() });

// ── stat ───────────────────────────────────────────────────────────────

const statPresent = z.object({
  path,
  kind: z.enum(["file", "dir", "other"]),
  link: z.boolean(),
  size: unsignedDecimal,
  mtime_ns: decimal,
  mode: z.number().int(),
  ino: unsignedDecimal,
  dev: count,
  target: z.string().optional(),
  special: specialKind.optional(),
  sha256: z.string().optional(),
});
/** One entry of `POST /v1/stat`: present (`kind` file, dir or other), `missing`, `error`, or a link that is broken or points outside /work. */
export const statEntrySchema = z.discriminatedUnion("kind", [
  statPresent,
  z.object({ path, kind: z.literal("missing") }),
  z.object({ path, kind: z.literal("error"), error: z.string(), message: z.string() }),
  z.object({
    path,
    kind: z.literal("link"),
    link: z.literal(true),
    target: z.string(),
    outside: z.boolean().optional(),
  }),
]);
export type StatEntry = z.infer<typeof statEntrySchema>;
export const statReplySchema = z.object({ entries: z.array(statEntrySchema) });

/** `GET /v1/ports`: TCP servers listening in the container. */
export const portsReplySchema = z.object({
  ports: z.array(z.object({ port: z.int().min(1).max(65535), name: z.string().max(60) })).max(1000),
});

/** Header `X-Elpis-Stat` of every successful `GET /v1/read` (one code path in the agent). */
export const readStatSchema = z.object({
  size: unsignedDecimal,
  mtime_ns: decimal,
  ino: unsignedDecimal,
  dev: count,
  mode: z.number().int(),
});
export type ReadStat = z.infer<typeof readStatSchema>;

// ── list ───────────────────────────────────────────────────────────────

export const listEntrySchema = z.object({
  path,
  kind: z.enum(["file", "dir", "link", "other"]),
  size: unsignedDecimal,
  mtime_ns: decimal,
  mode: z.number().int(),
  special: specialKind.optional(),
});
export type ListEntry = z.infer<typeof listEntrySchema>;
export const listDoneSchema = z.object({
  done: z.literal(true),
  truncated: z.boolean(),
  errors: count,
  undecodable: count,
  count,
});

// ── tree ───────────────────────────────────────────────────────────────

/** One folder of the editor's tree: its entries one level down (`[name, kind]`), or a path that is no longer a folder. */
export const treeFolderSchema = z.union([
  z.object({
    dir: path,
    mtime_ns: decimal,
    entries: z.array(z.tuple([z.string().regex(/^[^/]+$/u), z.enum(["file", "dir", "other"])])),
    truncated: z.boolean(),
  }),
  z.object({ gone: path }),
]);
export type TreeFolder = z.infer<typeof treeFolderSchema>;
export const treeDoneSchema = z.object({ done: z.literal(true) });

// ── grep ───────────────────────────────────────────────────────────────

export const grepDoneSchema = z.object({
  done: z.literal(true),
  hits_truncated: z.boolean(),
  skipped_large: count,
  skipped_binary: count,
  timed_out: z.boolean().optional(),
});
export type GrepSummary = z.infer<typeof grepDoneSchema>;
const grepHit = z.object({
  file: z.string(),
  line: count,
  col: count,
  text: z.string(),
  match_start: count.optional(),
  match_end: count.optional(),
});
export type GrepHit = z.infer<typeof grepHit>;
const grepFileOnly = z.object({ file: z.string() });
export type GrepFileHit = z.infer<typeof grepFileOnly>;
const grepStarted = z.object({ started: z.literal(true) });
/** A line of `POST /v1/grep` that is neither a refusal nor the end: the `{"started"}` opener, or a hit. */
export const grepItemSchema = z.union([grepHit, grepStarted]);
/** The same with `files_only`: a hit is the file name alone (the request decides, so a full hit is never read as a name). */
export const grepFilesItemSchema = z.union([grepFileOnly, grepStarted]);

// ── readmany ───────────────────────────────────────────────────────────

export const readManyDoneSchema = z.object({ done: z.literal(true) });
/** A line of `POST /v1/readmany` that is neither a refusal nor the end: opener, a file's content (`b64`) or the code why it was skipped. */
export const readManyItemSchema = z.union([
  z.object({ started: z.literal(true) }),
  z.object({ path, b64: z.string() }),
  z.object({ path, skip: z.string() }),
]);

// ── write, append, fsop, extract ───────────────────────────────────────

export const writeResultSchema = z.object({
  size: unsignedDecimal,
  sha256: z.string(),
  mtime_ns: decimal,
  created: z.boolean(),
  written: count,
});
export type WriteResult = z.infer<typeof writeResultSchema>;
export const appendResultSchema = z.object({ size: unsignedDecimal });
export type AppendResult = z.infer<typeof appendResultSchema>;

/** `POST /v1/fsop` for mkdir, remove, rename, copy, chmod and du: `ok` plus the counters of the operation. */
export const fsopResultSchema = z.object({
  ok: z.literal(true),
  removed: count.optional(),
  bytes: unsignedDecimal.optional(),
  entries: count.optional(),
  complete: z.boolean().optional(),
});
export type FsopResult = z.infer<typeof fsopResultSchema>;
/** `fsop clear`: how many entries were removed and how many resisted. */
export const clearResultSchema = z.object({ ok: z.literal(true), removed: count, failed: count });
export type ClearResult = z.infer<typeof clearResultSchema>;

export const extractResultSchema = z.object({
  files: count,
  dirs: count,
  bytes: count,
  omitted: count,
  conflicts: count,
  conflict_paths: z.array(z.string()),
});
export type ExtractResult = z.infer<typeof extractResultSchema>;

// ── changes ────────────────────────────────────────────────────────────

export const changesBeginSchema = z.object({ id: z.string(), complete: z.boolean(), files: count });
export type ChangesBegin = z.infer<typeof changesBeginSchema>;
export const changesDoneSchema = z.object({ done: z.literal(true), total: count, complete: z.boolean() });
export type ChangesSummary = z.infer<typeof changesDoneSchema>;
const contentState = z.union([
  z.object({ b64: z.string() }),
  z.object({ state: z.enum(["absent", "unknown", "too_big"]) }),
]);
const otherState = z.union([
  z.object({ state: z.literal("absent") }),
  z.object({ kind: z.string(), target: z.string().optional() }),
]);
const changeKind = z.enum(["created", "modified", "deleted"]);
const changedContent = z.object({ path, change: changeKind, before: contentState, after: contentState });
const changedOther = z.object({
  path,
  change: changeKind,
  kind: z.string(),
  before: otherState,
  after: otherState,
});
export const changedFileSchema = z.union([changedOther, changedContent]);
export type ChangedFile = z.infer<typeof changedFileSchema>;

// ── git ────────────────────────────────────────────────────────────────

export const gitResultSchema = z.object({
  returncode: z.number().int(),
  timed_out: z.boolean(),
  truncated: z.boolean(),
  stdout: z.string(),
  stderr: z.string(),
  duration_ms: count,
});

// ── archive ────────────────────────────────────────────────────────────

export const archiveStartSchema = z.object({
  start: z.literal(true),
  files: count,
  dirs: count,
  bytes: count,
  truncated: z.boolean(),
});
export type ArchiveStart = z.infer<typeof archiveStartSchema>;
export const archiveDoneSchema = z.object({
  done: z.literal(true),
  files: count,
  dirs: count,
  bytes: count,
  truncated: z.boolean(),
  omitted: count,
  skipped: z.array(z.object({ path: z.string(), error: z.string() })),
});
export type ArchiveDone = z.infer<typeof archiveDoneSchema>;
const archiveEntry = z.object({
  entry: z.string(),
  kind: z.enum(["file", "dir"]),
  size: unsignedDecimal,
  mtime_ns: decimal,
  mode: z.number().int(),
});
export type ArchiveEntry = z.infer<typeof archiveEntry>;
const archiveProgress = z.object({
  progress: z.literal(true),
  files: count,
  dirs: count,
  bytes: count,
  current: z.string(),
});
const archiveIncomplete = z.object({ incomplete: z.string(), code: z.string(), bytes: count });
export type ArchiveNote = z.infer<typeof archiveProgress> | z.infer<typeof archiveIncomplete>;
/** A JSON frame after the start of an archive that is neither a refusal nor the end: entry (raw format), progress, or a file cut short. */
export const archiveItemSchema = z.union([archiveEntry, archiveProgress, archiveIncomplete]);

// ── jobs ───────────────────────────────────────────────────────────────

const jobId = z.string().regex(/^j-[0-9a-f]{8}$/u);
const nullableInt = z.number().int().nullable();
const nullableText = z.string().nullable();

export const jobStartedSchema = z.object({
  id: jobId,
  pid: z.number().int(),
  state: z.string(),
  log: z.string(),
  started_at: z.number(),
  wake_on: z.array(z.string()),
});
export type JobStarted = z.infer<typeof jobStartedSchema>;
export const jobKilledSchema = z.object({
  id: jobId,
  killed_pids: z.array(z.number().int()),
  state: z.string(),
  exit_code: nullableInt,
  signal: nullableText,
});
export type JobKilled = z.infer<typeof jobKilledSchema>;
/** A job card of `/v1/jobs/status` and `/v1/jobs/list`. */
export const jobCardSchema = z.object({
  id: jobId,
  state: z.string(),
  pid: z.number().int(),
  alive: z.boolean(),
  runtime_s: z.number(),
  log_bytes: count,
  log_lines: count,
  last_line: z.string(),
  wake_on: z.array(z.string()),
  fired: z.array(z.string()),
  exit_code: nullableInt,
  signal: nullableText,
  started_at: z.number(),
  ended_at: z.number().nullable(),
  disarmed: z.array(z.object({ spec: z.string(), reason: z.string() })),
});
export type JobCard = z.infer<typeof jobCardSchema>;
/** The cards come from `.bg/job-*.json`, which code in the sandbox can rewrite: the list is read first, each card on its own. */
export const jobsReplySchema = z.object({ jobs: z.array(z.unknown()) });

/** A job event of `/v1/jobs/watch`, read back from `.bg/jobs-events.ndjson` (rewritable from the sandbox, possibly written by an older agent), so each event is read on its own. `seq`, `job_id`, `trigger`, `state` and `still_running` are read here; the other listed keys are only passed on; keys not listed are dropped. */
export const jobEventSchema = z.object({
  seq: z.number().int().positive(),
  job_id: jobId,
  trigger: z.string(),
  state: z.string(),
  still_running: z.boolean(),
  ts: z.unknown().optional(),
  spec: z.unknown().optional(),
  exit_code: z.unknown().optional(),
  signal: z.unknown().optional(),
  duration_s: z.unknown().optional(),
  line: z.unknown().optional(),
  context: z.unknown().optional(),
  tail: z.unknown().optional(),
  log_lines: z.unknown().optional(),
  log_bytes: z.unknown().optional(),
  by: z.unknown().optional(),
  chain_depth: z.unknown().optional(),
});
export type JobEvent = z.infer<typeof jobEventSchema>;
export const watchDoneSchema = z.object({
  done: z.literal(true),
  last_seq: count,
  running: count,
  reset: z.boolean(),
});

// ── refusals ───────────────────────────────────────────────────────────

/** Extras of a refusal, as `Refus(..., **extra)` of the agent sends them: `limit` (extract), `state` (job kill), `version` (shutdown), `max`, `max_files`, `max_bytes` (bounds), and for a precondition refusal the current `sha256`, `mtime_ns` or `stat` of the file. */
export const refusalExtrasSchema = z.object({
  limit: z.string().optional(),
  state: z.string().optional(),
  version: z.string().optional(),
  max: count.optional(),
  max_files: count.optional(),
  max_bytes: count.optional(),
  sha256: z.string().optional(),
  mtime_ns: decimal.optional(),
  stat: readStatSchema.optional(),
});
export type RefusalExtras = z.infer<typeof refusalExtrasSchema>;
/** Body of a status ≥ 400 answer; a field that does not fit is dropped on its own (see `parseRefusal`), the code survives. */
export const refusalSchema = refusalExtrasSchema.extend({
  error: z.string().optional(),
  message: z.string().optional(),
});

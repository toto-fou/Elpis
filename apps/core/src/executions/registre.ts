// SPDX-License-Identifier: MIT
/** apps/core/src/executions/registre.ts — runs (table `runs`): a row per chat turn, routine, sub-agent, compaction or "Images" turn, the current scope and its metrics. */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";

import {
  bestEffort,
  estErreurAnnulation,
  parseStoredJson,
  pauseSeconds,
  readOne,
  safeSlice,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { schemaLigneExecution } from "@elpis/contracts";
import type { Executeur, Valeur } from "@elpis/db";

import { journal } from "../journal";
import { timingsSchema } from "./run-schema";

const log = journal("uvicorn.error");

export const KINDS = ["chat", "routine", "subagent", "compaction", "image"] as const;
/** Usage sources (`usage_events.source`) of the owner of each kind; an "Images" turn sets its outcome itself. */
const SOURCES: Readonly<Record<string, readonly string[]>> = {
  chat: ["chat"],
  routine: ["routine", "webhook"],
  subagent: ["subagent"],
  compaction: ["compression"],
  image: [],
};
const FICHIERS_MAX = 10000;
const TEXTE_MAX = 191;
/** A "running" run older than this is taken as lost by the maintenance. */
const RUNNING_STALE_S = 24 * 3600;
/** The columns a run is read with: those of its REST row. */
const RUN_COLUMNS = Object.keys(schemaLigneExecution.shape).join(", ");

let horloge: () => number = () => Date.now() / 1000;
let base: Executeur | null = null;
let dormir: (s: number, signal: AbortSignal) => Promise<void> = pauseSeconds;

/** Database the rows are written to (`null`: no write, measures in memory only). */
export function installerBaseExecutions(x: Executeur | null): void {
  base = x;
}

/** Tests: logical clock and wait of the retries. */
export function reglerExecutionsPourTests(o: {
  horloge?: (() => number) | null;
  dormir?: ((s: number, signal: AbortSignal) => Promise<void>) | null;
}): void {
  if (o.horloge !== undefined) horloge = o.horloge ?? (() => Date.now() / 1000);
  if (o.dormir !== undefined && o.dormir !== null) dormir = o.dormir;
}

function newRunId(kind: string): string {
  return `${kind}-${randomBytes(8).toString("hex")}`;
}

/** A count to add: whole and never negative; a value that is not finite adds nothing. */
function counter(n: number): number {
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
}

export class Execution {
  readonly id: string;
  readonly kind: string;
  readonly user_id: number | null;
  readonly chat_id: string;
  readonly routine_id: number | null;
  readonly parent_id: string;
  readonly model: string;
  /** Engine actually reached: a routine run sets it at its end. */
  engine: string;
  readonly started_at: number = horloge();
  ended_at: number | null = null;
  status = "running";
  error_kind = "";
  input_tokens = 0;
  output_tokens = 0;
  cache_read_tokens = 0;
  cache_creation_tokens = 0;
  thinking_tokens = 0;
  tool_tokens = 0;
  llm_calls = 0;
  prefill_ms = 0;
  decode_ms = 0;
  tool_calls = 0;
  tool_errors = 0;
  readonly tool_families = new Map<string, number>();
  private readonly fichiers = new Set<string>();
  private statutLlm = "";
  private ecritures: Promise<void> = Promise.resolve();

  constructor(champs: {
    id: string;
    kind: string;
    user_id?: number | null;
    chat_id?: string;
    routine_id?: number | null;
    parent_id?: string;
    model?: string;
    engine?: string;
  }) {
    this.id = champs.id;
    this.kind = champs.kind;
    this.user_id = champs.user_id ?? null;
    this.chat_id = champs.chat_id ?? "";
    this.routine_id = champs.routine_id ?? null;
    this.parent_id = champs.parent_id ?? "";
    this.model = champs.model ?? "";
    this.engine = champs.engine ?? "";
  }

  addUsage(o: {
    source: string;
    status: string;
    input_tokens?: number;
    output_tokens?: number;
    cache_read_tokens?: number;
    cache_creation_tokens?: number;
    thinking_tokens?: number;
    tool_tokens?: number;
    error_kind?: string;
  }): void {
    this.input_tokens += counter(o.input_tokens ?? 0);
    this.output_tokens += counter(o.output_tokens ?? 0);
    this.cache_read_tokens += counter(o.cache_read_tokens ?? 0);
    this.cache_creation_tokens += counter(o.cache_creation_tokens ?? 0);
    this.thinking_tokens += counter(o.thinking_tokens ?? 0);
    this.tool_tokens += counter(o.tool_tokens ?? 0);
    if ((SOURCES[this.kind] ?? []).includes(o.source)) {
      this.statutLlm = (o.status || "ok").trim() || "ok";
      if (o.error_kind) this.error_kind = safeSlice(o.error_kind, 0, 120);
    }
  }

  /** A completed LLM call: the engine's `timings` (`prompt_ms`, `predicted_ms`) when it sends them; a report that does not read counts the call and no duration. */
  addLlmCall(timings: unknown): void {
    this.llm_calls += 1;
    if (timings === null || timings === undefined) return;
    const t = readOne(timingsSchema, timings, "[executions] engine timings");
    if (t === null) return;
    this.prefill_ms += counter(t.prompt_ms ?? 0);
    this.decode_ms += counter(t.predicted_ms ?? 0);
  }

  addToolCall(category: string, status: string): void {
    this.tool_calls += 1;
    const cat = safeSlice(category || "other", 0, 64);
    this.tool_families.set(cat, (this.tool_families.get(cat) ?? 0) + 1);
    if (status !== "success") this.tool_errors += 1;
  }

  /** Modified files (`files` of a `tool_result`): distinct paths. */
  addFiles(files: Iterable<unknown> | null | undefined): void {
    for (const f of files ?? []) {
      const p = f !== null && typeof f === "object" && !Array.isArray(f) ? (f as Dict)["path"] : f;
      if (typeof p === "string" && p && this.fichiers.size < FICHIERS_MAX) this.fichiers.add(p);
    }
  }

  /** Sets the outcome (the first one wins): the one given, else that of the last LLM turn of the owner's source, else `ok`. */
  finish(status?: string | null, errorKind = ""): void {
    if (this.status !== "running") return;
    this.status = status || this.statutLlm || "ok";
    if (errorKind) this.error_kind = safeSlice(errorKind, 0, 120);
    this.ended_at = horloge();
  }

  get filesChanged(): number {
    return this.fichiers.size;
  }

  row(): Record<string, Valeur> {
    const familles = Object.fromEntries(
      [...this.tool_families].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    return {
      id: this.id,
      kind: this.kind,
      user_id: this.user_id,
      chat_id: safeSlice(this.chat_id, 0, TEXTE_MAX),
      routine_id: this.routine_id,
      parent_id: safeSlice(this.parent_id, 0, TEXTE_MAX),
      model: this.model,
      engine: this.engine,
      started_at: this.started_at,
      ended_at: this.ended_at,
      status: safeSlice(this.status, 0, TEXTE_MAX),
      error_kind: this.error_kind,
      input_tokens: this.input_tokens,
      output_tokens: this.output_tokens,
      cache_read_tokens: this.cache_read_tokens,
      cache_creation_tokens: this.cache_creation_tokens,
      thinking_tokens: this.output_tokens
        ? Math.min(this.thinking_tokens, this.output_tokens)
        : this.thinking_tokens,
      tool_tokens: Math.min(this.tool_tokens, this.input_tokens),
      llm_calls: this.llm_calls,
      prefill_ms: this.prefill_ms,
      decode_ms: this.decode_ms,
      tool_calls: this.tool_calls,
      tool_errors: this.tool_errors,
      tool_families: JSON.stringify(familles),
      files_changed: this.fichiers.size,
    };
  }

  /** Row written without waiting for it, in call order; the final one is retried (database busy). */
  ecrire(finale = false): void {
    const ligne = this.row();
    const essais = finale ? 3 : 1;
    this.ecritures = this.ecritures.then(async () => {
      for (let essai = 0; essai < essais; essai++) {
        if (await upsertRun(ligne)) return;
        if (essai + 1 < essais) await dormir(0.2 * (essai + 1), new AbortController().signal);
      }
    });
  }

  /** Tests and shutdown: pending writes done. */
  ecrituresTerminees(): Promise<void> {
    return this.ecritures;
  }
}

const courante = new AsyncLocalStorage<Execution>();
const running = new Set<Execution>();

/** The runs in progress in this process, oldest first. */
export function runningRuns(): Execution[] {
  return [...running];
}

export function currentRun(): Execution | null {
  return courante.getStore() ?? null;
}

/** Writes the row (creation or update); best-effort. */
export async function upsertRun(row: Record<string, Valeur>, x: Executeur | null = base): Promise<boolean> {
  if (x === null) return false;
  try {
    const cols = Object.keys(row);
    const sets = cols
      .filter((c) => c !== "id")
      .map((c) => `${c}=excluded.${c}`)
      .join(", ");
    await x.run(
      `INSERT INTO runs(${cols.join(", ")}) VALUES(${cols.map(() => "?").join(", ")}) ON CONFLICT(id) DO UPDATE SET ${sets}`,
      cols.map((c) => row[c] ?? null),
    );
    return true;
  } catch (e) {
    log.debug(`[runs] writing ${String(row["id"])} failed (non-blocking): ${String(e)}`);
    return false;
  }
}

/** A row read from the database with its integer columns as JS numbers (PostgreSQL gives a bigint beyond the safe range, which JSON cannot carry). */
export function numberColumns(row: Dict): Dict {
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === "bigint" ? Number(v) : v]));
}

export async function getRun(x: Executeur, runId: string): Promise<Dict | null> {
  const r = await x.get(`SELECT ${RUN_COLUMNS} FROM runs WHERE id = ?`, [runId]);
  if (r === undefined) return null;
  const d: Dict = numberColumns(r);
  const brut = d["tool_families"];
  const familles = bestEffort("[executions] parse run tool families", () => ({
    valeur: parseStoredJson(typeof brut === "string" && brut ? brut : "{}"),
  }));
  d["tool_families"] = familles === undefined ? {} : familles.valeur;
  return d;
}

/** Deletes the runs started more than `retentionDays` days ago (`<= 0`: nothing); best-effort. */
export async function purgeRuns(x: Executeur, retentionDays: number): Promise<number> {
  if (retentionDays <= 0) return 0;
  try {
    const n = await x.run("DELETE FROM runs WHERE started_at < ?", [horloge() - retentionDays * 86400]);
    return Math.max(0, n.changes ?? 0);
  } catch (e) {
    log.debug(`[maintenance] purge_runs failed (non-fatal): ${String(e)}`);
    return 0;
  }
}

/** Runs still "running" after more than `maxAgeS`: "lost"; best-effort, returns the count. */
export async function markLostRuns(x: Executeur, maxAgeS: number = RUNNING_STALE_S): Promise<number> {
  try {
    const maintenant = horloge();
    const n = await x.run(
      "UPDATE runs SET status = 'lost', ended_at = ? WHERE status = 'running' AND started_at < ?",
      [maintenant, maintenant - maxAgeS],
    );
    return Math.max(0, n.changes ?? 0);
  } catch (e) {
    log.debug(`[maintenance] mark_lost_runs failed (non-fatal): ${String(e)}`);
    return 0;
  }
}

interface OptionsPortee {
  runId?: string;
  userId?: number | null;
  chatId?: string;
  routineId?: number | null;
  /** `undefined`: the enclosing run. */
  parentId?: string | null;
  model?: string;
  engine?: string;
}

function estDelai(e: unknown): boolean {
  return e instanceof Error && e.name === "TimeoutError";
}

/** Current run for the duration of `fn`; outcome set by an error passing through, row written at the start and at the end. */
export async function runScope<T>(
  kind: string,
  o: OptionsPortee,
  fn: (e: Execution) => Promise<T>,
): Promise<T> {
  const parent = currentRun();
  const uid = o.userId ?? null;
  const e = new Execution({
    id: o.runId || newRunId(kind),
    kind,
    user_id: uid,
    chat_id: o.chatId ?? "",
    routine_id: o.routineId ?? null,
    parent_id: o.parentId === undefined ? (parent?.id ?? "") : (o.parentId ?? ""),
    model: o.model ?? "",
    engine: o.engine ?? "",
  });
  running.add(e);
  try {
    return await courante.run(e, async () => {
      e.ecrire();
      return fn(e);
    });
  } catch (err) {
    if (estDelai(err)) e.finish("timeout");
    else if (estErreurAnnulation(err)) e.finish("cancelled");
    else e.finish("error");
    throw err;
  } finally {
    running.delete(e);
    e.finish();
    e.ecrire(true);
  }
}

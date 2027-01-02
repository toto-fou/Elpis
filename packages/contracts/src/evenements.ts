// SPDX-License-Identifier: MIT
/** packages/contracts/src/evenements.ts — payloads of the 48 events of the NDJSON stream, taken from their emitters. */
import { z } from "zod";

import { schemaMetaOutils } from "./rest/chats";
import { schemaOrigineTour, schemaResumeReveil } from "./rest/jobs";
import { approvalScopeSchema } from "./rest/reglages";
import type { StreamEventType } from "./stream-events.gen";

const entier = z.number().int();
const texte = { text: z.string() };
const dict = z.record(z.string(), z.unknown());
const outil = z.literal("tool");

/** `_s` (line number) and `_t` (server time in ms) come from the run journal when a run is replayed. */
function ev<T extends StreamEventType, S extends z.ZodRawShape>(type: T, forme: S) {
  return z.strictObject({ type: z.literal(type), ...forme, _s: entier.optional(), _t: entier.optional() });
}

export const schemaFichierModifie = z.strictObject({
  path: z.string(),
  change: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
  added: entier.optional(),
  removed: entier.optional(),
  from: z.string().optional(),
});

export const schemaImageRef = z.strictObject({
  id: z.string(),
  url: z.string(),
  thumb_url: z.string(),
  width: entier,
  height: entier,
  mime: z.string(),
  seed: entier.optional(),
});

const erreurImage = {
  code: z.enum(["engine", "invalid", "busy", "cancelled", "too_large", "unavailable", "timeout", "refused"]),
  message: z.string(),
  retryable: z.boolean(),
};

/** Outcome of a sub-agent: the declaration of its `Status:` line (`done`, `partial`, `blocked`, or `unknown` when it wrote no readable one) corrected by the limits the harness observes (`budget_exhausted`, `timeout`, `unavailable`, `error`, `cancelled`). */
export const STATUTS_TACHE = [
  "done",
  "partial",
  "blocked",
  "unknown",
  "budget_exhausted",
  "timeout",
  "unavailable",
  "error",
  "cancelled",
] as const;
export type StatutTache = (typeof STATUTS_TACHE)[number];

/** Outcome of a check (`verify` agent) declared on the `Verdict:` line at the head of its report; `Status` only says whether the work is done. */
export const VERDICTS_TACHE = ["pass", "fail", "inconclusive"] as const;
export type VerdictTache = (typeof VERDICTS_TACHE)[number];

export const schemaFichierTache = z.strictObject({
  path: z.string(),
  change: z.string(),
  added: entier.optional(),
  removed: entier.optional(),
});

/** Metadata block of the harness joined to the result of `task` (`<task_meta>`), to the final step and to the stored run. */
export const schemaBilanTache = z.strictObject({
  /** Legend of the fields for the model, at the head of the conversation's first `<task_meta>` only (never in the final step nor the stored run). */
  legend: z.string().optional(),
  status: z.enum(STATUTS_TACHE),
  stop_reason: z.string().optional(),
  /** Tool calls of this launch, then cumulated over the resumptions by `task_id`. */
  tool_calls: entier,
  tool_calls_total: entier,
  /** `<harness_status>` checkpoints sent to the agent: calls made when sent (`at`), text without tags. */
  budget_warnings: z.array(z.strictObject({ at: entier, text: z.string() })).optional(),
  iterations: entier,
  resumed: z.boolean(),
  duration_s: z.number(),
  /** Wait for a place at the engine (s), from the `task` call: the deadline of `max_seconds` counts `queued_s + duration_s`; absent from old runs and refusals. */
  queued_s: z.number().optional(),
  /** Files written by the agent's file or git tools, or noticed by its shell. */
  files_changed: z.array(schemaFichierTache),
  /** Another run of the account that can write ran during this one: `files_changed` may hold its files. */
  concurrent: z.literal(true).optional(),
  git: z.strictObject({
    branch: z.string().optional(),
    commits: z.array(z.string()),
    /** Git index changed by `git_action` (stage, unstage, stash, stash_pop, merge): the record of the files does not see it. */
    index_changed: z.literal(true).optional(),
    /** Paths given to `git_action(stage)` (`.`: every change); an `unstage` may have removed some. */
    staged: z.array(z.string()).optional(),
  }),
  errors: entier,
  read_only: z.boolean(),
  remaining_work: z.string().optional(),
  /** `Verdict:` line at the head of a `verify` report (`fail`: a test or a command failed, even if the work is `done`); absent when the agent wrote no readable one. */
  verdict: z.enum(VERDICTS_TACHE).optional(),
  report_chars: entier,
  /** Report longer than the cap: full text saved in the sandbox at this path. */
  report_saved_to: z.string().optional(),
  secrets_masked: entier.optional(),
});
export type BilanTache = z.infer<typeof schemaBilanTache>;

const etapeCommune = {
  child_id: z.string(),
  agent: z.string(),
  /** `task` call of the parent (always set): the chat's line hangs on it; empty `child_id`: refused before launch. */
  call_id: z.string().nullable().optional(),
};
const etapeOutil = {
  step: entier,
  max_steps: entier,
  calls: entier,
  tool: z.string().nullable(),
  tokens: entier,
};

/** Usage reported by the engine: input (cached part included), output (reasoning included), cached part, reasoning. */
const consoEtape = {
  input_tokens: entier,
  output_tokens: entier,
  cache_tokens: entier.optional(),
  think_tokens: entier.optional(),
};

const taskStep = z.discriminatedUnion("status", [
  /** `background`: launched in the background (`task(background=true)`), it outlives the turn. */
  ev("task_step", {
    ...etapeCommune,
    status: z.literal("spawned"),
    resumed: z.boolean(),
    depth: entier,
    background: z.literal(true).optional(),
  }),
  /** `tokens`: occupancy of the child's context; the cumulated usage follows each request; `started`: the child has its place at the engine, its clock starts. */
  ev("task_step", {
    ...etapeCommune,
    status: z.literal("tick"),
    started: z.literal(true).optional(),
    tokens: entier,
    ...consoEtape,
    input_tokens: entier.optional(),
    output_tokens: entier.optional(),
  }),
  ev("task_step", { ...etapeCommune, status: z.literal("text"), text: z.string() }),
  /** Message of the parent handed to the background child (`task_send`), before its next request to the engine. */
  ev("task_step", { ...etapeCommune, status: z.literal("parent"), text: z.string() }),
  ev("task_step", { ...etapeCommune, status: z.literal("running"), ...etapeOutil, args_preview: z.string() }),
  ev("task_step", {
    ...etapeCommune,
    status: z.enum(["done", "error"]),
    ...etapeOutil,
    result_preview: z.string(),
    files: z.array(schemaFichierModifie).optional(),
  }),
  ev("task_step", {
    ...etapeCommune,
    status: z.literal("final"),
    state: z.enum(["completed", "failed", "incomplete", "cancelled", "timeout"]),
    steps_total: entier,
    context_tokens: entier,
    ...consoEtape,
    /** Reasoning tokens of the child, measured (or estimated); absent from old runs. */
    think_tokens: entier.optional(),
    duration_ms: entier,
    transcript: z.array(
      z.union([
        z.strictObject({ text: z.string() }),
        z.strictObject({ parent: z.string() }),
        z.strictObject({
          tool: z.string(),
          call_id: z.string().nullable(),
          args_preview: z.string(),
          status: z.string(),
          result_preview: z.string(),
        }),
      ]),
    ),
    result: z.string(),
    harness: schemaBilanTache.optional(),
  }),
]);

const cheminCompression = z.enum(["endpoint", "external_model", "self"]);

export const SCHEMAS_EVENEMENTS = {
  mode: ev("mode", { phase: z.enum(["tools", "thinking"]) }),
  iteration: ev("iteration", { n: entier, max: entier, tokens_used: entier, context_tokens: entier }),
  thinking_token: ev("thinking_token", { ...texte, n: entier.optional() }),
  thinking_content: ev("thinking_content", texte),
  content_token: ev("content_token", { ...texte, n: entier.optional() }),
  content_replace: ev("content_replace", texte),
  tool_call: ev("tool_call", {
    name: z.string(),
    args: dict,
    call_id: z.string(),
    internal: z.literal(true).optional(),
  }),
  tool_call_delta: ev("tool_call_delta", {
    index: entier,
    iter: entier,
    name_delta: z.string().optional(),
    args_delta: z.string().optional(),
    reset: z.literal(true).optional(),
  }),
  tool_result: ev("tool_result", {
    name: z.string(),
    call_id: z.string(),
    result: z.string(),
    duration_ms: entier.nullable(),
    files: z.array(schemaFichierModifie).optional(),
    path: z.string().optional(),
    dry_run: z.literal(true).optional(),
    sha256: z.string().optional(),
    internal: z.literal(true).optional(),
    screenshot_url: z.string().optional(),
    screenshot_step: z.union([entier, z.string()]).optional(),
    screenshot_session: z.string().optional(),
  }),
  /** A call of a batch of several is over, or was not run (`denied`); the results come together, in the order of the model. */
  tool_done: ev("tool_done", {
    call_id: z.string(),
    state: z.enum(["done", "failed", "denied"]),
    duration_ms: entier,
  }),
  tool_progress: ev("tool_progress", {
    name: z.string(),
    call_id: z.string().optional(),
    progress: z.number(),
    total: z.number().nullable(),
    message: z.string(),
  }),
  /** One call waits for the user (`<call>#<n>`: a connection a running command asks for): `reasons` are the keys an approval is kept as (`network_lan:<host>`, `git_push:<repository>`…), `ports` those of the hosts among them, `args` those of the call (`commands`: a connection several running commands may ask for), `scopes` the approvals the card offers, `step` of `steps` its place in the batch. */
  approval_request: ev("approval_request", {
    call_id: z.string(),
    tool: z.string(),
    reasons: z.array(z.string()),
    ports: z.array(entier),
    args: dict,
    scopes: z.array(approvalScopeSchema),
    step: entier,
    steps: entier,
  }),
  /** The user's answer; `expired`: the batch stopped first, the card of a connection is withdrawn. */
  approval_result: ev("approval_result", {
    call_id: z.string(),
    decision: z.enum(["allow", "deny", "expired"]),
  }),
  tool_log: ev("tool_log", {
    name: z.string(),
    call_id: z.string().optional(),
    level: z.string(),
    logger: z.string(),
    message: z.string(),
  }),
  tool_limit: ev("tool_limit", {
    iterations: entier,
    effective_iterations: entier,
    hard_iterations: entier,
    hard_iterations_max: entier,
    max_iterations: entier,
    tool_calls_done: entier,
    reason: z.enum(["empty_choices", "max_iter_reached"]),
    limit_kind: z.enum(["hard", "effective"]),
    stop_reason: z.enum([
      "steps",
      "hard",
      "wallclock",
      "wrap_up",
      "ctx_saturated",
      "gen_cap",
      "cycle",
      "empty_choices",
    ]),
  }),
  tool_history_partial: ev("tool_history_partial", { tool_history: z.array(dict) }),
  shell_output: ev("shell_output", {
    name: z.string(),
    call_id: z.string().nullable(),
    stream: z.enum(["stdout", "stderr"]).optional(),
    chunk: z.string().optional(),
    seq: entier,
    done: z.boolean(),
    returncode: entier.optional(),
    duration_ms: entier.optional(),
    timed_out: z.boolean().optional(),
    bytes_total: entier.optional(),
    live_truncated: z.boolean().optional(),
  }),
  task_step: taskStep,
  todo_updated: ev("todo_updated", {
    todos: z.array(z.strictObject({ content: z.string(), status: z.string(), priority: z.string() })),
    remaining: entier.nullable(),
  }),
  annotation_frame: ev("annotation_frame", {
    image_url: z.string(),
    img_w: entier,
    img_h: entier,
    boxes: z.array(dict),
    target: z.string(),
    sig: z.string(),
    ts: entier,
  }),
  prompt_progress: ev("prompt_progress", {
    total: entier,
    processed: entier,
    cache: entier,
    time_ms: entier,
    iter: entier,
  }),
  /** Output of the current engine request so far and its decode time: the engine's own timings, else its running count over the time Elpis measured since the first delta. */
  decode_progress: ev("decode_progress", {
    tokens: entier,
    ms: entier,
    tps: z.number().nonnegative(),
    source: z.enum(["engine", "measured"]),
    iter: entier,
  }),
  kv_cache: ev("kv_cache", { used: entier, total: entier, pct: entier }),
  compression_start: ev("compression_start", {
    external: z.boolean(),
    path: cheminCompression,
    model: z.string(),
    turns: entier,
    tokens: entier,
    ctx_size: entier,
    threshold: entier,
    reason: z.enum(["manual", "overflow", "threshold"]),
  }),
  compression_done: ev("compression_done", { external: z.boolean(), path: cheminCompression, stats: dict }),
  compression_capped: ev("compression_capped", { round: entier, max: entier }),
  compression_state: ev("compression_state", {
    round: entier,
    covered_turns: entier,
    summary_xml: z.string(),
    turns_compressed: entier,
    ledger_block: z.string(),
  }),
  prune_state: ev("prune_state", { keys: z.array(z.string()) }),
  llm_user_suffix: ev("llm_user_suffix", texte),
  queue_status: ev("queue_status", {
    kind: z.enum(["loading", "ready"]),
    model: z.string().optional(),
    loaded: z.string().nullable().optional(),
    position: entier.optional(),
    active: entier.optional(),
    est_ms: entier.optional(),
    stage: z.string().optional(),
    stages: z.array(z.string()).optional(),
    progress_pct: z.number().optional(),
  }),
  queue_cleared: ev("queue_cleared", {}),
  title: ev("title", { chat_id: z.string(), title: z.string() }),
  image_progress: ev("image_progress", {
    state: z.string(),
    queue_position: entier.nullable(),
    elapsed_s: z.number(),
    eta_s: z.number().nullable(),
    pct: z.number().nullable(),
    pct_real: z.boolean(),
    width: entier,
    height: entier,
    n: entier,
    source: outil.optional(),
    preview: z.string().optional(),
  }),
  image: ev("image", { items: z.array(schemaImageRef), prompt: z.string(), source: outil.optional() }),
  image_error: ev("image_error", { ...erreurImage, source: outil.optional() }),
  info: ev("info", texte),
  notice: ev("notice", { level: z.literal("warn"), message: z.string() }),
  /** `compact`: the message comes with the « Compact » button. */
  warning: ev("warning", { ...texte, compact: z.literal(true).optional() }),
  error: ev("error", {
    ...texte,
    detail: z.string().optional(),
    kind: z
      .enum([
        "context_overflow",
        "invalid_request",
        "forbidden",
        "rate_limited",
        "refused",
        "loading",
        "unreachable",
        "timeout",
        "unknown",
      ])
      .optional(),
    iteration: z.string().optional(),
    hard_iteration: z.string().optional(),
  }),
  log: ev("log", { message: z.string(), level: z.string() }),
  final: ev("final", {
    assistant: z.string(),
    chat_id: z.string(),
    run_ids: z.array(z.string()),
    metrics: dict.nullable(),
    thinking: z.string().optional(),
    reasoning_content: z.string().optional(),
    tool_limit_reached: z.boolean().optional(),
    truncated: z.boolean().optional(),
    truncated_in_think: z.boolean().optional(),
    persisted: z.boolean(),
    persist_error: z.string().optional(),
    cancelled: z.boolean().optional(),
    title: z.string().optional(),
    files_changed: z.array(schemaFichierModifie).optional(),
    compactions: z.array(dict).optional(),
    pruned: entier.optional(),
    tool_images: z.array(schemaImageRef).optional(),
    tool_meta: schemaMetaOutils.optional(),
    plan_mode_done: z.literal(true).optional(),
  }),
  ping: ev("ping", {}),
  run_started: ev("run_started", {
    run_id: z.string(),
    chat_id: z.string(),
    engine_key: z.string(),
    model: z.string(),
    is_continue: z.boolean(),
    base_count: entier,
    user_message: z.string(),
    origin: schemaOrigineTour.optional(),
    wake: schemaResumeReveil.optional(),
  }),
  replay_done: ev("replay_done", {}),
  run_end: ev("run_end", { status: z.enum(["done", "error", "cancelled", "unknown"]) }),
  run_lost: ev("run_lost", { reason: z.enum(["journal", "worker"]) }),
  journal_truncated: ev("journal_truncated", {}),
  session_expired: ev("session_expired", {}),
} satisfies Record<StreamEventType, z.ZodType>;

export const schemaEvenementFlux = z.discriminatedUnion("type", [
  ...(Object.values(SCHEMAS_EVENEMENTS) as [
    (typeof SCHEMAS_EVENEMENTS)[StreamEventType],
    ...(typeof SCHEMAS_EVENEMENTS)[StreamEventType][],
  ]),
]);

export type EvenementFlux = {
  [T in StreamEventType]: z.infer<(typeof SCHEMAS_EVENEMENTS)[T]>;
}[StreamEventType];

/** Emitted in the process and intercepted by the turn: never on the wire nor in the journal. */
export const EVENEMENTS_INTERNES: ReadonlySet<StreamEventType> = new Set<StreamEventType>([
  "tool_history_partial",
  "llm_user_suffix",
  "prune_state",
  "compression_state",
]);

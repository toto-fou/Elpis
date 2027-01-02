// SPDX-License-Identifier: MIT
/** packages/config/src/config-file-schema.ts — config.json read through one schema: the forms each key accepts and its default; the parse falls back key by key and says which keys did. */
import { decimalFromText, integerFromText, trimWhiteSpace } from "@elpis/common";
import { DEFAULT_INSTANCE_LANGUAGE, INSTANCE_LANGUAGE_CODES } from "@elpis/i18n";
import { z } from "zod";

import { deepFreeze } from "./raw";

/** Configuration text read as a boolean, trimmed and in any case: the words `deploy/configure.py` `as_bool` accepts, and their opposites. */
const BOOLEAN_WORDS: ReadonlyMap<string, boolean> = new Map([
  ["1", true],
  ["true", true],
  ["yes", true],
  ["oui", true],
  ["o", true],
  ["on", true],
  ["0", false],
  ["false", false],
  ["no", false],
  ["non", false],
  ["n", false],
  ["off", false],
]);

/** `null` or blank text: the key is unset and takes its default, without a trace. */
export function isUnset(v: unknown): boolean {
  return v === null || (typeof v === "string" && trimWhiteSpace(v) === "");
}

export function booleanFromText(text: string): boolean | undefined {
  return BOOLEAN_WORDS.get(trimWhiteSpace(text).toLowerCase());
}

/** What a key tells the parse: its restrictive value (a key that guards a protection), that it is a section, or a table whose keys the file chooses. */
const KEY_ROLES = z.registry<{ restrictive?: unknown; section?: true; table?: true }>();

/** Marks an object whose keys are data (feature names, tokens, server names): a key named `__proto__` there is dropped and listed. */
export function tableRole<T extends z.core.$ZodType>(schema: T): T {
  KEY_ROLES.add(schema, { table: true });
  return schema;
}

export const absentWhenUnset = (v: unknown): unknown => (isUnset(v) ? undefined : v);
const emptyWhenUnset = (v: unknown): unknown => (v === undefined || isUnset(v) ? {} : v);

/** Text read by `parse` (which trims its white space), or the issue `error` when it does not read. */
function textAs<T>(parse: (text: string) => T | undefined, error: string) {
  return z.string({ error }).transform((s, ctx) => {
    const v = parse(s);
    if (v !== undefined) return v;
    ctx.addIssue({ code: "custom", message: error, input: s });
    return z.NEVER;
  });
}

/** Accepted forms of each kind; every branch carries the message a trace gives (never the value). */
const BOOLEAN_ERROR = { error: "expected a boolean" };
export const BOOLEAN_FORMS = z.union(
  [
    z.boolean(BOOLEAN_ERROR),
    z.literal([0, 1], BOOLEAN_ERROR).transform((n) => n === 1),
    textAs(booleanFromText, BOOLEAN_ERROR.error),
  ],
  BOOLEAN_ERROR,
);
const INTEGER_ERROR = { error: "expected an integer" };
/** A finite fraction on an integer key (a console number field can store one) is traced with its integer part, which the parse writes in its place. */
function integerPartOfFraction(v: unknown, ctx: z.RefinementCtx): unknown {
  if (typeof v === "number" && Number.isFinite(v) && !Number.isInteger(v))
    ctx.addIssue({
      code: "custom",
      message: "a fraction is read as its integer part",
      input: v,
      params: { replacement: Math.trunc(v) },
    });
  return v;
}
/** The one integer form of the schema: a safe integer, integer text, or a finite fraction read as its integer part (traced); a port element does not use it (a fractional port stays unreadable). */
const INTEGER_FORMS = z.preprocess(
  integerPartOfFraction,
  z.union(
    [
      z.number(INTEGER_ERROR).refine(Number.isSafeInteger, INTEGER_ERROR),
      textAs(integerFromText, INTEGER_ERROR.error),
    ],
    INTEGER_ERROR,
  ),
);
const DECIMAL_ERROR = { error: "expected a number" };
const DECIMAL_FORMS = z.union(
  [z.number(DECIMAL_ERROR), textAs(decimalFromText, DECIMAL_ERROR.error)],
  DECIMAL_ERROR,
);
export const TEXT_FORM = z.string({ error: "expected text" });
/** A JSON boolean only (no 0/1, no words): what the console writes, so a switch never reads wider than written. */
const JSON_BOOLEAN = z.boolean(BOOLEAN_ERROR);

/** `schema` gives `restrictive` for an unreadable value (still traced) instead of its default: keys that relax a protection fail closed. */
export function failClosed<T extends z.ZodType>(schema: T, restrictive: z.output<T>): T {
  KEY_ROLES.add(schema, { ...KEY_ROLES.get(schema), restrictive });
  return schema;
}

/** Boolean that guards a protection: absent, `fallback`; `null`, false; a boolean, 0, 1 or a boolean word, as written; anything else, blank text included, `restrictive` (traced). */
function guardFlag(fallback: boolean, restrictive: boolean) {
  return failClosed(
    z.preprocess((v) => (v === null ? false : v), BOOLEAN_FORMS.default(fallback)),
    restrictive,
  );
}

/** The HTTPS switch, read as the launcher reads it (a switch that closes something): `false` when absent, `null`, `false` or 0; `true` when written as JSON `true`; "on" for any other value, traced unless it is 1 or a true word. */
function httpsSwitch() {
  return failClosed(
    z.preprocess(
      (v) => (v === null || v === 0 ? false : v),
      z
        .union([z.boolean(), BOOLEAN_FORMS.pipe(z.literal(true)).transform((): "on" => "on")], {
          error: "expected a JSON boolean, 0 or 1",
        })
        .default(false),
    ),
    "on",
  );
}

/** `null` is an unset key; unlike `isUnset`, blank text stays a value (an empty list of families is no family). */
export const absentWhenNull = (v: unknown): unknown => (v === null ? undefined : v);

const LIST_ERROR = { error: "expected a list of texts or comma-separated text" };
/** A list of trimmed non-empty texts, written as a JSON list of texts or as comma-separated text. */
const TEXT_LIST_FORMS = z
  .union(
    [z.array(z.string(LIST_ERROR), LIST_ERROR), z.string(LIST_ERROR).transform((s) => s.split(","))],
    LIST_ERROR,
  )
  .transform((items) => items.map(trimWhiteSpace).filter((item) => item !== ""));

export function flag(fallback: boolean) {
  return z.preprocess(absentWhenUnset, BOOLEAN_FORMS.default(fallback));
}

export function int(fallback: number) {
  return z.preprocess(absentWhenUnset, INTEGER_FORMS.default(fallback));
}

/** Integer whose default follows other settings: `null` when unset, resolved by `computeSettings`. */
export function intOrUnset() {
  return z.preprocess(absentWhenUnset, INTEGER_FORMS.nullable().default(null));
}

export function decimal(fallback: number) {
  return z.preprocess(absentWhenUnset, DECIMAL_FORMS.default(fallback));
}

/** Text kept as written (the setting trims it where it should). */
function text(fallback: string) {
  return z.preprocess(absentWhenUnset, TEXT_FORM.default(fallback));
}

/** Text whose default follows other settings or the filesystem: `null` when unset, resolved by `computeSettings`. */
export function textOrUnset() {
  return z.preprocess(absentWhenUnset, TEXT_FORM.nullable().default(null));
}

const CONFIRM_MODES = ["ask", "allow", "deny"] as const;

/** One of `values`, trimmed and in any case. */
function choice<const V extends readonly [string, ...string[]]>(values: V, fallback: V[number]) {
  const error = `expected one of ${values.join(", ")}`;
  const forms = z
    .string({ error })
    .transform((s) => trimWhiteSpace(s).toLowerCase())
    .pipe(z.enum(values, { error }));
  return z.preprocess(absentWhenUnset, forms.default(fallback));
}

/** A language of the registry, in any case, read as its registry code. */
function language(fallback: string) {
  const error = `expected one of ${INSTANCE_LANGUAGE_CODES.join(", ")}`;
  const read = (s: string): string | undefined =>
    INSTANCE_LANGUAGE_CODES.find((c) => c.toLowerCase() === trimWhiteSpace(s).toLowerCase());
  return z.preprocess(absentWhenUnset, textAs(read, error).default(fallback));
}

/** Object of keys; unset or absent, every key takes its default. */
export function section<S extends z.ZodRawShape>(shape: S) {
  const schema = z.preprocess(emptyWhenUnset, z.object(shape, { error: "expected an object" }));
  KEY_ROLES.add(schema, { section: true });
  return schema;
}

/** Object whose keys the file chooses (feature names, tokens): an unset entry is skipped, an unreadable one is left out; with `commentKeys`, a key starting with `_` whose value is not an object is a comment, skipped. */
export function table<T extends z.ZodType>(
  value: T,
  options: { keepUnsetEntries?: true; commentKeys?: true } = {},
) {
  const kept = ([k, x]: [string, unknown]): boolean =>
    (options.keepUnsetEntries !== undefined || !isUnset(x)) &&
    !(options.commentKeys !== undefined && k.startsWith("_") && !isPlainObject(x));
  const withoutUnset = (v: unknown): unknown =>
    isUnset(v)
      ? undefined
      : isPlainObject(v) && (options.keepUnsetEntries === undefined || options.commentKeys !== undefined)
        ? Object.fromEntries(Object.entries(v).filter(kept))
        : v;
  return z.preprocess(
    withoutUnset,
    tableRole(z.record(z.string(), value, { error: "expected an object" })).default({}),
  );
}

/** A per-entry on/off choice: a boolean form as written; null or blank text is off; any other form is off too, traced, so that an entry the file declares never falls back to a default that is on. */
export function offUnlessReadable(v: unknown, ctx: z.RefinementCtx): unknown {
  if (isUnset(v)) return false;
  if (BOOLEAN_FORMS.safeParse(v).success) return v;
  ctx.addIssue({ code: "custom", message: BOOLEAN_ERROR.error, input: v, params: { replacement: false } });
  return v;
}

const UNSET_ELEMENT = z.custom<null>((v) => isUnset(v)).transform(() => null);

/** List of scalars; an unset element is skipped, an unreadable one is left out. */
function list<T extends z.ZodType>(element: T, error: string) {
  const elements = z
    .array(z.union([UNSET_ELEMENT, element], { error }), { error: "expected a list" })
    .transform((items) => items.filter((item) => item !== null));
  return z.preprocess(absentWhenUnset, elements.default([]));
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const isText = (v: unknown): v is string => typeof v === "string";

/** A value JSON cannot hold: what an isolation setting or a profile name takes when the file's value cannot be read, so that its reader decides (refuses, names the profile otherwise) instead of a default. */
export const UNREADABLE = Symbol("unreadable config value");
export const UNREADABLE_FORM = z.custom<typeof UNREADABLE>((v) => v === UNREADABLE);

/** `schema`, or `UNREADABLE` (traced) when what the file holds is not one of its forms: no default stands in for it. */
function unreadableMarked<T extends z.ZodType>(schema: T, error: string) {
  return failClosed(z.union([schema, UNREADABLE_FORM], { error }), UNREADABLE);
}

/** Text kept as written, blank included; absent or null: `fallback`. */
export function textAsWritten(fallback: string): z.ZodType<string, unknown>;
export function textAsWritten(fallback: null): z.ZodType<string | null, unknown>;
export function textAsWritten(fallback: string | null): z.ZodType<string | null, unknown> {
  return z.preprocess(absentWhenNull, TEXT_FORM.nullable().default(fallback));
}

/** A profile id: text, or a non-zero safe integer as its digits; without its surrounding white space. */
const PROFILE_ID = z
  .union(
    [
      textAsWritten(""),
      z
        .number()
        .refine((n) => Number.isSafeInteger(n) && n !== 0)
        .transform(String),
    ],
    { error: "expected text" },
  )
  .transform(trimWhiteSpace);

/** An empty value that is not text (0, false, [], {}): a cleared name. */
function isEmptyNonText(v: unknown): boolean {
  return (
    v === 0 ||
    v === false ||
    (Array.isArray(v) && v.length === 0) ||
    (isPlainObject(v) && Object.keys(v).length === 0)
  );
}

/** A profile name: text as written, blank included; an empty value of another kind is no name (""); any other value is `UNREADABLE` (traced): the profile stays, under another name. */
const PROFILE_NAME = unreadableMarked(
  z.preprocess((v) => (isEmptyNonText(v) ? "" : v), textAsWritten("")),
  "expected text",
);

/** A port as written: a safe integer or integer text; an element in any other form stays in place as null, so that its reader still sees a port was asked. */
const PORT_ELEMENT = failClosed(
  z.union(
    [z.number().refine(Number.isSafeInteger), textAs(integerFromText, "expected a port number"), z.null()],
    { error: "expected a port number" },
  ),
  null,
);

/** Ports of a profile: absent or null, none asked; any form but a list, one port asked and not read. */
const PORTS = failClosed(
  z.preprocess(
    (v) => (v === null ? undefined : v),
    z.array(PORT_ELEMENT, { error: "expected a list" }).default([]),
  ),
  [null],
);

/** `docker run` options in their order (an option takes the next element as its value), so the list is read whole or not at all. */
const RUN_ARGS = z.preprocess(
  absentWhenUnset,
  z
    .array(z.unknown(), { error: "expected a list of text" })
    .refine((items) => items.every(isText), { error: "expected a list of text" })
    .transform((items) => items.filter(isText))
    .default([]),
);

/** An entry of `executors.network_groups`: sites and IPv4 addresses under one name, common to every profile. */
const networkGroup = z.object(
  { id: PROFILE_ID, name: PROFILE_NAME, addresses: list(TEXT_FORM, "expected text") },
  { error: "expected an object" },
);

/** Protection of an open profile: off only when the file says so. */
const PROTECTION = failClosed(BOOLEAN_FORMS.default(true), true);

/** An entry of `executors.network_profiles`: the forms each field may hold; packages/sandbox decides what a profile means. */
const networkProfile = z.object(
  {
    id: PROFILE_ID,
    name: PROFILE_NAME,
    description: text(""),
    mode: text("none"),
    groups: list(PROFILE_ID, "expected text"),
    // Lists of a profile saved before the groups, read until 0.6.0 (packages/sandbox).
    ips: list(TEXT_FORM, "expected text"),
    domains: list(TEXT_FORM, "expected text"),
    dns: list(TEXT_FORM, "expected text"),
    ports: PORTS,
    block_metadata: PROTECTION,
    block_lan: PROTECTION,
    block_host: PROTECTION,
    // An unreadable Git rule reaches the listed servers only; blank text is a rule the sandbox does not know.
    git_access: failClosed(textAsWritten("none"), "servers"),
    git_servers: list(TEXT_FORM, "expected text"),
  },
  { error: "expected an object" },
);
/** A profile or a group with a key this version does not know gets the values of `closed`: the key may restrict it (`_…`: a comment). */
const closedByUnknownKey =
  (shape: object, closed: (why: string) => object) =>
  (v: unknown): unknown => {
    const isKnown = (k: string): boolean => Object.hasOwn(shape, k) || k.startsWith("_");
    const extra = isPlainObject(v) ? Object.keys(v).find((k) => !isKnown(k)) : undefined;
    if (extra === undefined || !isPlainObject(v)) return emptyWhenUnset(v);
    return { ...v, ...closed(`unknown key ${extra}`) };
  };
/** In place of the addresses of a group: one that does not read, which says why it opens nothing. */
const readGroup = closedByUnknownKey(networkGroup.shape, (why) => ({ addresses: [why] }));
/** In place of the network of a profile: none, no repository. */
const readProfile = closedByUnknownKey(networkProfile.shape, (why) => ({ mode: why, git_access: "none" }));
/** In place of a list that does not read: nothing outside, no repository. */
const CLOSED_PROFILES = [networkProfile.parse({ id: "isolated", name: "isolated" })];

const executors = section({
  image: text(""),
  // Isolation settings: an unreadable value starts no sandbox.
  runtime: unreadableMarked(text(""), "expected text"),
  extra_run_args: unreadableMarked(RUN_ARGS, "expected a list of text"),
  exec_user: text("10001:10001"),
  limits: section({ memory_mb: int(2048), cpu_quota_pct: int(100), pids_max: int(512), timeout_s: int(600) }),
  idle_kill_hours: int(24),
  force_user_docker: flag(false),
  // Sudo in the sandboxes whose network is not filtered: an unreadable value refuses it.
  allow_sudo: guardFlag(true, false),
  network_groups: z.preprocess(
    absentWhenUnset,
    z.array(z.preprocess(readGroup, networkGroup), { error: "expected a list" }).default([]),
  ),
  network_profiles: failClosed(
    z.preprocess(
      absentWhenUnset,
      z.array(z.preprocess(readProfile, networkProfile), { error: "expected a list" }).default([]),
    ),
    CLOSED_PROFILES,
  ),
  disk: section({ warn_pct: int(85), refuse_pct: int(97) }),
  // Limits of the background jobs: the defaults and bounds belong to apps/core, an unset key is `null` there.
  jobs: section({
    max_per_chat: intOrUnset(),
    max_per_user: intOrUnset(),
    max_depth: intOrUnset(),
    wakes_per_hour: intOrUnset(),
    max_runtime_h: intOrUnset(),
    event_max_bytes: intOrUnset(),
    wake_max_bytes: intOrUnset(),
    wake_concurrency: intOrUnset(),
    retention_days: intOrUnset(),
  }),
});
// A section that does not read starts no sandbox, and closes those that run.
failClosed(executors, {
  ...executors.parse({ allow_sudo: false, network_profiles: CLOSED_PROFILES }),
  runtime: UNREADABLE,
});

const desktopTarget = z.object(
  {
    name: text(""),
    agent_url: text(""),
    os: text("linux"),
    agent_token: text(""),
    default: flag(false),
    access: failClosed(choice(["all", "list"], "all"), "list"),
    allowed_users: list(TEXT_FORM, "expected text"),
  },
  { error: "expected an object" },
);

/** `desktop.targets`: a list of machines, or one machine written alone; an unset entry reads as an entry of defaults (no name: ignored), an unreadable one is left out. */
const desktopTargets = z.preprocess(
  (v: unknown) => (isUnset(v) ? undefined : isPlainObject(v) ? [v] : v),
  z.array(z.preprocess(emptyWhenUnset, desktopTarget), { error: "expected a list" }).default([]),
);

/** `mcp.local_servers["local-tools"]`: overrides of the built-in tool service. */
const localToolsOverride = z.preprocess(
  absentWhenUnset,
  tableRole(
    z.object(
      { transport: textOrUnset(), host: textOrUnset(), port: intOrUnset(), mount: textOrUnset() },
      { error: "expected an object" },
    ),
  ).optional(),
);

/** `mcp.local_servers`: the deprecated server registry; only "local-tools" is read here, every other entry is handed as written to @elpis/mcp, which parses it (config cannot import that package). */
const localServers = z.preprocess(
  absentWhenUnset,
  tableRole(
    z.object({ "local-tools": localToolsOverride }, { error: "expected an object" }).catchall(z.unknown()),
  )
    .nullable()
    .default(null),
);

/** Origins of a comma-separated text: each trimmed, blanks dropped. */
const splitOrigins = (text: string): string[] =>
  text
    .split(",")
    .map(trimWhiteSpace)
    .filter((x) => x !== "");

/** Origins allowed to call the MCP endpoints: a comma-separated text or a list of texts; an unreadable value allows no origin. */
function originList() {
  const forms = z.union([TEXT_FORM.transform(splitOrigins), list(TEXT_FORM, "expected text")]).default([]);
  return failClosed(z.preprocess(absentWhenUnset, forms), []);
}

/** An origin list item that is neither text nor `null`, until the parse writes `UNREADABLE` in its place. */
const NOT_TEXT = Symbol("origin item that is not text");
const ORIGIN_ITEM = failClosed(
  z.union([z.null(), TEXT_FORM, UNREADABLE_FORM, z.unknown().transform((): typeof NOT_TEXT => NOT_TEXT)]),
  UNREADABLE,
);

/** Origins as written: a text, or a list of texts kept as written (a `null` item is skipped, another item is `UNREADABLE`, traced); absent, `null` or blank: an empty list; another form: an empty list, traced. Each reader takes the forms it accepts. */
function originsAsWritten() {
  const forms = z
    .union([TEXT_FORM, z.array(ORIGIN_ITEM)], LIST_ERROR)
    .superRefine((v, ctx) => {
      if (Array.isArray(v))
        for (const [i, item] of v.entries())
          if (item === NOT_TEXT) ctx.addIssue({ code: "custom", message: "expected text", path: [i] });
    })
    .transform((v) =>
      Array.isArray(v)
        ? v.filter((item): item is string | typeof UNREADABLE => item !== null && item !== NOT_TEXT)
        : v,
    )
    .default([]);
  return failClosed(z.preprocess(absentWhenUnset, forms), []);
}

/** `app.cors_origins` as the parse gives it: the text or the list as written. */
export type OriginsAsWritten = string | readonly (string | typeof UNREADABLE)[];

/** The origins an as-written value names for the MCP endpoints: a text split at its commas; a list, its texts, or none when an item does not read. */
export function namedOrigins(v: OriginsAsWritten): string[] {
  if (typeof v === "string") return splitOrigins(v);
  return v.every((item) => typeof item === "string") ? [...v] : [];
}

const llama = section({
  url: text(""),
  ip: text("127.0.0.1"),
  port: int(8080),
  api_key: text(""),
  model: text("local-model"),
  engine: text("llamacpp"),
  timeout_sec: int(600),
  retries: int(3),
  retry_backoff_sec: decimal(0.6),
  retry_backoff_cap_s: decimal(15),
  loading_wait_s: decimal(90),
  sse_ping_interval_s: int(15),
  return_progress: flag(true),
  resumable_stream: flag(true),
  reasoning_control: flag(true),
  reasoning_soft_budget_tokens: int(0),
  max_tool_iterations: int(200),
  tool_timeout_s: int(300),
  tool_loop_max_s: int(0),
  thinking_budget_tokens: int(8192),
  max_tokens_chat: int(16384),
  max_tokens_thinking: int(24576),
  thinking_output_uncapped: flag(true),
  content_resume_max: int(4),
  think_resume_max: int(6),
  think_resume_total_tokens: int(131072),
});

const llm = section({
  detach_run_on_disconnect: flag(false),
  ctx_image_token_cost: int(1500),
  /** Engine requests one account may have in flight at once; 0 or less is no cap, a value that does not read caps at 1. */
  max_requests_per_user: failClosed(int(0), 1),
  /** Cap of one run journal, in MB (1 MB at least). */
  run_journal_max_mb: decimal(64),
  /** Provider types an account that is not an administrator may add as a personal connector; absent or unreadable: none. */
  allowed_provider_types: list(TEXT_FORM, "expected text"),
  compression: section({
    enabled: flag(true),
    keep_recent_turns: int(6),
    keep_bridge_turns: int(3),
    external_model: text(""),
    endpoint_url: text(""),
    endpoint_model: text(""),
    endpoint_timeout_sec: int(120),
    max_per_chat: int(12),
  }),
  compaction: section({
    buffer_tokens: int(0),
    partial_target_ratio: decimal(0.6),
    threshold_pct: int(0),
    threshold_tokens: int(0),
    per_run_max: int(8),
  }),
  prune: section({ enabled: flag(true), protect_tokens: int(0), min_tokens: int(0), every_iters: int(10) }),
  thinking: section({ history_max_chars: int(400_000) }),
  task: section({
    enabled: flag(true),
    child_timeout_s: int(3600),
    subagent_depth: int(1),
    resume_ttl_s: int(21600),
    resume_max: int(200),
    max_iters: section({
      explore: int(60),
      general: int(80),
      custom: intOrUnset(),
      implement: int(100),
      verify: int(60),
      web: int(60),
      pr: int(40),
    }),
  }),
  // Debug capture keeps request bodies: an unreadable value turns it off.
  debug: section({
    enabled: guardFlag(true, false),
    max_entries: int(500),
    max_body_chars: int(100000),
  }),
});

const vision = section({
  endpoint_url: text(""),
  format: text("omniparser"),
  prompt: text(""),
  model: text(""),
  passes: int(2),
  timeout_sec: int(30),
  a11y_skip_min: int(12),
  /** Handed as is to the desktop detection code, which reads the mapping itself (a null entry overrides a preset). */
  response_map: z.preprocess(
    absentWhenUnset,
    tableRole(z.record(z.string(), z.unknown(), { error: "expected an object" })).default({}),
  ),
});

const desktop = section({
  agent_timeout_sec: int(30),
  transport_retries: int(1),
  // Frames of an unknown owner refused: an unreadable value keeps the check.
  frame_strict_owner: guardFlag(true, true),
  act_settle_quiet_ms: int(350),
  act_settle_poll_ms: int(200),
  screenshot_format: text("png"),
  screenshot_quality: int(85),
  max_elements: int(0),
  max_elements_chat: int(0),
  observe_scope: text("focus"),
  tool_result_max_chars: int(60000),
  tool_result_max_tokens: int(0),
  expose_raw_tools: flag(false),
  disable_shell: guardFlag(false, true),
  targets: desktopTargets,
});

/** Personal tool tokens: a key that does not parse takes the most restrictive value (tokens off, no family, one day, one token); a limit `null` or blank is unset; `tools_families: null` means every external family. */
const mcpTokens = section({
  tools_enabled: guardFlag(true, false),
  tools_families: failClosed(z.preprocess(absentWhenNull, TEXT_LIST_FORMS.nullable().default(null)), []),
  max_days: failClosed(int(90), 1),
  max_per_user: failClosed(int(20), 1),
});

const mcp = section({
  tokens: mcpTokens,
  tools_cache_ttl_sec: decimal(360),
  /** External entries of mcp.json that the console turned off, by name. */
  servers_off: list(TEXT_FORM, "expected text"),
  local_host: text("127.0.0.1"),
  local_port: int(8765),
  local_servers: localServers,
  allowed_origins: originList(),
  local_token: text(""),
  local_url: text(""),
  local_tool_families: text("all"),
  local_client_tokens: table(TEXT_FORM),
});

/** The server of a database: engine, address, base, account and TLS mode. */
const databaseServer = {
  backend: text("sqlite"),
  host: text("127.0.0.1"),
  port: int(0),
  name: text("elpis"),
  user: text("elpis"),
  /** A JSON boolean is a plausible hand-written mode: false is no TLS, true is encrypted. */
  tls: failClosed(
    z.preprocess(
      absentWhenUnset,
      z
        .union([TEXT_FORM, z.boolean().transform((on) => (on ? "require" : "off"))], {
          error: "expected text or a boolean",
        })
        .default("off"),
    ),
    "require",
  ),
};

/** Target saved without a switch (`null`: none); absent, unset or an empty object is none. */
const pendingTarget = z.preprocess(
  (v: unknown) => (isUnset(v) || (isPlainObject(v) && Object.keys(v).length === 0) ? undefined : v),
  z.object(databaseServer, { error: "expected an object" }).nullable().default(null),
);

const database = section({
  ...databaseServer,
  pool_max: int(8),
  timeout: decimal(60),
  generation: int(0),
  pending: pendingTarget,
});

/** Default share of a sandbox quota one import may take, in percent. */
export const SANDBOX_IMPORT_MAX_PCT_DEFAULT = 60;

/** An AX site alias: text, or an integer written as a number; the key is the port it stands for. */
const SITE_ALIAS = z.union([TEXT_FORM, z.number().refine(Number.isSafeInteger).transform(String)], {
  error: "expected text",
});

const app = section({
  /** Data folder paths (`db_path`, `memory_dir`, `sandbox_dir`): retired, see `RETIRED_PATH_KEYS`. */
  db_path: text("user_db/app.db"),
  max_recent_chats: int(100),
  max_upload_mb: int(50),
  memory_dir: text("user_db/memoire"),
  sandbox_dir: text("user_sandboxes"),
  /** Origins of cross-origin requests: the web app takes the list form only, the MCP endpoints a text or a list (`namedOrigins`). */
  cors_origins: originsAsWritten(),
  session_secret: text(""),
  /** Legacy Fernet master key text, as written (its derivation trims it); a value that is not text is unreadable: the key is refused, never replaced by the key file. */
  encryption_key: unreadableMarked(textAsWritten(""), "expected text"),
  sandbox_import_max_pct: int(SANDBOX_IMPORT_MAX_PCT_DEFAULT),
  /** Snapshots kept per account (the oldest are pruned beyond it; the reader clamps it to 1..50): a value that does not read keeps the most, never prunes more. */
  sandbox_max_snapshots: failClosed(int(10), 50),
  /** Port to site name, for the AX memory; an entry that is null, blank or not text is no alias. */
  ax_site_aliases: table(SITE_ALIAS),
  /** AX memory: every IPv4 address stands for the same site (the port alone names it). */
  ax_dedup_any_ip: flag(false),
  /** Megabytes the sandbox of an account may hold, unless its rights say otherwise; 0 or less is unlimited. */
  sandbox_quota_mb: int(5120),
  context_config_path: text("packages/config/context_config.json"),
  system_prompts: section({
    default: text("apps/core/systems/CHATBOT_SYSTEM.md"),
    ax_memory_header: text("apps/core/systems/AX_MEMORY_HEADER.md"),
    compressor: text("apps/core/systems/COMPRESSOR_SYSTEM.md"),
  }),
});

/** The browser's local-network allowlist: a list of texts or text split on white space and commas. An element or a value of another form makes the list `UNREADABLE` (traced), which the browser reads as a list that matches nothing. */
const ALLOWLIST_ERROR = "expected a list of texts or text";
const ALLOWLIST_FORMS = z
  .union(
    [
      TEXT_FORM.transform((s) => s.split(/[,\p{White_Space}]+/u).filter((entry) => entry !== "")),
      z
        .array(z.union([UNSET_ELEMENT, TEXT_FORM], { error: ALLOWLIST_ERROR }), { error: ALLOWLIST_ERROR })
        .transform((items) => items.filter((item) => item !== null).map(trimWhiteSpace)),
    ],
    { error: ALLOWLIST_ERROR },
  )
  .default([]);

const browser = section({
  url_allowlist: unreadableMarked(z.preprocess(absentWhenUnset, ALLOWLIST_FORMS), ALLOWLIST_ERROR),
  /** Minutes without a call before a sandbox's browser service stops. */
  sandbox_idle_minutes: decimal(15),
  /** Retired keys: the tool host reports once that they are ignored. */
  mode: z.unknown().optional(),
  sandbox_users: z.unknown().optional(),
});

const maintenance = section({
  metrics_retention_days: int(90),
  usage_events_retention_days: int(180),
  session_messages_retention_days: int(180),
  tool_metrics_retention_days: int(90),
  routine_runs_retention_days: int(180),
  hour: int(6),
});

/** Remote backup target and schedule; clamps and trims are applied by the reader (`ops/remote-backup.ts`). */
const backupRemote = section({
  /** Sending is on: an unreadable value keeps it off. */
  enabled: guardFlag(false, false),
  connector: text("sftp"),
  scope: text("full"),
  host: text(""),
  port: int(22),
  user: text(""),
  remote_path: text(""),
  dest_path: text(""),
  /** Host key checking: an unreadable value keeps it on. */
  strict_host_key_checking: guardFlag(true, true),
  schedule_enabled: flag(false),
  schedule_every: int(1),
  schedule_unit: text("days"),
  key_path: text(""),
  known_hosts: text(""),
  timeout_sec: int(300),
  include_audit: flag(false),
});

const backup = section({ include_audit: flag(true), remote: backupRemote });

const metrics = section({
  timezone: text(""),
  /** Token a scraper presents to read the metrics page; empty means scraping is off. */
  scrape_token: text(""),
  business_hours: section({ start: int(8), end: int(19), days: text("1,2,3,4,5") }),
});

const security = section({
  session: section({
    cookie_name: text("mcpwebui_session"),
    same_site: failClosed(choice(["lax", "strict", "none"], "lax"), "strict"),
    https_only: guardFlag(false, true),
    max_age_sec: int(86400),
    idle_timeout_sec: failClosed(int(0), 1),
    global_min_ts: failClosed(decimal(0), Number.MAX_SAFE_INTEGER),
  }),
  https: section({
    enabled: httpsSwitch(),
    main_port: int(443),
    admin_port: int(8443),
  }),
  // Password rules: an unreadable value is never weaker than the default (a minimum length of 12, each class required).
  password_policy: section({
    min_length: failClosed(int(0), 12),
    require_uppercase: guardFlag(false, true),
    require_lowercase: guardFlag(false, true),
    require_numbers: guardFlag(false, true),
    require_special: guardFlag(false, true),
  }),
  /** Content security policy of the application pages, exactly as the console writes it; any other value enforces it. */
  csp: failClosed(
    z.preprocess(
      absentWhenUnset,
      z
        .enum(["enforce", "report-only", "off"], { error: "expected one of enforce, report-only, off" })
        .default("enforce"),
    ),
    "enforce",
  ),
  /** Security log retention, hold and forwarding: read by apps/core/src/audit-log with the rules its console edit and its retention pass apply to the file. */
  audit: z.unknown().optional(),
});

/** Group ids that open the image engine to administrators only: no group has the id 0. */
const ADMINS_ONLY = [0];
/** An id of the `groups` list: a safe integer or integer text; any other element stays in place as null, so that the list still says some group was asked. */
const GROUP_ELEMENT = failClosed(
  z.union(
    [z.number().refine(Number.isSafeInteger), textAs(integerFromText, "expected a group id"), z.null()],
    { error: "expected a group id" },
  ),
  null,
);

/** Groups allowed to use a feature: an empty or absent list is open to everyone; a list that names groups but holds no usable id (the first 200 are read), and any form but a list, is administrators only. */
const allowedGroups = failClosed(
  z.preprocess(
    absentWhenUnset,
    z
      .array(GROUP_ELEMENT, { error: "expected a list of group ids" })
      .transform((items) => {
        const ids = [...new Set(items.slice(0, 200).flatMap((id) => (id !== null && id > 0 ? [id] : [])))];
        return items.length > 0 && ids.length === 0 ? ADMINS_ONLY : ids;
      })
      .default([]),
  ),
  ADMINS_ONLY,
);

/** Image generation: the service address and limits (`api_key_enc` is the legacy encrypted key, only reported), and who may use it. */
const image = section({
  enabled: guardFlag(false, false),
  provider: choice(["sdcpp", "openai"], "sdcpp"),
  // An address that cannot be read is no address: the engine is not ready.
  url: failClosed(text(""), ""),
  model: text(""),
  api_key_enc: text(""),
  verify: failClosed(flag(true), true),
  ca_pem: failClosed(text(""), ""),
  timeout_sec: int(180),
  max_concurrent: failClosed(int(1), 1),
  max_n: failClosed(int(4), 1),
  max_side: failClosed(int(2048), 256),
  default_side: int(1024),
  size_policy: failClosed(choice(["free", "fixed"], "free"), "fixed"),
  sizes: list(TEXT_FORM, "expected text"),
  edit_mode: choice(["init", "ref"], "init"),
  keep_per_user: int(50),
  groups: allowedGroups,
  tool_max_calls: failClosed(int(4), 1),
  enhance_enabled: flag(true),
});

/** Video engine of the Studio: a sd-server running a video model, open to the accounts that have images. */
const video = section({
  enabled: guardFlag(false, false),
  url: failClosed(text(""), ""),
  verify: failClosed(flag(true), true),
  ca_pem: failClosed(text(""), ""),
  timeout_sec: int(3600),
  max_side: failClosed(int(1280), 256),
  max_seconds: failClosed(int(5), 1),
});

/** Speech services: `stt` (dictation) and `tts` (read aloud) each have an address (an unreadable one is no address: the service is off), a dialect, limits and TLS verification. */
const voiceService = {
  endpoint_url: failClosed(text(""), ""),
  model: text(""),
  token: text(""),
  timeout_sec: int(30),
  verify: failClosed(flag(true), true),
};
const voice = section({
  enabled: guardFlag(false, false),
  stt: section({
    ...voiceService,
    format: choice(["whisper.cpp", "openai", "llama-audio"], "whisper.cpp"),
    language: text(""),
    prompt: text(""),
    logprob_min: decimal(-1),
    max_upload_mb: failClosed(int(10), 1),
    max_utterance_sec: failClosed(int(30), 3),
    max_concurrent: failClosed(int(1), 1),
  }),
  tts: section({
    ...voiceService,
    format: choice(["elpis-tts", "piper-http", "openai"], "elpis-tts"),
    voice: text("fr_FR-siwis-medium"),
    speed: decimal(1),
    max_chars: failClosed(int(4000), 200),
    max_concurrent: failClosed(int(2), 1),
  }),
});

/** Data folder paths that live in `.env`: their config.json key is read only when the variable is unset, with a warning unless it holds the default, until 0.6.0 (`./elpis configure` moves it to `.env`). Key, variable, default (`null`: computed). */
export const RETIRED_PATH_KEYS: readonly (readonly [
  key: string,
  variable: string,
  defaultPath: string | null,
])[] = [
  ["app.db_path", "APP_DB_PATH", "user_db/app.db"],
  ["app.memory_dir", "APP_MEMORY_DIR", "user_db/memoire"],
  ["app.sandbox_dir", "APP_SANDBOX_DIR", "user_sandboxes"],
  ["skills.dir", "APP_SKILLS_DIR", "user_db/global_skills"],
  ["skills.user_dir", "APP_USER_SKILLS_DIR", null],
  ["skins.dir", "APP_SKINS_DIR", null],
  ["office_preview.cache_dir", "APP_OFFICE_CACHE_DIR", null],
];

/** Keys of config.json read by this package; unknown keys are dropped from the view (writers keep the raw file). */
export const configFileSchema = z.object({
  llama,
  llm,
  vision,
  desktop,
  mcp,
  database,
  app,
  browser,
  maintenance,
  backup,
  metrics,
  tools: section({
    git: section({ timeout_s: int(60) }),
    /** Default mode of each approval rule, for the accounts that have not chosen. */
    confirm: section({
      network_lan: choice(CONFIRM_MODES, "ask"),
      network_internet: choice(CONFIRM_MODES, "allow"),
      git_push: choice(CONFIRM_MODES, "ask"),
      desktop_control: choice(CONFIRM_MODES, "ask"),
      browser_login: choice(CONFIRM_MODES, "ask"),
      mcp_destructive: choice(CONFIRM_MODES, "ask"),
      // The memory keeps its history and a skill its previous version: both come back.
      memory_skills: choice(CONFIRM_MODES, "allow"),
    }),
  }),
  /** Sub-agents of the `task` tool: per-type read-only and thinking choices, per-turn caps, background timeout; the core applies the bounds and the thinking budget's default. */
  agents: section({
    read_only: section({ defaults: table(JSON_BOOLEAN), forced: table(JSON_BOOLEAN) }),
    max_tasks_per_turn: int(12),
    max_child_tokens_per_turn: int(0),
    thinking: section({
      defaults: table(z.enum(["off", "on", "inherit"], { error: "expected one of off, on, inherit" })),
    }),
    thinking_budget_tokens: intOrUnset(),
    background_timeout_s: int(3600),
    // An agent may receive the account's web session: an unreadable value allows none.
    user_browser_session_allowed: failClosed(z.preprocess(absentWhenNull, JSON_BOOLEAN.default(true)), false),
  }),
  /** Routines: groups allowed (open when empty, administrators always), concurrent runs per account, minutes a due run waits for a free slot (0: skipped at once), public webhooks, local tool categories a routine may not use (`UNREADABLE` when the list does not read: every category). */
  routines: section({
    groups: allowedGroups,
    slots_per_account: failClosed(int(5), 1),
    wait_max_minutes: int(15),
    public_webhooks: failClosed(flag(true), false),
    denied_tool_categories: unreadableMarked(list(TEXT_FORM, "expected text"), "expected a list of texts"),
  }),
  /** Editor previews of Office files: size and cache limits (`max_mb`: megabytes per format). */
  office_preview: section({
    /** Retired, see `RETIRED_PATH_KEYS`. */
    cache_dir: text(""),
    max_mb: table(DECIMAL_FORMS),
    xlsx_max_rows: int(200_000),
    cache_mb: int(2048),
    cache_user_mb: int(512),
    cache_ttl_days: int(14),
  }),
  skills: section({
    /** `dir` and `user_dir`: retired, see `RETIRED_PATH_KEYS`. */
    dir: text("user_db/global_skills"),
    user_dir: textOrUnset(),
    char_budget: int(12000),
    index_budget: int(8000),
  }),
  skins: section({
    /** Retired, see `RETIRED_PATH_KEYS`. */
    dir: textOrUnset(),
    // Per-skin choices: an entry that does not read is off (declared, so never the skin's own default).
    enabled: table(z.preprocess(offUnlessReadable, BOOLEAN_FORMS), { keepUnsetEntries: true }),
    // The empty text is a value (the slate skin has the empty id).
    default: textAsWritten(null),
    // Every account gets `default`; its own choice stays stored.
    enforced: flag(false),
    // Personal skins: an unreadable value turns them off and allows none.
    user_custom: guardFlag(true, false),
    user_max: failClosed(int(10), 0),
  }),
  memory: section({ enabled: flag(true), memory_char_limit: int(2200), user_char_limit: int(1375) }),
  welcome: section({
    /** Welcome image stored by the console (a data URI), served at its own address. */
    image_b64: text(""),
    scene: section({
      mascottes_on: flag(true),
      mascottes_actives: list(TEXT_FORM, "expected text"),
      // The empty text is a value (no default mascot).
      mascotte_defaut: textAsWritten(null),
    }),
  }),
  /** Application name and logo (a data URI stored by the console, also the assistant's avatar). */
  app_info: section({ name: text(""), logo_b64: text("") }),
  /** Interface language of the instance (sign-in page, accounts with no choice) and whether languages in progress are offered. */
  i18n: section({ default_language: language(DEFAULT_INSTANCE_LANGUAGE), preview: flag(false) }),
  /** Sign-in through identity providers: read by apps/core/src/identity, which validates it as the console's writes do. */
  auth: z.unknown().optional(),
  security,
  image,
  video,
  voice,
  features: table(BOOLEAN_FORMS),
  executors,
});

export type ConfigFile = z.output<typeof configFileSchema>;
export type ExecutorsSection = ConfigFile["executors"];
export type NetworkGroupEntry = ExecutorsSection["network_groups"][number];
export type NetworkProfileEntry = ExecutorsSection["network_profiles"][number];
export type LocalToolsOverride = NonNullable<NonNullable<ConfigFile["mcp"]["local_servers"]>["local-tools"]>;

/** A key that fell back: its path down to the last declared key (never a table key, never the value) and why. */
export interface ConfigFallback {
  readonly path: string;
  readonly reason: string;
  readonly restrictive: boolean;
}

interface ParsedConfigFile {
  readonly file: ConfigFile;
  readonly fallbacks: readonly ConfigFallback[];
}

type Segment = PropertyKey;
type AnySchema = z.core.$ZodType;

/** The schema itself under the wrappers this file uses (unset handling, defaults, transforms). */
function core(schema: AnySchema): AnySchema {
  if (schema instanceof z.ZodPipe) return core(schema.in instanceof z.ZodTransform ? schema.out : schema.in);
  if (
    schema instanceof z.ZodDefault ||
    schema instanceof z.ZodPrefault ||
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable
  )
    return core(schema.unwrap());
  return schema;
}

/** Schema one step down `segment`, or undefined below a table key or a free-form value. */
function child(schema: AnySchema, segment: Segment): AnySchema | undefined {
  const s = core(schema);
  if (s instanceof z.ZodUnion) {
    for (const option of s.options) {
      const found = child(option, segment);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (s instanceof z.ZodObject && typeof segment === "string" && Object.hasOwn(s.shape, segment))
    return s.shape[segment];
  if (s instanceof z.ZodArray && typeof segment === "number") return s.element;
  return undefined;
}

/** Path of an issue down to its last declared key of `root`: a table key or a list index is data, not a name. */
function declaredPath(root: AnySchema, path: readonly Segment[]): string {
  const names: string[] = [];
  let schema: AnySchema | undefined = root;
  for (const segment of path) {
    if (typeof segment !== "string" || schema === undefined || !(core(schema) instanceof z.ZodObject)) break;
    schema = child(schema, segment);
    if (schema === undefined) break;
    names.push(segment);
  }
  return names.join(".");
}

function restrictiveValue(root: AnySchema, path: readonly Segment[]): { value: unknown } | undefined {
  let schema: AnySchema | undefined = root;
  for (const segment of path) schema = schema === undefined ? undefined : child(schema, segment);
  const role = schema === undefined ? undefined : KEY_ROLES.get(schema);
  return role !== undefined && "restrictive" in role ? { value: role.restrictive } : undefined;
}

/** Copy of a JSON value (an own "__proto__" key stays an own key). */
export function copyJson(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(copyJson);
  if (isPlainObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copyJson(x)]));
  return v;
}

/** Writes `value` at `path` of `root` (a copy); one machine written alone under `desktop.targets` is its element 0. */
function replaceAt(root: Record<string, unknown>, path: readonly Segment[], value: unknown): void {
  let node: unknown = root;
  for (const [i, segment] of path.entries()) {
    const last = i === path.length - 1;
    if (Array.isArray(node) && typeof segment === "number") {
      if (last) node[segment] = value;
      else node = node[segment];
    } else if (isPlainObject(node) && typeof segment === "string") {
      if (last) node[segment] = value;
      else node = node[segment];
    } else if (!(isPlainObject(node) && segment === 0)) return;
  }
}

/** Every path read as a section (an object of declared keys), for `recordReads`. */
function sectionPaths(shape: Readonly<Record<string, AnySchema>>, prefix: string): string[] {
  return Object.entries(shape).flatMap(([key, schema]) => {
    const inner = core(schema);
    if (KEY_ROLES.get(schema)?.section !== true || !(inner instanceof z.ZodObject)) return [];
    return [`${prefix}${key}`, ...sectionPaths(inner.shape, `${prefix}${key}.`)];
  });
}

const SECTION_PATHS: ReadonlySet<string> = new Set(sectionPaths(configFileSchema.shape, ""));

/** Tables of `raw` holding an own `__proto__` key, which the schema drops: listed so that nothing is dropped silently. */
function prototypeKeys(raw: unknown, schema: AnySchema, path: readonly string[]): ConfigFallback[] {
  if (!isPlainObject(raw)) return [];
  const inner = core(schema);
  const here =
    KEY_ROLES.get(inner)?.table === true && Object.hasOwn(raw, "__proto__")
      ? [{ path: path.join("."), reason: "a key named __proto__ is not read", restrictive: false }]
      : [];
  if (!(inner instanceof z.ZodObject)) return here;
  const below = Object.entries(inner.shape).flatMap(([key, child]) =>
    Object.hasOwn(raw, key) ? prototypeKeys(raw[key], child, [...path, key]) : [],
  );
  return [...here, ...below];
}

/** The value an issue asks the parse to write in place of the one it read (a fraction's integer part). */
function replacementOf(issue: z.core.$ZodIssue): { value: unknown } | undefined {
  const params: unknown = issue.code === "custom" ? issue.params : undefined;
  return isPlainObject(params) && Object.hasOwn(params, "replacement")
    ? { value: params["replacement"] }
    : undefined;
}

/** A JSON file read through `schema`: a typed, deep-frozen view; an unreadable key takes its default (its restrictive value on a protection, or the value its issue gives), an unreadable list or table entry is left out, and each is listed in `fallbacks`. */
export function parseJsonFile<S extends z.ZodObject>(
  raw: unknown,
  schema: S,
  name: string,
): { readonly file: z.output<S>; readonly fallbacks: readonly ConfigFallback[] } {
  const fallbacks: ConfigFallback[] = [];
  let input: unknown = copyJson(raw);
  if (!isPlainObject(input)) {
    fallbacks.push({ path: "", reason: "expected an object", restrictive: false });
    input = {};
  }
  fallbacks.push(...prototypeKeys(input, schema, []));
  const first = schema.safeParse(input);
  if (first.success) return { file: deepFreeze(first.data), fallbacks };
  const copy = isPlainObject(input) ? input : {};
  for (const issue of first.error.issues) {
    const replacement = replacementOf(issue);
    const restrictive = replacement === undefined ? restrictiveValue(schema, issue.path) : undefined;
    fallbacks.push({
      path: declaredPath(schema, issue.path),
      reason: issue.message,
      restrictive: restrictive !== undefined,
    });
    replaceAt(copy, issue.path, (replacement ?? restrictive)?.value ?? null);
  }
  const second = schema.safeParse(copy);
  if (second.success) return { file: deepFreeze(second.data), fallbacks };
  throw new Error(
    `[config] ${name} schema: ${declaredPath(schema, second.error.issues[0]?.path ?? [])} still fails after its fallback`,
  );
}

/** The only config.json parser (see `parseJsonFile`). */
export function parseConfigFile(raw: unknown): ParsedConfigFile {
  return parseJsonFile(raw, configFileSchema, "config.json");
}

/** View of `file` that adds the dotted path of each key read to `reads` (sections are walked, not recorded): `BOOT_READ_PATHS`. */
export function recordReads<T extends object>(file: T, reads: Set<string>, prefix = ""): T {
  return new Proxy(
    { ...file },
    {
      get(target, key): unknown {
        const value: unknown = Reflect.get(target, key);
        if (typeof key !== "string") return value;
        const path = `${prefix}${key}`;
        if (SECTION_PATHS.has(path) && typeof value === "object" && value !== null)
          return recordReads(value, reads, `${path}.`);
        reads.add(path);
        return value;
      },
    },
  );
}

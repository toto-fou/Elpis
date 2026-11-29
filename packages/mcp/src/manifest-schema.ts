// SPDX-License-Identifier: MIT
/** packages/mcp/src/manifest-schema.ts — the `mcp.json` manifest: one schema per item (server, host, placement, version), the published JSON Schema generated from them, and the item reader that tolerates what a hand-written file may still hold. */
import { z } from "zod";

export const SERVER_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const MANIFEST_SCHEMA_ID = "https://elpis.local/schemas/mcp.schema.json";

export const TYPE_ALIASES = [
  "http",
  "streamable-http",
  "streamable_http",
  "streamablehttp",
  "sse",
  "stdio",
  "inprocess",
  "in-process",
  "remote",
  "local",
] as const;

const text = z.string();
/** A command-line word or a header/variable value: text, or a finite number written as a number (read as its text); `null` leaves the key unset. */
const word = z.union([text, z.number()], { error: "expected text or a number" });
const wordMap = z.record(z.string(), z.union([word, z.null()]));

const familyList = z
  .union([z.array(text), text.describe("grammar all / a,b / all,-x"), z.boolean()])
  .meta({ id: "familyList" });

const serveSchema = z
  .strictObject({
    transport: z.enum(["streamable-http", "http", "sse", "stdio"]).optional(),
    host: text.optional(),
    port: z.int().min(1).max(65535).optional(),
    transports: z
      .array(z.enum(["http", "streamable-http", "sse"]))
      .optional()
      .describe("Transports served simultaneously by the host (default: http + sse)."),
  })
  .meta({ id: "serve" });

const fallbackSchema = z
  .union([
    z.strictObject({
      type: z.literal("stdio").optional(),
      command: text,
      args: z.array(word).optional(),
      env: wordMap.optional(),
    }),
    z.literal(false),
  ])
  .describe("Stdio fallback. Absent on a network toolhost entry = derived; false = none.");

const xElpisSchema = z.strictObject({
  role: z.enum(["toolhost", "app", "external"]).optional(),
  identity: z.enum(["meta", "token"]).optional(),
  families: familyList.optional(),
  default_on: familyList.optional(),
  opencode: z.unknown().optional().describe("Ignored (Remote code removed)"),
  sandbox: text.optional(),
  fallback: fallbackSchema.optional(),
  prompt_fragments: z.record(z.string(), text).optional(),
  host: text.optional().describe("Key in toolHosts / sandboxHosts."),
  serve: serveSchema.optional(),
});

export const serverEntrySchema = z
  .object({
    type: z.enum(TYPE_ALIASES).optional(),
    url: text.optional(),
    headers: wordMap.optional(),
    command: text.optional(),
    args: z.array(word).optional(),
    env: wordMap.optional(),
    description: text.optional(),
    enabled: z.boolean().optional(),
    "x-elpis": xElpisSchema.optional(),
  })
  .meta({ id: "server" });
export type ServerEntryFields = z.output<typeof serverEntrySchema>;

export const hostSchema = z.object({
  url: text.optional(),
  token: text.optional(),
  relay: z
    .boolean()
    .optional()
    .describe(
      "main relays /api/sandbox/*, /api/terminal/*, /ws/terminal*, captures and frames to this host, even on loopback",
    ),
  families: familyList.optional(),
  serve: serveSchema.optional(),
});
export type HostDescriptor = z.output<typeof hostSchema>;

export const placementSchema = z.object({
  strategy: z.enum(["single", "by_user", "by_family"]).optional(),
  host: text.optional(),
});
export type Placement = z.output<typeof placementSchema>;

export const versionSchema = z.int().min(1);

const servers = z.record(z.string().regex(SERVER_NAME_PATTERN), serverEntrySchema).meta({ id: "servers" });

/** The whole file, for the published JSON Schema; the reader parses it item by item. */
const manifestFileSchema = z.object({
  $schema: text.optional(),
  version: versionSchema.optional(),
  mcpServers: servers.optional(),
  servers: servers.optional(),
  sandboxHosts: z.record(z.string(), hostSchema).optional(),
  toolHosts: z
    .record(z.string(), hostSchema)
    .optional()
    .describe("Tool hosts (alias of sandboxHosts): origin, service token, serve block."),
  placement: placementSchema.optional(),
});

/** The published `docs/schemas/mcp.schema.json`. */
export function manifestJsonSchema(): Record<string, unknown> {
  const { $schema, ...rest } = z.toJSONSchema(manifestFileSchema, { target: "draft-2020-12", io: "input" });
  return {
    $schema,
    $id: MANIFEST_SCHEMA_ID,
    title: "mcp.json manifest — default tool servers (Elpis)",
    description:
      "MCP clients' mcpServers format plus an x-elpis extension per entry. One tool family = one entry = one endpoint per transport. At least one of mcpServers and servers is expected.",
    ...rest,
  };
}

// ── Item reader ──────────────────────────────────────────────────────────────

/** A place in an item whose problems never refuse it: the offending value is left out (or the whole block when `cutAtPrefix`), with a warning, and its default applies. */
interface Tolerated {
  prefix: readonly string[];
  cutAtPrefix?: boolean;
}

export const ENTRY_TOLERATED: readonly Tolerated[] = [
  { prefix: ["type"] },
  { prefix: ["description"] },
  { prefix: ["x-elpis", "role"] },
  { prefix: ["x-elpis", "identity"] },
  { prefix: ["x-elpis", "families"] },
  { prefix: ["x-elpis", "default_on"] },
  { prefix: ["x-elpis", "prompt_fragments"] },
  { prefix: ["x-elpis", "serve"] },
  { prefix: ["x-elpis", "fallback"], cutAtPrefix: true },
];
export const HOST_TOLERATED: readonly Tolerated[] = [
  { prefix: ["relay"] },
  { prefix: ["families"] },
  { prefix: ["serve"] },
];
export const PLACEMENT_TOLERATED: readonly Tolerated[] = [{ prefix: ["strategy"] }];

type Path = PropertyKey[];

export function showPath(path: readonly PropertyKey[]): string {
  return path.map((p) => String(p)).join("/");
}

function toleranceOf(path: Path, tolerated: readonly Tolerated[]): Tolerated | null {
  return tolerated.find((t) => t.prefix.every((p, i) => path[i] === p)) ?? null;
}

function isPlain(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function removeAt(root: unknown, path: Path): void {
  let node = root;
  for (const p of path.slice(0, -1)) {
    if (!isPlain(node) && !Array.isArray(node)) return;
    node = (node as Record<PropertyKey, unknown>)[p];
  }
  const last = path[path.length - 1];
  if (Array.isArray(node) && typeof last === "number") node.splice(last, 1);
  else if (isPlain(node) && last !== undefined) Reflect.deleteProperty(node, last);
}

type ItemRead<T> = { ok: true; value: T; warnings: string[] } | { ok: false; reasons: string[] };

const MAX_REPAIRS = 32;

/** Parses one item; a tolerated problem is repaired on a copy and reported, any other problem refuses the item (reasons name the path, never the value). The input is never changed. */
export function readItem<S extends z.ZodType>(
  schema: S,
  raw: unknown,
  where: Path,
  tolerated: readonly Tolerated[],
): ItemRead<z.output<S>> {
  const copy: unknown = structuredClone(raw);
  const warnings: string[] = [];
  for (let attempt = 0; attempt <= MAX_REPAIRS; attempt++) {
    const parsed = schema.safeParse(copy);
    if (parsed.success) return { ok: true, value: parsed.data, warnings };
    const refusing = parsed.error.issues.filter(
      (i) => i.code !== "unrecognized_keys" && toleranceOf(i.path, tolerated) === null,
    );
    if (refusing.length > 0)
      return { ok: false, reasons: refusing.map((i) => `${showPath([...where, ...i.path])} : ${i.message}`) };
    const issue = parsed.error.issues[0];
    if (issue === undefined) return { ok: false, reasons: [`${showPath(where)} : unreadable`] };
    if (issue.code === "unrecognized_keys") {
      for (const key of issue.keys) removeAt(copy, [...issue.path, key]);
      warnings.push(
        `${showPath([...where, ...issue.path])} : unknown key ignored (${issue.keys.join(", ")})`,
      );
    } else {
      const t = toleranceOf(issue.path, tolerated);
      const cut = issue.path.slice(0, t?.cutAtPrefix ? t.prefix.length : issue.path.length);
      removeAt(copy, cut);
      warnings.push(`${showPath([...where, ...cut])} : ignored (${issue.message})`);
    }
  }
  return { ok: false, reasons: [`${showPath(where)} : too many problems`] };
}

// ── Spellings a hand-written file may use, read before the schema sees the item ──

interface Prepared {
  value: unknown;
  notes: string[];
}

/** The object without its `null` keys (null reads as unset), and the same inside the sub-objects named. */
export function withoutNulls(raw: unknown, nested: readonly string[] = []): unknown {
  if (!isPlain(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === null) continue;
    Object.defineProperty(out, k, {
      value: nested.includes(k) ? withoutNulls(v, nested) : v,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

const SERVE_ALIASES: Readonly<Record<string, string>> = {
  streamable_http: "streamable-http",
  streamablehttp: "streamable-http",
};

/** Lower-cases a text key of `o` (trimmed), noting the change. */
function lowered(o: Record<string, unknown>, key: string, where: string, notes: string[]): void {
  const v = o[key];
  if (typeof v !== "string") return;
  const next = v.trim().toLowerCase();
  if (next !== v) {
    o[key] = next;
    notes.push(`${where}/${key} : read in lower case`);
  }
}

/** A `{name, value}` pair list read as a table (names are text, values text, numbers or null; a pair that is not of that form is left out, with a warning); an empty list is an empty table. */
function pairsAsTable(o: Record<string, unknown>, key: string, where: string, notes: string[]): void {
  const v = o[key];
  if (!Array.isArray(v)) return;
  const pairs: [string, unknown][] = [];
  v.forEach((item, i) => {
    const value = isPlain(item) ? (item["value"] ?? null) : null;
    const valid =
      isPlain(item) &&
      typeof item["name"] === "string" &&
      item["name"] !== "" &&
      (value === null || typeof value === "string" || typeof value === "number");
    if (valid) pairs.push([item["name"] as string, value]);
    else
      notes.push(
        `${where}/${key}/${i} : pair ignored (expected a text name and a text, number or empty value)`,
      );
  });
  o[key] = Object.fromEntries(pairs);
  if (v.length > 0) notes.push(`${where}/${key} : pair list read as a table`);
}

/** A table without the key `__proto__` (it cannot be kept), noting the loss. */
function withoutProtoKey(o: Record<string, unknown>, key: string, where: string, notes: string[]): void {
  const v = o[key];
  if (isPlain(v) && Object.hasOwn(v, "__proto__")) {
    const { ["__proto__"]: _dropped, ...rest } = v;
    void _dropped;
    o[key] = Object.fromEntries(Object.entries(rest));
    notes.push(`${where}/${key} : entry named __proto__ ignored`);
  }
}

function serveSpellings(serve: unknown, where: string, notes: string[]): unknown {
  if (!isPlain(serve)) return serve;
  const out = { ...serve };
  const fix = (t: unknown): unknown =>
    typeof t === "string" ? (SERVE_ALIASES[t.trim().toLowerCase()] ?? t.trim().toLowerCase()) : t;
  if (typeof out["transport"] === "string") {
    const next = fix(out["transport"]);
    if (next !== out["transport"]) notes.push(`${where}/transport : read as ${String(next)}`);
    out["transport"] = next;
  }
  if (Array.isArray(out["transports"])) {
    const next = out["transports"].map(fix);
    if (JSON.stringify(next) !== JSON.stringify(out["transports"]))
      notes.push(`${where}/transports : spelling normalised`);
    out["transports"] = next;
  }
  return out;
}

/** A server entry as the schema reads it: nulls unset, `type`/`role`/`identity` in lower case, pair lists as tables, `serve` spellings. */
export function prepareEntry(raw: unknown, name: string): Prepared {
  const notes: string[] = [];
  const base = withoutNulls(raw, ["x-elpis", "serve", "fallback"]);
  if (!isPlain(base)) return { value: base, notes };
  const out = { ...base };
  lowered(out, "type", name, notes);
  pairsAsTable(out, "headers", name, notes);
  pairsAsTable(out, "env", name, notes);
  withoutProtoKey(out, "headers", name, notes);
  withoutProtoKey(out, "env", name, notes);
  const xe = out["x-elpis"];
  if (isPlain(xe)) {
    const x = { ...xe };
    const at = `${name}/x-elpis`;
    lowered(x, "role", at, notes);
    lowered(x, "identity", at, notes);
    if (x["serve"] !== undefined) x["serve"] = serveSpellings(x["serve"], `${at}/serve`, notes);
    const fb = x["fallback"];
    if (isPlain(fb)) {
      const f = { ...fb };
      pairsAsTable(f, "env", `${at}/fallback`, notes);
      withoutProtoKey(f, "env", `${at}/fallback`, notes);
      x["fallback"] = f;
    }
    out["x-elpis"] = x;
  }
  return { value: out, notes };
}

/** A host as the schema reads it: nulls unset, `serve` spellings. */
export function prepareHost(raw: unknown, where: string): Prepared {
  const notes: string[] = [];
  const base = withoutNulls(raw, ["serve"]);
  if (!isPlain(base)) return { value: base, notes };
  const out = { ...base };
  if (out["serve"] !== undefined) out["serve"] = serveSpellings(out["serve"], `${where}/serve`, notes);
  return { value: out, notes };
}

/** The placement as the schema reads it: nulls unset, a whole `host` number read as its digits. */
export function preparePlacement(raw: unknown): Prepared {
  const notes: string[] = [];
  const base = withoutNulls(raw);
  if (!isPlain(base)) return { value: base, notes };
  const out = { ...base };
  if (typeof out["host"] === "number" && Number.isSafeInteger(out["host"])) {
    out["host"] = String(out["host"]);
    notes.push("placement/host : whole number read as its digits");
  }
  return { value: out, notes };
}

/** Keys of `raw` the schema does not name (a parsed copy drops them). */
export function unknownKeys(schema: { shape: object }, raw: unknown): string[] {
  if (!isPlain(raw)) return [];
  const known = new Set(Object.keys(schema.shape));
  return Object.keys(raw).filter((k) => !known.has(k));
}

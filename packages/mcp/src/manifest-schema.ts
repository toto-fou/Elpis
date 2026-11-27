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
/** A command-line word or a header/variable value: text, or a whole number written as a number; `null` leaves the key unset. */
const word = z.union([text, z.int()]);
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

/** Keys whose problems never refuse the item: the key (or element) is left out, with a warning, and its default applies. */
const TOLERATED = new Set([
  "type",
  "role",
  "identity",
  "families",
  "default_on",
  "prompt_fragments",
  "serve",
  "relay",
  "strategy",
  "fallback",
]);

type Path = PropertyKey[];

export function showPath(path: readonly PropertyKey[]): string {
  return path.map((p) => String(p)).join("/");
}

function isTolerated(path: Path): boolean {
  return path.some((p) => typeof p === "string" && TOLERATED.has(p));
}

/** How deep an offending value is cut: the whole `fallback` object (a half-read command is never kept), otherwise the offending key or element. */
function cutDepth(path: Path): number {
  const at = path.indexOf("fallback");
  return at >= 0 ? at + 1 : path.length;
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
export function readItem<S extends z.ZodType>(schema: S, raw: unknown, where: Path): ItemRead<z.output<S>> {
  const copy: unknown = structuredClone(raw);
  const warnings: string[] = [];
  for (let attempt = 0; attempt <= MAX_REPAIRS; attempt++) {
    const parsed = schema.safeParse(copy);
    if (parsed.success) return { ok: true, value: parsed.data, warnings };
    const refusing = parsed.error.issues.filter(
      (i) => i.code !== "unrecognized_keys" && !isTolerated(i.path),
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
      const cut = issue.path.slice(0, cutDepth(issue.path));
      removeAt(copy, cut);
      warnings.push(`${showPath([...where, ...cut])} : ignored (${issue.message})`);
    }
  }
  return { ok: false, reasons: [`${showPath(where)} : too many problems`] };
}

/** An object without its `null` keys (null reads as unset), also inside the sub-objects the schemas name. */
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

/** Spellings a hand-written file may use: `type`, `role` and `identity` trimmed and lower-cased. */
export function normalizeSpellings(raw: unknown): unknown {
  if (!isPlain(raw)) return raw;
  const lower = (o: Record<string, unknown>, key: string): void => {
    const v = o[key];
    if (typeof v === "string") o[key] = v.trim().toLowerCase();
  };
  const out = { ...raw };
  lower(out, "type");
  const xe = out["x-elpis"];
  if (isPlain(xe)) {
    const copy = { ...xe };
    lower(copy, "role");
    lower(copy, "identity");
    out["x-elpis"] = copy;
  }
  return out;
}

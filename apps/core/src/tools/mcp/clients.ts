// SPDX-License-Identifier: MIT
/** apps/core/src/tools/mcp/clients.ts — MCP clients of the pool (streamable HTTP, SSE), tool schemas for the LLM, log routing and execution of a call returned as JSON. */
import { randomBytes } from "node:crypto";
import { connect } from "node:net";
import { runInNewContext } from "node:vm";

import {
  adresseIpOuNul,
  bigintsAsRawJson,
  delaiMinuterie,
  dormirMs,
  estDict,
  fixedText,
  hostname as urlHostname,
  parseJsonLongInts,
  port as urlPort,
  safeSlice,
  stringifyExactInts,
  trimEndChars,
  urlsplit,
  urlunsplit,
  warnThrottled,
} from "@elpis/common";
import { config } from "@elpis/config";
import {
  brancherInvalidationPool,
  BUILTIN_SENTINEL,
  builtinClientCfgs,
  codeMessageMcp,
  compilerSchema,
  course,
  DelaiDepasse,
  deConfiance,
  estAnnulation,
  estErreurTransport,
  estNonEnvoyee,
  estSessionPerdue,
  FAMILY_NAMES,
  load as chargerManifeste,
  MCP_HANDSHAKE_TIMEOUT_S,
  McpFileSaturee,
  meilleureErreur,
  PoolMcp,
  raisonAnnulation,
  ROLE_APP,
  ROLE_TOOLHOST,
  sharedId,
  toolCallResultSchema,
} from "@elpis/mcp";
import type {
  ClientMcp,
  McpConfig,
  OptionsAppelClient,
  OutilMcp,
  SurJournal,
  ToolCallResult,
} from "@elpis/mcp";
import { blockRemoteUrlReason, resolveSystem } from "@elpis/security";
import type { Resolver } from "@elpis/security";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport, SseError } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LoggingMessageNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import * as z from "zod/v4";

import { CTX } from "../../context/config-contexte";
import { journal } from "../../journal";
import { LLAMA_TOOL_PARALLELISM } from "../../llm/constantes";
import { ingestTools } from "../categories";
import { err } from "../erreur-outil";
import { installerManifesteMcp } from "../ports";
import { serveurEnProcessus, transportEnProcessus } from "./en-processus";
import { toolTraits } from "../traits";
import { agentEpingle, CODE_REFUS, fetchPar, MESSAGE_REFUS } from "@elpis/http";
import type { VerdictHote } from "@elpis/http";
import type { Dict } from "@elpis/common";
import { idText } from "../../context/history-message";
import { toolText } from "../tool-descriptor-schema";
import type { ToolDescriptor } from "../tool-descriptor-schema";

const log = journal("mcp");

/** Maximum wait of an SDK request: none is set (`read_timeout_seconds=None`). */
const NO_TIMEOUT_MS = 2_147_483_647;
/** `_TOOL_QUEUE_WAIT_S`: bound of the wait in the pool queue, apart from the execution. */
export const TOOL_QUEUE_WAIT_S = 120.0;
const LIST_TOOLS_MAX_PAGES = 50;
const LIST_TOOLS_MAX = 2000;
const SESSION_END_TIMEOUT_MS = 5_000;
/** Beyond this, an output schema is never compiled: native regex compilation, which the timeout cannot interrupt, exceeds a second on a pattern over 20 KiB. */
const OUTPUT_SCHEMA_MAX = 16 * 1024;
const OUTPUT_COMPILE_TIMEOUT_MS = 1_000;
const OUTPUT_VALIDATE_TIMEOUT_MS = 250;

/** Explicit refusal of a transport the core does not connect to (account stdio, in-process MCP of the old core). */
export class UnsupportedTransport extends Error {
  override name = "TransportNonPrisEnCharge";
}

// ── Readable errors ──────────────────────────────────────────────────────

function field(e: unknown, key: string): unknown {
  return typeof e === "object" && e !== null ? (e as Record<string, unknown>)[key] : undefined;
}

/** HTTP status carried by an SDK transport error (`StreamableHTTPError`, `SseError`), else `null`. */
function httpStatus(e: unknown): number | null {
  const code = field(e, "code");
  if (typeof code !== "number" || code <= 0) return null;
  const msg = String(field(e, "message") ?? "");
  return /^(Streamable HTTP error|SSE error): /.test(msg) ? code : null;
}

const CODE_IN_MESSAGE =
  /\b(ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|ENETDOWN|ETIMEDOUT|EPIPE|UND_ERR_[A-Z_]+)\b/;

/** Network code (system or undici) of the error, also read from the message of an SSE error; `deep` follows the whole cause chain, else only that of a `fetch failed`. */
function networkCode(e: unknown, deep: boolean): string | null {
  let cur: unknown = e;
  for (let i = 0; i < 8 && cur !== undefined && cur !== null; i++) {
    const code = field(cur, "code");
    if (typeof code === "string") return code;
    const msg = String(field(cur, "message") ?? "");
    if (msg.startsWith("SSE error: "))
      return CODE_IN_MESSAGE.exec(msg)?.[1] ?? (msg.includes(`${MESSAGE_REFUS} : `) ? CODE_REFUS : null);
    if (!deep && !(field(cur, "name") === "TypeError" && msg === "fetch failed")) return null;
    cur = field(cur, "cause");
  }
  return null;
}

const CONNECT_CODES = new Set([
  CODE_REFUS,
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENETDOWN",
]);
const CONNECT_TIMEOUT_CODES = new Set(["UND_ERR_CONNECT_TIMEOUT", "ETIMEDOUT"]);
const READ_TIMEOUT_CODES = new Set(["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);

/** Error name equivalent to a network failure (ConnectError, ConnectTimeout, ReadTimeout…), for stable messages. */
function httpxName(e: unknown, deep = false): string | null {
  const code = networkCode(e, deep);
  if (code === null) return null;
  if (CONNECT_CODES.has(code)) return "ConnectError";
  if (CONNECT_TIMEOUT_CODES.has(code)) return "ConnectTimeout";
  if (READ_TIMEOUT_CODES.has(code)) return "ReadTimeout";
  if (code === "ECONNRESET" || code === "UND_ERR_SOCKET" || code === "EPIPE") return "RemoteProtocolError";
  return null;
}

function messageOf(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === "McpError") return codeMessageMcp(e)[1];
    return e.message;
  }
  return String(e);
}

/** Error groups unfolded (`AggregateError`), like `flatten_exc` on ExceptionGroup. */
function flattenExc(e: unknown): unknown[] {
  const out: unknown[] = [e];
  const nested = field(e, "errors");
  if (Array.isArray(nested)) for (const s of nested) out.push(...flattenExc(s));
  return out;
}

/** Actionable message (HTTP status, unreachable server, timeout) rather than a transport trace. */
export function friendlyMcpError(e: unknown): string {
  for (const x of flattenExc(e)) {
    const status = httpStatus(x);
    if (status === 401 || status === 403)
      return `HTTP ${status} : jeton refusé ou absent. Vérifiez le mode d'authentification et le jeton.`;
    if (status === 404) return "HTTP 404 : l'URL ne correspond à aucun endpoint MCP.";
    if (status === 405)
      return "HTTP 405 : cette URL ne sert pas ce transport (essayez l'autre type, HTTP ou SSE).";
    if (status !== null) return `HTTP ${status}.`;
    const name = httpxName(x);
    if (name === "ConnectError") return "Connexion impossible : serveur injoignable à cette adresse.";
    if (name === "ConnectTimeout" || name === "ReadTimeout")
      return "Délai de connexion dépassé : adresse injoignable ou filtrée.";
  }
  let msg = (messageOf(e) || (e instanceof Error ? e.name : typeof e)).trim();
  if (msg.startsWith("MCP HTTP ") && msg.includes(" — ")) msg = msg.slice(msg.indexOf(" — ") + 3);
  if (msg.startsWith("ConnectError")) return "Connexion impossible : serveur injoignable à cette adresse.";
  if (msg.startsWith("ConnectTimeout") || msg.startsWith("ReadTimeout"))
    return "Délai de connexion dépassé : adresse injoignable ou filtrée.";
  return safeSlice(msg, 0, 300);
}

/** Cause of a streamable HTTP open failure, in the diagnostic format. */
function diagnostic(e: unknown): string {
  const status =
    httpStatus(e) ?? (typeof field(e, "code") === "number" ? (field(e, "code") as number) : null);
  if (status === 401 || status === 403) return `HTTP ${status} : jeton d'authentification refusé ou absent`;
  if (status === 405)
    return "HTTP 405 : cette URL ne sert pas le transport HTTP streamable (essayez le type SSE)";
  if (status !== null && status >= 400) return `HTTP ${status}`;
  const name = httpxName(e, true);
  if (name !== null) {
    const cause = field(e, "cause");
    return `${name}: ${cause instanceof Error ? cause.message : messageOf(e)}`;
  }
  return "HTTP 200 : négociation MCP échouée";
}

/** URL without credentials or query, for messages and logs (a token can hide there). */
export function urlWithoutSecrets(url: string): string {
  try {
    const u = urlsplit(url);
    const netloc = u.netloc.includes("@") ? u.netloc.slice(u.netloc.lastIndexOf("@") + 1) : u.netloc;
    return `${u.scheme ? u.scheme + "://" : ""}${netloc}${u.path}${u.query ? "?…" : ""}`;
  } catch (e) {
    if (!(e instanceof RangeError || e instanceof TypeError)) throw e;
    return "(url illisible)";
  }
}

const MASKED_ADDRESS = "(adresse masquée)";

function literalPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Message shown to accounts: the address of a shared server (URL, without credentials, host:port, bounded host) never appears in it, case ignored; the log keeps it. */
export function maskAddress(text: string, url: unknown): string {
  const raw = typeof url === "string" ? url.trim() : "";
  if (!text || !raw) return text;
  const forms = new Set([raw, urlWithoutSecrets(raw)]);
  let host: string | null;
  try {
    const u = urlsplit(raw);
    forms.add(u.netloc.slice(u.netloc.lastIndexOf("@") + 1));
    host = urlHostname(u);
  } catch (e) {
    if (!(e instanceof RangeError || e instanceof TypeError)) throw e;
    host = null;
  }
  const patterns = [...forms]
    .filter((f) => f && f !== "(url illisible)")
    .sort((a, b) => b.length - a.length)
    .map(literalPattern);
  if (host) patterns.push(`(?<![\\w.-])${literalPattern(host)}(?![\\w-]|\\.\\w)`);
  return patterns.reduce(
    (output, pattern) => output.replace(new RegExp(pattern, "giu"), MASKED_ADDRESS),
    text,
  );
}

// ── Tool schemas for the LLM ───────────────────────────────────────────────

const SUBSCHEMA_KEYS = new Set([
  "items",
  "additionalItems",
  "contains",
  "not",
  "if",
  "then",
  "else",
  "propertyNames",
  "unevaluatedItems",
  "unevaluatedProperties",
]);
const SCHEMA_MAP_KEYS = new Set([
  "properties",
  "$defs",
  "definitions",
  "patternProperties",
  "dependentSchemas",
]);
const SCHEMA_LIST_KEYS = new Set(["prefixItems", "anyOf", "oneOf", "allOf"]);

/** Boolean schema → `{}` wherever a sub-schema is expected (except `additionalProperties`): the llama.cpp GBNF converter rejects them with a 400. */
export function sanitizeSchemaForGrammar(node: unknown): unknown {
  if (typeof node === "boolean") return {};
  if (!estDict(node)) return node;
  return Object.fromEntries(
    Object.entries(node).map(([k, v]): [string, unknown] => {
      if (k === "additionalProperties") return [k, typeof v === "boolean" ? v : sanitizeSchemaForGrammar(v)];
      if (SUBSCHEMA_KEYS.has(k)) return [k, sanitizeSchemaForGrammar(v)];
      if (SCHEMA_MAP_KEYS.has(k) && estDict(v))
        return [
          k,
          Object.fromEntries(Object.entries(v).map(([kk, vv]) => [kk, sanitizeSchemaForGrammar(vv)])),
        ];
      if (SCHEMA_LIST_KEYS.has(k) && Array.isArray(v)) return [k, v.map((x) => sanitizeSchemaForGrammar(x))];
      return [k, v];
    }),
  );
}

/** MCP tool → OpenAI `tools[]` entry: normalised schema (default `type`/`properties`), description overridden by `context_config`. */
export function mcpToolToOpenai(tool: ToolDescriptor): Dict {
  const schema = estDict(tool.inputSchema) ? tool.inputSchema : {};
  const parameters = sanitizeSchemaForGrammar(schema);
  const clean: Dict = estDict(parameters) ? { ...parameters } : {};
  if (!Object.hasOwn(clean, "type")) clean["type"] = "object";
  if (!Object.hasOwn(clean, "properties")) clean["properties"] = {};
  let description = toolText(tool, "description") ?? "";
  if (tool.name !== "unknown") {
    try {
      description = CTX.toolDescription(tool.name, description);
    } catch (e) {
      warnThrottled("[mcp] tool description override unreadable", e);
    }
  }
  return { type: "function", function: { name: tool.name, description, parameters: clean } };
}

// ── Routing of MCP logs to the call that produced them ─────────────────────

/** Call token for routing: the run's `log_token`, else `call_id`, else anonymous. */
export function logCallToken(meta: Dict | null | undefined): string {
  const tok = idText(meta?.["log_token"]) ?? idText(meta?.["call_id"]);
  return tok ?? "_anon_" + randomBytes(6).toString("hex");
}

/** Routes each log notification to its call: identifier in the payload, single call, tool name; else dropped. */
export class LogRouter {
  private readonly calls = new Map<string, [string, SurJournal | null]>();
  private dropped = 0;

  /** Registers the call and returns the effective token (anonymous on collision, never the neighbour's slot). */
  register(token: string, toolName: string, cb: SurJournal | null): string {
    if (this.calls.has(token)) {
      const alt = "_dup_" + randomBytes(6).toString("hex");
      log.warn(
        `[mcp_log_router] jeton d'appel '${token}' déjà enregistré (${this.calls.get(token)?.[0] ?? "?"}) — ` +
          `le nouvel appel '${toolName}' prend un jeton anonyme plutôt que de détourner la sortie du premier.`,
      );
      this.calls.set(alt, [toolName, cb]);
      return alt;
    }
    this.calls.set(token, [toolName, cb]);
    return token;
  }

  unregister(token: string): void {
    this.calls.delete(token);
  }

  /** Call identifier carried by the notification (structured `extra` payload, or serialised `__shell_output__`). */
  static callIdOf(params: unknown): string | null {
    let data = estDict(params) ? params["data"] : undefined;
    if (estDict(data) && estDict(data["extra"])) {
      const x = data["extra"];
      if (x["kind"] === "shell_output" || x["kind"] === "heartbeat")
        return idText(x["log_token"]) ?? idText(x["call_id"]);
    }
    if (estDict(data) && typeof data["msg"] === "string") data = data["msg"];
    if (typeof data !== "string" || !data.includes("__shell_output__")) return null;
    let charge: unknown;
    try {
      charge = JSON.parse(data);
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      return null;
    }
    const inner = estDict(charge) ? charge["__shell_output__"] : null;
    if (!estDict(inner)) return null;
    return idText(inner["log_token"]) ?? idText(inner["call_id"]);
  }

  resolve(params: unknown): SurJournal | null {
    const cid = LogRouter.callIdOf(params);
    if (cid !== null) {
      const call = this.calls.get(cid);
      if (call !== undefined) return call[1];
      this.dropped++;
      return null;
    }
    const live = [...this.calls.values()];
    if (live.length === 1) return live[0]?.[1] ?? null;
    const loggerName = estDict(params) ? params["logger"] : undefined;
    if (typeof loggerName === "string" && loggerName !== "") {
      const matches = live.filter(([name]) => name === loggerName);
      if (matches.length === 1) return matches[0]?.[1] ?? null;
    }
    this.dropped++;
    if ([1, 10, 100, 1000].includes(this.dropped))
      log.debug(
        `[mcp_wrapper] notification de log non attribuable (${live.length} appels en vol, logger=${typeof loggerName === "string" ? loggerName : "?"}) — ` +
          `${this.dropped} ignorée(s) au total`,
      );
    return null;
  }
}

// ── Network clients ──────────────────────────────────────────────────────

/** Page `tools/list`: its tools are read one by one (see `listedTools`), unknown keys kept. */
const LooseToolPage = z.looseObject({
  tools: z.array(z.unknown()),
  nextCursor: z.string().nullish(),
});

/** What a listed tool must hold: a name and an input schema that is an object (boolean sub-schemas inside are fine). */
const ListedTool = z.looseObject({ name: z.string(), inputSchema: z.record(z.string(), z.unknown()) });

/** The tools of a page that read, as the server sent them; each other one is skipped (one warning per server per minute, naming the position). */
function listedTools(
  page: readonly unknown[],
  server: string,
): { raw: Dict; name: string; outputSchema: unknown }[] {
  const out: { raw: Dict; name: string; outputSchema: unknown }[] = [];
  page.forEach((item, position) => {
    const r = ListedTool.safeParse(item);
    if (r.success && estDict(item))
      out.push({ raw: item, name: r.data.name, outputSchema: item["outputSchema"] });
    else
      warnThrottled(
        `[mcp] tool of '${server}' not listed`,
        new Error(
          `position ${position}, unreadable at ${r.success ? "(root)" : r.error.issues[0]?.path.join(".") || "(root)"}`,
        ),
      );
  });
  return out;
}

/** Output validator of a tool, compiled on first call: schema, text (reuse key, `null` out of bounds), validator (`null`: output not validated). */
interface OutputValidator {
  schema: Dict;
  text: string | null;
  validate?: ReturnType<typeof compilerSchema>;
}

/** Reuse key of an output schema; `null`: too big, or too deep for `JSON.stringify`. */
function outputText(schema: Dict): string | null {
  try {
    const text = JSON.stringify(schema);
    return text.length > OUTPUT_SCHEMA_MAX ? null : text;
  } catch (e) {
    if (!(e instanceof TypeError || e instanceof RangeError)) throw e;
    return null;
  }
}

/** Synchronous code driven by a remote server, interrupted beyond `ms` (regex execution included). */
function withTimeout<T>(f: () => T, ms: number): T {
  return runInNewContext("f()", { f }, { timeout: ms }) as T;
}

interface Transport {
  close(): Promise<void>;
  terminateSession?: () => Promise<void>;
}

/** MCP client over a network transport (correlated requests); aborting a call sends no cancellation to the server unless `cancellable` (built-in tool host: `notifications/cancelled`). */
abstract class McpNetworkClient implements ClientMcp {
  readonly correle = true;
  readonly url: string;
  readonly headers: Record<string, string> | null;
  readonly cancellable: boolean;
  protected client: Client | null = null;
  protected transport: Transport | null = null;
  private readonly router = new LogRouter();
  private readonly outputs = new Map<string, OutputValidator>();

  protected readonly guardedFetch: typeof fetch | null;

  constructor(
    url: string,
    headers: Record<string, string> | null = null,
    guardedFetch: typeof fetch | null = null,
    cancellable = false,
  ) {
    this.url = url;
    this.headers = headers && Object.keys(headers).length > 0 ? { ...headers } : null;
    this.guardedFetch = guardedFetch;
    this.cancellable = cancellable;
  }

  /** Options shared by the transports: headers, and the pinned `fetch` of a guarded connection. */
  protected transportOptions(): { requestInit?: RequestInit; fetch?: typeof fetch } {
    return {
      ...requestInitFor(this.headers),
      ...(this.guardedFetch === null ? {} : { fetch: this.guardedFetch }),
    };
  }

  protected abstract openTransport(): Transport & Parameters<Client["connect"]>[0];

  protected openFailure(e: unknown): unknown {
    return e;
  }

  async connecter(signal: AbortSignal): Promise<void> {
    const client = new Client({ name: "mcp", version: "0.1.0" }, { capabilities: {} });
    client.setNotificationHandler(LoggingMessageNotificationSchema, async (n) => {
      const cb = this.router.resolve(n.params);
      if (cb === null) return;
      try {
        await cb(n.params as Dict);
      } catch (e) {
        log.error("[mcp_wrapper] log callback raised", e);
      }
    });
    const transport = this.openTransport();
    this.client = client;
    this.transport = transport;
    try {
      await course(client.connect(transport, { timeout: NO_TIMEOUT_MS }), signal);
    } catch (e) {
      await this.fermer();
      if (signal.aborted) throw e;
      throw this.openFailure(e);
    }
  }

  private requireClient(): Client {
    if (this.client === null) throw new Error("Not connected");
    return this.client;
  }

  /** All tools, pages followed (`nextCursor`), capped at 50 pages and 2000 tools. */
  async listerOutils(signal: AbortSignal): Promise<OutilMcp[]> {
    const client = this.requireClient();
    const page = (cursor?: string): Promise<z.infer<typeof LooseToolPage>> =>
      course(
        client.request(
          { method: "tools/list", ...(cursor === undefined ? {} : { params: { cursor } }) },
          LooseToolPage,
          { timeout: NO_TIMEOUT_MS },
        ),
        signal,
      );
    let res = await page();
    const tools = listedTools(res.tools, urlWithoutSecrets(this.url));
    let pageCursor = res.nextCursor;
    let pages = 1;
    const seen = new Set<string>();
    while (
      pageCursor &&
      !seen.has(pageCursor) &&
      pages < LIST_TOOLS_MAX_PAGES &&
      tools.length < LIST_TOOLS_MAX
    ) {
      seen.add(pageCursor);
      res = await page(pageCursor);
      tools.push(...listedTools(res.tools, urlWithoutSecrets(this.url)));
      pageCursor = res.nextCursor;
      pages++;
    }
    const list = tools.slice(0, LIST_TOOLS_MAX);
    for (const t of list) {
      const schema = t.outputSchema;
      if (!estDict(schema)) {
        this.outputs.delete(t.name);
        continue;
      }
      const text = outputText(schema);
      if (this.outputs.get(t.name)?.text !== text) this.outputs.set(t.name, { schema, text });
    }
    return list.map((t) => t.raw);
  }

  /** Tool call: `_meta` passed as is, progress and logs returned to this call; structured output validated. */
  async appelerOutil(name: string, args: Dict, options: OptionsAppelClient): Promise<ToolCallResult> {
    const client = this.requireClient();
    const token = this.router.register(logCallToken(options.meta), name, options.onLog ?? null);
    try {
      const params: { name: string; arguments: Dict; _meta?: Dict } = {
        name,
        arguments: this.sentArguments(args),
      };
      if (options.meta && Object.keys(options.meta).length > 0) params._meta = { ...options.meta };
      const progress = options.onProgress;
      const result = await course(
        client.request({ method: "tools/call", params }, toolCallResultSchema, {
          timeout: NO_TIMEOUT_MS,
          ...(this.cancellable && options.signal ? { signal: options.signal } : {}),
          ...(progress
            ? {
                onprogress: (p: { progress: number; total?: number; message?: string }) => {
                  void Promise.resolve(progress(p)).catch((e: unknown) =>
                    log.error("[mcp_wrapper] progress callback raised", e),
                  );
                },
              }
            : {}),
        }),
        options.signal,
      );
      if (!result.isError) this.validateOutput(name, result);
      return result;
    } finally {
      this.router.unregister(token);
    }
  }

  /** Arguments as the transport sends them: its `JSON.stringify` writes an integer beyond 2^53 with its digits. */
  protected sentArguments(args: Dict): Dict {
    return bigintsAsRawJson(args);
  }

  /** Tool-result validation: structured content required, validated by the `$schema` draft; out-of-bounds, uncompilable or too slow schema: tool served without validation. */
  private validateOutput(name: string, result: Dict): void {
    const output = this.outputs.get(name);
    if (output === undefined) return;
    const content = result["structuredContent"];
    if (content === undefined || content === null)
      throw new Error(`Tool ${name} has an output schema but did not return structured content`);
    if (output.validate === null) return;
    let error: ReturnType<typeof meilleureErreur>;
    try {
      if (output.text === null) throw new Error("schéma trop gros ou trop profond");
      const validate = (output.validate ??= withTimeout(
        () => compilerSchema(output.schema),
        OUTPUT_COMPILE_TIMEOUT_MS,
      ));
      error = withTimeout(
        () => meilleureErreur(validate, output.schema, content),
        OUTPUT_VALIDATE_TIMEOUT_MS,
      );
    } catch (e) {
      output.validate = null;
      log.warn(
        `[MCP] sortie de l'outil ${safeSlice(name, 0, 64)} non validée : ${safeSlice(messageOf(e), 0, 300)}`,
      );
      return;
    }
    if (error !== null)
      throw new Error(`Invalid structured content returned by tool ${name}: ${error.message}`);
  }

  async fermer(): Promise<void> {
    const client = this.client;
    const transport = this.transport;
    this.client = null;
    this.transport = null;
    if (transport?.terminateSession) {
      try {
        await course(transport.terminateSession(), AbortSignal.timeout(SESSION_END_TIMEOUT_MS));
      } catch (e) {
        log.debug(`[MCP] fin de session ignorée : ${messageOf(e)}`);
      }
    }
    try {
      await client?.close();
    } catch (e) {
      log.debug(`[MCP] fermeture partielle ignorée : ${messageOf(e)}`);
    }
  }
}

function requestInitFor(headers: Record<string, string> | null): { requestInit?: RequestInit } {
  return headers === null ? {} : { requestInit: { headers } };
}

/** "Streamable HTTP" transport (POST /mcp), the one of the built-in tool services. */
export class McpHttpClient extends McpNetworkClient {
  protected openTransport(): StreamableHTTPClientTransport {
    return new StreamableHTTPClientTransport(new URL(this.url), this.transportOptions());
  }

  protected override openFailure(e: unknown): unknown {
    return new Error(`MCP HTTP ${urlWithoutSecrets(this.url)} — ${diagnostic(e)}`, { cause: e });
  }
}

/** Legacy SSE transport (GET /sse + message POSTs); a silent reconnection of the stream closes the client (session lost). */
export class McpSseClient extends McpNetworkClient {
  protected openTransport(): SSEClientTransport {
    const transport = new SSEClientTransport(new URL(this.url), this.transportOptions());
    let opened = false;
    transport.onerror = (e: Error) => {
      if (opened && e instanceof SseError) void this.fermer();
    };
    const start = transport.start.bind(transport);
    transport.start = async () => {
      await start();
      opened = true;
    };
    return transport;
  }
}

/** Account families served by this process's MCP server (`inprocess` entry), without a network hop. */
export class McpInProcessClient extends McpNetworkClient {
  private readonly cfg: McpConfig;

  constructor(cfg: McpConfig) {
    super(`inprocess:${cfg.name ?? "elpis-app"}`);
    this.cfg = cfg;
  }

  protected openTransport(): InMemoryTransport {
    const t = transportEnProcessus(this.cfg);
    if (t === null) throw new UnsupportedTransport("serveur MCP en processus absent");
    return t;
  }

  /** Handed over as they are: the tools' schemas read an integer beyond 2^53 as a `bigint`. */
  protected override sentArguments(args: Dict): Dict {
    return args;
  }
}

/** Integer bound of a family (`AbortSignal.timeout`): two thirds of the handshake timeout, `null` without a bound. */
export function familyTimeoutMs(handshakeS: number): number | null {
  const d = delaiMinuterie((handshakeS * 2000) / 3);
  return d === null ? null : Math.floor(d);
}

let familyTimeout: number | null = familyTimeoutMs(MCP_HANDSHAKE_TIMEOUT_S);

/** Tests: forced bound of a family (`undefined`: the one of the handshake timeout). */
export function setFamilyTimeout(ms: number | null | undefined): void {
  familyTimeout = ms === undefined ? familyTimeoutMs(MCP_HANDSHAKE_TIMEOUT_S) : ms;
}

/** A family that does not answer is dropped before the whole entry times out. */
const familyBound = (signal: AbortSignal): AbortSignal =>
  familyTimeout === null ? signal : AbortSignal.any([signal, AbortSignal.timeout(familyTimeout)]);

/** Family failure returned to the call: never classed as a transport failure, the entry (the other families) stays open. */
class FamilyError extends Error {
  override name = "ErreurFamille";
}

/** Last failure reported per family of an entry: a repeated failure does not fill the log. */
const familyFailures = new Map<string, string>();
const reportedDuplicates = new Set<string>();

function familyReason(e: unknown): string {
  if (field(e, "name") === "TimeoutError" && familyTimeout !== null)
    return `pas de réponse en ${fixedText(familyTimeout / 1000, 0)} s`;
  return friendlyMcpError(e);
}

/** Failed families, one line per cause; a cause already reported goes to debug. */
function reportFamilies(entry: string, failures: readonly (readonly [string, unknown])[]): void {
  const byCause = new Map<string, string[]>();
  for (const [f, e] of failures) {
    const cause = familyReason(e);
    const key = `${entry}/${f}`;
    if (familyFailures.get(key) === cause) {
      log.debug(`[mcp] famille '${f}' de '${entry}' toujours injoignable`);
      continue;
    }
    familyFailures.set(key, cause);
    byCause.set(cause, [...(byCause.get(cause) ?? []), f]);
  }
  for (const [cause, families] of byCause)
    log.warn(
      `[mcp] famille(s) ${families.join(", ")} de '${entry}' injoignable(s), outils retirés : ${cause}`,
    );
}

function familyRecovered(entry: string, f: string): void {
  if (familyFailures.delete(`${entry}/${f}`))
    log.info(`[mcp] famille '${f}' de '${entry}' de nouveau servie`);
}

/** Tool host entry with several families: one connection per family (`<mount>/<family>`), tools merged in canonical order; a failing family is reopened or dropped alone, leaving the others. */
export class McpPerFamilyClient implements ClientMcp {
  readonly correle = true;
  readonly name: string;
  private readonly families: readonly (readonly [string, ClientMcp])[];
  private readonly replayable: (tool: string) => boolean;
  private readonly openFamilies = new Set<string>();
  /** Families that failed on connect: not retried by the listing that follows, only on refresh. */
  private readonly deferred = new Set<string>();
  private readonly route = new Map<string, string>();
  private readonly reopenings = new Map<string, Promise<boolean>>();
  private missing = false;
  private closed = false;

  constructor(
    name: string,
    families: readonly (readonly [string, ClientMcp])[],
    replayable: (tool: string) => boolean,
  ) {
    this.name = name;
    this.families = families;
    this.replayable = replayable;
  }

  /** At least one family is missing from the last list: the pool lists again without waiting for the TTL. */
  incomplet(): boolean {
    return this.missing;
  }

  /** Families connected; fails only when none is (the whole entry is then down). */
  async connecter(signal: AbortSignal): Promise<void> {
    const res = await Promise.allSettled(this.families.map(([, c]) => c.connecter(familyBound(signal))));
    if (signal.aborted) {
      await this.fermer();
      throw raisonAnnulation(signal);
    }
    const failures: [string, unknown][] = [];
    res.forEach((r, i) => {
      const [f] = this.families[i] ?? [""];
      if (r.status === "fulfilled") this.openFamilies.add(f);
      else {
        failures.push([f, r.reason]);
        this.deferred.add(f);
      }
    });
    if (this.openFamilies.size === 0 && failures[0]) throw failures[0][1];
    reportFamilies(this.name, failures);
  }

  /** Tools of each family (a failed family is reopened once), concatenated in canonical order. */
  async listerOutils(signal: AbortSignal): Promise<OutilMcp[]> {
    const res = await Promise.allSettled(
      this.families.map(([f, c]) =>
        this.deferred.has(f) ? Promise.resolve(null) : this.listFamily(f, c, signal),
      ),
    );
    const deferred = this.deferred.size;
    this.deferred.clear();
    if (signal.aborted) throw raisonAnnulation(signal);
    if (!res.some((r) => r.status === "fulfilled" && r.value !== null)) {
      const first = res.find((r) => r.status === "rejected");
      throw first ? first.reason : new Error(`aucune famille de '${this.name}' joignable`);
    }
    const tools: OutilMcp[] = [];
    const failures: [string, unknown][] = [];
    this.route.clear();
    res.forEach((r, i) => {
      const f = this.families[i]?.[0];
      if (f === undefined) return;
      if (r.status === "rejected") {
        failures.push([f, r.reason]);
        return;
      }
      if (r.value === null) return;
      familyRecovered(this.name, f);
      for (const t of r.value) {
        const name = String(t["name"]);
        if (this.route.has(name)) {
          const key = `${this.name}/${name}`;
          if (!reportedDuplicates.has(key))
            log.warn(
              `[mcp] outil '${name}' servi par deux familles de '${this.name}' : celui de '${f}' ignoré`,
            );
          reportedDuplicates.add(key);
          continue;
        }
        this.route.set(name, f);
        tools.push(t);
      }
    });
    reportFamilies(this.name, failures);
    this.missing = failures.length > 0 || deferred > 0;
    return tools.slice(0, LIST_TOOLS_MAX);
  }

  /** Tools of one family; reopened once if its session is lost, closed if it keeps failing (never on a caller's abort). */
  private async listFamily(f: string, c: ClientMcp, outer: AbortSignal): Promise<OutilMcp[]> {
    const signal = familyBound(outer);
    try {
      if (this.openFamilies.has(f)) {
        try {
          return await c.listerOutils(signal);
        } catch (e) {
          if (signal.aborted) throw e;
          this.openFamilies.delete(f);
          await c.fermer();
        }
      }
      await this.openFamily(f, c, signal);
      return await c.listerOutils(signal);
    } catch (e) {
      if (!outer.aborted) {
        this.openFamilies.delete(f);
        await c.fermer();
      }
      throw e;
    }
  }

  /** Connects one family; closed again at once if the entry was closed meanwhile. */
  private async openFamily(f: string, c: ClientMcp, signal: AbortSignal): Promise<void> {
    await c.connecter(signal);
    if (this.closed) {
      await c.fermer();
      throw new FamilyError(`entry '${this.name}' closed`);
    }
    this.openFamilies.add(f);
  }

  /** Reopens a single family, shared by the calls that ask at the same time; true if it answers. */
  private reopen(f: string): Promise<boolean> {
    const pending = this.reopenings.get(f);
    if (pending !== undefined) return pending;
    const c = this.families.find(([x]) => x === f)?.[1];
    const reopening = (async (): Promise<boolean> => {
      if (c === undefined || this.closed) return false;
      this.openFamilies.delete(f);
      await c.fermer();
      try {
        await this.openFamily(f, c, familyBound(new AbortController().signal));
        familyRecovered(this.name, f);
        return true;
      } catch (e) {
        reportFamilies(this.name, [[f, e]]);
        this.missing = true;
        return false;
      }
    })().finally(() => this.reopenings.delete(f));
    this.reopenings.set(f, reopening);
    return reopening;
  }

  /** Call routed to its family's connection; a cut reopens that family alone, replays if the request was not sent or the tool allows it, else returns a family error. */
  async appelerOutil(name: string, args: Dict, options: OptionsAppelClient): Promise<ToolCallResult> {
    const f = this.route.get(name);
    const c = this.families.find(([x]) => x === f)?.[1];
    if (f === undefined || c === undefined) {
      const absent = this.families.map(([x]) => x).filter((x) => !this.openFamilies.has(x));
      throw new FamilyError(
        absent.length > 0
          ? `Outil '${name}' indisponible : famille(s) ${absent.join(", ")} de '${this.name}' injoignable(s).`
          : `Unknown tool: '${name}'`,
      );
    }
    const unavailable = (): FamilyError =>
      new FamilyError(`Tool '${name}' unavailable: family '${f}' of '${this.name}' unreachable.`);
    if (!this.openFamilies.has(f) && !(await this.reopen(f))) throw unavailable();
    try {
      return await c.appelerOutil(name, args, options);
    } catch (e) {
      if (options.signal?.aborted || !estErreurTransport(e)) throw e;
      const notSent = estSessionPerdue(e) || estNonEnvoyee(e);
      log.warn(
        `[mcp] '${name}' : connexion à la famille '${f}' de '${this.name}' coupée (${messageOf(e)}) — réouverture de cette famille seule`,
      );
      if (!(await this.reopen(f))) throw unavailable();
      if (!notSent && !this.replayable(name))
        throw new FamilyError(
          `Tool '${name}': connection to family '${f}' cut during the call (${friendlyMcpError(e)}) — ` +
            "not replayed, the effect may already have been applied.",
        );
      try {
        return await c.appelerOutil(name, args, options);
      } catch (e2) {
        if (options.signal?.aborted || !estErreurTransport(e2)) throw e2;
        this.openFamilies.delete(f);
        throw new FamilyError(
          `Outil '${name}' : famille '${f}' de '${this.name}' injoignable (${friendlyMcpError(e2)}).`,
        );
      }
    }
  }

  async fermer(): Promise<void> {
    this.closed = true;
    this.openFamilies.clear();
    this.route.clear();
    await Promise.all(this.families.map(([, c]) => c.fermer()));
  }
}

/** Root URL of a mount (`…/mcp`, `…/sse`), to which a family is added as last segment. */
function familyUrl(url: string, family: string): string | null {
  let u: ReturnType<typeof urlsplit>;
  try {
    u = urlsplit(url);
  } catch (e) {
    if (!(e instanceof RangeError || e instanceof TypeError)) throw e;
    return null;
  }
  const basePath = trimEndChars(u.path, "/");
  const last = basePath.slice(basePath.lastIndexOf("/") + 1);
  if (last !== "mcp" && last !== "sse") return null;
  return urlunsplit({ ...u, path: `${basePath}/${family}` });
}

// ── Resolving a config into a client ───────────────────────────────────────

/** Transport headers: `headers`, then the raw `authorization`, then `basic_auth` (empty values are left out). */
export function buildAuthHeaders(cfg: McpConfig): Record<string, string> {
  const out = Object.fromEntries(
    Object.entries(cfg.headers ?? {})
      .map(([k, v]) => [k, v.trim()] as const)
      .filter(([, v]) => v !== ""),
  );
  const auth = (cfg.authorization ?? "").trim();
  if (auth) out["Authorization"] = auth;
  const basic = cfg.basic_auth;
  if (basic) {
    const u = basic.username.trim();
    const p = basic.token.trim();
    if (u && p) out["Authorization"] = `Basic ${Buffer.from(`${u}:${p}`, "utf8").toString("base64")}`;
  }
  return out;
}

function percentDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch (e) {
    if (!(e instanceof URIError)) throw e;
    return s;
  }
}

/** URL without credentials (fetch refuses them) and the Basic header derived from them; the URL's credentials win over a configured Authorization. */
function splitCredentials(url: string, headers: Record<string, string>): [string, Record<string, string>] {
  let u: ReturnType<typeof urlsplit>;
  try {
    u = urlsplit(url);
  } catch (e) {
    if (!(e instanceof RangeError || e instanceof TypeError)) throw e;
    return [url, headers];
  }
  const at = u.netloc.lastIndexOf("@");
  if (at < 0) return [url, headers];
  const info = u.netloc.slice(0, at);
  const sep = info.indexOf(":");
  const user = percentDecode(sep < 0 ? info : info.slice(0, sep));
  const pass = sep < 0 ? "" : percentDecode(info.slice(sep + 1));
  const clean = urlunsplit({ ...u, netloc: u.netloc.slice(at + 1) });
  if (!user && !pass) return [clean, headers];
  const out = Object.fromEntries(
    Object.entries(headers).filter(([k]) => k.toLowerCase() !== "authorization"),
  );
  out["Authorization"] = `Basic ${Buffer.from(`${user}:${pass}`, "utf8").toString("base64")}`;
  return [clean, out];
}

const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

let guardedResolver: Resolver | null = null;
let guardedAgent: ReturnType<typeof agentEpingle> | null = null;

/** Rule of `personalUrlBlockReason` (strict guard) replayed on every connection: global addresses only (those of this resolution). */
async function judgeStrict(host: string, port: number): Promise<VerdictHote> {
  let seenAddresses: string[] = [];
  const reason = await blockRemoteUrlReason(`http://${host.includes(":") ? `[${host}]` : host}:${port}/`, {
    allowSchemes: ["http"],
    resoudre: async (h, p) => (seenAddresses = await (guardedResolver ?? resolveSystem)(h, p)),
  });
  if (reason !== null) return { motif: reason, adresses: [] };
  const addresses =
    adresseIpOuNul(host) !== null ? [host] : seenAddresses.filter((a) => adresseIpOuNul(a) !== null);
  return { motif: null, adresses: addresses };
}

/** `fetch` of the untrusted configs: every connection judged, joined to the validated addresses only. */
function guardedFetch(): typeof fetch {
  guardedAgent ??= agentEpingle(judgeStrict);
  return fetchPar(guardedAgent);
}

/** Tests: DNS resolution of the guarded connections' judge (`null`: the system's); the agent is rebuilt. */
export function setGuardedResolver(r: Resolver | null): void {
  guardedResolver = r;
  void guardedAgent?.close().catch((e: unknown) => warnThrottled("[mcp] guarded agent close failed", e));
  guardedAgent = null;
}

/** Network client; a header fetch would refuse throws here, never quoting its value (often a secret). */
function clientFor(
  type: string,
  url: string,
  headers: Record<string, string> | null,
  name: string,
  guarded = false,
  cancellable = false,
): ClientMcp {
  const [clean, h] = splitCredentials(url, headers ?? {});
  for (const [k, v] of Object.entries(h))
    if (!HEADER_NAME.test(k) || /[\0\r\n]/.test(v))
      throw new Error(
        `En-tête « ${safeSlice(k, 0, 64)} » du serveur MCP « ${name || "?"} » invalide (nom ou valeur non transmissible).`,
      );
  const final = Object.keys(h).length > 0 ? h : null;
  const f = guarded ? guardedFetch() : null;
  return type === "sse"
    ? new McpSseClient(clean, final, f, cancellable)
    : new McpHttpClient(clean, final, f, cancellable);
}

/** Pool config → network client, pinned under the strict guard unless the config is trusted; `null` when unusable; account stdio and in-process MCP explicitly refused. */
export function resolveMcpClient(cfg: McpConfig): ClientMcp | null {
  const ctype = cfg.type ?? "sse";
  const name = cfg.name ?? "";
  if (ctype === "stdio") {
    if (cfg.command === BUILTIN_SENTINEL) return builtinClient(cfg);
    const message =
      `Serveur MCP « ${name || "?"} » de type commande locale : non pris en charge. ` +
      "Remplacez-le par une adresse HTTP (streamable) ou SSE.";
    log.warn(message);
    throw new UnsupportedTransport(message);
  }
  if (ctype === "inprocess") {
    if (serveurEnProcessus() !== null) return new McpInProcessClient(cfg);
    const message =
      `Entrée MCP « ${name || "?"} » servie en processus : aucun serveur MCP dans ce process (seul main sert les ` +
      "familles du compte).";
    log.warn(message);
    throw new UnsupportedTransport(message);
  }
  if (ctype === "sse" || ctype === "http" || ctype === "streamable-http") {
    const url = cfg.url;
    if (!url) return null;
    return clientFor(ctype === "sse" ? "sse" : "http", url, buildAuthHeaders(cfg), name, !deConfiance(cfg));
  }
  return null;
}

/** Built-in tool service: named manifest entry (toolhost or network app), else the default toolhost entry. */
function builtinClient(cfg: McpConfig): ClientMcp | null {
  let entry;
  try {
    const m = chargerManifeste();
    const name = (cfg.manifest ?? "").trim();
    entry = name ? m.get(name) : null;
    if (entry === null || (entry.role !== ROLE_TOOLHOST && entry.role !== ROLE_APP)) {
      if (name)
        log.warn(`[mcp] entrée '${name}' absente du manifeste — repli sur l'entrée toolhost par défaut`);
      entry = m.toolhost();
    }
  } catch (e) {
    log.error("[mcp] manifeste illisible : outils intégrés indisponibles", e);
    return null;
  }
  const url = (entry !== null && entry.isNetwork ? entry.url : "").trim();
  if (!url || entry === null) {
    log.error(
      "[mcp] aucun service d'outils joignable déclaré (mcp.json ou LOCAL_MCP_URL) : lancer l'hôte d'outils (./elpis start)",
    );
    return null;
  }
  const type = trimEndChars(url, "/").endsWith("/mcp") || entry.type === "http" ? "http" : "sse";
  const host = entry.role === ROLE_TOOLHOST;
  const families = host ? FAMILY_NAMES.filter((f) => entry.families.includes(f)) : [];
  const urls = families.map((f) => [f, familyUrl(url, f)] as const);
  if (urls.length > 1 && urls.every(([, u]) => u !== null)) {
    const name = entry.name;
    return new McpPerFamilyClient(
      name,
      urls.map(([f, u]) => [f, clientFor(type, u ?? "", { ...entry.headers }, name, false, host)] as const),
      (tool) => toolTraits(tool).replaySafe,
    );
  }
  return clientFor(type, url, { ...entry.headers }, entry.name, false, host);
}

/** Is the port of `url` listening? (brief TCP connection, no HTTP request). */
export function isServiceReachable(url: string, timeoutMs = 500): Promise<boolean> {
  let host: string;
  let port: number;
  try {
    const u = urlsplit(url);
    host = urlHostname(u) ?? "127.0.0.1";
    port = urlPort(u) ?? (u.scheme === "https" ? 443 : 80);
  } catch (e) {
    if (!(e instanceof RangeError || e instanceof TypeError)) throw e;
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const s = connect({ host: host.replace(/^\[|\]$/g, ""), port, timeout: timeoutMs });
    const settle = (ok: boolean): void => {
      s.destroy();
      resolve(ok);
    };
    s.once("connect", () => settle(true));
    s.once("timeout", () => settle(false));
    s.once("error", () => settle(false));
  });
}

// ── Single pool of the process ─────────────────────────────────────────────

/** The MCP pool of the process: replay decided by the tool traits, category registry fed by the built-in services. */
export const poolMcp = new PoolMcp({
  rejouable: (name) => toolTraits(name).replaySafe,
  surConnexionIntegree: (tools, key) => {
    ingestTools(tools, key);
  },
  parallelisme: () => LLAMA_TOOL_PARALLELISM,
  ttlOutilsS: () => config.TOOLS_CACHE_TTL_SEC,
});

/** Wires the `mcp.json` manifest into the category registry (core startup). */
export function wireMcpTools(): void {
  installerManifesteMcp({ defaultOnCategories: () => chargerManifeste().defaultOnCategories() });
}

let unsubscribePool: (() => void) | null = null;

/** Process pool subscribed once to the invalidations (account settings, shared library, manifest). */
export function wireToolInvalidation(): void {
  unsubscribePool ??= brancherInvalidationPool(poolMcp);
}

/** Waits (s) before each new attempt at the built-in entries still unreachable at pre-warming. */
const PREWARM_RETRIES_S: readonly number[] = [2, 5, 15, 30, 60];

interface PrewarmReport {
  connected: number;
  tools: number;
  unreachable: string[];
}

/** `prewarm_mcp_pool`: one connection per built-in entry fills the category registry, without which no account sees a local tool; unreachable ones are retried. */
export async function prewarmMcpTools(
  options: { pool?: PoolMcp; signal?: AbortSignal; retriesS?: readonly number[] } = {},
): Promise<PrewarmReport> {
  const pool = options.pool ?? poolMcp;
  const signal = options.signal;
  const report: PrewarmReport = { connected: 0, tools: 0, unreachable: [] };
  let remaining = builtinClientCfgs(null);
  for (const wait of [0, ...(options.retriesS ?? PREWARM_RETRIES_S)]) {
    if (remaining.length === 0) break;
    if (wait > 0) await dormirMs(wait * 1000, signal);
    const outcomes = await Promise.allSettled(
      remaining.map((cfg) => pool.getOrConnect(cfg, resolveMcpClient, { signal })),
    );
    if (signal?.aborted) throw raisonAnnulation(signal);
    const next: McpConfig[] = [];
    report.unreachable = [];
    for (const [i, outcome] of outcomes.entries()) {
      const cfg = remaining[i] ?? {};
      if (outcome.status === "fulfilled") {
        report.connected++;
        report.tools += outcome.value[1].length;
        continue;
      }
      next.push(cfg);
      report.unreachable.push(`${cfg.name ?? "?"} (${messageOf(outcome.reason)})`);
    }
    remaining = next;
  }
  log.info(
    `[startup] outils MCP pré-chauffés (pid=${process.pid}) : ${report.connected} entrée(s), ${report.tools} outil(s)`,
  );
  if (report.unreachable.length > 0)
    log.warn(`[startup] entrées d'outils injoignables : ${report.unreachable.join("; ")}`);
  return report;
}

// ── Execution of an MCP call returned as JSON (never thrown to the loop) ───

/** Useful message for the model: groups unfolded, leaves deduplicated, capped. */
export function flattenExceptionMessage(e: unknown, limit = 300): string {
  const leaves: string[] = [];
  const walk = (x: unknown, depth: number): void => {
    const nested = field(x, "errors");
    if (Array.isArray(nested) && nested.length > 0 && depth < 5) {
      for (const s of nested) walk(s, depth + 1);
      return;
    }
    const m = messageOf(x).trim();
    leaves.push(m || (x instanceof Error ? x.name : typeof x));
  };
  walk(e, 0);
  const text = [...new Set(leaves)].join(" | ") || (e instanceof Error ? e.name : typeof e);
  return safeSlice(text, 0, limit);
}

const toolsLog = journal("tools");

/** `timeout` error envelope: the wait is abandoned, the tool may still be running on the server. */
export function toolTimeoutJson(toolName: string, timeoutS: number): string {
  toolsLog.warn(`'${toolName}' sans réponse après ${fixedText(timeoutS, 0)}s — appel annulé (timeout)`);
  return JSON.stringify({
    ok: false,
    error: "timeout",
    message:
      `Tool '${toolName}' did not answer within ${Math.trunc(timeoutS)} s: ` +
      "the wait was abandoned and it may still be running on the server.",
    fix:
      "Check the state (files, repository, processes) before retrying, then retry a narrower or faster " +
      "action, or split the work into smaller steps.",
  });
}

type ContentBlock = ToolCallResult["content"][number];
type TextBlock = Extract<ContentBlock, { type: "text" }>;

function isTextBlock(item: ContentBlock): item is TextBlock {
  return item.type === "text";
}

/** Size in KB (rounded down) of the binary a base64 text stands for. */
function base64Kilobytes(base64: string): number {
  return Math.floor(Math.floor((base64.length * 3) / 4) / 1024);
}

/** Text rendering of a non-text block: text resource, short marker for a binary (never the base64 payload), link. */
export function contentBlockText(item: Exclude<ContentBlock, TextBlock>): string {
  switch (item.type) {
    case "resource": {
      const res = item.resource;
      if ("text" in res) return res.uri ? `[resource ${res.uri}]\n${res.text}` : res.text;
      const mime = res.mimeType || "application/octet-stream";
      return `[binary resource ${res.uri} (${mime}, ~${base64Kilobytes(res.blob)} KB) — not shown]`;
    }
    case "image":
    case "audio":
      return `[${item.type} ${item.mimeType || "?"}, ~${base64Kilobytes(item.data)} KB — not shown]`;
    case "resource_link":
      return item.uri ? `[resource link: ${item.uri}]` : "[non-text content block: ResourceLink]";
  }
}

function jsonOrNull(text: string, read: (text: string) => unknown): unknown {
  try {
    return read(text);
  } catch (e) {
    if (!(e instanceof SyntaxError || e instanceof RangeError)) throw e;
    return null;
  }
}

/** Payload of a `CallToolResult`: a protocol error as `{ok: false}`, a single text block decoded as JSON by `read` (`parseJsonLongInts` for the text the model reads; a text it cannot read exactly stays text), several blocks joined. */
export function pickToolPayload(
  result: ToolCallResult,
  read: (text: string) => unknown = (text) => JSON.parse(text) as unknown,
): unknown {
  const content = result.content;
  if (result.isError === true) {
    const txt =
      content
        .filter(isTextBlock)
        .map((i) => i.text)
        .join("\n\n")
        .trim() || "erreur outil (MCP isError)";
    const decode = jsonOrNull(txt, read);
    if (estDict(decode) && (decode["ok"] === false || Object.hasOwn(decode, "error")))
      return { ...decode, ok: false };
    return { ok: false, error: safeSlice(txt, 0, 2000) };
  }
  const [first, ...rest] = content;
  if (first === undefined) return result.structuredContent ?? content;
  if (rest.length === 0) {
    if (!isTextBlock(first)) return contentBlockText(first);
    try {
      return read(first.text);
    } catch (e) {
      if (!(e instanceof SyntaxError || e instanceof RangeError)) throw e;
      return first.text;
    }
  }
  return content.map((item) => (isTextBlock(item) ? item.text : contentBlockText(item))).join("\n\n");
}

interface OptionsExecution {
  meta?: Dict | null;
  onProgress?: OptionsAppelClient["onProgress"];
  onLog?: SurJournal | null;
  timeoutS: number;
  queueTimeoutS?: number;
  signal?: AbortSignal | undefined;
  pool?: PoolMcp;
}

/** Failure of a call as the model and the account see it: the address of a shared server is masked, the log keeps the full message. */
function callError(cfg: McpConfig, toolName: string, e: unknown): string {
  const full = flattenExceptionMessage(e, Number.MAX_SAFE_INTEGER);
  if (sharedId(cfg.id) === null) return safeSlice(full, 0, 300);
  const masked = maskAddress(full, cfg.url);
  if (masked !== full)
    toolsLog.warn(
      `'${toolName}' sur le serveur partagé '${cfg.name ?? "?"}' en échec : ${safeSlice(full, 0, 300)}`,
    );
  return safeSlice(masked, 0, 300);
}

/** Call of an MCP tool returned as JSON: timeout, full queue and failures become a tool error; only cancellation goes through. */
export async function runMcpTool(
  toolCfgMap: ReadonlyMap<string, McpConfig>,
  toolName: string,
  finalArgs: Dict,
  options: OptionsExecution,
): Promise<string> {
  const cfg = toolCfgMap.get(toolName);
  if (cfg === undefined || Object.keys(cfg).length === 0)
    return JSON.stringify(
      err(
        "tool_not_available",
        `${toolName} is not available in this run (unknown, disabled or not offered here)`,
        {
          fix:
            "Use only the tools listed for you. A sub-agent leaves this step to its parent and lists it under " +
            "'Left open' in its report; otherwise tell the user which tool is missing.",
        },
      ),
    );
  const pool = options.pool ?? poolMcp;
  try {
    const res = await pool.callTool(cfg, toolName, finalArgs, {
      resolveClient: resolveMcpClient,
      meta: options.meta ?? null,
      onProgress: options.onProgress ?? null,
      onLog: options.onLog ?? null,
      execTimeoutS: options.timeoutS,
      queueTimeoutS: options.queueTimeoutS ?? TOOL_QUEUE_WAIT_S,
      signal: options.signal,
    });
    return stringifyExactInts(pickToolPayload(res, parseJsonLongInts));
  } catch (e) {
    if (estAnnulation(e, options.signal)) throw e;
    if (e instanceof DelaiDepasse) return toolTimeoutJson(toolName, options.timeoutS);
    if (e instanceof McpFileSaturee)
      return JSON.stringify({
        ok: false,
        error: e.message,
        fix:
          "Le serveur d'outils est saturé par d'autres appels — " +
          "l'outil n'a PAS été exécuté. Réduis le parallélisme ou " +
          "réessaie dans un instant.",
      });
    return JSON.stringify({ error: callError(cfg, toolName, e) });
  }
}

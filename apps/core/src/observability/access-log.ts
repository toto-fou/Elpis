// SPDX-License-Identifier: MIT
/** apps/core/src/observability/access-log.ts — shared log of the process (shared_infra/observability/access_logging.py): startup line, copy of the process logs, one line per HTTP request, explicit events (read back by admin/journaux.ts). */
import type { ServerResponse } from "node:http";

import { ipDuClient } from "@elpis/auth";
import type { Reseau, Session } from "@elpis/auth";
import { bestEffort, safeSlice } from "@elpis/common";
import type { FastifyInstance, FastifyRequest } from "fastify";

import { sharedLogPath, sharedLogWriter, maskPreviewTokens } from "../events/shared-log";
import type { LogWriter } from "../events/shared-log";
import type { EcrireJournal } from "../events/systeme";
import { installerCrochetJournal } from "../journal";
import type { CrochetJournal } from "../journal";
import { decouperCible, desechapper, erreursInattendues } from "@elpis/http";

/** Paths never logged (very chatty, of no value). */
const HTTP_SKIP_EXACT: ReadonlySet<string> = new Set(["/api/health", "/api/system-events", "/favicon.ico"]);
const HTTP_SKIP_PREFIXES: readonly string[] = ["/static/", "/avatars/", "/api/webhooks/", "/webview/"];

/** 404s expected on a process that does not serve these prefixes: downgraded to DEBUG, never streamed live. */
const EXPECTED_404_BY_MODE: readonly (readonly [string, string])[] = [
  ["admin", "/api/llm/"],
  ["admin", "/api/saved/"],
  ["admin", "/api/sandbox/"],
  ["admin", "/api/chat/"],
  ["admin", "/api/pipelines"],
  ["admin", "/api/inbox/"],
  ["admin", "/api/mcp/"],
  ["admin", "/api/playwright/"],
  ["admin", "/api/diag/"],
  ["admin", "/api/debug/"],
  ["admin", "/api/tools/"],
  ["admin", "/api/prompts"],
  ["admin", "/ws/"],
  ["main", "/api/admin/"],
  // Remote code is removed: old workstation plugins still poll /api/code/pull every 5 s.
  ["main", "/api/code/"],
  ["main", "/api/cli/"],
  ["main", "/opencode"],
];

const CATEGORY_RULES: readonly (readonly [readonly string[], string])[] = [
  [["/api/login-lite", "/api/logout-lite", "/api/users/change-password", "/api/me-lite"], "auth"],
  [["/api/admin/"], "admin"],
];

/** `_categorize`: first rule with a matching prefix, else `http`. */
function categorize(path: string): string {
  for (const [prefixes, category] of CATEGORY_RULES)
    if (prefixes.some((p) => path === p || path.startsWith(p))) return category;
  return "http";
}

function skippedByAccessLog(path: string): boolean {
  return HTTP_SKIP_EXACT.has(path) || HTTP_SKIP_PREFIXES.some((p) => path.startsWith(p));
}

/** `repr(exc)` of an exception: `Type('message')`, `Type()` without a message. */
export function errorRepr(e: unknown): string {
  if (!(e instanceof Error)) return JSON.stringify(e);
  return e.message ? `${e.name}(${JSON.stringify(e.message)})` : `${e.name}()`;
}

interface ProcessLog {
  readonly service: string;
  readonly path: string;
  readonly write: LogWriter;
}

let current: ProcessLog | null = null;
let history: CrochetJournal | null = null;

/** Hook of the process logs: bus history (`SSELogHandler`) and shared file (`FileEventHandler`), each best effort. */
function relay(level: string, message: string, date: Date): void {
  try {
    history?.(level, maskPreviewTokens(message), date);
  } finally {
    current?.write({
      level,
      category: level === "ERROR" || level === "CRITICAL" ? "system" : "app",
      message,
      logger: "uvicorn.error",
    });
  }
}

/** `configure(service)`: writer of the process and copy of its logs; the "starting" line marks the startup (once per service and file). */
export function configureProcessLog(service: string, path: string): LogWriter {
  if (current?.service === service && current.path === path) return current.write;
  current?.write.close();
  current = { service, path, write: sharedLogWriter(path, service) };
  installerCrochetJournal(relay);
  current.write({
    level: "INFO",
    category: "system",
    message: `Service '${service}' starting (pid=${process.pid})`,
    logger: "access_logging",
  });
  return current.write;
}

/** Writer of the process when configured (for this file, when one is given). */
export function processWriter(path?: string): LogWriter | null {
  if (current === null || (path !== undefined && current.path !== path)) return null;
  return current.write;
}

/** In-memory history of the bus, fed by the same hook as the shared file. */
export function setLogHistory(h: CrochetJournal | null): void {
  history = h;
  installerCrochetJournal(relay);
}

/** For tests: writer closed, hook removed. */
export function forgetProcessLog(): void {
  current?.write.close();
  current = null;
  history = null;
  installerCrochetJournal(null);
}

/** Without `configure`, the default file and the `APP_SERVICE` service (main by default), as at module import. */
function currentWriter(): LogWriter {
  if (current === null) {
    const service = (process.env["APP_SERVICE"] ?? "main").toLowerCase();
    const path = sharedLogPath();
    current = { service, path, write: sharedLogWriter(path, service) };
  }
  return current.write;
}

/** `log_event`: explicit application event; `live: false` keeps it out of the staff console. */
export function logEvent(
  category: string,
  level: string,
  message: string,
  options: { live?: boolean; extras?: Readonly<Record<string, unknown>> } = {},
): void {
  currentWriter()({
    level: level.toUpperCase(),
    category,
    message,
    logger: "app",
    extras: options.extras ?? null,
    live: options.live ?? true,
  });
}

interface AccessLogOptions {
  readonly service: string;
  readonly trustedProxies: readonly Reseau[];
  readonly write?: () => EcrireJournal;
}

/** `request.session.get("user_id")` read after handling (login and logout included); unreadable → none. */
function sessionAccount(request: FastifyRequest): number | null {
  return (
    bestEffort("[observability] access log session account", () => {
      const s = (request as { session?: Session | null }).session;
      const sid = s?.contenu()["user_id"];
      return typeof sid === "number" && Number.isSafeInteger(sid) && sid > 0 ? sid : null;
    }) ?? null
  );
}

function accessLevel(status: number, path: string, service: string): string {
  if (status === 404 && EXPECTED_404_BY_MODE.some(([mode, p]) => service === mode && path.startsWith(p)))
    return "DEBUG";
  if (status >= 500) return "ERROR";
  return status >= 400 ? "WARNING" : "INFO";
}

/** `http` line of a finished request: status, duration, account, IP (the security log's, `ipDuClient`), unexpected exception. */
function logRequest(
  request: FastifyRequest,
  response: ServerResponse,
  path: string,
  start: number,
  o: AccessLogOptions,
): void {
  let status = response.headersSent ? response.statusCode : 0;
  const error = erreursInattendues.get(request);
  if (error !== undefined) status = status || 500;
  const duration = Math.trunc(performance.now() - start);
  const uid = sessionAccount(request);
  const ip = ipDuClient(request, o.trustedProxies);
  const category = categorize(path);
  const level = accessLevel(status, path, o.service);
  let message = `${request.method} ${path} → ${status} (${duration}ms) ${uid === null ? "uid=-" : `uid=${uid}`} ip=${ip}`;
  if (error !== undefined) message += ` err=${safeSlice(errorRepr(error), 0, 200)}`;
  const live =
    level !== "DEBUG" &&
    (status >= 400 || ["admin", "auth", "security"].includes(category) || path.startsWith("/api/admin"));
  (o.write ?? currentWriter)()({
    level,
    category,
    message,
    logger: "http",
    extras: { method: request.method, path, status, duration_ms: duration, user_id: uid, ip },
    live,
  });
}

/** `RequestLoggingMiddleware`: one line per finished HTTP request (WebSocket and chatty paths excluded), written when the response ends. */
export function accessLog(o: AccessLogOptions): (app: FastifyInstance) => void {
  return (app) => {
    app.addHook("onRequest", async (request, response) => {
      if (request.ws) return;
      const path = desechapper(decouperCible(request.originalUrl).chemin);
      if (skippedByAccessLog(path)) return;
      const start = performance.now();
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        bestEffort("[observability] access log line", () =>
          logRequest(request, response.raw, path, start, o),
        );
      };
      response.raw.once("finish", finish);
      response.raw.once("close", finish);
    });
  };
}

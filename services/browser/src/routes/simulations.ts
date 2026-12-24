// SPDX-License-Identifier: MIT
/** services/browser/src/routes/simulations.ts — /mock/*: simulated responses for the requests of a session. */
import type { Application, Request, Response } from "express";

import type { ServiceContext, Session, Simulation } from "../context.ts";
import { compilerMotif } from "../motif.ts";
import { interceptors } from "../request.ts";
import { handleExpected, tolerated } from "../best-effort.ts";

/** Body of /mock/add, each field checked by validMock. */
interface MockAddBody {
  url_pattern?: unknown;
  is_regex?: unknown;
  method?: unknown;
  body?: unknown;
  content_type?: unknown;
  headers?: unknown;
  status?: unknown;
  delay_ms?: unknown;
  times?: unknown;
}

/** Body of /mock/remove. */
interface MockRemoveBody {
  url_pattern?: string;
  id?: string;
}

/** The invalid_mock error of the first invalid field. */
interface MockRefusal {
  error: string;
  code: "invalid_mock";
  field: string;
  fix: string;
}

/** Outcome of validMock: the checked mock (and a warning), or the error. */
type CheckedMock =
  | { error: MockRefusal; mock?: undefined; warning?: undefined }
  | { error?: undefined; mock: Omit<Simulation, "id" | "created_at">; warning?: string };

// Registered ONCE per session, at its first mock: adding and removing then only change its list; none applies during a vault login.
async function ensureMockHandler(session: Session) {
  if (session._mockHandlerRegistered) return;
  const { context } = session;
  session._mocks = session._mocks || [];
  // Use context.route so it covers all pages in the session (incl. new tabs).
  await context.route("**/*", async (route, request) => {
    if (session._mocksSuspended) return route.fallback().catch(tolerated("simulations.fallback"));
    const url = request.url();
    const method = request.method();
    const mocks = session._mocks || [];
    // The first mock added wins when several match (the most precise first, a catch-all after).
    for (const m of mocks) {
      if (m._exhausted) continue;
      if (m.method && m.method.toUpperCase() !== method) continue;
      if (!(m._re ? m._re.test(url) : url.includes(m.url_pattern))) continue;
      if (m.delay_ms && m.delay_ms > 0) await new Promise((r) => setTimeout(r, m.delay_ms));
      m._used = (m._used || 0) + 1;
      if (m.times !== -1 && m._used >= m.times) m._exhausted = true;
      try {
        await route.fulfill({
          status: m.status,
          contentType: m.content_type,
          body: m.body || "",
          headers: m.headers || {},
        });
      } catch {
        m._used -= 1; /* route may have been aborted by another handler */
      }
      return;
    }
    // No mock: the request goes on (the guard of the destinations decides).
    try {
      await route.fallback();
    } catch (e) {
      handleExpected("simulations.fallback", e);
    }
  });
  session._mockHandlerRegistered = true;
}

const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const PRIORITY_NOTE =
  "When several mocks match a request, the first added (still active) wins: add the most specific first, a catch-all last.";

// Checked mock: pattern (substring; regular expression with is_regex, raw or /…/flags), status 100-599, delay, times, method, text body and headers; else the invalid_mock error of the first wrong field.
function validMock(b: MockAddBody): CheckedMock {
  const refusal = (field: string, message: string): CheckedMock => ({
    error: {
      error: message,
      code: "invalid_mock",
      field,
      fix: "Fix that field and call add again: url_pattern (substring, or regular expression with is_regex=true), status 100-599, delay_ms 0-60000, times -1 (unlimited) or 1 and more.",
    },
  });
  const integer = (v: unknown, fallback: number): number =>
    v === undefined || v === null
      ? fallback
      : (typeof v === "number" || (typeof v === "string" && /^-?\d+$/.test(v.trim()))) &&
          Number.isInteger(Number(v))
        ? Number(v)
        : NaN;
  const {
    url_pattern: pattern,
    is_regex = false,
    method = "",
    body = "",
    content_type = "application/json",
    headers = {},
  } = b;
  if (typeof pattern !== "string" || !pattern)
    return refusal("url_pattern", "url_pattern is required (a non-empty string).");
  if (typeof is_regex !== "boolean") return refusal("is_regex", "is_regex must be true or false.");
  let re = null;
  if (is_regex) {
    const delimite = /^\/(.+)\/([a-z]*)$/s.exec(pattern);
    try {
      re = delimite ? compilerMotif(delimite[1]!, delimite[2]!.replace(/[gy]/g, "")) : compilerMotif(pattern);
    } catch (e) {
      return refusal("url_pattern", `url_pattern is not a valid regular expression: ${(e as Error).message}`);
    }
  }
  const status = integer(b.status, 200),
    delay = integer(b.delay_ms, 0),
    times = integer(b.times, -1);
  if (!(status >= 100 && status <= 599))
    return refusal(
      "status",
      `status must be an HTTP status between 100 and 599 (got ${JSON.stringify(b.status)}).`,
    );
  if (!(delay >= 0 && delay <= 60000))
    return refusal("delay_ms", `delay_ms must be between 0 and 60000 (got ${JSON.stringify(b.delay_ms)}).`);
  if (!(times === -1 || times >= 1))
    return refusal("times", `times must be -1 (unlimited) or at least 1 (got ${JSON.stringify(b.times)}).`);
  if (typeof method !== "string" || (method && !HTTP_METHODS.has(method.toUpperCase())))
    return refusal("method", `method must be empty (any) or one of ${[...HTTP_METHODS].join(", ")}.`);
  if (body !== null && typeof body !== "string")
    return refusal("body", "body must be a string (serialize JSON yourself).");
  if (typeof content_type !== "string") return refusal("content_type", "content_type must be a string.");
  if (
    !headers ||
    typeof headers !== "object" ||
    Array.isArray(headers) ||
    Object.values(headers).some((v) => typeof v !== "string")
  )
    return refusal("headers", "headers must be an object of strings.");
  const airRegex = !is_regex && /\.[*+]|\\[dwsDWS.?/]|^\^|\$$/.test(pattern);
  return {
    mock: {
      url_pattern: pattern,
      is_regex,
      _re: re,
      status,
      body: body || "",
      content_type,
      delay_ms: delay,
      times,
      method: method.toUpperCase(),
      headers: headers as Record<string, string>,
    },
    ...(airRegex
      ? {
          warning:
            "url_pattern is matched as a plain substring of the URL; it looks like a regular expression: add is_regex=true to match it as one.",
        }
      : {}),
  };
}

export function registerMockRoutes(app: Application, ctx: ServiceContext) {
  const { getSession } = interceptors(ctx);
  app.post(
    "/mock/add",
    getSession,
    async (req: Request<MockAddBody>, res: Response): Promise<Response | void> => {
      try {
        const v = validMock(req.body);
        if (v.error) return res.status(400).json(v.error);
        await ensureMockHandler(req.session!);
        req.session!._mocks = req.session!._mocks || [];
        const id = `mock_${Math.random().toString(36).substring(2, 10)}`;
        req.session!._mocks.push({ id, ...v.mock, _used: 0, _exhausted: false, created_at: Date.now() });
        const n = req.session!._mocks.length;
        res.json({
          status: "added",
          id,
          mocks_count: n,
          is_regex: v.mock.is_regex,
          ...(n > 1 ? { note: PRIORITY_NOTE } : {}),
          ...(v.warning ? { warning: v.warning } : {}),
        });
      } catch (e) {
        res.status(500).json({ error: (e as Error).message });
      }
    },
  );

  app.get("/mock/list", getSession, async (req: Request, res: Response) => {
    const list = (req.session!._mocks || []).map((m) => ({
      id: m.id,
      url_pattern: m.url_pattern,
      status: m.status,
      delay_ms: m.delay_ms,
      times: m.times,
      used: m._used || 0,
      exhausted: !!m._exhausted,
      method: m.method || "ANY",
      is_regex: !!m.is_regex,
    }));
    res.json({ count: list.length, mocks: list, precedence: PRIORITY_NOTE });
  });

  app.post("/mock/clear", getSession, async (req: Request, res: Response) => {
    const n = (req.session!._mocks || []).length;
    req.session!._mocks = [];
    res.json({ status: "cleared", removed: n });
  });

  app.post("/mock/remove", getSession, async (req: Request<MockRemoveBody>, res: Response) => {
    const { url_pattern, id } = req.body;
    const before = (req.session!._mocks || []).length;
    req.session!._mocks = (req.session!._mocks || []).filter((m) =>
      id && m.id === id ? false : url_pattern && m.url_pattern === url_pattern ? false : true,
    );
    res.json({ status: "removed", removed: before - req.session!._mocks.length });
  });
}

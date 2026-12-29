// SPDX-License-Identifier: MIT
/** services/browser/src/request.ts — middlewares of a call (its session, step counter and image, downloads and navigation started by a gesture) and coded errors. */
import type { NextFunction, Request, RequestHandler, Response } from "express";

import { screenshotsRequested, writeScreenshot, explicitScreenshotName, callStep } from "./captures.ts";
import type { ServiceContext } from "./context.ts";
import { announceTabs } from "./events.ts";
import { NAVIGATING_GESTURES, navigationFields, followNavigation } from "./gesture_util.ts";
import { LOCK_MAX_W, LOCK_WAIT_MS } from "./settings.ts";
import { errorCode } from "./result_util.ts";
import { tolerated } from "./best-effort.ts";
import { acquireLock } from "./session_lock.ts";
import type { LockError, Release } from "./session_lock.ts";
import { ownerFromRequest, pingPage } from "./session_util.ts";
import { closeSession } from "./sessions.ts";

/** Call as the middlewares see it, whatever the body and the query of its route. */
export type Call = Request<unknown, object>;

async function getSession(
  ctx: ServiceContext,
  req: Call,
  res: Response,
  next: NextFunction,
): Promise<Response | void> {
  const { sessions } = ctx;
  const sid =
    (req.body as { session_id?: string } | undefined)?.session_id ||
    (req.query as { session_id?: string } | undefined)?.session_id;
  // A session of another account answers exactly as an unknown one.
  const session = sessions.get(sid ?? "");
  if (!sid || !session || session.owner !== ownerFromRequest(req))
    return res.status(404).json({ error: "Session not found." });
  // Login in progress: refused before the ping and the lock, checked again under the lock (a client that left gives it back before /login ends).
  if (session._connexionEnCours) return res.status(409).json(LOGIN_IN_PROGRESS);
  // Bounded ping: a frozen page does not hold the call (the routes have their own time limits), a crashed one closes its session.
  const verdict = await pingPage(session.page, 3000);
  if (verdict === "crashed") {
    await closeSession(ctx, sid, "page_crash_on_request");
    return res.status(410).json({ error: "Session expired (page crash)." });
  }
  session.lastActivity = Date.now();
  // One lock per session for every route, released when the reply finishes or closes (a client that leaves included).
  let release: Release;
  try {
    release = await acquireLock(session._lock, { waitMs: LOCK_WAIT_MS, maxWaiters: LOCK_MAX_W });
  } catch (e) {
    const code = (e as LockError).code === 429 ? 429 : 423;
    return res.status(code).json({
      error:
        code === 429
          ? "Session queue full: try again in a moment."
          : "Session busy (long operation in progress): try again.",
      retryable: true,
    });
  }
  // The session may have been closed while the call waited its turn.
  if (!sessions.has(sid)) {
    release();
    return res.status(410).json({ error: "Session expired." });
  }
  res.once("finish", release);
  res.once("close", release);
  if (session._connexionEnCours) return res.status(409).json(LOGIN_IN_PROGRESS);
  req.session = session;
  req.sessionId = session.id;
  announceTabs(req, res);
  next();
}

const LOGIN_IN_PROGRESS = Object.freeze({
  error: "A login is in progress on this session: retry once it has finished.",
  code: "secret_login_busy",
  retryable: true,
});

// Each successful reply counts a step (mark of since_step); images asked for: `screenshot_step` and step_<sid>_<n>.jpg written after the reply, outside the lock, except next to an explicit capture.
function autoSnapshot(ctx: ServiceContext, req: Call, res: Response, next: NextFunction): void {
  const { sessions } = ctx;
  const origJson = res.json.bind(res);
  res.json = function (this: Response, payload?: unknown): Response {
    try {
      const ok = this.statusCode >= 200 && this.statusCode < 300;
      const s = sessions.get(req.sessionId!);
      const page = req.session && req.session.page;
      if (ok && s && page && payload && typeof payload === "object" && !Array.isArray(payload)) {
        const n = callStep(req);
        const explicit = (payload as { screenshot?: unknown }).screenshot === explicitScreenshotName(req);
        if (screenshotsRequested(req) && !explicit) {
          (payload as { screenshot_step?: number }).screenshot_step = n;
          const name = `step_${req.sessionId}_${n}.jpg`;
          setImmediate(() => {
            void writeScreenshot(ctx, page, req.sessionId, name);
          });
        }
      }
    } catch (e) {
      console.error(`[autoSnapshot] EXCEPTION:`, (e as Error).message);
    }
    return origJson(payload);
  };
  next();
}

/** Elements listed by a call that are new, or whose (selector|type|text) key changed, since the step `since` (all of them without its snapshot); the snapshot of this call is kept under its own step, for the last 20 steps. */
export function changedSince<T extends { selector: string; type: string; text: string }>(
  req: Pick<Request, "session" | "pas">,
  listed: T[],
  since: number,
) {
  const key = (it: T): string => `${it.selector}|${it.type}|${it.text}`;
  const snapshots = (req.session!._inspectSnapshots ??= {});
  const step = callStep(req);
  snapshots[step] = new Set(listed.map(key));
  const steps = Object.keys(snapshots).map(Number);
  for (const old of steps.sort((a, b) => a - b).slice(0, -20)) delete snapshots[old];
  const prev = since > 0 ? snapshots[since] : undefined;
  if (!prev) return { step, items: listed, diff: null };
  const items = listed.filter((it) => !prev.has(key(it)));
  return {
    step,
    items,
    diff: { since_step: since, total_now: listed.length, added_or_changed: items.length },
  };
}

// Window in which a gesture can start a navigation (submit, link) before it is taken as absent.
export const NAV_GRACE_MS = 250;
// Duration of an /action or /chain call from its arrival, below the client's limit (10 s, 60 s): the wait for the landing page takes what remains.
export const GESTURE_BUDGET_MS = 9000;
export const CHAIN_BUDGET_MS = 55_000;

// Downloads started during a gesture (since the arrival of the call) joined to its reply: file, path, size (bounded wait for their saving).
export function downloadTracking(req: Call, res: Response, next: NextFunction): void {
  const s = req.session;
  if (!s || !Array.isArray(s.downloads)) return next();
  const since = req.receivedAt || Date.now();
  const send = res.json.bind(res);
  res.json = (body?: unknown): Response => {
    const started = s.downloads.filter((d) => d.start >= since);
    if (!started.length || res.statusCode >= 400 || !body || typeof body !== "object" || Array.isArray(body))
      return send(body);
    const delay = new Promise<null>((r) => setTimeout(r, DOWNLOAD_WAIT_MS, null));
    Promise.all(
      started.map((d) =>
        Promise.race([d.done, delay]).then((f) => f || { file: d.nom, status: "in_progress" }),
      ),
    )
      .then((files) => {
        (body as { downloads?: unknown[] }).downloads = files;
      }, tolerated("requete.downloads"))
      .finally(() => {
        try {
          send(body);
        } catch (e) {
          console.error("[download] response not sent:", (e as Error).message);
        }
      });
    return res;
  };
  next();
}
const DOWNLOAD_WAIT_MS = 5000;

export function gestureNavigationTracking(req: Call, res: Response, next: NextFunction): void {
  const page = req.session && req.session.page;
  if (!page || !NAVIGATING_GESTURES.has(req.body && (req.body as { type?: string }).type)) return next();
  const fin = followNavigation(page, { graceMs: NAV_GRACE_MS });
  res.once("close", fin.cancel);
  const send = res.json.bind(res);
  res.json = (body?: unknown): Response => {
    fin({ limite: (req.receivedAt || Date.now()) + GESTURE_BUDGET_MS })
      .then((nav) => {
        if (nav && res.statusCode < 400 && body && typeof body === "object" && !Array.isArray(body))
          Object.assign(body, navigationFields(nav));
      }, tolerated("requete.navigationFields"))
      .finally(() => {
        try {
          send(body);
        } catch (e) {
          console.error("[nav] response not sent:", (e as Error).message);
        }
      });
    return res;
  };
  next();
}

/** Error with a stable code and a context for the reply. */
export interface CodedError extends Error {
  code?: string;
  details?: Record<string, unknown>;
}

export function codedError(
  code: string,
  message: string,
  details: Record<string, unknown> | null = null,
): CodedError {
  const e: CodedError = new Error(message);
  e.code = code;
  if (details) e.details = details;
  return e;
}

// Error reply of a route: status by code (not found 404, click intercepted 409, else 500), code and context of the error.
export function replyError(res: Response, e: unknown, extra: Record<string, unknown> = {}): Response {
  const code = errorDetails(e).code || errorCode((e as Error).message);
  const status = code === "element_not_found" ? 404 : code === "click_intercepted" ? 409 : 500;
  return res.status(status).json({ error: (e as Error).message, ...errorDetails(e), ...extra });
}

// Code and context of an error that the service raised, for the body of the reply.
export function errorDetails(e: unknown): { code?: string; [field: string]: unknown } {
  const out: { code?: string; [field: string]: unknown } = {};
  const err = e as { code?: unknown; details?: unknown } | null | undefined;
  if (err && typeof err.code === "string" && /^[a-z][a-z0-9_]*$/.test(err.code)) out.code = err.code;
  if (err && err.details && typeof err.details === "object") Object.assign(out, err.details);
  return out;
}

/** Middlewares of a route family, bound to the service context: session of the call (getSession), step count and step screenshot (autoSnapshot). */
export function interceptors(ctx: ServiceContext): {
  getSession: RequestHandler<unknown, object>;
  autoSnapshot: RequestHandler<unknown, object>;
} {
  return {
    getSession: (req, res, next) => getSession(ctx, req, res, next),
    autoSnapshot: (req, res, next) => autoSnapshot(ctx, req, res, next),
  };
}

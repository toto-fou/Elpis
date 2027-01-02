// SPDX-License-Identifier: MIT
/** services/browser/src/main.ts — entry point of the browser service (`node dist/main.mjs`), started by the tool host in an account's sandbox: Unix socket and call token required, filtering relay, routes and replies to their errors. */
import express from "express";
import type { NextFunction, Request, Response } from "express";
import { rateLimit } from "express-rate-limit";
import fs from "fs";

import { safeDetail } from "./best-effort.ts";
import { createContext } from "./context.ts";
import { startRelay } from "./proxy_guard.ts";
import { replyError } from "./request.ts";
import { createFolders, SCREENSHOT_DIR } from "./settings.ts";
import { cleanOutput, normalizeError } from "./result_util.ts";
import { registerActionRoutes } from "./routes/action.ts";
import { registerAdminRoutes } from "./routes/administration.ts";
import { registerChainRoutes } from "./routes/chain.ts";
import { registerLoginRoutes } from "./routes/login.ts";
import { registerStartRoutes } from "./routes/start.ts";
import { registerMiscRoutes } from "./routes/misc.ts";
import { registerRecorderRoutes } from "./routes/recorder.ts";
import { registerInspectRoutes } from "./routes/inspection.ts";
import { registerLocatorRoutes } from "./routes/locate.ts";
import { registerObserveRoutes } from "./routes/observation.ts";
import { registerTabRoutes } from "./routes/tabs.ts";
import { registerPageRoutes } from "./routes/page.ts";
import { registerMockRoutes } from "./routes/simulations.ts";
import { startCleanups, gracefulShutdown } from "./sessions.ts";
import { tokenGuard } from "./service_auth.ts";
import { checkAndNote, onlySites } from "./own_code.ts";

// Socket of the service in the sandbox; its loopback is reached directly, everything else through the host relay.
const LISTEN_SOCKET = process.env.FIREFOX_SERVICE_SOCKET || "/run/elpis/browser.sock";
// Both tokens, on one line of standard input: the environment of a process is readable from outside it.
const [TOKEN = "", RELAY_TOKEN = ""] = fs.readFileSync(0, "utf8").trim().split(" ");
if (!TOKEN) {
  console.error(
    "[browser-service] Its call token, on standard input, is required: the browser service only runs inside an account's sandbox, started by the tool host.",
  );
  process.exit(1);
}
// Calls accepted per second, all together (PW_RATE_MAX_PER_S).
const RATE_MAX_PER_S = Math.max(1, parseInt(process.env.PW_RATE_MAX_PER_S || "300", 10) || 300);
// Without a call for BROWSER_IDLE_EXIT_S (0: never), the service stops; the host starts it again on the next pw_* tool. A timer holds 24 days at most.
const IDLE_EXIT_MS = Math.min((Number(process.env.BROWSER_IDLE_EXIT_S) || 0) * 1000, 2 ** 31 - 1);
const idle = IDLE_EXIT_MS > 0 ? setTimeout(() => void gracefulShutdown(ctx, "idle"), IDLE_EXIT_MS) : null;

const app = express();
// Call rate bounded before anything else (token included): one caller, the tool host, hence one key; a runaway loop gets 429 instead of saturating the service.
app.use(
  rateLimit({
    windowMs: 1000,
    limit: RATE_MAX_PER_S,
    keyGenerator: () => "tool-host",
    standardHeaders: false,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: "Too many calls to the browser service: retry in a moment.",
        code: "rate_limited",
        retryable: true,
      });
    },
  }),
);
// Call token checked before the rest, static files included.
app.use(tokenGuard(TOKEN));
app.use((_req, _res, next) => {
  idle?.refresh();
  next();
});
app.use(express.json({ limit: "50mb" }));
// Express 5 leaves req.body undefined without a JSON body: routes read it as an object, as under Express 4.
app.use((req, _res, next) => {
  req.body ??= {};
  next();
});

// Screenshots, read back by the tool host alone.
app.use("/screenshots", express.static(SCREENSHOT_DIR));

createFolders();

// Every JSON response: errors with a stable code; messages and paths without ANSI sequences (page content untouched).
app.use((req, res, next) => {
  req.receivedAt = Date.now();
  const json = res.json.bind(res);
  res.json = (body?: unknown) => json(cleanOutput(normalizeError(body, res.statusCode)));
  next();
});

const relay = await startRelay({
  verify: checkAndNote,
  upstream: {
    socket: process.env.BROWSER_RELAY_SOCKET || "/run/elpis-net/browser-relay.sock",
    token: RELAY_TOKEN,
    onlySites: async () => ctx.asks && onlySites(ctx.browser),
  },
  log: (m) => console.warn(`[GUARD] ${m}`),
});
console.log(`[GUARD] filtering relay on 127.0.0.1:${relay.port}`);
const ctx = createContext(relay.port);

startCleanups(ctx);
process.on("SIGTERM", () => {
  void gracefulShutdown(ctx, "SIGTERM");
});
process.on("uncaughtException", (e) => {
  console.error("[FATAL]", e && e.stack ? e.stack : e);
  // Bounded stop: a frozen session close must not prevent the exit, and so the restart.
  setTimeout(() => process.exit(1), 15000).unref();
  void gracefulShutdown(ctx, "uncaughtException", 1);
});
// A rejected promise without a handler (often a page closed during a wait) is logged: it must neither go unnoticed nor stop the service for every session.
process.on("unhandledRejection", (reason) => {
  console.error(`[UNHANDLED] ${reason instanceof Error ? reason.name : "non-error"}: ${safeDetail(reason)}`);
});

registerStartRoutes(app, ctx);
registerActionRoutes(app, ctx);
registerLocatorRoutes(app, ctx);
registerInspectRoutes(app, ctx);
registerPageRoutes(app, ctx);
registerTabRoutes(app, ctx);
registerMiscRoutes(app, ctx);
registerChainRoutes(app, ctx);
registerObserveRoutes(app, ctx);
registerMockRoutes(app, ctx);
// An error of a route above is answered with its message; before its session, the call has not reached the route.
app.use((err: unknown, req: Request, res: Response, next: NextFunction) =>
  req.session ? replyError(res, err) : next(err),
);

// Registered after it: the message of a login could quote what was typed, its errors only get the last resort.
registerLoginRoutes(app, ctx);
registerAdminRoutes(app, ctx);
registerRecorderRoutes(app, ctx);

// Last resort for a route that throws: a JSON error with no stack and no message (the log has the error name and a sanitized detail).
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error(`[ROUTE] ${err instanceof Error ? err.name : "non-error"}: ${safeDetail(err)}`);
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.status(500).json({ error: "The browser service failed on this call.", code: "browser_error" });
});

// Unix socket of the sandbox (/run/elpis/browser.sock), reached by the tool host with the sandbox token; the host removed the former one.
app.listen(LISTEN_SOCKET, () => {
  try {
    fs.chmodSync(LISTEN_SOCKET, 0o666);
  } catch (e) {
    console.error("[LISTEN] chmod", (e as Error).message);
  }
  console.log(`[LISTEN] ${LISTEN_SOCKET}`);
});

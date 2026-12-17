// SPDX-License-Identifier: MIT
/** services/browser/src/main.ts — entry point of the browser service (`node dist/main.mjs`), started by the tool host in an account's sandbox: Unix socket and call token required, filtering relay, routes registered in their historical order. */
import express from "express";
import type { NextFunction, Request, Response } from "express";
import { rateLimit } from "express-rate-limit";
import fs from "fs";
import path from "path";

import { ignoreErrno, safeDetail } from "./best-effort.ts";
import { creerContexte } from "./contexte.ts";
import { demarrerRelais } from "./proxy_guard.ts";
import { BASE_DIR, creerDossiers, TRACE_DIR, VIDEO_DIR } from "./reglages.ts";
import { nettoyerSortie, normaliserErreur } from "./result_util.ts";
import { registerActionRoutes } from "./routes/action.ts";
import { registerAdminRoutes } from "./routes/administration.ts";
import { registerChainRoutes } from "./routes/chaine.ts";
import { registerLoginRoutes } from "./routes/connexion.ts";
import { registerStartRoutes } from "./routes/demarrage.ts";
import { registerMiscRoutes } from "./routes/divers.ts";
import { registerRecorderRoutes } from "./routes/enregistreur.ts";
import { registerInspectRoutes } from "./routes/inspection.ts";
import { registerLocatorRoutes } from "./routes/localiser.ts";
import { registerObserveRoutes } from "./routes/observation.ts";
import { registerTabRoutes } from "./routes/onglets.ts";
import { registerPageRoutes } from "./routes/page.ts";
import { registerMockRoutes } from "./routes/simulations.ts";
import {
  demarrerNettoyages,
  gracefulShutdown,
  MAX_SESSIONS_PER_GROUP,
  MAX_SESSIONS_PER_OWNER,
} from "./sessions.ts";
import { gardeJeton } from "./service_auth.ts";
import { verifierBac } from "./url_guard.ts";

// Started by the tool host in an account's sandbox: Unix socket (FIREFOX_SERVICE_SOCKET) and sandbox token
// (BROWSER_SERVICE_TOKEN) required; the sandbox loopback is reached directly, everything else through the host relay
// (BROWSER_RELAY_SOCKET), which judges destinations and injects secrets.
const LISTEN_SOCKET = (process.env.FIREFOX_SERVICE_SOCKET || "").trim();
const TOKEN = (process.env.BROWSER_SERVICE_TOKEN || "").trim();
for (const [missing, name] of [
  [!LISTEN_SOCKET, "FIREFOX_SERVICE_SOCKET (its Unix socket)"],
  [!TOKEN, "BROWSER_SERVICE_TOKEN (its call token)"],
] as const) {
  if (!missing) continue;
  console.error(
    `[browser-service] ${name} is required: the browser service only runs inside an account's sandbox, started by the tool host.`,
  );
  process.exit(1);
}
// Calls accepted per second, all together (PW_RATE_MAX_PER_S).
const RATE_MAX_PER_S = Math.max(1, parseInt(process.env.PW_RATE_MAX_PER_S || "300", 10) || 300);
// The service stops after this many seconds without a call (0 = never).
const IDLE_EXIT_MS = Math.max(0, parseInt(process.env.BROWSER_IDLE_EXIT_S || "0", 10) || 0) * 1000;
let lastCallAt = Date.now();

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
app.use(gardeJeton(TOKEN));
app.use((_req, _res, next) => {
  lastCallAt = Date.now();
  next();
});
app.use(express.json({ limit: "50mb" }));
// Express 5 leaves req.body undefined without a JSON body: routes read it as an object, as under Express 4.
app.use((req, _res, next) => {
  req.body ??= {};
  next();
});

// ── Screenshots served as static files (no cache). No CORS header: only
// Elpis' backend reads them back, server to server.
app.use(
  "/screenshots",
  (req, res, next) => {
    res.set("Cache-Control", "no-store, no-cache, must-revalidate");
    next();
  },
  express.static(path.join(BASE_DIR, "screenshots")),
);

creerDossiers();

// Every JSON response: errors with a stable code; messages and paths without ANSI sequences (page content untouched).
app.use((req, res, next) => {
  req.recuA = Date.now();
  const json = res.json.bind(res);
  res.json = (body?: unknown) => json(nettoyerSortie(normaliserErreur(body, res.statusCode)));
  next();
});

// ── Serve videos & traces statically (Phase 5) — registered after the dirs
//    are defined (VIDEO_DIR/TRACE_DIR consts) to avoid a TDZ at module load.
app.use("/videos", express.static(VIDEO_DIR));
app.use("/traces", express.static(TRACE_DIR));

// ════════════════════════════════════════════════════════════════════
//  DESTINATIONS (cf. url_guard.js, proxy_guard.js)
// ════════════════════════════════════════════════════════════════════
//  The filtering relay (proxy_guard.js) is authoritative: ALL browser traffic
//  goes through it (navigations, redirects, subresources, WebSocket, service
//  workers); the sandbox loopback is reached directly, the rest goes to the
//  host relay, which judges the destination (sandbox network profile, browser
//  policy). Before a requested navigation (goto, new tab, /start), only the
//  shape of the address is checked here.

const relay = await demarrerRelais({
  verifier: verifierBac(),
  amont: {
    socket: process.env.BROWSER_RELAY_SOCKET || "/run/elpis/browser-relay.sock",
    jeton: process.env.BROWSER_RELAY_TOKEN || "",
  },
  journal: (m) => console.warn(`[GUARD] ${m}`),
});
console.log(`[GUARD] filtering relay on 127.0.0.1:${relay.port}`);
const ctx = creerContexte(relay.port);

demarrerNettoyages(ctx);
process.on("SIGTERM", () => {
  void gracefulShutdown(ctx, "SIGTERM");
});
process.on("SIGINT", () => {
  void gracefulShutdown(ctx, "SIGINT");
});
process.on("uncaughtException", (e) => {
  console.error("[FATAL]", e && e.stack ? e.stack : e);
  // Bounded stop: a frozen session close must not prevent the exit
  // (and so the restart).
  setTimeout(() => process.exit(1), 15000).unref();
  void gracefulShutdown(ctx, "uncaughtException", 1);
});
// A rejected promise without a handler (often a page closed during a
// Playwright wait) is logged: it must neither go unnoticed nor stop the
// service for every session.
process.on("unhandledRejection", (reason) => {
  console.error(`[UNHANDLED] ${reason instanceof Error ? reason.name : "non-error"}: ${safeDetail(reason)}`);
});

// Routes, in the historical order of their registration.
registerStartRoutes(app, ctx);
registerLoginRoutes(app, ctx);
registerActionRoutes(app, ctx);
registerLocatorRoutes(app, ctx);
registerInspectRoutes(app, ctx);
registerPageRoutes(app, ctx);
registerTabRoutes(app, ctx);
registerMiscRoutes(app, ctx);
registerChainRoutes(app, ctx);
registerAdminRoutes(app, ctx);
registerObserveRoutes(app, ctx);
registerMockRoutes(app, ctx);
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

// Unix socket of the sandbox (/run/elpis/browser.sock), reached by the tool host with the sandbox token.
try {
  fs.unlinkSync(LISTEN_SOCKET);
} catch (e) {
  ignoreErrno("main.unlinkSocket", e, "ENOENT");
  /* absent */
}
app.listen(LISTEN_SOCKET, () => {
  try {
    fs.chmodSync(LISTEN_SOCKET, 0o666);
  } catch (e) {
    console.error("[LISTEN] chmod", (e as Error).message);
  }
  console.log(
    `Browser AGENT Server (Playwright, Chromium headless) running on ${LISTEN_SOCKET} (TTL: 15min, ${MAX_SESSIONS_PER_OWNER} sessions per owner, ${MAX_SESSIONS_PER_GROUP} for the account, subagents included)`,
  );
});
// Without a call for BROWSER_IDLE_EXIT_S, the service stops (the host restarts it on the next pw_* tool).
if (IDLE_EXIT_MS > 0) {
  let stopping = false;
  setInterval(
    () => {
      if (!stopping && Date.now() - lastCallAt > IDLE_EXIT_MS) {
        stopping = true;
        void gracefulShutdown(ctx, "idle", 0);
      }
    },
    Math.min(30000, IDLE_EXIT_MS),
  ).unref();
}

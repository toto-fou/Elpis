// SPDX-License-Identifier: MIT
/** services/browser/src/routes/start.ts — /start: session of an owner (reuse, saved state, context options, quotas, eviction), first navigation. */
import fs from "fs";
import path from "path";
import { devices } from "playwright";
import type { BrowserContextOptions } from "playwright";
import { v4 as uuidv4 } from "uuid";
import type { Application, Request, Response } from "express";
import type { LigneConsole, JournalReseau, ServiceContext, Session } from "../contexte.ts";
import { USER_AGENT, installerGarde, refusUrl, repondreRefus } from "../destinations.ts";
import {
  attachDialogHandler,
  attachPageLoggers,
  detailsNavigation,
  makeDialogState,
  suivreOnglets,
} from "../evenements.ts";
import { giveFile } from "../handover.ts";
import { safeRemoveOverlays } from "../interaction.ts";
import { authHint, cleanNavError } from "../nav_util.ts";
import { LOCK_MAX_W, LOCK_WAIT_MS, PW_MUTEX, RECORDINGS_DIR } from "../settings.ts";
import { sansAnsi } from "../result_util.ts";
import { origineDe } from "../secret_util.ts";
import { acquireLock, isLockRejection, makeLock } from "../session_lock.ts";
import type { ErreurVerrou, Liberer } from "../session_lock.ts";
import { planSessionSlot, safeDownloadName, safeOwner } from "../session_util.ts";
import type { SlotPlan } from "../session_util.ts";
import {
  MAX_SESSIONS_PER_GROUP,
  MAX_SESSIONS_PER_OWNER,
  _ownerStartLock,
  closeSession,
  ensureBrowser,
  findLiveSessionByOwner,
} from "../sessions.ts";
import { bestEffort, tolerated } from "../best-effort.ts";

/** Body of /start. */
interface StartBody {
  url: string;
  /** Cookies and storage the tool host kept for this owner. */
  storage_state?: Exclude<BrowserContextOptions["storageState"], string>;
  record_har?: boolean;
  device?: string;
  viewport?: { width: number; height: number };
  locale?: string;
  timezone?: string;
  color_scheme?: "light" | "dark" | "no-preference";
  touch?: boolean;
  isolated?: boolean;
  trace?: boolean;
  record_video?: boolean;
  owner?: string;
  group?: string;
  tls?: string | null;
  relay_binding?: { key: string; origins: string[] } | null;
}

/** First navigation of a started session: details of the reply, or navigation warning. */
type StartNav = Awaited<ReturnType<typeof detailsNavigation>> & { nav_warning?: string };

/** Relay binding of a session: key sent in BINDING_HEADER, origins that receive it. */
interface RelayBinding {
  key: string;
  origins: ReadonlySet<string | null>;
}

/** Limit that made a session give way. */
type Limit = "owner" | "group";

/** Chrome window, whose init script hides `chrome.runtime`. */
type ChromeWindow = Window & { chrome?: { runtime?: unknown } };

// Hint attached to a start that landed on a 401/407.
const startAuthHint = (nav: { http_status?: number | null }) => {
  const h = authHint(nav.http_status ?? null);
  return h ? { auth_hint: h } : {};
};

// HTTP authentication binding of the host relay (key and origins): the key goes in the BINDING_HEADER header of the session's requests to these origins only, and the relay adds Authorization.
const BINDING_HEADER = "x-elpis-binding";
function relayBinding(b: StartBody): RelayBinding | null | undefined {
  const l = b.relay_binding;
  if (l === undefined || l === null) return null;
  if (
    typeof l !== "object" ||
    typeof l.key !== "string" ||
    !/^[0-9a-f]{32,128}$/.test(l.key) ||
    !Array.isArray(l.origins) ||
    !l.origins.length ||
    l.origins.some((o) => origineDe(o) !== o)
  )
    return undefined;
  return { key: l.key, origins: new Set(l.origins) };
}

// Refusal (400) of a start with an unknown `tls`, an invalid relay binding, or one that would record that binding (HAR, trace); null otherwise.
export function startRefusal(b: StartBody) {
  if (b.tls !== undefined && b.tls !== null && b.tls !== "strict" && b.tls !== "insecure")
    return { error: "tls must be 'strict' or 'insecure'.", code: "invalid_option" };
  const binding = relayBinding(b);
  if (binding === undefined)
    return { error: "relay_binding must be { key, origins }.", code: "invalid_option" };
  if (binding && (b.record_har || b.trace))
    return {
      error: "HAR and trace recordings would keep the relay binding of HTTP authentication.",
      code: "recording_with_credentials",
    };
  if (b.tls && (b.record_har || b.trace))
    return {
      error: "A session for a vault secret cannot record a HAR or a trace.",
      code: "recording_with_credentials",
      fix: "Start again without record_har and trace.",
    };
  return null;
}

// Options fixed when a context is created: no effect on a reused session.
const CREATION_OPTIONS: (keyof StartBody)[] = [
  "record_har",
  "trace",
  "record_video",
  "device",
  "viewport",
  "locale",
  "timezone",
  "color_scheme",
  "touch",
];
const creationOptions = (b: StartBody) =>
  CREATION_OPTIONS.filter((k) => (k === "touch" ? typeof b[k] === "boolean" : Boolean(b[k])));

// Limit that made a session give way, in plain words for the model.
const SESSION_LIMITS: Record<Limit, () => string> = {
  owner: () => `at most ${MAX_SESSIONS_PER_OWNER} sessions per owner`,
  group: () => `at most ${MAX_SESSIONS_PER_GROUP} sessions for an account and its sub-agents`,
};

// Session about to give way: id, address, idle time and reason.
function evictionDescription(ctx: ServiceContext, sid: string, limit: Limit, now: number) {
  const { sessions } = ctx;
  const s: Partial<Session> = sessions.get(sid) || {};
  const url = bestEffort("start.pageUrl", () => s.page?.url?.() || "") ?? "";
  return {
    session_id: sid,
    url: url.substring(0, 120),
    idle_sec: Math.round((now - (s.lastActivity || now)) / 1000),
    isolated: Boolean(s.isolated),
    reason: `closed to stay within ${(SESSION_LIMITS[limit] || SESSION_LIMITS.owner)()}`,
  };
}

function evictionNotice(evicted: ReturnType<typeof evictionDescription>[]) {
  return (
    `To open this session, ${evicted.length} older idle session(s) of yours were closed (${evicted.map((e) => e.session_id).join(", ")}): ` +
    `${evicted[0]!.reason.replace(/^closed /, "")}. Their session_id no longer works; a session that is busy or opened for a secret is never closed.`
  );
}

// Refusal when every session of the requester is protected (busy or bound to a secret): which ones, and what to do.
function protectedSessionsRefusal(ctx: ServiceContext, slot: Extract<SlotPlan, { cause: "protegees" }>) {
  const { sessions } = ctx;
  const protectedSessions = (slot.protected || []).map((sid) => {
    const s: Partial<Session> = sessions.get(sid) || {};
    return { session_id: sid, why: s.tls ? "opened for a secret" : "busy" };
  });
  return {
    error: `Browser session limit reached (${(SESSION_LIMITS[slot.limit] || SESSION_LIMITS.owner)()}) and none of your sessions can be closed for this one: each is busy or opened for a secret.`,
    code: "browser_quota",
    protected_sessions: protectedSessions,
    fix: "Stop a session you no longer need with pw_session(action='stop', session_id=…), or reuse one: start without isolated=true reuses your main session (a new tab), and starting again for the same secret reuses its session.",
  };
}

export function registerStartRoutes(app: Application, ctx: ServiceContext) {
  const { sessions } = ctx;
  app.post("/start", async (req: Request<StartBody>, res: Response): Promise<Response | void> => {
    let _startRelease: Liberer | null = null;
    try {
      const {
        url,
        storage_state: storageState,
        record_har = false,
        device,
        viewport,
        locale,
        timezone,
        color_scheme,
        touch,
        isolated = false,
        trace = false,
        record_video = false,
      } = req.body;
      // The owner is required: it bounds access to the session, its saved states and its downloads.
      const owner = safeOwner(req.body.owner);
      if (!owner) return res.status(400).json({ error: "owner required." });
      // Quota group: the account of a sub-agent with an isolated session (absent: the owner alone).
      const group = safeOwner(req.body.group) || owner;
      // Session opened for a vault secret: TLS policy of the secret (`tls`), fresh context, never reused afterwards.
      const refusal = startRefusal(req.body);
      if (refusal) return res.status(400).json(refusal);
      const tls = req.body.tls || null;
      if (url) {
        const reason = await refusUrl(url);
        if (reason) return repondreRefus(res, url, reason);
      }

      if (PW_MUTEX && owner && !isolated && !tls) {
        try {
          _startRelease = await acquireLock(_ownerStartLock(ctx, owner), { waitMs: LOCK_WAIT_MS });
        } catch (e) {
          return res.status((e as ErreurVerrou).code === 429 ? 429 : 423).json({
            error: "A session start is already in progress for this user: try again.",
            retryable: true,
          });
        }
      }

      // One instance per user: an owner with a live session reuses it instead of opening a second context; the requested URL opens in a NEW TAB of that instance, so nothing running is lost and tabs accumulate for switch_tab.
      if (owner && !isolated && !tls) {
        // isolated=true or a TLS policy → fresh context, no reuse
        const existing = await findLiveSessionByOwner(ctx, owner);
        if (existing) {
          const [existingSid, s] = existing;
          const ineffective = creationOptions(req.body);
          if (ineffective.length) {
            return res.status(409).json({
              error: `A session is already open for this account (one per account): ${ineffective.join(", ")} can only be set when a session is created, so they were NOT applied and nothing was opened.`,
              code: "session_options_need_new_session",
              ignored_options: ineffective,
              session_id: existingSid,
              fix: `Start again with isolated=true to get a new separate session with these options, or close this one first (pw_session action='stop'), or drop ${ineffective.join(", ")} to open the url in a new tab of the existing session.`,
            });
          }
          // The tabs/page mutation runs UNDER the lock of the reused session: a running operation on that page must not see s.page change under its feet.
          let _reuseRelease: Liberer | null = null;
          if (PW_MUTEX && s._lock) {
            try {
              _reuseRelease = await acquireLock(s._lock, { waitMs: LOCK_WAIT_MS, maxWaiters: LOCK_MAX_W });
            } catch (e) {
              if (!isLockRejection(e)) throw e;
              return res.status(423).json({ error: "Session busy: try again.", retryable: true });
            }
          }
          try {
            s.lastActivity = Date.now();
            let tabIndex = s.tabs.indexOf(s.page);
            let nav: StartNav = {};
            if (url) {
              const reusePage = await s.context.newPage();
              attachDialogHandler(reusePage, s.dialogState || (s.dialogState = makeDialogState()));
              attachPageLoggers(reusePage, s.consoleLogs, s.networkLog);
              suivreOnglets(s, reusePage);
              try {
                const resp = await reusePage.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
                await Promise.race([
                  reusePage.waitForLoadState("networkidle").catch(tolerated("start.waitForLoadState")),
                  reusePage.waitForTimeout(3000),
                ]);
                nav = await detailsNavigation(resp, url, reusePage.url());
              } catch (e) {
                nav = { nav_warning: cleanNavError((e as Error).message) };
                console.log("Nav warning (reuse):", nav.nav_warning);
              }
              s.tabs.push(reusePage);
              s.page = reusePage;
              tabIndex = s.tabs.length - 1;
              await reusePage.bringToFront().catch(tolerated("start.bringToFront"));
            }
            console.log(
              `[START] Reusing session ${existingSid.substring(0, 8)}… (owner=${owner}, tabs=${s.tabs.length})`,
            );
            return res.json({
              status: "reused",
              reused: true,
              session_id: existingSid,
              tab_index: tabIndex,
              total_tabs: s.tabs.length,
              url: s.page.url(),
              title: await s.page.title().catch(tolerated("start.title", "")),
              ...nav,
              ...startAuthHint(nav),
              note:
                "One instance per user: existing session reused" +
                (url ? ", URL opened in a new tab (use switch_tab to switch)." : "."),
              // A state applies only when the context is created: say so rather than let the session look loaded.
              ...(storageState
                ? {
                    state_loaded: false,
                    warning:
                      "load_state_id not applied: the session already open for this account " +
                      "is reused. To load the state: start with isolated=true, " +
                      "or close this session first (action='stop').",
                  }
                : {}),
            });
          } finally {
            if (_reuseRelease) _reuseRelease();
          }
        }
      }

      const browser = await ensureBrowser(ctx);
      const sessionId = uuidv4();

      // device = Playwright preset ("iPhone 13", "Pixel 7", "iPad Mini"…) that sets viewport + UA + deviceScaleFactor + touch + isMobile; explicit options (viewport/locale/timezone/color_scheme/touch) override it.
      const preset: Partial<(typeof devices)[string]> = device && devices[device] ? devices[device] : {};
      const contextOpts: BrowserContextOptions & { defaultBrowserType?: string } = {
        ...preset,
        userAgent: preset.userAgent || USER_AGENT,
        viewport: viewport || preset.viewport || { width: 1920, height: 1080 },
        locale: locale || "fr-FR",
        timezoneId: timezone || "Europe/Paris",
        colorScheme: color_scheme || undefined, // 'light' | 'dark' | 'no-preference'
        ignoreHTTPSErrors: tls !== "strict",
        acceptDownloads: true,
        storageState,
        permissions: ["geolocation"],
        bypassCSP: true,
      };
      if (typeof touch === "boolean") contextOpts.hasTouch = touch;
      delete contextOpts.defaultBrowserType; // preset key not valid for newContext

      // Complete once the context is closed, then given to the account (closeSession).
      const recordings = path.join(RECORDINGS_DIR, sessionId);
      if (record_har || record_video) fs.mkdirSync(recordings, { recursive: true });
      if (record_har)
        contextOpts.recordHar = { path: path.join(recordings, `har_${sessionId}.har`), mode: "minimal" };
      if (record_video) contextOpts.recordVideo = { dir: recordings };

      const context = await browser.newContext(contextOpts);
      await installerGarde(context);
      const binding = relayBinding(req.body);
      if (binding) {
        await context.route(
          (u) => binding.origins.has(origineDe(u.href)),
          (route) =>
            route
              .fallback({ headers: { ...route.request().headers(), [BINDING_HEADER]: binding.key } })
              .catch(tolerated("start.fallback")),
        );
      }

      // Playwright trace: screenshots + DOM snapshots + sources, exportable as a .zip for `npx playwright show-trace`.
      let _traceActive = false;
      if (trace) {
        try {
          await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
          _traceActive = true;
        } catch (e) {
          console.warn("[trace] start KO:", (e as Error).message);
        }
      }

      await context.addInitScript(() => {
        Object.defineProperty(Object.getPrototypeOf(navigator), "webdriver", { get: () => undefined });
        if ((window as ChromeWindow).chrome) (window as ChromeWindow).chrome!.runtime = undefined;
        // Expose the clipboard API when missing
        if (!navigator.clipboard) {
          (navigator as { clipboard: unknown }).clipboard = {
            readText: () => Promise.resolve(""),
            writeText: () => Promise.resolve(),
          };
        }
      });

      // Downloads filed by account (the group: a sub-agent files its own with its account's), for ALL tabs; each is noted on the session (start, saved file) so the gesture that triggered it reports it.
      context.on("page", (pg) =>
        pg.on("download", (download) => {
          const name = safeDownloadName(download.suggestedFilename());
          const finished = (async () => {
            // Sub-agent: a free name; the account keeps the name given by the site.
            const given = await giveFile(`downloads/${group}`, name, await download.path(), owner !== group);
            await download.delete().catch(tolerated("start.deleteDownload"));
            return given;
          })().catch((e: unknown) => ({
            file: name,
            error: sansAnsi(e instanceof Error ? e.message : String(e)).split("\n")[0],
          }));
          const s = sessions.get(sessionId);
          if (s) {
            s.downloads.push({ debut: Date.now(), nom: name, fini: finished });
            if (s.downloads.length > 20) s.downloads.shift();
          }
        }),
      );
      const page = await context.newPage();

      const dialogState = makeDialogState();
      const consoleLogs: LigneConsole[] = [];
      const networkLog: JournalReseau = [];
      attachDialogHandler(page, dialogState);
      attachPageLoggers(page, consoleLogs, networkLog);

      const now = Date.now();
      // Enforce max sessions — close oldest if at limit
      const slot = planSessionSlot(sessions, owner, {
        maxPerOwner: MAX_SESSIONS_PER_OWNER,
        group,
        maxPerGroup: MAX_SESSIONS_PER_GROUP,
        now,
      });
      if (slot.refuse) {
        await context.close().catch(tolerated("start.close"));
        if (slot.cause === "protegees") return res.status(503).json(protectedSessionsRefusal(ctx, slot));
        return res.status(503).json({
          error: `Browser session quota reached for this account (${MAX_SESSIONS_PER_GROUP} sessions, sub-agents included).`,
          code: "browser_quota",
          fix:
            "Close a session you no longer need with pw_session(action='stop'), or wait for a running browser sub-agent to finish: " +
            "the account and its sub-agents share this quota. A sub-agent that hits it returns Status: blocked to its parent.",
        });
      }
      // A session that gave way to stay under the limit is said in the reply, never silently.
      const evicted = slot.evict ? [evictionDescription(ctx, slot.evict, slot.limit, now)] : [];
      if (slot.evict) await closeSession(ctx, slot.evict, "max_sessions");

      sessions.set(sessionId, {
        context,
        page,
        owner,
        group,
        isolated: Boolean(isolated),
        consoleLogs,
        networkLog,
        downloads: [],
        tabs: [page],
        mousePos: { x: 960, y: 540 },
        createdAt: now,
        lastActivity: now,
        traceActive: _traceActive,
        _enregistre: !!(record_har || trace),
        _lock: makeLock(),
        dialogState,
        tls,
      });
      suivreOnglets(sessions.get(sessionId)!, page);

      let nav: StartNav = {};
      try {
        const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
        await Promise.race([
          page.waitForLoadState("networkidle").catch(tolerated("start.waitForLoadState")),
          page.waitForTimeout(3000),
        ]);
        nav = await detailsNavigation(resp, url, page.url());
      } catch (e) {
        nav = { nav_warning: cleanNavError((e as Error).message) };
        console.log("Nav warning:", nav.nav_warning);
      }

      // Auto-dismiss popups after page load (cookies, newsletters, chat widgets)
      await page.waitForTimeout(800);
      await safeRemoveOverlays(page, false);

      res.json({
        status: "started",
        session_id: sessionId,
        url: page.url(),
        title: await page.title().catch(tolerated("start.title", "")),
        ...nav,
        ...(evicted.length ? { evicted_sessions: evicted, warning: evictionNotice(evicted) } : {}),
        ...startAuthHint(nav),
        ...(tls ? { tls } : {}),
      });
    } catch (e) {
      res.status(500).json({ error: (e as Error).message });
    } finally {
      if (_startRelease) _startRelease();
    }
  });
}

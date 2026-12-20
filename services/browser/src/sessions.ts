// SPDX-License-Identifier: MIT
/** services/browser/src/sessions.ts — session life: activity, closing, one live session per owner, cleanups (idle sessions, screenshots), shared Chromium, shutdown. */
import fs from "fs";
import path from "path";
import { chromium } from "playwright";
import type { Browser, LaunchOptions } from "playwright";

import { cleanupSessionScreenshots, SCREENSHOT_SID_RE } from "./captures.ts";
import type { ServiceContext, Session } from "./contexte.ts";
import { giveFile } from "./handover.ts";
import type { GivenFile } from "./handover.ts";
import { RECORDINGS_DIR, SCREENSHOT_DIR } from "./settings.ts";
import { acquireLock, isLockRejection, makeLock } from "./session_lock.ts";
import type { Verrou } from "./session_lock.ts";
import { pingPage, planScreenshotQuota } from "./session_util.ts";
import type { ScreenshotEntry } from "./session_util.ts";
import { noteFailure, tolerated } from "./best-effort.ts";

// Session reaper: closes idle sessions.
export const SESSION_TTL_MS = 15 * 60 * 1000; // 15 minutes
const REAPER_INTERVAL_MS = 60 * 1000; // check every 60s
// Sessions kept per owner, and per group (the account and the owners derived from its children). At the limit the oldest session of the requester gives way (never another owner's of the group); with none to give, the start is refused. A group slot stays with the account: its children get the rest.
export const MAX_SESSIONS_PER_OWNER = 3;
export const MAX_SESSIONS_PER_GROUP = 4;
// Budget of the "official locator" attempt WHEN a fallback selector exists; short on purpose so that smartResolveLocator can run within the time the client allows the request.
export const OFFICIAL_TRY_MS = 2500;

/** File of a session for its account, or why it did not get it. */
type Recording = GivenFile | { file: string; error: string };

/** Files of a session that ended: its images removed, what it recorded (HAR, videos) given to its account. */
async function settleFiles(sid: string, group: string): Promise<Recording[]> {
  cleanupSessionScreenshots(sid);
  const dir = path.join(RECORDINGS_DIR, sid);
  if (!fs.existsSync(dir)) return [];
  const given = await Promise.all(
    fs.readdirSync(dir).map((file) =>
      giveFile(`downloads/${group}`, file, path.join(dir, file)).catch((e: unknown) => {
        noteFailure("sessions.settleFiles", e);
        return { file, error: e instanceof Error ? e.message : String(e) };
      }),
    ),
  );
  fs.rmSync(dir, { recursive: true, force: true });
  return given;
}

/** Closes a session and gives its account what it recorded. */
export async function closeSession(
  ctx: ServiceContext,
  sid: string,
  reason = "unknown",
  { lockHeld = false }: { lockHeld?: boolean } = {},
): Promise<Recording[]> {
  const { sessions } = ctx;
  const s = sessions.get(sid);
  if (!s) return [];
  console.log(`[REAPER] Closing session ${sid.substring(0, 8)}… (reason: ${reason})`);
  // Order matters: delete BEFORE waiting, so no new request maps the session (getSession → 404, lock waiters → re-check → 410); then wait (15 s max) for the running operation through the lock and close. A frozen operation is force-closed and gets Playwright's "context closed" error, which the handlers already catch.
  sessions.delete(sid);
  // `lockHeld`: the caller (`/stop`) already holds the session lock; waiting for it here would block 15 s before forcing.
  if (!lockHeld) {
    try {
      (await acquireLock(s._lock, { waitMs: 15000, maxWaiters: Infinity }))();
    } catch (e) {
      // A lock timeout means "force close"; any other failure is traced, never an unhandled rejection of the reaper or /stop.
      if (!isLockRejection(e)) noteFailure("sessions.closeSession.lock", e);
    }
  }
  try {
    await s.context.close();
  } catch (e) {
    noteFailure("sessions.closeSession", e);
    /* already closed */
  }
  return settleFiles(sid, s.group);
}

// Live session of `owner` as [sid, session], or null; a session whose page crashed is closed on the way so the caller can create a clean one, and one opened with a TLS policy (for a vault secret) is never taken back.
export async function findLiveSessionByOwner(
  ctx: ServiceContext,
  owner: string,
): Promise<[string, Session] | null> {
  const { sessions } = ctx;
  if (!owner) return null;
  for (const [sid, s] of sessions) {
    if (s.owner !== owner || s.tls) continue;
    // Bounded ping, so a frozen page no longer blocks the search; 'frozen' fails open (the page is probably just busy, handlers have their own timeouts).
    const verdict = await pingPage(s.page, 3000);
    if (verdict === "crashed") {
      await closeSession(ctx, sid, "owner_session_dead");
      continue;
    }
    return [sid, s];
  }
  return null;
}

async function reapStaleSessions(ctx: ServiceContext): Promise<void> {
  const { sessions } = ctx;
  const now = Date.now();
  // Reasons by sid, to log them after closeSession deletes the entry.
  const stale = new Map<string, string>(); // sid -> reason string
  for (const [sid, s] of sessions) {
    const idle = now - (s.lastActivity || s.createdAt || now);
    if (idle > SESSION_TTL_MS) {
      stale.set(sid, `idle ${Math.round(idle / 1000)}s`);
      continue; // no need to ping a session we're already closing
    }
    // Also kill sessions with crashed pages.
    // Bounded ping; 'frozen' kills only after 3 consecutive cycles: a page running heavy JS for ~60 s (dom.max_script_run_time) must not die at the first timeout.
    const verdict = await pingPage(s.page, 5000);
    if (verdict === "crashed") {
      stale.set(sid, "page_crash");
    } else if (verdict === "frozen") {
      s._frozenPings = (s._frozenPings || 0) + 1;
      if (s._frozenPings >= 3) stale.set(sid, `page_frozen x${s._frozenPings}`);
      else console.warn(`[REAPER] Session ${sid.substring(0, 8)}… frozen (strike ${s._frozenPings}/3)`);
    } else {
      s._frozenPings = 0;
    }
  }
  for (const [sid, reason] of stale) {
    await closeSession(ctx, sid, reason);
  }
  if (stale.size > 0) console.log(`[REAPER] Cleaned ${stale.size} session(s). Active: ${sessions.size}`);
}

const IMAGES_QUOTA = { maxPerSession: 300, maxBytesPerSession: 200 * 1024 * 1024 };

/** Keeps the images of each session within its quota. */
function trimScreenshots(): void {
  const images = fs.readdirSync(SCREENSHOT_DIR).flatMap((name): ScreenshotEntry[] => {
    const sid = SCREENSHOT_SID_RE.exec(name)?.[1];
    const stat = fs.statSync(path.join(SCREENSHOT_DIR, name), { throwIfNoEntry: false });
    return sid && stat ? [{ name, sid, mtimeMs: stat.mtimeMs, size: stat.size }] : [];
  });
  for (const name of planScreenshotQuota(images, IMAGES_QUOTA))
    fs.rmSync(path.join(SCREENSHOT_DIR, name), { force: true });
}

/** Every minute: the sessions that are idle or whose page is dead, and the images beyond the quota of their session. */
export function startCleanups(ctx: ServiceContext): void {
  setInterval(() => {
    reapStaleSessions(ctx)
      .then(trimScreenshots)
      .catch((e: unknown) => noteFailure("sessions.cleanups", e));
  }, REAPER_INTERVAL_MS);
}

// Graceful shutdown. `code` ≠ 0 after an exception: the service manager must see a failure (and restart), not a wanted stop.
export async function gracefulShutdown(ctx: ServiceContext, signal: string, code = 0): Promise<void> {
  const { sessions } = ctx;
  console.log(`\n[SHUTDOWN] ${signal} received. Closing ${sessions.size} session(s)…`);
  await Promise.all([...sessions.keys()].map((sid) => closeSession(ctx, sid, "shutdown")));
  if (ctx.navigateur) {
    try {
      await ctx.navigateur.close();
    } catch (e) {
      noteFailure("sessions.gracefulShutdown", e);
      /* already closed */
    }
    ctx.navigateur = null;
  }
  console.log(code ? `[SHUTDOWN] Exit ${code}.` : "[SHUTDOWN] Clean exit.");
  process.exit(code);
}

// ==========================================
// BROWSER LIFECYCLE
// ==========================================
// Headless Chromium without channel (Playwright launches the headless shell); locale, downloads, HTTPS and CSP: context of /start.
function buildLaunchOptions(ctx: ServiceContext): LaunchOptions {
  return {
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage", // stability in a container (small /dev/shm)
      "--disable-blink-features=AutomationControlled", // anti-detection
      // WebRTC: no UDP outside the relay (only proxied TCP goes through).
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    ],
    proxy: ctx.proxy,
  };
}

// One launch promise: two simultaneous /start no longer launch two browsers (the second overwrote the first, left orphan).
export async function ensureBrowser(ctx: ServiceContext): Promise<Browser> {
  if (ctx.navigateur && ctx.navigateur.isConnected()) return ctx.navigateur;
  if (ctx.lancement) return ctx.lancement;
  ctx.lancement = _launchBrowser(ctx).finally(() => {
    ctx.lancement = null;
  });
  return ctx.lancement;
}

async function _launchBrowser(ctx: ServiceContext): Promise<Browser> {
  console.log("[GLOBAL] Starting Chromium (headless shell)");
  const browser = await chromium.launch(buildLaunchOptions(ctx));
  ctx.navigateur = browser;
  browser.on("disconnected", () => {
    console.warn("[GLOBAL] Browser disconnected, reset...");
    ctx.navigateur = null;
    const lost = [...ctx.sessions];
    ctx.sessions.clear();
    // A video is complete some 25 ms after Chromium is gone (measured): a second leaves a margin.
    setTimeout(() => {
      for (const [sid, { group }] of lost) settleFiles(sid, group).catch(tolerated("sessions.disconnected"));
    }, 1000);
  });
  return browser;
}

// One start lock per owner while it starts: two concurrent /start of the SAME owner would both find no live session and create two (breaking "one instance per user"); the Map is bounded by the number of distinct users.
export function _ownerStartLock(ctx: ServiceContext, owner: string): Verrou {
  const { ownerStartLocks } = ctx;
  if (!ownerStartLocks.has(owner)) ownerStartLocks.set(owner, makeLock());
  return ownerStartLocks.get(owner)!;
}

// SPDX-License-Identifier: MIT
/** services/browser/src/sessions.ts — session life: activity, closing, one live session per owner, cleanups (idle sessions, orphan processes, screenshots, artifacts), shared Chromium, shutdown. */
import { execSync } from "child_process";
import fs from "fs";
import path from "path";
import { chromium } from "playwright";
import type { Browser, LaunchOptions } from "playwright";

import { cleanupSessionScreenshots, SCREENSHOT_SID_RE } from "./captures.ts";
import type { ServiceContext, Session } from "./contexte.ts";
import { giveFile } from "./handover.ts";
import type { GivenFile } from "./handover.ts";
import { lirePs, orphelins } from "./proc_util.ts";
import { PW_MUTEX, RECORDINGS_DIR, SCREENSHOT_DIR } from "./settings.ts";
import { acquireLock, isLockRejection, lockIdle, makeLock } from "./session_lock.ts";
import type { Verrou } from "./session_lock.ts";
import { pingPage, planScreenshotQuota, sessionQuotas } from "./session_util.ts";
import type { ScreenshotEntry } from "./session_util.ts";
import { ignoreErrno, noteFailure, tolerated } from "./best-effort.ts";

// Session reaper: closes idle sessions.
export const SESSION_TTL_MS = 15 * 60 * 1000; // 15 minutes
const REAPER_INTERVAL_MS = 60 * 1000; // check every 60s
// Session limits of the account (`sessionQuotas`): per owner, and per group (the account and the owners derived from its children). At the limit the oldest session of the requester gives way (never another owner's of the group); with none to give, the start is refused. A group slot stays with the account: its children get the rest.
export const { maxPerOwner: MAX_SESSIONS_PER_OWNER, maxPerGroup: MAX_SESSIONS_PER_GROUP } = sessionQuotas(
  process.env,
);
// Budget of the "official locator" attempt WHEN a fallback selector exists; short on purpose so that smartResolveLocator can run within the time the client allows the request.
export const OFFICIAL_TRY_MS = parseInt(process.env.PW_OFFICIAL_TRY_MS || "2500", 10);

export function touchSession(ctx: ServiceContext, sid: string): void {
  const { sessions } = ctx;
  const s = sessions.get(sid);
  if (s) s.lastActivity = Date.now();
}

/** File of a session for its account, or why it did not get it. */
type Recording = GivenFile | { file: string; error: string };

/** What a closed session recorded (HAR, videos), given to its account. */
async function giveRecordings(sid: string, group: string): Promise<Recording[]> {
  const dir = path.join(RECORDINGS_DIR, sid);
  if (!fs.existsSync(dir)) return [];
  const given = await Promise.all(
    fs.readdirSync(dir).map((file) =>
      giveFile(`downloads/${group}`, file, path.join(dir, file)).catch((e: unknown) => {
        noteFailure("sessions.giveRecordings", e);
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
  if (PW_MUTEX && s._lock && !lockHeld) {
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
  cleanupSessionScreenshots(sid);
  return giveRecordings(sid, s.group);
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

// Kills ORPHAN browser processes only (see proc_util), never the renderers of live tabs.
export function killZombieProcesses(): void {
  try {
    const uid = typeof process.getuid === "function" ? process.getuid() : null;
    const cmd = uid === null ? "ps -eo pid=,ppid=,etimes=,args=" : `ps -u ${uid} -o pid=,ppid=,etimes=,args=`;
    const text = execSync(cmd, { timeout: 5000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    // Matched through the chain of parents (zygote, fork server): Playwright does not expose the PID of a launched ``Browser``.
    const targets = orphelins(lirePs(text), { ageMinS: 1200, epargner: [process.pid] });
    for (const pid of targets) {
      try {
        process.kill(pid, "SIGKILL");
      } catch (e) {
        ignoreErrno("sessions.killZombieProcesses", e, "ESRCH");
        /* already gone */
      }
    }
    if (targets.length) console.log(`[REAPER] Killed ${targets.length} orphan browser process(es).`);
  } catch (e) {
    noteFailure("sessions.killZombieProcesses", e);
    /* ps unavailable: nothing to do */
  }
}

// Start locks per owner, purged once idle and the owner has no session left (the Map does not grow forever).
function purgeOwnerStartLocks(ctx: ServiceContext): void {
  const { sessions, ownerStartLocks } = ctx;
  const live = new Set([...sessions.values()].map((s) => s.owner).filter(Boolean));
  for (const [owner, lock] of ownerStartLocks) {
    if (!live.has(owner) && lockIdle(lock)) ownerStartLocks.delete(owner);
  }
}

// ==========================================
// SCREENSHOT REAPER — disk-space safety net
// ==========================================
// Deletes leaked files: orphans (session gone and mtime older than the grace period, to not race a write not yet registered) and stale ones (older than MAX_SCREENSHOT_AGE_MS, even for a live session).
const SCREENSHOT_ORPHAN_GRACE_MS = 5 * 60 * 1000; // 5 min after session end before deletion
const MAX_SCREENSHOT_AGE_MS = 4 * 60 * 60 * 1000; // 4h hard cap even for active sessions
const SCREENSHOT_REAPER_INTERVAL_MS = 10 * 60 * 1000; // run every 10 min
// Per-session quota (count + bytes) for the files that accumulate (step_/shot_/fail_): the age caps above let a live session under 4 h grow without limit.
const MAX_SHOTS_PER_SESSION = parseInt(process.env.PW_MAX_SHOTS_PER_SESSION || "300", 10);
const MAX_SHOTS_MB_PER_SESSION = parseInt(process.env.PW_MAX_SHOTS_MB_PER_SESSION || "200", 10);

function reapScreenshots(ctx: ServiceContext): void {
  const { sessions } = ctx;
  let files: string[];
  try {
    files = fs.readdirSync(SCREENSHOT_DIR);
  } catch (e) {
    ignoreErrno("sessions.reapScreenshots", e, "ENOENT");
    return; // dir missing / IO error — nothing to do
  }
  const now = Date.now();
  const activeSids = new Set(sessions.keys());
  let orphaned = 0,
    stale = 0,
    quota = 0,
    bytesFreed = 0;
  const survivors: ScreenshotEntry[] = []; // files kept, for the per-session quota

  for (const f of files) {
    const m = SCREENSHOT_SID_RE.exec(f);
    if (!m) continue;
    const sid = m[1]!;
    const fpath = path.join(SCREENSHOT_DIR, f);

    let stat: fs.Stats;
    try {
      stat = fs.statSync(fpath);
    } catch {
      continue;
    }
    const age = now - stat.mtimeMs;

    const isOrphan = !activeSids.has(sid) && age > SCREENSHOT_ORPHAN_GRACE_MS;
    const isStale = age > MAX_SCREENSHOT_AGE_MS;

    if (isOrphan || isStale) {
      try {
        fs.unlinkSync(fpath);
        bytesFreed += stat.size;
        if (isOrphan) orphaned++;
        else stale++;
      } catch (e) {
        ignoreErrno("sessions.reapScreenshots", e, "ENOENT");
        /* file may have been deleted meanwhile */
      }
    } else {
      survivors.push({ name: f, sid, mtimeMs: stat.mtimeMs, size: stat.size });
    }
  }

  // Per-session quota on the survivors (see session_util).
  for (const name of planScreenshotQuota(survivors, {
    maxPerSession: MAX_SHOTS_PER_SESSION,
    maxBytesPerSession: MAX_SHOTS_MB_PER_SESSION * 1024 * 1024,
  })) {
    try {
      const fpath = path.join(SCREENSHOT_DIR, name);
      const sz = fs.statSync(fpath).size;
      fs.unlinkSync(fpath);
      bytesFreed += sz;
      quota++;
    } catch (e) {
      ignoreErrno("sessions.reapScreenshots", e, "ENOENT");
      /* file may have been deleted meanwhile */
    }
  }

  if (orphaned || stale || quota) {
    const mb = (bytesFreed / (1024 * 1024)).toFixed(1);
    console.log(
      `[SCREENSHOT-REAPER] orphans=${orphaned} stale=${stale} quota=${quota} freed=${mb}MB (active sessions=${activeSids.size})`,
    );
  }
}

/** Cleanups of the service: sessions, orphan processes and start locks every minute; screenshots at start, then every 10 min. */
export function startCleanups(ctx: ServiceContext): void {
  // Start reaper
  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- errors are caught inside, the timer ignores the promise
  const _reaperInterval = setInterval(async () => {
    try {
      await reapStaleSessions(ctx);
      killZombieProcesses();
      purgeOwnerStartLocks(ctx);
    } catch (e) {
      console.error("[REAPER] Error:", (e as Error).message);
    }
  }, REAPER_INTERVAL_MS);
  // Run once on startup (catches crashes that left files behind across restarts) and then on a timer.
  setImmediate(() => {
    try {
      reapScreenshots(ctx);
    } catch (e) {
      console.error("[SCREENSHOT-REAPER] startup:", (e as Error).message);
    }
  });
  const _screenshotReaperInterval = setInterval(() => {
    try {
      reapScreenshots(ctx);
    } catch (e) {
      console.error("[SCREENSHOT-REAPER] Error:", (e as Error).message);
    }
  }, SCREENSHOT_REAPER_INTERVAL_MS);
  ctx.minuteries.push(_reaperInterval, _screenshotReaperInterval);
}

// Graceful shutdown. `code` ≠ 0 after an exception: the service manager must see a failure (and restart), not a wanted stop.
export async function gracefulShutdown(ctx: ServiceContext, signal: string, code = 0): Promise<void> {
  const { sessions } = ctx;
  console.log(`\n[SHUTDOWN] ${signal} received. Closing ${sessions.size} session(s)…`);
  for (const timer of ctx.minuteries) clearInterval(timer);
  for (const [sid] of sessions) {
    await closeSession(ctx, sid, "shutdown");
  }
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
  if (!ctx.navigateur || !ctx.navigateur.isConnected()) {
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
        for (const [sid, { group }] of lost)
          giveRecordings(sid, group).catch(tolerated("sessions.disconnected"));
      }, 1000);
    });
  }
  return ctx.navigateur;
}

// One start lock per owner while it starts: two concurrent /start of the SAME owner would both find no live session and create two (breaking "one instance per user"); the Map is bounded by the number of distinct users.
export function _ownerStartLock(ctx: ServiceContext, owner: string): Verrou {
  const { ownerStartLocks } = ctx;
  if (!ownerStartLocks.has(owner)) ownerStartLocks.set(owner, makeLock());
  return ownerStartLocks.get(owner)!;
}

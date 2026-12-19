// SPDX-License-Identifier: MIT
/** services/browser/src/session_util.ts — session helpers testable without Playwright: page ping, screenshot quota, ownership, slots and quotas of sessions. */

import path from "node:path";
import type { Page } from "playwright";

import { lockIdle } from "./session_lock.ts";
import type { Verrou } from "./session_lock.ts";

/** Verdict of a page probe. */
type PingVerdict = "ok" | "crashed" | "frozen";

/** Screenshot of the screenshots folder, for the per-session quota. */
export interface ScreenshotEntry {
  name: string;
  sid: string;
  mtimeMs: number;
  size: number;
}

/** What the slot plans read of a session: owner, group, dates, isolation, lock, login in progress, TLS policy. */
export interface SlotSession {
  owner?: string;
  group?: string;
  createdAt?: number;
  lastActivity?: number;
  isolated?: boolean;
  _lock?: Verrou;
  _connexionEnCours?: unknown;
  tls?: unknown;
}

/** Sessions of a group: those of the account and those of its sub-agents. */
export interface Occupancy {
  account: number;
  children: number;
}

/** Session limits per owner and per group. */
export interface Quotas {
  maxPerOwner: number;
  maxPerGroup: number;
}

/** Slot plan of a new session: session to evict, or refusal and its cause. */
export type SlotPlan =
  | { evict: string; refuse: false; limit: "owner" | "group" }
  | { evict: null; refuse: true; cause: "protegees"; limit: "owner" | "group"; protected: string[] }
  | { evict: null; refuse: true; cause: "groupe" }
  | { evict: null; refuse: false };

/** Limits and choice of the evictable sessions of a slot plan. */
interface SlotOptions {
  maxPerOwner: number;
  group?: string;
  maxPerGroup?: number;
  now?: number;
  evictable?: (s: SlotSession, sid: string) => boolean;
}

// Rejection of a LIVE page whose execution context changes (navigation, error page after a failed goto).
const _NAVIGATION_CONTEXT_ERROR =
  /Execution context was destroyed|Cannot find context with specified id|most likely because of a navigation/i;

/** Probes a Playwright page with a hard timeout: crashed when evaluate rejects, frozen when `ms` pass without answer (maybe just busy); a context destroyed by a navigation is probed again within the same delay. */

export async function pingPage(
  page: Pick<Page, "evaluate"> & Partial<Pick<Page, "isClosed">>,
  ms = 5000,
): Promise<PingVerdict> {
  const deadline = Date.now() + ms;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    for (;;) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) return "frozen";
      // No timer.unref(): if evaluate never answers, the timer must fire even as the last live handle; the finally clears it.
      const verdict = await Promise.race([
        page
          .evaluate(() => true)
          .then(
            (): "ok" => "ok",
            (e: unknown): "navigating" | "crashed" => {
              const closed = typeof page.isClosed === "function" && page.isClosed();
              return !closed && _NAVIGATION_CONTEXT_ERROR.test(e instanceof Error ? e.message : "")
                ? "navigating"
                : "crashed";
            },
          ),
        new Promise<"frozen">((resolve) => {
          timer = setTimeout(() => resolve("frozen"), remaining);
        }),
      ]);
      clearTimeout(timer);
      if (verdict !== "navigating") return verdict;
      await new Promise((resolve) => setTimeout(resolve, Math.min(100, Math.max(0, deadline - Date.now()))));
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Screenshot files to delete to keep each session within its quota, oldest first; only the kinds that accumulate count (step_/vision_/shot_), smart_ is one file rewritten in place. Pure: the caller unlinks. */
export function planScreenshotQuota(
  entries: readonly ScreenshotEntry[],
  caps: { maxPerSession?: number; maxBytesPerSession?: number } = {},
): string[] {
  const maxCount = caps.maxPerSession ?? 300;
  const maxBytes = caps.maxBytesPerSession ?? 200 * 1024 * 1024;

  const evictable = entries.filter((e) => /^(?:step|vision|shot)_/.test(e.name));

  const bySid = new Map<string, ScreenshotEntry[]>();
  for (const e of evictable) {
    if (!bySid.has(e.sid)) bySid.set(e.sid, []);
    bySid.get(e.sid)!.push(e);
  }

  const toDelete: string[] = [];
  for (const list of bySid.values()) {
    // Newest first: the head is kept up to the caps.
    list.sort((a, b) => b.mtimeMs - a.mtimeMs);
    let kept = 0,
      keptBytes = 0;
    for (const e of list) {
      keptBytes += e.size || 0;
      kept += 1;
      if (kept > maxCount || keptBytes > maxBytes) toDelete.push(e.name);
    }
  }
  // Oldest first.
  return toDelete.reverse();
}

// Ownership: the caller (the pw_* tools) sends the owner, derived from the Elpis account, with EVERY request; a session is served only to its owner, one of another account answers like an unknown one.

/** Path of a file of the service, held under `folder`: a name that would leave it (`..`, absolute path) is refused. */
export function within(folder: string, ...segments: string[]): string {
  const root = path.resolve(folder);
  const target = path.resolve(root, ...segments);
  if (!target.startsWith(root + path.sep))
    throw Object.assign(new Error("This file name leaves the folder of the browser service's files."), {
      code: "invalid_name",
    });
  return target;
}

/** Normalized owner (`[A-Za-z0-9_-]`, 64 max), or `''`. */
export function safeOwner(owner: unknown): string {
  const s = String(owner ?? "")
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, 64);
  return s;
}

/** Owner sent by a request (JSON body, then query). */
export function ownerFromRequest(req: { body?: unknown; query?: unknown } | null | undefined): string {
  const b =
    req && req.body && typeof req.body === "object" ? (req.body as { owner?: unknown }).owner : undefined;
  const q = req && req.query ? (req.query as { owner?: unknown }).owner : undefined;
  return safeOwner(b ?? q ?? "");
}

/** Sessions that the cleanup of `owner` closes: its own and those of the sub-agents of its group. */
export function sessionsToClean(
  sessions: ReadonlyMap<string, SlotSession | null | undefined>,
  owner: unknown,
): string[] {
  const o = safeOwner(owner);
  const sids: string[] = [];
  if (!o) return sids;
  for (const [sid, s] of sessions) if (s && (s.owner === o || (s.group || s.owner) === o)) sids.push(sid);
  return sids;
}

/** Sub-agent sessions (derived owner `s_…` apart from its group) open for at least `ageMinMs`; never the account's. */
export function oldChildSessions(
  sessions: ReadonlyMap<string, SlotSession | null | undefined>,
  { ageMinMs, now = Date.now() }: { ageMinMs: number; now?: number },
): string[] {
  const sids: string[] = [];
  for (const [sid, s] of sessions) {
    const child = !!s && !!s.group && s.owner !== s.group && String(s.owner || "").startsWith("s_");
    if (child && now - (s.createdAt || 0) >= ageMinMs) sids.push(sid);
  }
  return sids;
}

/** Whether the session belongs to this owner (never for an empty one). */
export function ownerMatches(session: { owner?: string } | null | undefined, owner: unknown): boolean {
  const o = safeOwner(owner);
  return !!o && !!session && session.owner === o;
}

/** Safe file name for a download (never a path). */
export function safeDownloadName(name: unknown): string {
  const base = String(name ?? "")
    .split(/[\\/]/)
    .pop()!
    // eslint-disable-next-line no-control-regex -- control characters are exactly what is removed
    .replace(/[\x00-\x1f]/g, "")
    .trim();
  if (!base || base === "." || base === "..") return "telechargement";
  return base.slice(0, 200);
}

// Session limits of the account, read from the environment: `BROWSER_MAX_SESSIONS_PER_OWNER` (one owner) and `BROWSER_MAX_SESSIONS_PER_GROUP` (the account and its sub-agents, never below the owner limit).
export function sessionQuotas(env: Readonly<Record<string, string | undefined>> = process.env): Quotas {
  const read = (name: string, fallback: number) =>
    Math.max(1, parseInt(env[name] || String(fallback), 10) || fallback);
  const maxPerOwner = read("BROWSER_MAX_SESSIONS_PER_OWNER", 3);
  return { maxPerOwner, maxPerGroup: Math.max(maxPerOwner, read("BROWSER_MAX_SESSIONS_PER_GROUP", 4)) };
}

// Sessions of a group: those of the account (owner = group) and those of its sub-agents with an isolated session.
export function groupOccupancy(
  sessions: ReadonlyMap<string, SlotSession | null | undefined>,
  group: string,
): Occupancy {
  let account = 0;
  let children = 0;
  for (const s of sessions.values()) {
    if (!s || (s.group || s.owner) !== group) continue;
    if (s.owner === group) account += 1;
    else children += 1;
  }
  return { account, children };
}

// Slots the sub-agents share: the group minus the account's session, or the slot kept for it while it has none (the chat is never refused because its children fill everything).
export function childSlots(occupancy: Occupancy, maxPerGroup: number): number {
  return Math.max(0, maxPerGroup - Math.max(1, occupancy.account));
}

// Session that can give up its slot: no request running or waiting, no login, not opened for a vault secret.
export function sessionEvictable(s: SlotSession | null | undefined): boolean {
  return !!s && lockIdle(s._lock) && !s._connexionEnCours && !s.tls;
}

// Slot of a new session: at the limit (owner, group), a session of the requester that `evictable` does not protect gives way (isolated before main, oldest first), never another owner's; otherwise refusal (`protegees`, `groupe`).
export function planSessionSlot(
  sessions: ReadonlyMap<string, SlotSession | null | undefined>,
  owner: string,
  {
    maxPerOwner,
    group = owner,
    maxPerGroup = maxPerOwner,
    now = Date.now(),
    evictable = sessionEvictable,
  }: SlotOptions,
): SlotPlan {
  const age = (s: SlotSession) => (s && (s.lastActivity || s.createdAt)) || now;
  const own: [string, number, number][] = [];
  const protectedSessions: [string, number, number][] = [];
  for (const [sid, s] of sessions)
    if (s && s.owner === owner)
      (evictable(s, sid) ? own : protectedSessions).push([sid, age(s), s.isolated ? 0 : 1]);
  own.sort((a, b) => a[2] - b[2] || a[1] - b[1]);
  const occupancy = groupOccupancy(sessions, group);
  const groupFull =
    owner === group
      ? occupancy.account + occupancy.children >= maxPerGroup
      : occupancy.children >= childSlots(occupancy, maxPerGroup);
  const ownCount = own.length + protectedSessions.length;
  const limit = ownCount >= maxPerOwner ? "owner" : groupFull ? "group" : null;
  if (limit && ownCount) {
    if (own.length) return { evict: own[0]![0], refuse: false, limit };
    return {
      evict: null,
      refuse: true,
      cause: "protegees",
      limit,
      protected: protectedSessions.map((p) => p[0]),
    };
  }
  if (groupFull) return { evict: null, refuse: true, cause: "groupe" };
  return { evict: null, refuse: false };
}

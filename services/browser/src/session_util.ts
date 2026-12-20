// SPDX-License-Identifier: MIT
/** services/browser/src/session_util.ts — session helpers testable without Playwright: page ping, screenshot quota, ownership, slots and quotas of sessions. */

import type { Page } from "playwright";

import type { Session } from "./contexte.ts";
import { lockIdle } from "./session_lock.ts";

/** Verdict of a page probe. */
type PingVerdict = "ok" | "crashed" | "frozen";

/** Screenshot of the screenshots folder, for the per-session quota. */
export interface ScreenshotEntry {
  name: string;
  sid: string;
  mtimeMs: number;
  size: number;
}

/** What the slot plans read of a session. */
export type SlotSession = Pick<
  Session,
  "owner" | "group" | "createdAt" | "lastActivity" | "isolated" | "tls" | "_lock" | "_connexionEnCours"
>;

/** Sessions of a group: those of the account and those of its sub-agents. */
export interface Occupancy {
  account: number;
  children: number;
}

/** Slot plan of a new session: session to evict, or refusal and its cause. */
export type SlotPlan =
  | { evict: string; refuse: false; limit: "owner" | "group" }
  | { evict: null; refuse: true; cause: "protegees"; limit: "owner" | "group"; protected: string[] }
  | { evict: null; refuse: true; cause: "groupe" }
  | { evict: null; refuse: false };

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

/** Screenshot files to delete to keep each session within its quota, oldest first. */
export function planScreenshotQuota(
  entries: readonly ScreenshotEntry[],
  { maxPerSession, maxBytesPerSession }: { maxPerSession: number; maxBytesPerSession: number },
): string[] {
  const kept = new Map<string, { count: number; bytes: number }>();
  return [...entries]
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .filter(({ sid, size }) => {
      const { count, bytes } = kept.get(sid) ?? { count: 0, bytes: 0 };
      kept.set(sid, { count: count + 1, bytes: bytes + size });
      return count + 1 > maxPerSession || bytes + size > maxBytesPerSession;
    })
    .map((e) => e.name)
    .reverse();
}

// Ownership: the caller (the pw_* tools) sends the owner, derived from the Elpis account, with EVERY request; a session is served only to its owner, one of another account answers like an unknown one.

/** Normalized owner (`[A-Za-z0-9_-]`, 64 max), or `''`. */
export const safeOwner = (owner: unknown): string =>
  String(owner ?? "")
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, 64);

/** Owner sent by a request (JSON body, then query). */
export const ownerFromRequest = (req: { body: unknown; query: unknown }): string =>
  safeOwner((req.body as { owner?: unknown }).owner ?? (req.query as { owner?: unknown }).owner);

/** Sessions that the cleanup of `owner` closes: its own and those of the sub-agents of its group. */
export const sessionsToClean = (sessions: ReadonlyMap<string, SlotSession>, owner: string): string[] =>
  [...sessions].filter(([, s]) => s.owner === owner || s.group === owner).map(([sid]) => sid);

/** What the session lists say of a session. */
export const sessionSummary = (s: Session, now: number, urlMax: number) => ({
  idle_sec: Math.round((now - s.lastActivity) / 1000),
  age_sec: Math.round((now - s.createdAt) / 1000),
  url: s.page.url().substring(0, urlMax) || "?",
  tabs: s.tabs.length || 1,
  active_tab: s.tabs.indexOf(s.page),
});

/** Sub-agent sessions (an owner apart from its group) open for at least `ageMinMs`; never the account's. */
export const oldChildSessions = (
  sessions: ReadonlyMap<string, SlotSession>,
  ageMinMs: number,
  now = Date.now(),
): string[] =>
  [...sessions].filter(([, s]) => s.owner !== s.group && now - s.createdAt >= ageMinMs).map(([sid]) => sid);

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

// Sessions of a group: those of the account (owner = group) and those of its sub-agents with an isolated session.
export function groupOccupancy(sessions: ReadonlyMap<string, SlotSession>, group: string): Occupancy {
  let account = 0;
  let children = 0;
  for (const s of sessions.values()) {
    if (s.group !== group) continue;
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
const sessionEvictable = (s: SlotSession): boolean => lockIdle(s._lock) && !s._connexionEnCours && !s.tls;

// Slot of a new session: at the limit (owner, group), an evictable session of the requester gives way (isolated before main, oldest first), never another owner's; otherwise refusal (`protegees`, `groupe`).
export function planSessionSlot(
  sessions: ReadonlyMap<string, SlotSession>,
  owner: string,
  { maxPerOwner, group, maxPerGroup }: { maxPerOwner: number; group: string; maxPerGroup: number },
): SlotPlan {
  const own = [...sessions].filter(([, s]) => s.owner === owner);
  const occupancy = groupOccupancy(sessions, group);
  const groupFull =
    owner === group
      ? occupancy.account + occupancy.children >= maxPerGroup
      : occupancy.children >= childSlots(occupancy, maxPerGroup);
  const limit = own.length >= maxPerOwner ? "owner" : groupFull ? "group" : null;
  if (!limit) return { evict: null, refuse: false };
  if (!own.length) return { evict: null, refuse: true, cause: "groupe" };
  const [first] = own
    .filter(([, s]) => sessionEvictable(s))
    .sort(([, a], [, b]) => Number(b.isolated) - Number(a.isolated) || a.lastActivity - b.lastActivity);
  return first
    ? { evict: first[0], refuse: false, limit }
    : { evict: null, refuse: true, cause: "protegees", limit, protected: own.map(([sid]) => sid) };
}

// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/auth/leader.ts — one system stream per browser and account: a leader tab is elected over a `BroadcastChannel` and relays its events to the other tabs. */

/** What the election reads of a `BroadcastChannel` (injectable in tests). */
export interface TabChannel {
  onmessage: ((e: MessageEvent) => void) | null;
  postMessage(message: unknown): void;
  close(): void;
}

interface LeaderOptions {
  readonly channel: TabChannel;
  /** Tab id; on equal epochs the smallest wins. */
  readonly id: string;
  /** The tab comes back from an absence (cached page): resync as soon as it follows a stream. */
  readonly catchUp: boolean;
  timer(fn: () => void, ms: number): () => void;
  interval(fn: () => void, ms: number): () => void;
  now(): number;
  /** First candidacy left unanswered for `EARLY_MS`: open the stream without waiting for the election to end, its events applied here without relay. */
  startEarly(): void;
  /** Became leader: keep the early stream open, otherwise open it; `catchUp`: reopen it and resync (another stream was followed). */
  takeOver(catchUp: boolean): void;
  release(): void;
  receive(text: string): void;
  resync(): void;
  /** A tab of the account lost its session: check it. */
  checkSession(): void;
}

/** Wait for a leader's answer before taking the role. */
export const WAIT_MS = 250;
/** Wait before opening the early stream: a leader in place or a better candidate usually answers sooner. */
export const EARLY_MS = 50;
/** Leader heartbeat; a follower with no sign for `SILENCE_MS` runs for leader (a live leader answers it). */
export const HEARTBEAT_MS = 5000;
export const SILENCE_MS = 15000;

/** Channel of one account; the version changes with the protocol (tabs of two app versions). */
export const channelName = (uid: number): string => `elpis-systeme-1:${uid}`;

/** Wire values of the tab protocol: tabs of two app versions share the channel, so they stay as they are. */
const MSG = {
  candidate: "candidat",
  leaving: "depart",
  ended: "fin",
  leader: "meneur",
  event: "ev",
} as const;

/** `e` is the sender's epoch, `de` its tab id (wire field names). */
interface Sign {
  readonly e: number;
  readonly de: string;
}
type Message =
  | (Sign & { readonly t: typeof MSG.candidate | typeof MSG.leaving | typeof MSG.ended })
  | (Sign & { readonly t: typeof MSG.leader; readonly o: number })
  | (Sign & { readonly t: typeof MSG.event; readonly o: number; readonly r: number; readonly data: string });

function parse(x: unknown): Message | null {
  if (!x || typeof x !== "object") return null;
  const m = x as Record<string, unknown>;
  if (typeof m["e"] !== "number" || typeof m["de"] !== "string") return null;
  const t = m["t"];
  if (t === MSG.candidate || t === MSG.leaving || t === MSG.ended) return m as unknown as Message;
  if (typeof m["o"] !== "number") return null;
  if (t === MSG.leader || (t === MSG.event && typeof m["r"] === "number" && typeof m["data"] === "string"))
    return m as unknown as Message;
  return null;
}

const better = (a: Sign, b: Sign): boolean => a.e > b.e || (a.e === b.e && a.de < b.de);

/** Election: candidacy, role taken for lack of an answer; highest epoch then smallest id on a conflict. */
export function createLeader(o: LeaderOptions) {
  let role: "candidate" | "leader" | "follower" | "gone" = "candidate";
  let epoch = 0;
  let mine: Sign = { e: 0, de: o.id };
  let openings = 0;
  let head: Sign | null = null;
  let lastSignAt = 0;
  // Followed stream (`leader:openings`): when it changes, events may have been missed.
  let seenStream: string | null = null;
  let mustCatchUp = o.catchUp;
  // When the tab gave up the role: an earlier relay is covered by its own stream or by the resync.
  let yieldedAt = 0;
  // Stream opened early by the first candidacy (planned, opened by the tab, opened on the server).
  let cancelEarly: (() => void) | null = null;
  let early = false;
  let earlyOpened = false;
  let cancelWait: (() => void) | null = null;

  const post = (t: typeof MSG.candidate | typeof MSG.leader | typeof MSG.leaving | typeof MSG.ended): void =>
    o.channel.postMessage(
      t === MSG.leader ? { t, e: mine.e, de: o.id, o: openings } : { t, e: mine.e, de: o.id },
    );

  function wait(fn: (() => void) | null, ms = 0): void {
    cancelWait?.();
    cancelWait = fn
      ? o.timer(() => {
          cancelWait = null;
          fn();
        }, ms)
      : null;
  }

  function runForLeader(): void {
    role = "candidate";
    lastSignAt = o.now();
    mine = { e: epoch + 1, de: o.id };
    post(MSG.candidate);
    wait(takeRole, WAIT_MS);
  }

  /** Early stream dropped: cancelled if not started; already open, what it read is not replayed by the relay and a resync covers what it missed. */
  function dropEarly(): void {
    cancelEarly?.();
    cancelEarly = null;
    if (!early) return;
    if (earlyOpened) {
      yieldedAt = o.now() + 1;
      mustCatchUp = true;
    }
    early = earlyOpened = false;
    o.release();
  }

  function takeRole(): void {
    cancelEarly?.();
    cancelEarly = null;
    role = "leader";
    epoch = Math.max(epoch, mine.e);
    head = null;
    const catchUp = mustCatchUp || seenStream !== null;
    mustCatchUp = false;
    // Early stream already open and kept: announced with the role.
    openings = earlyOpened && !catchUp ? 1 : 0;
    if (openings) seenStream = `${o.id}:1`;
    early = earlyOpened = false;
    post(MSG.leader);
    o.takeOver(catchUp);
  }

  /** Follows leader `m`; resyncs if the followed stream changed. */
  function follow(m: Sign & { readonly o: number }): void {
    wait(null);
    dropEarly();
    role = "follower";
    head = { e: m.e, de: m.de };
    lastSignAt = o.now();
    if (m.o === 0) return;
    const stream = `${m.de}:${m.o}`;
    const changed = mustCatchUp || (seenStream !== null && seenStream !== stream);
    seenStream = stream;
    mustCatchUp = false;
    if (changed) o.resync();
  }

  /** A leader's sign: true if this tab follows it and applies the event it carries; a superseded leader (thaw) closes its stream and follows. */
  function sign(m: Sign & { readonly o: number }): boolean {
    if (role === "leader") {
      if (!better(m, mine)) {
        post(MSG.leader);
        return false;
      }
      yieldedAt = o.now();
      o.release();
      follow(m);
      return false;
    }
    if (role === "follower" && head && head.de !== m.de && !better(m, head)) return false;
    follow(m);
    return true;
  }

  function onMessage(ev: MessageEvent): void {
    const m = parse(ev.data);
    if (!m || role === "gone") return;
    epoch = Math.max(epoch, m.e);
    switch (m.t) {
      case MSG.candidate:
        if (role === "leader") post(MSG.leader);
        else if (role !== "candidate") return;
        else if (!better(m, mine)) post(MSG.candidate);
        else {
          // Better candidacy: wait for its announcement; if it never comes, run again and resync (no stream meanwhile).
          role = "follower";
          dropEarly();
          wait(() => {
            mustCatchUp = true;
            runForLeader();
          }, WAIT_MS * 4);
        }
        return;
      case MSG.ended:
        o.checkSession();
        if (head?.de === m.de) leaderGone();
        return;
      case MSG.leaving:
        if (head?.de === m.de) leaderGone();
        return;
      case MSG.leader:
        sign(m);
        return;
      case MSG.event:
        if (sign(m) && m.r >= yieldedAt) o.receive(m.data);
    }
  }

  function leaderGone(): void {
    head = null;
    if (role === "follower") runForLeader();
  }

  /** Leader heartbeat; a follower with no news runs for leader (a live leader answers, otherwise the role is taken). */
  function heartbeat(): void {
    if (role === "leader") post(MSG.leader);
    else if (role === "follower" && o.now() - lastSignAt > SILENCE_MS) runForLeader();
  }

  const stopHeartbeat = o.interval(heartbeat, HEARTBEAT_MS);
  o.channel.onmessage = onMessage;
  runForLeader();
  if (!o.catchUp)
    cancelEarly = o.timer(() => {
      cancelEarly = null;
      early = true;
      o.startEarly();
    }, EARLY_MS);

  return {
    get isLeader(): boolean {
      return role === "leader";
    },
    /** Leader stream opened (or reopened): announced, followers compare it with the stream they followed. */
    streamOpened(): void {
      if (role !== "leader") {
        earlyOpened = early;
        return;
      }
      openings += 1;
      seenStream = `${o.id}:${openings}`;
      post(MSG.leader);
    },
    relay(text: string): void {
      if (role === "leader")
        o.channel.postMessage({ t: MSG.event, e: mine.e, de: o.id, o: openings, r: o.now(), data: text });
    },
    heartbeat,
    /** The tab leaves; `ended`: its session is over, the others check theirs. */
    leave(ended: boolean): void {
      if (role === "gone") return;
      cancelEarly?.();
      cancelEarly = null;
      if (role === "leader") post(MSG.leaving);
      if (ended) post(MSG.ended);
      role = "gone";
      wait(null);
      stopHeartbeat();
      o.channel.onmessage = null;
      o.channel.close();
    },
  };
}

export type Leader = ReturnType<typeof createLeader>;

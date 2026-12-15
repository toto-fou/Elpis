// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/auth/session.ts — session state machine: generation counter and per-owner cleanup of resources. */
import type { Role } from "@elpis/contracts";

import { log } from "../../platform/log";

export interface SessionAccount {
  readonly id: number;
  readonly username: string;
  readonly is_admin: boolean;
  readonly role: Role;
  readonly avatar: string | null;
  readonly password_managed?: boolean;
}

/** How a session ended: `logout` is voluntary, `expired` is suffered (401, SSE, cookie), `password_change` is a forced-change 403. */
type EndReason = "logout" | "expired" | "password_change";

type SessionState =
  | { readonly status: "unknown"; readonly generation: number }
  | { readonly status: "signed_out"; readonly generation: number; readonly reason: EndReason | null }
  | { readonly status: "password_change_required"; readonly generation: number }
  | { readonly status: "signed_in"; readonly generation: number; readonly account: SessionAccount };

type Cleanup = () => void;

export interface TimerClock {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
}

const globalClock: TimerClock = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
  clearInterval: (id) => globalThis.clearInterval(id as ReturnType<typeof setInterval>),
};

/** Resources of one module (timers, listeners, connections), released together and at the latest when the generation ends. */
export class SessionOwner {
  readonly #cleanups = new Set<Cleanup>();
  #released = false;

  readonly name: string;
  readonly generation: number;
  readonly #clock: TimerClock;
  readonly #onRelease: (owner: SessionOwner) => void;

  constructor(name: string, generation: number, clock: TimerClock, onRelease: (owner: SessionOwner) => void) {
    this.name = name;
    this.generation = generation;
    this.#clock = clock;
    this.#onRelease = onRelease;
  }

  get active(): boolean {
    return !this.#released;
  }

  /** Registers a cleanup, run at once if the owner is already released; returns a way to run it earlier. */
  add(fn: Cleanup): Cleanup {
    if (this.#released) {
      fn();
      return () => {};
    }
    let done = false;
    const once = (): void => {
      if (done) return;
      done = true;
      this.#cleanups.delete(once);
      fn();
    };
    this.#cleanups.add(once);
    return once;
  }

  timer(fn: () => void, ms: number): Cleanup {
    if (this.#released) return () => {};
    let cancel: Cleanup = () => {};
    const id = this.#clock.setTimeout(() => {
      cancel();
      fn();
    }, ms);
    cancel = this.add(() => this.#clock.clearTimeout(id));
    return cancel;
  }

  interval(fn: () => void, ms: number): Cleanup {
    if (this.#released) return () => {};
    const id = this.#clock.setInterval(fn, ms);
    return this.add(() => this.#clock.clearInterval(id));
  }

  listen(target: EventTarget, type: string, fn: EventListener, options?: AddEventListenerOptions): Cleanup {
    if (this.#released) return () => {};
    target.addEventListener(type, fn, options);
    return this.add(() => target.removeEventListener(type, fn, options));
  }

  release(): void {
    if (this.#released) return;
    this.#released = true;
    const pending = [...this.#cleanups];
    this.#cleanups.clear();
    for (const fn of pending) {
      try {
        fn();
      } catch (e) {
        log.error(`[session] cleanup of ${this.name} failed:`, e);
      }
    }
    this.#onRelease(this);
  }
}

type Subscriber = (state: SessionState, previous: SessionState) => void;

/** The browser's session: each sign-in or end bumps the generation, which makes earlier responses and resources stale. */
export class SessionManager {
  #state: SessionState = { status: "unknown", generation: 0 };
  readonly #subscribers = new Set<Subscriber>();
  readonly #owners = new Set<SessionOwner>();

  readonly #clock: TimerClock;

  constructor(clock: TimerClock = globalClock) {
    this.#clock = clock;
  }

  get state(): SessionState {
    return this.#state;
  }

  get generation(): number {
    return this.#state.generation;
  }

  get account(): SessionAccount | null {
    return this.#state.status === "signed_in" ? this.#state.account : null;
  }

  isCurrent(generation: number): boolean {
    return generation === this.#state.generation;
  }

  /** Signs in `account`; the same account already signed in keeps its generation (in-flight requests stay valid). */
  open(account: SessionAccount): void {
    const s = this.#state;
    if (s.status === "signed_in" && s.account.id === account.id) {
      this.#set({ status: "signed_in", generation: s.generation, account });
      return;
    }
    this.#changeGeneration({ status: "signed_in", generation: s.generation + 1, account });
  }

  requirePasswordChange(): boolean {
    if (this.#state.status === "password_change_required") return false;
    this.#changeGeneration({ status: "password_change_required", generation: this.#state.generation + 1 });
    return true;
  }

  /** No session (first `/api/me-lite`, or after a refused sign-in) and no ending to handle. */
  noteSignedOut(): void {
    const s = this.#state;
    if (s.status === "signed_out") return;
    if (s.status === "unknown") {
      this.#set({ status: "signed_out", generation: s.generation, reason: null });
      return;
    }
    this.#changeGeneration({ status: "signed_out", generation: s.generation + 1, reason: null });
  }

  /** Ends the session; true only for the call that made the transition (concurrent 401s are handled once). */
  end(reason: EndReason): boolean {
    const s = this.#state;
    if (s.status !== "signed_in" && s.status !== "password_change_required") return false;
    this.#changeGeneration({ status: "signed_out", generation: s.generation + 1, reason });
    return true;
  }

  /** A 401 received by a request sent at `generation`: ignored when the session changed since. */
  signalExpiry(generation: number): boolean {
    if (!this.isCurrent(generation)) return false;
    return this.end("expired");
  }

  onChange(fn: Subscriber): () => void {
    this.#subscribers.add(fn);
    return () => this.#subscribers.delete(fn);
  }

  /** Owner tied to the current generation, released when it ends. */
  owner(name: string): SessionOwner {
    const owner = new SessionOwner(name, this.#state.generation, this.#clock, (o) => this.#owners.delete(o));
    this.#owners.add(owner);
    return owner;
  }

  #changeGeneration(next: SessionState): void {
    const stale = [...this.#owners].filter((o) => o.generation !== next.generation);
    for (const o of stale) o.release();
    this.#set(next);
  }

  #set(next: SessionState): void {
    const previous = this.#state;
    this.#state = next;
    for (const fn of [...this.#subscribers]) {
      try {
        fn(next, previous);
      } catch (e) {
        log.error("[session] subscriber failed:", e);
      }
    }
  }
}

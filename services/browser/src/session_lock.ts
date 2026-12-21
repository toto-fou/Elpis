// SPDX-License-Identifier: MIT
/** services/browser/src/session_lock.ts — FIFO mutex of a session (a Playwright page is not reentrant): bounded queue and wait, idempotent release, safety net for a route that never releases. */

/** State of a session's lock: end of the queue, waits and holds in progress. */
export interface Verrou {
  tail: Promise<unknown>;
  waiters: number;
  held: number;
}

/** Releases the acquired lock (idempotent). */
export type Liberer = () => void;

/** Bounded wait, bounded queue and safety net of an acquisition. */
interface OptionsVerrou {
  waitMs?: number;
  maxWaiters?: number;
  safetyMs?: number;
}

/** Rejected acquisition: 429 queue full, 423 wait over. */
export interface ErreurVerrou extends Error {
  code: 429 | 423;
}

/** The rejection `acquireLock` produces (queue full, wait expired), as opposed to any other failure. */
export function isLockRejection(e: unknown): e is ErreurVerrou {
  return e instanceof Error && "code" in e && (e.code === 429 || e.code === 423);
}

export function makeLock(): Verrou {
  return { tail: Promise.resolve(), waiters: 0, held: 0 };
}

/** Nobody holds the lock nor waits for it. */
export const lockIdle = (lock: Verrou): boolean => lock.waiters === 0 && lock.held === 0;

/** Acquires the lock (FIFO): resolves to an idempotent `release()`, rejects with `err.code` 429 (queue full) or 423 (wait over). */
export function acquireLock(lock: Verrou, opts: OptionsVerrou = {}): Promise<Liberer> {
  const waitMs = opts.waitMs ?? 90000;
  const maxWaiters = opts.maxWaiters ?? 8;
  const safetyMs = opts.safetyMs ?? 120000;

  if (lock.waiters >= maxWaiters) {
    const err = new Error("queue_full") as ErreurVerrou;
    err.code = 429;
    return Promise.reject(err);
  }
  lock.waiters++;

  // The next one in the chain only starts when our turn resolves (release, giving up, or the safety net).
  let releaseTurn!: () => void;
  const turn = new Promise<void>((r) => {
    releaseTurn = r;
  });
  const prev = lock.tail;
  lock.tail = prev.then(() => turn);

  let abandoned = false;

  const acquired = prev.then((): Liberer | null => {
    if (abandoned) {
      // The waiter left meanwhile: its turn passes at once.
      releaseTurn();
      return null;
    }
    lock.waiters--;
    lock.held++;
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      lock.held--;
      clearTimeout(safety);
      releaseTurn();
    };
    // A route that NEVER releases must not lock the session for life.
    const safety = setTimeout(release, safetyMs).unref();
    return release;
  });

  return new Promise<Liberer>((resolve, reject) => {
    const timer = setTimeout(() => {
      abandoned = true;
      lock.waiters--;
      const err = new Error("session_busy") as ErreurVerrou;
      err.code = 423;
      reject(err);
    }, waitMs);
    void acquired.then((release) => {
      if (release) {
        clearTimeout(timer);
        resolve(release);
      }
      // release === null → already rejected by the timer.
    });
  });
}

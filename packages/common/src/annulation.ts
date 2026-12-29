// SPDX-License-Identifier: MIT
/** packages/common/src/annulation.ts — annulation coopérative (`asyncio.CancelledError`), raison d'un signal, attentes bornées et annulables. */

const DELAI_MAX_MS = 2_147_483_647;

/** Délai de minuterie : absent, NaN ou +∞ → aucun ; au-delà du plafond de `setTimeout` (≈ 24,8 jours, sinon ramené à 1 ms par Node) → plafond. */
export function delaiMinuterie(ms: number | null | undefined): number | null {
  if (ms === null || ms === undefined || Number.isNaN(ms) || ms === Infinity) return null;
  return Math.min(Math.max(0, ms), DELAI_MAX_MS);
}

/** Time elapsed (`asyncio.TimeoutError`: empty message unless given). */
export class DelaiDepasse extends Error {
  override name = "TimeoutError";
}

/** Annulation coopérative (`asyncio.CancelledError`) : stop utilisateur, signal abandonné. */
export class CancelledError extends Error {
  override name = "CancelledError";
}

/** Raison d'annulation d'un signal, en erreur. */
export function raisonAnnulation(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("This operation was aborted", "AbortError");
}

/** Erreur d'annulation, quelle qu'en soit l'origine : `CancelledError` ou `AbortError`. */
export function estErreurAnnulation(e: unknown): boolean {
  return e instanceof CancelledError || (e instanceof Error && e.name === "AbortError");
}

/** L'erreur est-elle l'annulation demandée par l'appelant (Stop) ? Une interruption sans annulation de l'appelant est une panne. */
export function estAnnulationDemandee(e: unknown, signal?: AbortSignal): boolean {
  const nom = typeof e === "object" && e !== null ? (e as { name?: unknown }).name : undefined;
  return signal?.aborted === true && (e === raisonAnnulation(signal) || nom === "AbortError");
}

interface Bounds<L> {
  /** Longest wait; none when absent, null or infinite. */
  ms?: number | null | undefined;
  /** Gives the answer at the deadline, or throws. */
  late?: () => L;
  signal?: AbortSignal | undefined;
  /** Aborted as soon as the wait ends without the work, with the reason of `signal` if it is the cause. */
  abandon?: AbortController;
}

const timedOut = (): never => {
  throw new Error("timed out");
};

/** `work` awaited until the deadline (`late`, or `Error("timed out")`) or the abort of `signal` (its reason is thrown). Only the wait ends: the work goes on, what it gives later is dropped. */
export function within<T, L = never>(
  work: Promise<T>,
  { ms, late = timedOut, signal, abandon }: Bounds<L>,
): Promise<T | L> {
  const { promise, resolve, reject } = Promise.withResolvers<T | L>();
  const stop = (): void => {
    reject(raisonAnnulation(signal as AbortSignal));
    abandon?.abort(signal?.reason);
  };
  const expire = (): void => {
    resolve(new Promise((ok) => ok(late())));
    abandon?.abort();
  };
  const limit = delaiMinuterie(ms);
  const timer = limit === null ? undefined : setTimeout(expire, limit);
  if (signal?.aborted) stop();
  else signal?.addEventListener("abort", stop, { once: true });
  work.then(resolve, reject);
  return promise.finally(() => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  });
}

/** Signal annulé par le parent ou après `delaiMs` (raison : `delai`). */
export function signalBorne(
  parent: AbortSignal | undefined,
  delaiMs: number | null | undefined,
  delai: Error = new DelaiDepasse(),
): { signal: AbortSignal; delai: Error; liberer: () => void } {
  const ctl = new AbortController();
  const surParent = (): void => ctl.abort(raisonAnnulation(parent as AbortSignal));
  if (parent?.aborted) ctl.abort(raisonAnnulation(parent));
  else parent?.addEventListener("abort", surParent, { once: true });
  const borne = delaiMinuterie(delaiMs);
  const minuterie = borne === null ? null : setTimeout(() => ctl.abort(delai), borne);
  return {
    signal: ctl.signal,
    delai,
    liberer: () => {
      if (minuterie !== null) clearTimeout(minuterie);
      parent?.removeEventListener("abort", surParent);
    },
  };
}

/** Attente annulable (minuterie détachée du process). */
export function dormirMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(raisonAnnulation(signal));
      return;
    }
    const surAbandon = (): void => {
      clearTimeout(minuterie);
      reject(raisonAnnulation(signal as AbortSignal));
    };
    const minuterie = setTimeout(
      () => {
        signal?.removeEventListener("abort", surAbandon);
        resolve();
      },
      delaiMinuterie(ms) ?? DELAI_MAX_MS,
    );
    minuterie.unref();
    signal?.addEventListener("abort", surAbandon, { once: true });
  });
}

/** Waits `s` seconds; an abort ends the wait early, without an error. */
export function pauseSeconds(s: number, signal?: AbortSignal): Promise<void> {
  return dormirMs(s * 1000, signal).catch((e: unknown) => {
    if (!estErreurAnnulation(e)) throw e;
  });
}

// SPDX-License-Identifier: MIT
/** packages/common/test/annulation.test.ts — cooperative cancellation, cancellation the caller asked for, a cancellable wait, a bounded wait. */
import { getEventListeners } from "node:events";
import { describe, expect, it } from "vitest";

import {
  CancelledError,
  DelaiDepasse,
  delaiMinuterie,
  dormirMs,
  estAnnulationDemandee,
  estErreurAnnulation,
  raisonAnnulation,
  signalBorne,
  within,
} from "../src/annulation";

const abandonne = (raison?: unknown): AbortSignal => {
  const ctl = new AbortController();
  ctl.abort(raison);
  return ctl.signal;
};

describe("annulation", () => {
  it("erreur d'annulation : CancelledError ou AbortError, sans regarder le signal", () => {
    expect(estErreurAnnulation(new CancelledError("stop"))).toBe(true);
    expect(estErreurAnnulation(new DOMException("x", "AbortError"))).toBe(true);
    expect(estErreurAnnulation(new Error("x"))).toBe(false);
    expect(estErreurAnnulation({ name: "AbortError" })).toBe(false);
  });

  it("annulation demandée : seulement si le signal de l'appelant est abandonné", () => {
    const raison = new Error("stop");
    expect(estAnnulationDemandee(raison, abandonne(raison))).toBe(true);
    expect(estAnnulationDemandee({ name: "AbortError" }, abandonne(raison))).toBe(true);
    expect(estAnnulationDemandee(new Error("autre"), abandonne(raison))).toBe(false);
    expect(estAnnulationDemandee(new DOMException("x", "AbortError"), new AbortController().signal)).toBe(
      false,
    );
    expect(estAnnulationDemandee(new DOMException("x", "AbortError"))).toBe(false);
  });

  it("raison d'un signal : la sienne, sinon une AbortError", () => {
    const ctl = new AbortController();
    Object.defineProperty(ctl.signal, "reason", { value: undefined });
    expect((raisonAnnulation(ctl.signal) as DOMException).name).toBe("AbortError");
    expect(raisonAnnulation(abandonne("motif"))).toBe("motif");
  });

  it("attente annulable : rejette avec la raison du signal", async () => {
    await expect(dormirMs(0)).resolves.toBeUndefined();
    await expect(dormirMs(10_000, abandonne("deja"))).rejects.toBe("deja");
    const ctl = new AbortController();
    const attente = dormirMs(10_000, ctl.signal);
    ctl.abort("pendant");
    await expect(attente).rejects.toBe("pendant");
  });
});

describe("bounded wait", () => {
  const never = new Promise<string>(() => undefined);

  it("the result or the failure of the work, without a listener left", async () => {
    const stop = new AbortController();
    expect(await within(Promise.resolve(1), { ms: 1000, signal: stop.signal })).toBe(1);
    await expect(within(Promise.reject(new Error("failed")), { ms: 1000 })).rejects.toThrow("failed");
    expect(await within(Promise.resolve(2), {})).toBe(2);
    expect(getEventListeners(stop.signal, "abort")).toHaveLength(0);
  });

  it("the deadline: `late` answers or throws; without it, `timed out`; the work is told", async () => {
    const abandon = new AbortController();
    expect(await within(never, { ms: 5, late: () => null, abandon })).toBeNull();
    expect(abandon.signal.aborted).toBe(true);
    await expect(within(never, { ms: 5 })).rejects.toThrow("timed out");
    const late = (): never => {
      throw new DelaiDepasse();
    };
    await expect(within(never, { ms: 5, late })).rejects.toBeInstanceOf(DelaiDepasse);
  });

  it("a Stop, before or during the wait: its reason, given to the work too", async () => {
    const abandon = new AbortController();
    await expect(within(never, { signal: abandonne("already"), abandon })).rejects.toBe("already");
    expect(abandon.signal.reason).toBe("already");
    const stop = new AbortController();
    const waiting = within(never, { ms: 1000, signal: stop.signal });
    stop.abort("Stop");
    await expect(waiting).rejects.toBe("Stop");
  });

  it("a work that fails after the wait fails in silence", async () => {
    let fail = (_: Error): void => undefined;
    const work = new Promise<never>((_, ko) => (fail = ko));
    expect(await within(work, { ms: 1, late: () => "late" })).toBe("late");
    fail(new Error("too late"));
    await new Promise((r) => setTimeout(r, 5));
  });

  it("a delay beyond what setTimeout accepts, infinite or unreadable is never an immediate end", async () => {
    expect(delaiMinuterie(Infinity)).toBeNull();
    expect(delaiMinuterie(Number.NaN)).toBeNull();
    expect(delaiMinuterie(3e12)).toBe(2_147_483_647);
    expect(delaiMinuterie(-5)).toBe(0);
    const bounds = [signalBorne(undefined, Infinity), signalBorne(undefined, 3e12)];
    await new Promise((r) => setTimeout(r, 20));
    expect(bounds.map((b) => b.signal.aborted)).toEqual([false, false]);
    for (const b of bounds) b.liberer();
  });

  it("a signal of its own: the deadline (a given reason if any), the parent, or nothing once freed", async () => {
    const a = signalBorne(undefined, 5);
    const reason = new CancelledError("deadline");
    const b = signalBorne(undefined, 5, reason);
    const freed = signalBorne(undefined, 5);
    freed.liberer();
    await new Promise((r) => setTimeout(r, 15));
    expect([a.signal.reason, b.signal.reason, freed.signal.aborted]).toEqual([a.delai, reason, false]);
    expect(a.delai).toBeInstanceOf(DelaiDepasse);
    const parent = new AbortController();
    const c = signalBorne(parent.signal, 1000);
    parent.abort("parent");
    expect(c.signal.reason).toBe("parent");
    c.liberer();
  });
});

// SPDX-License-Identifier: MIT
/** packages/common/test/annulation.test.ts — cooperative cancellation, cancellation the caller asked for, a cancellable wait. */
import { describe, expect, it } from "vitest";

import {
  CancelledError,
  dormirMs,
  estAnnulationDemandee,
  estErreurAnnulation,
  raisonAnnulation,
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

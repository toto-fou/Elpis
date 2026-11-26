// SPDX-License-Identifier: MIT
/** apps/core/test/chat/revalidation-echecs.test.ts — a stream whose session revalidation keeps failing is closed as a lost session after three tolerated errors. */
import "../moteur-environnement";

import { revaliderFlux } from "@elpis/auth";
import type * as Auth from "@elpis/auth";
import type { FastifyRequest } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ECHECS_REVALIDATION_TOLERES, REVALIDATION_CHAT_MS, surveillerSession } from "../../src/chat/routes";
import type { DependancesChat } from "../../src/chat/routes";

vi.mock("@elpis/auth", async (importOriginal) => {
  const reel = await importOriginal<typeof Auth>();
  return { ...reel, revaliderFlux: vi.fn() };
});

const requete = { session: { get: () => undefined } } as unknown as FastifyRequest;
const dep = { auth: {} } as unknown as DependancesChat;
const revalider = vi.mocked(revaliderFlux);

beforeEach(() => {
  vi.useFakeTimers();
  revalider.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("revalidation errors", () => {
  it("three consecutive errors are tolerated, the next one closes the stream once", async () => {
    revalider.mockRejectedValue(new Error("auth store down"));
    const perte = vi.fn(async () => undefined);
    const arret = surveillerSession(dep, 1, requete, perte);
    await vi.advanceTimersByTimeAsync(REVALIDATION_CHAT_MS * ECHECS_REVALIDATION_TOLERES);
    expect(perte).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(REVALIDATION_CHAT_MS);
    expect(perte).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(REVALIDATION_CHAT_MS * 3);
    expect(perte).toHaveBeenCalledTimes(1);
    arret();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a success resets the count", async () => {
    revalider
      .mockRejectedValueOnce(new Error("x"))
      .mockRejectedValueOnce(new Error("x"))
      .mockResolvedValueOnce(true)
      .mockRejectedValue(new Error("x"));
    const perte = vi.fn(async () => undefined);
    const arret = surveillerSession(dep, 1, requete, perte);
    await vi.advanceTimersByTimeAsync(REVALIDATION_CHAT_MS * 6);
    expect(perte).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(REVALIDATION_CHAT_MS);
    expect(perte).toHaveBeenCalledTimes(1);
    arret();
  });
});

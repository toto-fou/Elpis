// SPDX-License-Identifier: MIT
/** apps/frontend/test/routines/silent-failures.test.ts — routines: a model list that cannot be built is flagged in the form. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GestionnaireSession } from "../../src/features/auth/session";
import { creerApiRoutines } from "../../src/features/routines/api";
import { creerRoutines } from "../../src/features/routines/routines";
import { ClientHttp } from "../../src/platform/http/client";
import { journal } from "../../src/platform/journal";

beforeEach(() => {
  vi.spyOn(journal, "avertir").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

function monter(engineModels: () => never[]) {
  const http = new ClientHttp(new GestionnaireSession(), () => Promise.reject(new Error("down")));
  return creerRoutines(
    creerApiRoutines(http),
    { currentView: ref("chat") },
    { showToast: () => undefined, openConfirm: () => Promise.resolve(true), engineModels },
  );
}

describe("routine model list", () => {
  it("flags the list as unavailable when it throws", () => {
    const s = monter(() => {
      throw new Error("boom");
    });
    expect(s.routineModelOptions.value).toEqual([]);
    expect(s.routineModelsUnavailable.value).toBe(true);
  });

  it("is not flagged when the list is simply empty", () => {
    const s = monter(() => []);
    expect(s.routineModelsUnavailable.value).toBe(false);
  });
});

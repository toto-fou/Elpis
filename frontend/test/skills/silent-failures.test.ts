// SPDX-License-Identifier: MIT
/** frontend/test/skills/silent-failures.test.ts — skills: a failed inventory load is shown and traced. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { creerApiSkills } from "../../src/features/skills/api";
import { creerSkills } from "../../src/features/skills/skills";
import { journal } from "../../src/platform/journal";

let avertir: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  avertir = vi.spyOn(journal, "avertir").mockImplementation(() => undefined);
});
afterEach(() => avertir.mockRestore());

describe("skills inventory", () => {
  it("a throwing load shows the inline error and an error notice, with a trace", async () => {
    const api = { parPortee: () => Promise.reject(new Error("boom")) } as unknown as ReturnType<
      typeof creerApiSkills
    >;
    const toasts: string[] = [];
    const s = creerSkills(
      api,
      { user: ref({ role: "user" }) },
      {
        showToast: (m) => void toasts.push(m),
        openConfirm: () => Promise.resolve(true),
        announce: () => undefined,
        nextTick: (fn) => fn(),
      },
    );
    await s.loadAllSkills(true);
    expect(s.skillsError.value).toBe("Impossible de charger les skills.");
    expect(toasts).toContain("Erreur chargement des skills");
    expect(avertir).toHaveBeenCalledOnce();
    expect(String(avertir.mock.calls[0]?.[0])).toBe("[skills] inventory load failed");
  });
});

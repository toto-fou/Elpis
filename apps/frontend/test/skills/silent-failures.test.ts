// SPDX-License-Identifier: MIT
/** apps/frontend/test/skills/silent-failures.test.ts — skills: an inventory that cannot be read is shown to the user. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GestionnaireSession } from "../../src/features/auth/session";
import { creerApiSkills } from "../../src/features/skills/api";
import { creerSkills } from "../../src/features/skills/skills";
import { ClientHttp } from "../../src/platform/http/client";
import { journal } from "../../src/platform/journal";
import { json } from "../aides";

beforeEach(() => {
  vi.spyOn(journal, "avertir").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe.each([
  ["no response", () => Promise.reject(new TypeError("down"))],
  ["HTTP 500", () => Promise.resolve(json({ detail: "x" }, 500))],
])("skills inventory with %s", (_nom, reponse) => {
  it("shows the inline error and an error notice instead of an empty list", async () => {
    const toasts: string[] = [];
    const s = creerSkills(
      creerApiSkills(new ClientHttp(new GestionnaireSession(), reponse)),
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
  });
});

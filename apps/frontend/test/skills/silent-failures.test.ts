// SPDX-License-Identifier: MIT
/** apps/frontend/test/skills/silent-failures.test.ts — skills: an inventory that cannot be read is shown to the user. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { createSkillsApi } from "../../src/features/skills/api";
import { createSkills } from "../../src/features/skills/skills";
import { HttpClient } from "../../src/platform/http/client";
import { log } from "../../src/platform/log";
import { json } from "../aides";

beforeEach(() => {
  vi.spyOn(log, "warn").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe.each([
  ["no response", () => Promise.reject(new TypeError("down"))],
  ["HTTP 500", () => Promise.resolve(json({ detail: "x" }, 500))],
])("skills inventory with %s", (_nom, reponse) => {
  it("shows the inline error and an error notice instead of an empty list", async () => {
    const toasts: string[] = [];
    const s = createSkills(
      createSkillsApi(new HttpClient(new SessionManager(), reponse)),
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

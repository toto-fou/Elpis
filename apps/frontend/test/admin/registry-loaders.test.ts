// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/registry-loaders.test.ts — every loader named in the console registry is a function of the surfaces the root passes to the loading watcher. */
import * as Vue from "vue";
import { ref } from "vue";
import { describe, expect, it } from "vitest";

import { setupAdmin } from "../../src/features/admin/console";
import { NAV_ADMIN } from "../../src/features/admin/registry";
import { setupAdminRuns } from "../../src/features/admin/runs";
import { setupAdminSkins } from "../../src/features/admin/skins";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { SessionManager } from "../../src/features/auth/session";
import { HttpClient } from "../../src/platform/http/client";
import { json } from "../aides";

describe("registry loaders", () => {
  it("each loader name of a page or a tab is a function of the console, skins or runs surface", () => {
    const http = new HttpClient(new SessionManager(), () => Promise.resolve(json({})));
    const refs = { user: ref(null), isAdminView: ref(false) } as unknown as RefsAdmin;
    const ctx = { nextTick: () => Vue.nextTick(), systemAlert: ref("") } as unknown as CtxAdmin;
    const scope = Vue.effectScope();
    try {
      const sources = scope.run(() => [
        setupAdmin(Vue, refs, ctx, http),
        setupAdminSkins(ctx, http),
        setupAdminRuns(http),
      ])! as Record<string, unknown>[];
      const names = new Set<string>();
      for (const page of Object.values(NAV_ADMIN.pages)) {
        for (const [name] of page.loaders) names.add(name);
        for (const tab of page.tabs) for (const [name] of tab.loaders) names.add(name);
      }
      expect(names.size).toBeGreaterThan(20);
      for (const name of names) {
        expect(
          sources.some((s) => typeof s[name] === "function"),
          name,
        ).toBe(true);
      }
    } finally {
      scope.stop();
    }
  });
});

// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/load-tracking.test.ts — un chargeur en échec est signalé (jamais lu comme « vide »), avec fraîcheur et nouvel essai. */
import * as Vue from "vue";
import { ref } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import { setupAdmin } from "../../src/features/admin/console";
import {
  loadingOf,
  loadFailed,
  loadSucceeded,
  resetLoadTracking,
  trackLoading,
} from "../../src/features/admin/load-tracking";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { SessionManager } from "../../src/features/auth/session";
import { HttpClient } from "../../src/platform/http/client";
import { json } from "../aides";

afterEach(resetLoadTracking);

describe("suivi des chargeurs", () => {
  it("échec puis succès : la bannière disparaît", async () => {
    expect(
      await trackLoading(
        "x",
        () => Promise.resolve(false),
        () => undefined,
      ),
    ).toBe(false);
    expect(loadingOf(["x"]).failures).toHaveLength(1);
    expect(loadingOf(["x"]).fraicheur).toBeNull();
    expect(
      await trackLoading(
        "x",
        () => Promise.resolve(true),
        () => undefined,
      ),
    ).toBe(true);
    expect(loadingOf(["x"]).failures).toHaveLength(0);
  });

  it("exception = échec ; fraîcheur = dernier succès conservé", async () => {
    loadSucceeded("y");
    await trackLoading(
      "y",
      () => Promise.reject(new Error("délai")),
      () => undefined,
    );
    const c = loadingOf(["y", "z"]);
    expect(c.failures[0]?.message).toBe("délai");
    expect(c.fraicheur).not.toBeNull();
    loadFailed("z", "m", () => undefined);
    expect(loadingOf(["y", "z"]).fraicheur).toBeNull();
  });
});

describe("liste des comptes", () => {
  function mount(response: () => Response) {
    const fetchFaux = (): Promise<Response> => Promise.resolve(response());
    const refs: RefsAdmin = {
      user: ref({ id: 1, username: "root", role: "admin", is_admin: 1 }),
      isAdminView: ref(true),
    };
    const ctx: CtxAdmin = {
      showToast: () => undefined,
      openConfirm: () => Promise.resolve(true),
      openTypedConfirm: () => Promise.resolve(true),
      openChoice: () => Promise.resolve("save"),
      nextTick: () => Vue.nextTick(),
      loadPublicConfig: () => undefined,
      systemAlert: ref(""),
    };
    return setupAdmin(Vue, refs, ctx, new HttpClient(new SessionManager(), fetchFaux));
  }

  it("un 500 donne « Chargement impossible » sur la page Comptes, puis Réessayer recharge", async () => {
    let state = 500;
    const A = mount(() =>
      state === 200
        ? json({ users: [], network_profiles: [], desktop_targets: [] })
        : json({ detail: "boum" }, 500),
    );
    A.adminTab.value = "accounts";
    await A.loadUsers();
    expect(A.pageLoading.value.failures.map((e) => e.name)).toContain("loadUsers");
    state = 200;
    A.retryLoading();
    await new Promise((r) => setTimeout(r, 10));
    expect(A.pageLoading.value.failures.map((e) => e.name)).not.toContain("loadUsers");
  });
});

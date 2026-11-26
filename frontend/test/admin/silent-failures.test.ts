// SPDX-License-Identifier: MIT
/** frontend/test/admin/silent-failures.test.ts — console: a request that throws is shown to the administrator, never swallowed. */
import * as Vue from "vue";
import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";

import { setupAdmin } from "../../src/features/admin/console";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { GestionnaireSession } from "../../src/features/auth/session";
import { ClientHttp } from "../../src/platform/http/client";
import { journal } from "../../src/platform/journal";

function monter() {
  const toasts: { message: string; type?: string }[] = [];
  const fetchCasse = (): Promise<Response> => Promise.reject(new Error("boom"));
  const refs: RefsAdmin = {
    user: ref({ id: 1, username: "root", role: "admin", is_admin: 1 }),
    isAdminView: ref(true),
  };
  const ctx: CtxAdmin = {
    showToast: (message, type) => void toasts.push({ message, type }),
    fetchAuth: fetchCasse,
    openConfirm: () => Promise.resolve(true),
    openChoice: () => Promise.resolve("save"),
    nextTick: () => Vue.nextTick(),
    loadPublicConfig: () => undefined,
    systemAlert: ref(""),
  };
  const A = setupAdmin(Vue, refs, ctx, new ClientHttp(new GestionnaireSession(), fetchCasse));
  return { A, toasts };
}

describe("console: failures are shown", () => {
  it.each([
    ["HTTPS status", (A: ReturnType<typeof monter>["A"]) => A.loadHttpsStatus()],
    ["engine options", (A: ReturnType<typeof monter>["A"]) => A.loadAdmLlmAccessOptions(true)],
    ["shared connectors", (A: ReturnType<typeof monter>["A"]) => A.loadAdminLlmConnectors()],
    ["prompt preview", (A: ReturnType<typeof monter>["A"]) => A.refreshPreview()],
    ["image key state", (A: ReturnType<typeof monter>["A"]) => A.loadImageAdmin()],
    ["remote backup config", (A: ReturnType<typeof monter>["A"]) => A.loadRemoteBackup()],
  ])("%s: error toast and console trace", async (nom, appel) => {
    const avertir = vi.spyOn(journal, "avertir").mockImplementation(() => undefined);
    const { A, toasts } = monter();
    await appel(A);
    expect(toasts.filter((t) => t.type === "error")).toHaveLength(1);
    expect(avertir.mock.calls.some((c) => String(c[0]).startsWith("[admin-"))).toBe(true);
    avertir.mockRestore();
    expect(nom).toBeTruthy();
  });

  it("group deletion that throws tells the administrator to check the list", async () => {
    const avertir = vi.spyOn(journal, "avertir").mockImplementation(() => undefined);
    const { A, toasts } = monter();
    await A.confirmDeleteGroup({ id: 3, name: "g" } as never);
    expect(toasts.at(-1)).toEqual({
      message: "Suppression non confirmée : vérifiez la liste des groupes.",
      type: "error",
    });
    avertir.mockRestore();
  });

  it("agents save that throws returns false and shows an error", async () => {
    const avertir = vi.spyOn(journal, "avertir").mockImplementation(() => undefined);
    const { A, toasts } = monter();
    expect(await A.saveAgentsConfig()).toBe(false);
    expect(toasts.some((t) => t.type === "error")).toBe(true);
    avertir.mockRestore();
  });
});

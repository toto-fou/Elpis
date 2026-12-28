// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/engine-settings-save.test.ts — console › Inference: saving an engine setting (host, port, URL…) reloads the engine report; any other save leaves it. */
import * as Vue from "vue";
import { ref } from "vue";
import { describe, expect, it } from "vitest";

import { setupAdmin } from "../../src/features/admin/console";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { clientSurFetch, json } from "../aides";

function mount() {
  const appels: string[] = [];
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
  const content = JSON.stringify({ llama: { ip: "192.0.2.53", port: 8080 }, app: { name: "Elpis" } });
  const A = setupAdmin(
    Vue,
    refs,
    ctx,
    clientSurFetch(async (url, init) => {
      appels.push(`${init?.method ?? "GET"} ${url}`);
      if (url.startsWith("/api/admin/config-file")) return json({ content });
      if (url === "/api/admin/llm/engine") return json({ rapport: null });
      if (url === "/api/admin/restart-status") return json({ paths: [], pending: [] });
      return json({ ok: true });
    }),
  );
  return { A, appels };
}

const probes = (appels: string[]): number => appels.filter((a) => a === "GET /api/admin/llm/engine").length;

describe("engine settings saved from the console", () => {
  it("a new host reloads the engine report; a save of another section does not", async () => {
    const { A, appels } = mount();
    await A.loadAdminConfig("main");
    const form = A.configForm.value as unknown as { llama: { ip: string }; app: { name: string } };
    form.app.name = "Elpis bis";
    expect(await A.saveConfigStore()).toBe(true);
    await Vue.nextTick();
    expect(probes(appels)).toBe(0);

    form.llama.ip = "192.0.2.60";
    expect(await A.saveConfigStore()).toBe(true);
    await Vue.nextTick();
    expect(appels).toContain("PATCH /api/admin/config");
    expect(probes(appels)).toBe(1);
  });
});

// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/refresh-status.test.ts — état d'actualisation de la Supervision : libellé et bouton inchangés pendant un sondage, seule l'icône tourne. */
import { createApp, h, nextTick, reactive } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import RefreshStatus from "../../src/components/admin/RefreshStatus.vue";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("RefreshStatus", () => {
  it("pendant un sondage : même libellé, bouton actif à l'œil mais sans effet, état occupé annoncé", async () => {
    const state = reactive({
      loading: false,
      lastUpdated: Date.UTC(2026, 10, 13, 9, 30, 15) as number | null,
    });
    const clicks: string[] = [];
    const host = document.createElement("div");
    document.body.appendChild(host);
    app = createApp({
      render: () =>
        h(RefreshStatus, { ...state, auto: true, cadence: "15 s", onRefresh: () => clicks.push("a") }),
    });
    app.mount(host);
    const label = (): string => host.querySelector(".adm-maj__etat")?.textContent?.trim() ?? "";
    const button = (): HTMLButtonElement => host.querySelector('button[aria-label="Actualiser maintenant"]')!;
    const before = label();
    expect(before).toMatch(/^Mis à jour à /u);

    state.loading = true;
    await nextTick();
    expect(label()).toBe(before);
    expect(host.querySelector(".adm-maj")?.getAttribute("aria-busy")).toBe("true");
    expect(host.querySelector(".adm-maj__etat i")?.classList.contains("animate-spin")).toBe(true);
    expect(button().disabled).toBe(false);
    button().click();
    expect(clicks).toEqual([]);

    state.loading = false;
    await nextTick();
    button().click();
    expect(clicks).toEqual(["a"]);
    expect(host.querySelector(".adm-maj")?.hasAttribute("aria-busy")).toBe(false);
  });
});

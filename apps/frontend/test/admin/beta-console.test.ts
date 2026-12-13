// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/beta-console.test.ts — console › Rights: the beta features card shows only when the registry lists a feature. */
import type * as Contracts from "@elpis/contracts";
import { createApp, defineComponent, h, reactive } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import PageGeneral from "../../src/components/admin/PageGeneral.vue";
import { CLE_ADMIN } from "../../src/features/admin/domaine";
import type { DomaineAdmin } from "../../src/features/admin/domaine";

const registry = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock("@elpis/contracts", async (importOriginal) => ({
  ...(await importOriginal<typeof Contracts>()),
  get BETA_FEATURE_IDS() {
    return registry.ids;
  },
}));

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  registry.ids = [];
  document.body.innerHTML = "";
});

function monter(): HTMLElement {
  const adm = reactive({
    adminTab: "rights",
    configForm: { features: { office_preview: true } },
  }) as unknown as DomaineAdmin;
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp(defineComponent({ setup: () => () => h(PageGeneral) }));
  app.provide(CLE_ADMIN, adm);
  app.mount(hote);
  return hote;
}

describe("console › Rights: beta features card", () => {
  it("hidden while the registry is empty", () => {
    const hote = monter();
    expect(hote.querySelector("#features")).not.toBeNull();
    expect(hote.querySelector("#beta-features")).toBeNull();
    expect(hote.textContent).not.toContain("Fonctionnalités bêta");
  });

  it("shown once the registry lists a feature", () => {
    registry.ids = ["fake"];
    const hote = monter();
    expect(hote.querySelector("#beta-features .adm-card__title")?.textContent).toBe("Fonctionnalités bêta");
  });
});

// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/beta-console.test.ts — console › Rights: the beta features card shows only when the registry lists a feature. */
import type * as Contracts from "@elpis/contracts";
import { createApp, defineComponent, h, reactive } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import GeneralPage from "../../src/components/admin/GeneralPage.vue";
import { ADMIN_KEY } from "../../src/features/admin/domain";
import type { AdminDomain } from "../../src/features/admin/domain";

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

function mount(): HTMLElement {
  const adm = reactive({
    adminTab: "rights",
    configForm: { features: { office_preview: true } },
  }) as unknown as AdminDomain;
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp(defineComponent({ setup: () => () => h(GeneralPage) }));
  app.provide(ADMIN_KEY, adm);
  app.mount(host);
  return host;
}

describe("console › Rights: beta features card", () => {
  it("hidden while the registry is empty", () => {
    const host = mount();
    expect(host.querySelector("#features")).not.toBeNull();
    expect(host.querySelector("#beta-features")).toBeNull();
    expect(host.textContent).not.toContain("Fonctionnalités bêta");
  });

  it("shown once the registry lists a feature", () => {
    registry.ids = ["fake"];
    const host = mount();
    expect(host.querySelector("#beta-features .adm-card__title")?.textContent).toBe("Fonctionnalités bêta");
  });
});

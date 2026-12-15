// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/subtabs.test.ts — Images and Voice: one tab per task, "changed" dot. */

import { createApp, defineComponent, h, nextTick, reactive } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import ConnectionsPage from "../../src/components/admin/ConnectionsPage.vue";
import { ADMIN_KEY } from "../../src/features/admin/domain";
import type { AdminDomain } from "../../src/features/admin/domain";
import { IMAGES_TABS, VOICE_TABS, tabsWithChanges } from "../../src/features/admin/tabs";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("rattachement des réglages aux onglets", () => {
  const changes = (...paths: string[]) => paths.map((path) => ({ store: "config", path }));
  const sales = (r: ReturnType<typeof tabsWithChanges>) => r.filter((o) => o.changed).map((o) => o.id);

  it("images : connexion par défaut, limites et accès par liste, activation à part", () => {
    const r = (...p: string[]) => sales(tabsWithChanges(IMAGES_TABS, "image.", changes(...p)));
    expect(r("image.url", "image.model")).toEqual(["connexion"]);
    expect(r("image.max_side", "image.sizes")).toEqual(["limites"]);
    expect(r("image.groups", "image.keep_per_user")).toEqual(["acces"]);
    expect(r("image.enabled", "voice.stt.url")).toEqual([]);
  });

  it("voix : dictée et lecture", () => {
    const r = (...p: string[]) => sales(tabsWithChanges(VOICE_TABS, "voice.", changes(...p)));
    expect(r("voice.stt.url", "voice.tts.model")).toEqual(["dictee", "lecture"]);
    expect(r("voice.enabled")).toEqual([]);
  });
});

function mount(tab: "images" | "voice", changes: { store: string; path: string }[] = []) {
  const adm = reactive({
    adminTab: tab,
    adminPageChanges: changes,
    configForm: {
      image: { enabled: true, provider: "sdcpp", url: "http://x", model: "m", groups: [], sizes: [] },
      voice: { enabled: true, stt: { url: "http://s" }, tts: { url: "http://t" } },
    },
    imageKey: { has: false, stale: false, draft: "", state: "idle", error: "" },
    imageModels: { state: "idle", models: [], error: "" },
    imageTest: { state: "idle", res: null, error: "", adjusted: false },
    voiceTest: { state: "idle", parts: [], warnings: [], allOk: true, error: "" },
    voiceModels: {
      stt: { models: [], state: "idle", error: "" },
      tts: { models: [], voices: [], state: "idle", error: "" },
    },
    groupsList: [],
    imageSideChoices: [],
  }) as unknown as AdminDomain;
  const Root = defineComponent({
    setup() {
      return () => h(ConnectionsPage);
    },
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp(Root);
  app.provide(ADMIN_KEY, adm);
  app.mount(host);
  return host;
}

const visibles = (host: HTMLElement) =>
  [...host.querySelectorAll<HTMLElement>(".adm-onglet")]
    .filter((p) => p.style.display !== "none")
    .map((p) => p.id);

describe("page Images", () => {
  it("un onglet à la fois, point sur l'onglet modifié", async () => {
    const host = mount("images", [{ store: "config", path: "image.max_side" }]);
    await nextTick();
    expect(visibles(host)).toEqual(["onglet-images-connexion"]);
    const tabs = [...host.querySelectorAll<HTMLElement>("[role=tab]")];
    expect(tabs.map((o) => o.textContent?.replace(/\s+/g, " ").trim())).toEqual([
      "Connexion",
      "Limites (modifié)",
      "Accès",
    ]);
    tabs[1]?.click();
    await nextTick();
    expect(visibles(host)).toEqual(["onglet-images-limites"]);
    expect(host.querySelector('[data-field="config:image.max_side"]')).not.toBeNull();
    expect(host.querySelector("#onglet-images-limites")?.getAttribute("aria-labelledby")).toBe(
      "onglet-bouton-images-limites",
    );
  });

  it("flèches : passe à l'onglet suivant", async () => {
    const host = mount("images");
    await nextTick();
    host
      .querySelector("[role=tablist]")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await nextTick();
    expect(visibles(host)).toEqual(["onglet-images-limites"]);
  });
});

describe("page Voix", () => {
  it("dictée puis lecture", async () => {
    const host = mount("voice");
    await nextTick();
    expect(visibles(host)).toEqual(["onglet-voice-dictee"]);
    host.querySelectorAll<HTMLElement>("[role=tab]")[1]?.click();
    await nextTick();
    expect(visibles(host)).toEqual(["onglet-voice-lecture"]);
  });
});

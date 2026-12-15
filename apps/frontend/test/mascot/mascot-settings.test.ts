// SPDX-License-Identifier: MIT
/** apps/frontend/test/mascot/mascot-settings.test.ts — scène d'accueil et réglages : remontée quand « Animer l'accueil » ou les animations du compte changent, jamais quand le document des réglages est seulement remplacé. */
import { createApp, defineComponent, h, nextTick, ref } from "vue";
import type { App, Ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createMascot } from "../../src/features/mascot/mascot";
import type { MascotSettings } from "../../src/features/mascot/mascot";

const { showHome } = vi.hoisted(() => ({
  showHome: vi.fn((_hote: HTMLElement, _options: Record<string, unknown>) => ({
    destroy: () => undefined,
    play: () => undefined,
    choice: "",
    scenario: "",
  })),
}));
vi.mock("../../src/features/mascot/home", () => ({ showHome }));

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  showHome.mockClear();
  vi.unstubAllGlobals();
});

/** Mascotte active sur l'accueil d'un nouveau chat ; rend les réglages et attend le montage de la scène. */
async function monter(): Promise<Ref<MascotSettings>> {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const settings = ref<MascotSettings>({
    mascottes_catalogue: [{ id: "flamme", label: "Flamme" }],
    welcome_mascot_on: true,
    welcome_mascot: "flamme",
  });
  app = createApp(
    defineComponent({
      setup() {
        const m = createMascot(
          { settings, messages: ref([]), isStreaming: ref(false), currentView: ref("chat") },
          {},
        );
        m.homeHost.value = document.createElement("div");
        return () => h("div");
      },
    }),
  );
  app.mount(document.createElement("div"));
  await vi.waitFor(() => expect(showHome).toHaveBeenCalledTimes(1));
  return settings;
}

const stable = async (): Promise<void> => {
  await nextTick();
  await new Promise((r) => setTimeout(r, 0));
};

describe("scène d'accueil et réglages du compte", () => {
  it("un document de réglages remplacé à l'identique ne remonte pas la scène", async () => {
    const settings = await monter();
    settings.value = { ...settings.value };
    await stable();
    settings.value = { ui_motion: "system", ...settings.value };
    await stable();
    expect(showHome).toHaveBeenCalledTimes(1);
  });

  it("« Animer l'accueil » ou les animations du compte qui changent la remontent, sans intro", async () => {
    const settings = await monter();
    settings.value = { ...settings.value, welcome_mascot_anime: false };
    await vi.waitFor(() => expect(showHome).toHaveBeenCalledTimes(2));
    expect(showHome.mock.lastCall?.[1]).toMatchObject({ motion: "system", intro: false });
    settings.value = { ...settings.value, ui_motion: "reduced" };
    await vi.waitFor(() => expect(showHome).toHaveBeenCalledTimes(3));
    settings.value = { ...settings.value, ui_motion: "reduced" };
    await stable();
    expect(showHome).toHaveBeenCalledTimes(3);
  });
});

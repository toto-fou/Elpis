// SPDX-License-Identifier: MIT
/** apps/frontend/test/root/settings-windows.test.ts — windows opened over Settings (template, guide, share) and menus of its pages: Escape closes the top one only, Tab and the focus stay in it. */
import { effectScope, nextTick, reactive, ref } from "vue";
import type { EffectScope } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import { createKeyboard } from "../../src/app/root/keyboard";
import type { KeyboardState } from "../../src/app/root/keyboard";
import { useLayer } from "../../src/utils/layers";

let scope: EffectScope | null = null;
afterEach(() => {
  scope?.stop();
  scope = null;
  document.body.innerHTML = "";
});

function mount() {
  const templateFill = reactive({ open: false });
  const settings = {
    showSettingsModal: ref(true),
    showHelpModal: ref(false),
    isShareModalOpen: ref(false),
    closeSettings: () => void (settings.showSettingsModal.value = false),
  };
  const chat = {
    templateFill,
    cancelTemplateFill: () => void (templateFill.open = false),
    assistantForm: ref({ open: false }),
  };
  // Every other window of the page is closed.
  const closed = <T extends object>(known: T): T =>
    new Proxy(known, { get: (o, k) => (k in o ? o[k as keyof T] : { value: null }) });
  const state = closed({
    modules: { settings: closed(settings), chat: closed(chat) } as unknown as KeyboardState["modules"],
    modalState: ref({ isOpen: false }),
    contextMenu: ref({ isOpen: false }),
  }) as unknown as KeyboardState;
  scope = effectScope();
  const keyboard = scope.run(() => createKeyboard(state));
  const press = (key: string): void =>
    keyboard?.onGlobalKeydown(new KeyboardEvent("keydown", { key, cancelable: true }));
  return { settings, chat, templateFill, press, keyboard };
}

describe("windows over Settings", () => {
  it("Back closes the model menu whole, sub-menu included: no key reaches the menu", () => {
    const { settings, chat, keyboard } = mount();
    settings.showSettingsModal.value = false;
    const menu = ref(true);
    Object.assign(chat, { showModelManager: menu, voiceEscape: () => false });
    document.body.innerHTML = `<div data-model-manager><div data-sous-menu-modele><button></button></div></div>`;
    document.querySelector("button")?.focus();
    expect(keyboard?.closeTopLayer(true)).toBe(true);
    expect(menu.value).toBe(true);
    expect(keyboard?.closeTopLayer(false)).toBe(true);
    expect(menu.value).toBe(false);
  });

  it("Escape closes the template window, the guide, the share window, the open menu, then Settings", () => {
    const { settings, templateFill, press } = mount();
    const menu = ref(true);
    scope?.run(() =>
      useLayer(
        () => menu.value,
        () => void (menu.value = false),
      ),
    );
    templateFill.open = true;
    settings.showHelpModal.value = true;
    settings.isShareModalOpen.value = true;
    const open = (): boolean[] => [
      templateFill.open,
      settings.showHelpModal.value,
      settings.isShareModalOpen.value,
      menu.value,
      settings.showSettingsModal.value,
    ];
    for (let closed = 1; closed <= 5; closed++) {
      press("Escape");
      expect(open()).toEqual([1, 2, 3, 4, 5].map((n) => n > closed));
    }
  });

  it("the window on top takes the focus, keeps Tab, and gives the focus back", async () => {
    const { settings, press } = mount();
    document.body.innerHTML = `
      <div data-a11y-modal><button id="s1"></button><button id="s2"></button></div>
      <div data-a11y-modal><button id="w1"></button><button id="w2"></button></div>`;
    for (const b of document.querySelectorAll("button"))
      Object.defineProperty(b, "offsetParent", { get: () => document.body });
    const focus = (id: string): void => document.getElementById(id)?.focus();
    const active = (): string | undefined => document.activeElement?.id;
    focus("s2");
    settings.isShareModalOpen.value = true;
    await nextTick();
    await nextTick();
    expect(active()).toBe("w1");
    focus("w2");
    press("Tab");
    expect(active()).toBe("w1");
    press("Escape");
    await nextTick();
    expect(active()).toBe("s2");
  });
});

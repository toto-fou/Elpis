// SPDX-License-Identifier: MIT
/** apps/frontend/test/i18n/pseudo-shell.test.ts — shell zone shown in the en-XA pseudo-language: sign-in cards, app chrome (toasts, dialog, context menu) and shared buttons have no text written in the code. */
import { createApp, h, nextTick, provide, reactive } from "vue";
import type { App, InjectionKey } from "vue";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MENU_KEY } from "../../src/app/root/context-menu";
import { CHROME_KEY, LOGIN_KEY } from "../../src/app/root/domain";
import type { LoginDomain } from "../../src/app/root/domain";
import AssistantButton from "../../src/components/common/AssistantButton.vue";
import ImageCropper from "../../src/components/common/ImageCropper.vue";
import AppChrome from "../../src/components/root/AppChrome.vue";
import LoginCards from "../../src/components/root/LoginCards.vue";
import PageMenu from "../../src/components/root/PageMenu.vue";
import MicButton from "../../src/components/voice/MicButton.vue";
import { HEADER_DOMAIN_KEY } from "../../src/features/chat/page/domains";
import { changeLanguage } from "../../src/platform/i18n";
import { demonter, etat, monter } from "../chat/page/montage";
import { unmarked } from "./pseudo";

let loginApp: App | null = null;

beforeEach(async () => {
  await changeLanguage("en-XA");
});
afterEach(async () => {
  loginApp?.unmount();
  loginApp = null;
  demonter();
  await changeLanguage("fr");
});

function mountLogin(domain: Partial<LoginDomain>): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const state = reactive({
    user: null,
    sessionPending: false,
    mustChangePassword: false,
    loginConfig: {},
    loginForm: { username: "", password: "" },
    loginError: "",
    isLoading: false,
    newPasswordForce: "",
    ...domain,
  }) as unknown as LoginDomain;
  loginApp = createApp({
    setup() {
      provide(LOGIN_KEY, state);
      return () => h(LoginCards);
    },
  });
  loginApp.mount(host);
  return host;
}

describe("pseudo-language, shell", () => {
  it("sign-in card with an organization method and a link proof", async () => {
    const host = mountLogin({
      loginMethods: [{ id: "oidc", label: "Acme" }],
      authReturn: { message: "x", reference: "AbCd1234" },
    } as Partial<LoginDomain>);
    await nextTick();
    expect(unmarked(host, ["Acme", "x", "Elpis"])).toEqual([]);
    const proof = mountLogin({ proofUsername: "ana" } as Partial<LoginDomain>);
    await nextTick();
    expect(unmarked(proof, ["ana", "Elpis"])).toEqual([]);
  });

  it("forced password change card", async () => {
    const host = mountLogin({ mustChangePassword: true });
    await nextTick();
    expect(unmarked(host, [])).toEqual([]);
  });

  it("app chrome: restart banner, toast and typed confirmation", async () => {
    const toast = { id: 1, message: "Saved", type: "info", actionLabel: "Undo", onAction() {} };
    const host = monter(AppChrome, [
      [
        CHROME_KEY as InjectionKey<object>,
        etat({
          systemAlert: "restart",
          announcerText: "",
          announcerAssertive: false,
          toasts: [toast],
          modalState: {
            isOpen: true,
            type: "confirm",
            title: "Title",
            message: "",
            requireText: "DELETE",
            inputValue: "",
            cancelLabel: "No",
            confirmLabel: "Yes",
          },
        }),
      ],
    ]);
    await nextTick();
    expect(unmarked(host, ["restart", "Saved", "Undo", "Title", "DELETE", "No", "Yes"])).toEqual([]);
  });

  it("page menu: a file, a folder, the explorer background and a selection", async () => {
    for (const [type, selected] of [
      ["file", 1],
      ["folder", 1],
      ["explorer-bg", 0],
      ["file", 3],
    ] as const) {
      const contextMenu = { isOpen: true, type, item: { id: 1, path: "a" }, x: 0, y: 0 };
      const host = monter(PageMenu, [
        [MENU_KEY as InjectionKey<object>, etat({ contextMenu, explorerMultiCount: () => selected })],
        [HEADER_DOMAIN_KEY as InjectionKey<object>, {}],
      ]);
      await nextTick();
      expect(host.querySelectorAll('[role="menuitem"]').length).toBeGreaterThan(2);
      expect(unmarked(host, ["F2"])).toEqual([]);
      demonter();
    }
  });

  it("shared buttons", async () => {
    const mic = monter(MicButton, [], { props: { state: "stopped", busy: false } });
    await nextTick();
    expect(unmarked(mic, [])).toEqual([]);
    demonter();
    const assistant = monter(AssistantButton, [], {});
    await nextTick();
    expect(unmarked(assistant, [])).toEqual([]);
    demonter();
    const cropper = monter(ImageCropper, [], { props: { file: new Blob(["x"]), heading: "Crop" } });
    await nextTick();
    expect(unmarked(document.body, ["Crop"])).toEqual([]);
    expect(cropper).toBeTruthy();
  });
});

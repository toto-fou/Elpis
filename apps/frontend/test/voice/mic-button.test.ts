// SPDX-License-Identifier: MIT
/** apps/frontend/test/voice/mic-button.test.ts — dictation button: look and ARIA state follow the microphone states of `MicState`. */
import { createApp, h } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import MicButton from "../../src/components/voice/MicButton.vue";
import type { MicState } from "../../src/features/voice/mic";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

function mount(state: MicState): HTMLButtonElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp({ render: () => h(MicButton, { state, busy: false }) });
  app.mount(host);
  return host.querySelector("button") as HTMLButtonElement;
}

describe("MicButton", () => {
  it("stopped: not pressed, offers to start, no level meter", () => {
    const b = mount("stopped");
    expect(b.getAttribute("aria-pressed")).toBe("false");
    expect(b.getAttribute("aria-label")).toBe("Activer la dictée");
    expect(b.querySelector("#voice-vu")).toBeNull();
    expect(b.querySelector(".ph-microphone")).not.toBeNull();
  });

  it("listening and speaking: pressed, offers to stop, level meter shown", () => {
    for (const state of ["listening", "speaking"] as const) {
      const b = mount(state);
      expect(b.getAttribute("aria-pressed")).toBe("true");
      expect(b.getAttribute("aria-label")).toBe("Arrêter la dictée");
      expect(b.querySelector("#voice-vu")).not.toBeNull();
      app?.unmount();
    }
  });

  it("suspended: crossed-out microphone; starting and calibrating: pulsing dot", () => {
    expect(mount("suspended").querySelector(".ph-microphone-slash")).not.toBeNull();
    app?.unmount();
    for (const state of ["starting", "calibrating"] as const) {
      expect(mount(state).querySelector(".animate-pulse")).not.toBeNull();
      app?.unmount();
    }
  });
});

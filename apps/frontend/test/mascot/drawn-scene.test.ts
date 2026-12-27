// SPDX-License-Identifier: MIT
/** apps/frontend/test/mascot/drawn-scene.test.ts — scene of the mascot drawn in SVG: arrival, events that end once, states that hold, still image, clean removal; every state asked for exists in the drawing and in the sheet. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, nextTick, ref } from "vue";

import { createMascot } from "../../src/features/mascot/mascot";
import type { MascotSettings } from "../../src/features/mascot/mascot";
import { showDrawn } from "../../src/features/mascot/drawn";

const ASSETS = join(import.meta.dirname, "../../assets/mascotte");
let host: HTMLElement;
const states = () => [...host.children].map((e) => (e as HTMLElement).dataset.etat);

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement("div");
});
afterEach(() => void vi.useRealTimers());

function open(o: Partial<Parameters<typeof showDrawn>[1]> = {}) {
  const onDone = vi.fn();
  const scene = showDrawn(host, {
    character: "olivia",
    scenario: "salut",
    animated: true,
    intro: true,
    onDone,
    ...o,
  });
  return { scene, onDone };
}

describe("drawn mascot", () => {
  it("hops in, greets, then says once that the greeting is over", () => {
    const { scene, onDone } = open();
    scene.play("salut");
    expect(states(), "the greeting asked for again does not cut the arrival").toEqual(["elan"]);
    vi.advanceTimersByTime(2000);
    expect(states()).toEqual(["salut"]);
    vi.advanceTimersByTime(20_000);
    expect(onDone.mock.calls).toEqual([["salut"]]);
  });

  it("a state asked for during the arrival or an event replaces it, without an end announced", () => {
    const { scene, onDone } = open();
    scene.play("chantier");
    vi.advanceTimersByTime(20_000);
    expect(states()).toEqual(["chantier"]);
    expect(scene.scenario).toBe("chantier");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("still image: one drawing without a state, whatever is played", () => {
    const { scene } = open({ animated: false });
    scene.play("sieste");
    vi.advanceTimersByTime(20_000);
    expect(states()).toEqual([undefined]);
  });

  it("removed: nothing left, no late event", () => {
    const { scene, onDone } = open();
    scene.destroy();
    vi.advanceTimersByTime(20_000);
    expect(host.children).toHaveLength(0);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("the skin brings her: the settings that finish loading do not cut her arrival", async () => {
    const settings = ref<MascotSettings>({});
    const app = createApp({
      setup() {
        const m = createMascot(
          { settings, messages: ref([]), isStreaming: ref(false), currentView: ref("chat") },
          { currentSkin: ref({ mascot: "olivia" }), welcomeConfig: ref(null) },
        );
        m.homeHost.value = host;
        return () => null;
      },
    });
    app.mount(document.createElement("div"));
    await nextTick();
    expect(states(), "the account may have turned her off").toEqual([]);
    settings.value = { mascottes_on: true };
    await nextTick();
    settings.value = { mascottes_on: true, welcome_mascot_anime: true };
    await nextTick();
    expect(states()).toEqual(["elan"]);
    vi.advanceTimersByTime(2000);
    expect(states()).toEqual(["salut"]);
    app.unmount();
    expect(host.children).toHaveLength(0);
  });

  it("every state of the sheet exists in the drawing", () => {
    const css = readFileSync(join(ASSETS, "socle-mascottes.css"), "utf8");
    const svg = readFileSync(join(ASSETS, "olivia/olivia.svg"), "utf8");
    const asked = [...css.matchAll(/olivia\.svg#([a-z]+)/g)].map((m) => m[1]);
    expect(new Set(asked).size).toBe(9);
    expect(css, "reduced motion").toMatch(
      /prefers-reduced-motion: reduce\) \{\s*\.socle-mascotte\[data-perso="olivia"\][^{]*\{[^}]*#still/,
    );
    for (const id of asked) expect(svg).toContain(`<g id="${id}">`);
  });
});

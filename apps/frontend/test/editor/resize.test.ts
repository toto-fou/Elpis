// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/resize.test.ts — glissements de l'éditeur : une position par image, aucune mise en page synchrone pendant le geste, mise en page et ajustement au relâchement. */
import { effectScope, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createEditorState } from "../../src/features/editor/state";
import { perFrame, setupEditorResize } from "../../src/features/editor/resize";
import { setupEditorSplit } from "../../src/features/editor/split-view";

let images: Array<() => void> = [];
beforeEach(() => {
  images = [];
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => images.push(f));
  vi.stubGlobal("cancelAnimationFrame", (n: number) => {
    images[n - 1] = () => undefined;
  });
});
afterEach(() => {
  document.dispatchEvent(new MouseEvent("mouseup"));
  vi.unstubAllGlobals();
});

const image = (): void => {
  const file = images;
  images = [];
  for (const f of file) f();
};

function world() {
  const terminalHeight = ref(200);
  const explorerWidth = ref(240);
  const layout = vi.fn();
  const fit = vi.fn();
  const r = setupEditorResize(
    {
      terminalHeight,
      explorerWidth,
      settings: ref({ editor_ratio: 50 }) as never,
      monacoRef: { instance: { layout } },
    },
    { fitAddon: () => ({ fit }) },
  );
  return { r, terminalHeight, explorerWidth, layout, fit };
}

const move = (axis: "clientX" | "clientY", values: number[]): void => {
  for (const v of values) document.dispatchEvent(new MouseEvent("mousemove", { [axis]: v }));
};

describe("parImage", () => {
  it("garde la dernière position de l'image et l'applique une seule fois", () => {
    const seen: number[] = [];
    const p = perFrame((x) => seen.push(x));
    p.push(1);
    p.push(2);
    p.push(3);
    expect(seen).toEqual([]);
    image();
    expect(seen).toEqual([3]);
    image();
    expect(seen).toEqual([3]);
  });

  it("vider applique tout de suite la position en attente, sans la rejouer à l'image suivante", () => {
    const seen: number[] = [];
    const p = perFrame((x) => seen.push(x));
    p.push(5);
    p.flush();
    image();
    p.flush();
    expect(seen).toEqual([5]);
  });
});

describe("glissements de l'éditeur", () => {
  it("terminal : hauteur posée à l'image, ni mise en page ni ajustement pendant le geste, une fois chacun au relâchement", () => {
    const m = world();
    m.r.terminalResizeStart(new MouseEvent("mousedown", { clientY: 500 }));
    move("clientY", [490, 480, 470, 460]);
    expect(m.terminalHeight.value).toBe(200);
    expect(m.layout).not.toHaveBeenCalled();
    expect(m.fit).not.toHaveBeenCalled();
    image();
    expect(m.terminalHeight.value).toBe(240);
    move("clientY", [455]);
    document.dispatchEvent(new MouseEvent("mouseup"));
    expect(m.terminalHeight.value).toBe(245);
    expect(m.layout).toHaveBeenCalledTimes(1);
    expect(m.fit).toHaveBeenCalledTimes(1);
  });

  it("terminal : hauteur bornée entre 120 et 600 px", () => {
    const m = world();
    m.r.terminalResizeStart(new MouseEvent("mousedown", { clientY: 500 }));
    move("clientY", [-900]);
    image();
    expect(m.terminalHeight.value).toBe(600);
    move("clientY", [900]);
    image();
    expect(m.terminalHeight.value).toBe(120);
  });

  it("explorateur : largeur posée à l'image, mise en page au relâchement seulement", () => {
    const m = world();
    m.r.explorerResizeStart(new MouseEvent("mousedown", { clientX: 300 }));
    move("clientX", [310, 330, 360]);
    expect(m.explorerWidth.value).toBe(240);
    image();
    expect(m.explorerWidth.value).toBe(300);
    expect(m.layout).not.toHaveBeenCalled();
    document.dispatchEvent(new MouseEvent("mouseup"));
    expect(m.layout).toHaveBeenCalledTimes(1);
  });
});

describe("diviseur de la vue scindée", () => {
  function split() {
    const e = createEditorState();
    const force = vi.fn();
    const l = { robustLayout: force };
    const scope = effectScope();
    const v = scope.run(() =>
      setupEditorSplit(e, { models: {}, vis: {} } as never, l as never, {} as never),
    )!;
    const row = document.createElement("div");
    row.getBoundingClientRect = () => ({ left: 100, width: 1000 }) as DOMRect;
    const divider = document.createElement("div");
    row.appendChild(divider);
    const start = (x: number): void => {
      const ev = new MouseEvent("mousedown", { clientX: x });
      Object.defineProperty(ev, "currentTarget", { value: divider });
      v.splitResizeStart(ev);
    };
    return { e, force, start, scope };
  }

  it("une part posée par image, bornée à 15-85 %, sans mise en page dans le geste ni au relâchement", () => {
    const m = split();
    m.start(600);
    move("clientX", [700, 750, 800]);
    expect(m.e.splitRatio.value).toBe(50);
    image();
    expect(m.e.splitRatio.value).toBe(70);
    move("clientX", [0]);
    image();
    expect(m.e.splitRatio.value).toBe(15);
    move("clientX", [400]);
    document.dispatchEvent(new MouseEvent("mouseup"));
    expect(m.e.splitRatio.value).toBe(30);
    expect(m.force).not.toHaveBeenCalled();
    m.scope.stop();
  });

  it("relâchement manqué (fenêtre quittée) : le geste s'arrête, la souris ne déplace plus rien", () => {
    const m = split();
    m.start(600);
    move("clientX", [900]);
    window.dispatchEvent(new Event("blur"));
    expect(m.e.splitRatio.value).toBe(80);
    move("clientX", [300]);
    image();
    expect(m.e.splitRatio.value).toBe(80);
    m.scope.stop();
  });
});

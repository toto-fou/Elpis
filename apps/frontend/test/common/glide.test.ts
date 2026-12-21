// SPDX-License-Identifier: MIT
/** apps/frontend/test/common/glide.test.ts — glide of the panels: the page takes its final layout once, the panel and the blocks it moves aside go to their place by `translate` alone, at one pace; a panel that leaves is out of the flow, a gesture turned back starts from where things are seen, a rail uncovers its content; nothing is left behind. */
/* eslint-disable vue/one-component-per-file -- mounting hosts of the tested mechanism */
import {
  createApp,
  defineComponent,
  effectScope,
  h,
  nextTick,
  reactive,
  Transition,
  vShow,
  withDirectives,
} from "vue";
import type { App, EffectScope } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { followSlidePanels, slideEnd } from "../../src/features/common/glide";
import { useSlidePanel } from "../../src/features/common/slide-panel";

interface Played {
  el: HTMLElement;
  frames: Keyframe[];
  options: KeyframeAnimationOptions;
  live: boolean;
  /** Ends the animation, as the browser does. */
  end(): Promise<void>;
}
let played: Played[] = [];
let app: App | null = null;
let scope: EffectScope;
const state = reactive({ open: false });
const PAGE = 1000;
const PANEL = 300;
/** Offset added to what the browser would show: an animation caught halfway. */
let shown = new Map<Element, number>();

function animate(this: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions): Animation {
  const listeners: (() => void)[] = [];
  let done = (): void => {};
  let fail = (_: Error): void => {};
  const finished = new Promise<void>((ok, no) => ((done = ok), (fail = no)));
  // Handled here: most cancelled animations have nobody waiting for them.
  void Promise.allSettled([finished]);
  const p: Played = {
    el: this,
    frames,
    options,
    live: true,
    async end() {
      listeners.forEach((f) => f());
      done();
      await nextTick();
      await nextTick();
    },
  };
  played.push(p);
  return {
    finished,
    cancel() {
      p.live = false;
      fail(new Error("cancelled"));
    },
    addEventListener: (_: string, f: () => void) => listeners.push(f),
  } as unknown as Animation;
}

beforeEach(() => {
  played = [];
  shown = new Map();
  scope = effectScope();
  HTMLElement.prototype.checkVisibility = function (this: HTMLElement): boolean {
    return !this.closest('[style*="display: none"]');
  };
  HTMLElement.prototype.animate = animate as unknown as HTMLElement["animate"];
});
afterEach(() => {
  scope.stop();
  app?.unmount();
  app = null;
  state.open = false;
  document.body.innerHTML = "";
  Reflect.deleteProperty(HTMLElement.prototype, "animate");
  vi.unstubAllGlobals();
});

/** happy-dom computes no margin nor padding: a browser says 0px. */
const flat = (el: HTMLElement): void => void Object.assign(el.style, { margin: "0px", padding: "0px" });

/** Gives an element the box the browser would give it, plus the offset of an animation caught halfway. */
function box(el: Element, read: () => [left: number, width: number]): void {
  el.getBoundingClientRect = () => {
    const [left, width] = read();
    return { left: left + (shown.get(el) ?? 0), width } as DOMRect;
  };
}

/** A page of 1,000 px: chat, then a panel of 300 px on the right that takes its place in the layout. */
function page() {
  const Panel = defineComponent({
    setup() {
      const { hooks } = useSlidePanel(() => state.open);
      return () => [
        h("i", { "data-volet-bord": "" }),
        h(Transition, { name: "volet", persisted: true, ...hooks }, () => [
          withDirectives(h("div", { class: "elpis-slide-panel" }), [[vShow, state.open]]),
        ]),
      ];
    },
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp({ render: () => [h("main", [h("p", [h("b")])]), h(Panel)] });
  app.mount(host);
  const q = (s: string): HTMLElement => host.querySelector(s) as HTMLElement;
  const [main, text, bubble, panel, edge] = [q("main"), q("p"), q("b"), q(".elpis-slide-panel"), q("i")];
  flat(text);
  const inFlow = (): boolean => panel.style.display !== "none" && !("voletSortie" in panel.dataset);
  const chat = (): number => PAGE - (inFlow() ? PANEL : 0);
  box(main, () => [0, chat()]);
  // Column of 60 % in the middle; the bubble on its right edge.
  box(text, () => [chat() * 0.2, chat() * 0.6]);
  box(bubble, () => [chat() * 0.8 - 100, 100]);
  box(panel, () => (inFlow() ? [PAGE - PANEL, PANEL] : "voletSortie" in panel.dataset ? [0, PANEL] : [0, 0]));
  return { main, text, bubble, panel, edge };
}
const press = async (open: boolean): Promise<void> => {
  state.open = open;
  await vi.waitFor(() => expect(played.some((p) => p.live)).toBe(true));
};
const of = (el: HTMLElement): Played | undefined => played.findLast((p) => p.el === el);
const way = (el: HTMLElement): unknown[] | undefined => of(el)?.frames.map((f) => f["translate"]);

describe("panel on the right", () => {
  it("opens from its right edge, its splitter with it, by translate alone; nothing is left once there", async () => {
    const { panel, edge } = page();
    await press(true);
    expect(way(panel)).toEqual(["300px", "0px"]);
    expect(way(edge)).toEqual(["300px", "0px"]);
    expect(of(panel)?.options).toMatchObject({ duration: 260, fill: "none" });
    expect(Object.keys(of(panel)?.frames[0] ?? {})).toEqual(["translate"]);
    // Whole, not faded in: a transition of its opacity would take the slide off the compositor.
    expect(panel.style.opacity).toBe("1");
    for (const p of [...played]) await p.end();
    expect(played.filter((p) => p.live)).toEqual([]);
    expect(panel.getAttribute("style") ?? "").toBe("");
  });

  it("closes out of the flow, at its size, then is hidden once gone", async () => {
    const { panel } = page();
    await press(true);
    await of(panel)?.end();
    await press(false);
    await vi.waitFor(() => expect(of(panel)?.options.fill).toBe("forwards"));
    expect(panel.dataset["voletSortie"]).toBe("");
    expect(panel.style.opacity).toBe("1");
    expect(panel.style.getPropertyValue("--volet-largeur")).toBe("300px");
    // Laid out on the left edge once out of the flow: it starts where it was, 700 px further, and ends past its slot.
    expect(way(panel)).toEqual(["700px", "1000px"]);
    expect(of(panel)?.options.duration).toBe(200);
    expect(panel.style.display).toBe("");
    await of(panel)?.end();
    await vi.waitFor(() => expect(panel.style.display).toBe("none"));
    expect(panel.dataset["voletSortie"]).toBeUndefined();
    expect(panel.getAttribute("style")).toBe("display: none;");
  });

  it("closed halfway through its opening: starts again from where it is seen", async () => {
    const { panel } = page();
    await press(true);
    shown.set(panel, 120);
    state.open = false;
    await nextTick();
    shown.clear();
    await vi.waitFor(() => expect(of(panel)?.options.fill).toBe("forwards"));
    expect(way(panel)).toEqual(["820px", "1000px"]);
  });

  it("reduced motion: nothing glides", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce") }));
    const { panel } = page();
    state.open = true;
    await nextTick();
    await nextTick();
    expect(played).toEqual([]);
    expect(panel.style.display).toBe("");
  });

  it("a wide panel glides longer, up to one and a half times", async () => {
    const durations: unknown[] = [];
    for (const width of [280, 550, 660, 830, 1400]) {
      const { panel } = page();
      box(panel, () => (panel.style.display === "none" ? [0, 0] : [2000 - width, width]));
      await press(true);
      durations.push(of(panel)?.options.duration);
      app?.unmount();
      state.open = false;
      await nextTick();
      played = [];
    }
    expect(durations).toEqual([260, 260, 312, 390, 390]);
  });
});

describe("blocks moved aside", () => {
  it("glide from where they were, at the pace of the panel: left edge, centre or right edge kept in line", async () => {
    const { main, text, panel } = page();
    const bar = document.createElement("div");
    document.body.appendChild(bar);
    box(bar, () => (panel.style.display === "none" ? [200, 600] : [140, 420]));
    scope.run(() => {
      followSlidePanels({ block: () => text, anchor: () => "left" });
      followSlidePanels({ block: () => bar, anchor: () => "center", resized: true });
      followSlidePanels({ block: () => main, anchor: () => "center", pseudo: "::before" });
    });
    await press(true);
    // Column from 200 to 140: 60 px to make up for. The bar too, plus its width.
    expect(way(text)).toEqual(["60px", "0px"]);
    expect(of(text)?.options.duration).toBe(260);
    // Two animations: with its width, the move would leave the compositor.
    expect(played.filter((p) => p.el === bar).map((p) => p.frames)).toEqual([
      [{ translate: "150px" }, { translate: "0px" }],
      [
        { width: "600px", maxWidth: "none", flexShrink: 0 },
        { width: "420px", maxWidth: "none", flexShrink: 0 },
      ],
    ]);
    expect(way(main)).toEqual(["150px", "0px"]);
    expect(of(main)?.options.pseudoElement).toBe("::before");
  });

  it("a block inside another one makes up for the rest only, and its container leaves it room", async () => {
    const { text, bubble } = page();
    scope.run(() => {
      followSlidePanels({ block: () => text, anchor: () => "left" });
      followSlidePanels({ block: () => bubble, anchor: () => "right" });
    });
    await press(true);
    // Right edge from 800 to 560: 240 px, 60 of them already made up for by the column.
    expect(way(bubble)).toEqual(["180px", "0px"]);
    expect([text.style.marginRight, text.style.paddingRight]).toEqual(["-180px", "180px"]);
    await of(text)?.end();
    expect([text.style.marginRight, text.style.paddingRight]).toEqual(["0px", "0px"]);
  });

  it("a block that does not move, or is no longer followed, is left alone", async () => {
    const { text, bubble } = page();
    box(text, () => [10, 100]);
    followSlidePanels({ block: () => text, anchor: () => "left" });
    const gone = effectScope();
    gone.run(() => followSlidePanels({ block: () => bubble, anchor: () => "right" }));
    gone.stop();
    await press(true);
    expect([of(text), of(bubble)]).toEqual([undefined, undefined]);
  });

  it("the reading place is read at the gesture, put back once the page has its final layout", async () => {
    const { text, panel } = page();
    const steps: string[] = [];
    scope.run(() =>
      followSlidePanels({
        block: () => text,
        anchor: () => "left",
        hold: () => {
          steps.push(`read, panel ${panel.style.display || "shown"}`);
          return () => steps.push(`put back, panel ${panel.style.display || "shown"}`);
        },
      }),
    );
    await press(true);
    expect(steps).toEqual(["read, panel none", "put back, panel shown"]);
  });
});

describe("rail on the left", () => {
  function railPage() {
    const Rail = defineComponent({
      setup() {
        const folded = (): Element | null => document.querySelector("nav");
        const { wide, expanded, hooks } = useSlidePanel(() => state.open, folded);
        return () =>
          h(
            "aside",
            {
              class: "elpis-slide-panel",
              "data-volet-rail": "",
              style: { width: wide.value ? "260px" : "48px" },
            },
            [
              withDirectives(h("nav"), [[vShow, !expanded.value]]),
              h(Transition, { name: "volet", persisted: true, ...hooks }, () => [
                withDirectives(h("section"), [[vShow, state.open]]),
              ]),
            ],
          );
      },
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    app = createApp({ render: () => [h(Rail), h("main")] });
    app.mount(host);
    const q = (s: string): HTMLElement => host.querySelector(s) as HTMLElement;
    const [rail, content, main] = [q("aside"), q("section"), q("main")];
    const width = (): number =>
      parseFloat(
        rail.hasAttribute("data-volet-deplie")
          ? rail.style.getPropertyValue("--volet-largeur")
          : rail.style.width,
      );
    flat(main);
    box(rail, () => [0, width()]);
    Object.defineProperty(content, "offsetWidth", { get: () => 260 });
    return { rail, content, main };
  }

  it("unfolds at its full width, its content still, the page already in place under it", async () => {
    const { rail, content, main } = railPage();
    await press(true);
    expect(way(rail)).toEqual(["-212px", "0px"]);
    expect(way(content)).toEqual(["212px", "0px"]);
    expect([main.style.marginLeft, main.style.paddingLeft]).toEqual(["-212px", "212px"]);
    await of(rail)?.end();
    expect([main.style.marginLeft, main.style.paddingLeft]).toEqual(["0px", "0px"]);
    expect([...rail.attributes].map((a) => a.name)).not.toContain("data-volet-deplie");
  });

  it("folds above the page, back to the width of its style; turned back halfway, it keeps the last one asked for", async () => {
    const { rail } = railPage();
    await press(true);
    await of(rail)?.end();
    await press(false);
    await vi.waitFor(() => expect(way(rail)).toEqual(["0px", "-212px"]));
    expect([
      rail.style.getPropertyValue("--volet-largeur"),
      rail.style.getPropertyValue("--volet-marge"),
    ]).toEqual(["260px", "-212px"]);
    shown.set(rail, -100);
    state.open = true;
    await nextTick();
    shown.clear();
    await vi.waitFor(() => expect(way(rail)).toEqual(["-100px", "0px"]));
    await of(rail)?.end();
    expect(rail.style.width).toBe("260px");
    expect(rail.hasAttribute("data-volet-deplie")).toBe(false);
  });
});

describe("slideEnd", () => {
  it("waits for the panel, even asked for in the very gesture; at once without a slide", async () => {
    const { panel } = page();
    const steps: string[] = [];
    await slideEnd(panel).then(() => steps.push("still"));
    state.open = true;
    void slideEnd(panel).then(() => steps.push("arrived"));
    await vi.waitFor(() => expect(of(panel)).toBeDefined());
    expect(steps).toEqual(["still"]);
    await of(panel)?.end();
    await vi.waitFor(() => expect(steps).toEqual(["still", "arrived"]));
  });

  it("does not wait for ever: a hidden tab plays no animation", async () => {
    const { panel } = page();
    await press(true);
    vi.useFakeTimers();
    const arrived = vi.fn();
    void slideEnd(panel).then(arrived);
    await vi.advanceTimersByTimeAsync(300);
    expect(arrived).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(400);
    expect(arrived).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

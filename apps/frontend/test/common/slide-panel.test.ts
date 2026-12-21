// SPDX-License-Identifier: MIT
/** apps/frontend/test/common/slide-panel.test.ts — state of a sliding panel or rail: width that follows the gesture (set after the exit under reduced motion), content kept until it has left (openings and closings in a row included), exit that ends with the glide or with the transition, focus passed to the panel when its trigger disappears, given back to the trigger or to the rail on closing. */
/* eslint-disable vue/one-component-per-file -- mounting hosts of the tested composable */
import { createApp, h, nextTick, reactive, Transition, vShow, withDirectives } from "vue";
import type { App } from "vue";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { useSlidePanel } from "../../src/features/common/slide-panel";
import type { SlidePanelHooks } from "../../src/features/common/slide-panel";

let app: App | null = null;
const state = reactive({ open: false });

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  state.open = false;
  vi.unstubAllGlobals();
});

// happy-dom computes no display: an element is visible when none of its ancestors is display:none.
beforeAll(() => {
  HTMLElement.prototype.checkVisibility = function (this: HTMLElement): boolean {
    return !this.closest('[style*="display: none"]');
  };
});

const div = (): HTMLDivElement => document.createElement("div");

function button(text: string, parent: HTMLElement = document.body): HTMLButtonElement {
  const b = document.createElement("button");
  b.textContent = text;
  parent.appendChild(b);
  return b;
}

interface Mounted {
  expanded: { value: boolean };
  wide: { value: boolean };
  c: SlidePanelHooks;
}
/** Mounts the composable in a component; `folded` is the part shown when the panel is folded. */
async function mount(folded?: HTMLElement): Promise<Mounted> {
  let out: Mounted | null = null;
  app = createApp({
    setup() {
      const { expanded, wide, hooks } = useSlidePanel(
        () => state.open,
        () => folded,
      );
      out = { expanded, wide, c: hooks };
      return () => null;
    },
  });
  app.mount(div());
  await nextTick();
  if (!out) throw new Error("composable not mounted");
  return out;
}

describe("useSlidePanel: state", () => {
  it("expanded as soon as it opens, folded only once the content has left; the width follows the gesture", async () => {
    const { expanded, wide, c } = await mount();
    state.open = true;
    expect([expanded.value, wide.value]).toEqual([true, true]);
    c.onBeforeEnter(div());
    state.open = false;
    c.onBeforeLeave(div());
    await nextTick();
    expect([expanded.value, wide.value]).toEqual([true, false]);
    c.onAfterLeave();
    expect([expanded.value, wide.value]).toEqual([false, false]);
  });

  it("opened again during the exit: stays expanded; an exit that ends on an open panel folds nothing", async () => {
    const { expanded, c } = await mount();
    state.open = true;
    c.onBeforeEnter(div());
    state.open = false;
    c.onBeforeLeave(div());
    state.open = true;
    c.onAfterLeave();
    c.onBeforeEnter(div());
    expect(expanded.value).toBe(true);
    state.open = false;
    expect(expanded.value).toBe(true);
  });

  it("opened then closed before any render (content never shown): folded at once", async () => {
    const { expanded } = await mount();
    state.open = true;
    expect(expanded.value).toBe(true);
    state.open = false;
    expect(expanded.value).toBe(false);
  });

  it("reduced motion: the width folds only after the content has left", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce") }));
    const { expanded, wide, c } = await mount();
    state.open = true;
    c.onBeforeEnter(div());
    state.open = false;
    expect([expanded.value, wide.value]).toEqual([true, true]);
    c.onAfterLeave();
    expect([expanded.value, wide.value]).toEqual([false, false]);
  });

  it("content of a rail that does not glide: its children marked for the transition, its exit ends with it", async () => {
    const { c } = await mount();
    const content = div();
    content.append(document.createElement("header"), document.createElement("main"));
    content.animate = vi.fn() as unknown as HTMLElement["animate"];
    const done = vi.fn();
    c.onBeforeEnter(content);
    // Direct children marked for the transition rules: a `> *` rule would restyle the whole content.
    expect([...content.children].map((x) => x.className)).toEqual(["volet-contenu", "volet-contenu"]);
    c.onEnter(content);
    c.onBeforeLeave(content);
    c.onLeave(content, done);
    expect(content.animate).not.toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
    await expect.poll(() => done.mock.calls.length).toBe(1);
  });
});

describe("useSlidePanel: focus", () => {
  it("panel on the right: the trigger keeps the focus on opening and gets it back when closed from the panel", async () => {
    const trigger = button("MCP");
    const content = div();
    const close = button("Close", content);
    document.body.appendChild(content);
    const { c } = await mount();
    trigger.focus();
    state.open = true;
    c.onBeforeEnter(content);
    c.onEnter(content);
    expect(document.activeElement).toBe(trigger);
    close.focus();
    state.open = false;
    c.onBeforeLeave(content);
    expect(document.activeElement).toBe(trigger);
  });

  it("closed by a toggle outside the panel: the focus stays where it is", async () => {
    const trigger = button("MCP");
    const content = div();
    button("Close", content);
    document.body.appendChild(content);
    const { c } = await mount();
    trigger.focus();
    state.open = true;
    c.onBeforeEnter(div());
    state.open = false;
    c.onBeforeLeave(content);
    c.onAfterLeave();
    await nextTick();
    expect(document.activeElement).toBe(trigger);
  });

  it("rail: the trigger hidden on opening passes the focus to the panel, which gives it back after its exit", async () => {
    const rail = div();
    const unfold = button("Unfold", rail);
    const content = div();
    const fold = button("Fold", content);
    document.body.append(rail, content);
    const { c } = await mount(rail);
    unfold.focus();
    state.open = true;
    rail.style.display = "none";
    c.onBeforeEnter(content);
    c.onEnter(content);
    expect(document.activeElement).toBe(fold);
    state.open = false;
    c.onBeforeLeave(content);
    expect(document.activeElement).toBe(fold);
    content.style.display = "none";
    rail.style.display = "";
    c.onAfterLeave();
    await nextTick();
    expect(document.activeElement).toBe(unfold);
  });

  it("rail open at load: on closing, the focus goes to the first button of the rail", async () => {
    state.open = true;
    const rail = div();
    rail.style.display = "none";
    const unfold = button("Unfold", rail);
    const content = div();
    const fold = button("Fold", content);
    document.body.append(rail, content);
    const { c } = await mount(rail);
    fold.focus();
    state.open = false;
    c.onBeforeLeave(content);
    content.style.display = "none";
    rail.style.display = "";
    c.onAfterLeave();
    await nextTick();
    expect(document.activeElement).toBe(unfold);
  });
});

describe('useSlidePanel in <Transition name="volet"> (v-show)', () => {
  it("the width follows the end of the exit set by the transition", async () => {
    app = createApp({
      setup() {
        const v = useSlidePanel(() => state.open);
        return () =>
          h("aside", { style: { width: v.expanded.value ? "260px" : "48px" } }, [
            h(Transition, { name: "volet", persisted: true, ...v.hooks }, () => [
              withDirectives(h("div", { class: "content" }, "history"), [[vShow, state.open]]),
            ]),
          ]);
      },
    });
    const host = div();
    document.body.appendChild(host);
    app.mount(host);
    const aside = (): HTMLElement => host.querySelector("aside") as HTMLElement;
    state.open = true;
    await nextTick();
    expect(aside().style.width).toBe("260px");
    state.open = false;
    await nextTick();
    expect(aside().style.width).toBe("260px");
    await expect.poll(() => aside().style.width, { timeout: 2000 }).toBe("48px");
    expect((host.querySelector(".content") as HTMLElement).style.display).toBe("none");
  });
});

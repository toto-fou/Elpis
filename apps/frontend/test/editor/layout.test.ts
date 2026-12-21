// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/layout.test.ts — Monaco layout: one immediate layout (no deferred pass nor frame loop, the size observer follows what changes later), none by a timer when the panel opens. */
import { effectScope, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createEditorState } from "../../src/features/editor/state";
import { setupEditorLayout } from "../../src/features/editor/layout";

let images = 0;
beforeEach(() => {
  vi.useFakeTimers();
  images = 0;
  vi.stubGlobal("requestAnimationFrame", () => ++images);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function world() {
  const e = createEditorState();
  const layout = { instance: vi.fn(), diff: vi.fn(), instance2: vi.fn() };
  e.monacoRef.instance = { layout: layout.instance } as never;
  e.monacoRef.diff = { layout: layout.diff } as never;
  e.monacoRef.instance2 = { layout: layout.instance2 } as never;
  const scope = effectScope();
  const page = scope.run(() =>
    setupEditorLayout(e, () => ref(true), {
      saveViewState: vi.fn(),
      restoreViewState: () => true,
      modelOk: () => true,
      model: () => undefined,
      prepareContainer: () => Promise.resolve(),
      monacoConsumesEscape: () => false,
    }),
  )!;
  const total = (): number =>
    layout.instance.mock.calls.length + layout.diff.mock.calls.length + layout.instance2.mock.calls.length;
  return { e, page, layout, total, scope };
}

describe("Monaco layout", () => {
  it("robustLayout: main and diff editors at once, right pane in split view, nothing after", () => {
    const m = world();
    m.page.robustLayout();
    expect([m.layout.instance, m.layout.diff, m.layout.instance2].map((f) => f.mock.calls.length)).toEqual([
      1, 1, 0,
    ]);
    m.e.splitView.value = true;
    m.page.robustLayout();
    expect(m.layout.instance2).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2000);
    expect(m.total()).toBe(5);
    expect(vi.getTimerCount()).toBe(0);
    m.scope.stop();
  });

  it("full screen: in and out without a frame loop; the way out lays out once after the render", async () => {
    const m = world();
    m.page.toggleEditorFullscreen();
    expect(m.e.editorFullscreen.value).toBe(true);
    expect(images).toBe(0);
    expect(m.total()).toBe(0);
    m.page.toggleEditorFullscreen();
    await nextTick();
    expect(m.layout.instance).toHaveBeenCalledTimes(1);
    m.page.toggleEditorFullscreen();
    m.page.exitEditorFullscreen();
    await nextTick();
    expect(m.layout.instance).toHaveBeenCalledTimes(2);
    expect(images).toBe(0);
    m.page.disposeLayout();
    m.scope.stop();
  });

  it("opening of the panel: nothing is laid out by a timer, which would take frames from its slide", async () => {
    const m = world();
    m.e.showEditor.value = true;
    await nextTick();
    vi.advanceTimersByTime(2000);
    expect(m.total()).toBe(0);
    m.page.disposeLayout();
    m.scope.stop();
  });
});

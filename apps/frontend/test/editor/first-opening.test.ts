// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/first-opening.test.ts — first opening of the editor: Monaco waits for the end of the slide, a file to read is asked for at once, a failed load is tried again, its button knows whether files wait. */
import { effectScope, ref } from "vue";
import type { EffectScope } from "vue";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { useSlidePanel } from "../../src/features/common/slide-panel";
import { setupEditor } from "../../src/features/editor/editor";
import { loadMonaco } from "../../src/features/editor/loader";
import { clientSurFetch, vider } from "../aides";

vi.mock("../../src/features/editor/loader", () => ({
  loadMonaco: vi.fn(() => Promise.reject(new Error("offline"))),
}));

let scope: EffectScope;
beforeEach(() => {
  scope = effectScope();
  localStorage.clear();
  vi.mocked(loadMonaco).mockClear();
});
afterEach(() => {
  scope.stop();
  document.body.innerHTML = "";
});

function world() {
  const settings = ref<Record<string, unknown>>({ enable_editor: true });
  const asked: string[] = [];
  const ed = scope.run(() =>
    setupEditor(
      new SessionManager(),
      { user: ref({ id: 1, username: "a" }), settings },
      {
        showToast: () => {},
        http: clientSurFetch((url) => {
          asked.push(url);
          return null;
        }),
        openConfirm: () => Promise.resolve(true),
        openPrompt: () => Promise.resolve(null),
        showSidebar: ref(true),
      },
    ),
  )!;
  return { ed, settings, asked };
}

/** The editor panel, sliding in until `arrive` is called. */
function slidingPanel(): { arrive(): void } {
  let arrive = (): void => {};
  const finished = new Promise<void>((resolve) => (arrive = resolve));
  const panel = document.createElement("div");
  panel.className = "elpis-slide-panel";
  panel.dataset["editorRoot"] = "";
  panel.getBoundingClientRect = () => ({ width: 590 }) as DOMRect;
  panel.animate = (() => ({
    finished,
    cancel() {},
    addEventListener() {},
  })) as unknown as typeof panel.animate;
  document.body.append(panel);
  scope.run(() => useSlidePanel(() => true))!.hooks.onEnter(panel);
  return { arrive };
}

it("no file to read: Monaco waits for the end of the slide", async () => {
  const { ed } = world();
  const panel = slidingPanel();
  void ed.toggleEditor();
  await vider();
  expect(loadMonaco).not.toHaveBeenCalled();
  panel.arrive();
  await vider();
  expect(loadMonaco).toHaveBeenCalledTimes(1);
});

it("closed before the end of the slide: Monaco is not started for nothing", async () => {
  const { ed } = world();
  const panel = slidingPanel();
  void ed.toggleEditor();
  await vider();
  void ed.toggleEditor();
  panel.arrive();
  await vider();
  expect(loadMonaco).not.toHaveBeenCalled();
});

it("a file to read: asked for during the slide, Monaco after it", async () => {
  const { ed, asked } = world();
  const panel = slidingPanel();
  void ed.openFile("a.py");
  await vider();
  expect(asked.filter((url) => url.includes("download"))).toEqual(["/api/sandbox/download?path=a.py"]);
  expect(loadMonaco).not.toHaveBeenCalled();
  panel.arrive();
  await vider();
  expect(loadMonaco).toHaveBeenCalledTimes(1);
});

it("files waiting in the editor: open ones, or the account's remembered ones", () => {
  const { ed, settings } = world();
  expect(ed.editorHasTabs()).toBe(false);
  localStorage.setItem("elpis.tabs.v2.1.personal", JSON.stringify({ paths: ["a.py"], active: "a.py" }));
  expect(ed.editorHasTabs()).toBe(true);
  settings.value = { enable_editor: true, editor_persist_tabs: false };
  expect(ed.editorHasTabs()).toBe(false);
  ed.openTabs.value = [{ path: "b.py", name: "b.py" }];
  expect(ed.editorHasTabs()).toBe(true);
});

it("Monaco not loaded: the next opening tries again", async () => {
  const { ed } = world();
  await ed.initMonaco();
  await ed.initMonaco();
  expect(loadMonaco).toHaveBeenCalledTimes(2);
});

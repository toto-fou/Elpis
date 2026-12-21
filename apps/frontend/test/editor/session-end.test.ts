// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/session-end.test.ts — session ended (signed out or expired) without reloading: the editors tied to the removed page are released, the next opening creates them on the new one. */
import { effectScope, ref } from "vue";
import { afterEach, expect, it, vi } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { setupEditor } from "../../src/features/editor/editor";
import { createEditors } from "../../src/features/editor/instances";
import { clientSurFetch } from "../aides";

const dispose = vi.hoisted(() => vi.fn());
vi.mock("../../src/features/editor/instances", async (original) => ({
  ...(await original<object>()),
  createEditors: vi.fn(() => ({ instance: { layout() {} }, dispose, applyPreferences() {}, relayout() {} })),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

it("signed in again after an expired session: the editor is created on the new page", async () => {
  vi.stubGlobal("monaco", {
    editor: { setTheme() {}, defineTheme() {} },
    languages: { getLanguages: () => [{ id: "robotframework" }] },
  });
  const scope = effectScope();
  const ed = scope.run(() =>
    setupEditor(
      new SessionManager(),
      { user: ref({ id: 1, username: "a" }), settings: ref({ enable_editor: true }) },
      {
        showToast: () => {},
        http: clientSurFetch(() => null),
        openConfirm: () => Promise.resolve(true),
        openPrompt: () => Promise.resolve(null),
        showSidebar: ref(true),
      },
    ),
  )!;
  const page = (): HTMLElement => {
    document.body.innerHTML = '<div id="monaco-editor"></div>';
    return document.getElementById("monaco-editor")!;
  };
  const host = (): unknown => vi.mocked(createEditors).mock.lastCall?.[1].main;
  const first = page();
  await ed.initMonaco();
  expect(host()).toBe(first);
  ed.resetOnLogout();
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(ed.monacoRef.instance).toBeNull();
  const second = page();
  await ed.initMonaco();
  expect(host()).toBe(second);
  scope.stop();
});

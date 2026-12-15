// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/deferred-theme.test.ts — editor theme: set at once when the editor is shown, at the next display when it is hidden. */
import { effectScope, nextTick, ref } from "vue";
import { afterEach, expect, it, vi } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { setupEditor } from "../../src/features/editor/editor";
import { clientSurFetch } from "../aides";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("éditeur masqué : un changement de thème attend son affichage ; affiché, il est posé aussitôt", async () => {
  const setTheme = vi.fn();
  vi.stubGlobal("monaco", { editor: { setTheme, defineTheme: vi.fn() } });
  const settings = ref<Record<string, unknown>>({ enable_editor: true, editor_dark_mode: true });
  const scope = effectScope();
  const ed = scope.run(() =>
    setupEditor(
      new SessionManager(),
      { user: ref({ id: 1, username: "a" }), settings },
      {
        showToast: () => {},
        http: clientSurFetch(() => null),
        openConfirm: () => Promise.resolve(true),
        openPrompt: () => Promise.resolve(null),
        showSidebar: ref(true),
      },
    ),
  )!;
  settings.value = { ...settings.value, editor_dark_mode: false };
  await nextTick();
  await nextTick();
  expect(setTheme).not.toHaveBeenCalled();
  ed.showEditor.value = true;
  await nextTick();
  expect(setTheme.mock.calls).toEqual([["vs"]]);
  settings.value = { ...settings.value, editor_dark_mode: true };
  await nextTick();
  await nextTick();
  expect(setTheme.mock.calls).toEqual([["vs"], ["vs-dark"]]);
  ed.showEditor.value = false;
  await nextTick();
  scope.stop();
});

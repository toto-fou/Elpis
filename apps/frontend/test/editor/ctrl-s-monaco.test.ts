// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/ctrl-s-monaco.test.ts — Ctrl+S reçu par Monaco (commande unique, après le raccourci de la fenêtre) : rien pour un fichier qui n'est pas affiché à côté en vue scindée ou qui n'est pas modifié. */
import { effectScope, nextTick, ref } from "vue";
import { afterEach, expect, it, vi } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { setupEditor } from "../../src/features/editor/editor";
import { clientSurFetch } from "../aides";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

function fakeMonaco(commandes: Array<[number, () => void]>) {
  const disposable = () => ({ dispose: () => undefined });
  const editor = () => ({
    onDidChangeCursorPosition: disposable,
    onDidChangeModelContent: disposable,
    onDidChangeCursorSelection: disposable,
    onDidChangeModel: disposable,
    onDidChangeModelOptions: disposable,
    onDidBlurEditorText: disposable,
    onDidFocusEditorText: disposable,
    onContextMenu: disposable,
    addCommand: (touches: number, fn: () => void) => commandes.push([touches, fn]),
    updateOptions: () => undefined,
    layout: () => undefined,
    setModel: () => undefined,
    getModel: () => null,
    focus: () => undefined,
    dispose: () => undefined,
  });
  return {
    editor: {
      create: editor,
      createDiffEditor: () => ({
        getModifiedEditor: editor,
        updateOptions: () => undefined,
        layout: () => undefined,
        dispose: () => undefined,
      }),
      createModel: () => ({ isDisposed: () => false, dispose: () => undefined }),
      onDidChangeMarkers: disposable,
      setTheme: () => undefined,
      defineTheme: () => undefined,
    },
    languages: {
      getLanguages: () => [{ id: "robotframework" }],
      registerDocumentFormattingEditProvider: disposable,
    },
    KeyMod: { CtrlCmd: 2048, Alt: 512 },
    KeyCode: { KeyS: 49, Backslash: 93 },
  };
}

it("vue scindée refermée, ou fichier d'à côté non modifié : la commande Monaco n'enregistre rien", async () => {
  document.body.innerHTML =
    '<div id="monaco-editor"></div><div id="monaco-diff-editor"></div><div id="monaco-editor-2"></div>';
  const commandes: Array<[number, () => void]> = [];
  vi.stubGlobal("monaco", fakeMonaco(commandes));
  const toasts: string[] = [];
  const requests: string[] = [];
  const scope = effectScope();
  const ed = scope.run(() =>
    setupEditor(
      new SessionManager(),
      { user: ref({ id: 1, username: "a" }), settings: ref({ enable_editor: true }) },
      {
        showToast: (m: string) => void toasts.push(m),
        http: clientSurFetch((url) => {
          requests.push(url);
          return null;
        }),
        openConfirm: () => Promise.resolve(true),
        openPrompt: () => Promise.resolve(null),
        showSidebar: ref(true),
      },
    ),
  )!;
  await ed.initMonaco();
  await nextTick();
  const ctrlS = commandes.filter(([touches]) => touches === (2048 | 49));
  expect(ctrlS).toHaveLength(1);
  const state = ed as unknown as Record<string, { value: unknown }> & { exitSplit(): void };
  state["activeTabPath"]!.value = "a.py";
  state["splitView"]!.value = true;
  state["splitTabPath"]!.value = "b.py";
  toasts.length = 0;
  requests.length = 0;
  // Affiché à côté mais sans modification : rien à écrire, aucun second message.
  ctrlS[0]![1]();
  await new Promise((r) => setTimeout(r, 0));
  // Vue scindée refermée : son fichier reste connu de l'éditeur, il n'est plus enregistré.
  state.exitSplit();
  await nextTick();
  expect(state["splitTabPath"]!.value).toBe("b.py");
  ctrlS[0]![1]();
  await new Promise((r) => setTimeout(r, 0));
  expect(toasts).toEqual([]);
  expect(requests).toEqual([]);
  scope.stop();
});

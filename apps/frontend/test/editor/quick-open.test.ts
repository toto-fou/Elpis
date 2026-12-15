// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/quick-open.test.ts — quick open (results, keyboard, Ctrl+P), shortcuts help (Ctrl+/ outside code), status bar problems and the editor's injected domain (components mounted with the root as provider). */
import { t } from "../../src/platform/i18n";
import { createApp, defineComponent, h, nextTick, proxyRefs, ref } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as M from "monaco-editor";

import ShortcutsHelp from "../../src/components/editor/ShortcutsHelp.vue";
import QuickOpen from "../../src/components/editor/QuickOpen.vue";
import { createKeyboard } from "../../src/app/root/keyboard";
import type { KeyboardState } from "../../src/app/root/keyboard";
import { setupEditorShortcutsHelp } from "../../src/features/editor/shortcuts-help";
import { problemsOf } from "../../src/features/editor/status-bar";
import { missingEditorKeys, provideEditorDomain } from "../../src/features/editor/domain";
import type { EditorSettings } from "../../src/features/editor/instances";
import { filesOf, rankQuickOpen, setupEditorQuickOpen } from "../../src/features/editor/quick-open";
import type { TreeNode } from "../../src/features/editor/sandbox-schemas";

const f = (path: string): TreeNode => ({ name: path.split("/").pop() ?? path, path, type: "file" });
const TREE: TreeNode[] = [
  { name: "src", path: "src", type: "folder", children: [f("src/app.py"), f("src/util.py")] },
  f("lisez.md"),
];

const releases: Array<() => void> = [];
let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  for (const l of releases.splice(0)) l();
});

describe("ouverture rapide", () => {
  it("sans saisie : récents présents d'abord ; avec saisie : nom de base favorisé", () => {
    const allFiles = filesOf(TREE);
    expect(allFiles).toEqual(["src/app.py", "src/util.py", "lisez.md"]);
    expect(rankQuickOpen("", allFiles, ["lisez.md", "disparu.py"])).toEqual([
      "lisez.md",
      "src/app.py",
      "src/util.py",
    ]);
    expect(rankQuickOpen("util", allFiles, [])).toEqual(["src/util.py"]);
    expect(rankQuickOpen("zzz", allFiles, [])).toEqual([]);
  });

  it("Ctrl+P ouvre et ferme ; flèches et Entrée ouvrent le fichier choisi", async () => {
    const opened: string[] = [];
    const settings = ref<EditorSettings>({ enable_editor: true });
    const qo = setupEditorQuickOpen(
      { settings, sandboxFiles: ref(TREE), recentFiles: ref<string[]>([]) },
      { openFile: (p) => opened.push(p) },
    );
    releases.push(qo.disposeQuickOpen);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", ctrlKey: true }));
    expect(qo.quickOpenVisible.value).toBe(true);
    qo.quickOpenKeyDown(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    qo.quickOpenKeyDown(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    qo.quickOpenKeyDown(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    expect(qo.quickOpenSelectedIdx.value).toBe(2);
    qo.quickOpenQuery.value = "app";
    await nextTick();
    expect(qo.quickOpenSelectedIdx.value).toBe(0);
    qo.quickOpenKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(opened).toEqual(["src/app.py"]);
    expect(qo.quickOpenVisible.value).toBe(false);
    settings.value = { enable_editor: false };
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", ctrlKey: true }));
    expect(qo.quickOpenVisible.value).toBe(false);
  });
});

describe("quick open on a tree not read whole", () => {
  it("adds the server's files named like the last part of the text; a whole tree asks nothing", async () => {
    vi.useFakeTimers();
    try {
      const asked: string[] = [];
      const complete = ref(false);
      const qo = setupEditorQuickOpen(
        {
          settings: ref<EditorSettings>({ enable_editor: true }),
          sandboxFiles: ref(TREE),
          recentFiles: ref<string[]>([]),
          treeComplete: complete,
        },
        {
          openFile: () => undefined,
          searchNames: (q) => {
            asked.push(q);
            return Promise.resolve(["deep/far/config.py"]);
          },
        },
      );
      releases.push(qo.disposeQuickOpen);
      qo.quickOpenQuery.value = "far/conf";
      await vi.advanceTimersByTimeAsync(250);
      expect(asked).toEqual(["conf"]);
      expect(qo.quickOpenResults.value).toContain("deep/far/config.py");
      complete.value = true;
      qo.quickOpenQuery.value = "app";
      await vi.advanceTimersByTimeAsync(250);
      expect(asked).toEqual(["conf"]);
      expect(qo.quickOpenResults.value).toEqual(["src/app.py"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("quick open closed by Échap from anywhere", () => {
  it("the app's Échap cascade closes the palette even when its field lost the focus", () => {
    const visible = ref(true);
    const s = {
      modules: {
        editor: { quickOpenVisible: visible, closeQuickOpen: () => (visible.value = false) },
      } as unknown as KeyboardState["modules"],
      modalState: ref({ isOpen: false }),
      contextMenu: ref({ isOpen: false }),
      showInfoModal: ref(false),
      imgZoom: ref(null),
      showNotifPanel: ref(false),
      pagesMenuOpen: ref(false),
      currentView: ref("editor"),
      inputMessage: ref(""),
      inputRef: ref(null),
      handleModalCancel: () => undefined,
      closeContextMenu: () => undefined,
    } as unknown as KeyboardState;
    createKeyboard(s).onGlobalKeydown(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(visible.value).toBe(false);
  });
});

describe("aide des raccourcis", () => {
  it("Ctrl+/ bascule l'aide hors du code, laissé à Monaco dans le code", () => {
    const aide = setupEditorShortcutsHelp(ref<EditorSettings>({ enable_editor: true }));
    releases.push(aide.disposeShortcutsHelp);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "/", ctrlKey: true }));
    expect(aide.shortcutsModalVisible.value).toBe(true);
    const code = document.createElement("div");
    code.className = "monaco-editor";
    const zone = document.createElement("textarea");
    code.appendChild(zone);
    document.body.appendChild(code);
    zone.focus();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "/", ctrlKey: true }));
    expect(aide.shortcutsModalVisible.value).toBe(true);
    zone.blur();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "/", ctrlKey: true }));
    expect(aide.shortcutsModalVisible.value).toBe(false);
    expect(aide.shortcutGroups.map((g) => t(g.title))).toEqual([
      "Navigation",
      "Édition",
      "Affichage",
      "Onglets",
      "Arbre",
    ]);
  });
});

describe("problèmes", () => {
  it("avertissements et erreurs seulement, erreurs d'abord puis par ligne", () => {
    const m = (severity: number, startLineNumber: number, message: string): M.editor.IMarker =>
      ({ severity, startLineNumber, startColumn: 2, message, source: "ruff" }) as M.editor.IMarker;
    expect(
      problemsOf([m(4, 9, "a"), m(1, 1, "info"), m(8, 5, "b"), m(4, 2, "c")]).map((p) => p.message),
    ).toEqual(["b", "c", "a"]);
  });
});

describe("domaine de l'éditeur", () => {
  function mount(root: object, component: object): HTMLElement {
    const host = document.createElement("div");
    document.body.appendChild(host);
    app = createApp(
      defineComponent({
        setup() {
          provideEditorDomain(root);
          return () => h(component);
        },
      }),
    );
    app.mount(host);
    return host;
  }

  it("composant sans fournisseur : erreur de montage explicite", () => {
    const host = document.createElement("div");
    app = createApp(QuickOpen);
    app.config.warnHandler = () => {};
    const errors: unknown[] = [];
    app.config.errorHandler = (e) => void errors.push(e);
    app.mount(host);
    expect(String(errors[0])).toContain("editor domain not provided");
  });

  it("racine incomplète signalée ; palette rendue depuis la racine, clic d'un résultat", async () => {
    expect(missingEditorKeys({})).toContain("showEditor");
    const opened: string[] = [];
    const qo = setupEditorQuickOpen(
      {
        settings: ref<EditorSettings>({ enable_editor: true }),
        sandboxFiles: ref(TREE),
        recentFiles: ref(["lisez.md"]),
      },
      { openFile: (p) => opened.push(p) },
    );
    releases.push(qo.disposeQuickOpen);
    const root = proxyRefs({ ...qo });
    const host = mount(root, QuickOpen);
    expect(document.querySelector("#elpis-quickopen-input")).toBeNull();
    qo.openQuickOpen();
    await nextTick();
    expect(host.querySelector("#elpis-quickopen-input")).toBeNull();
    const lines = document.querySelectorAll<HTMLElement>(".cursor-pointer");
    expect(lines).toHaveLength(3);
    expect(lines[0]?.textContent).toContain("récent");
    lines[1]?.click();
    expect(opened).toEqual(["src/app.py"]);
    qo.openQuickOpen();
    await nextTick();
    document
      .querySelector("#elpis-quickopen-input")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await nextTick();
    expect(document.querySelector("#elpis-quickopen-input")).toBeNull();
    qo.openQuickOpen();
    await nextTick();
    document.querySelector<HTMLElement>("[data-quickopen-backdrop]")?.click();
    await nextTick();
    expect(document.querySelector("#elpis-quickopen-input")).toBeNull();
  });

  it("aide montée : groupes et touches rendus, fermeture par le bouton", async () => {
    const aide = setupEditorShortcutsHelp(ref<EditorSettings>({ enable_editor: true }));
    releases.push(aide.disposeShortcutsHelp);
    const host = mount(proxyRefs({ ...aide }), ShortcutsHelp);
    aide.openShortcutsModal();
    await nextTick();
    expect(host.querySelectorAll("h4")).toHaveLength(5);
    host.querySelector<HTMLButtonElement>("button")?.click();
    await nextTick();
    expect(aide.shortcutsModalVisible.value).toBe(false);
    vi.restoreAllMocks();
  });
});

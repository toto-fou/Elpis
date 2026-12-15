// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/editor-core.test.ts — pure rules of the editor core ported from app-editor.js: assistant stream batches, quoted paths, shell commands, history versions, Git badges, render kind. */
import { nextTick, ref } from "vue";
import { describe, expect, it } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { setupEditor } from "../../src/features/editor/editor";

import { gitBadges } from "../../src/features/editor/diff";
import { versionError, historyTime, sha256Hex } from "../../src/features/editor/saving";
import { advance, batchSize } from "../../src/features/editor/assistant-stream";
import { quoteShell, RUNNERS, resolvePath } from "../../src/features/editor/editor-tools";
import { renderKind } from "../../src/features/editor/split-view";
import { clientSurFetch } from "../aides";

describe("flux de l'assistant", () => {
  it("lot : arriéré / 3, borné à [2, 4096] et à l'arriéré", () => {
    expect(batchSize(1)).toBe(1);
    expect(batchSize(3)).toBe(2);
    expect(batchSize(300)).toBe(100);
    expect(batchSize(100000)).toBe(4096);
  });

  it("position après insertion, sur une ou plusieurs lignes", () => {
    expect(advance(3, 5, "abc")).toEqual({ line: 3, col: 8 });
    expect(advance(3, 5, "a\nbc")).toEqual({ line: 4, col: 3 });
    expect(advance(1, 1, "x\n")).toEqual({ line: 2, col: 1 });
  });
});

describe("chemins et terminal", () => {
  const index = new Map([
    ["src/app.py", "file"],
    ["src", "folder"],
    ["a/util.py", "file"],
    ["b/util.py", "file"],
  ]);

  it("chemin exact, sinon suffixe unique ; un suffixe ambigu ne devine rien", () => {
    expect(resolvePath("src/app.py", index)).toBe("src/app.py");
    expect(resolvePath("app.py", index)).toBe("src/app.py");
    expect(resolvePath("util.py", index)).toBeNull();
    expect(resolvePath("src", index)).toBeNull();
  });

  it("arguments shell entre apostrophes, apostrophe échappée", () => {
    expect(quoteShell("/work/l'été.py")).toBe("'/work/l'\\''été.py'");
    expect(RUNNERS["py"]).toBe("python3");
  });
});

describe("historique de la session", () => {
  it("motif d'une version indisponible", () => {
    expect(versionError(null)).toBe("Version introuvable");
    expect(versionError({ too_big: true })).toContain("volumineuse");
    expect(versionError({ exists: false })).toContain("n'existait pas");
    expect(versionError({ exists: true, sha: "x" })).toBeNull();
    expect(historyTime(0)).toBe("");
  });

  it("empreinte SHA-256 en hexadécimal", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("Git et rendus", () => {
  it("pastilles : préfixe du dépôt, statut de chaque liste", () => {
    expect(
      gitBadges(
        {
          is_repo: true,
          untracked: [{ path: "n.py" }],
          staged: [{ path: "a.py", status: "A" }],
          modified: [{ path: "m.py", status: "M" }],
          conflicted: [{ path: "c.py" }],
        },
        "depot",
      ),
    ).toEqual({ "depot/n.py": "U", "depot/a.py": "A", "depot/m.py": "M", "depot/c.py": "C" });
    expect(gitBadges({ is_repo: false }, ".")).toEqual({});
  });

  it("genre de rendu à côté du code", () => {
    expect(renderKind("doc/LISEZ.MD")).toBe("md");
    expect(renderKind("logo.svg")).toBe("svg");
    expect(renderKind("a.py")).toBe("");
  });
});

/** Surface de l'éditeur lue par la racine (apps/frontend/src/app/root) et le contexte des autres modules. */
const ROOT_SURFACE = [
  "attachToChat",
  "capturePreWrite",
  "checkExternalModsSoon",
  "closeShortcutsModal",
  "closeTabCtxMenu",
  "collapseAllFolders",
  "copyTabPath",
  "createFile",
  "createFolder",
  "deleteFile",
  "downloadFile",
  "duplicateItem",
  "editorFullscreen",
  "editorRefreshViewer",
  "exitEditorFullscreen",
  "fileInput",
  "getStreamPreSnapshot",
  "isStreamActive",
  "loadSandboxFiles",
  "lintCurrentFile",
  "models",
  "monacoConsumesEscape",
  "monacoRef",
  "moveItem",
  "officeIsViewerPath",
  "openFile",
  "openPathFromChat",
  "openTabs",
  "openTerminalHere",
  "renameItem",
  "rescueDirtyBuffers",
  "resetOnLogout",
  "shortcutsModalVisible",
  "showDiffForMessage",
  "showEditor",
  "showEditorMore",
  "showGitCloneModal",
  "showGitMergeModal",
  "showGitPushAuth",
  "showGitRemoteModal",
  "showImportMenu",
  "showTabsOverflow",
  "showToolDiff",
  "streamFinalize",
  "streamLocateEdit",
  "streamOpenForWrite",
  "streamWriteChunk",
  "tabCtxMenu",
  "updateEditor",
];

describe("setupEditor (porté d'app-editor.js)", () => {
  it("surface de compatibilité complète ; Ctrl+P et désactivation à chaud", async () => {
    const session = new SessionManager();
    const settings = ref<Record<string, unknown>>({ enable_editor: true });
    const toasts: string[] = [];
    const ed = setupEditor(
      session,
      { user: ref({ id: 1, username: "a" }), settings },
      {
        showToast: (m) => toasts.push(m),
        http: clientSurFetch(() => null, session),
        openConfirm: () => Promise.resolve(true),
        openPrompt: () => Promise.resolve(null),
        showSidebar: ref(true),
      },
    );
    for (const k of ROOT_SURFACE) expect(k in ed, k).toBe(true);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "p", ctrlKey: true }));
    expect(ed.quickOpenVisible.value).toBe(true);
    ed.closeQuickOpen();
    ed.showEditor.value = true;
    await nextTick();
    settings.value = { enable_editor: false };
    await nextTick();
    await nextTick();
    expect(ed.showEditor.value).toBe(false);
    expect(ed.monacoRef.instance).toBeNull();
    expect(ed.isStreamActive("x.py")).toBe(false);
  });
});

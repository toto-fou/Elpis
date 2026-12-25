// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/editor-tools.ts — code context menu (edit, AI, chat), editor ↔ chat bridges (selection, attachments, path links), running in the terminal and its clickable output links, "Locate" in the tree. */
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { computed, nextTick, watch } from "vue";
import type { Ref } from "vue";
import type { ILink, Terminal } from "@xterm/xterm";

import { parsePath } from "../../utils/pure-utils";
import { getTree } from "./tree";
import type { EditorContext, EditorState, User } from "./state";
import type { EditorSettings } from "./instances";
import { withAdvice } from "./failure";
import { languageOf } from "./languages";
import type { EditorLinks, EditorServices } from "./links";
import type { TreeNode } from "./sandbox-schemas";

/** Run command per extension. */
export const RUNNERS: Readonly<Record<string, string>> = {
  py: "python3",
  js: "node",
  mjs: "node",
  cjs: "node",
  sh: "bash",
  bash: "bash",
  rb: "ruby",
  pl: "perl",
  php: "php",
  lua: "lua",
  r: "Rscript",
  go: "go run",
};

/** Shell argument in single quotes. */
export function quoteShell(s: string): string {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

/** Quoted path → tree file: exact, else a unique suffix (an ambiguous suffix guesses nothing). */
export function resolvePath(path: string, index: ReadonlyMap<string, string>): string | null {
  if (!path) return null;
  if (index.get(path) === "file") return path;
  let found: string | null = null;
  for (const [k, kind] of index) {
    if (kind === "file" && k.endsWith("/" + path)) {
      if (found) return null;
      found = k;
    }
  }
  return found;
}

const PATH_PATTERN = /(?:\.{0,2}\/)?(?:[\w@.-]+\/)*[\w@-][\w@.-]*\.[A-Za-z0-9]{1,10}(?::\d+(?::\d+)?)?/g;

export function setupEditorTools(
  e: EditorState,
  s: EditorServices,
  l: EditorLinks,
  ctx: EditorContext,
  settings: Ref<EditorSettings>,
  user: Ref<User | null>,
) {
  const { monacoRef, editorCtxMenu, activeTabPath, showExplorer, sandboxFiles } = e;
  const { showToast } = ctx;

  // Code context menu (replaces Monaco's, bounded to the window).
  function _openEditorCtxMenu(ev: MouseEvent): void {
    const ed = monacoRef.instance;
    if (!ed) return;
    const sel = ed.getSelection();
    const withSelection = !!sel && !sel.isEmpty();
    let text = "";
    let lines = 0;
    if (sel && withSelection) {
      text = ed.getModel()?.getValueInRange(sel) ?? "";
      lines = sel.endLineNumber - sel.startLineNumber + 1;
    }
    editorCtxMenu.value = {
      show: true,
      x: Math.min(ev.clientX, window.innerWidth - 272),
      y: Math.max(8, Math.min(ev.clientY, window.innerHeight - 540)),
      hasSelection: withSelection,
      selectionText: text,
      lineCount: lines,
    };
  }
  function closeEditorCtxMenu(): void {
    editorCtxMenu.value = { ...editorCtxMenu.value, show: false };
    monacoRef.instance?.focus();
  }
  function action(id: string): void {
    closeEditorCtxMenu();
    const ed = monacoRef.instance;
    if (!ed) return;
    ed.focus();
    ed.trigger("keyboard", id, null);
  }
  const editorCtxToggleComment = (): void => action("editor.action.commentLine");
  const editorCtxFormatDoc = (): void => action("editor.action.formatDocument");
  const editorCtxGoToDef = (): void => action("editor.action.revealDefinition");
  const editorCtxFindRefs = (): void => action("editor.action.goToReferences");
  const editorCtxRename = (): void => action("editor.action.rename");
  function editorCtxCopy(): void {
    const code = editorCtxMenu.value.selectionText;
    closeEditorCtxMenu();
    if (code)
      navigator.clipboard
        .writeText(code)
        .then(() => showToast(t("editor:tools.copied")))
        .catch((err: unknown) => {
          log.warn("[editor] clipboard write failed:", err);
          showToast(withAdvice(t("editor:files.copy_failed")), "error");
        });
  }

  /** Selection inserted into the chat, with path, lines and language. */
  function askChatAboutSelection(): void {
    const ed = monacoRef.instance;
    const code = editorCtxMenu.value.selectionText;
    const sel = ed?.getSelection();
    closeEditorCtxMenu();
    const p = activeTabPath.value;
    if (!code || !sel || !p || !ctx.insertIntoChat) return;
    const lang = languageOf(p);
    const closing = code.includes("```") ? "````" : "```";
    const lines =
      sel.startLineNumber === sel.endLineNumber
        ? "line " + sel.startLineNumber
        : "lines " + sel.startLineNumber + "-" + sel.endLineNumber;
    ctx.insertIntoChat(
      "`" +
        p +
        "` (" +
        lines +
        "):\n" +
        closing +
        (lang && lang !== "plaintext" ? lang : "") +
        "\n" +
        code.replace(/\s+$/, "") +
        "\n" +
        closing +
        "\n",
    );
  }

  // Tree: index path → type, active file, "Locate".
  const treeIndex = computed(() => {
    const m = new Map<string, string>();
    const walk = (nodes: readonly TreeNode[] | undefined): void => {
      for (const n of nodes || []) {
        m.set(n.path, n.type);
        if (n.children) walk(n.children);
      }
    };
    walk(sandboxFiles.value);
    return m;
  });
  const _resolveSandboxPath = (p: string): string | null => resolvePath(l.canon(p), treeIndex.value);

  watch(
    () => user.value?.id,
    (id) => getTree().setUser(id ?? null),
    { immediate: true },
  );
  watch(activeTabPath, (p) => {
    getTree().setActive(p || "");
    if (
      p &&
      settings.value?.editor_follow_active &&
      showExplorer.value &&
      s.git.explorerTab.value === "files" &&
      !e.sandboxSearch.value
    )
      getTree().reveal(p);
  });
  function revealActiveInTree(path?: string): void {
    const p = (typeof path === "string" && path) || activeTabPath.value;
    l.closeTabCtxMenu();
    if (!p) return;
    showExplorer.value = true;
    s.git.explorerTab.value = "files";
    if (e.sandboxSearch.value) e.sandboxSearch.value = "";
    void nextTick(() => getTree().reveal(p));
  }
  /** Breadcrumb: unfolds the folder (and the explorer if hidden). */
  function revealFolderInTree(prefix: string): void {
    if (!prefix) return;
    if (!showExplorer.value) showExplorer.value = true;
    s.git.explorerTab.value = "files";
    if (e.sandboxSearch.value) e.sandboxSearch.value = "";
    getTree().reveal(prefix, { folder: true });
  }
  function collapseAllFolders(): void {
    getTree().collapseAll();
  }
  function explorerMultiCount(item: { path?: string } | null | undefined): number {
    return item?.path ? getTree().targetsFor(item.path).length : 0;
  }

  async function attachToChat(path: string): Promise<void> {
    l.closeTabCtxMenu();
    if (!ctx.attachFileToChat || !path) return;
    const targets = getTree().targetsFor(path);
    const files = targets.filter((p) => treeIndex.value.get(p) !== "folder");
    if (!files.length) {
      showToast(t("editor:tools.only_files"), "info");
      return;
    }
    for (const p of files) {
      try {
        await ctx.attachFileToChat(p);
      } catch (err) {
        log.warn("[editor] chat attachment failed:", err);
      }
    }
    if (files.length < targets.length) showToast(t("editor:tools.folders_skipped"), "info");
  }

  /** Opens a chat path (`src/a.py:12`) at its line; a path missing from a tree not read whole is tried as is. */
  async function openPathFromChat(path: string, line?: number, col?: number): Promise<void> {
    if (!settings.value?.enable_editor) {
      showToast(t("editor:tools.editor_disabled"), "info");
      return;
    }
    if (!sandboxFiles.value.length) {
      try {
        await s.fs.loadSandboxFiles();
      } catch (err) {
        log.warn("[editor] file tree load failed:", err);
      }
    }
    const target = _resolveSandboxPath(path);
    if (!target && sandboxFiles.value.length && e.treeComplete.value) {
      showToast(t("editor:tools.not_in_sandbox", { path: l.canon(path) }), "error");
      return;
    }
    l.pushNav();
    await s.fs.openFileAtLine(target || l.canon(path), line || 0, col || 0);
  }

  // Terminal: command sent to the active shell (opened if needed, 12 s at most to be ready).
  async function sendToTerminal(cmd: string): Promise<boolean> {
    // The terminal acts on a control character before the shell reads any quote.
    if (/\p{Cc}/u.test(cmd)) {
      showToast(t("editor:tools.unsafe_name"), "error");
      return false;
    }
    const term = s.terminal;
    if (!term.showTerminal.value) await term.toggleTerminal();
    if (!term.showTerminal.value) return false;
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      const st = term._activeTermState();
      if (st && (st.transport === "sse" || (st.transport === "ws" && st.conn?.isOpen))) {
        term._sendInputFor(st, cmd + "\r");
        _scheduleTreeRefreshAfterCommand();
        try {
          st.term.focus();
        } catch (err) {
          log.debug("[editor] terminal focus skipped:", err);
        }
        return true;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    showToast(t("editor:tools.terminal_unavailable"), "error");
    return false;
  }
  function canRunActive(): boolean {
    const ext = (activeTabPath.value || "").split(".").pop()?.toLowerCase() ?? "";
    return !!RUNNERS[ext] || ((ext === "html" || ext === "htm") && !!settings.value.enable_preview);
  }
  /** Runs the active file (saved first); an HTML page opens in the preview beside. */
  async function runActiveFile(): Promise<void> {
    e.showEditorMore.value = false;
    closeEditorCtxMenu();
    const p = activeTabPath.value;
    if (!p) return;
    const ext = p.split(".").pop()?.toLowerCase() ?? "";
    if (ext === "html" || ext === "htm") {
      if (!settings.value.enable_preview) {
        showToast(t("editor:tools.enable_preview"), "info");
        return;
      }
      if (l.tabIsDirty(p)) await l.saveEditorContent({ path: p });
      s.preview.previewPath.value = p;
      if (!(e.splitView.value && e.splitMode.value === "preview")) l.enterSplitPreview();
      else s.preview.refreshPreview();
      return;
    }
    const executable = RUNNERS[ext];
    if (!executable) {
      showToast(t("editor:tools.no_run_command", { ext }), "info");
      return;
    }
    if (l.tabIsDirty(p)) {
      await l.saveEditorContent({ path: p });
      if (l.tabIsDirty(p)) return;
    }
    const folder = p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
    await sendToTerminal(
      "cd " +
        quoteShell("/work" + (folder ? "/" + folder : "")) +
        " && " +
        executable +
        " " +
        quoteShell(p.split("/").pop() ?? p),
    );
  }
  async function openTerminalHere(folder: string): Promise<void> {
    l.closeTabCtxMenu();
    await sendToTerminal("cd " + quoteShell("/work" + (folder ? "/" + folder : "")));
  }

  // After a command: tree, tabs modified on disk and Git up to date (1.5 s then 6 s).
  let commandTimers: Array<ReturnType<typeof setTimeout>> = [];
  function _scheduleTreeRefreshAfterCommand(): void {
    for (const id of commandTimers) clearTimeout(id);
    commandTimers = [1500, 6000].map((ms) =>
      setTimeout(() => {
        if (!e.showEditor.value || !user.value) return;
        void s.fs.loadSandboxFiles();
        void s.disk._checkExternalMods();
        s.git._gitAutoRefresh();
      }, ms),
    );
  }

  /** Clickable terminal output links (`src/a.py:12`, Python tracebacks) to the files of the tree. */
  function _registerTermLinks(terminal: Terminal): void {
    if (typeof terminal.registerLinkProvider !== "function") return;
    try {
      terminal.registerLinkProvider({
        provideLinks(y, render) {
          let text: string;
          try {
            text = terminal.buffer.active.getLine(y - 1)?.translateToString(true) ?? "";
          } catch {
            text = "";
          }
          const links: ILink[] = [];
          PATH_PATTERN.lastIndex = 0;
          let m: RegExpExecArray | null;
          while ((m = PATH_PATTERN.exec(text))) {
            const found = m[0];
            const parsed = parsePath(found);
            if (!parsed) continue;
            const target = _resolveSandboxPath(parsed.path);
            if (!target) continue;
            let line: number = parsed.line;
            if (!line) {
              const rest = text.slice(m.index + found.length, m.index + found.length + 20);
              const tb = /^"?,\s*line\s+(\d+)/.exec(rest);
              if (tb) line = Number(tb[1]);
            }
            const col = parsed.col;
            links.push({
              range: { start: { x: m.index + 1, y }, end: { x: m.index + found.length, y } },
              text: found,
              decorations: { underline: true, pointerCursor: true },
              activate() {
                l.pushNav();
                void s.fs.openFileAtLine(target, line, col);
              },
            });
          }
          render(links.length ? links : undefined);
        },
      });
    } catch (err) {
      log.debug("[editor] terminal links not registered:", err);
    }
  }

  return {
    _openEditorCtxMenu,
    closeEditorCtxMenu,
    editorCtxToggleComment,
    editorCtxFormatDoc,
    editorCtxCopy,
    editorCtxGoToDef,
    editorCtxFindRefs,
    editorCtxRename,
    askChatAboutSelection,
    _resolveSandboxPath,
    revealActiveInTree,
    revealFolderInTree,
    collapseAllFolders,
    explorerMultiCount,
    attachToChat,
    openPathFromChat,
    canRunActive,
    runActiveFile,
    openTerminalHere,
    _scheduleTreeRefreshAfterCommand,
    _registerTermLinks,
    disposeTools(): void {
      for (const id of commandTimers) clearTimeout(id);
      commandTimers = [];
    },
  };
}

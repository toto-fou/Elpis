// SPDX-License-Identifier: MIT
/** apps/frontend/test/i18n/pseudo-editor.test.ts — editor, Git and terminal in the en-XA pseudo-language: every visible text, title and label of the main components comes from a catalogue. */
import { PSEUDO_CLOSE, PSEUDO_OPEN } from "@elpis/i18n";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp, h, nextTick, reactive, ref } from "vue";
import type { App, Component } from "vue";

import ActionsMenu from "../../src/components/editor/ActionsMenu.vue";
import CodeMenu from "../../src/components/editor/CodeMenu.vue";
import CompareBlock from "../../src/components/editor/CompareBlock.vue";
import EditorBanners from "../../src/components/editor/EditorBanners.vue";
import EditorMenu from "../../src/components/editor/EditorMenu.vue";
import EditorTabs from "../../src/components/editor/EditorTabs.vue";
import ExplorerToolbar from "../../src/components/editor/ExplorerToolbar.vue";
import FilesMenu from "../../src/components/editor/FilesMenu.vue";
import GitModal from "../../src/components/editor/GitModal.vue";
import GitPanel from "../../src/components/editor/GitPanel.vue";
import QuickOpen from "../../src/components/editor/QuickOpen.vue";
import SessionHistory from "../../src/components/editor/SessionHistory.vue";
import ShortcutsHelp from "../../src/components/editor/ShortcutsHelp.vue";
import StatusBar from "../../src/components/editor/StatusBar.vue";
import TabMenu from "../../src/components/editor/TabMenu.vue";
import TerminalPanel from "../../src/components/editor/TerminalPanel.vue";
import VersionsMenu from "../../src/components/editor/VersionsMenu.vue";
import { EDITOR_KEY } from "../../src/features/editor/domain";
import { setupEditorShortcutsHelp } from "../../src/features/editor/shortcuts-help";
import { changeLanguage, installI18n, t } from "../../src/platform/i18n";
import { unmarked } from "./pseudo";

let app: App | null = null;

/** Domain of a test: reactive values, every unknown method is a no-op. */
function domain(values: Record<string, unknown>): never {
  const state = reactive({ ...values });
  return new Proxy(state, {
    get(target, key: string) {
      if (key in target) return (target as Record<string, unknown>)[key];
      if (key === "__v_isRef" || key === "__v_skip" || key === "then") return undefined;
      return () => undefined;
    },
    set(target, key: string, value: unknown) {
      (target as Record<string, unknown>)[key] = value;
      return true;
    },
  }) as never;
}

function mount(component: Component, ed: never, props: Record<string, unknown> = {}): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp({ render: () => h(component, props) });
  app.config.warnHandler = () => {};
  installI18n(app);
  app.provide(EDITOR_KEY, ed);
  app.mount(host);
  return host;
}

beforeEach(async () => {
  await changeLanguage("en-XA");
});
afterEach(async () => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  await changeLanguage("fr");
});

const DATA = ["a.py", "main", "Ln ", "Col ", "UTF-8", "LF", "CRLF"];

describe("pseudo-language, editor", () => {
  it("shortcuts help, quick open, status bar", async () => {
    const help = setupEditorShortcutsHelp(ref({ enable_editor: true }) as never);
    const host = mount(
      ShortcutsHelp,
      domain({ shortcutsModalVisible: true, shortcutGroups: help.shortcutGroups }),
    );
    help.disposeShortcutsHelp();
    await nextTick();
    const caps = new Set([
      "Ctrl",
      "Esc",
      "Alt",
      "/",
      "`",
      "\\",
      "←",
      "→",
      "↑",
      "↓",
      "F2",
      "F12",
      ..."PFLGOSHDBWT",
    ]);
    // The tip is one catalogue text cut in two by its slot: each half carries one bracket.
    const halves = (x: string): boolean => x.startsWith(PSEUDO_OPEN) || x.endsWith(PSEUDO_CLOSE);
    expect(unmarked(host, []).filter((x) => !caps.has(x) && !halves(x))).toEqual([]);
  });

  it("quick open", async () => {
    const host = mount(
      QuickOpen,
      domain({
        quickOpenVisible: true,
        quickOpenQuery: "",
        quickOpenResults: ["src/a.py", "b.py"],
        quickOpenRecent: new Set(["b.py"]),
        quickOpenSelectedIdx: 0,
      }),
    );
    await nextTick();
    expect(unmarked(document.body, ["a.py", "b.py", "src", "Esc", "↑↓"])).toEqual([]);
    expect(host).toBeTruthy();
  });

  it("status bar", async () => {
    const host = mount(
      StatusBar,
      domain({
        activeTabPath: "a.py",
        activeIsViewer: false,
        settings: {},
        statusBranch: "main",
        statusCursor: { line: 1, col: 2 },
        statusLineCount: 3,
        statusSelection: "",
        activeProblems: [{ sev: "error", line: 1, col: 1, message: "x", source: "" }],
        showProblems: true,
        problemCounts: { errors: 1, warnings: 0 },
        statusLanguage: "python",
        statusIndent: "4",
        statusEol: "LF",
        statusEncoding: "UTF-8",
        statusEolMixed: true,
        dirtyTabs: new Set(["a.py"]),
      }),
    );
    await nextTick();
    expect(unmarked(host, [...DATA, "x", "python", "1", "2", "4", "1:1"])).toEqual([]);
  });

  it("tabs and tab menu", async () => {
    const tabs = mount(EditorTabs, domain({}), {
      visible: true,
      tabs: [{ path: "a.py", name: "a.py", pinned: true }],
      active: "a.py",
      dirty: new Set(["a.py"]),
      rightTab: null,
      hints: {},
      hiddenCount: 2,
      overflowOpen: true,
      fileMeta: () => ({ icon: "ph-file", color: "" }),
    });
    await nextTick();
    expect(unmarked(tabs, [...DATA, "+2"])).toEqual([]);
    app?.unmount();
    const menu = mount(TabMenu, domain({}), {
      open: true,
      x: 1,
      y: 2,
      path: "a.py",
      tabCount: 2,
      pinned: false,
      viewer: false,
      dirtyCount: 1,
    });
    await nextTick();
    expect(unmarked(document.body, ["Alt+L", "Ctrl+Alt+S"])).toEqual([]);
    expect(menu).toBeTruthy();
  });

  it("code menu, files menu, actions menu, versions menu, compare block", async () => {
    const base = {
      editorCtxMenu: { show: true, x: 1, y: 2, hasSelection: true, lineCount: 3, selectionText: "x" },
      fimLoading: false,
      canRunActive: () => true,
      settings: { enable_preview: true },
      editorMode: "code",
      activeTabPath: "a.py",
      activeIsViewer: false,
      activeInRepo: true,
      isDiffView: true,
      diffBase: "saved",
      dirtyTabs: new Set<string>(),
      snapshotBusy: "idle",
      snapshotProgress: { pct: 10 },
      showEditorMore: true,
      showHiddenFiles: true,
      showTerminal: false,
      splitView: false,
      splitMode: "code",
      isCurrentFileMd: true,
      isCurrentFileSvg: false,
      historyEntries: {},
    };
    const code = mount(CodeMenu, domain(base));
    await nextTick();
    expect(unmarked(document.body, ["Alt+\\", "Ctrl+/", "⇧Alt+F", "Ctrl+C", "F12", "⇧F12", "F2"])).toEqual(
      [],
    );
    expect(code).toBeTruthy();
    app?.unmount();
    document.body.innerHTML = "";
    mount(ActionsMenu, domain(base));
    await nextTick();
    expect(unmarked(document.body, ["Ctrl S", "Ctrl Alt S", "Ctrl `", "Ctrl /", "10"])).toEqual([]);
    app?.unmount();
    document.body.innerHTML = "";
    mount(FilesMenu, domain({ ...base, showHiddenFiles: true }));
    document.querySelector<HTMLButtonElement>("button[aria-haspopup]")?.click();
    await nextTick();
    expect(unmarked(document.body, ["Alt L"])).toEqual([]);
    app?.unmount();
    document.body.innerHTML = "";
    mount(VersionsMenu, domain(base));
    document.querySelector<HTMLButtonElement>("button[aria-haspopup]")?.click();
    await nextTick();
    expect(unmarked(document.body, [])).toEqual([]);
    app?.unmount();
    document.body.innerHTML = "";
    const compare = mount(CompareBlock, domain(base));
    await nextTick();
    expect(unmarked(compare, [])).toEqual([]);
  });

  it("explorer toolbar, banners, session history, editor menu", async () => {
    const base = {
      showImportMenu: true,
      showHiddenFiles: false,
      activeTabPath: "a.py",
      isLoadingFiles: false,
      editorMode: "code",
      breadcrumbSegments: [{ prefix: "src", name: "src", isLast: false }],
      aiProposal: { label: "x" },
      activeBanner: null,
      interfaceEditeur: "classic",
      explorerTab: "history",
      historyLoading: false,
      historySession: { started: 0, files: [] },
      historyTime: () => "10:00",
      snapshotBusy: "idle",
      snapshotProgress: {},
      snapshots: [],
      showEditorMore: true,
      showSnapshotPanel: true,
      restoreIncomplete: true,
      editorStylesheet: "x",
      settings: { enable_preview: true },
      isDiffView: false,
      diffBase: "saved",
      dirtyTabs: new Set<string>(),
      splitView: false,
      splitMode: "code",
      activeIsViewer: false,
      activeInRepo: true,
      isCurrentFileMd: true,
      isCurrentFileSvg: false,
      canRunActive: () => true,
      showTerminal: true,
    };
    const toolbar = mount(ExplorerToolbar, domain(base));
    await nextTick();
    expect(unmarked(toolbar, [])).toEqual([]);
    app?.unmount();
    document.body.innerHTML = "";
    const banners = mount(EditorBanners, domain(base));
    await nextTick();
    expect(unmarked(banners, ["src", "x"])).toEqual([]);
    app?.unmount();
    document.body.innerHTML = "";
    const history = mount(SessionHistory, domain(base));
    await nextTick();
    expect(unmarked(history, ["—", "10:00"])).toEqual([]);
    app?.unmount();
    document.body.innerHTML = "";
    const menu = mount(EditorMenu, domain(base));
    await nextTick();
    expect(unmarked(menu, ["Ctrl+`", "Ctrl+S", "Ctrl+Alt+S", "Ctrl+/", "0"])).toEqual([]);
  });

  it("Git panel and Git modals", async () => {
    const base = {
      explorerTab: "git",
      gitRepos: [{ path: "p", name: "p", branch: "main" }],
      gitCurrentRepo: "p",
      gitConnectors: [],
      showGitRepoMenu: true,
      showGitBranchMenu: true,
      showGitMoreMenu: true,
      gitBranches: { local: ["main"], remote: ["origin/x"], current: "main" },
      gitStatus: {
        is_repo: true,
        branch: "main",
        ahead: 1,
        behind: 1,
        staged: [{ path: "s.py", status: "M" }],
        modified: [{ path: "m.py", status: "M" }],
        untracked: [{ path: "u.py", status: "U" }],
        conflicted: [{ path: "c.py" }],
        operation: "merge",
        remote_url: "https://x/y.git",
      },
      gitCommitMsg: "",
      gitCommitSuggesting: false,
      gitLoading: false,
      gitSectionOpen: { changes: true, tree: true, log: true, creds: true },
      gitTree: [],
      gitLog: [],
      gitDiffData: null,
      gitCredUser: "",
      gitCredToken: "",
      gitCredOrigin: "https://forge.lan",
      gitCredShowPwd: false,
      showGitRemoteModal: true,
      showGitAuth: true,
      showGitMergeModal: true,
      gitRemoteForm: { url: "" },
      gitMergeBranch: "x",
      gitMergePreview: { commits: [], files: [], conflicts: ["c.py"], total_add: 0, total_del: 0 },
      showGitCloneModal: true,
      gitCloneForm: { url: "", dir: "" },
      gitCloneCreds: { open: false, user: "", token: "", scope: null, refused: false },
      gitInitForm: { dir: "" },
      gitCloneRepos: [],
      gitFilteredCloneRepos: [],
      gitCloneReposLoading: false,
      gitCloneReposError: "",
      gitCloneRepoFilter: "",
      gitCloneConnectorId: "",
      gitError: "",
    };
    const panel = mount(GitPanel, domain(base));
    await nextTick();
    expect(
      unmarked(panel, [
        ...DATA,
        "p",
        "origin/x",
        "s.py",
        "m.py",
        "u.py",
        "c.py",
        "1",
        "↑1",
        "↓1",
        "https://x/y.git",
      ]),
    ).toEqual([]);
    app?.unmount();
    document.body.innerHTML = "";
    const modal = mount(GitModal, domain(base));
    await nextTick();
    expect(
      unmarked(document.body, ["x", "main", "c.py", "+0", "-0", "0", "https://github.com/user/repo.git"]),
    ).toEqual([]);
    expect(modal).toBeTruthy();
  });

  it("terminal panel", async () => {
    const host = mount(
      TerminalPanel,
      domain({
        showTerminal: true,
        terminalHeight: 200,
        terminalInitOverlay: { visible: true, label: "", progress: 30, error: "boom" },
        termSessions: [{ id: "s1", name: "Terminal 1" }],
        termActiveSid: "s1",
        termRenamingSid: null,
        termMultiSession: true,
        termMaxSessions: 1,
        termSessionTitle: () => t("terminal:state.open"),
        termSessionState: () => "open",
      }),
    );
    await nextTick();
    expect(unmarked(host, ["boom", "Terminal 1", "30%", "1/1"])).toEqual([]);
  });
});

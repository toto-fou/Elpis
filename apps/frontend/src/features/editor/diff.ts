// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/diff.ts — editor diff view (last save, last commit, version given by the caller), AI proposal (Accept / Reject), Git margin of the code, tree badges and status-bar branch. */
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { computed, nextTick, ref, watch } from "vue";
import type { Ref } from "vue";
import type * as M from "monaco-editor";

import { hunks, lines } from "../../utils/line-diff";
import { getTree } from "./tree";
import { replaceContent } from "./model-writing";
import type { EditorContext, EditorState, Model } from "./state";
import type { AiProposal } from "./ai";
import type { EditorSettings } from "./instances";
import { languageOf } from "./languages";
import type { EditorLinks, EditorServices } from "./links";
import { gitFileSchema } from "./sandbox-schemas";
import type { GitStatus } from "./sandbox-schemas";

interface RepoRef {
  repo: string;
  prefix: string;
}

/** Git status → badge per path (current repo prefix added). */
export function gitBadges(
  st:
    | Partial<Pick<GitStatus, "is_repo" | "untracked" | "staged" | "modified" | "conflicted">>
    | null
    | undefined,
  repoInfo: string | null | undefined,
): Record<string, string> {
  const map: Record<string, string> = {};
  if (!st || !st.is_repo) return map;
  const prefix = repoInfo && repoInfo !== "." ? repoInfo + "/" : "";
  for (const f of st.untracked ?? []) map[prefix + f.path] = "U";
  for (const f of st.staged ?? [])
    map[prefix + f.path] = f.status === "A" ? "A" : f.status === "D" ? "D" : "M";
  for (const f of st.modified ?? []) map[prefix + f.path] = f.status === "D" ? "D" : "M";
  for (const f of st.conflicted ?? []) map[prefix + f.path] = "C";
  return map;
}

export function setupEditorDiff(
  e: EditorState,
  s: EditorServices,
  l: EditorLinks,
  ctx: EditorContext,
  settings: Ref<EditorSettings>,
) {
  const { monacoRef, isDiffView, diffBase, activeTabPath, originalFileContent, openTabs } = e;
  const { models, vis, git } = s;
  const { showToast } = ctx;
  const modelOk = (p: string | null | undefined): boolean => !!p && s.registry.ok(p);

  // HEAD content per path (null: outside a repo, untracked, unreadable) and margin decorations.
  const headTexts: Record<string, { text: string | null }> = Object.create(null) as Record<
    string,
    { text: string | null }
  >;
  const decorations: Record<string, string[]> = Object.create(null) as Record<string, string[]>;

  function updateDiffView(): void {
    const path = activeTabPath.value;
    if (!isDiffView.value || !path || !modelOk(path)) return;
    if (diffBase.value !== "saved" && diffBase.value !== "head") return;
    const modified = models[path];
    const d = modified ? l.diffs() : null;
    if (!modified || !d) return;
    const { diff, original } = d;
    const text = diffBase.value === "head" ? (headTexts[path]?.text ?? "") : originalFileContent[path] || "";
    try {
      if (original.getValue() !== text) replaceContent(original, text);
      window.monaco?.editor.setModelLanguage(original, modified.getLanguageId());
      diff.setModel({ original, modified: modified });
      diff.layout();
    } catch (err) {
      log.debug("[editor] diff model not set:", err);
    }
  }

  /** Toggles the diff ('saved': last save, 'head': last commit); the base already shown closes it. */
  async function toggleDiffMode(requestedBase?: string): Promise<void> {
    const base = requestedBase === "head" ? "head" : "saved";
    if (isDiffView.value && diffBase.value === base) {
      isDiffView.value = false;
      diffBase.value = "saved";
      void nextTick(() => l.robustLayout());
      return;
    }
    if (base === "head") {
      const path = activeTabPath.value;
      const text = path ? await _loadHead(path) : null;
      if (typeof text !== "string") {
        showToast(t("editor:diff.no_committed_version"), "info");
        return;
      }
    }
    diffBase.value = base;
    isDiffView.value = true;
    e.showExplorer.value = false;
    ctx.showSidebar.value = false;
    void nextTick(() => {
      updateDiffView();
      l.robustLayout();
    });
  }

  // Leaving the tab closes a one-off diff (conflict, copy, proposal): its left side is the other file.
  watch(activeTabPath, () => {
    if (isDiffView.value && !["saved", "head"].includes(diffBase.value)) {
      if (diffBase.value === "proposal") rejectAiProposal({ silent: true });
      isDiffView.value = false;
      diffBase.value = "saved";
    }
  });

  /** Diff of a file changed by a tool (chat card): opened and made active first; `before` null: opening only. */
  async function showToolDiff(rawPath: string, before?: string | null): Promise<void> {
    const path = l.canon(rawPath);
    if (!path || !settings.value.enable_editor) return;
    if (vis.officeIsViewerPath(path)) {
      void l.openFile(path, true);
      return;
    }
    const m = models[path];
    if (!m || m.isDisposed() || activeTabPath.value !== path) {
      await l.openFile(path, !models[path], { quiet: true });
      await nextTick();
    }
    if (before === null || before === undefined) return;
    const after = models[path];
    if (!after || after.isDisposed()) {
      showToast(t("editor:diff.not_in_sandbox"), "error");
      return;
    }
    showDiffForMessage(path, before, "assistant");
  }

  function showDiffForMessage(rawPath: string, before: string | null, base?: string): void {
    const path = l.canon(rawPath);
    if (!path || before === null) return;
    diffBase.value = base || "external";
    if (!settings.value.enable_editor) return;
    if (vis.officeIsViewerPath(path)) {
      void l.openFile(path, true);
      return;
    }
    e.showEditor.value = true;
    e.editorMode.value = "code";
    void nextTick(async () => {
      await l.initMonaco();
      const ed = monacoRef.instance;
      const d = ed ? l.diffs() : null;
      if (!ed || !d) return;
      const { diff, original } = d;
      if (activeTabPath.value !== path) {
        if (!openTabs.value.find((t) => t.path === path))
          openTabs.value.push({ path: path, name: path.split("/").pop() ?? path });
        activeTabPath.value = path;
        e.editorFilePath.value = path;
        const m = models[path];
        if (m && !m.isDisposed()) {
          try {
            ed.setModel(m);
          } catch (err) {
            log.debug("[editor] editor already disposed:", err);
          }
        }
      }
      try {
        if (original.getValue() !== before) replaceContent(original, before);
        const m = models[path];
        if (m && !m.isDisposed()) window.monaco?.editor.setModelLanguage(original, languageOf(path));
        diff.setModel({ original, modified: m ?? original });
      } catch (err) {
        log.debug("[editor] diff model not set:", err);
      }
      isDiffView.value = true;
      l.robustLayout();
    });
  }

  // AI proposal shown as a diff (right side read-only) before applying.
  const aiProposal = ref<{ path: string | null; label: string } | null>(null);
  let proposal: (Omit<AiProposal, "label"> & { tmp: Model }) | null = null;

  function proposeAiEdit(p: AiProposal): boolean {
    const monaco = window.monaco;
    const d = p && p.model && monaco ? l.diffs() : null;
    if (!p || !p.model || !d || !monaco) return false;
    const { diff, original } = d;
    rejectAiProposal({ silent: true });
    const m = p.model;
    const text = m.getValue();
    const a = m.getOffsetAt({ lineNumber: p.range.startLineNumber, column: p.range.startColumn });
    const b = m.getOffsetAt({ lineNumber: p.range.endLineNumber, column: p.range.endColumn });
    const tmp = monaco.editor.createModel(text.slice(0, a) + p.text + text.slice(b), m.getLanguageId());
    try {
      replaceContent(original, text);
      monaco.editor.setModelLanguage(original, m.getLanguageId());
      diff.setModel({ original, modified: tmp });
      diff.getModifiedEditor().updateOptions({ readOnly: true });
    } catch {
      try {
        tmp.dispose();
      } catch (err) {
        log.debug("[editor] proposal model already disposed:", err);
      }
      return false;
    }
    proposal = { model: m, versionId: p.versionId, range: p.range, text: p.text, tmp };
    aiProposal.value = { path: activeTabPath.value, label: p.label || t("editor:diff.ai_proposal") };
    diffBase.value = "proposal";
    isDiffView.value = true;
    void nextTick(() => {
      l.robustLayout();
      try {
        monacoRef.diff?.getModifiedEditor().revealLineInCenter(p.range.startLineNumber);
      } catch (err) {
        log.debug("[editor] reveal skipped:", err);
      }
    });
    return true;
  }

  function closeProposal(): void {
    const pending = proposal;
    proposal = null;
    aiProposal.value = null;
    try {
      monacoRef.diff?.getModifiedEditor().updateOptions({ readOnly: false });
    } catch (err) {
      log.debug("[editor] read-only reset skipped:", err);
    }
    if (isDiffView.value && diffBase.value === "proposal") {
      isDiffView.value = false;
      diffBase.value = "saved";
    }
    try {
      if (monacoRef.diff && pending) monacoRef.diff.setModel(null);
    } catch (err) {
      log.debug("[editor] diff model reset skipped:", err);
    }
    try {
      pending?.tmp.dispose();
    } catch (err) {
      log.debug("[editor] proposal model already disposed:", err);
    }
    void nextTick(() => l.robustLayout());
  }

  function acceptAiProposal(): void {
    const pending = proposal;
    if (!pending) return;
    if (pending.model.isDisposed() || pending.model.getVersionId() !== pending.versionId) {
      showToast(t("editor:diff.doc_changed"), "warning");
      closeProposal();
      return;
    }
    closeProposal();
    try {
      const ed = monacoRef.instance;
      if (ed && ed.getModel() === pending.model) {
        ed.executeEdits("ai-infill", [{ range: pending.range, text: pending.text }]);
        ed.focus();
      } else {
        pending.model.pushEditOperations([], [{ range: pending.range, text: pending.text }], () => null);
      }
      showToast(t("editor:ai.applied"));
    } catch {
      showToast(t("editor:diff.apply_failed"), "error");
    }
  }

  function rejectAiProposal(opts?: { silent?: boolean }): void {
    if (!proposal) return;
    closeProposal();
    if (!opts?.silent) showToast(t("editor:diff.rejected"));
  }

  // Git margin: additions, modifications, deletions against HEAD.
  function repoOf(path: string): RepoRef | null {
    let best: RepoRef | null = null;
    for (const r of git.gitRepos.value || []) {
      const repoPath = r.path;
      if (repoPath == null) continue;
      const prefix = repoPath && repoPath !== "." ? repoPath + "/" : "";
      if (prefix && !path.startsWith(prefix)) continue;
      if (!best || prefix.length > best.prefix.length) best = { repo: repoPath, prefix };
    }
    return best;
  }

  async function _loadHead(path: string, force?: boolean): Promise<string | null> {
    const known = headTexts[path];
    if (!force && known) return known.text;
    const repoInfo = repoOf(path);
    if (!repoInfo) {
      headTexts[path] = { text: null };
      return null;
    }
    // Committed text requested silently: a failure is logged by the client, the comparison stays without reference.
    const r = await ctx.http.request(
      "/api/sandbox/git/show-file?repo=" +
        encodeURIComponent(repoInfo.repo) +
        "&hash=HEAD&path=" +
        encodeURIComponent(path.slice(repoInfo.prefix.length)),
      {},
      { schema: gitFileSchema },
    );
    const text = r.type === "ok" ? r.value.content : null;
    headTexts[path] = { text: text };
    return text;
  }

  let scmTimer: ReturnType<typeof setTimeout> | undefined;
  let scmPath: string | null = null;
  function _scheduleScmRefresh(path: string): void {
    if (!path) return;
    scmPath = path;
    clearTimeout(scmTimer);
    scmTimer = setTimeout(() => {
      if (scmPath) void refreshScm(scmPath);
    }, 350);
  }
  async function refreshScm(path: string): Promise<void> {
    if (!path || !modelOk(path) || !window.monaco) return;
    if (!(git.gitRepos.value || []).length) {
      applyScm(path);
      return;
    }
    if (!headTexts[path]) await _loadHead(path);
    applyScm(path);
  }
  function applyScm(path: string): void {
    const m = models[path];
    const monaco = window.monaco;
    if (!m || m.isDisposed() || !monaco) return;
    const head = headTexts[path]?.text ?? null;
    const deltas: M.editor.IModelDeltaDecoration[] = [];
    if (typeof head === "string") {
      const n = m.getLineCount();
      for (const h of hunks(lines(head), m.getLinesContent())) {
        const cls =
          h.type === "add"
            ? "elpis-scm-added"
            : h.type === "mod"
              ? "elpis-scm-modified"
              : "elpis-scm-deleted";
        const start = Math.min(h.start, n);
        const end = h.type === "del" ? start : Math.min(h.end, n);
        deltas.push({
          range: new monaco.Range(start, 1, end, 1),
          options: {
            isWholeLine: true,
            linesDecorationsClassName: cls,
            overviewRuler: {
              color: h.type === "add" ? "#3fb95088" : h.type === "mod" ? "#1f6feb88" : "#f8514988",
              position: 1,
            },
          },
        });
      }
    }
    try {
      decorations[path] = m.deltaDecorations(decorations[path] || [], deltas);
    } catch (err) {
      log.debug("[editor] decorations skipped:", err);
    }
  }
  function _clearScm(path: string): void {
    const m = models[path];
    const ids = decorations[path];
    if (m && !m.isDisposed() && ids) {
      try {
        m.deltaDecorations(ids, []);
      } catch (err) {
        log.debug("[editor] decorations clear skipped:", err);
      }
    }
    delete decorations[path];
    delete headTexts[path];
  }

  // Git status: tree badges; any change invalidates HEAD and redraws the active tab's margin.
  watch(
    () => [git.gitStatus.value, git.gitCurrentRepo.value],
    () => {
      getTree().setGit(gitBadges(git.gitStatus.value, git.gitCurrentRepo.value));
      for (const k of Object.keys(headTexts)) delete headTexts[k];
      if (activeTabPath.value) _scheduleScmRefresh(activeTabPath.value);
    },
  );

  const repoPrefix = (): string => {
    const repo = git.gitCurrentRepo.value;
    return repo && repo !== "." ? repo + "/" : "";
  };
  const statusBranch = computed(() => {
    const st = git.gitStatus.value;
    const p = activeTabPath.value;
    if (!st || !st.is_repo || !p) return "";
    const prefix = repoPrefix();
    if (prefix && !p.startsWith(prefix)) return "";
    return st.branch || "";
  });
  /** Click on a file of the Git view: its diff against HEAD. */
  async function gitOpenChange(relative: string, kind: string): Promise<void> {
    const path = repoPrefix() + relative;
    if (kind === "D") {
      showToast(t("editor:diff.deleted_in_commit"), "info");
      return;
    }
    if (kind === "U" || vis.officeIsViewerPath(path)) {
      await l.openFile(path, false);
      return;
    }
    await l.openFile(path, false);
    const head = await _loadHead(path, true);
    if (typeof head !== "string" || activeTabPath.value !== path) return;
    diffBase.value = "head";
    isDiffView.value = true;
    void nextTick(() => {
      updateDiffView();
      l.robustLayout();
    });
  }
  const activeInRepo = computed(() => {
    const p = activeTabPath.value;
    return !!(p && (git.gitRepos.value || []).length && repoOf(p));
  });

  return {
    updateDiffView,
    toggleDiffMode,
    showToolDiff,
    showDiffForMessage,
    aiProposal,
    proposeAiEdit,
    acceptAiProposal,
    rejectAiProposal,
    _loadHead,
    headText: (path: string): string | null => headTexts[path]?.text ?? null,
    _scheduleScmRefresh,
    _clearScm,
    statusBranch,
    gitOpenChange,
    activeInRepo,
    disposeDiff(): void {
      clearTimeout(scmTimer);
    },
  };
}

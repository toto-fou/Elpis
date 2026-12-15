// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/status-bar.ts — editor status bar (cursor, selection, language, real indentation, encoding, line endings) and the problem list (Monaco markers) of the active file. */
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { computed, nextTick, ref, watch } from "vue";
import type { Ref } from "vue";
import type * as M from "monaco-editor";

import type { DiskFormat } from "./disk";
import type { EditorSettings } from "./instances";
import { languageOf } from "./languages";

interface Problem {
  sev: "error" | "warning";
  line: number;
  col: number;
  message: string;
  source: string;
}

interface StatusBarRefs {
  settings: Ref<EditorSettings>;
  activeTabPath: Ref<string | null>;
  splitView: Ref<boolean>;
  activePane: Ref<string>;
  showEditor: Ref<boolean>;
  isEditorDirty: Ref<boolean>;
  readonly monacoRef: { instance: M.editor.ICodeEditor | null; instance2: M.editor.ICodeEditor | null };
  readonly models: Record<string, M.editor.ITextModel>;
  readonly fileFormats: Record<string, DiskFormat | undefined>;
}

interface StatusBarCallbacks {
  modelOk(path: string): boolean;
  readOnly(path: string): boolean;
  isDirty(path: string): boolean;
  refreshDirty(): void;
  toast(message: string): void;
}

/** Monaco markers → problems (warnings and errors), errors first then by line. */
export function problemsOf(markers: readonly M.editor.IMarker[]): Problem[] {
  return markers
    .filter((m) => m.severity >= 4)
    .map((m): Problem => ({
      sev: m.severity >= 8 ? "error" : "warning",
      line: m.startLineNumber,
      col: m.startColumn,
      message: m.message,
      source: m.source || "",
    }))
    .sort((a, b) => (a.sev === b.sev ? a.line - b.line : a.sev === "error" ? -1 : 1));
}

export function setupEditorStatusBar(refs: StatusBarRefs, r: StatusBarCallbacks) {
  const {
    settings,
    activeTabPath,
    splitView,
    activePane,
    showEditor,
    isEditorDirty,
    monacoRef,
    models,
    fileFormats,
  } = refs;
  const statusCursor = ref({ line: 1, col: 1 });
  const statusLineCount = ref(0);
  const statusEol = ref("LF");
  const selectedCount = ref(0);
  const statusSelection = computed(() =>
    selectedCount.value ? t("editor:status.selected", { count: selectedCount.value }) : "",
  );
  const statusModelIndent = ref<{ spaces: boolean; size: number } | null>(null);
  const activeProblems = ref<Problem[]>([]);
  const showProblems = ref(false);

  /** In split view, the bar follows the focused pane. */
  const followedEditor = (): M.editor.ICodeEditor | null =>
    splitView.value && activePane.value === "right" && monacoRef.instance2
      ? monacoRef.instance2
      : monacoRef.instance;

  function _updateStatusExtras(): void {
    const ed = followedEditor();
    const model = ed?.getModel();
    if (!ed || !model) return;
    try {
      statusEol.value = model.getEOL() === "\r\n" ? "CRLF" : "LF";
      const o = model.getOptions();
      statusModelIndent.value = {
        spaces: o.insertSpaces,
        size: o.insertSpaces ? o.indentSize || o.tabSize : o.tabSize,
      };
      let n = 0;
      for (const sel of ed.getSelections() ?? []) n += model.getValueLengthInRange(sel);
      selectedCount.value = n;
    } catch (err) {
      log.debug("[editor] status extras skipped:", err);
    }
  }

  function _updateStatusFromEditor(): void {
    const ed = followedEditor();
    if (!ed) return;
    try {
      const pos = ed.getPosition();
      if (pos) statusCursor.value = { line: pos.lineNumber, col: pos.column };
      const model = ed.getModel();
      if (model) statusLineCount.value = model.getLineCount();
    } catch (err) {
      log.debug("[editor] status cursor skipped:", err);
    }
    _updateStatusExtras();
  }

  function _detectIndentation(model: M.editor.ITextModel | null | undefined): void {
    if (!model) return;
    try {
      const s = settings.value || {};
      model.detectIndentation(
        s.editor_insert_spaces !== false,
        Math.max(1, Math.min(8, Number(s.editor_tab_size) || 4)),
      );
    } catch (err) {
      log.debug("[editor] indentation detection skipped:", err);
    }
  }

  /** Explicit line-ending conversion: undoable, the tab becomes modified. */
  function toggleEol(): void {
    const model = monacoRef.instance?.getModel();
    const path = activeTabPath.value;
    const monaco = window.monaco;
    if (!model || !path || !monaco || r.readOnly(path)) return;
    try {
      const toCrlf = model.getEOL() !== "\r\n";
      model.pushEOL(toCrlf ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF);
      r.refreshDirty();
      if (activeTabPath.value === path) isEditorDirty.value = r.isDirty(path);
      _updateStatusExtras();
      const eol = toCrlf ? "CRLF" : "LF";
      r.toast(t("editor:status.eol_changed", { eol }));
    } catch (err) {
      log.debug("[editor] line ending change skipped:", err);
    }
  }

  function _refreshProblems(): void {
    const p = activeTabPath.value;
    const monaco = window.monaco;
    const model = p ? models[p] : undefined;
    if (!p || !model || !r.modelOk(p) || !monaco) {
      activeProblems.value = [];
    } else {
      try {
        activeProblems.value = problemsOf(monaco.editor.getModelMarkers({ resource: model.uri }));
      } catch (err) {
        log.warnThrottled(
          "editor:problems read",
          "[editor] problems list unavailable:",
          err instanceof Error ? err.name : "error",
        );
        activeProblems.value = [];
      }
    }
    if (!activeProblems.value.length) showProblems.value = false;
  }

  function goToProblem(problem: Problem | null | undefined): void {
    showProblems.value = false;
    const ed = monacoRef.instance;
    if (!ed || !problem) return;
    const pos = { lineNumber: problem.line, column: problem.col || 1 };
    try {
      ed.setPosition(pos);
      ed.revealPositionInCenter(pos);
      ed.focus();
    } catch (err) {
      log.debug("[editor] cursor jump skipped:", err);
    }
  }

  const statusLanguage = computed(() => {
    const p = activeTabPath.value;
    return p ? languageOf(p) : "plaintext";
  });
  /** Detected indentation of the file, else the one from the settings. */
  const statusIndent = computed(() => {
    const s = settings.value || {};
    const m = statusModelIndent.value;
    const size = m ? m.size : Math.max(1, Math.min(8, Number(s.editor_tab_size) || 4));
    const spaces = m ? m.spaces : s.editor_insert_spaces !== false;
    return spaces ? t("editor:status.indent_spaces", { size }) : t("editor:status.indent_tabs", { size });
  });
  const activeFormat = (): DiskFormat | undefined => fileFormats[activeTabPath.value ?? ""];
  const statusEncoding = computed(() => {
    const f = activeFormat();
    if (!f) return "UTF-8";
    return f.lossy ? t("editor:status.non_utf8") : f.bom ? "UTF-8 BOM" : "UTF-8";
  });
  const statusEolMixed = computed(() => {
    const f = activeFormat();
    return !!f && (f.eol === "mixed" || f.eol === "cr");
  });
  const problemCounts = computed(() => ({
    errors: activeProblems.value.filter((x) => x.sev === "error").length,
    warnings: activeProblems.value.filter((x) => x.sev === "warning").length,
  }));

  watch(showEditor, (v) => {
    if (v && monacoRef.instance) _updateStatusFromEditor();
  });
  watch(activeTabPath, () => {
    void nextTick(_refreshProblems);
  });

  return {
    statusCursor,
    statusLineCount,
    statusLanguage,
    statusIndent,
    statusEol,
    statusSelection,
    statusEncoding,
    statusEolMixed,
    toggleEol,
    activeProblems,
    showProblems,
    problemCounts,
    goToProblem,
    _updateStatusFromEditor,
    _updateStatusExtras,
    _detectIndentation,
    _refreshProblems,
  };
}

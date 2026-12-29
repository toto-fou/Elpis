// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/ai.ts — inline completion (FIM) at the cursor and AI actions on the selection, via /api/llm/infill. */
import type { Ref } from "vue";
import type * as M from "monaco-editor";
import { z } from "zod";

import { englishName } from "@elpis/i18n";
import { activeLanguage, t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { log } from "../../platform/log";
import type { HttpClient } from "../../platform/http/client";
import { reportFailure } from "../../platform/http/result";
import { withAdvice } from "./failure";

export interface EditorContextMenu {
  show: boolean;
  x: number;
  y: number;
  hasSelection: boolean;
  selectionText: string;
  lineCount: number;
}

export interface AiProposal {
  model: M.editor.ITextModel;
  versionId: number;
  range: M.IRange;
  text: string;
  label: string;
}

export interface AiRefs {
  readonly monacoRef: { instance: M.editor.ICodeEditor | null };
  fimLoading: Ref<boolean>;
  fimGhostText: Ref<string>;
  editorCtxMenu: Ref<EditorContextMenu>;
  activeTabPath: Ref<string | null>;
  editorFilePath: Ref<string>;
}

interface AiContext {
  showToast(message: string, type?: string): void;
  http: HttpClient;
  readonly availableModels?: Ref<string[]> | null | undefined;
  readonly activeModelIds?: Ref<string[]> | null | undefined;
}

interface AiCallbacks {
  closeEditorCtxMenu(): void;
  _getLang(path: string): string;
  proposeEdit(p: AiProposal): boolean;
}

interface CommentStyle {
  line: string | null;
  block: [string, string] | null;
}

const fillSchema = z.looseObject({
  ok: z.boolean().optional(),
  content: z.string().optional(),
  error: z.string().optional(),
  hint: z.string().optional(),
});

const HASH_COMMENT_LANGS = [
  "python",
  "ruby",
  "shell",
  "bash",
  "r",
  "perl",
  "yaml",
  "dockerfile",
  "makefile",
  "toml",
  "ini",
  "powershell",
  "coffeescript",
  "julia",
  "robotframework",
];

/** Comment style of a Monaco language (line, block). */
export function commentStyle(lang: string): CommentStyle {
  if (HASH_COMMENT_LANGS.includes(lang)) return { line: "# ", block: null };
  if (lang === "sql") return { line: "-- ", block: ["/* ", " */"] };
  if (lang === "lua") return { line: "-- ", block: ["--[[ ", " ]]"] };
  if (["html", "xml", "svg", "markdown", "vue", "razor", "handlebars"].includes(lang))
    return { line: null, block: ["<!-- ", " -->"] };
  if (["css", "scss", "less"].includes(lang)) return { line: null, block: ["/* ", " */"] };
  if (lang === "plaintext") return { line: "", block: null };
  return { line: "// ", block: ["/* ", " */"] };
}

/** Instruction written as a comment before the prefix: the task is inferred from the last lines before the cursor. */
export function fimInstruction(prefix: string, lang: string, fileName: string): string {
  const commentOpen = ["python", "ruby", "shell", "bash", "r", "perl", "yaml"].includes(lang)
    ? "# "
    : ["html", "xml", "svg"].includes(lang)
      ? "<!-- "
      : ["css", "scss", "less"].includes(lang)
        ? "/* "
        : lang === "lua" || lang === "sql"
          ? "-- "
          : "// ";
  const close: Readonly<Record<string, string>> = {
    html: "-->",
    xml: "-->",
    svg: "-->",
    css: "*/",
    scss: "*/",
    less: "*/",
  };
  const commentClose = close[lang] ?? "";
  const lastLines = prefix
    .split("\n")
    .slice(-8)
    .map((x) => x.trimEnd());
  const lastLine = (lastLines[lastLines.length - 1] || "").trim();
  const prevLine = (lastLines[lastLines.length - 2] || "").trim();
  let task = "Continue writing the code naturally from cursor.";
  if (/:\s*$/.test(lastLine) && ["python", "ruby"].includes(lang)) {
    task = "Write the body of this block/function. Use proper indentation.";
  } else if (/\{\s*$/.test(lastLine)) {
    task = "Write the body of this block/function.";
  } else if (/^\s*$/.test(lastLine) && /^(#|\/\/|\/\*|--)/.test(prevLine)) {
    task = "Write the code described by the comment above.";
  } else if (
    /^\s*(def |function |async function|class |const |let |var |public |private )/.test(lastLine) &&
    /:\s*$|{\s*$/.test(lastLine)
  ) {
    task = "Implement this function/class completely.";
  } else if (/^\s*(import|from|require|use |using )/.test(lastLine)) {
    task = "Continue the imports, then write the code.";
  } else if (/return\s*$/.test(lastLine)) {
    task = "Complete the return statement with the appropriate value.";
  }
  return (
    commentOpen +
    "[" +
    fileName +
    " | " +
    lang +
    "] " +
    task +
    " Only output raw code, no markdown, no explanation." +
    (commentClose ? " " + commentClose : "") +
    "\n"
  );
}

/** Cleans a completion (code fences, echoed instruction, preamble); `null` if the model looped. */
export function cleanCompletion(raw: string): string | null {
  let r = raw
    .trimEnd()
    .replace(/^```[\w]*\n?/gm, "")
    .replace(/\n?```$/gm, "");
  r = r
    .split("\n")
    .filter((line) => {
      const trimmed = line.trim();
      if (!trimmed) return true;
      if (
        /^\s*(\/\/|#|--|\/\*)\s*\[.*\|\s*(python|javascript|html|css|typescript|shell|ruby|go|rust|java|c\b|cpp|php|sql)/i.test(
          line,
        )
      )
        return false;
      return !/^(Here|Voici|Note:|Explanation:|This (code|function)|The (code|function)|I ('ll|will)|Let me)/i.test(
        trimmed,
      );
    })
    .join("\n");
  const lines = r.split("\n");
  if (lines.length > 4) {
    const freq = new Map<string, number>();
    for (const x of lines) {
      const k = x.trim();
      if (k) freq.set(k, (freq.get(k) ?? 0) + 1);
    }
    if (Math.max(...freq.values()) >= 4) return null;
  }
  return r.trimEnd();
}

/** First model that is both loaded and available, else the first available one. */
export function pickModel(ctx: Pick<AiContext, "availableModels" | "activeModelIds">): string | null {
  const available = ctx.availableModels?.value ?? [];
  const loaded = ctx.activeModelIds?.value ?? [];
  return loaded.find((id) => available.includes(id)) || available[0] || null;
}

/** Text the model puts between a prefix and a suffix. */
export function requestFill(http: HttpClient, prefix: string, suffix: string, model: string) {
  return http.request(
    "/api/llm/infill",
    { method: "POST" },
    { json: { input_prefix: prefix, input_suffix: suffix, model }, schema: fillSchema },
  );
}

export function setupEditorFimAi(refs: AiRefs, ctx: AiContext, r: AiCallbacks) {
  const { monacoRef, fimLoading, fimGhostText, editorCtxMenu, activeTabPath, editorFilePath } = refs;
  const { showToast, http } = ctx;

  /** The result (2 to 10 s) only applies to the original model, unchanged in the meantime; true if the target is stale. */
  function isStale(model: M.editor.ITextModel, version: number, cancelledLabel: string): boolean {
    if (monacoRef.instance?.getModel() !== model) {
      showToast(t("editor:ai.file_changed", { cancelled: cancelledLabel }), "warning");
      return true;
    }
    if (model.getVersionId() !== version) {
      showToast(t("editor:ai.doc_changed", { cancelled: cancelledLabel }), "warning");
      return true;
    }
    return false;
  }

  async function editorCtxComplete(): Promise<void> {
    r.closeEditorCtxMenu();
    if (fimLoading.value) return;
    const modelId = pickModel(ctx);
    if (!modelId) {
      showToast(t("editor:ai.no_model_loaded"), "warning");
      return;
    }
    await complete(modelId);
  }

  async function complete(modelId: string): Promise<void> {
    const ed = monacoRef.instance;
    const monaco = window.monaco;
    if (!ed || !monaco) return;
    const model = ed.getModel();
    const pos = ed.getPosition();
    if (!model || !pos) return;
    const path = activeTabPath.value || editorFilePath.value || "";
    const lang = r._getLang(path);
    const name = path.split("/").pop() || "untitled";
    const CONTEXT = 200;
    const start = Math.max(1, pos.lineNumber - CONTEXT);
    const end = Math.min(model.getLineCount(), pos.lineNumber + CONTEXT);
    const offset = model.getOffsetAt(pos);
    const version = model.getVersionId();
    const rawPrefix = model.getValueInRange(new monaco.Range(start, 1, pos.lineNumber, pos.column));
    const suffix = model.getValueInRange(
      new monaco.Range(pos.lineNumber, pos.column, end, model.getLineLength(end) + 1),
    );
    const prefix = fimInstruction(rawPrefix, lang, name) + rawPrefix;

    fimLoading.value = true;
    fimGhostText.value = "";
    showToast(t("editor:ai.completing"), "info");
    try {
      const response = await requestFill(http, prefix, suffix, modelId);
      if (response.type !== "ok") {
        reportFailure(showToast, response, withAdvice(t("editor:ai.completion_failed")));
        return;
      }
      const data = response.value;
      if (!data.ok || !data.content) {
        showToast(data.error || data.hint || t("editor:git.no_suggestion"), "warning");
        return;
      }
      const result = cleanCompletion(data.content);
      if (result === null) {
        showToast(t("editor:ai.model_looped"), "warning");
        return;
      }
      if (!result) {
        showToast(t("editor:git.no_suggestion"), "warning");
        return;
      }
      if (isStale(model, version, t("editor:ai.completion_cancelled"))) return;
      const p = model.getPositionAt(offset);
      ed.executeEdits("fim-insert", [
        { range: new monaco.Range(p.lineNumber, p.column, p.lineNumber, p.column), text: result },
      ]);
      const after = model.getPositionAt(offset + result.length);
      ed.setPosition(after);
      ed.revealPositionInCenter(after);
      showToast(t("editor:ai.completion_inserted"));
    } catch (err) {
      log.warn("[editor] completion failed:", err);
      showToast(withAdvice(t("editor:ai.completion_failed")), "error");
    } finally {
      fimLoading.value = false;
      monacoRef.instance?.focus();
    }
  }

  const LABELS: Readonly<Record<string, TextKey>> = {
    comment: "editor:ai.labels.comment",
    refactor: "editor:ai.labels.refactor",
    optimize: "editor:ai.labels.optimize",
    explain: "editor:ai.labels.explain",
    bugs: "editor:ai.labels.bugs",
    docstring: "editor:ai.labels.docstring",
    tests: "editor:ai.labels.tests",
  };

  async function editorCtxRunAI(action: string): Promise<void> {
    const ed = monacoRef.instance;
    const monaco = window.monaco;
    if (!ed || !monaco) return;
    const model = ed.getModel();
    if (!model) return;
    const code = editorCtxMenu.value.selectionText;
    const sel = ed.getSelection();
    r.closeEditorCtxMenu();
    if (!code || !sel) return;
    const version = model.getVersionId();
    const modelId = pickModel(ctx);
    if (!modelId) {
      showToast(t("editor:git.no_model"), "warning");
      return;
    }
    const CONTEXT = 150;
    const start = Math.max(1, sel.startLineNumber - CONTEXT);
    const end = Math.min(model.getLineCount(), sel.endLineNumber + CONTEXT);
    const before = model.getValueInRange(new monaco.Range(start, 1, sel.startLineNumber, sel.startColumn));
    const after = model.getValueInRange(
      new monaco.Range(sel.endLineNumber, sel.endColumn, end, model.getLineLength(end) + 1),
    );
    const lang = r._getLang(activeTabPath.value || editorFilePath.value || "");
    const style = commentStyle(lang);
    const block = style.block ?? ["", ""];
    const wrap = (txt: string): string => (style.line != null ? style.line + txt : block[0] + txt + block[1]);
    const asComment = (src: string): string =>
      style.line != null
        ? src
            .split("\n")
            .map((x) => style.line + x)
            .join("\n")
        : block[0] + "\n" + src + "\n" + block[1];
    const indent = (/^[ \t]*/.exec(code) ?? [""])[0];
    const linePrefix = style.line != null ? style.line : "";
    function blockComment(title: string, body: string): string {
      const lines = String(body || "")
        .replace(/\s+$/, "")
        .split("\n");
      if (style.line != null) {
        const marker = style.line;
        return (
          indent +
          marker +
          title +
          "\n" +
          lines.map((x) => indent + (x.startsWith(marker.trim()) ? x : marker + x)).join("\n") +
          "\n"
        );
      }
      const [open, close] = block;
      if (open.trim() === "/*") {
        return (
          indent +
          "/*\n" +
          indent +
          " * " +
          title +
          "\n" +
          lines.map((x) => indent + " * " + x.replace(/^\s*\*\s?/, "")).join("\n") +
          "\n" +
          indent +
          " */\n"
        );
      }
      return (
        indent +
        open.trim() +
        "\n" +
        indent +
        title +
        "\n" +
        lines.map((x) => indent + x).join("\n") +
        "\n" +
        indent +
        close.trim() +
        "\n"
      );
    }
    const rangeAt = (p: M.IPosition): M.IRange =>
      new monaco.Range(p.lineNumber, p.column, p.lineNumber, p.column);
    const selEnd = { lineNumber: sel.endLineNumber, column: sel.endColumn };
    const lineStart = { lineNumber: sel.startLineNumber, column: 1 };

    // The model writes in the interface's language; its instructions stay in English.
    const language = englishName(activeLanguage.value);
    let prefix: string;
    let suffix: string;
    let apply: (result: string) => { range: M.IRange; text: string };
    switch (action) {
      case "comment":
      case "refactor":
      case "optimize": {
        const what: readonly [string, string] = (
          {
            comment: [
              "to comment",
              `Commented version (explanatory comments added, written in ${language}):`,
            ],
            refactor: [
              "to refactor",
              `Refactored version (cleaner, readable, maintainable; comments in ${language}):`,
            ],
            optimize: ["to optimize", `Optimized version (better performance; comments in ${language}):`],
          } as const
        )[action];
        prefix =
          before +
          "\n" +
          wrap("Original code " + what[0] + ":") +
          "\n" +
          asComment(code) +
          "\n" +
          wrap(what[1]) +
          "\n";
        suffix = after;
        apply = (x) => ({ range: sel, text: x });
        break;
      }
      case "explain":
        prefix =
          before + "\n" + wrap(`EXPLANATION of the code below (written in ${language}):`) + "\n" + linePrefix;
        suffix = "\n" + code + after;
        apply = (x) => ({
          range: rangeAt(lineStart),
          text: blockComment(t("editor:ai.heading.explanation"), x),
        });
        break;
      case "bugs":
        prefix =
          before +
          code +
          "\n" +
          wrap(`BUG ANALYSIS of the code above (written in ${language}):`) +
          "\n" +
          linePrefix;
        suffix = "\n" + after;
        apply = (x) => ({
          range: rangeAt(selEnd),
          text: "\n" + blockComment(t("editor:ai.heading.bugs"), x).replace(/\n$/, ""),
        });
        break;
      case "docstring":
        if (lang === "python") {
          const firstLine = model.getLineContent(sel.startLineNumber);
          const innerIndent = (/^\s*/.exec(firstLine) ?? [""])[0] + "    ";
          const lineEnd = { lineNumber: sel.startLineNumber, column: firstLine.length + 1 };
          prefix = before + firstLine + "\n" + innerIndent + '"""\n' + innerIndent;
          suffix = "\n" + innerIndent + '"""\n' + code.split("\n").slice(1).join("\n") + after;
          apply = (x) => ({
            range: rangeAt(lineEnd),
            text:
              "\n" +
              innerIndent +
              '"""\n' +
              String(x)
                .replace(/\s+$/, "")
                .split("\n")
                .map((y) => innerIndent + y.trim())
                .join("\n") +
              "\n" +
              innerIndent +
              '"""',
          });
        } else if (style.block && style.block[0].trim() === "/*") {
          prefix = before + indent + "/**\n" + indent + " * ";
          suffix = "\n" + indent + " */\n" + code + after;
          apply = (x) => ({
            range: rangeAt(lineStart),
            text:
              indent +
              "/**\n" +
              String(x)
                .replace(/\s+$/, "")
                .split("\n")
                .map((y) => indent + " * " + y.replace(/^\s*\*\s?/, ""))
                .join("\n") +
              "\n" +
              indent +
              " */\n",
          });
        } else {
          prefix =
            before +
            "\n" +
            wrap(`Documentation of the code below (written in ${language}):`) +
            "\n" +
            linePrefix;
          suffix = "\n" + code + after;
          apply = (x) => ({
            range: rangeAt(lineStart),
            text: blockComment(t("editor:ai.heading.documentation"), x),
          });
        }
        break;
      case "tests":
        prefix =
          before + code + "\n\n\n" + wrap(`Unit tests for the code above (comments in ${language}):`) + "\n";
        suffix = after;
        apply = (x) => ({
          range: rangeAt(selEnd),
          text: "\n\n\n" + wrap(t("editor:ai.heading.tests")) + "\n" + String(x).replace(/\s+$/, "") + "\n",
        });
        break;
      default:
        return;
    }

    fimLoading.value = true;
    showToast(t("editor:ai.running"), "info");
    try {
      const response = await requestFill(http, prefix, suffix, modelId);
      if (response.type !== "ok") {
        reportFailure(showToast, response, withAdvice(t("editor:ai.action_failed")));
        return;
      }
      const data = response.value;
      if (!data.ok || !data.content) {
        showToast(data.error || t("editor:ai.no_result"), "warning");
        return;
      }
      const result = data.content.replace(/^```[\w-]*\n?/, "").replace(/\n?```\s*$/, "");
      if (isStale(model, version, t("editor:ai.action_cancelled"))) return;
      const edit = apply(result);
      const shown = r.proposeEdit({
        model,
        versionId: version,
        range: edit.range,
        text: edit.text,
        label: t(LABELS[action] ?? "editor:ai.labels.proposal"),
      });
      if (shown) {
        showToast(t("editor:ai.proposal_ready"));
        return;
      }
      ed.executeEdits("ai-infill", [{ range: edit.range, text: edit.text }]);
      showToast(t("editor:ai.applied"));
    } catch (err) {
      log.warn("[editor] AI edit failed:", err);
      showToast(withAdvice(t("editor:ai.action_failed")), "error");
    } finally {
      fimLoading.value = false;
      monacoRef.instance?.focus();
    }
  }

  return { editorCtxComplete, editorCtxRunAI };
}

// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/automation.ts — Automation Studio: the Python code (elpis_auto runtime) is the document; action recording, block palette, AI help, run on the target machine, report and repair, persistence in the sandbox. */
import { computed, ref } from "vue";

import {
  API_CHEATSHEET,
  DEFAULT_TIMEOUT_MS,
  actionStep,
  applyIdentity,
  deleteLineAt,
  elseInsertPoint,
  ensureTimeoutVar,
  extractPythonBlock,
  insertLinesAt,
  makeStep,
  outlineFromCode,
  readTimeoutValue,
  scriptSkeleton,
  setTimeoutValue,
  stepLines,
  timeoutDeclared,
  usesTimeoutVar,
} from "../../models/automation-model.ts";
import type { AutomationStep, OutlineLine } from "../../models/automation-model.ts";
import {
  anchorFromElement,
  diffElements,
  frameEffect,
  isWindowRole,
  realName,
  resolvePath,
  resultOk,
  scenarioStepFromAct,
  scenarioStepFromDirect,
} from "../../models/scenario-model.ts";
import type { Anchor, UiElement, ScenarioStep } from "../../models/scenario-model.ts";
import { compareText } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { DirectAction, StudioChatSurface } from "./mini-chat.ts";
import { dragHandle } from "./menu.ts";
import type { StudioMenuSurface } from "./menu.ts";
import type { DesktopReader } from "./api.ts";

type Dict = Record<string, unknown>;

/** Minimal code editor (Monaco or equivalent): only the methods used here. */
export interface PythonEditor {
  getValue(): string;
  setValue(v: string): void;
  getModel(): {
    getValue(): string;
    getEOL(): string;
    getPositionAt(o: number): { lineNumber: number; column: number };
  } | null;
  executeEdits(source: string, edits: unknown[]): unknown;
  pushUndoStop(): void;
  getPosition(): { lineNumber: number; column: number } | null;
  setPosition(p: { lineNumber: number; column: number }): void;
  onDidChangeModelContent(cb: () => void): unknown;
  onDidChangeCursorPosition(cb: (e: { position: { lineNumber: number } }) => void): unknown;
  revealLineInCenterIfOutsideViewport(l: number): void;
  revealLineInCenter(l: number): void;
  focus(): void;
  dispose(): void;
}

export interface MonacoMinimal {
  editor: { create(el: HTMLElement, options: Dict): PythonEditor };
}

export interface StudioAutomationContext {
  showToast?: (
    message: string,
    type?: string,
    opts?: { duration?: number; actionLabel?: string; onAction?: () => void },
  ) => void;
  openConfirm?: (heading: string, body: string, danger?: boolean) => Promise<boolean>;
  fetchAuth: (url: string, init?: RequestInit, soft?: boolean) => Promise<Response | null>;
  readJson?: DesktopReader;
  currentModelId?: () => string | null;
  currentConnectorId?: () => string | number | null;
  /** Monaco loader, when `window.monaco` is not already set. */
  loadMonaco?: () => Promise<MonacoMinimal>;
}

export type AutoDialog = Partial<
  Pick<
    StudioChatSurface,
    "registerStudioRecorder" | "askStudioText" | "studioCtxMenu" | "studioTab" | "closeStudioCtx"
  >
>;
export type AutoMenu = Partial<
  Pick<
    StudioMenuSurface,
    | "selectedTarget"
    | "studioTargets"
    | "studioMonitor"
    | "studioElements"
    | "studioFrame"
    | "selectedElement"
    | "selectStudioElement"
  >
>;

export interface ScriptSandbox {
  slug: string;
  name: string;
  path: string;
  size?: number;
}

export interface AutoRun {
  run_id: string;
  target: string;
  running: boolean;
  code: number | null;
  report: RunReport | null;
  log: unknown[];
  summary: string;
  error: string;
  mode: string;
  started: number;
  sent_code: string;
  matrix?: RunMatrix | null;
  warning?: string;
  poll_errors?: number;
  report_dir?: string;
}

export interface ReportStep extends Dict {
  line?: number;
  index?: number;
  label?: string;
  error?: string;
  ok?: boolean;
  dry?: boolean;
  ms?: number;
  method?: string;
  waited_ms?: number;
  resolved_by?: string;
  screenshot?: string;
  trace_png?: string;
  healed?: { suggest?: string } & Dict;
  trace_tree?: string;
}

export interface RunReport extends Dict {
  summary?: string;
  steps?: ReportStep[];
  healed?: unknown[];
}

export interface MachineResult {
  target?: string;
  ok?: boolean;
  summary?: string;
  message?: string;
  error?: string;
  duration_s?: number;
}

export interface RunMatrix extends Dict {
  results?: MachineResult[];
}

const RAIL_DEFAULT = 560;
const RAIL_MIN = 420;
const CODE_PCT_DEFAULT = 50;
const WAIT_DEFAULT_S = Math.round(DEFAULT_TIMEOUT_MS / 1000);
const WAIT_MAX_S = 3600;
const FOLDER = "automations";

const COMPOSE_PREFIX = [
  "[Script composition mode: your actions are RECORDED as Python lines.]",
  "Work STEP BY STEP: one action at a time, then observe (desktop_observe) to check its effect before the next one.",
  "Target the exposed elements (auto_id, otherwise name + role); do not invent any element; if a step fails, say so and propose another way.",
  "At the end, summarize the steps completed.",
].join("\n");

function readNumber(storageKey: string, fallbackValue: number): number {
  try {
    const v = Number(localStorage.getItem(storageKey));
    return isFinite(v) && v > 0 ? v : fallbackValue;
  } catch {
    return fallbackValue;
  }
}
function writeNumber(storageKey: string, v: number): void {
  try {
    localStorage.setItem(storageKey, String(Math.round(v)));
  } catch {
    /* private or full storage */
  }
}

const jsonOrEmpty = async (r: Response | null): Promise<Dict> =>
  r ? ((await r.json().catch(() => ({}))) as Dict) : {};

/** Elements attached to a `desktop_act` result: the server cuts `result` at 2000 characters, so `ev.desktop` is read first. */
function elementsOf(ev: Dict | null | undefined): UiElement[] {
  if (!ev) return [];
  const d = ev["desktop"] as Dict | undefined;
  if (d && Array.isArray(d["elements"])) return d["elements"] as UiElement[];
  let obj = ev["result"];
  if (typeof obj === "string") {
    try {
      obj = JSON.parse(obj);
    } catch {
      return [];
    }
  }
  const pool = obj && typeof obj === "object" ? (obj as Dict)["elements"] : null;
  return Array.isArray(pool) ? (pool as UiElement[]) : [];
}

function sigOf(result: unknown): string {
  if (!result) return "";
  if (typeof result === "object") return String((result as Dict)["sig"] || "");
  try {
    return String(((JSON.parse(String(result)) as Dict) || {})["sig"] || "");
  } catch {
    return "";
  }
}
function sigOfEvent(ev: Dict | null | undefined): string {
  const d = ev && (ev["desktop"] as Dict | undefined);
  return (d && String(d["sig"] || "")) || sigOf(ev && ev["result"]);
}

function slugOf(name: string): string {
  return (
    String(name || "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "automatisation"
  );
}

function walkItems(items: unknown, acc: Dict[]): Dict[] {
  for (const it of (items as Dict[] | null | undefined) || []) {
    if (!it) continue;
    if (Array.isArray(it["children"])) walkItems(it["children"], acc);
    else acc.push(it);
  }
  return acc;
}

const elementsLabel = (pool: readonly UiElement[]): string =>
  pool
    .slice(0, 80)
    .map((e) => `- ${e.role || "?"} · ${e.label || ""}${e.auto_id ? ` · ${e.auto_id}` : ""}`)
    .join("\n") || "- (no capture)";

export function createStudioAutomation(
  ctx: StudioAutomationContext,
  studioMenu: AutoMenu | null | undefined,
  studioChat: AutoDialog | null | undefined,
) {
  const { fetchAuth } = ctx;
  const readJson: DesktopReader = ctx.readJson ?? ((r) => jsonOrEmpty(r));
  const toast = (m: string, type?: string): void => ctx.showToast?.(m, type);
  const menu: AutoMenu = studioMenu || {};
  const chat: AutoDialog = studioChat || {};

  const autoCode = ref("");
  const autoName = ref("");
  const autoRecording = ref(false);
  const autoIgnored = ref(0);
  const autoScripts = ref<ScriptSandbox[]>([]);
  const autoListOpen = ref(true);
  const autoSaving = ref(false);
  const autoLoading = ref(false);
  const autoCurrent = ref("");
  const autoDirty = ref(false);
  const autoEditorReady = ref(false);
  const autoCursorLine = ref(-1);
  const autoAiPrompt = ref("");
  const autoAiBusy = ref(false);
  const autoAiLast = ref("");
  const autoHelpOpen = ref(false);
  const autoClearArmed = ref(false);

  interface PendingAction {
    args: Dict;
    before: UiElement[];
  }
  let pendingArgs: Dict | null = null;
  let beforeAction: UiElement[] = [];
  // Several `desktop_act` calls go out in the same turn (all calls before the results): attributed by call_id.
  const pendingActions = new Map<string, PendingAction>();

  const autoComposeOn = ref(false);
  let composeArmed = false;
  function toggleAutoCompose(): void {
    autoComposeOn.value = !autoComposeOn.value;
    if (autoComposeOn.value) {
      composeArmed = !autoRecording.value;
      if (!autoRecording.value) toggleAutoRecording();
      if (chat.studioTab) chat.studioTab.value = "assistant";
    } else if (composeArmed && autoRecording.value) {
      toggleAutoRecording();
      composeArmed = false;
    }
  }
  let lastSig = "";
  let armTimer: ReturnType<typeof setTimeout> | null = null;
  let codeEditor: PythonEditor | null = null;
  let editorEl: HTMLElement | null = null;
  let aiAbort: AbortController | null = null;
  let skipChange = false;

  const autoRailWidth = ref(readNumber("studioRailWidth", RAIL_DEFAULT));
  const autoCodePct = ref(readNumber("studioCodePct", CODE_PCT_DEFAULT));
  function autoSetRailWidth(px?: unknown, windowWidth?: number): number {
    const vw = Number(windowWidth || (typeof window !== "undefined" && window.innerWidth) || 1600);
    const max = Math.max(RAIL_MIN, vw - 360);
    autoRailWidth.value = Math.round(Math.max(RAIL_MIN, Math.min(max, Number(px) || RAIL_DEFAULT)));
    return autoRailWidth.value;
  }
  function autoSetCodePct(pct: unknown): number {
    autoCodePct.value = Math.round(Math.max(15, Math.min(85, Number(pct) || CODE_PCT_DEFAULT)));
    return autoCodePct.value;
  }
  function autoRailReset(): void {
    autoSetRailWidth(RAIL_DEFAULT);
    writeNumber("studioRailWidth", autoRailWidth.value);
  }

  const prefWait = ref(readNumber("studioWaitSec", WAIT_DEFAULT_S));
  const autoWaitSec = computed(() => {
    const v = readTimeoutValue(autoCode.value);
    return v != null && v > 0 ? v : prefWait.value;
  });
  function autoSetWaitSec(v: unknown): number {
    const n = Math.round(Number(v));
    const sec = isFinite(n) && n > 0 ? Math.min(WAIT_MAX_S, n) : WAIT_DEFAULT_S;
    prefWait.value = sec;
    writeNumber("studioWaitSec", sec);
    if (autoCode.value) {
      const nextSlot = setTimeoutValue(autoCode.value, sec);
      if (nextSlot !== autoCode.value) {
        writeCode(nextSlot, true);
        autoDirty.value = true;
      } else if (readTimeoutValue(autoCode.value) == null && timeoutDeclared(autoCode.value)) {
        toast(t("studio:auto.timeout_computed"), "error");
      }
    }
    return sec;
  }
  /** A block using `TIMEOUT` in a script that does not declare it: declare it (else NameError at the first wait); returns the number of lines added. */
  function ensureTimeout(): number {
    const code = String(autoCode.value || "");
    if (timeoutDeclared(code) || !usesTimeoutVar(code)) return 0;
    const nextSlot = ensureTimeoutVar(code, prefWait.value);
    if (nextSlot === code) return 0;
    writeCode(nextSlot, true);
    autoDirty.value = true;
    return nextSlot.split("\n").length - code.split("\n").length;
  }
  const pauseMs = (): number =>
    Math.max(1, Math.min(WAIT_MAX_S, Number(autoWaitSec.value) || WAIT_DEFAULT_S)) * 1000;

  /** The editor follows the width through its automatic layout (Monaco size observer). */
  function autoRailDragStart(ev: PointerEvent): void {
    const startW = autoRailWidth.value;
    dragHandle(
      ev,
      (delta) => autoSetRailWidth(startW + delta),
      () => writeNumber("studioRailWidth", autoRailWidth.value),
    );
  }

  const activeTarget = (): string => menu.selectedTarget?.value || "";
  function osOfTarget(): string {
    const t = activeTarget();
    const hit = (menu.studioTargets?.value || []).find((x) => x && x.name === t);
    return (hit && hit.os) || "";
  }
  const monitorIndex = (): number => Number(menu.studioMonitor?.value || 0);
  const elements = (): UiElement[] => menu.studioElements?.value || [];
  const chosenElement = (): UiElement | null => menu.selectedElement?.value || null;
  const autoSlug = computed(() => slugOf(autoName.value));

  let frozenPlan: string | null = null;
  let planTimer: ReturnType<typeof setTimeout> | null = null;
  let prevPlan: OutlineLine[] = [];
  const planKick = ref(0);
  const autoOutline = computed<OutlineLine[]>(() => {
    void planKick.value;
    const rows = outlineFromCode(frozenPlan !== null ? frozenPlan : autoCode.value);
    const same =
      rows.length === prevPlan.length &&
      rows.every((r, i) => {
        const p = prevPlan[i];
        return (
          !!p &&
          p.line === r.line &&
          p.text === r.text &&
          p.indent === r.indent &&
          p.kind === r.kind &&
          p.anchor === r.anchor
        );
      });
    if (!same) prevPlan = rows;
    return prevPlan;
  });
  function releasePlan(): void {
    if (planTimer) {
      clearTimeout(planTimer);
      planTimer = null;
    }
    if (frozenPlan !== null) {
      frozenPlan = null;
      planKick.value++;
    }
  }
  const autoNeedsVision = computed(() => /s\.(wait|expect)\.text\(|s\.sees\(/.test(autoCode.value));
  const autoLineCount = computed(() => autoOutline.value.length);
  const API_HELP = API_CHEATSHEET;

  /** `reset`: another document (open, new), undo history reset; otherwise an undoable edit of only the part that changes. */
  function writeCode(code: string, keepCursor?: boolean, reset?: boolean): void {
    releasePlan();
    autoCode.value = code;
    if (!codeEditor) return;
    skipChange = true;
    try {
      const model = codeEditor.getModel ? codeEditor.getModel() : null;
      const oldCode = model ? model.getValue() : "";
      if (reset || !model || model.getEOL() !== "\n" || typeof codeEditor.executeEdits !== "function") {
        const pos = keepCursor ? codeEditor.getPosition() : null;
        codeEditor.setValue(code);
        if (pos) codeEditor.setPosition(pos);
        return;
      }
      if (oldCode === code) return;
      let a = 0;
      const max = Math.min(oldCode.length, code.length);
      while (a < max && oldCode.charCodeAt(a) === code.charCodeAt(a)) a++;
      let b = 0;
      while (
        b < max - a &&
        oldCode.charCodeAt(oldCode.length - 1 - b) === code.charCodeAt(code.length - 1 - b)
      )
        b++;
      const s = model.getPositionAt(a);
      const e = model.getPositionAt(oldCode.length - b);
      codeEditor.pushUndoStop();
      codeEditor.executeEdits("studio", [
        {
          range: {
            startLineNumber: s.lineNumber,
            startColumn: s.column,
            endLineNumber: e.lineNumber,
            endColumn: e.column,
          },
          text: code.slice(a, code.length - b),
          forceMoveMarkers: true,
        },
      ]);
      codeEditor.pushUndoStop();
    } finally {
      skipChange = false;
    }
  }
  function cursorLine(): number {
    if (codeEditor) {
      const p = codeEditor.getPosition();
      return p ? p.lineNumber - 1 : -1;
    }
    return autoCursorLine.value;
  }
  /** Inserts the lines at the cursor (see `insertLinesAt`) and puts the cursor on the last inserted line. */
  function autoInsertLines(lines: readonly string[] | null | undefined, indentOverride?: number): number {
    if (!lines || !lines.length) return -1;
    const r = insertLinesAt(autoCode.value, cursorLine(), lines, indentOverride);
    writeCode(r.code, false);
    if (lines.some((l) => /\bTIMEOUT\b/.test(l))) r.line += ensureTimeout();
    const lastIdx = r.line + lines.length - 1;
    if (codeEditor) {
      try {
        codeEditor.setPosition({ lineNumber: lastIdx + 1, column: 1e6 });
        codeEditor.revealLineInCenterIfOutsideViewport(lastIdx + 1);
      } catch {
        /* editor being unmounted */
      }
    } else {
      autoCursorLine.value = lastIdx;
    }
    autoDirty.value = true;
    return r.line;
  }
  function autoNewCode(): string {
    return scriptSkeleton({
      name: autoName.value || "automatisation",
      target: activeTarget(),
      os: osOfTarget(),
      monitor: monitorIndex(),
      timeout_s: prefWait.value || undefined,
    });
  }

  async function autoMountEditor(el: HTMLElement | null): Promise<void> {
    editorEl = el;
    if (!el || typeof window === "undefined") return;
    try {
      const win = window as unknown as { monaco?: MonacoMinimal };
      let monaco = win.monaco;
      if (!monaco) {
        if (!ctx.loadMonaco) return;
        monaco = await ctx.loadMonaco();
      }
      if (!monaco || editorEl !== el || !el.isConnected) return;
      const ed = monaco.editor.create(el, {
        value: autoCode.value,
        language: "python",
        theme: "vs-dark",
        automaticLayout: true,
        minimap: { enabled: false },
        fontSize: 12,
        lineHeight: 20,
        scrollBeyondLastLine: false,
        wordWrap: "off",
        tabSize: 4,
        insertSpaces: true,
        padding: { top: 8, bottom: 8 },
        renderWhitespace: "selection",
        lineNumbersMinChars: 3,
      });
      codeEditor = ed;
      ed.onDidChangeModelContent(() => {
        if (skipChange) return;
        if (frozenPlan === null) frozenPlan = autoCode.value;
        autoCode.value = ed.getValue();
        autoDirty.value = true;
        if (planTimer) clearTimeout(planTimer);
        planTimer = setTimeout(releasePlan, 150);
      });
      ed.onDidChangeCursorPosition((e) => {
        autoCursorLine.value = e.position.lineNumber - 1;
        focusAnchorOfLine(e.position.lineNumber - 1);
      });
      (window as unknown as { __studioEditor?: PythonEditor | null }).__studioEditor = ed;
      autoEditorReady.value = true;
    } catch {
      autoEditorReady.value = false;
    }
  }
  function autoUnmountEditor(): void {
    if (codeEditor) {
      try {
        codeEditor.dispose();
      } catch {
        /* already disposed */
      }
    }
    codeEditor = null;
    editorEl = null;
    autoEditorReady.value = false;
    if (typeof window !== "undefined")
      (window as unknown as { __studioEditor?: PythonEditor | null }).__studioEditor = null;
  }
  function autoOnTextarea(ev: Event): void {
    const t = ev && (ev.target as HTMLTextAreaElement | null);
    autoCode.value = (t && t.value) || "";
    autoDirty.value = true;
    if (t) {
      const before = String(t.value || "").slice(0, t.selectionStart || 0);
      autoCursorLine.value = before.split("\n").length - 1;
    }
  }

  /** The current line targets an element: it is highlighted on the capture. */
  function focusAnchorOfLine(i: number): void {
    const lineText = String(autoCode.value || "").split("\n")[i] || "";
    const mId = /auto_id="([^"]+)"/.exec(lineText);
    const mName = /\bname="([^"]+)"/.exec(lineText);
    const mPath = /\bpath="([^"]+)"/.exec(lineText);
    if (!mId && !mName && !mPath) return;
    const pool = elements();
    const nameOf = (e: UiElement): string => realName(e);
    const hit =
      (mId && pool.find((e) => e && e.auto_id === mId[1])) ||
      (mPath && resolvePath(pool, mPath[1])) ||
      (mName && pool.find((e) => e && String(nameOf(e)).toLowerCase() === (mName[1] ?? "").toLowerCase()));
    if (hit && menu.selectStudioElement) {
      try {
        menu.selectStudioElement(hit.id as string | number, true);
      } catch {
        /* no scene */
      }
    }
  }

  const frameSig = (): string => menu.studioFrame?.value?.sig || "";
  function recordStep(step: Partial<ScenarioStep>, sigAfter: string): void {
    const st = actionStep(step);
    st.effect = frameEffect(lastSig, sigAfter);
    const lines = stepLines(st);
    // The comment goes on the action line, not on the wait that may follow it.
    const k = (lines[0] || "").startsWith("s.snapshot(") ? 1 : 0;
    if (st.effect === "none" && lines[k]) lines[k] += "   # no visible effect when recorded";
    autoInsertLines(lines);
    if (sigAfter) lastSig = sigAfter;
  }
  if (chat.registerStudioRecorder) {
    chat.registerStudioRecorder({
      onToolCall(ev) {
        if (!autoRecording.value || !ev || ev["name"] !== "desktop_act") return;
        const pending: PendingAction = { args: (ev["args"] as Dict) || {}, before: elements().slice() };
        if (ev["call_id"]) pendingActions.set(String(ev["call_id"]), pending);
        pendingArgs = pending.args;
        beforeAction = pending.before;
      },
      onToolResult(ev) {
        if (!autoRecording.value || !ev || ev["name"] !== "desktop_act") return;
        let pending: PendingAction | null = null;
        const cid = ev["call_id"] ? String(ev["call_id"]) : "";
        if (cid && pendingActions.has(cid)) {
          pending = pendingActions.get(cid) ?? null;
          pendingActions.delete(cid);
        } else if (pendingArgs) {
          pending = { args: pendingArgs, before: beforeAction };
        }
        pendingArgs = null;
        beforeAction = [];
        if (!pending) return;
        if (!resultOk(ev["result"])) {
          autoIgnored.value++;
          return;
        }
        recordStep(
          scenarioStepFromAct({
            args: pending.args,
            elements: pending.before.length ? pending.before : elements(),
          }),
          sigOfEvent(ev),
        );
        // Compose by AI: what appeared after the action becomes a named wait (window first), never a rank.
        if (autoComposeOn.value) {
          const afterEls = elementsOf(ev);
          if (afterEls.length) {
            const addedEls = (diffElements(pending.before, afterEls).added || []).filter(
              (e) => e && (e.auto_id || realName(e) || e.label),
            );
            addedEls.sort((a, b) => (isWindowRole(b.role) ? 1 : 0) - (isWindowRole(a.role) ? 1 : 0));
            const first = addedEls[0];
            if (first) {
              autoInsertLines(
                stepLines(
                  makeStep("wait", {
                    expect: { kind: "element", anchor: anchorFromElement(first, afterEls), query: "" },
                  }),
                ),
              );
            }
          }
        }
      },
      composePrefix() {
        if (!autoComposeOn.value || !autoRecording.value) return "";
        return COMPOSE_PREFIX;
      },
      async onDirectAct(info: DirectAction) {
        if (!autoRecording.value || !info) return;
        if (!(info.result && resultOk(info.result))) {
          autoIgnored.value++;
          return;
        }
        let step: ScenarioStep;
        if (info.element) {
          step = scenarioStepFromDirect({
            op: info.op,
            element: info.element,
            args: info.args,
            elements: elements(),
          });
          // Control with no name or auto_id: a thumbnail of the capture becomes a visual fallback (image=).
          if (step.anchor && step.anchor.path && !step.anchor.auto_id && !step.anchor.label) {
            const asset = await saveThumbnail(info.element);
            if (asset) step.anchor.image = asset;
          }
        } else if (info.point) {
          step = scenarioStepFromAct({
            args: { op: info.op, x: info.point[0], y: info.point[1], ...(info.args || {}) },
            elements: [],
          });
        } else {
          step = scenarioStepFromAct({ args: { op: info.op, ...(info.args || {}) }, elements: [] });
        }
        // Launch: the window that really appeared becomes the script's wait; without a confirmed title, launch() waits alone.
        if (info.op === "launch" && step.expect && step.expect.kind === "window_ready") {
          const r = (info.result || {}) as Dict;
          if (r["found"] && r["title"]) step.expect.query = String(r["title"]);
        }
        recordStep(step, sigOf(info.result));
      },
    });
  }
  /** Crops the element's box from the displayed capture and saves it as PNG in the sandbox; returns the path relative to the script, or "". */
  async function saveThumbnail(el: UiElement): Promise<string> {
    const ASSETS = `${FOLDER}/assets`;
    try {
      const f = menu.studioFrame?.value;
      const b = el && el.box;
      if (!f || !f.imageUrl || !Array.isArray(b) || b.length < 4 || typeof document === "undefined")
        return "";
      const x1 = Math.max(0, Math.floor(b[0] ?? 0));
      const y1 = Math.max(0, Math.floor(b[1] ?? 0));
      const x2 = Math.min(f.imgW || 0, Math.ceil(b[2] ?? 0));
      const y2 = Math.min(f.imgH || 0, Math.ceil(b[3] ?? 0));
      if (x2 - x1 < 4 || y2 - y1 < 4) return "";
      const img = await new Promise<HTMLImageElement>((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = rej;
        i.src = f.imageUrl;
      });
      const cv = document.createElement("canvas");
      cv.width = x2 - x1;
      cv.height = y2 - y1;
      (cv.getContext("2d") as CanvasRenderingContext2D).drawImage(
        img,
        x1,
        y1,
        x2 - x1,
        y2 - y1,
        0,
        0,
        x2 - x1,
        y2 - y1,
      );
      const b64 = cv.toDataURL("image/png").split(",")[1] || "";
      if (!b64) return "";
      const assetName = `${String(el.id || "el").replace(/[^\w-]+/g, "_")}-${String(f.sig || "").slice(0, 6)}.png`;
      const json = { "Content-Type": "application/json" };
      try {
        await fetchAuth(
          "/api/sandbox/mkdir",
          { method: "POST", headers: json, body: JSON.stringify({ path: ASSETS }) },
          true,
        );
      } catch {
        /* already exists */
      }
      const r = await fetchAuth(
        "/api/sandbox/save",
        {
          method: "POST",
          headers: json,
          body: JSON.stringify({ path: `${ASSETS}/${assetName}`, content_b64: b64 }),
        },
        true,
      );
      return r && r.ok ? `assets/${assetName}` : "";
    } catch {
      return "";
    }
  }
  function toggleAutoRecording(): void {
    autoRecording.value = !autoRecording.value;
    pendingArgs = null;
    beforeAction = [];
    pendingActions.clear();
    if (autoRecording.value) {
      if (!autoCode.value.trim()) writeCode(autoNewCode(), false);
      autoIgnored.value = 0;
      lastSig = frameSig();
      toast(t("studio:auto.recording_on"));
    }
  }

  const anchorOf = (el?: UiElement | null): Anchor | null => {
    const e = el || chosenElement();
    return e ? anchorFromElement(e, elements()) : null;
  };
  function placeAtLine(lineText: number): void {
    if (codeEditor) {
      try {
        codeEditor.setPosition({ lineNumber: lineText + 1, column: 1e6 });
      } catch {
        /* editor unmounted */
      }
    } else autoCursorLine.value = lineText;
  }
  function autoInsertIf(type?: string, el?: UiElement | null): void {
    const cond: Dict = { type: type || "exists", query: "" };
    const a = anchorOf(el);
    if (a && type !== "text") cond["anchor"] = a;
    else cond["query"] = "…";
    if (type === "value") {
      cond["expected"] = "";
      cond["cmp"] = "partiel";
    }
    if (type === "state") cond["state"] = "checked";
    const at = autoInsertLines(stepLines(makeStep("if", { cond })));
    placeAtLine(at + 1);
  }
  /** "Else" steps out of one level: written after the end of the block that holds the cursor (or that it opens), at its indentation. */
  function autoInsertElse(): void {
    const cur = cursorLine();
    const allLines = String(autoCode.value || "").split("\n");
    const pt = elseInsertPoint(allLines, cur);
    if (!pt) {
      const indent = Math.max(0, (/^(\s*)/.exec(allLines[cur] || "")?.[1]?.length ?? 0) - 4);
      placeAtLine(autoInsertLines(["else:", "    pass"], indent) + 1);
      return;
    }
    const r = insertLinesAt(autoCode.value, pt.after, ["else:", "    pass"], pt.indent);
    writeCode(r.code, false);
    autoDirty.value = true;
    placeAtLine(r.line + 1);
  }
  function autoInsertLoop(): void {
    const at = autoInsertLines(stepLines(makeStep("loop", { times: 3 })));
    placeAtLine(at + 1);
  }
  function waitSpec(kind?: string, el?: UiElement | null): Partial<AutomationStep> {
    const a = anchorOf(el);
    const ex: Dict = { kind: kind || (a ? "element" : "stable") };
    if (a && ["element", "element_gone", "value", "value_gone", "state"].indexOf(String(ex["kind"])) >= 0) {
      ex["anchor"] = a;
      ex["query"] = a.label || "";
    } else if (
      [
        "element",
        "element_gone",
        "value",
        "value_gone",
        "state",
        "text",
        "text_gone",
        "window_ready",
      ].indexOf(String(ex["kind"])) >= 0
    ) {
      ex["query"] = "…";
    }
    if (ex["kind"] === "value" || ex["kind"] === "value_gone") {
      ex["expected"] = "…";
      ex["cmp"] = "partiel";
    }
    if (ex["kind"] === "state") ex["state"] = "checked";
    if (ex["kind"] === "count") {
      ex["op"] = ">=";
      ex["count"] = 1;
    }
    const waitObj = { expect: ex };
    return waitObj;
  }
  function autoInsertWait(kind?: string, el?: UiElement | null): void {
    autoInsertLines(stepLines(makeStep("wait", waitSpec(kind, el))));
  }
  /** Fixed pause of the "Delay" field's duration (`s.wait.seconds(N)`). */
  function autoInsertPause(): void {
    autoInsertLines(stepLines(makeStep("wait", { expect: { kind: "pause" }, timeout_ms: pauseMs() })));
  }
  function autoInsertCheck(kind?: string, el?: UiElement | null): void {
    autoInsertLines(stepLines(makeStep("check", waitSpec(kind, el))));
  }
  async function autoInsertFocus(): Promise<void> {
    const el = chosenElement();
    const guess = el && isWindowRole(el.role) ? el.label || "" : "";
    const ask = chat.askStudioText;
    const heading = ask
      ? await ask(t("studio:auto.focus_title"), guess, t("studio:auto.focus_placeholder"))
      : guess;
    if (heading == null) return;
    autoInsertLines(stepLines(makeStep("focus", { window: String(heading || "").trim() })));
  }
  async function autoInsertNote(): Promise<void> {
    const ask = chat.askStudioText;
    const text = ask ? await ask(t("studio:auto.note_title"), "", t("studio:auto.note_placeholder")) : "";
    if (text == null) return;
    autoInsertLines(stepLines(makeStep("note", { text: String(text || "").trim() })));
  }
  function autoInsertVar(el?: UiElement | null): void {
    const a = anchorOf(el);
    autoInsertLines(
      stepLines(
        makeStep("var", { name: "valeur", source: "value", anchor: a || undefined, query: a ? "" : "…" }),
      ),
    );
  }

  /** Target of the scene's context menu (the menu's element, not the current selection); closes the menu. */
  function menuTarget(): { el: UiElement | null; point: readonly number[] | null } {
    const m = chat.studioCtxMenu?.value;
    if (chat.closeStudioCtx) {
      try {
        chat.closeStudioCtx();
      } catch {
        /* menu absent */
      }
    }
    const el = (m && m.el) || null;
    const point = (m && m.point) || null;
    if (el && menu.selectStudioElement) {
      try {
        menu.selectStudioElement(el.id as string | number, true);
      } catch {
        /* no scene */
      }
    }
    const aim = { el, point };
    return aim;
  }
  /** Action line written without running it (element → exposed anchor, point → at=). */
  function writeAction(op: string, el: UiElement | null, point: readonly number[] | null, args?: Dict): void {
    let step: ScenarioStep;
    if (el) step = scenarioStepFromDirect({ op, element: el, args: args || {}, elements: elements() });
    else if (point)
      step = scenarioStepFromAct({ args: { op, x: point[0], y: point[1], ...(args || {}) }, elements: [] });
    else step = scenarioStepFromAct({ args: { op, ...(args || {}) }, elements: [] });
    autoInsertLines(stepLines(actionStep(step)));
  }
  async function ctxScript(kind: string): Promise<void> {
    const { el, point } = menuTarget();
    switch (kind) {
      case "if":
        autoInsertIf("exists", el);
        break;
      case "if_missing":
        autoInsertIf("missing", el);
        break;
      case "else":
        autoInsertElse();
        break;
      case "loop":
        autoInsertLoop();
        break;
      case "wait":
        autoInsertWait(el ? "element" : "stable", el);
        break;
      case "wait_gone":
        autoInsertWait("element_gone", el);
        break;
      case "pause":
        autoInsertPause();
        break;
      case "check":
        autoInsertCheck("element", el);
        break;
      case "check_gone":
        autoInsertCheck("element_gone", el);
        break;
      case "var":
        autoInsertVar(el);
        break;
      case "note":
        await autoInsertNote();
        break;
      case "focus":
        await autoInsertFocus();
        break;
      case "click":
        writeAction("click", el, point);
        break;
      case "double_click":
        writeAction("double_click", el, point);
        break;
      case "right_click":
        writeAction("right_click", el, point);
        break;
      case "set_value": {
        const ask = chat.askStudioText;
        const text = ask
          ? await ask(t("studio:auto.value_title"), "", t("studio:auto.value_placeholder"))
          : "";
        if (text == null) return;
        if (el) writeAction("set_value", el, null, { text: String(text) });
        else writeAction("type", null, null, { text: String(text) });
        break;
      }
      default:
        break;
    }
    if (chat.studioTab) chat.studioTab.value = "script";
  }
  /** Plan trash: a line that opens a block goes with its body; an emptied body gets "pass". */
  function autoDeleteLine(i: number): void {
    const r = deleteLineAt(autoCode.value, i);
    if (!r.removed && r.code === autoCode.value) return;
    writeCode(r.code, true);
    autoDirty.value = true;
    if (r.removed > 1)
      toast(
        t(codeEditor ? "studio:auto.block_removed_undo" : "studio:auto.block_removed", { value: r.removed }),
      );
  }
  function autoGotoLine(i: number): void {
    if (codeEditor) {
      try {
        codeEditor.setPosition({ lineNumber: i + 1, column: 1 });
        codeEditor.revealLineInCenter(i + 1);
        codeEditor.focus();
      } catch {
        /* editor unmounted */
      }
    } else autoCursorLine.value = i;
    focusAnchorOfLine(i);
  }
  function autoClearCode(): void {
    if (!autoClearArmed.value) {
      autoClearArmed.value = true;
      if (armTimer) clearTimeout(armTimer);
      armTimer = setTimeout(() => {
        autoClearArmed.value = false;
      }, 3000);
      return;
    }
    autoClearArmed.value = false;
    writeCode(autoNewCode(), false);
    autoDirty.value = true;
    autoCursorLine.value = -1;
  }

  const currentModel = (): string | null => {
    try {
      return ctx.currentModelId?.() || null;
    } catch {
      return null;
    }
  };
  /** Chat inference server: the AI help always went to the built-in one. */
  const currentConnector = (): string | number | null => {
    try {
      return ctx.currentConnectorId?.() || null;
    } catch {
      return null;
    }
  };
  /** Ephemeral chat stream without tools → full text of the reply. */
  async function askModel(prompt: string, signal: AbortSignal): Promise<string> {
    let text = "";
    const res = await fetchAuth("/api/chat-saved-stream3", {
      method: "POST",
      signal,
      body: JSON.stringify({
        messages: [{ role: "user", content: prompt }],
        chat_id: "__studio_auto_ai__",
        ephemeral: true,
        active_mcp_servers: [],
        model: currentModel(),
        connector_id: currentConnector(),
        thinking_mode: false,
      }),
    });
    if (!res || !res.ok || !res.body) throw new Error(t("studio:auto.stream_unavailable"));
    const reader = res.body.getReader();
    const dec = new TextDecoder("utf-8");
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const scriptLines = buf.split("\n");
      buf = scriptLines.pop() ?? "";
      for (const lineText of scriptLines) {
        if (!lineText.trim()) continue;
        let ev: Dict;
        try {
          ev = JSON.parse(lineText) as Dict;
        } catch {
          continue;
        }
        if (ev["type"] === "content_token") text += String(ev["text"] || ev["content"] || ev["token"] || "");
        else if (ev["type"] === "error") throw new Error(String(ev["text"] || ev["error"] || "erreur"));
      }
    }
    return text;
  }
  async function autoAiAsk(): Promise<void> {
    const request = (autoAiPrompt.value || "").trim();
    if (!request || autoAiBusy.value) return;
    autoAiBusy.value = true;
    autoAiLast.value = "";
    const ac = new AbortController();
    aiAbort = ac;
    const prompt = [
      "You write Python lines for a desktop automation script. Reply ONLY with a ```python block containing the lines to insert (no header, no Session, no finish). Write any comments and string labels in French.",
      "Target the exposed elements (auto_id, otherwise name + role); never use coordinates unless there is no other way.",
      "",
      API_CHEATSHEET,
      "",
      "Visible elements in the screenshot (role · label · auto_id):",
      elementsLabel(elements()),
      "",
      "Current script:",
      "```python",
      autoCode.value,
      "```",
      "",
      `Request: ${request}`,
    ].join("\n");
    try {
      const text = await askModel(prompt, ac.signal);
      const codeBlock = extractPythonBlock(text);
      if (!codeBlock) {
        toast(t("studio:auto.ai_no_code"), "error");
        return;
      }
      autoInsertLines(codeBlock.split("\n"));
      autoAiLast.value = codeBlock;
      autoAiPrompt.value = "";
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError"))
        toast(
          t("studio:auto.ai_help_failed", { message: e instanceof Error ? e.message : String(e) }),
          "error",
        );
    } finally {
      autoAiBusy.value = false;
      aiAbort = null;
    }
  }
  function autoAiStop(): void {
    if (aiAbort) {
      try {
        aiAbort.abort();
      } catch {
        /* already aborted */
      }
    }
  }

  const autoRun = ref<AutoRun | null>(null);
  const autoRunOpen = ref(false);
  const autoRunMenuOpen = ref(false);
  const autoRunTargets = ref<Record<string, boolean>>({});
  const autoRepairBusy = ref(false);
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  function stopPolling(): void {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }
  /** One run at a time: two scripts would otherwise drive the same desktop. */
  function runBusy(): boolean {
    if (autoRun.value && autoRun.value.running) {
      toast(t("studio:auto.run_busy"), "error");
      return true;
    }
    return false;
  }
  async function autoRunStart(mode?: string): Promise<void> {
    autoRunMenuOpen.value = false;
    if (runBusy()) return;
    const tgt = activeTarget();
    if (!tgt) {
      toast(t("studio:toast.pick_target"), "error");
      return;
    }
    if (!autoCode.value.trim()) {
      toast(t("studio:auto.script_empty"), "error");
      return;
    }
    stopPolling();
    ensureTimeout();
    const code = autoCode.value;
    autoRun.value = {
      run_id: "",
      target: tgt,
      running: true,
      code: null,
      report: null,
      log: [],
      summary: "",
      error: "",
      mode: mode || "run",
      started: Date.now(),
      sent_code: code,
    };
    const run = autoRun.value;
    autoRunOpen.value = true;
    try {
      const extra = await collectExtras(code);
      const r = await fetchAuth("/api/desktop/run-automation", {
        method: "POST",
        body: JSON.stringify({
          target: tgt,
          name: autoName.value || "automatisation",
          code,
          libs: extra.libs,
          assets: extra.assets,
          dry_run: mode === "dry",
          trace: mode === "trace",
        }),
      });
      const d = await readJson(r, "execution");
      if (!r || !r.ok || d["ok"] === false)
        throw new Error(String(d["message"] || d["detail"] || d["error"] || t("studio:auto.launch_failed")));
      run.run_id = String(d["run_id"]);
      if (autoRun.value === run) {
        stopPolling();
        pollTimer = setTimeout(() => void pollRun(), 1200);
      }
    } catch (e) {
      run.running = false;
      run.error = String(e instanceof Error ? e.message : e);
      toast(t("studio:auto.run_failed", { message: run.error }), "error");
    }
  }
  async function pollRun(): Promise<void> {
    pollTimer = null;
    const run = autoRun.value;
    if (!run || !run.run_id || !run.running) return;
    try {
      const r = await fetchAuth(
        `/api/desktop/run-automation/status?target=${encodeURIComponent(run.target)}&run_id=${encodeURIComponent(run.run_id)}`,
      );
      const d = await readJson(r, "state");
      if (autoRun.value !== run || !run.running) return;
      if (!r || !r.ok || d["ok"] === false) {
        const e = new Error(String(d["message"] || d["error"] || t("studio:auto.unknown_state"))) as Error & {
          fatal?: boolean;
        };
        // 404 "unknown run": the agent restarted, no point insisting.
        e.fatal = !!(r && r.status === 404) || /inconnue/.test(String(d["message"] || d["detail"] || ""));
        throw e;
      }
      run.poll_errors = 0;
      run.warning = "";
      run.log = (d["log"] as unknown[]) || [];
      run.summary = String(d["summary"] || run.summary);
      run.report_dir = String(d["report_dir"] || "");
      if (d["running"]) {
        pollTimer = setTimeout(() => void pollRun(), 1500);
        return;
      }
      run.running = false;
      run.code = d["code"] as number | null;
      run.report = (d["report"] as RunReport) || null;
      if (!run.report && run.summary) run.error = "";
      const exitCode = d["code"];
      const kind = exitCode === 0 ? "info" : "error";
      toast(
        run.report ? String(run.report.summary) : t("studio:auto.run_done", { code: String(exitCode) }),
        kind,
      );
    } catch (e) {
      // A 502 or a timeout during a ten-minute run must not drop the follow-up: retry with growing gaps.
      if (autoRun.value !== run || !run.running) return;
      run.poll_errors = (run.poll_errors || 0) + 1;
      const isFatal = !!(e as { fatal?: boolean }).fatal;
      if (!isFatal && run.poll_errors < 8) {
        run.warning = t("studio:auto.poll_warning", { message: e instanceof Error ? e.message : String(e) });
        pollTimer = setTimeout(
          () => void pollRun(),
          Math.min(15000, 1500 * Math.pow(2, run.poll_errors - 1)),
        );
        return;
      }
      run.running = false;
      run.error = String(e instanceof Error ? e.message : e);
    }
  }
  async function autoRunStop(): Promise<void> {
    const run = autoRun.value;
    if (!run || !run.run_id) return;
    try {
      await fetchAuth("/api/desktop/run-automation/stop", {
        method: "POST",
        body: JSON.stringify({ target: run.target, run_id: run.run_id }),
      });
    } catch {
      /* local stop whatever happens */
    }
    stopPolling();
    run.running = false;
    run.error = t("studio:auto.run_stopped");
  }
  function autoRunClose(): void {
    stopPolling();
    autoRun.value = null;
    autoRunOpen.value = false;
  }
  function autoRunFileUrl(path: string): string {
    const run = autoRun.value;
    if (!run || !path) return "";
    return `/api/desktop/run-file?target=${encodeURIComponent(run.target)}&path=${encodeURIComponent(String(path).replace(/\\/g, "/"))}`;
  }
  const autoRunSteps = computed<ReportStep[]>(() => {
    const runReport = autoRun.value && autoRun.value.report;
    return runReport && Array.isArray(runReport.steps) ? runReport.steps : [];
  });
  function autoRunToggleTargets(name: string): void {
    const t = Object.assign({}, autoRunTargets.value);
    if (t[name]) delete t[name];
    else t[name] = true;
    autoRunTargets.value = t;
  }
  async function autoRunMatrix(): Promise<void> {
    autoRunMenuOpen.value = false;
    if (runBusy()) return;
    const targets = Object.keys(autoRunTargets.value).filter((k) => autoRunTargets.value[k]);
    if (!targets.length) {
      toast(t("studio:auto.pick_machine"), "error");
      return;
    }
    if (!autoCode.value.trim()) {
      toast(t("studio:auto.script_empty"), "error");
      return;
    }
    ensureTimeout();
    stopPolling();
    const code = autoCode.value;
    autoRun.value = {
      run_id: "",
      target: targets.join(", "),
      running: true,
      code: null,
      report: null,
      log: [],
      summary: t("studio:auto.matrix_summary", { value: targets.length }),
      error: "",
      mode: "matrix",
      started: Date.now(),
      matrix: null,
      sent_code: code,
    };
    const run = autoRun.value;
    autoRunOpen.value = true;
    try {
      const extra = await collectExtras(code);
      const r = await fetchAuth("/api/desktop/run-automation-matrix", {
        method: "POST",
        // Budget per machine: the server ceiling (1 h), not 10 minutes.
        body: JSON.stringify({
          targets,
          name: autoName.value || "automatisation",
          code,
          libs: extra.libs,
          assets: extra.assets,
          timeout_s: WAIT_MAX_S,
        }),
      });
      const d = await readJson(r, "matrix");
      if (!r || !r.ok || d["ok"] === false)
        throw new Error(String(d["message"] || d["detail"] || d["error"] || t("studio:auto.matrix_failed")));
      run.running = false;
      run.matrix = d;
      run.summary = String(d["summary"] || "");
      run.code = d["ok_count"] === d["targets"] ? 0 : 1;
    } catch (e) {
      run.running = false;
      run.error = String(e instanceof Error ? e.message : e);
    }
  }
  /** The report line points at the code sent: if it changed since, it is found again by its text, otherwise refused. */
  function reportLineIndex(step: ReportStep): number {
    const idx = Number((step && step.line) || 0) - 1;
    const allLines = String(autoCode.value || "").split("\n");
    const sentLines =
      autoRun.value && typeof autoRun.value.sent_code === "string"
        ? autoRun.value.sent_code.split("\n")
        : null;
    if (!sentLines || idx < 0 || idx >= sentLines.length)
      return idx >= 0 && idx < allLines.length && !sentLines ? idx : -1;
    if (allLines[idx] === sentLines[idx]) return idx;
    const hits: number[] = [];
    allLines.forEach((l, i) => {
      if (l === sentLines[idx]) hits.push(i);
    });
    return hits.length === 1 ? (hits[0] ?? -1) : -1;
  }
  function autoApplyHeal(step: ReportStep): void {
    const h = step && step.healed;
    if (!h || !h.suggest) return;
    const idx = reportLineIndex(step);
    const allLines = String(autoCode.value || "").split("\n");
    if (idx < 0 || idx >= allLines.length) {
      toast(t("studio:auto.heal_line_not_found", { suggest: h.suggest }), "error");
      return;
    }
    allLines[idx] = applyIdentity(allLines[idx], h.suggest);
    writeCode(allLines.join("\n"), true);
    autoDirty.value = true;
    autoGotoLine(idx);
    toast(t("studio:auto.heal_line_repaired", { line: idx + 1, suggest: h.suggest }));
  }
  /** AI repair of a failed step: step, error, line, tree excerpt (trace) and visible elements. */
  async function autoRepairWithAi(step: ReportStep): Promise<void> {
    if (!step || autoRepairBusy.value) return;
    autoRepairBusy.value = true;
    const ac = new AbortController();
    aiAbort = ac;
    try {
      const idx = reportLineIndex(step);
      const allLines = String(autoCode.value || "").split("\n");
      const currentLineText = idx >= 0 && idx < allLines.length ? (allLines[idx] ?? "") : "";
      let treeText = "";
      if (step.trace_tree && autoRun.value) {
        try {
          const rel = String(step.trace_tree).replace(/\\/g, "/");
          const t = await fetchAuth(autoRunFileUrl(rel));
          const d = t && t.ok ? ((await t.json()) as { nodes?: Dict[] }) : null;
          if (d && Array.isArray(d.nodes)) {
            treeText = d.nodes
              .slice(0, 60)
              .map(
                (n) =>
                  (n["target"] ? "▶ " : "  ") +
                  "  ".repeat(Number(n["depth"] || 0)) +
                  String(n["role"] || "") +
                  " " +
                  JSON.stringify(n["name"] || "") +
                  (n["auto_id"] ? ` #${String(n["auto_id"])}` : ""),
              )
              .join("\n");
          }
        } catch {
          /* no trace */
        }
      }
      const prompt = [
        "A step of a desktop automation script (elpis_auto API) FAILED on the machine. Fix the line.",
        "Reply ONLY with a ```python block containing the replacement line(s) (no header, no Session, no finish). Write any comments and string labels in French.",
        "Rule: target auto_id, otherwise name + role, otherwise path=, otherwise near=; never use coordinates unless there is no other way.",
        "",
        API_CHEATSHEET,
        "",
        `Step ${step.index || "?"}: ${step.label || ""}`,
        `Error: ${step.error || "unknown"}`,
        currentLineText ? `Current line (${idx + 1}):\n\`\`\`python\n${currentLineText}\n\`\`\`` : "",
        treeText ? `Accessibility tree at the time of failure (▶ = targeted element):\n${treeText}` : "",
        "Visible elements in the last screenshot (role · label · auto_id):",
        elementsLabel(elements()),
      ]
        .filter(Boolean)
        .join("\n");
      const text = await askModel(prompt, ac.signal);
      const codeBlock = extractPythonBlock(text);
      if (!codeBlock) {
        toast(t("studio:auto.ai_no_code"), "error");
        return;
      }
      const scriptLines = codeBlock.split("\n");
      if (idx >= 0 && idx < allLines.length) {
        // The code may have moved during the model's reply: re-read the current document and find the line by its text.
        const curLines = String(autoCode.value || "").split("\n");
        let at = curLines[idx] === currentLineText ? idx : -1;
        if (at < 0) {
          const hits: number[] = [];
          curLines.forEach((l, i) => {
            if (l === currentLineText) hits.push(i);
          });
          if (hits.length === 1) at = hits[0] ?? -1;
        }
        if (at < 0) {
          autoAiLast.value = codeBlock;
          toast(t("studio:auto.ai_repair_changed"), "error");
          return;
        }
        const indent = (/^(\s*)/.exec(curLines[at] ?? "") || ["", ""])[1] ?? "";
        curLines.splice(at, 1, ...scriptLines.map((l, i) => (i === 0 ? indent + l.trim() : indent + l)));
        writeCode(curLines.join("\n"), true);
        autoDirty.value = true;
        autoGotoLine(at + ensureTimeout());
      } else {
        autoInsertLines(scriptLines);
      }
      toast(t("studio:auto.ai_repair_done"));
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError"))
        toast(
          t("studio:auto.ai_repair_failed", { message: e instanceof Error ? e.message : String(e) }),
          "error",
        );
    } finally {
      autoRepairBusy.value = false;
      aiAbort = null;
    }
  }

  async function autoRefreshList(): Promise<void> {
    try {
      const r = await fetchAuth("/api/sandbox/tree");
      if (!r || !r.ok) return;
      const data = (await r.json()) as { items?: unknown };
      autoScripts.value = walkItems(data.items || [], [])
        .filter(
          (f) =>
            /\.py$/.test(String(f["path"] || f["name"] || "")) &&
            String(f["path"] || "").indexOf(`${FOLDER}/`) === 0,
        )
        .map((f) => {
          const base = String(f["name"] || f["path"])
            .replace(/^.*\//, "")
            .replace(/\.py$/, "");
          return {
            slug: base,
            name: base.replace(/-/g, " "),
            path: String(f["path"]),
            size: Number(f["size"] || 0),
          };
        })
        .sort((a, b) => compareText(a.slug, b.slug));
    } catch {
      /* empty list */
    }
  }
  async function autoSave(): Promise<boolean> {
    const name = (autoName.value || "").trim();
    if (!name) {
      toast(t("studio:auto.name_required"), "error");
      return false;
    }
    if (!autoCode.value.trim()) {
      toast(t("studio:auto.script_empty"), "error");
      return false;
    }
    autoSaving.value = true;
    try {
      const slug = autoSlug.value;
      const json = { "Content-Type": "application/json" };
      try {
        await fetchAuth(
          "/api/sandbox/mkdir",
          { method: "POST", headers: json, body: JSON.stringify({ path: FOLDER }) },
          true,
        );
      } catch {
        /* already exists */
      }
      const r = await fetchAuth(
        "/api/sandbox/save",
        {
          method: "POST",
          headers: json,
          body: JSON.stringify({ path: `${FOLDER}/${slug}.py`, content: autoCode.value }),
        },
        true,
      );
      if (!(r && r.ok)) throw new Error(t("studio:auto.write_refused"));
      autoCurrent.value = slug;
      autoDirty.value = false;
      toast(t("studio:auto.saved", { path: `${FOLDER}/${slug}.py` }));
      await autoRefreshList();
      return true;
    } catch (e) {
      toast(t("studio:auto.save_failed", { message: e instanceof Error ? e.message : String(e) }), "error");
      return false;
    } finally {
      autoSaving.value = false;
    }
  }
  async function autoOpen(item: ScriptSandbox | null | undefined): Promise<void> {
    if (!item) return;
    autoLoading.value = true;
    try {
      const r = await fetchAuth(
        `/api/sandbox/serve/${String(item.path).split("/").map(encodeURIComponent).join("/")}?t=${Date.now()}`,
      );
      if (!r || !r.ok) throw new Error(t("studio:auto.read_failed"));
      writeCode(await r.text(), false, true);
      autoName.value = item.name || item.slug;
      autoCurrent.value = item.slug;
      autoDirty.value = false;
      autoCursorLine.value = -1;
    } catch (e) {
      toast(t("studio:auto.open_failed", { message: e instanceof Error ? e.message : String(e) }), "error");
    } finally {
      autoLoading.value = false;
    }
  }
  async function copyScript(filePath: string): Promise<string | null> {
    try {
      const r = await fetchAuth(
        `/api/sandbox/serve/${filePath.split("/").map(encodeURIComponent).join("/")}?t=${Date.now()}`,
      );
      return r && r.ok ? await r.text() : null;
    } catch {
      return null;
    }
  }
  async function restoreScript(filePath: string, contents: string): Promise<void> {
    try {
      const r = await fetchAuth(
        "/api/sandbox/save",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: filePath, content: contents }),
        },
        true,
      );
      if (!(r && r.ok)) throw new Error(t("studio:auto.write_refused"));
      await autoRefreshList();
    } catch {
      toast(t("studio:auto.restore_failed"), "error");
    }
  }
  async function autoDelete(item: ScriptSandbox | null | undefined): Promise<void> {
    if (!item) return;
    const copyText = await copyScript(item.path);
    const modified = autoCurrent.value === item.slug && autoDirty.value;
    if ((copyText === null || modified) && ctx.openConfirm) {
      const reasonText = t(modified ? "studio:auto.delete_unsaved" : "studio:auto.delete_final");
      if (!(await ctx.openConfirm(t("studio:auto.delete_title"), reasonText, true))) return;
    }
    try {
      await fetchAuth(
        `/api/sandbox/delete?path=${encodeURIComponent(`${FOLDER}/${item.slug}.py`)}`,
        { method: "DELETE" },
        true,
      );
      if (autoCurrent.value === item.slug) autoNew();
      await autoRefreshList();
      const scriptPath = `${FOLDER}/${item.slug}.py`;
      if (copyText !== null && ctx.showToast)
        ctx.showToast(t("studio:auto.deleted", { name: item.name }), "success", {
          duration: 8000,
          actionLabel: t("studio:auto.undo"),
          onAction: () => void restoreScript(scriptPath, copyText),
        });
    } catch {
      toast(t("studio:auto.delete_failed"), "error");
    }
  }
  function autoNew(): void {
    autoName.value = "";
    autoCurrent.value = "";
    autoDirty.value = false;
    autoCursorLine.value = -1;
    autoRecording.value = false;
    pendingArgs = null;
    beforeAction = [];
    pendingActions.clear();
    autoIgnored.value = 0;
    autoComposeOn.value = false;
    stopPolling();
    autoRun.value = null;
    autoRunOpen.value = false;
    writeCode(autoNewCode(), false, true);
  }
  function resetAutomation(): void {
    autoNew();
    autoScripts.value = [];
    autoUnmountEditor();
  }

  const autoDlOpen = ref(false);
  const autoDlBusy = ref(false);
  function saveBlob(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function toggleAutoDl(): void {
    autoDlOpen.value = !autoDlOpen.value;
  }
  /** Shared library (automations/lib/*.py) and thumbnails referenced by the script, embedded in the bundle. */
  async function collectExtras(
    code?: string,
  ): Promise<{ libs: Record<string, string>; assets: Record<string, string> }> {
    const libs: Record<string, string> = {};
    const assets: Record<string, string> = {};
    try {
      const r = await fetchAuth("/api/sandbox/tree");
      const data = r && r.ok ? ((await r.json()) as { items?: unknown }) : { items: [] };
      const files = walkItems(data.items || [], []).filter(
        (f) =>
          /\.py$/.test(String(f["path"] || "")) && String(f["path"] || "").indexOf(`${FOLDER}/lib/`) === 0,
      );
      for (const f of files) {
        const t = await fetchAuth(
          `/api/sandbox/serve/${String(f["path"]).split("/").map(encodeURIComponent).join("/")}`,
        );
        if (t && t.ok) libs[`lib/${String(f["path"]).slice(`${FOLDER}/lib/`.length)}`] = await t.text();
      }
    } catch {
      /* no lib */
    }
    const refs = new Set<string>();
    String(code == null ? autoCode.value : code || "").replace(
      /\bimage\s*=\s*(?:"([^"]+)"|'([^']+)')/g,
      (m, p1: string | undefined, p2: string | undefined) => {
        refs.add(p1 || p2 || "");
        return m;
      },
    );
    for (const rel of refs) {
      try {
        const t = await fetchAuth(
          `/api/sandbox/serve/${`${FOLDER}/${rel}`.split("/").map(encodeURIComponent).join("/")}`,
        );
        if (!t || !t.ok) continue;
        const buf = new Uint8Array(await t.arrayBuffer());
        let bin = "";
        for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i] ?? 0);
        assets[rel] = btoa(bin);
      } catch {
        /* thumbnail missing */
      }
    }
    const extras = { libs, assets };
    return extras;
  }
  function autoDownload(): void {
    autoDlOpen.value = false;
    ensureTimeout();
    try {
      saveBlob(new Blob([autoCode.value], { type: "text/x-python;charset=utf-8" }), `${autoSlug.value}.py`);
    } catch {
      toast(t("studio:auto.download_failed"), "error");
    }
  }
  async function autoDownloadBundle(withWheels?: boolean): Promise<void> {
    autoDlOpen.value = false;
    ensureTimeout();
    if (autoDlBusy.value) return;
    autoDlBusy.value = true;
    try {
      const extra = await collectExtras();
      const r = await fetchAuth("/api/desktop/automation-bundle", {
        method: "POST",
        body: JSON.stringify({
          name: autoName.value || "automatisation",
          code: autoCode.value,
          os: osOfTarget() || "windows",
          include_wheels: !!withWheels,
          libs: extra.libs,
          assets: extra.assets,
        }),
      });
      if (!r || !r.ok) {
        const d = await jsonOrEmpty(r);
        const reason = String(d["detail"] || d["message"] || t("studio:auto.bundle_failed"));
        toast(reason, "error");
        return;
      }
      saveBlob(await r.blob(), `${autoSlug.value}.zip`);
      toast(t(withWheels ? "studio:auto.bundle_wheels" : "studio:auto.bundle_requirements"));
    } catch {
      toast(t("studio:auto.bundle_failed"), "error");
    } finally {
      autoDlBusy.value = false;
    }
  }
  async function autoCopyCode(): Promise<void> {
    try {
      await navigator.clipboard.writeText(autoCode.value);
      toast(t("studio:auto.code_copied"));
    } catch {
      toast(t("studio:toast.copy_failed"), "error");
    }
  }

  if (!autoCode.value) autoCode.value = autoNewCode();

  return {
    autoCode,
    autoName,
    autoRecording,
    autoIgnored,
    autoScripts,
    autoListOpen,
    autoSaving,
    autoLoading,
    autoCurrent,
    autoDirty,
    autoEditorReady,
    autoCursorLine,
    autoAiPrompt,
    autoAiBusy,
    autoAiLast,
    autoHelpOpen,
    autoClearArmed,
    autoSlug,
    autoOutline,
    autoNeedsVision,
    autoLineCount,
    API_HELP,
    autoRailWidth,
    autoCodePct,
    autoSetRailWidth,
    autoSetCodePct,
    autoRailReset,
    autoRailDragStart,
    autoWaitSec,
    autoSetWaitSec,
    autoMountEditor,
    autoUnmountEditor,
    autoOnTextarea,
    autoInsertLines,
    autoNewCode,
    toggleAutoRecording,
    autoInsertIf,
    autoInsertElse,
    autoInsertLoop,
    autoInsertWait,
    autoInsertPause,
    autoInsertCheck,
    autoInsertFocus,
    autoInsertNote,
    autoInsertVar,
    autoDeleteLine,
    autoGotoLine,
    autoClearCode,
    ctxScript,
    autoAiAsk,
    autoAiStop,
    autoRefreshList,
    autoSave,
    autoOpen,
    autoDelete,
    autoNew,
    resetAutomation,
    autoDownload,
    autoDownloadBundle,
    autoDlOpen,
    autoDlBusy,
    toggleAutoDl,
    autoCopyCode,
    autoRun,
    autoRunOpen,
    autoRunMenuOpen,
    autoRunTargets,
    autoRunSteps,
    autoRepairBusy,
    autoRunStart,
    autoRunStop,
    autoRunClose,
    autoRunFileUrl,
    autoRunToggleTargets,
    autoRunMatrix,
    autoApplyHeal,
    autoRepairWithAi,
    autoComposeOn,
    toggleAutoCompose,
  };
}

export type StudioAutomationSurface = ReturnType<typeof createStudioAutomation>;

// SPDX-License-Identifier: MIT
/** apps/frontend/src/models/automation-model.ts — pure model of a Studio automation and its Python generator (elpis_auto runtime). */
import { t } from "../platform/i18n";
import { summarizeExpect, summarizeStep } from "./scenario-model.ts";
import type { Anchor, ActionArgs, Expectation, ScenarioStep } from "./scenario-model.ts";

export interface Condition {
  type?: string;
  anchor?: Anchor;
  query?: string;
  expected?: string;
  cmp?: string;
  state?: string;
}

export interface AutomationStep {
  kind?: string;
  op?: string;
  anchor?: Anchor;
  args?: ActionArgs;
  expect?: Expectation | null;
  timeout_ms?: number;
  retry?: number;
  on_error?: string;
  comment?: string;
  cond?: Condition;
  times?: number;
  window?: string;
  text?: string;
  name?: string;
  source?: string;
  key?: string;
  query?: string;
  [key: string]: unknown;
}

interface AutomationParam {
  name: string;
  value?: unknown;
}

export interface AutomationScript {
  version?: number;
  name?: string;
  target?: string;
  os?: string;
  monitor?: number | string;
  timeout_s?: number | string | null;
  params?: AutomationParam[];
  steps?: AutomationStep[];
  updated_at?: string | null;
}

export interface OutlineLine {
  line: number;
  indent: number;
  text: string;
  kind: string;
  anchor: string;
}

export const DEFAULT_TIMEOUT_MS = 30000;
const KINDS = ["action", "wait", "check", "if", "else", "end", "loop", "focus", "note", "var", "code"];
const TIMEOUT_VAR = "TIMEOUT";
export const FOOTER = "raise SystemExit(s.finish())";

const TIMEOUT_RX = /^(TIMEOUT[ \t]*=[ \t]*)(\d+(?:\.\d+)?)([ \t]*(?:#.*)?)$/m;
const TIMEOUT_DECL_RX = /^TIMEOUT[ \t]*(?::[^=\n]*)?=(?!=)/m;

/** The comment that follows the `TIMEOUT = N` line, in the interface language. */
const timeoutComment = (): string => "   # " + t("studio:model.script.timeout_comment");
const NEEDS_TARGET = [
  "click",
  "left_click",
  "invoke",
  "double_click",
  "triple_click",
  "right_click",
  "middle_click",
  "set_value",
  "move",
  "drag",
  "toggle",
  "check",
  "uncheck",
  "select",
  "expand",
  "collapse",
  "scroll_into_view",
];
const IDENTITY_KEYS = [
  "auto_id",
  "name",
  "role",
  "path",
  "near",
  "side",
  "image",
  "describe",
  "window",
  "rel",
  "at",
];

export function newAutomation(input?: Partial<AutomationScript> | null): AutomationScript {
  const fields = input || {};
  return {
    version: 2,
    name: fields.name || "",
    target: fields.target || "",
    os: fields.os || "",
    monitor: Number(fields.monitor || 0),
    timeout_s: Number(fields.timeout_s) > 0 ? Number(fields.timeout_s) : null,
    params: Array.isArray(fields.params) ? fields.params.slice() : [],
    steps: Array.isArray(fields.steps) ? fields.steps.slice() : [],
    updated_at: fields.updated_at || null,
  };
}

/** A scenario step ({op, anchor, args, expect?}) turned into an automation step of kind "action". */
export function actionStep(step?: Partial<ScenarioStep> | null): AutomationStep {
  return { ...(step || {}), kind: "action" } as AutomationStep;
}

export function makeStep(kind: string, fields?: Partial<AutomationStep> | null): AutomationStep {
  if (KINDS.indexOf(kind) < 0) throw new Error("unknown step kind: " + kind);
  const st: AutomationStep = { kind, ...(fields || {}) };
  if (kind === "loop" && !(Number(st.times) > 0)) st.times = 3;
  if (kind === "if" && !st.cond) st.cond = { type: "exists", query: "" };
  if (kind === "var" && !st.name) st.name = defaultVariableName();
  if (kind === "var" && !st.source) st.source = "value";
  return st;
}

function conditionLabel(input?: Condition | null): string {
  const cond = input || {};
  const who = (cond.anchor && (cond.anchor.label || cond.anchor.auto_id)) || cond.query || "?";
  const expected = cond.expected || "";
  switch (cond.type) {
    case "missing":
      return t("studio:model.cond.missing", { who });
    case "value":
      return cond.cmp === "exact"
        ? t("studio:model.cond.value_equals", { who, expected })
        : t("studio:model.cond.value_contains", { who, expected });
    case "state":
      return t("studio:model.cond.state", { who, state: cond.state || "?" });
    case "text":
      return t("studio:model.cond.text", { query: cond.query || "" });
    default:
      return t("studio:model.cond.exists", { who });
  }
}

export function stepLabel(step?: AutomationStep | null): string {
  if (!step) return "";
  const expectation = (): string => summarizeExpect(step.expect, step.timeout_ms || DEFAULT_TIMEOUT_MS);
  const name = step.name ?? "";
  switch (step.kind) {
    case "wait":
      return t("studio:model.step.wait", { summary: expectation() });
    case "check":
      return t("studio:model.step.check", { summary: expectation() });
    case "if":
      return conditionLabel(step.cond);
    case "else":
      return t("studio:model.step.else");
    case "end":
      return t("studio:model.step.end");
    case "loop":
      return t("studio:model.step.loop", { count: Number(step.times) || 1 });
    case "focus":
      return t("studio:model.step.focus", { window: step.window || "" });
    case "note":
      return t("studio:model.step.note", { text: step.text || "" });
    case "var":
      if (step.source === "clipboard") return t("studio:model.step.var_clipboard", { name });
      if (step.source === "param") return t("studio:model.step.var_param", { name, key: step.key || "" });
      return t("studio:model.step.var_value", {
        name,
        target: (step.anchor && step.anchor.label) || step.query || "?",
      });
    case "code":
      return t("studio:model.step.code", { line: String(step.text || "").split("\n")[0] ?? "" });
    default:
      return summarizeStep(step as Partial<ScenarioStep>);
  }
}

/** Name given to a variable step that has none, in the interface language. */
const defaultVariableName = (): string => t("studio:model.script.default_variable");

function pyStr(s: unknown): string {
  const v = String(s == null ? "" : s);
  return (
    '"' +
    v
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\n/g, "\\n")
      .replace(/\r/g, "")
      .replace(/\t/g, "\\t") +
    '"'
  );
}

function pyIdent(s: unknown): string {
  let v = String(s || defaultVariableName()).replace(/[^A-Za-z0-9_]/g, "_");
  if (/^[0-9]/.test(v)) v = "_" + v;
  return v || defaultVariableName();
}

/** How well a target is anchored: uia | name | path | vision | coords | "" (decides what the code contains). */
export function anchorQuality(input?: Anchor | null): string {
  const anchor = input || {};
  if (anchor.auto_id) return "uia";
  let name = anchor.label || anchor.query || "";
  if (name && anchor.role && name === anchor.role) name = "";
  if (name && anchor.source !== "vision" && !anchor.ambiguous) return "name";
  if (anchor.path && anchor.source !== "vision") return "path";
  if (name && anchor.source !== "vision") return "name";
  if (name) return "vision";
  const c = anchor.center;
  if ((Array.isArray(c) && c.length >= 2) || (anchor.x !== undefined && anchor.x !== null)) return "coords";
  return "";
}

/** Targeting kwargs: main identity (auto_id | name+role | path) then fallbacks; `lean` keeps the identity only. */
export function targetKwargs(input?: Anchor | null, opts?: { lean?: boolean } | null): string {
  const anchor = input || {};
  const lean = !!(opts && opts.lean);
  const parts: string[] = [];
  const q = anchorQuality(anchor);
  const rel = (): void => {
    if (lean) return;
    if (anchor.image) parts.push("image=" + pyStr(anchor.image));
    if (anchor.window && Array.isArray(anchor.rel) && anchor.rel.length >= 2) {
      parts.push("window=" + pyStr(anchor.window));
      parts.push("rel=(" + Number(anchor.rel[0]).toFixed(3) + ", " + Number(anchor.rel[1]).toFixed(3) + ")");
    }
  };
  if (q === "path") {
    parts.push("path=" + pyStr(anchor.path));
    if (!lean && anchor.near) {
      parts.push("near=" + pyStr(anchor.near));
      if (anchor.role) parts.push("role=" + pyStr(anchor.role));
      if (anchor.side) parts.push("side=" + pyStr(anchor.side));
    }
    rel();
    return parts.join(", ");
  }
  if (anchor.auto_id) parts.push("auto_id=" + pyStr(anchor.auto_id));
  let name = anchor.label || anchor.query || "";
  if (name && anchor.role && name === anchor.role) name = "";
  if (name) parts.push("name=" + pyStr(name));
  if (anchor.role && name) parts.push("role=" + pyStr(anchor.role));
  if (q === "coords" || q === "vision") {
    const c = anchor.center;
    if (Array.isArray(c) && c.length >= 2)
      parts.push("at=(" + Math.round(c[0] ?? 0) + ", " + Math.round(c[1] ?? 0) + ")");
    else if (anchor.x !== undefined && anchor.y !== undefined && anchor.x !== null) {
      parts.push("at=(" + Math.round(anchor.x) + ", " + Math.round(anchor.y) + ")");
    }
    return parts.join(", ");
  }
  rel();
  return parts.join(", ");
}

const usable = (a: Anchor | null | undefined): boolean =>
  !!(a && (a.auto_id || a.label || a.path || a.near || a.image));

function timeoutKw(ms: unknown): string {
  const v = Number(ms);
  if (!isFinite(v) || v <= 0) return "timeout=" + TIMEOUT_VAR;
  return "timeout=" + Math.round(v / 100) / 10;
}

function fmtSec(sec: unknown): string {
  let v = Number(sec);
  if (!isFinite(v) || v <= 0) v = DEFAULT_TIMEOUT_MS / 1000;
  return String(Math.round(v * 10) / 10);
}

/** Value of `TIMEOUT = N` in the code, or null when absent or computed. */
export function readTimeoutValue(code: unknown): number | null {
  const m = TIMEOUT_RX.exec(String(code || ""));
  return m ? Number(m[2]) : null;
}

export function timeoutDeclared(code: unknown): boolean {
  return TIMEOUT_DECL_RX.test(String(code || ""));
}

/** The code without strings (emptied to `""`) or comments, to look for a name without false hits. */
function pyCodeOnly(code: unknown): string {
  const s = String(code || "");
  const n = s.length;
  let out = "";
  let i = 0;
  while (i < n) {
    const ch = s.charAt(i);
    if (ch === "#") {
      while (i < n && s.charAt(i) !== "\n") i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = s.substr(i, 3) === ch + ch + ch ? ch + ch + ch : ch;
      i += q.length;
      while (i < n) {
        if (s.charAt(i) === "\\") {
          i += 2;
          continue;
        }
        if (s.substr(i, q.length) === q) {
          i += q.length;
          break;
        }
        if (q.length === 1 && s.charAt(i) === "\n") break;
        i++;
      }
      out += '""';
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

export function usesTimeoutVar(code: unknown): boolean {
  return /\bTIMEOUT\b/.test(pyCodeOnly(code));
}

/** Last line of the header (docstring, imports, Session, params): nothing is inserted above it. */
export function headerEnd(lines?: readonly string[] | null): number {
  let end = -1;
  let inDoc = false;
  const all = lines || [];
  for (let i = 0; i < all.length; i++) {
    const trimmed = String(all[i] || "").trim();
    const q = (trimmed.match(/"""/g) || []).length;
    if (inDoc) {
      end = i;
      if (q % 2 === 1) inDoc = false;
      continue;
    }
    if (q) {
      end = i;
      if (q % 2 === 1) inDoc = true;
      continue;
    }
    if (!trimmed || trimmed.charAt(0) === "#") continue;
    if (/^(s = Session\(|p = s\.params\(|from |import |TIMEOUT\s*=)/.test(trimmed)) {
      end = i;
      continue;
    }
    break;
  }
  return end;
}

/** Makes sure the TIMEOUT variable exists (an old `timeout=N` value is kept; a computed delay is left alone). */
export function ensureTimeoutVar(input: unknown, seconds?: unknown): string {
  const code = String(input || "");
  let sec = seconds;
  if (timeoutDeclared(code)) return code;
  const all = code.split("\n");
  const i = all.findIndex((l) => /^s = Session\(/.test(l));
  if (i < 0) {
    all.splice(headerEnd(all) + 1, 0, TIMEOUT_VAR + " = " + fmtSec(sec) + timeoutComment());
    return all.join("\n");
  }
  let line = all[i] ?? "";
  const match = /\btimeout\s*=\s*(\d+(?:\.\d+)?)\s*(?=[,)])/.exec(line);
  if (match) {
    sec = Number(match[1]);
    line = line.replace(/\btimeout\s*=\s*\d+(?:\.\d+)?(?=\s*[,)])/, "timeout=" + TIMEOUT_VAR);
  } else if (!/\btimeout\s*=/.test(line)) {
    if (/\(\s*\)/.test(line)) line = line.replace(/\(\s*\)/, "(timeout=" + TIMEOUT_VAR + ")");
    else line = line.replace(/([^(\s])\s*\)(\s*(#.*)?)$/, "$1, timeout=" + TIMEOUT_VAR + ")$2");
  }
  all[i] = line;
  all.splice(i, 0, TIMEOUT_VAR + " = " + fmtSec(sec) + timeoutComment());
  return all.join("\n");
}

/** Sets the default delay (`TIMEOUT = sec`), declaring the variable if needed; a computed declaration is left alone. */
export function setTimeoutValue(input: unknown, sec: unknown): string {
  const code = String(input || "");
  if (TIMEOUT_RX.test(code))
    return code.replace(
      TIMEOUT_RX,
      (_m, head: string, _v: string, tail: string) => head + fmtSec(sec) + tail,
    );
  if (timeoutDeclared(code)) return code;
  return ensureTimeoutVar(code, sec);
}

const join = (parts: readonly string[]): string => parts.filter((p) => p).join(", ");

function expectTarget(expect: Expectation): string {
  let a: Anchor = expect.anchor || {};
  if (!a.label && !a.auto_id && expect.query) a = { label: expect.query, role: a.role };
  return targetKwargs(a, { lean: true });
}

/** Python lines of a wait or a check (after an action, or as a step of its own). */
function expectLines(input: Expectation | null | undefined, timeoutMs: unknown, asCheck: boolean): string[] {
  const expect = input || {};
  const timeoutArg = timeoutKw(timeoutMs);
  const q = expect.query || "";
  const cmpKw = (): string => {
    const e = pyStr(expect.expected || "");
    if (expect.cmp === "exact") return "equals=" + e;
    if (expect.cmp === "regex" || expect.match) return "regex=" + e;
    return "contains=" + e;
  };
  switch (expect.kind) {
    case "none":
      return [];
    case "stable":
      return ["s.wait.stable(" + timeoutArg + ")"];
    case "pause":
      return ["s.wait.seconds(" + Math.round(Math.max(0, Number(timeoutMs) || 0) / 100) / 10 + ")"];
    case "window_ready":
      return ["s.wait.window(" + join([pyStr(q || "."), timeoutArg]) + ")"];
    case "appear":
      return ["s.wait.appear(" + timeoutArg + ")"];
    case "element":
      return [
        "s." +
          (asCheck ? "expect.exists" : "wait.element") +
          "(" +
          join([expectTarget(expect), timeoutArg]) +
          ")",
      ];
    case "element_gone":
      return [
        "s." + (asCheck ? "expect.gone" : "wait.gone") + "(" + join([expectTarget(expect), timeoutArg]) + ")",
      ];
    case "text":
      return [
        "s.wait.text(" + join([pyStr(q), timeoutArg]) + ")   # " + t("studio:model.script.vision_comment"),
      ];
    case "text_gone":
      return [
        "s.wait.text(" +
          join([pyStr(q), "gone=True", timeoutArg]) +
          ")   # " +
          t("studio:model.script.vision_comment"),
      ];
    case "value":
      return ["s.expect.value(" + join([expectTarget(expect), cmpKw(), timeoutArg]) + ")"];
    case "value_gone":
      return ["s.expect.value(" + join([expectTarget(expect), cmpKw(), "negate=True", timeoutArg]) + ")"];
    case "state":
      return [
        "s.expect.state(" + join([pyStr(expect.state || "enabled"), expectTarget(expect), timeoutArg]) + ")",
      ];
    case "count":
      return [
        "s.expect.count(" +
          join([
            "role=" + pyStr(expect.role || ""),
            q ? "contains=" + pyStr(q) : "",
            "op=" + pyStr(expect.op || "=="),
            "n=" + Number(expect.count || 0),
            timeoutArg,
          ]) +
          ")",
      ];
    default:
      return ["s.wait.stable(" + timeoutArg + ")"];
  }
}

function actionLines(step: AutomationStep): string[] {
  const a = step.args || {};
  const an = step.anchor || {};
  const target = targetKwargs(an);
  let lines: string[] = [];
  const op = step.op || "click";
  let ex: Expectation | null | undefined = step.expect;
  const needSnapshot = !!ex && ex.kind === "appear";
  if (needSnapshot) lines.push("s.snapshot()");
  const mods = a.modifiers ? "modifiers=" + pyStr(a.modifiers) : "";
  const btnKw = (dflt?: string): string => {
    const b = String(a.button || dflt || "left").toLowerCase();
    return b !== "left" ? "button=" + pyStr(b) : "";
  };
  const clicksKw = (dflt: number): string => {
    const c = Number(a.clicks) > 1 ? Number(a.clicks) : dflt;
    return c > 1 ? "clicks=" + c : "";
  };
  if (!target && NEEDS_TARGET.indexOf(op) >= 0) {
    const call = op.indexOf("click") >= 0 || op === "invoke" ? "click" : op;
    const lost = an.id
      ? t("studio:model.script.target_lost_id", { id: an.id })
      : t("studio:model.script.target_lost");
    return ["# s." + call + "(…)   # " + lost];
  }
  switch (op) {
    case "click":
    case "left_click":
    case "invoke":
      lines.push("s.click(" + join([target, btnKw(), clicksKw(1), mods]) + ")");
      break;
    case "double_click":
      lines.push("s.click(" + join([target, btnKw(), clicksKw(2) || "clicks=2", mods]) + ")");
      break;
    case "triple_click":
      lines.push("s.click(" + join([target, btnKw(), "clicks=3", mods]) + ")");
      break;
    case "right_click":
      lines.push("s.click(" + join([target, 'button="right"', clicksKw(1), mods]) + ")");
      break;
    case "middle_click":
      lines.push("s.click(" + join([target, 'button="middle"', clicksKw(1), mods]) + ")");
      break;
    case "type":
      lines.push("s.type(" + pyStr(a.text || "") + ")");
      break;
    case "paste":
      lines.push("s.paste(" + pyStr(a.text || "") + ")");
      break;
    case "copy":
      lines.push("s.copy()");
      break;
    case "key":
    case "hotkey":
    case "press":
      lines.push("s.key(" + pyStr(a.keys || "") + ")");
      break;
    case "set_value":
      lines.push("s.set_value(" + join([pyStr(a.text || ""), target]) + ")");
      break;
    case "scroll":
      lines.push("s.scroll(" + join([String(Number(a.dy || 0)), target]) + ")");
      break;
    case "move":
      lines.push("s.move(" + target + ")");
      break;
    case "drag":
      lines.push(
        "s.drag(" +
          join([
            "to=(" + Math.round(Number(a.x2 || 0)) + ", " + Math.round(Number(a.y2 || 0)) + ")",
            target,
            a.modifiers ? "modifiers=" + pyStr(a.modifiers) : "",
          ]) +
          ")",
      );
      break;
    case "launch": {
      const win = ex && ex.kind === "window_ready" && ex.query ? ex.query : "";
      lines.push(
        "s.launch(" +
          join([
            pyStr(a.app || a.target || an.query || ""),
            win ? "wait_window=" + pyStr(win) : "",
            timeoutKw(step.timeout_ms),
          ]) +
          ")",
      );
      if (ex && ex.kind === "window_ready") ex = null;
      break;
    }
    case "toggle":
    case "check":
    case "uncheck":
    case "select":
    case "expand":
    case "collapse":
    case "scroll_into_view":
      lines.push("s." + op + "(" + target + ")");
      break;
    default:
      lines.push("# " + t("studio:model.script.unknown_op", { op }));
      break;
  }
  if (Number(step.retry) > 0) {
    const k = needSnapshot ? 1 : 0;
    const callLine = lines[k];
    if (callLine && /^s\.[a-z_]+\(/.test(callLine)) {
      lines[k] = callLine.replace(
        /\)$/,
        (callLine.endsWith("()") ? "" : ", ") + "retry=" + Number(step.retry) + ")",
      );
    }
  }
  if (ex && ex.kind && ex.kind !== "none") lines = lines.concat(expectLines(ex, step.timeout_ms, false));
  return lines;
}

function condExpr(input?: Condition | null): string {
  const cond = input || {};
  let a: Anchor = cond.anchor || {};
  if (!a.label && !a.auto_id && cond.query) a = { label: cond.query, role: a.role };
  const target = targetKwargs(a, { lean: true });
  switch (cond.type) {
    case "missing":
      return "not s.exists(" + target + ")";
    case "value":
      if (cond.cmp === "exact") return "s.value(" + target + ") == " + pyStr(cond.expected || "");
      return pyStr(cond.expected || "") + " in s.value(" + target + ")";
    case "state":
      return "s.state(" + join([pyStr(cond.state || "enabled"), target]) + ")";
    case "text":
      return "s.sees(" + pyStr(cond.query || "") + ")";
    default:
      return "s.exists(" + target + ")";
  }
}

export function needsVision(steps?: readonly AutomationStep[] | null): boolean {
  return (steps || []).some((st) => {
    const ex = st.expect || {};
    if (ex.kind === "text" || ex.kind === "text_gone") return true;
    return st.kind === "if" && !!st.cond && st.cond.type === "text";
  });
}

/** The whole script; `now` can be injected for deterministic tests. */
export function automationToPython(input?: AutomationScript | null, now?: Date | null): string {
  const script = input || {};
  const steps = script.steps || [];
  const d = now || new Date();
  const p2 = (n: number): string => String(n).padStart(2, "0");
  const stamp =
    d.getFullYear() +
    "-" +
    p2(d.getMonth() + 1) +
    "-" +
    p2(d.getDate()) +
    " " +
    p2(d.getHours()) +
    ":" +
    p2(d.getMinutes());
  const name = script.name || t("studio:model.script.default_name");
  const out: string[] = [];
  out.push("# -*- coding: utf-8 -*-");
  const doc = (v: unknown): string => String(v).replace(/\\/g, "\\\\").replace(/"""/g, '\\"\\"\\"');
  out.push('"""' + t("studio:model.script.generated", { name: doc(name), date: stamp }));
  const target = doc(script.target || "?");
  const monitor = Number(script.monitor || 0);
  out.push(
    script.os
      ? t("studio:model.script.target_os", { target, os: doc(script.os), monitor })
      : t("studio:model.script.target", { target, monitor }),
  );
  out.push(t("studio:model.script.run", { file: pyIdent(name) }));
  out.push('"""');
  out.push("from elpis_auto import Session");
  out.push("");
  const vision = needsVision(steps);
  out.push(TIMEOUT_VAR + " = " + fmtSec(script.timeout_s) + timeoutComment());
  out.push(
    "s = Session(" +
      join([
        "monitor=" + Number(script.monitor || 0),
        "timeout=" + TIMEOUT_VAR,
        vision ? 'needs=["vision"]' : "",
      ]) +
      ")",
  );
  const params = script.params || [];
  if (params.length) {
    out.push(
      "p = s.params({" +
        params.map((p) => pyStr(p.name) + ": " + pyStr(p.value == null ? "" : p.value)).join(", ") +
        "})",
    );
  }
  out.push("");

  let depth = 0;
  const pad = (n: number): string => "    ".repeat(n);
  const lastOpen: boolean[] = [];
  const emit = (line: string): void => {
    out.push(line ? pad(depth) + line : "");
    if (lastOpen.length) lastOpen[lastOpen.length - 1] = true;
  };
  const openBlock = (line: string): void => {
    out.push(pad(depth) + line);
    depth++;
    lastOpen.push(false);
  };
  const closeBlock = (): boolean => {
    if (!lastOpen.length) return false;
    if (!lastOpen[lastOpen.length - 1]) out.push(pad(depth) + "pass");
    lastOpen.pop();
    depth = Math.max(0, depth - 1);
    return true;
  };

  for (const st of steps) {
    if (!st) continue;
    if (st.comment) emit("# " + String(st.comment).replace(/\n/g, " "));
    switch (st.kind) {
      case "if":
        openBlock("if " + condExpr(st.cond) + ":");
        break;
      case "else":
        if (closeBlock()) openBlock("else:");
        else emit("# " + t("studio:model.script.else_without_if"));
        break;
      case "end":
        if (!closeBlock()) emit("# " + t("studio:model.script.end_without_block"));
        break;
      case "loop":
        openBlock("for _i in range(" + Math.max(1, Number(st.times || 1)) + "):");
        break;
      case "focus":
        emit("s.focus(window=" + pyStr(st.window || "") + ")");
        break;
      case "note":
        emit("s.note(" + pyStr(st.text || "") + ")");
        break;
      case "wait":
        expectLines(st.expect, st.timeout_ms, false).forEach(emit);
        break;
      case "check":
        expectLines(st.expect, st.timeout_ms, true).forEach(emit);
        break;
      case "var":
        if (st.source === "clipboard") emit(pyIdent(st.name) + " = s.copy()");
        else if (st.source === "param") emit(pyIdent(st.name) + " = p[" + pyStr(st.key || st.name) + "]");
        else
          emit(
            pyIdent(st.name) +
              " = s.value(" +
              targetKwargs(usable(st.anchor) ? st.anchor : { label: st.query }, { lean: true }) +
              ")",
          );
        break;
      case "code":
        String(st.text || "")
          .split("\n")
          .forEach((l) => emit(l));
        break;
      default: {
        const lines = actionLines(st);
        if (st.on_error === "continue") {
          const label = stepLabel(st).replace(/"/g, "'");
          openBlock("with s.step(" + join([pyStr(label), 'on_error="continue"']) + "):");
          lines.forEach(emit);
          closeBlock();
        } else {
          lines.forEach(emit);
        }
      }
    }
  }
  while (lastOpen.length) {
    out.push(pad(depth) + "# " + t("studio:model.script.unclosed_block"));
    closeBlock();
  }
  out.push("");
  out.push("raise SystemExit(s.finish())");
  out.push("");
  return out.join("\n");
}

/** Skeleton of a new script: header, Session and footer. */
export function scriptSkeleton(meta?: Partial<AutomationScript> | null, now?: Date | null): string {
  return automationToPython(newAutomation(meta || {}), now);
}

/** Index of the footer line (or the end). */
export function footerIndex(lines: readonly string[]): number {
  for (let i = lines.length - 1; i >= 0; i--) if ((lines[i] ?? "").trim() === FOOTER) return i;
  return lines.length;
}

/** Python lines of a step, for insertion in the editor. */
export function stepLines(input?: AutomationStep | null): string[] {
  const step = input || {};
  switch (step.kind) {
    case "wait":
      return expectLines(step.expect, step.timeout_ms, false);
    case "check":
      return expectLines(step.expect, step.timeout_ms, true);
    case "if":
      return ["if " + condExpr(step.cond) + ":", "    pass"];
    case "else":
      return ["else:", "    pass"];
    case "loop":
      return ["for _i in range(" + Math.max(1, Number(step.times || 1)) + "):", "    pass"];
    case "focus":
      return ["s.focus(window=" + pyStr(step.window || "") + ")"];
    case "note":
      return ["s.note(" + pyStr(step.text || "") + ")"];
    case "var":
      if (step.source === "clipboard") return [pyIdent(step.name) + " = s.copy()"];
      if (step.source === "param") return [pyIdent(step.name) + " = p[" + pyStr(step.key || step.name) + "]"];
      return [
        pyIdent(step.name) +
          " = s.value(" +
          targetKwargs(usable(step.anchor) ? step.anchor : { label: step.query }, { lean: true }) +
          ")",
      ];
    case "code":
      return String(step.text || "").split("\n");
    default:
      return actionLines(step);
  }
}

const indentOf = (line: string | null | undefined): number => {
  const m = /^(\s*)/.exec(line || "");
  return m ? (m[1] ?? "").length : 0;
};

/** Does the line open a block? The final colon is read outside strings and comments. */
export function isBlockOpener(line: string | null | undefined): boolean {
  return (
    /^\s*(if|elif|else|for|while|with|try|except|finally|def|class)\b/.test(line || "") &&
    /:\s*$/.test(pyCodeOnly(line))
  );
}

const blank = (l: string | null | undefined): boolean => {
  const trimmed = String(l || "").trim();
  return !trimmed || trimmed.charAt(0) === "#";
};

/** Last line of the block opened at `i` (more indented body; blanks and comments ignored). */
function blockEnd(lines: readonly string[], i: number): number {
  const base = indentOf(lines[i]);
  let end = i;
  for (let j = i + 1; j < lines.length; j++) {
    if (blank(lines[j])) continue;
    if (indentOf(lines[j]) <= base) break;
    end = j;
  }
  return end;
}

/** Where to write `else:` for the cursor at `cur`: after the end of the enclosing block, at its indentation; null otherwise. */
export function elseInsertPoint(
  input: readonly string[] | null | undefined,
  cur: number | null | undefined,
): { after: number; indent: number } | null {
  const lines = input || [];
  if (cur == null || cur < 0 || cur >= lines.length) return null;
  const CLAUSE = /^\s*(if|elif|for|while|try|except)\b/;
  let op = -1;
  if (isBlockOpener(lines[cur]) && CLAUSE.test(lines[cur] ?? "")) op = cur;
  else {
    let ind = blank(lines[cur]) ? Infinity : indentOf(lines[cur]);
    for (let k = cur - 1; k >= 0; k--) {
      if (blank(lines[k])) continue;
      const ik = indentOf(lines[k]);
      if (ik < ind) {
        if (isBlockOpener(lines[k]) && CLAUSE.test(lines[k] ?? "")) {
          op = k;
          break;
        }
        if (ik === 0) break;
        ind = ik;
      }
    }
  }
  if (op < 0) return null;
  return { after: blockEnd(lines, op), indent: indentOf(lines[op]) };
}

/** Removes line `i` without breaking the Python: an opener goes with its body and clauses; an emptied body gets `pass`. */
export function deleteLineAt(
  input: unknown,
  i: number | null | undefined,
): { code: string; removed: number } {
  const all = String(input || "").split("\n");
  if (i == null || i < 0 || i >= all.length) return { code: String(input || ""), removed: 0 };
  const start = i;
  let end = i;
  const base = indentOf(all[i]);
  if (isBlockOpener(all[i])) {
    end = blockEnd(all, i);
    const clauses = /^\s*(if|try|for|while)\b/.test(all[i] ?? "");
    while (clauses) {
      let nx = end + 1;
      while (nx < all.length && blank(all[nx])) nx++;
      if (
        nx < all.length &&
        indentOf(all[nx]) === base &&
        /^\s*(elif|else|except|finally)\b/.test(all[nx] ?? "") &&
        isBlockOpener(all[nx])
      )
        end = blockEnd(all, nx);
      else break;
    }
  }
  all.splice(start, end - start + 1);
  let prev = start - 1;
  while (prev >= 0 && blank(all[prev])) prev--;
  if (prev >= 0 && isBlockOpener(all[prev]) && indentOf(all[prev]) < base) {
    let next = start;
    while (next < all.length && blank(all[next])) next++;
    if (next >= all.length || indentOf(all[next]) <= indentOf(all[prev])) {
      all.splice(start, 0, " ".repeat(indentOf(all[prev]) + 4) + "pass");
      return { code: all.join("\n"), removed: end - start };
    }
  }
  return { code: all.join("\n"), removed: end - start + 1 };
}

/** Inserts `lines` after line `after` (-1: before the footer), at its indentation; an empty block's `pass` is replaced. */
export function insertLinesAt(
  input: unknown,
  afterIndex: number | null | undefined,
  lines?: readonly string[] | null,
  indentOverride?: number | null,
): { code: string; line: number } {
  const all = String(input || "").split("\n");
  let after = afterIndex;
  if (after != null && after >= 0 && (after <= headerEnd(all) || after >= footerIndex(all))) after = -1;
  let at = after == null || after < 0 || after >= all.length ? footerIndex(all) : after + 1;
  const ref = after != null && after >= 0 && after < all.length ? (all[after] ?? "") : "";
  let n = indentOverride == null ? indentOf(ref) : Math.max(0, Number(indentOverride) || 0);
  const opener = indentOverride == null && isBlockOpener(ref);
  if (opener) n += 4;
  const indent = " ".repeat(n);
  let replacePass = ref.trim() === "pass" && indentOverride == null;
  const following = after == null ? undefined : all[after + 1];
  if (
    after != null &&
    opener &&
    following != null &&
    following.trim() === "pass" &&
    indentOf(following) === n
  ) {
    after = after + 1;
    at = after;
    replacePass = true;
  }
  const body = (lines || []).map((l) => (l ? indent + l : ""));
  if (replacePass) all.splice(after as number, 1, body[0] ?? "");
  else all.splice(at, 0, body[0] ?? "");
  const first = replacePass ? (after as number) : at;
  if (body.length > 1) all.splice(first + 1, 0, ...body.slice(1));
  return { code: all.join("\n"), line: first };
}

/** Reading outline of the code: one row per useful statement, with level, kind and anchor quality. */
export function outlineFromCode(code: unknown): OutlineLine[] {
  const rows: OutlineLine[] = [];
  let inDoc = false;
  String(code || "")
    .split("\n")
    .forEach((raw, i) => {
      const trimmed = raw.trim();
      const quotes = (trimmed.match(/"""/g) || []).length;
      if (quotes % 2 === 1) {
        inDoc = !inDoc;
        return;
      }
      if (inDoc || quotes) return;
      if (!trimmed || trimmed.charAt(0) === "#" || trimmed === "pass") return;
      if (/^(from |import |s = Session\(|p = s\.params\(|raise SystemExit|TIMEOUT\s*=)/.test(trimmed)) return;
      let kind = "code";
      if (/:$/.test(trimmed) && /^(if |elif |else|for |while |with |try|except|finally)/.test(trimmed))
        kind = "block";
      else if (/^s\.wait\./.test(trimmed)) kind = "wait";
      else if (/^s\.expect\./.test(trimmed)) kind = "check";
      else if (/^s\.note\(/.test(trimmed)) kind = "note";
      else if (/^s\.(launch|focus|close)\(/.test(trimmed)) kind = "window";
      else if (/^s\.[a-z_]+\(/.test(trimmed)) kind = "action";
      let anchor = "";
      if (/auto_id=/.test(trimmed)) anchor = "uia";
      else if (/\bname=/.test(trimmed)) anchor = "name";
      else if (/\bpath=/.test(trimmed)) anchor = "path";
      else if (/\bnear=/.test(trimmed)) anchor = "near";
      else if (/\bimage=/.test(trimmed)) anchor = "image";
      else if (/\bdescribe=/.test(trimmed)) anchor = "vision";
      else if (/\bat=\(|\brel=\(/.test(trimmed)) anchor = "coords";
      rows.push({ line: i, indent: Math.floor(indentOf(raw) / 4), text: trimmed, kind, anchor });
    });
  return rows;
}

/** Splits the arguments of a Python call at depth 0 (tuples and strings respected). */
function splitArgs(argstr: string): string[] {
  const out: string[] = [];
  let cur = "";
  let depth = 0;
  let q: string | null = null;
  for (let i = 0; i < argstr.length; i++) {
    const ch = argstr.charAt(i);
    if (q) {
      cur += ch;
      if (ch === "\\") cur += argstr.charAt(++i);
      else if (ch === q) q = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      q = ch;
      cur += ch;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    if (ch === ")" || ch === "]" || ch === "}") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const keyOf = (a: string): string => (a.split("=")[0] ?? "").trim();

/** Applies a suggested identity to a line: the main identity is replaced, fallbacks and other arguments kept. */
export function applyIdentity(line: string | null | undefined, suggest: string | null | undefined): string {
  const m = /^(\s*)(.*?)(\(([\s\S]*)\))(\s*#.*)?$/.exec(line || "");
  if (!m || !suggest) return line ?? "";
  const head = (m[1] ?? "") + (m[2] ?? "");
  const args = splitArgs(m[4] ?? "");
  const tail = m[5] || "";
  const sug = splitArgs(suggest);
  const sugKeys = sug.map(keyOf);
  const primary = ["auto_id", "name", "role", "path", "near", "side", "describe"];
  const kept = args.filter((a) => {
    const k = a.indexOf("=") > 0 ? keyOf(a) : "";
    if (!k) return true;
    if (sugKeys.indexOf(k) >= 0) return false;
    return primary.indexOf(k) < 0;
  });
  const positional = kept.filter((a) => a.indexOf("=") < 0 || /^["']/.test(a));
  const named = kept.filter((a) => positional.indexOf(a) < 0);
  const ordered = named.slice().sort((a, b) => {
    const ia = IDENTITY_KEYS.indexOf(keyOf(a));
    const ib = IDENTITY_KEYS.indexOf(keyOf(b));
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  return head + "(" + positional.concat(sug, ordered).join(", ") + ")" + tail;
}

/** The first ```python block of a reply (else the whole text if it looks like code, else nothing). */
export function extractPythonBlock(reply: unknown): string {
  const text = String(reply || "");
  const m = /```(?:python|py)?\s*\n([\s\S]*?)```/i.exec(text);
  if (m) return (m[1] ?? "").replace(/\s+$/, "");
  if (/^\s*s\.[a-z_]+\(/m.test(text)) return text.trim();
  return "";
}

/** Cheat sheet of the elpis_auto API (AI assistant and on-screen help). */
export const API_CHEATSHEET = [
  "elpis_auto API (object s = Session) — one line = one action:",
  's.launch("calc.exe", wait_window="Calculator", timeout=TIMEOUT)   s.focus(window="Notepad")   s.close(window="…", timeout=TIMEOUT)',
  's.click(auto_id="…", name="…", role="button")   clicks=2 (double)   button="right"   at=(x, y) as a last resort',
  's.click(path="#Panel/group[2]/button[1]")   control WITHOUT a name: path from a named ancestor (#auto_id or role:Name), role[index] at each step',
  'Identity stack (tried in order): auto_id, path, name+role, near="Label" (+side=right|left|below|above), image="assets/x.png", describe="…" (vision Elpis), window="#Win"+rel=(fx, fy), at=(x, y)',
  's.require(window="Title", launch="app.exe")   s.require(gone="Title")   s.require(checked=True, name="…")   preconditions (guaranteed starting state)',
  "Options: python -m elpis_auto --dry-run | --trace | --repeat N | --data data.csv script.py   ·   import lib.xxx (lib/ folder next to the script)",
  's.type("text")   s.key("ctrl+s")   s.paste("text")   v = s.copy()   s.set_value("12", auto_id="…")',
  's.scroll(-3, name="…")   s.drag(to=(x, y), name="…")   s.toggle/check/uncheck/select/expand/collapse(name="…")',
  "TIMEOUT = 30 at the top of the script: default delay for everything that waits. Write timeout=TIMEOUT on every wait/expect/launch; use a literal value (timeout=120) only for a step that needs a different delay",
  's.wait.window("Title", timeout=TIMEOUT)   s.wait.element(name="…", timeout=TIMEOUT)   s.wait.gone(name="…", timeout=TIMEOUT)   s.wait.stable(timeout=TIMEOUT)   s.wait.appear(timeout=TIMEOUT)',
  "s.wait.seconds(20) : FIXED pause (only when nothing observable signals the end; otherwise a named wait returns earlier)",
  's = Session(monitor=1, timeout=TIMEOUT, patience=120) : delay WITHOUT screen activity (while the screen keeps changing, it waits, up to patience s); heavy app: TIMEOUT = 90 and patience=300   window="Title" on a click = bring to foreground if possible, never a failure',
  's.expect.exists(name="…", timeout=TIMEOUT)   s.expect.gone(…, timeout=TIMEOUT)   s.expect.value(name="Total", contains="42" | equals= | regex=, timeout=TIMEOUT)',
  's.expect.state("checked", name="…")   s.expect.count(role="button", op=">=", n=3)',
  's.exists(name="…") -> bool   s.value(name="…") -> str   s.state("checked", name="…") -> bool   s.note("…")',
  'with s.step("label", on_error="continue"): …   retry=2 on an action   p = s.params({"key": "default"})',
  "Rule: target auto_id, otherwise name + role (accessibility tree), otherwise path=; at=(x, y) only if there is nothing else.",
].join("\n");

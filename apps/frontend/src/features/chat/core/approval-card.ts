// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/approval-card.ts — what an approval card shows, from the reasons of its call: a title that names what is approved, the details, the exact action. */
import { formatList } from "../../../platform/format";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import { asArray, isObject } from "../../../utils/json-read";
import type { JsonObject } from "../../../utils/json-read";
import { approvalLabel, namesInShort, splitKey } from "../../common/approval-label";
import type { ApprovalLabel } from "../../common/approval-label";
import { APPROVAL_MODE_LABELS } from "../../common/approval-mode";
import type { Approval } from "./state";

/** A piece of the action shown; `strong`: what the card is about. */
interface Piece {
  readonly text: string;
  readonly tone?: "strong" | "plus" | "minus";
}
interface CardView {
  readonly title: string;
  readonly details: string;
  /** What a lasting answer covers. */
  readonly covers: string;
  readonly action: readonly Piece[];
  /** The action is a command line. */
  readonly shell: boolean;
}

/** What the line under the title says of a rule, when it is always the same. */
const DETAILS: Readonly<Record<string, TextKey>> = {
  desktop_control: "chat:approval.detail.outside",
  browser_login: "chat:approval.detail.login",
  mcp_destructive: "chat:approval.detail.destructive",
  memory_skills: "chat:approval.detail.reversible",
  type: "chat:approval.detail.own",
  command: "chat:approval.detail.own",
  path: "chat:approval.detail.own",
  tool: "chat:approval.detail.own",
};
/** What a file tool does to a sensitive file; a command says it itself. */
const ACCESS: Readonly<Record<string, TextKey>> = {
  read_file: "chat:approval.detail.reading",
  git_query: "chat:approval.detail.reading",
  write_file: "chat:approval.detail.writing",
  edit_file: "chat:approval.detail.writing",
  manage_files: "chat:approval.detail.writing",
  git_write: "chat:approval.detail.writing",
};

/** Details of the first reasons, all of the same kind. */
function detailsOf(a: Approval, rules: readonly string[]): string[] {
  const rule = (rules[0] ?? "").split(".")[0] ?? "";
  if (rule === "network_lan" || rule === "network_internet") {
    const places = [
      ...(rules.includes("network_lan") ? [t("chat:approval.detail.lan")] : []),
      ...(rules.includes("network_internet") ? [t("chat:approval.detail.internet")] : []),
    ];
    const ports = { count: a.ports.length, ports: formatList(a.ports.map(String)) };
    return [formatList(places), ...(a.ports.length > 0 ? [t("chat:approval.detail.port", ports)] : [])];
  }
  if (rule === "step") return [t("chat:approval.detail.mode", { mode: t(APPROVAL_MODE_LABELS.step) })];
  const key = rule === "sensitive" ? ACCESS[a.tool] : DETAILS[rule];
  return key ? [t(key)] : [];
}

function titleOf(labels: readonly ApprovalLabel[]): string {
  const [first] = labels;
  const name = namesInShort(labels.map((l) => l.name));
  return !first || first.whole ? name : t("common:approval_kind.titled", { kind: first.kind, name });
}

/** Arguments left out (`key=value`: with that value only): they change nothing to what the tool does, or the card says them elsewhere. */
const QUIET: Readonly<Record<string, readonly string[]>> = {
  execute_shell: ["timeout_sec", "on_timeout", "strict"],
  shell_job: ["action=start", "label", "wake", "wake_on", "resume_note"],
  edit_file: ["action=str_replace", "action=multi", "expected_sha256"],
  write_file: ["expected_sha256"],
  git_submit: ["draft"],
};
const SHELLS: ReadonlySet<string> = new Set(["execute_shell", "shell_job", "desktop_shell"]);
const isShell = (tool: string): boolean => SHELLS.has(tool) || tool === "skill_run_script";
const isBrowser = (tool: string): boolean => tool.startsWith("pw_");
/** An action longer than this is cut, and the card says by how much. */
const SHOWN_MAX = 20_000;

const asText = (v: unknown): string => (typeof v === "string" && v !== "" ? v : (JSON.stringify(v) ?? ""));
/** What the tools read as `false`. */
const NO = /^(?:0|f|n|no|off|false)$/iu;
/** Characters that hide or reorder a text are written out. */
const visible = (s: string): string =>
  s.replace(/(?![\t\n\r])[\p{Cc}\p{Cf}]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);

/** A command with the names it is about set apart. */
function marked(command: string, names: readonly string[]): Piece[] {
  const sought = names.flatMap((n) => n.split("*")).filter((n) => n.length > 1);
  if (sought.length === 0) return [{ text: command }];
  const escaped = sought.map((n) => n.replace(/[\\^$.*+?()[\]{}|]/gu, "\\$&"));
  return command
    .split(new RegExp(`(${escaped.join("|")})`, "u"))
    .map((text, i) => (i % 2 ? { text, tone: "strong" as const } : { text }));
}

/** Each argument on its line, and each step of a list of them. */
function fields(tool: string, args: JsonObject): Piece[] {
  const quiet = isBrowser(tool) ? ["session_id"] : (QUIET[tool] ?? []);
  const each = (v: unknown): readonly unknown[] => (Array.isArray(v) && v.some(isObject) ? v : [v]);
  return Object.entries(args)
    .filter(([k, v]) => v !== undefined && !quiet.includes(k) && !quiet.includes(`${k}=${asText(v)}`))
    .flatMap(([k, v]) => each(v).map((x) => ({ text: `${k}: ${asText(x)}` })));
}

/** An edit: its other fields, then the lines it takes out and puts in. */
function editOf(edit: unknown): Piece[] {
  if (!isObject(edit)) return [{ text: asText(edit) }];
  const { old_str, new_str, ...rest } = edit;
  const lines = (v: unknown, sign: string, tone: "minus" | "plus"): Piece[] =>
    v === undefined || v === "" ? [] : [{ text: asText(v).replace(/^/gmu, `${sign} `), tone }];
  return [...fields("edit_file", rest), ...lines(old_str, "-", "minus"), ...lines(new_str, "+", "plus")];
}

/** Whether a card is about a connection asked for by calls already started (`<call>#<n>`). */
const isConnection = (callId: string): boolean => callId.includes("#");

/** The exact action, line by line: a command, a file and what becomes of it, else each argument. */
function actionOf(
  { tool, args, callId }: Approval,
  names: readonly string[],
): { shell: boolean; lines: Piece[][] } {
  const alone = (pieces: readonly Piece[]): Piece[][] => pieces.map((p) => [p]);
  const line = (v: unknown, tone?: "strong"): Piece[][] =>
    v === undefined ? [] : [[{ text: asText(v), ...(tone && { tone }) }]];
  // A connection that several calls may ask for.
  if (isConnection(callId) && Array.isArray(args["commands"])) {
    const shell = isShell(tool);
    const prompt = (i: number): Piece[] => (shell && i > 0 ? [{ text: "$ " }] : []);
    return {
      shell,
      lines: args["commands"].map((c, i) => [...prompt(i), ...marked(asText(c), names)]),
    };
  }
  if (SHELLS.has(tool) && args["command"] !== undefined) {
    const { command, ...rest } = args;
    return { shell: true, lines: [marked(asText(command), names), ...alone(fields(tool, rest))] };
  }
  if (tool === "skill_run_script") {
    const { name, script, args: given, ...rest } = args;
    const words = [`${asText(name)}/${asText(script)}`, ...asArray(given).map(asText)];
    const command = words.map((w) => (/\s/u.test(w) ? JSON.stringify(w) : w)).join(" ");
    return { shell: true, lines: [marked(command, names), ...alone(fields(tool, rest))] };
  }
  if (tool === "edit_file") {
    const { path, edits, ...edit } = args;
    return {
      shell: false,
      lines: [...line(path, "strong"), ...alone([edit, ...asArray(edits)].flatMap(editOf))],
    };
  }
  if (tool === "git_submit") {
    const { title, body, repo, ...rest } = args;
    const other = names.includes(asText(repo)) ? rest : { repo, ...rest };
    return { shell: false, lines: [...line(title, "strong"), ...alone(fields(tool, other)), ...line(body)] };
  }
  const { path, content, ...rest } = args;
  const written = tool === "write_file";
  const others = alone(fields(tool, written ? rest : { ...rest, content }));
  return { shell: false, lines: [...line(path, "strong"), ...others, ...(written ? line(content) : [])] };
}

/** The lines as one text, cut when it is too long. */
function pieces(lines: readonly (readonly Piece[])[]): Piece[] {
  let left = SHOWN_MAX;
  let cut = 0;
  const all = lines.flatMap((l, i) => (i > 0 ? [{ text: "\n" }, ...l] : l));
  const shown = all.flatMap((p) => {
    const text = visible(p.text);
    const kept = text.slice(0, left);
    left -= kept.length;
    cut += text.length - kept.length;
    return kept === "" ? [] : [{ ...p, text: kept }];
  });
  return cut > 0 ? [...shown, { text: "\n" }, { text: t("chat:approval.cut", { count: cut }) }] : shown;
}

/** What the card of `a` shows. */
export function describeCard(a: Approval): CardView {
  const reasons = a.reasons.map((k) => ({ rule: splitKey(k).rule, ...approvalLabel(visible(k)) }));
  const groups = new Map<string, typeof reasons>();
  for (const r of reasons) {
    const kind = r.whole ? r.name : r.kind;
    groups.set(kind, [...(groups.get(kind) ?? []), r]);
  }
  const [first = [], ...others] = groups.values();
  const details = detailsOf(
    a,
    first.map((r) => r.rule),
  );
  if (a.tool === "git_submit")
    details.push(
      t(
        NO.test(asText(a.args["draft"])) ? "chat:approval.detail.pull_request" : "chat:approval.detail.draft",
      ),
    );
  if (isConnection(a.callId) && isShell(a.tool))
    details.push(t("chat:approval.detail.commands", { count: asArray(a.args["commands"]).length || 1 }));
  if (isConnection(a.callId) && isBrowser(a.tool)) details.push(t("chat:approval.detail.page"));
  const names = reasons.filter((r) => !r.whole).map((r) => r.name);
  const { shell, lines } = actionOf(a, names);
  const asked = names.map((n) => (a.ports.length > 0 ? `${n}:${a.ports.join(",")}` : n)).join("\n");
  return {
    title: titleOf(first) || a.tool,
    details: [t("chat:approval.required"), details.join(", "), ...others.map(titleOf)]
      .filter(Boolean)
      .join(" · "),
    covers: namesInShort(reasons.map((r) => r.name)),
    action: pieces(lines.length > 0 ? lines : [[{ text: asked || a.tool }]]),
    shell,
  };
}

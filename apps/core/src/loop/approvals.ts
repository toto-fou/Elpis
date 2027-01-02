// SPDX-License-Identifier: MIT
/** apps/core/src/loop/approvals.ts — approvals: what each call of a batch waits for (rules, hosts it names, the account's own rules, sensitive files, chat mode), the card and its answer, the refusal the model reads. */
import { bestEffort, CancelledError, estDict, inTurn, webAddress } from "@elpis/common";
import type { Dict, Places } from "@elpis/common";
import { featureEnabled } from "@elpis/config";
import {
  addressesNamed,
  analyzeArgv,
  analyzeCommand,
  closedPaths,
  matchesRule,
  matchesSensitive,
  normalizePath,
  resolvedAgainst,
  uncheckable,
} from "@elpis/contracts";
import type {
  ApprovalAnswer,
  ApprovalCustomRule,
  ApprovalRule,
  ApprovalScope,
  CommandAnalysis,
  EvenementFlux,
  NamedHost,
} from "@elpis/contracts";
import { unquote } from "@elpis/mcp-tools";
import { stripWorkPrefix } from "@elpis/security";

import type { Confirmation } from "../tools/categories";
import { err } from "../tools/erreur-outil";
import { emit } from "./evenements";
import type { SurEvenement } from "./evenements";
import { approvalPort } from "./ports";
import type { ApprovalPort, ApprovalState, NetworkRule } from "./ports";
import type { PreparedCall } from "./prepared-call";

/** The user's answer to a card; `comment`: with a refusal, what to do instead. */
export interface Answer {
  readonly answer: ApprovalAnswer;
  readonly comment?: string | undefined;
}
/** Who answers the cards of a run. */
type Asked = { readonly uid: number; readonly chatId: string };

const pending = new Map<string, (r: Answer) => void>();
const answerKey = (uid: number, chatId: string, callId: string): string =>
  `${uid}\u0000${chatId}\u0000${callId}`;

/** Answer of the user to the call `callId` of their chat; false when nothing waits for it. */
export function answerApproval(uid: number, chatId: string, callId: string, r: Answer): boolean {
  const resolve = pending.get(answerKey(uid, chatId, callId));
  resolve?.(r);
  return resolve !== undefined;
}

/** Chats whose turn waits for an answer. */
export const waitingChats = (): { uid: number; chatId: string }[] =>
  [...pending.keys()].map((k) => {
    const [uid, chatId = ""] = k.split("\u0000");
    return { uid: Number(uid), chatId };
  });

/** The answer, however long it takes (the card comes back after a reload); an abort of `signal` rejects as a cancellation. */
function waitForAnswer(k: string, signal: AbortSignal | undefined): Promise<Answer> {
  return new Promise<Answer>((resolve, reject) => {
    const onAbort = (): void => {
      pending.delete(k);
      reject(new CancelledError("User cancelled"));
    };
    pending.set(k, (r) => {
      signal?.removeEventListener("abort", onAbort);
      pending.delete(k);
      resolve(r);
    });
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Cards of each chat, one at a time. */
export const cardTurns = new Map<string, Places>();
export const chatTurn = (uid: number, chatId: string): string => `${uid}\u0000${chatId}`;

/** What a card shows: `reasons` are the keys an approval is kept as, `<rule>[.<variant>]:<target>`, `sensitive:<pattern>`, `type:<command type>`, `command:`, `path:` or `tool:<pattern>`, `step:<tool>`. */
type Card = Omit<Extract<EvenementFlux, { type: "approval_request" }>, "type" | "_s" | "_t">;

/** Shows a card in the chat, waits for its answer and keeps an approval that lasts; an abort of `signal` rejects as a cancellation. */
export async function askCard(
  q: Asked,
  port: ApprovalPort | null,
  onEvent: SurEvenement,
  signal: AbortSignal | undefined,
  card: Card,
): Promise<Answer> {
  if (signal?.aborted) throw new CancelledError("User cancelled");
  // Waited for before it shows: another tab may answer first.
  const [{ answer: said, comment }] = await Promise.all([
    waitForAnswer(answerKey(q.uid, q.chatId, card.call_id), signal),
    emit(onEvent, { type: "approval_request", ...card }),
  ]);
  // Only what the card offers is kept: anything else holds for this call.
  const answer = said === "deny" || card.scopes.includes(said) ? said : "once";
  await emit(onEvent, {
    type: "approval_result",
    call_id: card.call_id,
    decision: answer === "deny" ? "deny" : "allow",
  });
  if (answer === "chat" || answer === "account")
    await bestEffort("[loop] approval not kept", () =>
      port?.keep(q.uid, answer === "chat" ? q.chatId : null, card.reasons),
    );
  return { answer, comment };
}

/** Rules an account may approve for good from a card; the others open for good in Settings only. */
const LASTING: ReadonlySet<string> = new Set<ApprovalRule>([
  "network_lan",
  "network_internet",
  "git_push",
  "mcp_destructive",
  "memory_skills",
]);

/** Approvals a card offers for its `reasons`; `left`: the program outlives its call, so "once" would not cover its connections. */
export const scopesOf = (reasons: readonly string[], left: boolean): ApprovalScope[] => [
  ...(left ? [] : (["once"] as const)),
  "chat",
  ...(reasons.every((k) => LASTING.has(k.split(/[.:]/u, 1)[0] ?? "")) ? (["account"] as const) : []),
];

const NO_RETRY = "Do not retry it: go on without it or ask the user.";
const REFUSALS = {
  user: ["denied_by_user", "The user refused this action.", NO_RETRY],
  settings: [
    "denied_by_settings",
    "The user's settings forbid this action.",
    "Do not retry it: tell the user it was needed, if it was.",
  ],
  unattended: [
    "approval_required",
    "This action needs the user's approval, and nobody can give it here.",
    "Do not retry it: report that it needs the user's approval.",
  ],
} as const;
type Refusal = keyof typeof REFUSALS;

/** The refusal the model reads; `message` names the rule that refused, when the account wrote it. */
function refusal(reason: Refusal, message?: string): string {
  const [code, text, fix] = REFUSALS[reason];
  return JSON.stringify(err(code, message ?? text, { fix }));
}

/** The refusal of a card; `comment` is the user's instruction, the model follows it. */
const refusedBy = (comment: string | undefined): string =>
  comment
    ? JSON.stringify(
        err("denied_by_user", "The user refused this action and gave an instruction instead.", {
          fix: "Follow the instruction.",
          instruction: comment,
        }),
      )
    : refusal("user");

/** Run, refuse (`message`: the account's rule that refused), or wait behind a card for these reasons. */
type Verdict = "run" | { readonly refuse: Refusal; readonly message?: string } | { readonly ask: string[] };
type Asking = Extract<Verdict, { readonly ask: string[] }>;
const isAsk = (v: Verdict): v is Asking => typeof v === "object" && "ask" in v;
const outcome = (v: Exclude<Verdict, Asking>): string | null =>
  v === "run" ? null : refusal(v.refuse, v.message);

function applies(c: Confirmation, args: Dict): boolean {
  return Object.entries(c.when ?? {}).every(([k, values]) => {
    const v = args[k];
    return typeof v === "string" && values.includes(v);
  });
}

/** Arguments naming what a tool's rule is about, an approval is kept for it; none: the tool itself. */
const TARGET_ARGS: Partial<Record<ApprovalRule, readonly string[]>> = {
  git_push: ["repo"],
  browser_login: ["secret"],
  memory_skills: ["name", "store"],
};

/** Key of a tool's rule: its target and, for a conditional rule, the value of the condition's argument (`memory_skills.replace:user`). */
function ruleKey({ rule, when }: Confirmation, tool: string, args: Dict): string {
  const first = (names: readonly string[]): string | undefined =>
    names.map((k) => args[k]).find((v): v is string => typeof v === "string" && v !== "");
  const variant = first(Object.keys(when ?? {}));
  return `${rule}${variant === undefined ? "" : `.${variant}`}:${first(TARGET_ARGS[rule] ?? []) ?? tool}`;
}
const ownKey = (r: ApprovalCustomRule): string => `${r.kind}:${r.kind === "type" ? r.type : r.pattern}`;

const SHELL_TOOLS: ReadonlySet<string> = new Set(["execute_shell", "shell_job"]);
/** Tools whose commands join the network from the sandbox. */
const NETWORK_TOOLS: ReadonlySet<string> = new Set([...SHELL_TOOLS, "skill_run_script"]);
/** Ways out of the sandbox. */
export type WayOut = "shell" | "browser" | "git";
/** The way a tool may join the network by, null for none. */
export const wayOut = (tool: string): WayOut | null =>
  NETWORK_TOOLS.has(tool) ? "shell" : tool.startsWith("pw_") ? "browser" : isGit(tool) ? "git" : null;
const OFFICE_TOOL = /^(?:docx|xlsx|pptx|pdf|office)_/u;
const OFFICE_PATHS = ["path", "save_as", "template"];
/** Path arguments of the other tools that open files of the sandbox. */
const FILE_PATHS: Readonly<Record<string, readonly string[]>> = {
  read_file: ["path", "paths"],
  write_file: ["path"],
  edit_file: ["path"],
  list_files: ["path"],
  manage_files: ["path", "paths", "dest"],
  code: ["path", "paths", "scope"],
  git_query: ["target"],
  git_write: ["path"],
  git_action: ["paths"],
  git_commit: ["paths"],
  git_clone: ["into_path"],
  git_rf: ["subfolder", "test_file_path"],
  pw_act: ["files"],
  view_image: ["image"],
  edit_image: ["image"],
};
const pathArguments = (tool: string): readonly string[] =>
  OFFICE_TOOL.test(tool) ? OFFICE_PATHS : Object.hasOwn(FILE_PATHS, tool) ? FILE_PATHS[tool]! : [];
const isGit = (tool: string): boolean => tool.startsWith("git_");

/** Texts of an argument: a text, a number, or a list of them. */
export const texts = (v: unknown): string[] =>
  (Array.isArray(v) ? (v as unknown[]) : [v]).flatMap((x) =>
    typeof x === "string" && x !== "" ? [x] : typeof x === "number" ? [String(x)] : [],
  );

/** What a command reads on its input, given as text or in base64. */
function stdinOf({ stdin, stdin_b64: encoded }: Dict): string {
  if (typeof stdin === "string" && stdin !== "") return stdin;
  return typeof encoded === "string" ? Buffer.from(encoded, "base64").toString("utf8") : "";
}

/** A path given to a tool, as written and as the tools read it: without its quotes, the spaces around it or a leading `work/`, `\\` taken for `/`. */
const spellings = (p: string): string[] => [
  ...new Set([p, stripWorkPrefix(unquote(p)).replaceAll("\\", "/")]),
];

/** What the own rules and the sensitive files read of a call: its commands, their types and the absolute paths it names, the folder it works in included; null for any other tool. */
function subjectOf(tool: string, args: Dict): CommandAnalysis | null {
  const text = (k: string): string => (typeof args[k] === "string" ? args[k] : "");
  /** `a` read from the folder argument `folder` names, with the paths of the arguments `more`. */
  const readFrom = (folder: string, a: CommandAnalysis, more: readonly string[] = []): CommandAnalysis => {
    const read = spellings(text(folder)).map((f) => resolvedAgainst(a, normalizePath(f)));
    const named = [folder, ...more].flatMap((k) => texts(args[k])).flatMap(spellings);
    return {
      ...a,
      paths: [...read.flatMap((r) => r.paths), ...named.map((p) => normalizePath(p))],
      names: read.flatMap((r) => r.names),
    };
  };
  if (SHELL_TOOLS.has(tool))
    return text("command").trim() === ""
      ? null
      : readFrom("cwd", analyzeCommand(text("command"), stdinOf(args)), ["save_stdout"]);
  if (tool === "skill_run_script")
    return resolvedAgainst(analyzeArgv([text("script"), ...texts(args["args"])]));
  const paths = pathArguments(tool).flatMap((k) => texts(args[k]));
  // A search by content opens the files of its pattern, a name being looked for at any depth.
  const pattern = text("pattern");
  if (tool === "list_files" && text("search_text") !== "" && /[^*?./]/u.test(pattern))
    paths.push(
      ...spellings(text("path")).map((p) => `${p || "."}/${pattern.includes("/") ? "" : "**/"}${pattern}`),
    );
  if (paths.length === 0 && !isGit(tool)) return null;
  // A revision before the file (`HEAD:.env`).
  const files = tool === "git_query" ? paths.map((p) => p.slice(p.lastIndexOf(":") + 1)) : paths;
  return readFrom("repo", { types: new Set(), commands: [], paths: files.flatMap(spellings), names: [] });
}

function forbids(r: ApprovalCustomRule, subject: CommandAnalysis | null): string {
  const rule = r.kind === "type" ? `rule on ${r.type} commands` : `rule \`${r.pattern}\``;
  return uncheckable(r, subject)
    ? `This command cannot be checked against the user's ${rule}: write it out, without eval, a variable or a substitution as the command name, or a pipe into a shell.`
    : `The user's ${rule} forbids this ${r.kind === "type" ? "command" : r.kind}.`;
}

/** Address a call of the browser, a step of its chain or a clone opens. */
function addressOf(tool: string, a: Dict): unknown {
  if (tool === "git_clone") return a["url"];
  if (tool === "git_action") return a["action"] === "clone" ? a["target"] : null;
  const act = [a["action"], a["do"], a["op"], a["type"]].find((v) => typeof v === "string" && v !== "");
  if (act === "tab_new") return a["value"] || a["v"];
  return act === "start" || act === "goto" ? a["url"] : null;
}

/** Hosts a call names outright, each with its port when it is known. */
function hostsNamed(tool: string, args: Dict): NamedHost[] {
  const { command, actions } = args;
  if (SHELL_TOOLS.has(tool)) return typeof command === "string" ? addressesNamed(command, stdinOf(args)) : [];
  if (wayOut(tool) === null) return [];
  return (Array.isArray(actions) ? actions.filter(estDict) : [args]).flatMap((a) => {
    const given = addressOf(tool, a);
    return (typeof given === "string" ? webAddress(given) : null) ?? [];
  });
}

/** The run whose calls are judged. */
export interface ApprovalRun {
  readonly userId: number | null;
  readonly chatId: string | null;
  /** Someone can answer in this run; otherwise a card refuses. */
  readonly askApprovals: boolean;
  /** What the user approved for a call, before it runs (`clearance`). */
  readonly cleared: Set<string>;
  readonly onEvent: SurEvenement;
  readonly signal: AbortSignal | undefined;
}

interface ApprovalOptions extends ApprovalRun {
  /** Whether this run offers the tool: a call of another one does not run, and asks nothing. */
  readonly offered: (tool: string) => boolean;
  readonly confirmations: ReadonlyMap<string, Confirmation> | undefined;
  /** Tools that change nothing: step mode runs them without asking. */
  readonly readOnlyTools: ReadonlySet<string> | undefined;
}

/** What `cleared` holds: the call and the key approved for it. */
export const clearance = (callId: string, key: string): string => `${callId}\u0000${key}`;
const stepKey = (p: PreparedCall): string => `step:${p.tool_name}`;

/** A command that may go on after its call. */
export const leftRunning = (p: PreparedCall): boolean =>
  p.tool_name === "shell_job" ||
  (p.final_args["background"] ?? false) !== false ||
  p.final_args["on_timeout"] === "detach_and_wake";

/** How long what the account chose is taken to hold (ms): the calls that start together share one reading. */
const CHOSEN_MS = 100;

/** Approvals of a batch, null when nothing can ask or refuse, or the beta feature is off for the account: `(idx, signal)` gives the refusal that replaces call `idx`, or null to run it, by what the account chose at that moment: asked before the call waits for its place, then once it has it. The calls that ask wait one at a time, in the model's order, each behind one card that gives all its reasons. Per call, what the user did not let through yet: any Deny, then sensitive files (they ask even in auto mode), then, outside auto mode, the tool's rule, the hosts the command names, the own rules, else step mode. The local tools are told (`meta.closed`) what the account forbids of its sandbox: its tool host closes it before they run. */
export async function planApprovals(
  prepared: readonly PreparedCall[],
  o: ApprovalOptions,
): Promise<((idx: number, signal?: AbortSignal) => Promise<string | null>) | null> {
  const local = prepared.map((p) => p.meta).filter((meta) => meta !== null);
  const close = (paths: readonly string[]): void => local.forEach((meta) => (meta["closed"] = paths));
  if (!featureEnabled("approvals")) {
    close([]);
    return null;
  }
  const runs = (p: PreparedCall): boolean => !p.args_error && o.offered(p.tool_name);
  const confs = prepared.map((p) => {
    const c = o.confirmations?.get(p.tool_name);
    return c !== undefined && runs(p) && applies(c, p.final_args) ? c : null;
  });
  if (local.length === 0 && !prepared.some(runs)) return null;
  const port = approvalPort();
  if (port === null) return null;
  let readAt = -Infinity;
  const read = async (): Promise<ApprovalState> => {
    const now = await port.state(o.userId, o.chatId);
    close(now.enabled ? closedPaths(now.custom) : []);
    readAt = performance.now();
    return now;
  };
  let s = await read();
  if (!s.enabled) return null;
  const who: Asked | null =
    o.askApprovals && o.userId !== null && o.chatId !== null ? { uid: o.userId, chatId: o.chatId } : null;
  const subjects = prepared.map((p) => (runs(p) ? subjectOf(p.tool_name, p.final_args) : null));

  /** Hosts call `p` names outright: asked before it starts, it does not wait for a connection. */
  const named = async (
    p: PreparedCall,
  ): Promise<{ rule: NetworkRule; key: string; port: number | null }[]> => {
    const asks = s.rules.network_lan === "ask" || s.rules.network_internet === "ask";
    if (who === null || s.mode === "auto" || !asks || !runs(p)) return [];
    const found = hostsNamed(p.tool_name, p.final_args);
    if (found.length === 0) return [];
    const ruled = await port.networkRules(who.uid, found, wayOut(p.tool_name) === "browser");
    return found.flatMap((h, i) => {
      const rule = ruled[i] ?? null;
      return rule === null ? [] : [{ rule, key: `${rule}:${h.host}`, port: h.port }];
    });
  };
  const hosts = await Promise.all(prepared.map(named));

  const verdict = (idx: number): Verdict => {
    const p = prepared[idx];
    const c = confs[idx] ?? null;
    const subject = subjects[idx] ?? null;
    if (p === undefined || !runs(p) || !s.enabled) return "run";
    const waits = (k: string): boolean => !o.cleared.has(clearance(p.call_id, k));
    const key = c === null ? "" : ruleKey(c, p.tool_name, p.final_args);
    if (c !== null && s.rules[c.rule] === "deny" && waits(key)) return { refuse: "settings" };
    const hits = s.custom.filter((r) => waits(ownKey(r)) && matchesRule(r, p.tool_name, subject));
    const denied = hits.find((r) => r.action === "deny");
    if (denied !== undefined) return { refuse: "settings", message: forbids(denied, subject) };
    const secrets =
      subject === null
        ? []
        : s.sensitive.filter((f) => waits(`sensitive:${f}`) && matchesSensitive(f, subject));
    const [firstSecret] = secrets;
    if (firstSecret !== undefined && s.sensitiveMode === "deny")
      return {
        refuse: "settings",
        message: `The user's settings forbid opening sensitive files (\`${firstSecret}\`).`,
      };
    const ruled = c !== null && s.rules[c.rule] === "ask" ? [key] : [];
    const reasons = [
      ...(s.sensitiveMode === "ask" ? secrets.map((pattern) => `sensitive:${pattern}`) : []),
      ...(s.mode === "auto"
        ? []
        : [
            ...ruled,
            ...(hosts[idx] ?? []).filter((h) => s.rules[h.rule] === "ask").map((h) => h.key),
            ...hits.map(ownKey),
          ]),
    ];
    const ask = [...new Set(reasons)].filter((k) => !s.grants.includes(k) && waits(k));
    if (ask.length > 0) return { ask };
    // A rule the user already approved covers its call in step mode too.
    const step = stepKey(p);
    const steps = s.mode === "step" && o.readOnlyTools?.has(p.tool_name) !== true && ruled.length === 0;
    return steps && !s.grants.includes(step) && waits(step) ? { ask: [step] } : "run";
  };
  const first = prepared.map((_, i) => verdict(i));
  // Alone, the call starts right now.
  if (first.length === 1 && first[0] === "run") return null;
  const asked = first.flatMap((v, i) => (isAsk(v) ? [i] : []));

  const card = async (idx: number, q: Asked, signal: AbortSignal | undefined): Promise<string | null> => {
    // An answer, a mode or a rule changed meanwhile may have settled this one.
    s = await read();
    const v = verdict(idx);
    if (!isAsk(v)) return outcome(v);
    if (!asked.includes(idx)) asked.push(idx);
    const p = prepared[idx]!;
    const joined = (hosts[idx] ?? []).filter((h) => v.ask.includes(h.key));
    const r = await askCard(q, port, o.onEvent, signal, {
      call_id: p.call_id,
      tool: p.tool_name,
      reasons: v.ask,
      ports: [...new Set(joined.flatMap((h) => h.port ?? []))],
      args: p.final_args,
      scopes: scopesOf(v.ask, joined.length > 0 && leftRunning(p)),
      step: asked.indexOf(idx) + 1,
      steps: asked.length,
    });
    readAt = -Infinity;
    if (r.answer === "deny") return refusedBy(r.comment);
    for (const k of [...v.ask, stepKey(p)]) o.cleared.add(clearance(p.call_id, k));
    return null;
  };

  return async (idx, signal = o.signal) => {
    if (performance.now() - readAt > CHOSEN_MS) s = await read();
    const v = verdict(idx);
    if (!isAsk(v)) return outcome(v);
    if (who === null) return refusal("unattended");
    return inTurn(cardTurns, chatTurn(who.uid, who.chatId), () => card(idx, who, signal));
  };
}

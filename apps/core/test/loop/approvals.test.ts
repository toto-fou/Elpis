// SPDX-License-Identifier: MIT
/** apps/core/test/loop/approvals.test.ts — approvals: mode of each rule (account, configuration), mode of the chat (standard, auto, step), one card with every reason of a call, the wait for the user's answer (approve, refuse, instruct, no delay, Stop), what is kept for the chat or the account, hosts asked for before a command starts, runs nobody can answer, the account's own rules and sensitive files, rule of a tool descriptor. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { brancherJournal, CancelledError, resetWarnThrottle } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config, overrideConfig } from "@elpis/config";
import type { ApprovalAnswer } from "@elpis/contracts";
import { unquote } from "@elpis/mcp-tools";
import { lexicalRel } from "@elpis/security";
import { afterEach, describe, expect, it, vi } from "vitest";

import { approvalPort, installApprovals } from "../../src/loop/ports";
import type { NetworkRule } from "../../src/loop/ports";
import type { PreparedCall } from "../../src/loop/prepared-call";
import { planApprovals as plan, answerApproval, clearance } from "../../src/loop/approvals";
import { extractConfirm } from "../../src/tools/categories";
import type { Confirmation } from "../../src/tools/categories";
import type { ToolDescriptor } from "../../src/tools/tool-descriptor-schema";
import { approvalState } from "./approval-state";
import type { ApprovalChoices } from "./approval-state";

const CONFIRMATIONS = new Map<string, Confirmation>([
  ["skill_delete", { rule: "memory_skills" }],
  ["skill_save", { rule: "memory_skills", when: { mode: ["update", "restore"] } }],
  ["memory", { rule: "memory_skills", when: { action: ["remove", "replace", "rewrite"] } }],
  ["git_submit", { rule: "git_push" }],
  ["pw_login", { rule: "browser_login" }],
  ["desktop_act", { rule: "desktop_control" }],
  ["drop_table", { rule: "mcp_destructive" }],
]);

const call = (tool: string, args: Dict, id = "c1"): PreparedCall => ({
  call_id: id,
  tool_name: tool,
  final_args: args,
  meta: null,
});
const push = (repo: string, id = "c1"): PreparedCall => call("git_submit", { repo, title: "t" }, id);
const shell = (command: string, id = "c1"): PreparedCall => call("execute_shell", { command }, id);

const READ_ONLY = new Set(["read_file", "list_files", "web_search"]);

interface PortSetup {
  failWrite?: boolean;
  /** Rule of a host; absent: everything is on the local network. */
  network?: (host: string) => NetworkRule | null;
}

/** Port of the account and chat; returns what is kept (`chat` null: for the account), the chats read, and `change` for what the account chooses meanwhile. */
function port({ failWrite, network, ...choices }: PortSetup & ApprovalChoices = {}) {
  let chosen: ApprovalChoices = choices;
  const kept: { chat: string | null; keys: readonly string[] }[] = [];
  const reads: (string | null)[] = [];
  installApprovals({
    state: (_uid, chatId) => {
      reads.push(chatId);
      const grants = [...(chosen.grants ?? []), ...kept.flatMap((k) => k.keys)];
      return Promise.resolve(approvalState({ ...chosen, grants }));
    },
    keep: (_uid, chat, keys) => {
      if (failWrite === true) return Promise.reject(new Error("database locked"));
      kept.push({ chat, keys });
      return Promise.resolve();
    },
    revoke: () => Promise.reject(new Error("unused")),
    networkRules: (_uid, hosts) =>
      Promise.resolve(hosts.map((h) => (network ? network(h.host) : "network_lan"))),
  });
  return { kept, reads, change: (o: ApprovalChoices) => void (chosen = { ...chosen, ...o }) };
}

function options(
  evts: Dict[],
  o: { askApprovals?: boolean; signal?: AbortSignal; offered?: (tool: string) => boolean } = {},
) {
  return {
    offered: o.offered ?? (() => true),
    confirmations: CONFIRMATIONS,
    readOnlyTools: READ_ONLY,
    userId: 7,
    chatId: "chat-1",
    askApprovals: o.askApprovals ?? true,
    cleared: new Set<string>(),
    onEvent: (e: Dict) => {
      evts.push(e);
    },
    signal: o.signal,
  };
}

/** What becomes of each call of a batch, as the loop asks it: before its place, then once it has it. */
async function planOrFail(...a: Parameters<typeof plan>) {
  const gate = await plan(...a);
  if (gate === null) throw new Error("no call of the batch needs an approval");
  return async (idx: number, signal?: AbortSignal): Promise<string | null> =>
    (await gate(idx, signal)) ?? (await gate(idx, signal));
}

/** Whether every call of a batch runs, without a card. */
async function allRun(prepared: PreparedCall[], o: Parameters<typeof plan>[1]): Promise<boolean> {
  const evts: Dict[] = [];
  const gate = await plan(prepared, { ...o, onEvent: (e: Dict) => void evts.push(e) });
  const all = gate === null ? [] : await Promise.all(prepared.map((_, i) => gate(i)));
  return evts.length === 0 && all.every((r) => r === null);
}

/** Tools recorded in `<file>.golden.json`. */
const recordedTools = (file: string): ToolDescriptor[] =>
  (
    JSON.parse(readFileSync(new URL(`../../../../${file}.golden.json`, import.meta.url), "utf-8")) as {
      outils: ToolDescriptor[];
    }
  ).outils;

const refusalOf = (r: string | null): Dict => JSON.parse(r ?? "{}") as Dict;
const code = (r: string | null): unknown => (r === null ? null : refusalOf(r)["error"]);
const requests = (evts: Dict[]): Dict[] => evts.filter((e) => e["type"] === "approval_request");

/** Resolves once the run waits for call `id`. */
async function waitingFor(evts: Dict[], id: string): Promise<void> {
  await vi.waitFor(() => expect(requests(evts).some((e) => e["call_id"] === id)).toBe(true));
}

/** The answer to call `id` once the run waits for it. */
async function answer(evts: Dict[], id: string, a: ApprovalAnswer, comment?: string): Promise<void> {
  await waitingFor(evts, id);
  expect(answerApproval(7, "chat-1", id, { answer: a, comment })).toBe(true);
}

/** One call, its card answered: what the card showed and what became of the call. */
async function one(p: PreparedCall, a: ApprovalAnswer) {
  const evts: Dict[] = [];
  const gate = await planOrFail([p], options(evts));
  const outcome = gate(0);
  await answer(evts, p.call_id, a);
  const result = await outcome;
  return { card: requests(evts)[0] ?? {}, result };
}

/** Warnings logged while `fn` runs. */
async function warningsOf(fn: () => Promise<void>): Promise<string[]> {
  resetWarnThrottle();
  const warnings: string[] = [];
  brancherJournal(() => ({
    debug: () => undefined,
    info: () => undefined,
    warn: (m: unknown) => void warnings.push(String(m)),
    error: () => undefined,
  }));
  try {
    await fn();
  } finally {
    brancherJournal(null);
  }
  return warnings;
}

afterEach(() => {
  installApprovals(null);
  vi.useRealTimers();
});

describe("mode of a rule", () => {
  it("a call no rule names, or whose condition does not hold, runs without asking", async () => {
    port({ rules: { memory_skills: "ask" } });
    const prepared = [
      call("read_file", { path: "a" }),
      call("memory", { action: "add", content: "x" }, "c2"),
      call("skill_save", { name: "deploy", body: "b", mode: "create" }, "c3"),
      call("skill_save", { name: "deploy", body: "b" }, "c4"),
    ];
    expect(await allRun(prepared, options([]))).toBe(true);
  });

  it("a tool this run does not offer asks nothing and is not refused here", async () => {
    port({ mode: "step", rules: { git_push: "deny" } });
    const batch = [push("a"), shell("curl http://192.168.1.4/", "c2"), shell("cat .env", "c3")];
    expect(await allRun(batch, options([], { offered: () => false }))).toBe(true);
  });

  it("the beta feature turned off (admin or account): nothing asks, nothing is refused", async () => {
    port({ rules: { git_push: "deny" }, enabled: false });
    const evts: Dict[] = [];
    expect(await plan([push("portal")], options(evts))).toBeNull();
    expect(await plan([push("portal")], options(evts, { askApprovals: false }))).toBeNull();
    expect(evts).toEqual([]);
  });

  it("the account's choice wins over the configuration's default; Allow runs, Deny refuses without asking", async () => {
    port({ rules: { git_push: "allow", memory_skills: "deny" } });
    const evts: Dict[] = [];
    const prepared = [push("portal"), call("memory", { action: "rewrite", content: "a" }, "c2")];
    const gate = await planOrFail(prepared, options(evts));
    expect(await gate(0)).toBeNull();
    expect(code(await gate(1))).toBe("denied_by_settings");
    expect(evts).toEqual([]);
  });

  it("without the account's choice, the configuration's default applies; memory and skills are allowed", async () => {
    port();
    expect(await plan([call("skill_delete", { name: "x" })], options([]))).toBeNull();
    const restore = overrideConfig({
      TOOL_CONFIRM_DEFAULTS: { ...config.TOOL_CONFIRM_DEFAULTS, mcp_destructive: "allow" },
    });
    try {
      expect(await plan([call("drop_table", {})], options([]))).toBeNull();
      port({ rules: { mcp_destructive: "deny" } });
      const gate = await planOrFail([call("drop_table", {})], options([]));
      expect(code(await gate(0))).toBe("denied_by_settings");
    } finally {
      restore();
    }
  });

  it("Ask refuses at once where nobody can answer (routine, subagent, wake)", async () => {
    port();
    const evts: Dict[] = [];
    const gate = await planOrFail([push("portal")], options(evts, { askApprovals: false }));
    expect(code(await gate(0))).toBe("approval_required");
    expect(evts).toEqual([]);
  });
});

describe("waiting for the user", () => {
  it("the card gives the key an approval is kept as, the call and the answers; approved, the call runs", async () => {
    port();
    const evts: Dict[] = [];
    const gate = await planOrFail([push("portal")], options(evts));
    const outcome = gate(0);
    await answer(evts, "c1", "once");
    expect(await outcome).toBeNull();
    expect(evts).toEqual([
      {
        type: "approval_request",
        call_id: "c1",
        tool: "git_submit",
        reasons: ["git_push:portal"],
        ports: [],
        args: { repo: "portal", title: "t" },
        scopes: ["once", "chat", "account"],
        step: 1,
        steps: 1,
      },
      { type: "approval_result", call_id: "c1", decision: "allow" },
    ]);
  });

  it("refused, the model reads why; an answer for another account or call finds nothing", async () => {
    port();
    const evts: Dict[] = [];
    const gate = await planOrFail([push("portal")], options(evts));
    const outcome = gate(0);
    await waitingFor(evts, "c1");
    expect(answerApproval(8, "chat-1", "c1", { answer: "once" })).toBe(false);
    expect(answerApproval(7, "chat-1", "c9", { answer: "once" })).toBe(false);
    await answer(evts, "c1", "deny");
    const r = refusalOf(await outcome);
    expect(r).toMatchObject({ ok: false, error: "denied_by_user", message: "The user refused this action." });
    expect(r["fix"]).toMatch(/^Do not retry it/);
    expect(r).not.toHaveProperty("instruction");
  });

  it("refused with an instruction, the model reads it", async () => {
    port();
    const evts: Dict[] = [];
    const gate = await planOrFail([push("portal")], options(evts));
    const outcome = gate(0);
    await answer(evts, "c1", "deny", "Squash the commits first.");
    expect(refusalOf(await outcome)).toEqual({
      ok: false,
      error: "denied_by_user",
      message: "The user refused this action and gave an instruction instead.",
      fix: "Follow the instruction.",
      instruction: "Squash the commits first.",
    });
  });

  it("no delay: the call still waits after hours, then the answer runs it", async () => {
    vi.useFakeTimers();
    port();
    const evts: Dict[] = [];
    const gate = await planOrFail([push("portal")], options(evts));
    const outcome = gate(0);
    await vi.waitFor(() => expect(evts).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(5 * 3_600_000);
    expect(evts).toHaveLength(1);
    expect(answerApproval(7, "chat-1", "c1", { answer: "once" })).toBe(true);
    expect(await outcome).toBeNull();
  });

  it("Stop, or the abort of the call's own batch, ends the wait as a cancellation, without a result event", async () => {
    for (const own of [false, true]) {
      port();
      const evts: Dict[] = [];
      const stop = new AbortController();
      const gate = await planOrFail([push("portal")], options(evts, own ? {} : { signal: stop.signal }));
      const outcome = own ? gate(0, stop.signal) : gate(0);
      await waitingFor(evts, "c1");
      stop.abort();
      await expect(outcome).rejects.toBeInstanceOf(CancelledError);
      expect(evts.map((e) => e["type"])).toEqual(["approval_request"]);
    }
  });

  it("two calls of a batch ask one at a time, numbered; kept for the chat or the account, the same target asks no more", async () => {
    for (const a of ["chat", "account"] as const) {
      const { kept } = port();
      const evts: Dict[] = [];
      const gate = await planOrFail([push("portal"), push("portal", "c2")], options(evts));
      const both = Promise.all([gate(0), gate(1)]);
      await waitingFor(evts, "c1");
      expect(requests(evts)).toHaveLength(1);
      expect(evts[0]).toMatchObject({ step: 1, steps: 2 });
      await answer(evts, "c1", a);
      expect(await both).toEqual([null, null]);
      expect(kept).toEqual([{ chat: a === "chat" ? "chat-1" : null, keys: ["git_push:portal"] }]);
      expect(requests(evts)).toHaveLength(1);
    }
  });

  it("approved once, the same target asks again in the batch", async () => {
    const { kept } = port();
    const evts: Dict[] = [];
    const gate = await planOrFail([push("portal"), push("portal", "c2")], options(evts));
    const both = Promise.all([gate(0), gate(1)]);
    await answer(evts, "c1", "once");
    await answer(evts, "c2", "deny");
    expect((await both).map(code)).toEqual([null, "denied_by_user"]);
    expect(requests(evts)[1]).toMatchObject({ step: 2, steps: 2 });
    expect(kept).toEqual([]);
  });

  it("a card that waited its turn follows the mode, the rules and the approvals of that moment", async () => {
    for (const [change, outcome] of [
      [{ mode: "auto" }, null],
      [{ grants: ["git_push:billing"] }, null],
      [{ rules: { git_push: "deny" } }, "denied_by_settings"],
      [{ enabled: false }, null],
    ] as const) {
      const { change: meanwhile } = port();
      const evts: Dict[] = [];
      const gate = await planOrFail([push("portal"), push("billing", "c2")], options(evts));
      const both = Promise.all([gate(0), gate(1)]);
      await waitingFor(evts, "c1");
      meanwhile(change);
      await answer(evts, "c1", "once");
      expect((await both).map(code)).toEqual([null, outcome]);
      expect(requests(evts)).toHaveLength(1);
    }
  });

  it("an approval that cannot be written is logged, holds for its call and is asked again for the next", async () => {
    const warnings = await warningsOf(async () => {
      port({ failWrite: true });
      const evts: Dict[] = [];
      const gate = await planOrFail([push("portal"), push("portal", "c2")], options(evts));
      const both = Promise.all([gate(0), gate(1)]);
      await answer(evts, "c1", "account");
      await answer(evts, "c2", "deny");
      expect((await both).map(code)).toEqual([null, "denied_by_user"]);
    });
    expect(warnings.some((w) => w.includes("[loop] approval not kept"))).toBe(true);
  });
});

describe("mode of the chat", () => {
  const write = (path: string, id = "c1"): PreparedCall => call("write_file", { path }, id);

  it("what the account chose is read once for the calls that start together, again for one that starts later", async () => {
    const { reads, change } = port();
    const gate = await planOrFail([write("a"), write("b", "c2"), write("c", "c3")], options([]));
    expect(await Promise.all([gate(0), gate(1)])).toEqual([null, null]);
    expect(reads).toEqual(["chat-1"]);
    change({ custom: [{ kind: "path", pattern: "/work/c", action: "deny" }] });
    await new Promise((ok) => setTimeout(ok, 150));
    expect(code(await gate(2))).toBe("denied_by_settings");
    expect(reads).toEqual(["chat-1", "chat-1"]);
  });

  it("a call that waited for its place: a rule that forbids it holds, what the user let through stays", async () => {
    const { change } = port();
    const evts: Dict[] = [];
    const gate = await plan([push("portal"), write("a", "c2")], options(evts));
    const waiting = gate?.(0);
    await answer(evts, "c1", "once");
    expect([await waiting, await gate?.(1)]).toEqual([null, null]);
    change({
      mode: "step",
      rules: { git_push: "deny" },
      custom: [{ kind: "path", pattern: "/work/a", action: "deny" }],
    });
    await new Promise((ok) => setTimeout(ok, 150));
    expect(await gate?.(0)).toBeNull();
    expect(code((await gate?.(1)) ?? null)).toBe("denied_by_settings");
    expect(requests(evts)).toHaveLength(1);
  });

  it("the calls after a card follow the mode and the rules chosen meanwhile", async () => {
    const { change } = port();
    const evts: Dict[] = [];
    const prepared = [write(".env"), write("prod/a.txt", "c2"), write("b.txt", "c3")];
    const gate = await planOrFail(prepared, options(evts));
    const first = gate(0);
    await waitingFor(evts, "c1");
    change({ mode: "step", custom: [{ kind: "path", pattern: "/work/prod/", action: "deny" }] });
    await answer(evts, "c1", "once");
    expect(await first).toBeNull();
    expect(code(await gate(1))).toBe("denied_by_settings");
    const third = gate(2);
    await answer(evts, "c3", "deny");
    expect(code(await third)).toBe("denied_by_user");
    expect(requests(evts)[1]).toMatchObject({ call_id: "c3", step: 2, steps: 2 });
  });

  it("auto: what would ask runs without a card, also where nobody can answer; Deny still refuses", async () => {
    port({ mode: "auto", rules: { memory_skills: "deny" } });
    const evts: Dict[] = [];
    const prepared = [push("portal"), call("memory", { action: "rewrite", content: "a" }, "c2")];
    for (const askApprovals of [true, false]) {
      const gate = await planOrFail(prepared, options(evts, { askApprovals }));
      expect(await gate(0)).toBeNull();
      expect(code(await gate(1))).toBe("denied_by_settings");
    }
    expect(evts).toEqual([]);
  });

  it("step: a call that is not read-only asks, even under Allow; read-only runs; Deny refuses; nothing is kept for good", async () => {
    port({ mode: "step", rules: { git_push: "allow", memory_skills: "deny" } });
    const evts: Dict[] = [];
    const prepared = [
      call("read_file", { path: "a" }, "c1"),
      write("b", "c2"),
      push("portal", "c3"),
      call("memory", { action: "remove", target: "t" }, "c4"),
    ];
    const gate = await planOrFail(prepared, options(evts));
    expect(await gate(0)).toBeNull();
    expect(code(await gate(3))).toBe("denied_by_settings");
    const both = Promise.all([gate(1), gate(2)]);
    await answer(evts, "c2", "once");
    await answer(evts, "c3", "deny");
    expect((await both).map(code)).toEqual([null, "denied_by_user"]);
    expect(requests(evts)).toMatchObject([
      { reasons: ["step:write_file"], scopes: ["once", "chat"], step: 1, steps: 2 },
      { reasons: ["step:git_submit"], step: 2, steps: 2 },
    ]);
  });

  it("step where nobody can answer: the card refuses with approval_required, read-only still runs", async () => {
    port({ mode: "step" });
    const evts: Dict[] = [];
    const gate = await planOrFail(
      [call("read_file", { path: "a" }), write("b", "c2")],
      options(evts, { askApprovals: false }),
    );
    expect(await gate(0)).toBeNull();
    expect(code(await gate(1))).toBe("approval_required");
    expect(evts).toEqual([]);
  });

  it("step: a rule that asks gives its own reason alone, and once kept covers its call", async () => {
    port({ mode: "step" });
    expect((await one(push("portal"), "once")).card).toMatchObject({
      reasons: ["git_push:portal"],
      scopes: ["once", "chat", "account"],
    });
    port({ mode: "step", grants: ["git_push:portal"] });
    expect(await plan([push("portal")], options([]))).toBeNull();
  });

  it("step: a file, a host or an own rule kept for the chat does not release the rest of a command", async () => {
    port({
      mode: "step",
      grants: ["sensitive:.env", "network_lan:192.168.1.4", "type:delete"],
      custom: [{ kind: "type", type: "delete", action: "ask" }],
    });
    for (const command of ["cat .env", "curl http://192.168.1.4/", "rm a"])
      expect((await one(shell(command), "deny")).card, command).toMatchObject({
        reasons: ["step:execute_shell"],
      });
  });

  it("step: kept for the chat, the tool asks no more, another tool still does", async () => {
    const { kept } = port({ mode: "step" });
    const evts: Dict[] = [];
    const prepared = [write("a"), write("b", "c2"), call("edit_file", { path: "c" }, "c3")];
    const gate = await planOrFail(prepared, options(evts));
    const all = Promise.all([gate(0), gate(1), gate(2)]);
    await answer(evts, "c1", "chat");
    await answer(evts, "c3", "once");
    expect(await all).toEqual([null, null, null]);
    expect(requests(evts).map((e) => e["call_id"])).toEqual(["c1", "c3"]);
    expect(kept).toEqual([{ chat: "chat-1", keys: ["step:write_file"] }]);
    port({ mode: "step", grants: ["step:write_file"] });
    expect(await plan([write("d")], options([]))).toBeNull();
  });
});

describe("what an approval is kept as", () => {
  const CASES: [string, Dict, string, boolean][] = [
    ["git_submit", { repo: "portal", title: "Fix" }, "git_push:portal", true],
    ["git_submit", { title: "Fix" }, "git_push:git_submit", true],
    ["pw_login", { session_id: "s1", secret: "intranet" }, "browser_login:intranet", false],
    ["pw_login", { session_id: "s1", secret: "" }, "browser_login:pw_login", false],
    ["skill_delete", { name: "deploy" }, "memory_skills:deploy", true],
    ["skill_save", { name: "deploy", mode: "update" }, "memory_skills.update:deploy", true],
    ["skill_save", { name: "deploy", mode: "restore" }, "memory_skills.restore:deploy", true],
    ["memory", { action: "replace", store: "user", target: "a1" }, "memory_skills.replace:user", true],
    ["memory", { action: "remove", store: "user", target: "a1" }, "memory_skills.remove:user", true],
    ["desktop_act", { action: "click" }, "desktop_control:desktop_act", false],
    ["drop_table", { table: "t" }, "mcp_destructive:drop_table", true],
  ];

  it("the key names the target and the variant; the desktop and the vault's passwords are never kept for good", async () => {
    for (const [tool, args, key, lasting] of CASES) {
      const { kept } = port({ rules: { memory_skills: "ask" } });
      const { card } = await one(call(tool, args), "chat");
      expect(card["reasons"], key).toEqual([key]);
      expect(card["scopes"], key).toEqual(["once", "chat", ...(lasting ? ["account"] : [])]);
      expect(kept, key).toEqual([{ chat: "chat-1", keys: [key] }]);
    }
  });

  it("an answer the card does not offer holds for this call only", async () => {
    for (const [p, chatMode] of [
      [call("read_file", { path: ".env" }), "standard"],
      [call("write_file", { path: "a" }), "step"],
      [call("desktop_act", { action: "click" }), "standard"],
    ] as const) {
      const { kept } = port({ mode: chatMode });
      expect((await one(p, "account")).result).toBeNull();
      expect(kept).toEqual([]);
    }
  });

  it("a kept approval covers its own target and action only", async () => {
    port({
      rules: { memory_skills: "ask" },
      grants: ["git_push:portal", "memory_skills.update:deploy", "memory_skills.replace:user", "git_push"],
    });
    const evts: Dict[] = [];
    const prepared = [
      push("portal", "c1"),
      call("skill_save", { name: "deploy", mode: "update", body: "c" }, "c2"),
      call("memory", { action: "replace", store: "user", target: "a2" }, "c3"),
      push("billing", "c4"),
      call("skill_delete", { name: "deploy" }, "c5"),
      call("memory", { action: "remove", store: "user", target: "a1" }, "c6"),
    ];
    const gate = await planOrFail(prepared, options(evts));
    expect(await Promise.all([gate(0), gate(1), gate(2)])).toEqual([null, null, null]);
    const rest = Promise.all([gate(3), gate(4), gate(5)]);
    for (const id of ["c4", "c5", "c6"]) await answer(evts, id, "deny");
    expect((await rest).map(code)).toEqual(Array(3).fill("denied_by_user"));
  });
});

describe("every reason of a call on one card", () => {
  const CUSTOM = [
    { kind: "type", type: "delete", action: "ask" },
    { kind: "command", pattern: "rm -rf *", action: "ask" },
  ] as const;

  it("sensitive files come first, then hosts, then own rules; the answer covers them all", async () => {
    const { kept } = port({ custom: CUSTOM });
    const command = "rm -rf build; curl --data @.env http://192.168.1.4:3000/";
    const { card, result } = await one(shell(command), "chat");
    const keys = ["sensitive:.env", "network_lan:192.168.1.4", "type:delete", "command:rm -rf *"];
    expect(card).toMatchObject({ reasons: keys, ports: [3000], scopes: ["once", "chat"] });
    expect(result).toBeNull();
    expect(kept).toEqual([{ chat: "chat-1", keys }]);
    port({ custom: CUSTOM, grants: keys });
    expect(await plan([shell(command)], options([]))).toBeNull();
  });

  it("only what still waits is shown; for good is offered when every reason allows it", async () => {
    port({ custom: CUSTOM, grants: ["type:delete", "command:rm -rf *"] });
    const { card } = await one(shell("rm -rf build; curl http://192.168.1.4/"), "once");
    expect(card).toMatchObject({
      reasons: ["network_lan:192.168.1.4"],
      scopes: ["once", "chat", "account"],
    });
  });
});

describe("hosts a call names outright", () => {
  it("asks before the command starts, and clears the connection for that call alone", async () => {
    port();
    const evts: Dict[] = [];
    const o = options(evts);
    const gate = await planOrFail([shell("curl http://192.168.1.4:8080/a"), shell("ls", "c2")], o);
    expect(await gate(1)).toBeNull();
    const outcome = gate(0);
    await answer(evts, "c1", "once");
    expect(await outcome).toBeNull();
    expect(requests(evts)[0]).toMatchObject({ reasons: ["network_lan:192.168.1.4"], ports: [8080] });
    expect([...o.cleared].filter((k) => k.includes("network"))).toEqual([
      clearance("c1", "network_lan:192.168.1.4"),
    ]);
  });

  it("nothing is asked where the network refuses the host, its rule does not ask, the mode is auto, or nobody can answer", async () => {
    const command = shell("curl http://192.168.1.4/");
    port({ network: () => null });
    expect(await plan([command], options([]))).toBeNull();
    for (const mode of ["allow", "deny"] as const) {
      port({ rules: { network_lan: mode } });
      expect(await plan([command], options([]))).toBeNull();
    }
    port({ mode: "auto" });
    expect(await plan([command], options([]))).toBeNull();
    port();
    expect(await plan([command], options([], { askApprovals: false }))).toBeNull();
  });

  it("no host is looked up when neither network rule asks", async () => {
    const network = (): never => {
      throw new Error("looked up");
    };
    const batch = [
      shell("curl http://192.168.1.4/"),
      call("git_clone", { url: "https://example.org/a" }, "c2"),
    ];
    for (const mode of ["allow", "deny"] as const) {
      port({ rules: { network_lan: mode, network_internet: mode }, network });
      expect(await allRun(batch, options([]))).toBe(true);
    }
  });

  it("each host falls under its own rule", async () => {
    port({
      rules: { network_internet: "ask" },
      network: (host) => (host.startsWith("192.168.") ? "network_lan" : "network_internet"),
    });
    const { card } = await one(shell("curl http://192.168.1.4/ https://203.0.113.9/"), "once");
    expect(card).toMatchObject({
      reasons: ["network_lan:192.168.1.4", "network_internet:203.0.113.9"],
      ports: [80, 443],
    });
  });

  it.each([
    ["pw_session", { action: "start", url: "https://Example.org./a" }, [443]],
    ["pw_act", { action: "goto", url: "http://example.org:8080/" }, [8080]],
    ["pw_act", { do: "goto", url: "https://example.org" }, [443]],
    ["pw_page", { action: "tab_new", value: "https://example.org" }, [443]],
    ["pw_chain", { actions: [{ do: "click" }, { do: "goto", url: "https://example.org" }] }, [443]],
    ["git_clone", { url: "https://example.org/a.git" }, [443]],
    ["git_action", { action: "clone", target: "http://example.org/a.git" }, [80]],
  ])("the address given to %s %j is asked before it starts", async (tool, args, ports) => {
    const rules: (boolean | undefined)[] = [];
    port({ rules: { network_internet: "ask" }, network: () => "network_internet" });
    const real = approvalPort()!;
    installApprovals({ ...real, networkRules: (...a) => (rules.push(a[2]), real.networkRules(...a)) });
    const { card } = await one(call(tool, args), "once");
    expect(card).toMatchObject({ tool, reasons: ["network_internet:example.org"], ports });
    expect(rules).toEqual([tool.startsWith("pw_")]);
  });

  it.each([
    ["pw_session", { action: "stop", url: "https://example.org" }],
    ["pw_act", { action: "fill", value: "https://example.org" }],
    ["pw_page", { action: "eval", value: "https://example.org" }],
    ["git_action", { action: "fetch", target: "origin" }],
    ["git_clone", { url: "git@example.org:a.git" }],
    ["web_note", { url: "https://example.org" }],
  ])("nothing is asked before %s %j", async (tool, args) => {
    port();
    expect(await plan([call(tool, args)], options([]))).toBeNull();
  });

  it("a command that outlives its call is not offered an approval for this call only", async () => {
    port();
    for (const p of [
      call("shell_job", { action: "start", command: "curl http://192.168.1.4/" }),
      ...[{ background: true }, { background: "true" }, { on_timeout: "detach_and_wake" }].map((o) =>
        call("execute_shell", { command: "curl http://192.168.1.4/", ...o }),
      ),
    ])
      expect((await one(p, "deny")).card["scopes"]).toEqual(["chat", "account"]);
    const waits = { command: "curl http://192.168.1.4/", background: false, on_timeout: "kill" };
    expect((await one(call("execute_shell", waits), "deny")).card["scopes"]).toContain("once");
  });
});

describe("the account's own rules", () => {
  it("Deny refuses without a card and names the rule; a command that does not match runs", async () => {
    port({ custom: [{ kind: "command", pattern: "rm *", action: "deny" }] });
    const evts: Dict[] = [];
    const gate = await planOrFail(
      [shell("cd src && sudo rm -rf build"), shell("echo rm -rf", "c2")],
      options(evts),
    );
    expect(refusalOf(await gate(0))).toMatchObject({
      error: "denied_by_settings",
      message: "The user's rule `rm *` forbids this command.",
    });
    expect(await gate(1)).toBeNull();
    expect(evts).toEqual([]);
  });

  it("a path rule reads the file tools' path arguments and the paths a command names", async () => {
    port({ custom: [{ kind: "path", pattern: "/etc/**", action: "deny" }] });
    const gate = await planOrFail(
      [
        call("write_file", { path: "/etc/hosts" }),
        call("manage_files", { action: "move", path: "a.txt", dest: "../etc/x" }, "c2"),
        shell("cat /etc/passwd > out.txt", "c3"),
        call("read_file", { paths: ["src/a.ts", "/work/b.ts"] }, "c4"),
      ],
      options([]),
    );
    expect(refusalOf(await gate(0))["message"]).toBe("The user's rule `/etc/**` forbids this path.");
    expect(code(await gate(1))).toBe("denied_by_settings");
    expect(code(await gate(2))).toBe("denied_by_settings");
    expect(await gate(3)).toBeNull();
  });

  it("a path rule reads the folder a command or a Git tool works in", async () => {
    port({ custom: [{ kind: "path", pattern: "/work/app", action: "deny" }] });
    const calls: [PreparedCall, string | null][] = [
      [call("execute_shell", { command: "ls", cwd: "app/src" }), "denied_by_settings"],
      [call("execute_shell", { command: "ls", cwd: "apple" }, "c2"), null],
      [call("git_query", { action: "log", repo: "/work/app" }, "c3"), "denied_by_settings"],
      [call("git_query", { action: "log", repo: "other" }, "c4"), null],
    ];
    const gate = await planOrFail(
      calls.map(([c]) => c),
      options([]),
    );
    for (const [i, [, outcome]] of calls.entries()) expect(code(await gate(i))).toBe(outcome);
  });

  it("a path rule reads every argument of an Elpis tool that names a file of the sandbox", async () => {
    port({ custom: [{ kind: "path", pattern: "secret.txt", action: "deny" }] });
    const goldens = ["fs", "git", "browser"].map((f) => `packages/mcp-tools/test/goldens/${f}`);
    const calls = [...goldens, "apps/toolhost/src/mcp/office/office"].flatMap(recordedTools).flatMap((o) =>
      Object.entries((o.inputSchema as { properties?: Record<string, Dict> }).properties ?? {})
        // `pw_memory` keeps notes of its own.
        .filter(
          ([k]) => /(?:^|_)paths?$|folder|dest|save_as|template|^files$/u.test(k) && o.name !== "pw_memory",
        )
        .map(([k, p]) => [o.name, { [k]: p["type"] === "string" ? "secret.txt" : ["secret.txt"] }] as const),
    );
    expect(calls.length).toBeGreaterThan(25);
    for (const [tool, args] of [
      ...calls,
      ["git_query", { target: "HEAD:secret.txt" }],
      ["code", { scope: "secret.txt" }],
      ["view_image", { image: "secret.txt" }],
      ["edit_image", { image: "secret.txt" }],
    ] as const) {
      const gate = await plan([call(tool, args)], options([]));
      expect(code((await gate?.(0)) ?? null), JSON.stringify([tool, args])).toBe("denied_by_settings");
    }
  });

  it.each(["pw_observe", "desktop_screenshot", "session_search"])(
    "a rule on tools holds for %s, which only reads",
    async (tool) => {
      port({ custom: [{ kind: "tool", pattern: `${tool.split("_")[0]}_*`, action: "deny" }] });
      const gate = await planOrFail([call(tool, {})], { ...options([]), readOnlyTools: new Set([tool]) });
      expect(code(await gate(0))).toBe("denied_by_settings");
    },
  );

  it.each([
    "/work/client/plan.txt",
    "client/plan.txt",
    "work/client/plan.txt",
    "./work/client/plan.txt",
    " client/plan.txt",
    '"/work/client/plan.txt"',
    "'work/client/plan.txt'",
    "“client/plan.txt”",
    "~/client/plan.txt",
    "client/../client/plan.txt",
  ])("a path rule holds however the path is written: %s", async (spelling) => {
    port({ custom: [{ kind: "path", pattern: "/work/client/*", action: "deny" }] });
    expect(`/work/${lexicalRel("/work", unquote(spelling))}`).toBe("/work/client/plan.txt");
    const folder = spelling.replace("/plan.txt", "");
    for (const [tool, args] of [
      ["read_file", { path: spelling }],
      ["read_file", { paths: [spelling] }],
      ["docx_read", { path: spelling }],
      ["execute_shell", { command: "ls", save_stdout: spelling }],
      ["execute_shell", { command: "cat plan.txt", cwd: folder }],
    ] as const) {
      const gate = await planOrFail([call(tool, args)], options([]));
      expect(code(await gate(0)), tool).toBe("denied_by_settings");
    }
  });

  it("a path rule reads the files a search by content goes through", async () => {
    port({ custom: [{ kind: "path", pattern: "/work/client/plans/a.txt", action: "ask" }] });
    const searches: [Dict, boolean][] = [
      [{ path: "client", pattern: "plans/*.txt" }, true],
      [{ path: "client", pattern: "*.txt" }, true],
      [{ path: "client", pattern: "a.txt" }, true],
      [{ path: "client", pattern: "**/a.*" }, true],
      [{ path: "client", pattern: "*.md" }, false],
      [{ path: "client", pattern: "**/*" }, false],
      [{ path: "other", pattern: "*.txt" }, false],
    ];
    for (const [args, asks] of searches) {
      const search = [call("list_files", { ...args, search_text: "x" })];
      expect(await allRun(search, options([], { askApprovals: false })), JSON.stringify(args)).toBe(!asks);
    }
  });

  it("a skill script: its script and arguments are the command, its arguments the paths", async () => {
    port({ custom: [{ kind: "command", pattern: "scripts/deploy.sh *", action: "deny" }] });
    const gate = await planOrFail(
      [
        call("skill_run_script", { name: "ops", script: "scripts/deploy.sh", args: ["--prod"] }),
        call("skill_run_script", { name: "ops", script: "scripts/lint.py", args: ["src/"] }, "c2"),
      ],
      options([]),
    );
    expect(code(await gate(0))).toBe("denied_by_settings");
    expect(await gate(1)).toBeNull();
  });

  it("Ask gives the rule as the reason, kept for this call or this chat; Settings change it", async () => {
    port({ custom: [{ kind: "tool", pattern: "pw_*", action: "ask" }] });
    const { card } = await one(call("pw_navigate", { url: "https://x.org" }), "once");
    expect(card).toMatchObject({ reasons: ["tool:pw_*"], scopes: ["once", "chat"] });
    port({
      custom: [{ kind: "tool", pattern: "pw_*", action: "ask" }],
      grants: ["tool:pw_*"],
    });
    expect(await plan([call("pw_click", {})], options([]))).toBeNull();
  });

  it("Deny wins over Ask: of two rules that match, the refusal applies", async () => {
    port({
      custom: [
        { kind: "type", type: "delete", action: "ask" },
        { kind: "command", pattern: "rm -rf *", action: "deny" },
      ],
    });
    const gate = await planOrFail([shell("rm -rf x")], options([]));
    expect(code(await gate(0))).toBe("denied_by_settings");
  });

  it("auto mode runs what an own rule asks, without a card; Deny still refuses", async () => {
    port({
      mode: "auto",
      custom: [
        { kind: "type", type: "network", action: "ask" },
        { kind: "type", type: "delete", action: "deny" },
      ],
    });
    const evts: Dict[] = [];
    const gate = await planOrFail(
      [shell("curl x.org"), shell("rm a", "c2")],
      options(evts, { askApprovals: false }),
    );
    expect(await gate(0)).toBeNull();
    expect(refusalOf(await gate(1))["message"]).toBe(
      "The user's rule on delete commands forbids this command.",
    );
    expect(evts).toEqual([]);
  });

  it("a command that only the shell can read breaks a rule that forbids, and says how to write it", async () => {
    port({ custom: [{ kind: "type", type: "delete", action: "deny" }] });
    const gate = await planOrFail([shell('X="rm a"; eval "$X"'), shell("$X b", "c2")], options([]));
    for (const i of [0, 1]) {
      const refusal = refusalOf(await gate(i));
      expect(refusal["message"]).toMatch(
        /^This command cannot be checked against the user's rule on delete commands: write it out/u,
      );
    }
  });

  it("a command type kept for the chat: every command of the type runs, another type still asks", async () => {
    const { kept } = port({
      custom: [
        { kind: "type", type: "delete", action: "ask" },
        { kind: "type", type: "network", action: "ask" },
      ],
    });
    const evts: Dict[] = [];
    const prepared = [shell("rm a"), shell("find . -name '*.tmp' -delete", "c2"), shell("curl x", "c3")];
    const gate = await planOrFail(prepared, options(evts));
    const all = Promise.all([gate(0), gate(1), gate(2)]);
    await answer(evts, "c1", "chat");
    await answer(evts, "c3", "once");
    expect(await all).toEqual([null, null, null]);
    expect(requests(evts)).toMatchObject([
      { call_id: "c1", reasons: ["type:delete"], step: 1, steps: 3 },
      { call_id: "c3", reasons: ["type:network"], step: 3, steps: 3 },
    ]);
    expect(kept).toEqual([{ chat: "chat-1", keys: ["type:delete"] }]);
  });
});

describe("what the account's rules close to its sandbox", () => {
  const custom = [
    { kind: "path", pattern: "/work/app/", action: "deny" },
    { kind: "path", pattern: "*.pem", action: "deny" },
    { kind: "path", pattern: "/work/notes", action: "ask" },
    { kind: "command", pattern: "rm *", action: "deny" },
  ] as const;
  const batch = (): PreparedCall[] => [
    { ...call("web_search", { query: "a" }), meta: { username: "alice" } },
    call("mcp_remote", {}, "c2"),
  ];
  /** What the calls of a batch are told once it is planned. */
  async function told(o: PortSetup & ApprovalChoices): Promise<unknown[]> {
    port(o);
    const prepared = batch();
    await plan(prepared, options([]));
    return prepared.map((p) => p.meta);
  }

  it("each local call is told the paths Deny closes, in every mode; an external server never is", async () => {
    for (const mode of ["standard", "auto", "step"] as const)
      expect(await told({ custom, mode })).toEqual([{ username: "alice", closed: ["/work/app"] }, null]);
    expect(await told({})).toEqual([{ username: "alice", closed: [] }, null]);
  });

  it("the beta feature turned off (admin or account): everything is given back", async () => {
    const open = [{ username: "alice", closed: [] }, null];
    expect(await told({ custom, enabled: false })).toEqual(open);
    const folder = mkdtempSync(path.join(tmpdir(), "elpis-approvals-"));
    const CONFIG_JSON_PATH = path.join(folder, "config.json");
    writeFileSync(CONFIG_JSON_PATH, JSON.stringify({ features: { approvals: false } }));
    const restore = overrideConfig({ CONFIG_JSON_PATH });
    try {
      expect(await told({ custom })).toEqual(open);
    } finally {
      restore();
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("a call is told what holds when it starts, after the answer it waited for or the calls before it", async () => {
    const { change } = port({ rules: { git_push: "ask" } });
    const evts: Dict[] = [];
    const prepared = [push("portal"), call("list_files", { path: "." }, "c2")].map((p) => ({
      ...p,
      meta: {},
    }));
    const gate = await planOrFail(prepared, options(evts));
    const first = gate(0);
    await waitingFor(evts, "c1");
    change({ custom });
    await answer(evts, "c1", "once");
    expect(await first).toBeNull();
    expect(prepared[0]?.meta).toEqual({ closed: ["/work/app"] });
    change({ custom: [] });
    await new Promise((ok) => setTimeout(ok, 150));
    expect(await gate(1)).toBeNull();
    expect(prepared[1]?.meta).toEqual({ closed: [] });
  });
});

describe("sensitive files", () => {
  it("opening one asks, even in auto mode; the card offers this call and this chat only", async () => {
    for (const chatMode of ["standard", "auto"] as const) {
      port({ mode: chatMode });
      const { card, result } = await one(call("read_file", { path: "app/.env" }), "once");
      expect(card).toMatchObject({ reasons: ["sensitive:.env"], scopes: ["once", "chat"] });
      expect(result).toBeNull();
    }
  });

  it("the files the Git tools, an upload, a redirected output or a shell's input name count too", async () => {
    port({ sensitiveMode: "deny" });
    const calls: [string, Dict][] = [
      ["git_query", { action: "show", repo: "app", target: "HEAD:.env" }],
      ["git_query", { action: "blame", repo: "app", target: ".env" }],
      ["git_write", { action: "add", repo: "app", path: ".env" }],
      ["pw_act", { action: "upload", files: ["app/.env"] }],
      ["execute_shell", { command: "ls", save_stdout: ".env" }],
      ["execute_shell", { command: "bash", stdin: "cat .env" }],
      ["execute_shell", { command: "bash", stdin_b64: Buffer.from("cat .env").toString("base64") }],
      ["list_files", { path: ".", search_text: "KEY", pattern: ".env" }],
      ["list_files", { path: ".", search_text: "KEY", pattern: ".env*" }],
      ["list_files", { path: ".", search_text: "KEY", pattern: "certs/*.pem" }],
      ["list_files", { path: ".", search_text: "KEY", pattern: "**/*.key" }],
      ["git_write", { action: "add", repo: "app", path: "conf\\.env" }],
    ];
    for (const [tool, args] of calls) {
      const gate = await planOrFail([call(tool, args)], options([]));
      expect(code(await gate(0)), tool).toBe("denied_by_settings");
    }
  });

  it("the paths a command or a skill script names count; an option or a plain word does not", async () => {
    port();
    expect((await one(shell("cat ~/.ssh/id_rsa | base64"), "deny")).card["reasons"]).toEqual([
      "sensitive:.ssh/",
      "sensitive:id_rsa*",
    ]);
    const script = { name: "s", script: "scripts/x.py", args: ["--in", "conf/.npmrc"] };
    expect((await one(call("skill_run_script", script), "once")).card["reasons"]).toEqual([
      "sensitive:.npmrc",
    ]);
    expect(await plan([shell("grep -r id_token src/")], options([]))).toBeNull();
  });

  it("kept for the chat, that pattern opens without a card; another one in the same call still asks", async () => {
    const { kept } = port();
    const evts: Dict[] = [];
    const gate = await planOrFail(
      [call("read_file", { path: ".env" }), call("read_file", { paths: [".env", ".netrc"] }, "c2")],
      options(evts),
    );
    const both = Promise.all([gate(0), gate(1)]);
    await answer(evts, "c1", "chat");
    await answer(evts, "c2", "once");
    expect(await both).toEqual([null, null]);
    expect(requests(evts)[1]?.["reasons"]).toEqual(["sensitive:.netrc"]);
    expect(kept).toEqual([{ chat: "chat-1", keys: ["sensitive:.env"] }]);
  });

  it("Settings decide for good: Allow opens them, Deny refuses naming the pattern; the account's list replaces the defaults", async () => {
    port({ sensitiveMode: "allow" });
    expect(await plan([call("read_file", { path: ".env" })], options([]))).toBeNull();
    port({ sensitiveMode: "deny", grants: ["sensitive:.env"] });
    const gate = await planOrFail([call("read_file", { path: ".env" })], options([]));
    expect(refusalOf(await gate(0))).toMatchObject({
      error: "denied_by_settings",
      message: "The user's settings forbid opening sensitive files (`.env`).",
    });
    port({ sensitive: ["secrets/"], sensitiveMode: "deny" });
    expect(await plan([call("read_file", { path: ".env" })], options([]))).toBeNull();
    const own = await planOrFail([call("write_file", { path: "secrets/a.txt" })], options([]));
    expect(code(await own(0))).toBe("denied_by_settings");
  });

  it("where nobody can answer, a sensitive file is refused with approval_required, in auto mode too", async () => {
    port({ mode: "auto" });
    const gate = await planOrFail([shell("cat .env")], options([], { askApprovals: false }));
    expect(code(await gate(0))).toBe("approval_required");
  });

  it("a Deny rule wins over the sensitive card, kept or not", async () => {
    const deny = { kind: "path", pattern: ".env", action: "deny" } as const;
    for (const grants of [[], ["sensitive:.env", "path:.env"]]) {
      port({ grants, custom: [deny] });
      const gate = await planOrFail([call("read_file", { path: ".env" })], options([]));
      expect(refusalOf(await gate(0))["message"]).toBe("The user's rule `.env` forbids this path.");
    }
  });
});

describe("rule of a tool descriptor", () => {
  const tool = (o: Dict): ToolDescriptor =>
    ({ name: "t", inputSchema: { type: "object" }, ...o }) as ToolDescriptor;
  /** Rules of the tools recorded in these files. */
  const rulesOf = (files: readonly string[]): Record<string, unknown> =>
    Object.fromEntries(
      files
        .flatMap(recordedTools)
        .map((o) => [o.name, extractConfirm(o, false)] as const)
        .filter(([, r]) => r !== null),
    );

  it("`_meta.policy.confirm` names the rule and its condition", () => {
    const c = { rule: "memory_skills", when: { action: ["remove"] } };
    expect(extractConfirm(tool({ _meta: { policy: { confirm: c } } }), false)).toEqual(c);
  });

  it("without it, only the explicit destructiveHint of a third-party server asks, under mcp_destructive", () => {
    expect(extractConfirm(tool({ annotations: { destructiveHint: true } }), true)).toEqual({
      rule: "mcp_destructive",
    });
    expect(extractConfirm(tool({ annotations: { destructiveHint: true } }), false)).toBeNull();
    expect(extractConfirm(tool({ annotations: { readOnlyHint: false } }), true)).toBeNull();
    expect(extractConfirm(tool({}), true)).toBeNull();
  });

  it("Elpis tools ask only for what leaves the sandbox", () => {
    const files = ["git", "browser", "fs"].map((f) => `packages/mcp-tools/test/goldens/${f}`);
    expect(rulesOf([...files, "apps/toolhost/src/mcp/desktop/desktop"])).toEqual({
      git_submit: { rule: "git_push" },
      desktop_act: { rule: "desktop_control" },
      desktop_shell: { rule: "desktop_control" },
      desktop_launch: { rule: "desktop_control" },
      desktop_clipboard: { rule: "desktop_control" },
      desktop_focus: { rule: "desktop_control" },
      pw_login: { rule: "browser_login" },
    });
  });

  it("Elpis' memory and skill tools share a rule for erasures and overwrites", () => {
    expect(rulesOf(["memory", "skill"].map((f) => `packages/mcp-tools/test/goldens/${f}`))).toEqual({
      memory: { rule: "memory_skills", when: { action: ["remove", "replace", "rewrite"] } },
      skill_save: { rule: "memory_skills", when: { mode: ["update", "restore"] } },
      skill_delete: { rule: "memory_skills" },
    });
  });

  it("an unreadable confirm asks rather than letting the call through; an unknown rule asks under mcp_destructive", () => {
    expect(extractConfirm(tool({ _meta: { policy: { confirm: "yes" } } }), false)).toEqual({
      rule: "mcp_destructive",
    });
    expect(extractConfirm(tool({ _meta: { policy: { confirm: { rule: "drop_all" } } } }), true)).toEqual({
      rule: "mcp_destructive",
    });
  });
});

// SPDX-License-Identifier: MIT
/** apps/core/test/loop/network-approvals.test.ts — destinations a sandbox joins by its shell, its browser or Git: rule of the account, card in the chat whose command names the host, hosts approved before the command, approvals kept, a card that outlives its command, what each command is told, nobody to answer, several chats at once, the user's terminal. */
import { parseStoredSettings } from "@elpis/auth";
import type { Dict } from "@elpis/common";
import type { ApprovalAnswer } from "@elpis/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

import { askedConnections } from "../../src/accounts/beta";
import { answerApproval, clearance, planApprovals } from "../../src/loop/approvals";
import { destinationApproved, openNetworkGate } from "../../src/loop/network-approvals";
import { approvalPort, installApprovals } from "../../src/loop/ports";
import type { PreparedCall } from "../../src/loop/prepared-call";
import { approvalState } from "./approval-state";
import type { ApprovalChoices } from "./approval-state";

const call = (tool: string, id = "c1", args: Dict = { command: "./sync" }): PreparedCall => ({
  call_id: id,
  tool_name: tool,
  final_args: args,
  meta: null,
});
const NAS = { host: "nas.lan", port: 443, local: true, by: "shell", terminal: false } as const;
const SITE = { host: "example.org", port: 443, local: false, by: "shell", terminal: false } as const;

/** Result of a command, and of one whose program goes on. */
const OVER = '{"exit_code": 0}';
const GOES_ON = '{"detached": true, "pid": 412}';

/** Port whose state follows what is kept (`<chat or *> <key>`). */
function port(o: ApprovalChoices = {}) {
  const grants: string[] = [...(o.grants ?? [])];
  const kept: string[] = [];
  installApprovals({
    state: () => Promise.resolve(approvalState({ ...o, grants: [...grants] })),
    keep: async (_u, chat, keys) => {
      grants.push(...keys);
      kept.push(...keys.map((k) => `${chat ?? "*"} ${k}`));
    },
    revoke: () => Promise.reject(new Error("unused")),
    networkRules: () => Promise.reject(new Error("unused")),
  });
  return kept;
}

/** A batch whose commands (`id → text`) run until `end`. */
function batch(
  uid: number,
  evts: Dict[],
  o: {
    chatId?: string;
    ask?: boolean;
    tool?: string;
    args?: Dict;
    signal?: AbortSignal;
    commands?: Record<string, string>;
    /** Commands of the batch that `start` begins. */
    later?: string[];
    allowedOnce?: Set<string>;
    cleared?: Set<string>;
  } = {},
) {
  const commands = Object.entries(o.commands ?? { c1: "./sync" });
  const gate = openNetworkGate(
    commands.map(([id, command]) => call(o.tool ?? "execute_shell", id, { command, ...o.args })),
    {
      userId: uid,
      chatId: o.chatId ?? "chat-1",
      askApprovals: o.ask ?? true,
      onEvent: (e: Dict) => void evts.push(e),
      signal: o.signal,
      allowedOnce: o.allowedOnce ?? new Set(),
      cleared: o.cleared ?? new Set(),
    },
  );
  if (gate === null) throw new Error("no gate");
  const running = new Map<string, { resolve: (result: string) => void; over: Promise<string> }>();
  const start = (id: string): void => {
    const { promise, resolve } = Promise.withResolvers<string>();
    running.set(id, { resolve, over: gate.run(id, () => promise) });
  };
  for (const [id] of commands) if (!o.later?.includes(id)) start(id);
  const end = async (id: string, result = OVER): Promise<void> => {
    running.get(id)?.resolve(result);
    await running.get(id)?.over;
  };
  return {
    ...gate,
    /** The lines a command is told with its `result`. */
    told: (id: string, result = OVER) => gate.told(id, result).network ?? [],
    instruction: (id: string) => gate.told(id, OVER).instruction,
    start,
    end,
    /** Every command over, then the batch. */
    async finish(): Promise<void> {
      for (const id of running.keys()) await end(id);
      await gate.settle();
      await gate.close();
    },
  };
}

const cards = (evts: Dict[]): Dict[] => evts.filter((e) => e["type"] === "approval_request");
/** The answer to card `n`, once shown. */
async function answer(uid: number, evts: Dict[], n: number, a: ApprovalAnswer, comment?: string) {
  await vi.waitFor(() => expect(cards(evts)).toHaveLength(n));
  const id = String(cards(evts)[n - 1]?.["call_id"]);
  expect(answerApproval(uid, "chat-1", id, { answer: a, comment })).toBe(true);
}

afterEach(() => installApprovals(null));

describe("destination of a sandbox", () => {
  it("the local network asks and the internet does not, by default", async () => {
    port();
    const evts: Dict[] = [];
    const gate = batch(1, evts);
    expect(await destinationApproved(1, SITE)).toBe(true);
    const nas = destinationApproved(1, NAS);
    await answer(1, evts, 1, "once");
    expect(await nas).toBe(true);
    expect(cards(evts)[0]).toMatchObject({
      call_id: "c1#1",
      tool: "execute_shell",
      reasons: ["network_lan:nas.lan"],
      ports: [443],
      args: { command: "./sync" },
      scopes: ["once", "chat", "account"],
    });
    await gate.finish();
    expect(gate.told("c1")).toEqual([]);
  });

  it("the connections of a command to the same host share one card, asked again by the next command", async () => {
    port();
    const evts: Dict[] = [];
    const gate = batch(2, evts);
    const all = Promise.all([1, 2, 3].map((p) => destinationApproved(2, { ...NAS, port: p })));
    await answer(2, evts, 1, "once");
    expect(await all).toEqual([true, true, true]);
    expect(await destinationApproved(2, NAS)).toBe(true);
    await gate.finish();
    const next = batch(2, evts);
    const again = destinationApproved(2, NAS);
    await answer(2, evts, 2, "deny");
    expect(await again).toBe(false);
    expect(next.told("c1")).toEqual([
      "Connection to nas.lan refused: the user refused it. Do not retry it: go on without it or ask the user.",
    ]);
    await next.finish();
  });

  it("a card shows every command it answers for; one that starts after the answer asks again", async () => {
    port();
    const evts: Dict[] = [];
    const commands = { c1: "curl nas.lan/a", c2: "curl nas.lan/b", c3: "curl nas.lan/c", c4: "ls" };
    const gate = batch(24, evts, { commands, later: ["c3"] });
    const both = destinationApproved(24, NAS);
    await answer(24, evts, 1, "once");
    expect(await both).toBe(true);
    expect(cards(evts)[0]).toMatchObject({
      call_id: "c1#1",
      args: { commands: ["curl nas.lan/a", "curl nas.lan/b"] },
    });
    for (const id of ["c1", "c2"]) await gate.end(id);
    gate.start("c3");
    const third = destinationApproved(24, NAS);
    await answer(24, evts, 2, "deny");
    expect(await third).toBe(false);
    expect(cards(evts)[1]).toMatchObject({ call_id: "c3#2", args: { command: "curl nas.lan/c" } });
    expect([gate.told("c1"), gate.told("c2"), gate.told("c4")]).toEqual([[], [], []]);
    expect(gate.told("c3")[0]).toContain("the user refused it");
    await gate.finish();
  });

  it("while a command that was refused runs, another one that names the host is refused with it", async () => {
    port();
    const evts: Dict[] = [];
    const commands = { c1: "curl nas.lan/a", c2: "curl nas.lan/b" };
    const gate = batch(25, evts, { commands, later: ["c2"] });
    const first = destinationApproved(25, NAS);
    await answer(25, evts, 1, "deny");
    expect(await first).toBe(false);
    gate.start("c2");
    expect(await destinationApproved(25, NAS)).toBe(false);
    expect(cards(evts)).toHaveLength(1);
    expect(gate.told("c2")).toHaveLength(1);
    await gate.finish();
  });

  it("an approval for the chat or the account is kept for the host: another one asks", async () => {
    const kept = port();
    const evts: Dict[] = [];
    await batch(3, evts).finish();
    for (const [n, host, a] of [
      [1, "nas.lan", "chat"],
      [2, "db.lan", "account"],
    ] as const) {
      const gate = batch(3, evts);
      const asked = destinationApproved(3, { ...NAS, host });
      await answer(3, evts, n, a);
      expect(await asked).toBe(true);
      await gate.finish();
    }
    expect(kept).toEqual(["chat-1 network_lan:nas.lan", "* network_lan:db.lan"]);
    const later = batch(3, evts);
    for (const host of ["nas.lan", "db.lan"])
      expect(await destinationApproved(3, { ...NAS, host })).toBe(true);
    expect(cards(evts)).toHaveLength(2);
    await later.finish();
  });

  it("a host approved before its command started opens without a card, for that command only", async () => {
    port();
    const evts: Dict[] = [];
    const cleared = new Set([clearance("c1", "network_lan:nas.lan")]);
    const gate = batch(17, evts, { cleared, commands: { c1: "curl nas.lan", c2: "python3 sync.py" } });
    expect(await destinationApproved(17, NAS)).toBe(true);
    await gate.end("c1");
    const other = destinationApproved(17, NAS);
    await answer(17, evts, 1, "deny");
    expect(await other).toBe(false);
    await gate.finish();
  });

  it("refused with an instruction, the command is told to follow it", async () => {
    port();
    const evts: Dict[] = [];
    const gate = batch(18, evts);
    const nas = destinationApproved(18, NAS);
    await answer(18, evts, 1, "deny", "Use the local copy.");
    expect(await nas).toBe(false);
    await gate.finish();
    expect([gate.told("c1"), gate.instruction("c1")]).toEqual([
      ["Connection to nas.lan refused: the user gave an instruction instead, follow it."],
      "Use the local copy.",
    ]);
  });

  it("a card outlives its command, which is told to run again: its next run opens the connection, once; what it had sent does not leave", async () => {
    port();
    const evts: Dict[] = [];
    const allowedOnce = new Set<string>();
    const gate = batch(4, evts, { allowedOnce, commands: { c1: "curl -m 30 nas.lan", c2: "curl db.lan" } });
    const db = destinationApproved(4, { ...NAS, host: "db.lan" });
    const nas = destinationApproved(4, NAS);
    await gate.end("c1");
    await answer(4, evts, 1, "once");
    expect(await db).toBe(true);
    await gate.end("c2");
    let settled = false;
    const batchOver = gate.settle().then(() => (settled = true));
    await vi.waitFor(() => expect(cards(evts)).toHaveLength(2));
    expect(settled).toBe(false);
    await answer(4, evts, 2, "once");
    await batchOver;
    expect(await nas).toBe(false);
    expect([gate.told("c1"), gate.told("c2")]).toEqual([
      [
        "The user allowed the connection to nas.lan, but only after this command had ended: run it again unchanged.",
      ],
      [],
    ]);
    await gate.finish();
    // Another command was not shown: it asks for itself.
    const other = batch(4, evts, { allowedOnce, commands: { c1: "curl nas.lan/other" } });
    const asks = destinationApproved(4, NAS);
    await answer(4, evts, 3, "deny");
    expect(await asks).toBe(false);
    await other.finish();
    const again = batch(4, evts, { allowedOnce, commands: { c7: "curl -m 30 nas.lan" } });
    expect(await destinationApproved(4, NAS)).toBe(true);
    expect(await destinationApproved(4, { ...NAS, port: 80 })).toBe(true);
    await again.finish();
    expect(cards(evts)).toHaveLength(3);
    const later = batch(4, evts, { allowedOnce, commands: { c8: "curl -m 30 nas.lan" } });
    const anew = destinationApproved(4, NAS);
    await answer(4, evts, 4, "deny");
    expect(await anew).toBe(false);
    await later.finish();
  });

  it("a card that waited for its turn opens on a command still running", async () => {
    port();
    const evts: Dict[] = [];
    const gate = batch(24, evts, { commands: { c1: "./a", c2: "./b" } });
    const nas = destinationApproved(24, NAS);
    const db = destinationApproved(24, { ...NAS, host: "db.lan" });
    await vi.waitFor(() => expect(cards(evts)).toHaveLength(1));
    await gate.end("c1");
    await answer(24, evts, 1, "once");
    await answer(24, evts, 2, "once");
    expect([await nas, await db]).toEqual([true, true]);
    expect(cards(evts).map((c) => c["call_id"])).toEqual(["c1#1", "c2#2"]);
    expect(cards(evts)[1]?.["args"]).toEqual({ commands: ["./a", "./b"] });
    await gate.finish();
  });

  it("a program that goes on is told of a refusal, not of a late yes: it has its connection", async () => {
    port();
    const evts: Dict[] = [];
    const allowedOnce = new Set<string>();
    const gate = batch(19, evts, { allowedOnce, args: { on_timeout: "detach_and_wake" } });
    const nas = destinationApproved(19, NAS);
    const db = destinationApproved(19, { ...NAS, host: "db.lan" });
    await gate.end("c1", GOES_ON);
    await answer(19, evts, 1, "chat");
    await answer(19, evts, 2, "deny");
    expect([await nas, await db]).toEqual([true, false]);
    await gate.finish();
    expect(gate.told("c1", GOES_ON)).toEqual([expect.stringContaining("Connection to db.lan refused")]);
    expect([...allowedOnce]).toEqual([]);
  });

  it("a program that may outlive its call is not offered an approval for this call only", async () => {
    port();
    for (const [tool, args] of [
      ["shell_job", { action: "start" }],
      ["execute_shell", { background: true }],
      ["execute_shell", { on_timeout: "detach_and_wake" }],
    ] as const) {
      const evts: Dict[] = [];
      const gate = batch(20, evts, { tool, args });
      const nas = destinationApproved(20, NAS);
      await answer(20, evts, 1, "deny");
      expect(await nas).toBe(false);
      expect(cards(evts)[0]).toMatchObject({ scopes: ["chat", "account"] });
      await gate.finish();
    }
  });

  it("each command is told of the hosts it names, and all that run of the others", async () => {
    port({ rules: { network_lan: "deny" } });
    const gate = batch(13, [], {
      commands: { c1: "curl http://nas.lan:8080/x", c2: "curl db.nas.lan", c3: "python3 sync.py", c4: "ls" },
    });
    await gate.end("c4");
    expect(await destinationApproved(13, NAS)).toBe(false);
    expect(await destinationApproved(13, { ...NAS, host: "192.168.1.9" })).toBe(false);
    const hosts = (id: string): (string | undefined)[] => gate.told(id).map((t) => t.split(" ")[2]);
    expect(["c1", "c2", "c3", "c4"].map(hosts)).toEqual([
      ["nas.lan", "192.168.1.9"],
      ["192.168.1.9"],
      ["192.168.1.9"],
      [],
    ]);
    for (let n = 0; n < 20; n++) await destinationApproved(13, { ...NAS, host: `10.0.0.${n}` });
    expect(gate.told("c3")).toHaveLength(11);
    expect(gate.told("c3").at(-1)).toBe("And 11 more hosts.");
    await gate.finish();
  });

  it("a connection no command names is of one still running, not of one that is over", async () => {
    port();
    const evts: Dict[] = [];
    const gate = batch(23, evts, { commands: { c1: "make", c2: "./sync", c3: "ping nas.lan" } });
    await gate.end("c3");
    const nas = destinationApproved(23, NAS);
    await vi.waitFor(() => expect(cards(evts)).toHaveLength(1));
    await gate.end("c1");
    await answer(23, evts, 1, "deny");
    expect(await nas).toBe(false);
    expect([gate.told("c1").length, gate.told("c2").length, gate.told("c3").length]).toEqual([0, 1, 0]);
    await gate.finish();
  });

  it("Stop withdraws the card of a command that is over, and the batch ends", async () => {
    port();
    const evts: Dict[] = [];
    const turn = new AbortController();
    const gate = batch(14, evts, { signal: turn.signal });
    const nas = destinationApproved(14, NAS);
    const other = destinationApproved(14, { ...NAS, host: "db.lan" });
    await vi.waitFor(() => expect(cards(evts)).toHaveLength(1));
    await gate.end("c1");
    turn.abort();
    await gate.settle();
    expect(await Promise.all([nas, other])).toEqual([false, false]);
    expect(evts.filter((e) => e["type"] === "approval_result")).toEqual([
      { type: "approval_result", call_id: "c1#1", decision: "expired" },
    ]);
    expect(gate.told("c1")[0]).toContain("the turn ended before the user answered");
    await gate.finish();
  });

  it("a batch that fails withdraws its card", async () => {
    port();
    const evts: Dict[] = [];
    const gate = batch(15, evts);
    const nas = destinationApproved(15, NAS);
    await vi.waitFor(() => expect(cards(evts)).toHaveLength(1));
    await gate.close();
    expect(await nas).toBe(false);
    expect(evts.at(-1)).toMatchObject({ type: "approval_result", decision: "expired" });
  });

  it("Auto lets through what would ask, Deny still refuses", async () => {
    port({ mode: "auto", rules: { network_internet: "deny" } });
    const gate = batch(5, []);
    expect(await destinationApproved(5, NAS)).toBe(true);
    expect(await destinationApproved(5, SITE)).toBe(false);
    expect(gate.told("c1")).toEqual([
      expect.stringContaining("example.org refused: the user's settings forbid it"),
    ]);
    await gate.finish();
  });

  it("nobody to answer refuses, as long as a command of such a run may have asked", async () => {
    port();
    const evts: Dict[] = [];
    const chat = batch(6, evts);
    const routine = batch(6, evts, { chatId: "routine", ask: false });
    expect(await destinationApproved(6, NAS)).toBe(false);
    expect(routine.told("c1")[0]).toContain("nobody can give it here");
    await routine.finish();
    const nas = destinationApproved(6, NAS);
    await answer(6, evts, 1, "once");
    expect(await nas).toBe(true);
    await chat.finish();
  });

  it("the card goes to the chat whose command names the host, whatever else runs", async () => {
    port();
    const evts: Dict[] = [];
    const chat = batch(16, evts, { commands: { c1: "ls", c2: "curl nas.lan" } });
    const later = batch(16, [], { chatId: "chat-2" });
    const routine = batch(16, [], { chatId: "routine", ask: false });
    const nas = destinationApproved(16, NAS);
    await answer(16, evts, 1, "once");
    expect(await nas).toBe(true);
    expect(cards(evts)[0]).toMatchObject({ call_id: "c2#1", args: { command: "curl nas.lan" } });
    expect([later.told("c1"), routine.told("c1")]).toEqual([[], []]);
    for (const b of [routine, later, chat]) await b.finish();
  });

  it("without a command: the approvals of the last chat hold, else refused, unless the user has a terminal open", async () => {
    port({ grants: ["network_lan:nas.lan"] });
    await batch(7, []).finish();
    expect(await destinationApproved(7, NAS)).toBe(true);
    expect(await destinationApproved(7, { ...NAS, host: "db.lan" })).toBe(false);
    expect(await destinationApproved(7, { ...NAS, host: "db.lan", terminal: true })).toBe(true);
    port({ rules: { network_lan: "deny" } });
    expect(await destinationApproved(7, { ...NAS, terminal: true })).toBe(false);
  });

  it("a routine does not take the place of the last chat", async () => {
    port({ grants: ["network_lan:nas.lan"] });
    await batch(11, []).finish();
    await batch(11, [], { chatId: "routine", ask: false }).finish();
    const chats: (string | null)[] = [];
    const real = approvalPort();
    installApprovals({ ...real!, state: (u, c) => (chats.push(c), real!.state(u, c)) });
    expect(await destinationApproved(11, NAS)).toBe(true);
    expect(chats).toEqual(["chat-1"]);
  });

  it("the browser and Git answer for their own connections, never a command that runs beside them", async () => {
    port({ rules: { network_internet: "ask" } });
    const evts: Dict[] = [];
    const shell = batch(30, evts, { commands: { c1: "curl https://example.org/" } });
    const browser = batch(30, evts, { tool: "pw_act", commands: { p1: "" }, args: { ref: "e3" } });
    const git = batch(30, evts, { tool: "git_start_work", commands: { g1: "" }, args: { repo: "site" } });
    for (const [n, by, id] of [
      [1, "browser", "p1#1"],
      [2, "git", "g1#1"],
    ] as const) {
      const asked = destinationApproved(30, { ...SITE, by });
      await answer(30, evts, n, n === 1 ? "once" : "deny");
      expect(await asked).toBe(n === 1);
      expect(cards(evts)[n - 1]).toMatchObject({ call_id: id, reasons: ["network_internet:example.org"] });
    }
    expect([shell.told("c1"), browser.told("p1")]).toEqual([[], []]);
    expect(git.told("g1")[0]).toContain("Connection to example.org refused: the user refused it.");
    for (const b of [git, browser, shell]) await b.finish();
  });

  it("two calls of the browser that may have asked: the card names each with its arguments", async () => {
    port();
    const evts: Dict[] = [];
    const commands = { p1: "a", p2: "b" };
    const gate = batch(31, evts, { tool: "pw_act", commands });
    const asked = destinationApproved(31, { ...NAS, by: "browser" });
    await answer(31, evts, 1, "once");
    expect(await asked).toBe(true);
    expect(cards(evts)[0]?.["args"]).toEqual({
      commands: ['pw_act {"command":"a"}', 'pw_act {"command":"b"}'],
    });
    await gate.finish();
  });

  it("what the user already let through asks no more, even where nobody can answer; a rule still refuses it", async () => {
    const web = { ...SITE, by: "browser", covered: true } as const;
    port({ rules: { network_internet: "ask" } });
    const evts: Dict[] = [];
    const chat = batch(32, evts, { tool: "pw_act" });
    const child = batch(32, evts, { tool: "pw_act", chatId: "child", ask: false });
    expect(await destinationApproved(32, web)).toBe(true);
    expect(await destinationApproved(32, { ...web, covered: false })).toBe(false);
    for (const b of [child, chat]) await b.finish();
    expect(await destinationApproved(32, web)).toBe(true);
    expect(await destinationApproved(32, { ...web, covered: undefined })).toBe(false);
    port({ rules: { network_internet: "deny" } });
    const gate = batch(32, evts, { tool: "pw_act" });
    expect(await destinationApproved(32, web)).toBe(false);
    expect(gate.told("c1")[0]).toContain("the user's settings forbid it");
    await gate.finish();
    expect(await destinationApproved(32, web)).toBe(false);
    expect(cards(evts)).toEqual([]);
  });

  it("several commands that may have asked: the card shows the arguments of none", async () => {
    port();
    const evts: Dict[] = [];
    const gate = batch(12, evts, { commands: { c1: "./sync", c2: "./check" } });
    const nas = destinationApproved(12, NAS);
    await answer(12, evts, 1, "once");
    expect(await nas).toBe(true);
    expect(cards(evts)[0]).toMatchObject({ args: {}, ports: [443] });
    await gate.finish();
  });

  it("a card of a tool and one of a connection never show together", async () => {
    port();
    const evts: Dict[] = [];
    const plan = await planApprovals([call("git_submit", "k1", { repo: "x" })], {
      offered: () => true,
      confirmations: new Map([["git_submit", { rule: "git_push" as const }]]),
      readOnlyTools: undefined,
      userId: 9,
      chatId: "chat-1",
      askApprovals: true,
      cleared: new Set(),
      onEvent: (e: Dict) => void evts.push(e),
      signal: undefined,
    });
    const gate = batch(9, evts);
    const tool = plan?.(0);
    const nas = destinationApproved(9, NAS);
    await answer(9, evts, 1, "once");
    await answer(9, evts, 2, "once");
    expect([await tool, await nas]).toEqual([null, true]);
    await gate.finish();
  });

  it("beta off, or no command tool in the batch: nothing asks", async () => {
    port({ enabled: false });
    const gate = batch(10, []);
    expect(await destinationApproved(10, NAS)).toBe(true);
    await gate.finish();
    expect(() => batch(10, [], { tool: "read_file" })).toThrow("no gate");
  });

  it("the relay asks about nothing when approvals are off, as they are by default, or both networks allowed, the local network alone when the internet is, else all", () => {
    const beta_features = { approvals: true };
    const asked = (o: Dict): string => askedConnections(1, parseStoredSettings(o).settings);
    expect(asked({})).toBe("none");
    expect(asked({ beta_features })).toBe("local");
    expect(asked({ beta_features, tool_approvals: { network_lan: "allow" } })).toBe("none");
    for (const network_internet of ["ask", "deny"]) {
      const tool_approvals = { network_lan: "allow", network_internet };
      expect(asked({ beta_features, tool_approvals })).toBe("all");
      expect(asked({ tool_approvals })).toBe("none");
    }
  });
});

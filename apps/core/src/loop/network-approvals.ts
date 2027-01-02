// SPDX-License-Identifier: MIT
/** apps/core/src/loop/network-approvals.ts — approvals of the destinations a sandbox joins by its shell, its browser or Git: the tool host asks before it connects, the answer comes from the rules of the account or from a card in the chat whose command asks; a command is told what it was refused, or allowed too late. */
import { bestEffort, CancelledError, inTurn } from "@elpis/common";
import { featureEnabled } from "@elpis/config";
import { z } from "zod";

import { askCard, cardTurns, chatTurn, clearance, leftRunning, scopesOf, texts, wayOut } from "./approvals";
import type { ApprovalRun, WayOut } from "./approvals";
import { programGoesOn } from "./contrat-resultat";
import { emit } from "./evenements";
import { approvalPort } from "./ports";
import type { ApprovalPort, NetworkRule } from "./ports";
import type { PreparedCall } from "./prepared-call";

/** A connection asked for by a sandbox; `local`: not on the internet; `by`: its way out; `terminal`: the user has a terminal open in it; `covered`: part of what they already let through (a site its browser opened, a push), only a rule refuses it. */
export const destinationSchema = z.object({
  host: z.string().min(1).max(253),
  port: z.number().int().min(1).max(65_535),
  local: z.boolean(),
  by: z.enum(["shell", "browser", "git"]) satisfies z.ZodType<WayOut>,
  terminal: z.boolean(),
  covered: z.boolean().optional(),
});
export type Destination = Readonly<z.infer<typeof destinationSchema>>;

const REFUSED = {
  user: "the user refused it",
  settings: "the user's settings forbid it",
  unattended: "it needs the user's approval, and nobody can give it here",
  stopped: "the turn ended before the user answered",
} as const;
type Refusal = keyof typeof REFUSED;
type Verdict = "run" | "ask" | Exclude<Refusal, "user" | "stopped">;

/** What the rules of the account and the approvals kept say of a destination. */
async function verdictOf(
  port: ApprovalPort,
  uid: number,
  chatId: string | null,
  rule: NetworkRule,
  key: string,
): Promise<Verdict> {
  const s = await port.state(uid, chatId);
  if (!s.enabled) return "run";
  if (s.rules[rule] === "deny") return "settings";
  return s.rules[rule] === "allow" || s.mode === "auto" || s.grants.includes(key) ? "run" : "ask";
}

interface GateOptions extends ApprovalRun {
  /** Connections allowed for a command of the turn that was over by then (`onceKey`): its next run opens them. */
  readonly allowedOnce: Set<string>;
}

/** `network`: a line per host refused, or allowed too late; `instruction`: what the user wrote instead of a yes. */
export interface Told {
  readonly network?: readonly string[];
  readonly instruction?: string;
}

/** The commands of one batch. */
export interface NetworkGate {
  /** Runs a command: the connections asked for meanwhile may be its own. */
  run<T>(callId: string, command: () => Promise<T>): Promise<T>;
  /** Waits for the answers still missing once the commands are over. */
  settle(): Promise<void>;
  /** What a command has to know of its connections, added to its `result` for the model; the next run of one allowed too late opens its connection. */
  told(callId: string, result: string): Told;
  /** The batch is over: a card still open is withdrawn. */
  close(): Promise<void>;
}

interface Line {
  readonly text: string;
  readonly instruction?: string;
  /** `onceKey` of a connection allowed once the command had given its result. */
  readonly late?: string;
}

interface Command {
  readonly gate: OpenGate;
  readonly call: PreparedCall;
  /** What it is told, by host. */
  readonly told: Map<string, Line>;
  running: boolean;
  /** It gave its result, and none of its programs goes on. */
  over: boolean;
}

interface OpenGate {
  readonly commands: Map<string, Command>;
  /** Verdict on a destination the commands `by` may ask for. */
  verdict(rule: NetworkRule, key: string, by: readonly Command[]): Promise<Verdict>;
  ask(rule: NetworkRule, key: string, d: Destination, by: readonly Command[]): Promise<boolean>;
}

const TOLD_MAX = 10;
const refused = (host: string, why: Refusal): Line => ({
  text: `Connection to ${host} refused: ${REFUSED[why]}. Do not retry it: go on without it or ask the user.`,
});
const refusedFor = (host: string, instruction: string): Line => ({
  text: `Connection to ${host} refused: the user gave an instruction instead, follow it.`,
  instruction,
});
const allowedLate = (host: string, late: string): Line => ({
  text: `The user allowed the connection to ${host}, but only after this command had ended: run it again unchanged.`,
  late,
});

const gates = new Map<number, Set<OpenGate>>();
/** Chat where an account last ran a command: its answers hold for the programs it left running. */
const lastChat = new Map<number, string>();

/** Opens the gate of a batch whose calls may leave the sandbox; `null` when none does, or approvals are off. */
export function openNetworkGate(prepared: readonly PreparedCall[], o: GateOptions): NetworkGate | null {
  const calls = prepared.filter((p) => !p.args_error && wayOut(p.tool_name) !== null);
  const port = approvalPort();
  const { userId: uid, chatId, onEvent } = o;
  if (calls.length === 0 || uid === null || port === null || !featureEnabled("approvals")) return null;
  const over = new AbortController();
  const signal = o.signal ? AbortSignal.any([o.signal, over.signal]) : over.signal;
  const who = o.askApprovals && chatId !== null ? { uid, chatId } : null;
  /** What was answered for each command, by host. */
  const asked = new Map<string, Map<Command, Promise<Line | null>>>();
  const answers: Promise<boolean>[] = [];
  let cards = 0;

  /** Card of a destination in the chat, on the step of a command of `by` that runs here; it shows them all: what they are told of a refusal, null lets it pass. */
  const card = (
    rule: NetworkRule,
    key: string,
    { host, port: number }: Destination,
    by: readonly Command[],
  ): Promise<Line | null> => {
    const mine = by.filter((c) => c.gate === gate);
    return inTurn(cardTurns, chatTurn(uid, chatId ?? ""), async () => {
      const { call } = (mine.find((c) => c.running) ?? mine[0])!;
      const callId = `${call.call_id}#${++cards}`;
      if (who === null || signal.aborted) return refused(host, "stopped");
      // An answer to an earlier card may have settled this one.
      const now = await gate.verdict(rule, key, by);
      if (now !== "ask") return now === "run" ? null : refused(host, now);
      try {
        const r = await askCard(who, port, onEvent, signal, {
          call_id: callId,
          tool: call.tool_name,
          reasons: [key],
          ports: [number],
          args: by.length === 1 ? call.final_args : { commands: by.map((c) => commandOf(c.call)) },
          scopes: scopesOf(
            [key],
            by.some((c) => leftRunning(c.call)),
          ),
          step: 1,
          steps: 1,
        });
        if (r.answer !== "deny") return null;
        return r.comment ? refusedFor(host, r.comment) : refused(host, "user");
      } catch (e) {
        if (!(e instanceof CancelledError)) throw e;
        await bestEffort("[loop] approval card withdrawn", () =>
          emit(onEvent, { type: "approval_result", call_id: callId, decision: "expired" }),
        );
        return refused(host, "stopped");
      }
    });
  };

  /** An answer holds for the commands its card showed: the card comes back when another one may be asking, unless one of them was refused. The commands `by` are told. */
  const answer: OpenGate["ask"] = async (rule, key, d, by) => {
    const said = asked.get(key) ?? new Map<Command, Promise<Line | null>>();
    asked.set(key, said);
    for (const c of by) if (o.allowedOnce.delete(onceKey(key, c.call))) said.set(c, Promise.resolve(null));
    const known = by.every((c) => said.has(c));
    const now = Promise.all(by.flatMap((c) => said.get(c) ?? [])).then(
      (all) => all.find((l) => l) ?? (known ? null : card(rule, key, d, by)),
    );
    for (const c of by) said.set(c, now);
    const refusal = await now;
    const held = by.some((c) => c.running);
    for (const c of by) {
      // A connection no command names is of one still running, if any.
      if (held && !c.running && !names(c.call, d.host)) continue;
      if (refusal !== null) c.told.set(d.host, refusal);
      else if (!c.running) c.told.set(d.host, allowedLate(d.host, onceKey(key, c.call)));
    }
    // What a command over by now had sent does not leave: its next run sends it.
    return refusal === null && !(d.by === "shell" && by.every((c) => c.over));
  };

  const gate: OpenGate = {
    commands: new Map(),
    async verdict(rule, key, by) {
      if (by.some((c) => c.gate === gate && o.cleared.has(clearance(c.call.call_id, key)))) return "run";
      const v = await verdictOf(port, uid, chatId, rule, key);
      return v === "ask" && who === null ? "unattended" : v;
    },
    ask(...question) {
      const a = answer(...question);
      answers.push(a);
      return a;
    },
  };
  for (const call of calls)
    gate.commands.set(call.call_id, { gate, call, told: new Map(), running: false, over: false });
  const open = gates.get(uid) ?? new Set();
  gates.set(uid, open.add(gate));
  return {
    async run(callId, command) {
      const c = gate.commands.get(callId);
      if (c === undefined) return command();
      c.running = true;
      try {
        const result = await command();
        c.over = !programGoesOn(result);
        return result;
      } finally {
        c.running = false;
      }
    },
    async settle() {
      await Promise.allSettled(answers);
    },
    told(callId, result) {
      const lines = [...(gate.commands.get(callId)?.told.values() ?? [])];
      // A program that goes on has its connection by now.
      const all = lines.filter((l) => l.late === undefined || !programGoesOn(result));
      if (all.length === 0) return {};
      for (const { late } of all) if (late !== undefined) o.allowedOnce.add(late);
      const network = all.slice(0, TOLD_MAX).map((l) => l.text);
      if (all.length > TOLD_MAX) network.push(`And ${all.length - TOLD_MAX} more hosts.`);
      const instruction = all.flatMap((l) => l.instruction ?? []).join("\n");
      return instruction === "" ? { network } : { network, instruction };
    },
    async close() {
      open.delete(gate);
      if (open.size === 0 && gates.get(uid) === open) gates.delete(uid);
      if (who !== null) lastChat.set(uid, who.chatId);
      over.abort();
      await Promise.allSettled(answers);
    },
  };
}

/** Command line of a call, or its tool and arguments, for a card that shows several. */
const commandOf = ({ tool_name: tool, final_args: a }: PreparedCall): string =>
  wayOut(tool) === "shell"
    ? [...texts(a["command"]), ...texts(a["script"]), ...texts(a["args"])].join(" ")
    : `${tool} ${JSON.stringify(a)}`;

/** A connection allowed for one command. */
const onceKey = (key: string, call: PreparedCall): string => `${key} ${commandOf(call)}`;

/** Whether the text of a call names a host, not as a part of a longer name. */
const names = (call: PreparedCall, host: string): boolean =>
  Object.values(call.final_args)
    .flatMap(texts)
    .some((t) =>
      t
        .toLowerCase()
        .split(/[^a-z0-9_.-]+/u)
        .includes(host),
    );

/** Whether the sandbox of an account may join a destination now, waiting for the user if a rule asks. The relay knows the account, not the command: the running ones that name the host answer for it, else all of them; each of their batches must agree, and the latest one asks. */
export async function destinationApproved(uid: number, d: Destination): Promise<boolean> {
  const port = approvalPort();
  if (port === null || !featureEnabled("approvals")) return true;
  const rule = d.local ? "network_lan" : "network_internet";
  const key = `${rule}:${d.host}`;
  const running = [...(gates.get(uid) ?? [])]
    .flatMap((g) => [...g.commands.values()])
    .filter((c) => c.running && wayOut(c.call.tool_name) === d.by);
  const passes = (v: Verdict): boolean => v === "run" || (d.covered === true && v !== "settings");
  const named = running.filter((c) => names(c.call, d.host));
  const by = named.length > 0 ? named : running;
  // No command under way: the user at their terminal, whom only Deny holds back, or a program or a page left running, for which nobody answers.
  if (by.length === 0) {
    const v = await verdictOf(port, uid, lastChat.get(uid) ?? null, rule, key);
    return passes(v) || (d.terminal && v !== "settings");
  }
  const open = [...new Set(by.map((c) => c.gate))];
  const verdicts = await Promise.all(open.map((g) => g.verdict(rule, key, by)));
  if (verdicts.every(passes)) return true;
  const no = verdicts.find((v) => v !== "run" && v !== "ask");
  if (no !== undefined) {
    for (const c of by) c.told.set(d.host, refused(d.host, no));
    return false;
  }
  return open.findLast((_, i) => verdicts[i] === "ask")!.ask(rule, key, d, by);
}

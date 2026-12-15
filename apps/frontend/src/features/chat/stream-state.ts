// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/stream-state.ts — pure reducer of a turn's stream: render state, generation and conversation guard. */
import type { EvenementDe, EvenementFlux, StreamEventType } from "@elpis/contracts";

import type { Decoded } from "./events";

type IgnoredType =
  | "tool_history_partial"
  | "llm_user_suffix"
  | "prune_state"
  | "compression_state"
  | "tool_limit"
  | "log"
  | "ping"
  | "title";

/** Events received with no effect on the render state, with their reason. */
export const IGNORED_EVENTS: Readonly<Record<IgnoredType, string>> = {
  tool_history_partial: "internal to the turn (EVENEMENTS_INTERNES), never on the thread",
  llm_user_suffix: "internal to the turn (EVENEMENTS_INTERNES), never on the thread",
  prune_state: "internal to the turn (EVENEMENTS_INTERNES), never on the thread",
  compression_state: "internal to the turn (EVENEMENTS_INTERNES), read by the route",
  tool_limit: "the tool limit also arrives in `final.tool_limit_reached`, the only one shown",
  log: "server log, meant for the logs and not for the chat",
  ping: "keeps the connection alive during a reattachment",
  // eslint-disable-next-line elpis/no-ui-literal -- developer note keyed by an event type, not interface text
  title: "chat title, applied to the chat list and not to the message",
};

export interface ToolState {
  readonly callId: string;
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly internal: boolean;
  readonly status: "en_cours" | "fait";
  readonly result: string | null;
  readonly durationMs: number | null;
  readonly progression: number | null;
  readonly logs: number;
  readonly output: string;
  readonly returnCode: number | null;
}

interface SubAgent {
  readonly agent: string;
  readonly status: string;
  readonly steps: number;
  readonly text: string;
}

interface ModelLoading {
  readonly model: string;
  readonly pct: number | null;
  readonly step: string;
}

interface QueueWait {
  readonly kind: "loading" | "ready";
  readonly model: string;
  readonly position: number;
  readonly actives: number;
  readonly estimatedMs: number | null;
}

interface Notice {
  readonly level: "info" | "warning" | "notice";
  readonly text: string;
}

type LossKind = "journal" | "worker" | "session";

export interface RenderState {
  readonly generation: number;
  readonly chatId: string | null;
  readonly runId: string | null;
  readonly suite: boolean;
  readonly replay: boolean;
  readonly mode: string;
  readonly image: boolean;
  readonly iteration: { readonly n: number; readonly max: number } | null;
  readonly thinkingInProgress: boolean;
  readonly thinking: string;
  readonly content: string;
  readonly tools: readonly ToolState[];
  readonly partialCalls: Readonly<Record<string, { readonly name: string; readonly args: string }>>;
  readonly executedTools: boolean;
  readonly subAgents: Readonly<Record<string, SubAgent>>;
  readonly todos: readonly { readonly content: string; readonly status: string }[];
  readonly prefillPct: number | null;
  readonly kv: { readonly used: number; readonly total: number; readonly pct: number } | null;
  readonly compression: "en_cours" | "faite" | "plafonnee" | null;
  readonly file: QueueWait | null;
  readonly modelLoading: ModelLoading | null;
  readonly logTruncated: boolean;
  readonly images: number;
  readonly imageProgressionPct: number | null;
  readonly imagePrompt: string;
  readonly imageError: string | null;
  readonly annotation: string | null;
  readonly notice: readonly Notice[];
  readonly error: { readonly message: string; readonly kind: string | null } | null;
  readonly final: {
    readonly persisted: boolean;
    readonly title: string | null;
    readonly truncated: boolean;
    readonly cancelled: boolean;
    readonly toolLimit: boolean;
    readonly runIds: readonly string[];
  } | null;
  readonly terminal: "final" | "error" | null;
  readonly end: EvenementDe<"run_end">["status"] | null;
  readonly loss: LossKind | null;
  readonly offSchema: number;
  readonly ignores: number;
}

export interface ReducerInput {
  readonly generation: number;
  readonly decode: Decoded;
}

export function initialState(generation: number, chatId: string | null, replay = false): RenderState {
  return {
    generation,
    chatId,
    runId: null,
    suite: false,
    replay,
    mode: "",
    image: false,
    iteration: null,
    thinkingInProgress: false,
    thinking: "",
    content: "",
    tools: [],
    partialCalls: {},
    executedTools: false,
    subAgents: {},
    todos: [],
    prefillPct: null,
    kv: null,
    compression: null,
    file: null,
    modelLoading: null,
    logTruncated: false,
    images: 0,
    imageProgressionPct: null,
    imagePrompt: "",
    imageError: null,
    annotation: null,
    notice: [],
    error: null,
    final: null,
    terminal: null,
    end: null,
    loss: null,
    offSchema: 0,
    ignores: 0,
  };
}

export type Refusal = "generation" | "conversation" | "decodage" | null;

/** Reason the input must not be applied (neither here nor in the view), or `null`. */
export function refusal(state: RenderState, entry: ReducerInput): Refusal {
  if (entry.generation !== state.generation) return "generation";
  const d = entry.decode;
  if (d.status === "inconnu" || d.status === "invalide") return "decodage";
  if (d.status === "valide" && state.chatId !== null) {
    const ev = d.ev;
    if ((ev.type === "final" || ev.type === "run_started") && ev.chat_id !== state.chatId)
      return "conversation";
  }
  return null;
}

/** Applies an input: no effect if refused; an off-contract payload only counts for the end of the turn. */
export function reduce(state: RenderState, entry: ReducerInput): RenderState {
  if (refusal(state, entry) !== null) return state;
  const d = entry.decode;
  if (d.status === "hors_contrat") {
    const terminal = d.type === "final" || d.type === "error" ? d.type : state.terminal;
    return { ...state, terminal, offSchema: state.offSchema + 1 };
  }
  if (d.status !== "valide") return state;
  return apply(state, d.ev);
}

function updateTool(
  tools: readonly ToolState[],
  callId: string | null,
  name: string,
  f: (o: ToolState) => ToolState,
): readonly ToolState[] {
  let i = -1;
  for (let k = tools.length - 1; k >= 0; k--) {
    const o = tools[k];
    if (
      o &&
      (callId !== null && callId !== "" ? o.callId === callId : o.name === name && o.status === "en_cours")
    ) {
      i = k;
      break;
    }
  }
  if (i < 0) return tools;
  return tools.map((o, k) => (k === i ? f(o) : o));
}

function newTool(
  callId: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
  internal: boolean,
): ToolState {
  return {
    callId,
    name,
    args,
    internal,
    status: "en_cours",
    result: null,
    durationMs: null,
    progression: null,
    logs: 0,
    output: "",
    returnCode: null,
  };
}

function clamp(pct: number): number {
  return Math.max(0, Math.min(100, pct));
}

function prefillPct(ev: EvenementDe<"prompt_progress">): number | null {
  if (ev.total <= 0) return null;
  const cached = Math.min(Math.max(0, ev.cache), ev.total);
  const useful = ev.total - cached;
  const doneTokens = Math.max(0, ev.processed - cached);
  return useful > 0 ? Math.min(100, Math.round((doneTokens / useful) * 100)) : 100;
}

function queueItem(ev: EvenementDe<"queue_status">): QueueWait {
  return {
    kind: ev.kind,
    model: ev.model ?? "",
    position: ev.position ?? 1,
    actives: ev.active ?? 1,
    estimatedMs: ev.est_ms ?? null,
  };
}

function ignore(state: RenderState, _type: IgnoredType): RenderState {
  return { ...state, ignores: state.ignores + 1 };
}

function unexpected(ev: never): never {
  throw new Error(`unhandled event: ${(ev as { type: StreamEventType }).type}`);
}

/** The engine streams, so its model is loaded: the loading state ends even when its watch could not say so. */
function modelLoaded(state: RenderState): RenderState {
  return state.file === null && state.modelLoading === null
    ? state
    : { ...state, file: null, modelLoading: null };
}

function apply(state: RenderState, ev: EvenementFlux): RenderState {
  switch (ev.type) {
    case "mode":
      return { ...state, mode: ev.text, image: state.image || ev.kind === "image" };
    case "iteration":
      return { ...state, iteration: { n: ev.n, max: ev.max } };
    case "thinking":
      return { ...state, thinkingInProgress: true, mode: ev.text };
    case "thinking_token":
      return { ...modelLoaded(state), thinkingInProgress: true, thinking: state.thinking + ev.text };
    case "thinking_content":
      return { ...state, thinking: ev.text };
    case "content_token":
      return {
        ...modelLoaded(state),
        thinkingInProgress: false,
        prefillPct: null,
        content: state.content + ev.text,
      };
    case "content_replace":
      return { ...state, content: ev.text };
    case "tool_call": {
      const started = state.tools.some((o) => o.callId === ev.call_id);
      const tools = started
        ? state.tools
        : [...state.tools, newTool(ev.call_id, ev.name, ev.args, ev.internal === true)];
      return { ...state, tools, executedTools: true, partialCalls: {} };
    }
    case "tool_call_delta": {
      const prefix = `${ev.iter}:`;
      if (ev.reset === true) {
        const rest = Object.fromEntries(
          Object.entries(state.partialCalls).filter(([k]) => !k.startsWith(prefix)),
        );
        return { ...state, partialCalls: rest };
      }
      const key = `${ev.iter}:${ev.index}`;
      const prev = state.partialCalls[key] ?? { name: "", args: "" };
      const next = { name: prev.name + (ev.name_delta ?? ""), args: prev.args + (ev.args_delta ?? "") };
      return { ...modelLoaded(state), partialCalls: { ...state.partialCalls, [key]: next } };
    }
    case "tool_result": {
      const finished = (o: ToolState): ToolState => ({
        ...o,
        status: "fait",
        result: ev.result,
        durationMs: ev.duration_ms,
      });
      const known = state.tools.some((o) => o.callId === ev.call_id);
      const tools = known
        ? updateTool(state.tools, ev.call_id, ev.name, finished)
        : [...state.tools, finished(newTool(ev.call_id, ev.name, {}, ev.internal === true))];
      return { ...state, tools, executedTools: true };
    }
    case "tool_progress": {
      const pct =
        ev.total !== null && ev.total > 0 ? clamp(Math.round((ev.progress / ev.total) * 100)) : null;
      return {
        ...state,
        tools: updateTool(state.tools, ev.call_id ?? null, ev.name, (o) => ({ ...o, progression: pct })),
      };
    }
    case "tool_log":
      return {
        ...state,
        tools: updateTool(state.tools, ev.call_id ?? null, ev.name, (o) => ({
          ...o,
          logs: o.logs + 1,
        })),
      };
    case "shell_output":
      return {
        ...state,
        tools: updateTool(state.tools, ev.call_id, ev.name, (o) => ({
          ...o,
          output: o.output + (ev.chunk ?? ""),
          returnCode: ev.done ? (ev.returncode ?? o.returnCode) : o.returnCode,
        })),
      };
    case "task_step": {
      const prev = state.subAgents[ev.child_id] ?? {
        agent: ev.agent,
        status: "spawned",
        steps: 0,
        text: "",
      };
      const steps =
        ev.status === "running" || ev.status === "done" || ev.status === "error" ? ev.step : prev.steps;
      const status =
        ev.status === "final"
          ? ev.state
          : ev.status === "tick" || ev.status === "text" || ev.status === "parent"
            ? prev.status
            : ev.status;
      const text = ev.status === "text" ? prev.text + ev.text : ev.status === "final" ? ev.result : prev.text;
      return {
        ...state,
        subAgents: {
          ...state.subAgents,
          [ev.child_id]: { agent: ev.agent, status, steps, text },
        },
      };
    }
    case "todo_updated":
      return { ...state, todos: ev.todos.map((t) => ({ content: t.content, status: t.status })) };
    case "annotation_frame":
      return { ...state, annotation: ev.sig };
    case "prompt_progress":
      return { ...modelLoaded(state), prefillPct: prefillPct(ev) };
    case "decode_progress":
      return modelLoaded(state);
    case "kv_cache":
      return { ...state, kv: { used: ev.used, total: ev.total, pct: ev.pct } };
    case "compression_start":
      return { ...state, compression: "en_cours" };
    case "compression_done":
      return { ...state, compression: "faite" };
    case "compression_capped":
      return { ...state, compression: "plafonnee" };
    case "queue_status": {
      const modelLoading =
        ev.kind === "loading"
          ? {
              model: ev.model ?? "",
              pct: typeof ev.progress_pct === "number" ? clamp(ev.progress_pct) : null,
              step: ev.stage ?? "",
            }
          : null;
      return { ...state, file: queueItem(ev), modelLoading };
    }
    case "queue_cleared":
      return { ...state, file: null, modelLoading: null };
    case "image_progress":
      return { ...state, image: true, imageProgressionPct: ev.pct };
    case "image":
      return { ...state, image: true, images: state.images + ev.items.length, imageProgressionPct: null };
    case "image_prompt":
      return { ...state, imagePrompt: ev.text };
    case "image_error":
      return { ...state, imageError: ev.code, imageProgressionPct: null };
    case "info":
    case "warning":
      return { ...state, notice: [...state.notice, { level: ev.type, text: ev.text }] };
    case "notice":
      return { ...state, notice: [...state.notice, { level: "notice", text: ev.message }] };
    case "error":
      return {
        ...state,
        error: { message: ev.text, kind: ev.kind ?? null },
        terminal: "error",
        modelLoading: null,
      };
    case "final":
      return {
        ...state,
        chatId: state.chatId ?? ev.chat_id,
        content: ev.assistant,
        thinking: ev.thinking ?? state.thinking,
        thinkingInProgress: false,
        file: null,
        modelLoading: null,
        prefillPct: null,
        terminal: "final",
        final: {
          persisted: ev.persisted,
          title: ev.title ?? null,
          truncated: ev.truncated === true,
          cancelled: ev.cancelled === true,
          toolLimit: ev.tool_limit_reached === true,
          runIds: ev.run_ids,
        },
      };
    case "run_started":
      return { ...state, runId: ev.run_id, chatId: state.chatId ?? ev.chat_id, suite: ev.is_continue };
    case "replay_done":
      return { ...state, replay: false };
    case "run_end":
      return { ...state, end: ev.status };
    case "run_lost":
      return { ...state, loss: ev.reason };
    case "journal_truncated":
      return { ...state, logTruncated: true };
    case "session_expired":
      return { ...state, loss: "session" };
    case "tool_history_partial":
    case "llm_user_suffix":
    case "prune_state":
    case "compression_state":
    case "tool_limit":
    case "log":
    case "ping":
    case "title":
      return ignore(state, ev.type);
    default:
      return unexpected(ev);
  }
}

/** Can the turn be replayed after a cut? Never if a tool may have acted, or if it is an image turn. */
export function canReplay(state: RenderState): boolean {
  return !state.executedTools && !state.image;
}

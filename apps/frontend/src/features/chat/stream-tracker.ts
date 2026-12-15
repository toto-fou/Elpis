// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/stream-tracker.ts — tracks one stream read: decoding, logging, guards and current render state. */
import { log } from "../../platform/log";
import { decodeEvent } from "./events";
import { initialState, canReplay, reduce, refusal } from "./stream-state";
import type { RenderState, Refusal } from "./stream-state";
import type { EvenementFlux } from "@elpis/contracts";

interface TrackOptions {
  readonly chatId: string | null;
  readonly generation: number;
  readonly currentGeneration: () => number;
  /** Caller's own guard (read superseded, chat left): false = nothing more is applied. */
  readonly active?: () => boolean;
  readonly replay?: boolean;
}

interface Received {
  /** Decoded event to pass to the view: present only if the input is valid and not refused. */
  readonly ev: EvenementFlux | null;
  readonly apply: boolean;
  readonly refusal: Refusal;
  readonly type: string | null;
  readonly terminal: boolean;
}

export class StreamTracker {
  #state: RenderState;
  readonly #opts: TrackOptions;
  readonly #signaled = new Set<string>();

  constructor(opts: TrackOptions) {
    this.#opts = opts;
    this.#state = initialState(opts.generation, opts.chatId, opts.replay === true);
  }

  get state(): RenderState {
    return this.#state;
  }

  get canReplay(): boolean {
    return canReplay(this.#state);
  }

  #report(key: string, ...details: unknown[]): void {
    if (this.#signaled.has(key)) return;
    this.#signaled.add(key);
    log.warn(...details);
  }

  /** One stream value: `ev` is the decoded event the view can process (never off-contract). */
  receive(raw: unknown): Received {
    const decode = decodeEvent(raw);
    const active = this.#opts.active ? this.#opts.active() : true;
    const generation = active ? this.#opts.currentGeneration() : -1;
    const entry = { generation, decode };
    const r = refusal(this.#state, entry);
    if (decode.status === "inconnu")
      this.#report("inconnu:" + decode.type, "[stream] unknown event, ignored:", decode.type);
    else if (decode.status === "invalide")
      this.#report("invalide:" + decode.reason, "[stream] unreadable event, ignored:", decode.reason);
    else if (decode.status === "hors_contrat")
      this.#report("hors:" + decode.type, "[stream] event outside the contract:", decode.type, decode.reason);
    const before = this.#state.terminal;
    this.#state = reduce(this.#state, entry);
    const type =
      decode.status === "valide" ? decode.ev.type : decode.status === "invalide" ? null : decode.type;
    return {
      ev: r === null && decode.status === "valide" ? decode.ev : null,
      apply: r === null && decode.status === "valide",
      refusal: r,
      type,
      terminal: before === null && this.#state.terminal !== null,
    };
  }
}

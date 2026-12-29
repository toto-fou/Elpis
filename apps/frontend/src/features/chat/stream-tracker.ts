// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/stream-tracker.ts — tracks one stream read: decoding, logging, session, conversation and caller guards. */
import { log } from "../../platform/log";
import { decodeEvent } from "./events";
import type { EvenementFlux } from "@elpis/contracts";

interface TrackOptions {
  readonly chatId: string | null;
  readonly generation: number;
  readonly currentGeneration: () => number;
  /** Caller's own guard (read superseded, chat left): false = nothing more is applied. */
  readonly active?: () => boolean;
}

export class StreamTracker {
  readonly #opts: TrackOptions;
  readonly #signaled = new Set<string>();
  /** A new chat takes the id its `run_started` or `final` carries. */
  #chatId: string | null;

  constructor(opts: TrackOptions) {
    this.#opts = opts;
    this.#chatId = opts.chatId;
  }

  #report(key: string, ...details: unknown[]): void {
    if (this.#signaled.has(key)) return;
    this.#signaled.add(key);
    log.warn(...details);
  }

  /** A read of a past session or superseded, or the `run_started` or `final` of another chat. */
  #refused(ev: EvenementFlux): boolean {
    const { active, generation, currentGeneration } = this.#opts;
    if ((active && !active()) || currentGeneration() !== generation) return true;
    if (ev.type !== "final" && ev.type !== "run_started") return false;
    this.#chatId ??= ev.chat_id;
    return ev.chat_id !== this.#chatId;
  }

  /** The event of one stream value for the view, or `null`: unknown, unreadable, outside the contract or refused. */
  receive(raw: unknown): EvenementFlux | null {
    const decode = decodeEvent(raw);
    if (decode.status === "valide") return this.#refused(decode.ev) ? null : decode.ev;
    if (decode.status === "inconnu")
      this.#report("inconnu:" + decode.type, "[stream] unknown event, ignored:", decode.type);
    else if (decode.status === "invalide")
      this.#report("invalide:" + decode.reason, "[stream] unreadable event, ignored:", decode.reason);
    else
      this.#report("hors:" + decode.type, "[stream] event outside the contract:", decode.type, decode.reason);
    return null;
  }
}

// SPDX-License-Identifier: MIT
/** apps/core/src/llm/scheduler/file.ts — `LLMQueue`: the slots of each engine server, given in the order of arrival. */

export class LLMQueueAborted extends Error {
  override name = "LLMQueueAborted";
}

export interface Slot {
  release(): void;
}

/** Slots of a server, those held, and what admits each request waiting for one. */
type ServerSlots = { capacity: number; held: number; waiting: (() => void)[] };

function serve(s: ServerSlots): void {
  while (s.held < s.capacity && s.waiting.length > 0) {
    s.held += 1;
    s.waiting.shift()?.();
  }
}

export class LLMQueue {
  private readonly servers = new Map<string, ServerSlots>();

  private slotsOf(server: string): ServerSlots {
    const s = this.servers.get(server) ?? { capacity: 1, held: 0, waiting: [] };
    this.servers.set(server, s);
    return s;
  }

  /** A slot of `server`, held until `release`; a wait ended by the signal (or a signal already raised) ⇒ `LLMQueueAborted`. */
  async acquire({ server, signal }: { server: string; signal?: AbortSignal }): Promise<Slot> {
    const aborted = (): LLMQueueAborted =>
      new LLMQueueAborted("model wait interrupted at your request", { cause: signal?.reason });
    if (signal?.aborted) throw aborted();
    const s = this.slotsOf(server);
    await new Promise<void>((resolve, reject) => {
      const admit = (): void => {
        signal?.removeEventListener("abort", leave);
        queueMicrotask(resolve);
      };
      const leave = (): void => {
        s.waiting.splice(s.waiting.indexOf(admit), 1);
        reject(aborted());
      };
      signal?.addEventListener("abort", leave, { once: true });
      s.waiting.push(admit);
      serve(s);
    });
    let held = true;
    return {
      release: () => {
        if (!held) return;
        held = false;
        s.held -= 1;
        serve(s);
      },
    };
  }

  /** Slots of a server (1 at least), applied at once: a raised number serves the waiting requests, a lowered one lets the running ones finish. */
  setCapacity(server: string, slots: number): void {
    const s = this.slotsOf(server);
    s.capacity = Number.isFinite(slots) ? Math.max(1, Math.trunc(slots)) : 1;
    serve(s);
  }
}

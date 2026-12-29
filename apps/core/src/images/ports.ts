// SPDX-License-Identifier: MIT
/** apps/core/src/images/ports.ts — what the images take from the rest of the core (LLM call, usage scope) and the queue of each image engine: interfaces and installation. */
import { Places } from "@elpis/common";
import { reduireCapture } from "@elpis/images";

import type { PortImages } from "../llm/ports";

const queues = new Map<string, Places>();

/** Tests: forgets the queues. */
export function forgetImageQueues(): void {
  queues.clear();
}

/** The queue of an image engine, by address. */
export function imageQueue(url: string): Places {
  const queue = queues.get(url) ?? new Places();
  queues.set(url, queue);
  return queue;
}

export type MessageLlm = { role: string; content: string };

/** `llama_chat_stream_tokens(msgs, user_id="image_prompt", thinking_mode=False, temperature 0.5, max_tokens 400)` sur la cible LLM courante (B1-17). */
export type AppelLlmEnrichissement = (
  messages: readonly MessageLlm[],
  options: { model: string | null; chatId: string; signal: AbortSignal },
) => Promise<string>;

let appelLlm: AppelLlmEnrichissement | null = null;

export function installerAppelEnrichissement(f: AppelLlmEnrichissement | null): void {
  appelLlm = f;
}

export function appelEnrichissement(): AppelLlmEnrichissement | null {
  return appelLlm;
}

/** Implémentation du port `images()` de `llm/ports.ts` (B1-16), à poser par la composition. */
export const traitementImages: PortImages = { reduireCapture };

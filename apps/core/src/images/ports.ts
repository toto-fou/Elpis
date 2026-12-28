// SPDX-License-Identifier: MIT
/** apps/core/src/images/ports.ts — the images' dependencies not yet ported (LLM call, usage scope) and the image engines' slot queue: interfaces and installation. */
import { reduireCapture } from "@elpis/images";

import { LLMQueue } from "../llm/scheduler";
import type { PortImages } from "../llm/ports";

/** Prefix of the image servers in the slot queue (one server per engine address). */
export const PREFIXE_SERVEUR_IMAGES = "image:";

let file: LLMQueue | (() => LLMQueue) | null = null;

/** Installs a slot queue, or its accessor (read at each use), in place of the images' own. */
export function installerFileImages(q: LLMQueue | (() => LLMQueue) | null): void {
  file = q;
}

/** The image slot queue: the installed one, else the images' own. */
export function fileImages(): LLMQueue {
  if (typeof file === "function") return file();
  file ??= new LLMQueue();
  return file;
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

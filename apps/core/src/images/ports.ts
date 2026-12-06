// SPDX-License-Identifier: MIT
/** apps/core/src/images/ports.ts — the images' dependencies not yet ported (LLM call, usage scope) and the image engines' slot queue: interfaces and installation. */
import { reduireCapture } from "@elpis/images";

import { LLMQueue } from "../llm/scheduler";
import type { Politique, ServerId } from "../llm/scheduler";
import type { PortImages } from "../llm/ports";

/** Prefix of the image servers in the slot queue (one server per engine address). */
export const PREFIXE_SERVEUR_IMAGES = "image:";

const capacites = new Map<ServerId, number>();

/** Politique d'un serveur d'images : `max_concurrent` du moteur, un seul « modèle » ; `null` pour un autre serveur. */
export function politiqueServeurImages(server: ServerId): Politique | null {
  if (!server.startsWith(PREFIXE_SERVEUR_IMAGES)) return null;
  return { maxModels: 1, maxConcurrency: capacites.get(server) ?? 1 };
}

let file: LLMQueue | (() => LLMQueue) | null = null;

/** Installs a slot queue, or its accessor (read at each use), in place of the images' own; its policy must give `politiqueServeurImages(server)` for the `image:` servers. */
export function installerFileImages(q: LLMQueue | (() => LLMQueue) | null): void {
  file = q;
}

/** The image slot queue: the installed one, else the images' own. */
export function fileImages(): LLMQueue {
  if (typeof file === "function") return file();
  file ??= new LLMQueue({
    politique: (server) => politiqueServeurImages(server) ?? { maxModels: 1, maxConcurrency: 1 },
  });
  return file;
}

/** Capacité lue dans la configuration à chaque génération ; un changement s'applique tout de suite à la file. */
export function reglerCapacite(server: ServerId, cap: number): void {
  const n = Number.isFinite(cap) ? Math.max(1, Math.trunc(cap)) : 1;
  if (capacites.get(server) === n) return;
  capacites.set(server, n);
  fileImages().setPolicy(server, { maxModels: 1, maxConcurrency: n });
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

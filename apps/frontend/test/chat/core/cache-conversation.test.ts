// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/core/cache-conversation.test.ts — part de l'entrée relue du cache sur la conversation ouverte (pied du menu des modèles, vLLM et SGLang). */
import { describe, expect, it } from "vitest";

import { conversationCacheOf } from "../../../src/features/chat/core/formats";
import type { ChatMessageData } from "../../../src/features/chat/core/types";

const assistant = (model: string, entree: number, lu: number): ChatMessageData => ({
  role: "assistant",
  metrics: { model, input_tokens: entree, cache_read_input_tokens: lu },
});

describe("cache relu sur la conversation", () => {
  it("somme des messages assistant du modèle choisi, tous les modèles sans choix", () => {
    const fil: ChatMessageData[] = [
      { role: "user", content: "q", metrics: { input_tokens: 999, cache_read_input_tokens: 999 } },
      assistant("qwen", 1000, 0),
      assistant("qwen", 3000, 2000),
      assistant("llama", 1000, 1000),
      { role: "assistant", content: "sans mesure" },
    ];
    expect(conversationCacheOf(fil, "qwen")).toEqual({ read: 2000, entry: 4000, pct: 50 });
    expect(conversationCacheOf(fil, "")).toEqual({ read: 3000, entry: 5000, pct: 60 });
  });

  it("null sans jeton relu ou sans message mesuré", () => {
    expect(conversationCacheOf([assistant("qwen", 1000, 0)], "qwen")).toBeNull();
    expect(conversationCacheOf([assistant("llama", 1000, 500)], "qwen")).toBeNull();
    expect(conversationCacheOf([], "")).toBeNull();
  });
});

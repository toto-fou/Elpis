// SPDX-License-Identifier: MIT
/** apps/frontend/test/root/tab-session.test.ts — reprise après rechargement de l'onglet : méta des étapes, captures du navigateur et erreur du tour gardés, méta illisible écarté. */
import { ref } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import { createTabSession } from "../../src/app/root/tab-session";
import type { ChatMessageData } from "../../src/features/chat/core/types";
import { markdownEngine } from "../../src/features/chat/render/instance";

afterEach(() => sessionStorage.clear());

const HISTORIQUE = [
  {
    role: "assistant",
    content: "",
    tool_calls: [
      { id: "c1", type: "function", function: { name: "read_file", arguments: '{"path":"a.ts"}' } },
    ],
  },
  { role: "tool", tool_call_id: "c1", content: "ok" },
];

function monter(messages: ChatMessageData[]) {
  const dep = {
    user: ref({ id: 7 }),
    messages: ref<ChatMessageData[]>(messages),
    currentChatId: ref<string | null>("chat-1"),
    showToast: () => undefined,
    chat: (): unknown => null,
  };
  return { dep, s: createTabSession(dep as never) };
}

describe("instantané de l'onglet", () => {
  it("garde la durée des étapes et l'erreur du tour", () => {
    const msg = {
      role: "assistant",
      content: "partiel",
      tool_history: HISTORIQUE,
      tool_meta: { steps: { c1: { ms: 1200, state: "stopped" } } },
      isError: true,
      errorMessage: "Serveur injoignable",
      errorDetail: "ECONNREFUSED",
      errorKind: "network",
    } as unknown as ChatMessageData;
    const { dep, s } = monter([{ role: "user", content: "Lis a.ts" } as ChatMessageData, msg]);
    s.saveSession();
    dep.messages.value = [];
    s.restoreSession();
    const repris = dep.messages.value[1] as ChatMessageData;
    expect(repris.tool_meta).toEqual({ steps: { c1: { ms: 1200, state: "stopped" } } });
    expect(repris).toMatchObject({
      errorMessage: "Serveur injoignable",
      errorDetail: "ECONNREFUSED",
      errorKind: "network",
    });
    expect(repris.toolSteps?.length).toBe(1);
  });

  it("n'enregistre pas les champs d'affichage du flux : le message repris se rend en entier", () => {
    const m = markdownEngine();
    const r = m.finishStream("Un.\n\nDeux.\n", null);
    const msg = {
      role: "assistant",
      content: "Un.\n\nDeux.\n",
      _mdBlocks: r?.state.blocks,
      _mdStream: r?.state,
      _mdActiveHtml: "",
    } as unknown as ChatMessageData;
    const { dep, s } = monter([msg]);
    s.saveSession();
    const brut = sessionStorage.getItem(Object.keys(sessionStorage)[0] ?? "") ?? "";
    expect(brut).toContain("Un.");
    expect(brut).not.toMatch(/_mdBlocks|_mdStream|_mdActiveHtml|<p>/);
    dep.messages.value = [];
    s.restoreSession();
    const repris = dep.messages.value[0] as ChatMessageData;
    expect(repris.content).toBe("Un.\n\nDeux.\n");
    expect(repris._mdBlocks).toBeUndefined();
  });

  it("relit les captures du navigateur sur le serveur, rattachées à leur étape", () => {
    const msg = {
      role: "assistant",
      content: "fin",
      tool_history: HISTORIQUE,
      tool_meta: { steps: { c1: { shot: "/api/playwright/screenshot/s1/1.png", shot_step: 1 } } },
      webScreenshots: [{ blobUrl: "blob:perdu", stepIdx: 0 }],
    } as unknown as ChatMessageData;
    const { dep, s } = monter([msg]);
    s.saveSession();
    dep.messages.value = [];
    s.restoreSession();
    expect(dep.messages.value[0]?.webScreenshots).toEqual([
      expect.objectContaining({
        serverUrl: "/api/playwright/screenshot/s1/1.png",
        blobUrl: null,
        stepIdx: 0,
      }),
    ]);
  });

  it("écarte un méta qui ne respecte pas le contrat", () => {
    const msg = {
      role: "assistant",
      content: "fin",
      tool_history: HISTORIQUE,
      tool_meta: { steps: { c1: { shot: "https://ailleurs.example/x.png" } } },
    } as unknown as ChatMessageData;
    const { dep, s } = monter([msg]);
    s.saveSession();
    dep.messages.value = [];
    s.restoreSession();
    expect(dep.messages.value[0]?.tool_meta).toBeUndefined();
  });

  it("the chat is always read again: it may have gone on in another tab", () => {
    const { dep, s } = monter([{ role: "user", content: "bonjour" } as ChatMessageData]);
    const read: unknown[] = [];
    dep.chat = () => ({ loadChat: (...a: unknown[]) => read.push(a) });
    s.saveSession();
    dep.messages.value = [];
    s.restoreSession("chat-1");
    expect(dep.messages.value).toHaveLength(1);
    expect(read).toEqual([["chat-1", { force: true, resumed: true }]]);
  });
});

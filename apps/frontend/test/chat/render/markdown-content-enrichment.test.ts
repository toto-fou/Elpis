// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/render/markdown-content-enrichment.test.ts — MarkdownContent : un nouveau rendu à HTML égal ne relance pas l'enrichissement ; pendant le flux, seuls les blocs qui viennent d'être figés vont à la coloration. */
import { createApp, h, nextTick, shallowRef } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import MarkdownContent from "../../../src/components/chat/MarkdownContent.vue";
import type { MessageMarkdown } from "../../../src/components/chat/MarkdownContent.vue";
import { scheduleHighlighting } from "../../../src/features/chat/render/highlighting";
import { enrichBlock, enrichBlocks } from "../../../src/features/chat/render/enrichment";
import { markdownEngine } from "../../../src/features/chat/render/instance";
import type { BlockDisplay } from "../../../src/features/chat/render/stream-holder";
import type {
  enrichBlock as enrichBlockReal,
  enrichBlocks as enrichBlocksReal,
} from "../../../src/features/chat/render/enrichment";

vi.mock("../../../src/platform/vendor", () => ({
  ensureVendor: () => Promise.reject(new Error("Chargement impossible")),
}));

vi.mock("../../../src/features/chat/render/highlighting", async (origine) => {
  const m = await origine<object>();
  return { ...m, scheduleHighlighting: vi.fn() };
});

vi.mock("../../../src/features/chat/render/enrichment", async (origine) => {
  const m = await origine<{
    enrichBlock: typeof enrichBlockReal;
    enrichBlocks: typeof enrichBlocksReal;
  }>();
  return { ...m, enrichBlocks: vi.fn(m.enrichBlocks), enrichBlock: vi.fn(m.enrichBlock) };
});

let app: App | null = null;

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("MarkdownContent — enrichissement", () => {
  it("relancé quand le HTML ou la racine change, jamais à HTML et racine égaux", async () => {
    const appels = vi.mocked(enrichBlocks);
    const etat = shallowRef<MessageMarkdown>({ content: "a", isStreaming: true, _mdActiveHtml: "<p>a</p>" });
    const hote = document.createElement("div");
    document.body.appendChild(hote);
    app = createApp({ render: () => h(MarkdownContent, { msg: etat.value }) });
    app.mount(hote);
    appels.mockClear();

    etat.value = { content: "```js\nx\n```", isStreaming: false };
    await nextTick();
    expect(appels).toHaveBeenCalledTimes(1);
    const pre = hote.querySelector("pre");
    expect(pre?.getAttribute("data-cb-done")).not.toBeNull();

    for (let i = 0; i < 5; i++) {
      etat.value = { content: "```js\nx\n```", isStreaming: false };
      await nextTick();
    }
    expect(appels).toHaveBeenCalledTimes(1);
    expect(hote.querySelector("pre")).toBe(pre);

    etat.value = { content: "```js\ny\n```", isStreaming: false };
    await nextTick();
    expect(appels).toHaveBeenCalledTimes(2);
    expect(hote.querySelector("pre")?.getAttribute("data-cb-done")).not.toBeNull();
  });

  it("blocs gardés : seuls ceux qui portent un bloc spécial sont parcourus", async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg>';
    const texte = "Un.\n\n```svg\n" + svg + "\n```\n\nVoir un renvoi.\n\n```py\nx = 1\n```\n\nFin.\n";
    const r = markdownEngine().finishStream(texte, null);
    const appels = vi.mocked(enrichBlock);
    appels.mockClear();
    const hote = document.createElement("div");
    document.body.appendChild(hote);
    const msg: MessageMarkdown = {
      content: texte,
      isStreaming: false,
      _mdBlocks: r?.state.blocks ?? [],
      _mdStream: r?.state ?? null,
    };
    app = createApp({ render: () => h(MarkdownContent, { msg }) });
    app.mount(hote);
    await vi.waitFor(() => expect(appels).toHaveBeenCalled());
    const blocs = [...(hote.firstElementChild?.children ?? [])];
    expect(appels.mock.calls.map(([b]) => blocs.indexOf(b as Element))).toEqual([1]);
  });
});

describe("MarkdownContent — flux", () => {
  it("seuls les blocs qui viennent d'être figés vont à la coloration ; aucun parcours tant que le flux dure", async () => {
    const m = markdownEngine();
    const coloration = vi.mocked(scheduleHighlighting);
    const parcours = vi.mocked(enrichBlock);
    const texte = "Un.\n\n```py\nx = 1\n```\n\nDeux.\n\n```js\ny\n```\n\nTrois en cours";
    const etats = [texte.indexOf("Deux") + 2, texte.length].map((n) =>
      m.advanceStream(texte.slice(0, n), null),
    );
    const vue = (k: number): BlockDisplay => ({
      blocks: etats[k]?.state.blocks ?? [],
      active: etats[k]?.activeHtml ?? "",
    });
    const corps = shallowRef(vue(0));
    const hote = document.createElement("div");
    document.body.appendChild(hote);
    coloration.mockClear();
    parcours.mockClear();
    app = createApp({
      render: () =>
        h(MarkdownContent, { msg: { content: "x", isStreaming: true, _stream: { body: corps } } }),
    });
    app.mount(hote);
    const racine = hote.firstElementChild as HTMLElement;
    const rangs = (): number[] =>
      coloration.mock.calls.map(([b]) => [...racine.children].indexOf(b as Element));
    expect(etats.map((e) => e.state.blocks.length)).toEqual([2, 4]);
    expect(rangs()).toEqual([0, 1]);
    corps.value = { blocks: corps.value.blocks, active: corps.value.active + "<p>!</p>" };
    await nextTick();
    expect(rangs()).toEqual([0, 1]);
    corps.value = vue(1);
    await nextTick();
    expect(rangs()).toEqual([0, 1, 2, 3]);
    corps.value = { blocks: corps.value.blocks, active: "<p>Trois en cours, encore</p>" };
    await nextTick();
    expect(rangs()).toEqual([0, 1, 2, 3]);
    expect(parcours).not.toHaveBeenCalled();
  });
});

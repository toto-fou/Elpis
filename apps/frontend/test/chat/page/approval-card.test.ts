// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/page/approval-card.test.ts — card of a call waiting for approval: its words, one button per answer with what it covers, the chosen one, the next card of a batch in its place, the fold; the input takes the instruction and its send button the accent. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import type { InjectionKey } from "vue";

import ApprovalCard from "../../../src/components/chat/page/ApprovalCard.vue";
import SendButtons from "../../../src/components/chat/page/SendButtons.vue";
import { COMPOSER_DOMAIN_KEY } from "../../../src/features/chat/page/domains";
import { appelsDe, demonter, etat, monter } from "./montage";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  demonter();
  vi.useRealTimers();
});

const composerKey = COMPOSER_DOMAIN_KEY as InjectionKey<object>;
const text = (el: Element | null | undefined): string => el?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const answers = (h: HTMLElement): HTMLButtonElement[] => [
  ...h.querySelectorAll<HTMLButtonElement>("button[data-answer]"),
];
const classed = (h: HTMLElement, name: string): string[] =>
  answers(h)
    .filter((b) => b.classList.contains(name))
    .map(text);

function approvalOf(o: Record<string, unknown> = {}) {
  return {
    chatId: "c",
    callId: "k1",
    tool: "git_submit",
    reasons: ["git_push:client-portail"],
    ports: [],
    args: { repo: "client-portail", title: "Fix VAT" },
    step: 1,
    steps: 1,
    scopes: ["once", "chat", "account"],
    answer: null,
    ...o,
  };
}
function mount(o: Record<string, unknown> = {}, domain: Record<string, unknown> = {}) {
  const comp = etat<Record<string, unknown>>({
    pendingApproval: approvalOf(o),
    hasInstruction: false,
    ...domain,
  });
  return { comp, h: monter(ApprovalCard, [[composerKey, comp]]) };
}

describe("approval card", () => {
  it("names what it asks for, shows the action, takes no focus and tells screen readers", async () => {
    const input = document.body.appendChild(document.createElement("textarea"));
    input.focus();
    const { h } = mount();
    await nextTick();
    expect(text(h.querySelector("#elpis-approval-title"))).toBe("Push Git : client-portail");
    expect(text(h.querySelector("#elpis-approval-details"))).toBe(
      "Autorisation requise · pull request en brouillon",
    );
    expect(h.querySelector(".elpis-approval-action")!.textContent).toBe("Fix VAT");
    expect(text(h.querySelector(".elpis-approval-rank"))).toBe("");
    expect(document.activeElement).toBe(input);
    expect(text(h.querySelector('[role="status"]'))).toBe(
      "Push Git : client-portail. Autorisation requise · pull request en brouillon",
    );
  });

  it("a button per answer, the first one in the accent, each with what it covers", () => {
    const { h } = mount();
    expect(answers(h).map((b) => [text(b), b.title])).toEqual([
      ["Autoriser une fois", "Cette demande seulement (1)"],
      ["Cette conversation", "client-portail : autorisé jusqu'à la fin de la conversation (2)"],
      [
        "Toujours autoriser",
        "client-portail : autorisé dans toutes les conversations. Révocable dans Paramètres › Autorisations (3)",
      ],
      ["Refuser", "Refuser (Échap)"],
    ]);
    expect(classed(h, "is-main")).toEqual(["Autoriser une fois"]);
    for (const b of answers(h)) b.click();
    expect(appelsDe("answerApproval")).toEqual([["once"], ["chat"], ["account"], ["deny"]]);
  });

  it("only what the server offers: a program that outlives its call has no « once »", () => {
    const { h } = mount({ scopes: ["chat"] });
    expect(answers(h).map(text)).toEqual(["Cette conversation", "Refuser"]);
    expect(classed(h, "is-main")).toEqual(["Cette conversation"]);
  });

  it("answered: the chosen button stays, no other click counts, then the card folds with its text", async () => {
    const { h, comp } = mount();
    comp["pendingApproval"] = approvalOf({ answer: "chat" });
    await nextTick();
    expect(h.querySelector(".elpis-approval-answers")!.classList.contains("is-answered")).toBe(true);
    expect(classed(h, "is-chosen")).toEqual(["Cette conversation"]);
    answers(h)[0]!.click();
    expect(appelsDe("answerApproval")).toEqual([]);
    comp["pendingApproval"] = null;
    await nextTick();
    const fold = h.querySelector(".elpis-approval-fold")!;
    expect(fold.classList.contains("is-closed")).toBe(true);
    expect(fold.hasAttribute("inert")).toBe(true);
    expect(text(h.querySelector("#elpis-approval-title"))).toBe("Push Git : client-portail");
  });

  it("the next card of a batch takes the place once the chosen button has been seen, without a fold", async () => {
    const { h, comp } = mount({ steps: 2 });
    expect(text(h.querySelector(".elpis-approval-rank"))).toBe("1 sur 2");
    comp["pendingApproval"] = approvalOf({ steps: 2, answer: "once" });
    await nextTick();
    comp["pendingApproval"] = approvalOf({ callId: "k2", reasons: ["type:delete"], step: 2, steps: 2 });
    await nextTick();
    expect(text(h.querySelector("#elpis-approval-title"))).toBe("Push Git : client-portail");
    vi.advanceTimersByTime(200);
    await nextTick();
    expect(text(h.querySelector("#elpis-approval-title"))).toBe("Suppression de fichiers");
    expect(text(h.querySelector(".elpis-approval-rank"))).toBe("2 sur 2");
    expect(h.querySelector(".elpis-approval-fold")!.classList.contains("is-closed")).toBe(false);
    expect(classed(h, "is-chosen")).toEqual([]);
  });

  it("without a card: folded, and nothing for screen readers", () => {
    const h = monter(ApprovalCard, [[composerKey, etat({ pendingApproval: null, hasInstruction: false })]]);
    expect(h.querySelector(".elpis-approval-fold")!.classList.contains("is-closed")).toBe(true);
    expect(h.querySelector("[data-approval]")).toBeNull();
    expect(text(h.querySelector('[role="status"]'))).toBe("");
  });
});

describe("instruction", () => {
  const composer = (o: Record<string, unknown>) =>
    etat({
      askUserPanel: null,
      isStreaming: true,
      pendingApproval: approvalOf(),
      hasInstruction: false,
      ...o,
    });

  it("once written, the accent goes from the first button to the send button, which refuses with it", () => {
    const { h } = mount({}, { hasInstruction: true });
    expect(classed(h, "is-main")).toEqual([]);
    demonter();
    const g = monter(SendButtons, [[composerKey, composer({ hasInstruction: true })]]);
    const send = g.querySelector<HTMLButtonElement>("[data-send-instruction]")!;
    expect(send.title).toBe("Refuser et envoyer l'instruction");
    send.click();
    expect(appelsDe("answerApproval")).toEqual([["deny"]]);
  });

  it("nothing written: the stop button, quiet while a card waits", () => {
    const stop = (o: Record<string, unknown>): string => {
      const g = monter(SendButtons, [[composerKey, composer(o)]]);
      const b = g.querySelector<HTMLButtonElement>("button")!;
      b.click();
      const tone = b.className.includes("text-red-600") ? "red" : "quiet";
      expect(appelsDe("stopGeneration")).toHaveLength(1);
      demonter();
      return tone;
    };
    expect(stop({})).toBe("quiet");
    expect(stop({ pendingApproval: null })).toBe("red");
  });
});

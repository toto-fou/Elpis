// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/approval.ts — approvals: the user's answer by button, by key or by an instruction written in the input, what the chat keeps allowed, the fold of an answered card. */
import type { ApprovalAnswer } from "@elpis/contracts";
import { computed, nextTick, ref, watch } from "vue";

import { reportFailure } from "../../../platform/http/result";
import { t } from "../../../platform/i18n";
import { revokeApproval } from "../../common/approval-label";
import type { ChatCore } from "./links";
import type { Approval, ChatState } from "./state";

/** How long the chosen button shows before the card folds or gives way to the next one. */
export const CHOSEN_MS = 180;
/** A key or a click this soon after a card came was meant for what was there before. */
const ARRIVAL_MS = 500;

/** Answers of a card, in the order of its buttons and digits. */
export const answersOf = (a: Approval): readonly ApprovalAnswer[] => [...a.scopes, "deny"];

/** Folds the card of `callId`, answered here or elsewhere; `now`: a journal is replayed, or nothing waits any more. */
export function concludeApproval(e: ChatState, callId: string, now = false): void {
  const fold = (): void => {
    if (e.pendingApproval.value?.callId === callId) e.pendingApproval.value = null;
  };
  if (now) fold();
  else setTimeout(fold, CHOSEN_MS);
}

/** `inputTaken`: a "/" or "@" menu, or the questionnaire, has the input and its keys. */
export function createApproval(c: ChatCore, inputTaken: () => boolean) {
  const { r, ctx, e } = c;
  /** What the input held when the card came is the next message: it takes an instruction once emptied. */
  const draftKept = ref(false);
  let arrived = 0;
  watch(
    () => e.pendingApproval.value?.callId,
    () => {
      draftKept.value = r.inputMessage.value.trim() !== "";
      arrived = performance.now();
    },
    { flush: "sync" },
  );
  watch(r.inputMessage, (text) => {
    if (text.trim() === "") draftKept.value = false;
  });
  /** The card an answer given now is for; null while it has just come, and once it is answered. */
  function awaiting(): Approval | null {
    const p = e.pendingApproval.value;
    return p && p.answer === null && performance.now() - arrived >= ARRIVAL_MS ? p : null;
  }
  const takesInstruction = computed(
    () => e.pendingApproval.value !== null && !draftKept.value && !inputTaken(),
  );
  /** The instruction written for the card shown; "" while there is none. */
  const approvalInstruction = computed(() => (takesInstruction.value ? r.inputMessage.value.trim() : ""));
  const hasInstruction = computed(() => approvalInstruction.value !== "");

  /** Sends the answer, a refusal with the instruction written; when nothing waits any more the card folds, any other failure gives its buttons back with a message. */
  async function answerApproval(answer: ApprovalAnswer): Promise<void> {
    const p = awaiting();
    if (!p) return;
    const comment = answer === "deny" ? approvalInstruction.value : "";
    e.pendingApproval.value = { ...p, answer };
    const body = { chat_id: p.chatId, call_id: p.callId, answer, ...(comment && { comment }) };
    const rep = await ctx.http.request("/api/chat/approval", { method: "POST" }, { json: body });
    if (rep.type === "ok") {
      if (answer === "chat" && r.currentChatId.value === p.chatId)
        e.approvalGrants.value = [...new Set([...e.approvalGrants.value, ...p.reasons])];
      if (comment !== "" && r.inputMessage.value.trim() === comment) {
        r.inputMessage.value = "";
        void nextTick(() => ctx.autoResize?.());
      }
      concludeApproval(e, p.callId);
    } else if (rep.type === "conflict") concludeApproval(e, p.callId, true);
    else {
      if (e.pendingApproval.value?.callId === p.callId) e.pendingApproval.value = p;
      reportFailure(ctx.showToast, rep, t("chat:approval.send_failed"));
    }
  }

  /** Keys of the card, from the input, the card or the page when nothing has the focus: a digit answers while the input is empty, Enter sends the instruction, Escape refuses; true when the key is taken. */
  function approvalKeydown(ev: KeyboardEvent & { _elpisEscapeTaken?: boolean }): boolean {
    const p = awaiting();
    if (!p || inputTaken() || ev.defaultPrevented || ev._elpisEscapeTaken || ev.repeat) return false;
    if (ev.isComposing || ev.keyCode === 229 || ev.ctrlKey || ev.metaKey || ev.altKey) return false;
    const target = ev.target as HTMLElement | null;
    const typing = target?.tagName === "TEXTAREA";
    if (!typing && target !== document.body && !target?.closest?.("[data-approval]")) return false;
    const sends = ev.key === "Enter" && !ev.shiftKey && typing && approvalInstruction.value !== "";
    const digit = /^[1-9]$/u.test(ev.key) && r.inputMessage.value === "" ? Number(ev.key) : 0;
    const answer = sends || ev.key === "Escape" ? "deny" : answersOf(p)[digit - 1];
    if (answer === undefined) return false;
    ev.preventDefault();
    void answerApproval(answer);
    return true;
  }

  async function revokeChatApproval(key: string): Promise<void> {
    const id = r.currentChatId.value;
    if (id && (await revokeApproval(ctx, key, id)) && r.currentChatId.value === id)
      e.approvalGrants.value = e.approvalGrants.value.filter((k) => k !== key);
  }

  return { answerApproval, approvalKeydown, takesInstruction, hasInstruction, revokeChatApproval };
}

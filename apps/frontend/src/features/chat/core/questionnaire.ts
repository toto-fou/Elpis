// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/questionnaire.ts — `ask_user` tool questionnaire (ported from `app-chat.js`): questions normalised at the `tool_call`, panel opened at the end of the turn, answers sent as one message. */
import { computed } from "vue";

import { t } from "../../../platform/i18n";

import type { QuestionAsk } from "./state.ts";
import { focusInput } from "./send.ts";
import type { ChatCore } from "./links.ts";

/** Tool questions (8 at most, 12 options each), or null. */
export function normalizeQuestions(raw: unknown): QuestionAsk[] | null {
  if (!Array.isArray(raw) || !raw.length) return null;
  const items = (raw as unknown[]).slice(0, 8).map((x): QuestionAsk => {
    const o = (x && typeof x === "object" ? x : {}) as {
      q?: unknown;
      question?: unknown;
      options?: unknown;
      multi?: unknown;
    };
    return {
      q: String(o.q || o.question || "")
        .trim()
        .slice(0, 300),
      options: Array.isArray(o.options)
        ? (o.options as unknown[]).slice(0, 12).map((v) => String(v).slice(0, 120))
        : [],
      multi: !!o.multi,
      _sel: [],
      _free: "",
    };
  });
  const kept = items.filter((x) => x.q);
  return kept.length ? kept : null;
}

/** `menuOpen`: a "/" or "@" menu is open under the input; it receives the keys before the questionnaire. */
export function createQuestionnaire(c: ChatCore, menuOpen: () => boolean = () => false) {
  const { r, ctx, e, f, l } = c;
  const askUserCurrent = computed(() => {
    const p = e.askUserPanel.value;
    return p ? (p.items[p.idx] ?? null) : null;
  });

  // A pending questionnaire dies with the turn; the set-aside draft returns to the field, open or not.
  function resetAskUser(): void {
    f.pendingAskUser = null;
    const p = e.askUserPanel.value;
    e.askUserPanel.value = null;
    if (!p) return;
    if (p.open) {
      r.inputMessage.value = p.draft;
      return;
    }
    const draft = p.draft.trim() ? p.draft : (f.composeRestoreDraft ?? "");
    f.composeRestoreDraft = null;
    if (!draft.trim()) return;
    r.inputMessage.value = r.inputMessage.value.trim() ? `${draft}\n${r.inputMessage.value}` : draft;
  }

  // The field's text becomes the free-text answer of the current question.
  function noteZone(): void {
    const qq = askUserCurrent.value;
    if (qq) qq._free = r.inputMessage.value;
  }

  // Opens (or reopens) the questionnaire: the composer text is set aside (added to an existing draft), the field receives the free text.
  function openPanel(onlyIfFree: boolean): void {
    const p = e.askUserPanel.value;
    if (!p || p.open) return;
    if (f.composeRestoreDraft !== null && !p.draft.trim()) p.draft = f.composeRestoreDraft;
    f.composeRestoreDraft = null;
    const zone = r.inputMessage.value;
    if (zone.trim() && zone !== p.items[p.idx]?._free)
      p.draft = p.draft.trim() ? `${p.draft}\n${zone}` : zone;
    p.open = true;
    r.inputMessage.value = p.items[p.idx]?._free ?? "";
    focusInput(c, onlyIfFree);
  }

  function reopenAskUser(): void {
    openPanel(false);
  }

  // Opening at the end of a turn: focus is taken only if it is not elsewhere on the page.
  function openAskUser(items: QuestionAsk[]): void {
    e.askUserPanel.value = { items, idx: 0, open: false, draft: "" };
    openPanel(true);
  }

  // Number of questions already answered (option or free text).
  const askUserAnswered = computed(() => {
    const p = e.askUserPanel.value;
    if (!p) return 0;
    return p.items.filter(
      (qq, i) => qq._sel.length || (i === p.idx && p.open ? r.inputMessage.value : qq._free).trim(),
    ).length;
  });

  function isAskOptionOn(opt: string): boolean {
    const qq = askUserCurrent.value;
    return !!qq && qq._sel.includes(opt);
  }

  function toggleAskOption(opt: string): void {
    const qq = askUserCurrent.value;
    if (!qq) return;
    const i = qq._sel.indexOf(opt);
    if (i >= 0) qq._sel.splice(i, 1);
    else {
      if (!qq.multi) qq._sel.length = 0;
      qq._sel.push(opt);
    }
  }

  // Changes question: the field goes into the free text left, and receives that of the reached question.
  function go(delta: number): void {
    const p = e.askUserPanel.value;
    const target = p?.items[p.idx + delta];
    if (!p || !target) return;
    noteZone();
    p.idx += delta;
    r.inputMessage.value = target._free;
    focusInput(c);
  }

  function askUserPrev(): void {
    go(-1);
  }

  // Next, or grouped send on the last question.
  function askUserNext(): void {
    const p = e.askUserPanel.value;
    if (!p) return;
    if (p.idx < p.items.length - 1) go(1);
    else submitAskUser();
  }

  // Closes the questionnaire keeping the answers; the field keeps the typed text (the draft returns after its send), else resumes the draft.
  function dismissAskUser(): void {
    const p = e.askUserPanel.value;
    if (!p || !p.open) return;
    noteZone();
    p.open = false;
    if (!r.inputMessage.value.trim()) r.inputMessage.value = p.draft;
    else if (p.draft.trim()) f.composeRestoreDraft = p.draft;
    p.draft = "";
    focusInput(c);
  }

  // Digits, Enter, Escape of the open questionnaire; true if the key is taken (IME composition and an already consumed Escape included).
  function askUserKeydown(ev: KeyboardEvent): boolean {
    const p = e.askUserPanel.value;
    if (!p?.open || ev.defaultPrevented) return false;
    if (ev.isComposing || ev.keyCode === 229) return true;
    if (ev.key === "Escape" && (ev as KeyboardEvent & { _elpisEscapeTaken?: boolean })._elpisEscapeTaken)
      return true;
    const target = ev.target as HTMLElement | null;
    const zone = target?.tagName === "TEXTAREA";
    if (!zone && !target?.closest?.("[data-ask-bloc]")) return false;
    if (menuOpen()) return false;
    if (/^[1-9]$/.test(ev.key) && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      const opt = askUserCurrent.value?.options?.[Number(ev.key) - 1];
      if (opt === undefined || (zone && r.inputMessage.value !== "")) return false;
      ev.preventDefault();
      toggleAskOption(opt);
      return true;
    }
    if (ev.key === "Enter") {
      if (!zone || ev.ctrlKey || ev.metaKey) return false;
      if (ev.shiftKey) return true;
      ev.preventDefault();
      askUserNext();
      return true;
    }
    if (ev.key === "Escape") {
      ev.preventDefault();
      dismissAskUser();
      return true;
    }
    return false;
  }

  // The message is composed of the answers; the set-aside draft returns after the send.
  function submitAskUser(): void {
    const p = e.askUserPanel.value;
    if (!p) return;
    if (r.isStreaming.value) {
      ctx.showToast(t("chat:core.questionnaire.busy"), "info");
      return;
    }
    noteZone();
    const lines: string[] = [];
    for (const qq of p.items) {
      const parts = [...(qq._sel || [])];
      if ((qq._free || "").trim()) parts.push(qq._free.trim());
      if (parts.length) lines.push(`**${qq.q}**  \n${parts.join(" ; ")}`);
    }
    if (!lines.length) {
      ctx.showToast(t("chat:core.questionnaire.answer_at_least"), "info");
      return;
    }
    f.composeRestoreDraft = p.draft.trim() ? p.draft : null;
    f.questionnaireSend = true;
    r.inputMessage.value = lines.join("\n\n");
    // Neither Images mode nor a draft left in transit carries over to the next send.
    void Promise.resolve(l.sendMessage()).finally(() => {
      f.questionnaireSend = false;
      f.composeRestoreDraft = null;
    });
  }

  return {
    askUserCurrent,
    resetAskUser,
    openAskUser,
    reopenAskUser,
    askUserKeydown,
    askUserAnswered,
    isAskOptionOn,
    toggleAskOption,
    askUserPrev,
    askUserNext,
    dismissAskUser,
    submitAskUser,
  };
}

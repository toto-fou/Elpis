// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/chrome.ts — layer shared by every view: toasts, screen-reader announcements, confirmation, input and choice modals, context menu. */
import { nextTick, ref } from "vue";
import type { Ref } from "vue";

import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { focusKeeper, trapTab } from "../../utils/focus";

export interface ToastOptions {
  duration?: number;
  actionLabel?: string;
  onAction?: () => void;
  onExpire?: () => void;
  /** A toast with the same key still shown is updated in place, its duration restarted. */
  key?: string;
}

export interface Toast {
  id: number;
  message: string;
  type: string;
  actionLabel?: string;
  onAction?: () => void;
  onExpire?: () => void;
  key?: string;
  _timer?: ReturnType<typeof setTimeout>;
}

interface ModalChoice {
  id: string;
  label: string;
  tone?: "primary" | "danger" | "neutral" | string;
}

type Resolution = (v: string | boolean | null) => void;

export interface ModalState {
  isOpen: boolean;
  type: "confirm" | "prompt" | "choice";
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  isDanger: boolean;
  inputValue: string;
  placeholder: string;
  requireText?: string;
  /** Information line that arrives after opening (`""`: reserved, still empty), under the message. */
  note?: string;
  /** The note is awaited: a submit requested meanwhile is held until it arrives. */
  pending?: boolean;
  submitHeld?: boolean;
  choices?: ModalChoice[];
  resolve: Resolution | null;
}

export interface ContextMenuState {
  isOpen: boolean;
  x: number;
  y: number;
  /** Distance from the bottom edge, for a menu that grows upwards; `null`: placed by `y`. */
  bottom: number | null;
  type: string;
  item: ContextMenuItem | null;
}

export interface ContextMenuItem {
  id?: string;
  title?: string;
  path?: string;
  [key: string]: unknown;
}

const closedModal = (): ModalState => ({
  isOpen: false,
  type: "confirm",
  title: "",
  message: "",
  confirmLabel: t("common:actions.confirm"),
  cancelLabel: t("common:actions.cancel"),
  isDanger: false,
  inputValue: "",
  placeholder: "",
  resolve: null,
});

const MAX_PERSISTENT_ERRORS = 5;

export function createToasts() {
  const toasts = ref<Toast[]>([]);
  // Deadline of a running toast, time left of a paused toast (hover, focus).
  const deadlines = new Map<number, number>();
  const remaining = new Map<number, number>();

  /** Two identical toasts without an action do not stack; an error stays until closed, unless a duration is given. */
  function showToast(message: string, type?: string, opts: ToastOptions = {}): number {
    const kind = type || "success";
    const persistent = kind === "error" && typeof opts.duration !== "number";
    const duration = typeof opts.duration === "number" ? opts.duration : 4000;
    const byKey = opts.key ? toasts.value.find((x) => x.key === opts.key) : undefined;
    if (byKey) {
      const action = typeof opts.onAction === "function";
      const actionLabel = action ? opts.actionLabel : undefined;
      Object.assign(byKey, {
        message,
        type: kind,
        actionLabel,
        onAction: opts.onAction,
        onExpire: opts.onExpire,
      });
      if (byKey._timer) clearTimeout(byKey._timer);
      byKey._timer = undefined;
      // Paused (hover, focus): the restarted duration waits for the pause to end.
      if (persistent) remaining.delete(byKey.id);
      else if (remaining.has(byKey.id)) remaining.set(byKey.id, duration);
      else arm(byKey, duration);
      return byKey.id;
    }
    if (!opts.actionLabel && !opts.onExpire) {
      const same = toasts.value.find(
        (x) => x.message === message && x.type === kind && !x.actionLabel && !x.onExpire,
      );
      if (same) {
        if (same._timer) clearTimeout(same._timer);
        same._timer = undefined;
        // Paused (hover, focus): the restarted duration waits for the pause to end.
        if (persistent) remaining.delete(same.id);
        else if (remaining.has(same.id)) remaining.set(same.id, duration);
        else arm(same, duration);
        return same.id;
      }
    }
    const id = Date.now() + Math.random();
    const toast: Toast = { id, message, type: kind };
    if (opts.actionLabel && typeof opts.onAction === "function") {
      toast.actionLabel = opts.actionLabel;
      toast.onAction = opts.onAction;
    }
    if (typeof opts.onExpire === "function") toast.onExpire = opts.onExpire;
    if (opts.key) toast.key = opts.key;
    toasts.value.push(toast);
    if (persistent) {
      const errors = toasts.value.filter((x) => x.type === "error" && !x._timer);
      if (errors.length > MAX_PERSISTENT_ERRORS) removeToast(errors[0]?.id ?? id);
      return id;
    }
    arm(toast, duration);
    return id;
  }

  function arm(toast: Toast, duration: number): void {
    deadlines.set(toast.id, Date.now() + duration);
    toast._timer = setTimeout(() => removeToast(toast.id, true), duration);
  }

  /** Hovered or focused toast: its timer stops (the action button stays within reach). */
  function pauseToast(id: number): void {
    const toast = toasts.value.find((x) => x.id === id);
    if (!toast?._timer) return;
    clearTimeout(toast._timer);
    toast._timer = undefined;
    remaining.set(id, (deadlines.get(id) ?? Date.now() + 4000) - Date.now());
  }

  /** Hover and focus over: the timer restarts for the time that was left (1.5 s at least). */
  function resumeToast(id: number): void {
    const toast = toasts.value.find((x) => x.id === id);
    const left = remaining.get(id);
    remaining.delete(id);
    if (toast && left !== undefined && !toast._timer) arm(toast, Math.max(left, 1500));
  }

  function removeToast(id: number, withExpiry?: boolean): void {
    const toast = toasts.value.find((x) => x.id === id);
    if (toast?._timer) clearTimeout(toast._timer);
    deadlines.delete(id);
    remaining.delete(id);
    toasts.value = toasts.value.filter((x) => x.id !== id);
    if (withExpiry && toast?.onExpire) {
      try {
        toast.onExpire();
      } catch (err) {
        log.warn("[app] toast expiry callback failed", err);
      }
    }
  }

  return { toasts, showToast, removeToast, pauseToast, resumeToast };
}

/** Single sr-only region: announces events with no dedicated interface (end of generation, model choice…). */
export function createAnnouncer() {
  const announcerText = ref("");
  const announcerAssertive = ref(false);
  let timer: ReturnType<typeof setTimeout> | null = null;
  function announce(message: unknown, assertive?: boolean): void {
    announcerAssertive.value = !!assertive;
    // Empty then fill on the next tick: the same text announced twice is read again.
    announcerText.value = "";
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      announcerText.value = String(message || "");
    }, 30);
  }
  return { announcerText, announcerAssertive, announce };
}

export function createModal() {
  const modalState = ref<ModalState>(closedModal());
  const modalInputRef: Ref<HTMLInputElement | null> = ref(null);
  const modalDialogRef: Ref<HTMLElement | null> = ref(null);
  const modalCancelRef: Ref<HTMLButtonElement | null> = ref(null);
  const keeper = focusKeeper();

  function onModalTabKey(e: KeyboardEvent): void {
    trapTab(e, modalDialogRef.value);
  }

  function openModal(state: Partial<ModalState>, focus: Ref<HTMLElement | null>): void {
    keeper.remember();
    modalState.value = { ...closedModal(), ...state, isOpen: true };
    void nextTick(() => focus.value?.focus());
  }

  // `lateNote`: note that arrives after opening, on its reserved line; a submit requested before only goes through if it is empty.
  function openConfirm(
    title: string,
    message?: string,
    isDanger?: boolean,
    confirmLabel?: string,
    cancelLabel?: string,
    lateNote?: Promise<string>,
  ): Promise<boolean> {
    return new Promise((resolve) => {
      const done = (v: unknown): void => resolve(v === true);
      openModal(
        {
          title,
          message: message || "",
          isDanger: !!isDanger,
          confirmLabel: confirmLabel || (isDanger ? t("common:actions.delete") : t("common:actions.confirm")),
          cancelLabel: cancelLabel || t("common:actions.cancel"),
          resolve: done,
          ...(lateNote ? { note: "", pending: true } : {}),
        },
        modalCancelRef,
      );
      void lateNote
        ?.catch((err: unknown) => {
          log.warn("[app] confirmation note unavailable", err);
          return "";
        })
        .then((note) => {
          const m = modalState.value;
          if (!m.isOpen || m.resolve !== done) return;
          m.note = note;
          m.pending = false;
          if (m.submitHeld && !note) closeModal(true);
        });
    });
  }

  function openPrompt(title: string, defaultValue?: string, placeholder?: string): Promise<string | null> {
    return new Promise((resolve) => {
      openModal(
        {
          type: "prompt",
          title,
          confirmLabel: t("common:actions.validate"),
          inputValue: defaultValue || "",
          placeholder: placeholder || "",
          resolve: (v) => resolve(typeof v === "string" ? v : null),
        },
        modalInputRef,
      );
    });
  }

  /** Choice with more than two outcomes; returns the chosen id, or null (Cancel, Esc, click outside). */
  function openChoice(
    title: string,
    message: string,
    choices: readonly ModalChoice[],
    cancelLabel?: string,
  ): Promise<string | null> {
    return new Promise((resolve) => {
      openModal(
        {
          type: "choice",
          title,
          message: message || "",
          confirmLabel: "",
          cancelLabel: cancelLabel || t("common:actions.cancel"),
          choices: Array.isArray(choices) ? [...choices] : [],
          resolve: (v) => resolve(typeof v === "string" && v ? v : null),
        },
        modalCancelRef,
      );
    });
  }

  /** Typed confirmation for the irreversible: the button only enables once `word` is retyped. */
  function openTypedConfirm(
    title: string,
    message: string,
    word: string,
    confirmLabel?: string,
  ): Promise<boolean> {
    return new Promise((resolve) => {
      openModal(
        {
          title,
          message: message || "",
          confirmLabel: confirmLabel || t("common:actions.confirm"),
          isDanger: true,
          requireText: word,
          resolve: (v) => resolve(v === true),
        },
        modalInputRef,
      );
    });
  }

  function modalTypedBlocked(): boolean {
    const m = modalState.value;
    if (!m.requireText) return false;
    return (
      String(m.inputValue || "")
        .trim()
        .toLowerCase() !== String(m.requireText).toLowerCase()
    );
  }

  function closeModal(value: string | boolean | null): void {
    const m = modalState.value;
    m.resolve?.(value);
    m.isOpen = false;
    keeper.restore();
  }

  function handleModalChoice(id: string): void {
    if (!modalState.value.isOpen || !modalState.value.resolve) return;
    closeModal(id);
  }

  function handleModalSubmit(): void {
    const m = modalState.value;
    if (!m.isOpen || !m.resolve) return;
    if (modalTypedBlocked()) return;
    if (m.pending) {
      m.submitHeld = true;
      return;
    }
    closeModal(m.type === "prompt" ? m.inputValue || null : true);
  }

  function handleModalCancel(): void {
    closeModal(false);
  }

  return {
    modalState,
    modalInputRef,
    modalDialogRef,
    modalCancelRef,
    onModalTabKey,
    openConfirm,
    openPrompt,
    openChoice,
    openTypedConfirm,
    modalTypedBlocked,
    handleModalChoice,
    handleModalSubmit,
    handleModalCancel,
  };
}

export function createContextMenu() {
  const contextMenu = ref<ContextMenuState>({
    isOpen: false,
    x: 0,
    y: 0,
    bottom: null,
    type: "",
    item: null,
  });
  const keeper = focusKeeper();

  const menuItems = (): HTMLElement[] => {
    const menu = document.getElementById("custom-context-menu");
    return menu ? [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')] : [];
  };

  /** Opened at the pointer by right click, or under the "…" button clicked (the row's position when the event has none). */
  function openContextMenu(
    event: MouseEvent | KeyboardEvent,
    type: string,
    item: ContextMenuItem | null,
  ): void {
    let cx = "clientX" in event ? event.clientX : 0;
    let cy = "clientY" in event ? event.clientY : 0;
    const trigger = event.currentTarget instanceof Element ? event.currentTarget : null;
    if (trigger && (event.type === "click" || (!cx && !cy))) {
      const r = trigger.getBoundingClientRect();
      cx = r.left;
      cy = r.bottom;
    }
    const x = Math.min(cx, window.innerWidth - 210);
    // Real height of the file menu (about ten entries): it does not overflow the bottom.
    const y = Math.max(
      8,
      Math.min(cy, window.innerHeight - (["chat", "project"].includes(type) ? 230 : 360)),
    );
    // The chat menu unfolds its export formats: opened from the lower half, it grows upwards.
    const bottom = type === "chat" && cy > window.innerHeight / 2 ? window.innerHeight - cy : null;
    contextMenu.value = { isOpen: true, x, y, bottom, type, item };
    keeper.remember();
    void nextTick(() => menuItems()[0]?.focus());
  }

  function closeContextMenu(): void {
    contextMenu.value.isOpen = false;
    keeper.restore();
  }

  /** Arrows, Home and End between entries; Esc goes through the global cascade. */
  function onContextMenuKeydown(e: KeyboardEvent): void {
    if (!contextMenu.value.isOpen) return;
    const items = menuItems();
    if (items.length === 0) return;
    const cur = items.indexOf(document.activeElement as HTMLElement);
    let target: HTMLElement | undefined;
    if (e.key === "ArrowDown") target = items[(cur + 1 + items.length) % items.length];
    else if (e.key === "ArrowUp") target = items[(cur - 1 + items.length) % items.length];
    else if (e.key === "Home") target = items[0];
    else if (e.key === "End") target = items[items.length - 1];
    else return;
    e.preventDefault();
    target?.focus();
  }

  return { contextMenu, openContextMenu, closeContextMenu, onContextMenuKeydown };
}

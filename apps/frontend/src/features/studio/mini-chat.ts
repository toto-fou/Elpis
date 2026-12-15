// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/mini-chat.ts — Studio: side mini-chat that drives the desktop target (ephemeral stream limited to the desktop tools), direct click, context menu, drag and drop, area, input modal. */
import { nextTick, ref } from "vue";

import { resultOk } from "../../models/scenario-model.ts";
import type { UiElement } from "../../models/scenario-model.ts";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import type { StudioMenuSurface, FrameEvent } from "./menu.ts";
import type { DesktopReader } from "./api.ts";

type Dict = Record<string, unknown>;

export interface ChatStep {
  name: string;
  args: unknown;
  status: string;
}

export interface ChatMessage {
  role: string;
  content: string;
  steps?: ChatStep[];
  streaming?: boolean;
}

export interface StudioChatContext {
  showToast?: (message: string, type?: string) => void;
  fetchAuth: (url: string, init?: RequestInit, soft?: boolean) => Promise<Response | null>;
  readJson?: DesktopReader;
  currentModelId?: () => string | null;
  currentConnectorId?: () => string | number | null;
}

/** Hooks of the script recorder (set by the automation). */
export interface StudioRecorder {
  onToolCall: ((ev: Dict) => void) | null;
  onToolResult: ((ev: Dict) => void) | null;
  onDirectAct: ((info: DirectAction) => unknown) | null;
  composePrefix: (() => string) | null;
}

export interface DirectAction {
  op: string;
  element?: UiElement;
  point?: readonly number[];
  args?: Dict;
  result?: Dict;
  before?: UiElement[];
}

export interface StudioContextMenuState {
  x: number;
  y: number;
  point: readonly number[] | null;
  el: UiElement | null;
}

type PointImage = [number, number];

const SEMANTIC_OPS = [
  "toggle",
  "check",
  "uncheck",
  "select",
  "expand",
  "collapse",
  "scroll_into_view",
  "set_value",
  "invoke",
];

export const KEY_SHORTCUTS: ReadonlyArray<{ label: TextKey; keys: string }> = [
  { label: "studio:shortcuts.enter", keys: "enter" },
  { label: "studio:shortcuts.tab", keys: "tab" },
  { label: "studio:shortcuts.escape", keys: "esc" },
  { label: "studio:shortcuts.delete", keys: "delete" },
  { label: "studio:shortcuts.backspace", keys: "backspace" },
  { label: "studio:shortcuts.save", keys: "ctrl+s" },
  { label: "studio:shortcuts.copy", keys: "ctrl+c" },
  { label: "studio:shortcuts.paste", keys: "ctrl+v" },
  { label: "studio:shortcuts.cut", keys: "ctrl+x" },
  { label: "studio:shortcuts.select_all", keys: "ctrl+a" },
  { label: "studio:shortcuts.undo", keys: "ctrl+z" },
  { label: "studio:shortcuts.redo", keys: "ctrl+y" },
  { label: "studio:shortcuts.find", keys: "ctrl+f" },
  { label: "studio:shortcuts.refresh", keys: "f5" },
  { label: "studio:shortcuts.rename", keys: "f2" },
];

const jsonOrEmpty = async (r: Response | null): Promise<Dict> =>
  r ? ((await r.json().catch(() => ({}))) as Dict) : {};

export function createStudioChat(ctx: StudioChatContext, studioMenu: StudioMenuSurface) {
  const { fetchAuth } = ctx;
  const readJson: DesktopReader = ctx.readJson ?? ((r) => jsonOrEmpty(r));
  const toast = (m: string, type?: string): void => ctx.showToast?.(m, type);

  const studioTab = ref("assistant");
  const studioChatMessages = ref<ChatMessage[]>([]);
  const studioChatInput = ref("");
  const studioChatStreaming = ref(false);

  let inflight: AbortController | null = null;
  const dialogId = `studio_${Date.now().toString(36)}`;

  // Token buffer: each token would re-evaluate the whole page; 40 ms burst, flushed before any structural event.
  let tokenBuffer = "";
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let bufferTarget: ChatMessage | null = null;
  function flushTokens(): void {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (bufferTarget && tokenBuffer) {
      bufferTarget.content += tokenBuffer;
      scrollDialog();
    }
    tokenBuffer = "";
  }
  function pushToken(asst: ChatMessage, text: string): void {
    if (bufferTarget !== asst) {
      flushTokens();
      bufferTarget = asst;
    }
    tokenBuffer += text;
    if (flushTimer === null) flushTimer = setTimeout(flushTokens, 40);
  }

  const studioChatScrollEl = ref<HTMLElement | null>(null);
  let stickBottom = true;
  let scrollQueued = false;
  function onStudioChatScroll(): void {
    const el = studioChatScrollEl.value;
    if (el) stickBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }
  function scrollDialog(force?: boolean): void {
    if (!force && !stickBottom) return;
    if (scrollQueued) return;
    scrollQueued = true;
    requestAnimationFrame(() => {
      scrollQueued = false;
      const el = studioChatScrollEl.value;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }

  const rec: StudioRecorder = {
    onToolCall: null,
    onToolResult: null,
    onDirectAct: null,
    composePrefix: null,
  };
  function registerStudioRecorder(hooks: Partial<StudioRecorder> | null | undefined): void {
    if (hooks && typeof hooks === "object") Object.assign(rec, hooks);
  }

  const activeTarget = (): string => studioMenu.selectedTarget?.value || "";
  function currentModel(): string | null {
    try {
      return ctx.currentModelId?.() || null;
    } catch {
      return null;
    }
  }
  /** The mini-chat goes to the server chosen in the chat: without it, it always aimed at the built-in one. */
  function currentConnector(): string | number | null {
    try {
      return ctx.currentConnectorId?.() || null;
    } catch {
      return null;
    }
  }

  function handleEvent(ev: Dict, asst: ChatMessage): void {
    const type = ev && ev["type"];
    if (type === "content_token") {
      pushToken(asst, String(ev["text"] || ""));
    } else if (type === "tool_call") {
      flushTokens();
      asst.steps = asst.steps ?? [];
      asst.steps.push({
        name: String(ev["name"] || ev["tool"] || ""),
        args: ev["args"] || ev["arguments"] || null,
        status: "running",
      });
      scrollDialog();
      if (rec.onToolCall) {
        try {
          rec.onToolCall(ev);
        } catch {
          /* the recorder must not break the stream */
        }
      }
    } else if (type === "tool_result") {
      flushTokens();
      const isOk = resultOk(ev["result"]);
      const s = asst.steps?.[asst.steps.length - 1];
      if (s) s.status = isOk ? "done" : "error";
      if (rec.onToolResult) {
        try {
          rec.onToolResult(ev);
        } catch {
          /* same */
        }
      }
    } else if (type === "annotation_frame") {
      try {
        void studioMenu.applyFrame(ev as FrameEvent);
      } catch {
        /* no scene */
      }
    } else if (type === "error") {
      flushTokens();
      asst.content += `${asst.content ? "\n" : ""}${t("studio:chat.error_prefix", { text: String(ev["text"] || ev["error"] || t("studio:chat.error_fallback")) })}`;
    }
  }

  async function studioChatSend(): Promise<void> {
    const text = (studioChatInput.value || "").trim();
    if (!text || studioChatStreaming.value) return;
    const tgt = activeTarget();
    if (!tgt) {
      toast(t("studio:toast.pick_target"), "error");
      return;
    }
    // Desktop tools act on the active target: align it with the Studio's one before sending.
    try {
      await studioMenu.setDesktopActiveTarget?.(tgt);
    } catch {
      /* active target unchanged */
    }
    studioChatMessages.value.push({ role: "user", content: text });
    const asst: ChatMessage = { role: "assistant", content: "", steps: [], streaming: true };
    studioChatMessages.value.push(asst);
    studioChatInput.value = "";
    studioChatStreaming.value = true;
    stickBottom = true;
    scrollDialog(true);

    const ac = new AbortController();
    inflight = ac;
    try {
      const prefix = typeof rec.composePrefix === "function" ? rec.composePrefix() || "" : "";
      const msgs = studioChatMessages.value
        .filter((m) => m.role === "user" || (m.content && m.content.trim()))
        .map((m) => ({ role: m.role, content: m.content }));
      const last = msgs[msgs.length - 1];
      if (prefix && last && last.role === "user")
        msgs[msgs.length - 1] = { role: "user", content: `${prefix}\n\n${last.content}` };
      const body = {
        messages: msgs,
        chat_id: dialogId,
        ephemeral: true,
        active_mcp_servers: [
          {
            type: "stdio",
            name: "Outils Locaux",
            command: "DEFAULT_LOCAL_PYTHON",
            filter_categories: ["desktop"],
          },
        ],
        model: currentModel(),
        connector_id: currentConnector(),
        thinking_mode: false,
      };
      const res = await fetchAuth("/api/chat-saved-stream3", {
        method: "POST",
        body: JSON.stringify(body),
        signal: ac.signal,
      });
      if (!res || !res.ok || !res.body) throw new Error("stream failed");
      const reader = res.body.getReader();
      const dec = new TextDecoder("utf-8");
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const lineText of lines) {
          if (!lineText.trim()) continue;
          let ev: Dict;
          try {
            ev = JSON.parse(lineText) as Dict;
          } catch {
            continue;
          }
          handleEvent(ev, asst);
        }
      }
    } catch (e) {
      // Flush the buffer before the interruption notice: otherwise tokens come out after it.
      flushTokens();
      if (!(e instanceof Error && e.name === "AbortError")) {
        asst.content += `${asst.content ? "\n" : ""}${t("studio:chat.interrupted")}`;
        toast(t("studio:toast.command_failed"), "error");
      }
    } finally {
      flushTokens();
      asst.streaming = false;
      studioChatStreaming.value = false;
      inflight = null;
    }
  }

  function studioChatStop(): void {
    const inProgress = studioChatStreaming.value || !!inflight;
    // Server cancel first: abort() only cuts the HTTP stream, the tool loop would keep driving the VM.
    try {
      void fetchAuth("/api/chat/cancel", {
        method: "POST",
        body: JSON.stringify({ chat_id: dialogId }),
      })?.catch(() => undefined);
    } catch {
      /* send without waiting */
    }
    if (inflight) {
      try {
        inflight.abort();
      } catch {
        /* already aborted */
      }
      inflight = null;
    }
    studioChatStreaming.value = false;
    if (inProgress) toast(t("studio:toast.stop_requested"));
  }

  /** Direct action (no LLM, deterministic, recordable). */
  async function posterAction(payload: Dict): Promise<Dict | null> {
    const tgt = activeTarget();
    if (!tgt) {
      toast(t("studio:toast.pick_target"), "error");
      return null;
    }
    if (studioChatStreaming.value) return null;
    const expect_sig = studioMenu.studioFrame?.value?.sig || "";
    try {
      const res = await fetchAuth("/api/desktop/act", {
        method: "POST",
        body: JSON.stringify({ target: tgt, expect_sig, ...payload }),
      });
      const data = await readJson(res, "action");
      if (res && res.status === 409 && data["error"] === "stale_frame") {
        if (data["image_url"]) {
          try {
            void studioMenu.applyFrame(data as FrameEvent);
          } catch {
            /* no scene */
          }
        }
        toast(t("studio:toast.screen_changed"), "error");
        return null;
      }
      if (!res || !res.ok || data["ok"] === false) {
        const reason = String(data["message"] || data["error"] || t("studio:toast.action_failed"));
        toast(reason, "error");
        return null;
      }
      if (data["image_url"]) {
        try {
          void studioMenu.applyFrame(data as FrameEvent);
        } catch {
          /* no scene */
        }
      }
      if (data["warning"] === "type_no_effect") {
        toast(t("studio:toast.type_no_effect"), "error");
      }
      return data;
    } catch {
      toast(t("studio:toast.action_failed"), "error");
      return null;
    }
  }
  const elementsBefore = (): UiElement[] => (studioMenu.studioElements?.value || []).slice();
  const nameOf = (el: UiElement): string => studioMenu.elementName?.(el) || el.label || "";
  function notifyDirectAction(info: DirectAction): void {
    if (!rec.onDirectAct) return;
    try {
      void rec.onDirectAct(info);
    } catch {
      /* the recorder must not break the action */
    }
  }

  async function actOnElement(el: UiElement | null | undefined, op?: string, extra?: Dict): Promise<void> {
    if (!el) return;
    const operation = op || "click";
    const more = extra || {};
    const before = elementsBefore();
    // We act at the displayed midpoint coordinates (stable and WYSIWYG), not via an element_id resolved from a per-worker cache.
    const c = el.center;
    const hasC = Array.isArray(c) && c.length >= 2;
    let payload: Dict;
    if (SEMANTIC_OPS.indexOf(operation) >= 0) {
      payload = { op: operation, auto_id: el.auto_id || "", name: nameOf(el), control_type: el.role || "" };
      if (hasC) {
        payload["x"] = c[0];
        payload["y"] = c[1];
      }
      if (more["text"] != null) payload["text"] = more["text"];
    } else if (el.auto_id && (operation === "click" || operation === "double_click")) {
      payload = { op: "invoke", auto_id: el.auto_id, name: nameOf(el), control_type: el.role || "" };
      if (hasC) {
        payload["x"] = c[0];
        payload["y"] = c[1];
      }
      if (operation === "double_click") payload["clicks"] = 2;
    } else if (hasC) {
      payload = { op: operation, x: c[0], y: c[1], ...more };
    } else {
      payload = { op: operation, element_id: el.id, ...more };
    }
    const data = await posterAction(payload);
    if (data) notifyDirectAction({ op: operation, element: el, args: more, result: data, before });
  }

  /** Launches an app on the target (reliable sync on the agent side) and, when recording, makes it a replayable "launch" step. */
  async function studioLaunch(app: string): Promise<void> {
    const appName = (app || "").trim();
    if (!appName) return;
    const tgt = activeTarget();
    if (!tgt) {
      toast(t("studio:toast.pick_target"), "error");
      return;
    }
    if (studioChatStreaming.value) return;
    const before = elementsBefore();
    try {
      const r = await fetchAuth("/api/desktop/launch", {
        method: "POST",
        body: JSON.stringify({ target: tgt, app: appName, timeout_ms: 30000 }),
      });
      const data = await readJson(r, "launch");
      if (!r || !r.ok || data["ok"] === false) {
        const reason = String(data["message"] || data["error"] || t("studio:toast.launch_failed"));
        toast(reason, "error");
        return;
      }
      if (data["image_url"]) {
        try {
          void studioMenu.applyFrame(data as FrameEvent);
        } catch {
          /* no scene */
        }
      }
      notifyDirectAction({ op: "launch", args: { app: appName }, result: data, before });
      const launched = data["found"] ? String(data["title"] || appName) : appName;
      toast(t("studio:toast.launched", { name: launched }));
    } catch {
      toast(t("studio:toast.launch_failed"), "error");
    }
  }
  async function actAtPoint(
    op: string,
    point: readonly number[] | null | undefined,
    args?: Dict,
  ): Promise<void> {
    if (!point) return;
    const before = elementsBefore();
    const data = await posterAction({ op, x: point[0], y: point[1], ...(args || {}) });
    if (data) notifyDirectAction({ op, point, args: args || {}, result: data, before });
  }

  const studioSel = ref<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  let selecting = false;
  const studioDrag = ref<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const studioDragFrom = ref<PointImage | null>(null);
  let dragging = false;
  const studioStageMode = ref("inspect");

  /** Screen → native VM pixels, through the SVG matrix: valid whatever the viewBox (zoom, pan). */
  function clientToImage(svg: Element, cx: number, cy: number): PointImage {
    const f = studioMenu.studioFrame?.value || { imgW: 0, imgH: 0 };
    const iw = f.imgW || 1;
    const ih = f.imgH || 1;
    let ix: number;
    let iy: number;
    const s = svg as SVGSVGElement;
    const ctm = s && s.getScreenCTM ? s.getScreenCTM() : null;
    if (ctm && s.createSVGPoint) {
      const pt = s.createSVGPoint();
      pt.x = cx;
      pt.y = cy;
      const p = pt.matrixTransform(ctm.inverse());
      ix = p.x;
      iy = p.y;
    } else {
      const r = svg.getBoundingClientRect();
      const scale = Math.min(r.width / iw, r.height / ih) || 1;
      const offX = (r.width - iw * scale) / 2;
      const offY = (r.height - ih * scale) / 2;
      ix = (cx - r.left - offX) / scale;
      iy = (cy - r.top - offY) / scale;
    }
    ix = Math.max(0, Math.min(iw, ix));
    iy = Math.max(0, Math.min(ih, iy));
    return [Math.round(ix), Math.round(iy)];
  }

  let panStart: { p: PointImage; moved: boolean } | null = null;

  function onStageWheel(e: WheelEvent): void {
    if (!studioMenu.zoomStudio) return;
    e.preventDefault();
    const svg = e.currentTarget as Element;
    studioMenu.measureStage(svg);
    const p = clientToImage(svg, e.clientX, e.clientY);
    studioMenu.zoomStudio(e.deltaY < 0 ? 1.25 : 1 / 1.25, p);
  }
  function panMaybeStart(e: MouseEvent): boolean {
    if (studioStageMode.value !== "inspect") return false;
    if (!studioMenu.studioZoom || studioMenu.studioZoom.value === "fit") return false;
    const svg = e.currentTarget as Element;
    studioMenu.measureStage(svg);
    panStart = { p: clientToImage(svg, e.clientX, e.clientY), moved: false };
    return true;
  }
  function panMaybeMove(e: MouseEvent): boolean {
    if (!panStart) return false;
    const p = clientToImage(e.currentTarget as Element, e.clientX, e.clientY);
    const dx = panStart.p[0] - p[0];
    const dy = panStart.p[1] - p[1];
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
      panStart.moved = true;
      studioMenu.panStudio(dx, dy);
    }
    return true;
  }
  /** True if it was a scene pan, not a click. */
  function panMaybeEnd(): boolean {
    const movedScene = !!(panStart && panStart.moved);
    panStart = null;
    return movedScene;
  }
  function selStart(e: MouseEvent): void {
    if (e.button !== 0) return;
    closeStudioCtx();
    const p = clientToImage(e.currentTarget as Element, e.clientX, e.clientY);
    if (!studioDragFrom.value && panMaybeStart(e)) return;
    if (studioDragFrom.value) {
      const src = studioDragFrom.value;
      cancelStudioDrag();
      runDrag(src, p);
      return;
    }
    if (studioStageMode.value === "drag") {
      dragging = true;
      studioDrag.value = { x1: p[0], y1: p[1], x2: p[0], y2: p[1] };
      return;
    }
    if (studioStageMode.value !== "select") return;
    selecting = true;
    studioSel.value = { x1: p[0], y1: p[1], x2: p[0], y2: p[1] };
  }
  function selMove(e: MouseEvent): void {
    if (panMaybeMove(e)) return;
    const p = clientToImage(e.currentTarget as Element, e.clientX, e.clientY);
    if (studioDragFrom.value || dragging) {
      const d = studioDrag.value || { x1: p[0], y1: p[1] };
      studioDrag.value = { x1: d.x1, y1: d.y1, x2: p[0], y2: p[1] };
      return;
    }
    if (!selecting) return;
    const s = studioSel.value || { x1: p[0], y1: p[1] };
    studioSel.value = { x1: s.x1, y1: s.y1, x2: p[0], y2: p[1] };
  }
  function selEnd(_e?: Event): void {
    if (panMaybeEnd()) return;
    if (dragging) {
      dragging = false;
      const d = studioDrag.value;
      studioDrag.value = null;
      if (d && (Math.abs(d.x2 - d.x1) >= 5 || Math.abs(d.y2 - d.y1) >= 5))
        runDrag([d.x1, d.y1], [d.x2, d.y2]);
      return;
    }
    selecting = false;
    const s = studioSel.value;
    if (s && Math.abs(s.x2 - s.x1) < 5 && Math.abs(s.y2 - s.y1) < 5) studioSel.value = null;
  }
  function regionSelection(): number[] | null {
    const s = studioSel.value;
    if (!s) return null;
    return [Math.min(s.x1, s.x2), Math.min(s.y1, s.y2), Math.max(s.x1, s.x2), Math.max(s.y1, s.y2)];
  }
  /** Deepest element under the point (same rule as the scene). */
  function elementAtPoint(point: readonly number[]): UiElement | null {
    if (studioMenu.studioHitTest) return studioMenu.studioHitTest(point);
    const els = studioMenu.studioElements?.value || [];
    let best: UiElement | null = null;
    let bestArea = Infinity;
    for (const el of els) {
      const b = el.box;
      if (!b || b.length < 4) continue;
      const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = b;
      if ((point[0] ?? 0) >= x1 && (point[0] ?? 0) <= x2 && (point[1] ?? 0) >= y1 && (point[1] ?? 0) <= y2) {
        const a = (x2 - x1) * (y2 - y1);
        if (a < bestArea) {
          best = el;
          bestArea = a;
        }
      }
    }
    return best;
  }

  const studioCtxMenu = ref<StudioContextMenuState | null>(null);
  const studioCtxSub = ref("");
  function ctxSubLeft(): boolean {
    const vw = (typeof window !== "undefined" && window.innerWidth) || 1920;
    return !!(studioCtxMenu.value && studioCtxMenu.value.x > vw * 0.55);
  }
  function ctxSubUp(): boolean {
    const vh = (typeof window !== "undefined" && window.innerHeight) || 1080;
    return !!(studioCtxMenu.value && studioCtxMenu.value.y > vh * 0.5);
  }
  function ctxSubPos(): string {
    return (
      (ctxSubLeft() ? "menu-ancre-droite right-full mr-1 " : "menu-ancre-gauche left-full ml-1 ") +
      (ctxSubUp() ? "bottom-0" : "top-0")
    );
  }

  const studioTextModal = ref<{ title: string; value: string; placeholder: string } | null>(null);
  const textModalInput = ref<HTMLTextAreaElement | null>(null);
  let resolveText: ((v: string | null) => void) | null = null;
  /** Clean input (replaces window.prompt): multi-line textarea, Ctrl or Cmd + Enter validates; null if cancelled. */
  function askText(title?: string, initial?: string, placeholder?: string): Promise<string | null> {
    return new Promise((resolve) => {
      resolveText = resolve;
      studioTextModal.value = {
        title: title || t("studio:chat.modal_default_title"),
        value: initial || "",
        placeholder: placeholder || "",
      };
      void nextTick(() => {
        try {
          textModalInput.value?.focus();
        } catch {
          /* no field */
        }
      });
    });
  }
  // No `_` prefix: Vue reserves setup keys starting with `_` or `$` and does not expose them to the template.
  function textModalOk(): void {
    const v = studioTextModal.value ? String(studioTextModal.value.value || "") : "";
    studioTextModal.value = null;
    if (resolveText) {
      const r = resolveText;
      resolveText = null;
      r(v);
    }
  }
  function textModalCancel(): void {
    studioTextModal.value = null;
    if (resolveText) {
      const r = resolveText;
      resolveText = null;
      r(null);
    }
  }
  /** Keeps the menu in the window: near an edge it is clamped rather than leaving the screen. */
  function placeMenu(clientX: number, clientY: number): { x: number; y: number } {
    const MARGIN = 8;
    const MENU_L = 210;
    const MENU_H = 260;
    const vw = (typeof window !== "undefined" && window.innerWidth) || 1920;
    const vh = (typeof window !== "undefined" && window.innerHeight) || 1080;
    let x = clientX;
    let y = clientY;
    if (x + MENU_L + MARGIN > vw) x = Math.max(MARGIN, vw - MENU_L - MARGIN);
    if (y + MENU_H + MARGIN > vh) y = Math.max(MARGIN, vh - MENU_H - MARGIN);
    return { x, y };
  }
  function defaultSubmenu(): void {
    studioCtxSub.value = studioTab.value === "script" ? "script" : "";
  }
  /** `el`: the box actually clicked (Inspect mode); without `el`, the deepest element under the point. */
  function openStudioCtx(e: MouseEvent, el?: UiElement | null): void {
    const pos = placeMenu(e.clientX, e.clientY);
    const reg = studioStageMode.value === "select" ? regionSelection() : null;
    if (reg) {
      const midpoint = [
        Math.round(((reg[0] ?? 0) + (reg[2] ?? 0)) / 2),
        Math.round(((reg[1] ?? 0) + (reg[3] ?? 0)) / 2),
      ];
      studioCtxMenu.value = { x: pos.x, y: pos.y, point: midpoint, el: null };
      return;
    }
    const cur = e.currentTarget as (Element & { ownerSVGElement?: Element | null }) | null;
    const svg = (cur && cur.ownerSVGElement) || (cur as Element);
    const point = clientToImage(svg, e.clientX, e.clientY);
    studioCtxMenu.value = { x: pos.x, y: pos.y, point, el: el || elementAtPoint(point) };
    defaultSubmenu();
  }
  function closeStudioCtx(): void {
    studioCtxMenu.value = null;
    studioCtxSub.value = "";
  }

  /** Left click on a box (inspect mode): picks the element (tree and highlight in sync) and opens the actions menu. */
  function onBoxClick(el: UiElement, e: MouseEvent): void {
    if (studioStageMode.value !== "inspect") return;
    if (el && studioMenu.selectStudioElement) {
      try {
        studioMenu.selectStudioElement(el.id as string | number, true);
      } catch {
        /* no tree */
      }
    }
    openStudioCtx(e, el);
  }

  function takeMenu(): StudioContextMenuState | null {
    const m = studioCtxMenu.value;
    closeStudioCtx();
    return m;
  }
  const pointOf = (m: StudioContextMenuState): readonly number[] | null =>
    m.point || (m.el && m.el.center) || null;

  async function ctxAct(op: string): Promise<void> {
    const m = takeMenu();
    if (!m) return;
    if (m.el) await actOnElement(m.el, op);
    else await actAtPoint(op, m.point);
  }
  /** Action without coordinates on the agent side (typing on the focus): posted, then notified to the recorder. */
  async function actionWithoutPoint(op: string, args: Dict): Promise<void> {
    const before = elementsBefore();
    const data = await posterAction({ op, ...args });
    if (data) notifyDirectAction({ op, args, result: data, before });
  }
  /** First clicks the menu's target (focus), then runs the operation. */
  async function clickThen(
    m: StudioContextMenuState,
    pt: readonly number[] | null,
    op: string,
    args: Dict,
  ): Promise<void> {
    if (m.el) await actOnElement(m.el, "click");
    else if (pt) await actAtPoint("click", pt);
    if (pt) await actAtPoint(op, pt, args);
    else await actionWithoutPoint(op, args);
  }
  async function ctxType(): Promise<void> {
    const m = takeMenu();
    if (!m) return;
    const text = await askText(t("studio:chat.type_title"), "", t("studio:chat.type_placeholder"));
    if (!text) return;
    await clickThen(m, pointOf(m), "type", { text });
  }
  async function ctxRead(): Promise<void> {
    const m = takeMenu();
    if (!m) return;
    const region = regionSelection() || (m.el && m.el.box) || null;
    const tgt = activeTarget();
    if (!tgt) {
      toast(t("studio:toast.pick_target"), "error");
      return;
    }
    try {
      const res = await fetchAuth("/api/desktop/read", {
        method: "POST",
        body: JSON.stringify({ target: tgt, region }),
      });
      const data = await readJson(res, "read");
      if (res && res.ok && data["ok"] !== false && studioMenu.setStudioText) {
        studioMenu.setStudioText(
          String(data["text"] || t("studio:chat.no_text")),
          String(data["region"] || t("studio:chat.region_default")),
        );
        studioMenu.openStudioTreeDock?.();
      } else {
        const reason = String(data["message"] || data["error"] || t("studio:toast.read_failed"));
        toast(reason, "error");
      }
    } catch {
      toast(t("studio:toast.read_failed"), "error");
    }
  }
  function ctxAsk(): void {
    const m = takeMenu();
    if (!m) return;
    const reg = regionSelection();
    const ref = reg
      ? `[zone ${reg.join(",")}] `
      : m.point
        ? `[point ${m.point.join(",")}] `
        : m.el
          ? `[${m.el.label || String(m.el.id)}] `
          : "";
    studioChatInput.value = ref + (studioChatInput.value || "");
    studioTab.value = "assistant";
  }

  /** Right click on a tree node: same menu as on the scene, the point being the element's midpoint. */
  function openNodeCtx(e: MouseEvent, el: UiElement | null | undefined): void {
    if (!el) return;
    if (studioMenu.selectStudioElement) {
      try {
        studioMenu.selectStudioElement(el.id as string | number, true);
      } catch {
        /* no tree */
      }
    }
    const c = Array.isArray(el.center) ? el.center : null;
    const pos = placeMenu(e.clientX, e.clientY);
    studioCtxMenu.value = { x: pos.x, y: pos.y, point: c, el };
    defaultSubmenu();
  }

  function runDrag(start: readonly number[] | null, end: readonly number[] | null): void {
    if (!start || !end) return;
    void actAtPoint("drag", start, { x2: end[0], y2: end[1] });
  }
  function onDragKey(e: KeyboardEvent): void {
    if (e.key === "Escape") cancelStudioDrag();
  }
  function cancelStudioDrag(): void {
    studioDragFrom.value = null;
    studioDrag.value = null;
    dragging = false;
    try {
      window.removeEventListener("keydown", onDragKey);
    } catch {
      /* no window */
    }
  }
  function ctxDragFrom(): void {
    const m = takeMenu();
    if (!m) return;
    const src = pointOf(m);
    if (!src) {
      toast(t("studio:toast.no_start_point"), "error");
      return;
    }
    studioDragFrom.value = [src[0] ?? 0, src[1] ?? 0];
    studioDrag.value = { x1: src[0] ?? 0, y1: src[1] ?? 0, x2: src[0] ?? 0, y2: src[1] ?? 0 };
    try {
      window.addEventListener("keydown", onDragKey);
    } catch {
      /* no window */
    }
  }

  async function ctxScroll(dir: string): Promise<void> {
    const m = takeMenu();
    if (!m) return;
    const pt = pointOf(m);
    if (!pt) {
      toast(t("studio:toast.no_aimed_point"), "error");
      return;
    }
    await actAtPoint("scroll", pt, { dy: dir === "up" ? 3 : -3 });
  }

  async function ctxKeyPreset(keys: string): Promise<void> {
    const m = takeMenu();
    if (!m || !keys) return;
    await clickThen(m, pointOf(m), "key", { keys });
  }
  async function ctxSemantic(op: string): Promise<void> {
    const m = takeMenu();
    if (!m || !m.el) {
      toast(t("studio:toast.needs_element"), "error");
      return;
    }
    await actOnElement(m.el, op);
  }
  async function ctxSetValue(): Promise<void> {
    const m = takeMenu();
    if (!m || !m.el) {
      toast(t("studio:toast.select_field"), "error");
      return;
    }
    const val = await askText(
      t("studio:chat.set_value_title"),
      String(m.el["value"] || ""),
      t("studio:chat.set_value_placeholder"),
    );
    if (val == null) return;
    await actOnElement(m.el, "set_value", { text: val });
  }
  async function ctxPaste(): Promise<void> {
    const m = takeMenu();
    if (!m) return;
    const text = await askText(t("studio:chat.paste_title"), "", t("studio:chat.paste_placeholder"));
    if (!text) return;
    await clickThen(m, pointOf(m), "paste", { text });
  }
  async function ctxCopy(): Promise<void> {
    const m = takeMenu();
    if (!m) return;
    await clickThen(m, pointOf(m), "copy", {});
  }
  async function ctxMove(): Promise<void> {
    const m = takeMenu();
    if (!m) return;
    const pt = pointOf(m);
    if (!pt) {
      toast(t("studio:toast.no_aimed_point"), "error");
      return;
    }
    await actAtPoint("move", pt);
  }

  return {
    studioTab,
    studioChatMessages,
    studioChatInput,
    studioChatStreaming,
    studioChatScrollEl,
    onStudioChatScroll,
    studioChatSend,
    studioChatStop,
    actOnElement,
    studioLaunch,
    registerStudioRecorder,
    askStudioText: askText,
    studioSel,
    studioStageMode,
    selStart,
    selMove,
    selEnd,
    onBoxClick,
    onStageWheel,
    studioCtxMenu,
    studioCtxSub,
    ctxSubLeft,
    ctxSubUp,
    ctxSubPos,
    openStudioCtx,
    closeStudioCtx,
    openNodeCtx,
    ctxAct,
    ctxType,
    ctxRead,
    ctxAsk,
    ctxScroll,
    KEY_PRESETS: KEY_SHORTCUTS,
    ctxKeyPreset,
    ctxSemantic,
    ctxSetValue,
    ctxPaste,
    ctxCopy,
    ctxMove,
    studioTextModal,
    textModalInput,
    textModalOk,
    textModalCancel,
    studioDrag,
    studioDragFrom,
    ctxDragFrom,
    cancelStudioDrag,
  };
}

export type StudioChatSurface = ReturnType<typeof createStudioChat>;

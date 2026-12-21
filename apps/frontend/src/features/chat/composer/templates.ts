// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/composer/templates.ts — prompt templates in the chat: list of the account, fill window with its preview, insertion at the composer cursor. */
import type * as Vue from "vue";
import type { Ref } from "vue";
import { z } from "zod";

import type { HttpClient } from "../../../platform/http/client";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";
import { fieldLabel } from "../../templates/labels";
import { fillTemplate, readTemplate, separateLists, systemName, systemValues } from "../../templates/syntax";
import type { SystemValues, TemplateField, TemplatePiece, TemplateReading } from "../../templates/syntax";

import { serverList } from "./server-list.ts";

export interface Template {
  name: string;
  title?: string;
  content: string;
  [key: string]: unknown;
}

export type TemplatesVueApi = Pick<typeof Vue, "reactive" | "nextTick">;

interface TemplatesRefs {
  inputRef: Ref<HTMLTextAreaElement | null>;
  inputMessage: Ref<string>;
}

interface CtxTemplates {
  readonly http: HttpClient;
  showToast(message: string, type?: string): void;
  readonly userName?: string;
  readonly autoResize?: (() => void) | undefined;
  openSettingsTab?: (tab: string) => unknown;
}

interface TemplateFillState {
  open: boolean;
  /** Opened by the template form: shows the window, inserts nothing. */
  trial: boolean;
  template: Template | null;
  fields: TemplateField[];
  values: Record<string, string>;
  error: string;
}

export interface CommandResult {
  ok: boolean;
  msg?: string;
  info?: boolean;
  silent?: boolean;
}

export interface ChatTemplates {
  /** `null` before the first read. */
  templatesAll: Ref<Template[] | null>;
  loadTemplates(force?: boolean): Promise<Template[]>;
  openTemplate(tpl: Template | null | undefined, trial?: boolean): Promise<boolean>;
  newTemplate(): void;
  runTemplateByName(name: string): Promise<CommandResult>;
  templateFill: TemplateFillState;
  /** Final text in pieces, with the values typed so far. */
  filledTemplate(): TemplatePiece[];
  submitTemplateFill(): void;
  cancelTemplateFill(): void;
  templateFillKeydown(e: KeyboardEvent, field: TemplateField): void;
}

const EMPTY_FILL = (): TemplateFillState => ({
  open: false,
  trial: false,
  template: null,
  fields: [],
  values: {},
  error: "",
});
/** Field shown when the browser does not give the clipboard. */
const CLIPBOARD_FIELD = systemName("clipboard", "fr");

interface WindowLike {
  navigator?: { clipboard?: { readText?: () => Promise<string> } };
}

/** Same contract as the former `setupChatTemplates(vue, refs, ctx)` in chat/_templates.js. */
export function createTemplates(vue: TemplatesVueApi, refs: TemplatesRefs, ctx: CtxTemplates): ChatTemplates {
  const { reactive, nextTick } = vue;
  const { inputRef, inputMessage } = refs;
  const win = globalThis as WindowLike;
  const { items: templatesAll, load: loadTemplates } = serverList<Template>(
    "templates:changed",
    async () => {
      const res = await ctx.http.request("/api/prompt-templates", {}, { schema: z.unknown() });
      if (res.type !== "ok") return null;
      const body = res.value;
      const items = body && typeof body === "object" ? (body as { items?: unknown }).items : null;
      return Array.isArray(items) ? (items as Template[]) : [];
    },
    () => ctx.showToast(t("chat:composer.templates.load_failed"), "error"),
    ctx.http.session,
  );

  const templateFill = reactive<TemplateFillState>(EMPTY_FILL()) as TemplateFillState;
  // Template being filled in: how it reads, and the automatic values taken when it was opened.
  let reading: TemplateReading = readTemplate("");
  let system: SystemValues | undefined;

  function insert(text: string): void {
    const el = inputRef.value;
    const cur = inputMessage.value || "";
    let start = cur.length;
    let end = cur.length;
    if (el && typeof el.selectionStart === "number") {
      start = el.selectionStart;
      end = el.selectionEnd;
    }
    inputMessage.value = cur.slice(0, start) + text + cur.slice(end);
    const pos = start + text.length;
    void nextTick(() => {
      if (inputRef.value) {
        inputRef.value.focus();
        try {
          inputRef.value.setSelectionRange(pos, pos);
        } catch (err) {
          log.debug("[chat] selection range unsupported", err);
        }
      }
      ctx.autoResize?.();
    });
  }

  async function readClipboard(): Promise<string | null> {
    try {
      const read = win.navigator?.clipboard?.readText;
      if (read) return await read.call(win.navigator?.clipboard);
    } catch (err) {
      log.debug("[chat] clipboard read refused", err);
    }
    return null;
  }

  function filledTemplate(): TemplatePiece[] {
    const { template, values } = templateFill;
    if (!template || !system) return [];
    const clipboard = values[CLIPBOARD_FIELD] ?? system.clipboard;
    return fillTemplate(template.content, reading, values, { ...system, clipboard });
  }

  async function openTemplate(tpl: Template | null | undefined, trial = false): Promise<boolean> {
    if (!tpl?.content) return false;
    // The "/" menu moves the cursor on the next tick: insertion waits.
    await nextTick();
    const template = { ...tpl, content: separateLists(tpl.content) };
    const read = readTemplate(template.content);
    const fields = read.fields.slice();
    const clipboard = read.system.includes("clipboard") ? await readClipboard() : "";
    if (clipboard === null)
      fields.unshift({
        name: CLIPBOARD_FIELD,
        type: "textarea",
        placeholder: t("chat:composer.templates.paste_here"),
        default: "",
        required: false,
        options: [],
      });
    reading = read;
    system = systemValues({ userName: ctx.userName ?? "", clipboard: clipboard ?? "" });
    const start = (f: TemplateField): string => f.default || (f.type === "select" && f.options[0]) || "";
    const values = Object.fromEntries(fields.map((f) => [f.name, start(f)]));
    const open = trial || fields.length > 0;
    Object.assign(templateFill, { open, trial, template, fields, values, error: "" });
    if (!open) submitTemplateFill();
    return true;
  }

  function cancelTemplateFill(): void {
    const { open, trial } = templateFill;
    Object.assign(templateFill, EMPTY_FILL());
    if (open && !trial) void nextTick(() => inputRef.value?.focus());
  }

  function submitTemplateFill(): void {
    if (!templateFill.template) return;
    if (templateFill.trial) return cancelTemplateFill();
    const missing = templateFill.fields.filter((f) => f.required && !templateFill.values[f.name]?.trim());
    if (missing.length) {
      templateFill.error = t("chat:composer.templates.fill_required", {
        names: missing.map((f) => fieldLabel(f.name)).join(", "),
      });
      return;
    }
    const text = filledTemplate()
      .map((piece) => piece.text)
      .join("");
    cancelTemplateFill();
    insert(text);
  }

  function templateFillKeydown(e: KeyboardEvent, field: TemplateField): void {
    if (e.key !== "Enter" || e.isComposing) return;
    if (field.type === "textarea" && !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    submitTemplateFill();
  }

  function newTemplate(): void {
    ctx.openSettingsTab?.("prompts:templates");
  }

  async function runTemplateByName(name: string): Promise<CommandResult> {
    const key = String(name || "")
      .trim()
      .replace(/^\//, "")
      .toLowerCase();
    if (key === "+") {
      newTemplate();
      return { ok: true, silent: true };
    }
    const list = await loadTemplates();
    if (!key)
      return list.length
        ? { ok: false, msg: t("chat:composer.templates.specify") }
        : { ok: true, info: true, msg: t("chat:composer.templates.none") };
    const tpl = list.find((item) => String(item.name).toLowerCase() === key);
    if (!tpl) return { ok: false, msg: t("chat:composer.templates.unknown", { name: key }) };
    await openTemplate(tpl);
    return { ok: true, silent: true };
  }

  return {
    templatesAll,
    loadTemplates,
    openTemplate,
    newTemplate,
    runTemplateByName,
    templateFill,
    filledTemplate,
    submitTemplateFill,
    cancelTemplateFill,
    templateFillKeydown,
  };
}

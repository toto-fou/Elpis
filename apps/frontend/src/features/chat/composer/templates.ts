// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/composer/templates.ts — prompt templates: parsing and rendering of variables ({{name | type:…}}, system variables), cache, fill window, insertion at the composer cursor. */
import type * as Vue from "vue";
import type { Ref } from "vue";
import { z } from "zod";

import { formatDate } from "../../../platform/format";
import type { HttpClient } from "../../../platform/http/client";
import { t } from "../../../platform/i18n";

import { serverList } from "./server-list.ts";
import { log } from "../../../platform/log";

interface VariableTemplate {
  name: string;
  type: string;
  placeholder: string;
  default: string;
  required: boolean;
  options: string[];
  _system?: boolean;
}

export interface TemplateAnalysis {
  vars: VariableTemplate[];
  system: string[];
}

export interface Template {
  name: string;
  title?: string;
  content: string;
  [key: string]: unknown;
}

type SystemValues = Record<string, string>;

// A name: letters (accents included), digits, "_" and "-".
const TOKEN_RE = /\{\{\s*([\p{L}\p{N}_-]+)\s*(?:\|\s*([^{}]*?))?\s*\}\}/gu;
const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const TYPES = new Set(["text", "textarea", "select"]);

// Keep: these are the variable names users type in prompts (French data), and the keys of systemValues.
const SYSTEM: Readonly<Record<string, string>> = {
  date: "date",
  current_date: "date",
  heure: "heure",
  current_time: "heure",
  date_heure: "date_heure",
  current_datetime: "date_heure",
  jour: "jour",
  current_weekday: "jour",
  utilisateur: "utilisateur",
  user_name: "utilisateur",
  current_user: "utilisateur",
  presse_papier: "presse_papier",
  clipboard: "presse_papier",
  iso_datetime: "iso_datetime",
};

const SYSTEM_NAMES = Object.keys(SYSTEM);

function systemKey(name: unknown): string | null {
  return SYSTEM[String(name || "").toLowerCase()] || null;
}

/** Splits "a:b='x:y':c=[1,2]" on `sep`, outside quotes and brackets. */
function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let current = "";
  let q: string | null = null;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charAt(i);
    if (q) {
      current += c;
      if (c === q && s[i - 1] !== "\\") q = null;
      continue;
    }
    if (c === '"' || c === "'") {
      q = c;
      current += c;
      continue;
    }
    if (c === "[") depth++;
    if (c === "]") depth = Math.max(0, depth - 1);
    if (c === sep && depth === 0) {
      out.push(current);
      current = "";
      continue;
    }
    current += c;
  }
  out.push(current);
  return out.map((x) => x.trim()).filter((x) => x);
}

function parseValue(raw: unknown): string | string[] {
  const v = String(raw == null ? "" : raw).trim();
  if ((v[0] === '"' && v[v.length - 1] === '"') || (v[0] === "'" && v[v.length - 1] === "'"))
    return v.slice(1, -1);
  if (v[0] === "[") {
    try {
      const arr: unknown = JSON.parse(v);
      if (Array.isArray(arr)) return arr.map(String);
    } catch (err) {
      log.debug("[chat] template list is not JSON", err);
    }
    return v
      .slice(1, v.endsWith("]") ? -1 : undefined)
      .split(",")
      .map((x) => x.trim().replace(/^["']|["']$/g, ""))
      .filter((x) => x);
  }
  return v;
}

function definition(def: string | undefined): VariableTemplate {
  const spec: VariableTemplate = {
    name: "",
    type: "text",
    placeholder: "",
    default: "",
    required: false,
    options: [],
  };
  if (!def) return spec;
  const parts = splitTop(def, ":");
  const first = parts[0];
  if (first === undefined) return spec;
  const m = first.match(/^type\s*=\s*(.+)$/);
  let type = String(m ? parseValue(m[1]) : first).toLowerCase();
  let rest = parts.slice(1);
  if (!TYPES.has(type)) {
    if (first.indexOf("=") > 0 || first === "required") rest = parts;
    type = "text";
  }
  spec.type = type;
  for (const p of rest) {
    const i = p.indexOf("=");
    if (i < 0) {
      if (p.toLowerCase() === "required") spec.required = true;
      continue;
    }
    const k = p.slice(0, i).trim().toLowerCase();
    const v = parseValue(p.slice(i + 1));
    if (k === "placeholder") spec.placeholder = String(v);
    else if (k === "default" || k === "value") spec.default = String(v);
    else if (k === "options")
      spec.options = Array.isArray(v)
        ? v
        : String(v)
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean);
    else if (k === "required") spec.required = String(v) !== "false";
  }
  if (spec.type === "select" && !spec.options.length) spec.type = "text";
  return spec;
}

/** Variables of a content, in order of first appearance; a typed definition further on completes a bare mention. */
export function parse(content: unknown): TemplateAnalysis {
  const vars: VariableTemplate[] = [];
  const bare = new Set<number>();
  const seen = new Map<string, number>();
  const system: string[] = [];
  const s = String(content == null ? "" : content);
  for (const m of s.matchAll(TOKEN_RE)) {
    const name = m[1] ?? "";
    const sk = systemKey(name);
    if (sk) {
      if (!system.includes(sk)) system.push(sk);
      continue;
    }
    const key = name.toLowerCase();
    const known = seen.get(key);
    if (known !== undefined) {
      if (m[2] && bare.has(known)) {
        vars[known] = { ...definition(m[2]), name: vars[known]?.name ?? name };
        bare.delete(known);
      }
      continue;
    }
    vars.push({ ...definition(m[2]), name });
    if (!m[2]) bare.add(vars.length - 1);
    seen.set(key, vars.length - 1);
  }
  return { vars, system };
}

/** Replaces each {{…}}: system → `sys[key]`, otherwise `values[name]` (case ignored); without value → empty. */
export function render(
  content: unknown,
  values?: Record<string, unknown>,
  sys?: Record<string, unknown>,
): string {
  const vals = new Map<string, unknown>();
  for (const [k, v] of Object.entries(values || {})) vals.set(k.toLowerCase(), v);
  return String(content == null ? "" : content).replace(TOKEN_RE, (_all, name: string) => {
    const sk = systemKey(name);
    if (sk) return sys && sys[sk] != null ? String(sys[sk]) : "";
    const v = vals.get(String(name).toLowerCase());
    return v == null ? "" : String(v);
  });
}

/** System values at insertion time (local time, French keys kept as data). */
export function systemValues(
  opts: { now?: Date; userName?: string; clipboard?: string | null } = {},
): SystemValues {
  const now = opts.now instanceof Date ? opts.now : new Date();
  const pad = (n: number): string => (n < 10 ? "0" : "") + n;
  const date = now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate());
  const time = pad(now.getHours()) + ":" + pad(now.getMinutes());
  let weekday = "";
  try {
    weekday = formatDate(now, { weekday: "long" });
  } catch (err) {
    log.debug("[chat] weekday locale unavailable", err);
  }
  return {
    date,
    heure: time,
    date_heure: date + " " + time,
    jour: weekday,
    iso_datetime: now.toISOString(),
    utilisateur: String(opts.userName || ""),
    presse_papier: opts.clipboard == null ? "" : String(opts.clipboard),
  };
}

export function validName(name: unknown): boolean {
  return NAME_RE.test(String(name || ""));
}

/** The pure API published under `window.elpisTemplates` (settings, tests). */
export const elpisTemplates = Object.freeze({
  parse,
  render,
  systemValues,
  systemKey,
  validName,
  SYSTEM_NAMES,
});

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
  template: Template | null;
  fields: VariableTemplate[];
  values: Record<string, string>;
  error: string;
  sys: SystemValues;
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
  openTemplate(tpl: Template | null | undefined): Promise<boolean>;
  runTemplateByName(name: string): Promise<CommandResult>;
  templateFill: TemplateFillState;
  submitTemplateFill(): void;
  cancelTemplateFill(): void;
  templateFillKeydown(e: KeyboardEvent, field?: VariableTemplate): void;
  templateVarsLabel(tpl: Template | null | undefined): string;
}

const EMPTY_FILL = (): TemplateFillState => ({
  open: false,
  template: null,
  fields: [],
  values: {},
  error: "",
  sys: {},
});

interface WindowLike {
  document?: { querySelector(sel: string): { focus(): void } | null };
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

  async function openTemplate(tpl: Template | null | undefined): Promise<boolean> {
    if (!tpl || !tpl.content) return false;
    // The "/" menu moves the cursor on the next tick: insertion waits.
    await nextTick();
    const info = parse(tpl.content);
    let clip: string | null = null;
    const fields = info.vars.slice();
    if (info.system.includes("presse_papier")) {
      clip = await readClipboard();
      if (clip == null)
        fields.unshift({
          name: "presse_papier",
          type: "textarea",
          placeholder: t("chat:composer.templates.paste_here"),
          default: "",
          required: false,
          options: [],
          _system: true,
        });
    }
    const sys = systemValues({ userName: ctx.userName || "", clipboard: clip });
    if (!fields.length) {
      insert(render(tpl.content, {}, sys));
      return true;
    }
    const values: Record<string, string> = {};
    for (const f of fields) values[f.name] = f.default || (f.type === "select" ? f.options[0] || "" : "");
    Object.assign(templateFill, { open: true, template: tpl, fields, values, error: "", sys });
    void nextTick(() => win.document?.querySelector("[data-template-fill] [data-template-field]")?.focus());
    return true;
  }

  function cancelTemplateFill(): void {
    Object.assign(templateFill, EMPTY_FILL());
    void nextTick(() => inputRef.value?.focus());
  }

  function submitTemplateFill(): void {
    if (!templateFill.open || !templateFill.template) return;
    const missing = templateFill.fields.filter(
      (f) => f.required && !String(templateFill.values[f.name] || "").trim(),
    );
    if (missing.length) {
      templateFill.error = t("chat:composer.templates.fill_required", {
        names: missing.map((f) => f.name).join(", "),
      });
      return;
    }
    const sys = { ...templateFill.sys };
    if (Object.hasOwn(templateFill.values, "presse_papier") && templateFill.fields.some((f) => f._system))
      sys.presse_papier = templateFill.values.presse_papier ?? "";
    const text = render(templateFill.template.content, templateFill.values, sys);
    cancelTemplateFill();
    insert(text);
  }

  function templateFillKeydown(e: KeyboardEvent, field?: VariableTemplate): void {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancelTemplateFill();
      return;
    }
    if (e.key !== "Enter" || e.isComposing) return;
    if (field && field.type === "textarea" && !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    submitTemplateFill();
  }

  async function runTemplateByName(name: string): Promise<CommandResult> {
    const key = String(name || "")
      .trim()
      .replace(/^\//, "")
      .toLowerCase();
    if (key === "+") {
      ctx.openSettingsTab?.("prompts:templates");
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

  function templateVarsLabel(tpl: Template | null | undefined): string {
    return tpl
      ? parse(tpl.content)
          .vars.map((v) => v.name)
          .join(", ")
      : "";
  }

  return {
    templatesAll,
    loadTemplates,
    openTemplate,
    runTemplateByName,
    templateFill,
    submitTemplateFill,
    cancelTemplateFill,
    templateFillKeydown,
    templateVarsLabel,
  };
}

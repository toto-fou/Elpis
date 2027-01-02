// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/skins.ts — console › Appearance › Skins: those offered to the accounts, the one everybody gets, import, export and the editor of a skin (`/api/admin/skins*`). */
import {
  schemaDetailSkin,
  schemaReponseSkinEcrit,
  schemaReponseSkinSupprime,
  schemaReponseSkinsConsole,
} from "@elpis/contracts";
import type { DetailSkin, SkinConsole } from "@elpis/contracts";
import type { z } from "zod";
import { computed, ref, shallowRef } from "vue";
import type { Ref } from "vue";

import type { HttpClient } from "../../platform/http/client";
import { failureMessage } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";
import { withStylesheets } from "../settings/skin";
import { safelyOrWarn, log } from "../../platform/log";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import type { PageDialogs } from "../../utils/dialogs";
import { declareDraft } from "./drafts";
import { pageReader } from "./load-tracking";

interface SkinToken {
  k: string;
  l: TextKey;
  color?: boolean;
}

export const SKIN_TOKENS: readonly SkinToken[] = [
  { k: "--accent", l: "admin:appearance.tokens.accent" },
  { k: "--accent-fg", l: "admin:appearance.tokens.on_accent" },
  { k: "--app-bg", l: "admin:appearance.tokens.background" },
  { k: "--surface", l: "admin:appearance.tokens.surface" },
  { k: "--surface-2", l: "admin:appearance.tokens.surface_2" },
  { k: "--text-900", l: "admin:appearance.tokens.text" },
  { k: "--text-700", l: "admin:appearance.tokens.text_2" },
  { k: "--text-500", l: "admin:appearance.tokens.subtle" },
  { k: "--border", l: "admin:appearance.tokens.border" },
  { k: "--rail-bg", l: "admin:appearance.tokens.rail" },
  { k: "--rail-text", l: "admin:appearance.tokens.rail_text" },
  { k: "--rail-active-bg", l: "admin:appearance.tokens.rail_active" },
  { k: "--ok", l: "admin:appearance.tokens.success" },
  { k: "--warn", l: "admin:appearance.tokens.warning" },
  { k: "--danger-text", l: "admin:appearance.tokens.error" },
  { k: "--prose-link", l: "admin:appearance.tokens.link" },
  { k: "--radius", l: "admin:appearance.tokens.radius", color: false },
  { k: "--cl-ink", l: "admin:appearance.tokens.ink" },
  { k: "--cl-clay", l: "admin:appearance.tokens.clay" },
  { k: "--cl-muted", l: "admin:appearance.tokens.muted" },
];
const MAIN_TOKENS = new Set(SKIN_TOKENS.map((token) => token.k));
const DERIVED = new Set(["--radius-sm", "--radius-md", "--radius-lg", "--radius-xl"]);
type Tokens = Record<string, string>;
type Modes = "light" | "dark";

/** Same restrictions as the server (`check_token_value`). */
export function tokenValueOk(v: unknown): boolean {
  return (
    typeof v === "string" &&
    !!v.trim() &&
    v.length <= 200 &&
    !/[;{}<>\\]/.test(v) &&
    !/url\(|@|expression|\/\*|\*\/|image-set|image\(|src\(|javascript:|element\(|cross-fade/i.test(v)
  );
}

interface SkinEditor {
  mode: "create" | "edit";
  id: string;
  label: string;
  description: string;
  base: string;
  darkBase: boolean;
  swatch: string[];
  tokens: Record<Modes, Tokens>;
  extra: Record<Modes, Tokens>;
  css: string;
  editeurCss: string;
  brand: string;
  view: Modes;
  error: string;
  saving: boolean;
  version?: string;
  author?: string;
  license?: string;
}

interface CtxSkinsAdmin extends PageDialogs {
  reloadAppSkins?(): unknown;
}

type Answer = Pick<z.infer<typeof schemaReponseSkinsConsole>, "skins" | "default" | "enforced">;
/** What can be chosen of the skins, as the server takes it: only what is given changes. */
interface Choices {
  enabled?: Record<string, boolean>;
  default?: string;
  enforced?: boolean;
}

/** Text of a failed call: the server's detail for a refusal, `unconfirmed` for a write of unknown outcome; `null` once the session guard has spoken. */
function failureText(r: ApiResult<unknown>, fallback: string, unconfirmed?: string): string | null {
  return failureMessage(r, fallback, { detail: true, network: t("admin:fields.network_error"), unconfirmed });
}

function tokenNames(baseId: string): string[] {
  const names = new Set<string>();
  const selectors = new Set([":root", "body.elpis-app-dark", "body.elpis-dark-surface"]);
  const prefix = baseId ? "body.elpis-skin-" + baseId : null;
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const r of Array.from(rules)) {
      if (!(r instanceof CSSStyleRule)) continue;
      const sel = r.selectorText || "";
      if (!(selectors.has(sel) || (prefix && sel.startsWith(prefix) && !sel.includes(" ")))) continue;
      for (let i = 0; i < r.style.length; i++) {
        const n = r.style[i]!;
        if (n.startsWith("--")) names.add(n);
      }
    }
  }
  for (const token of SKIN_TOKENS) names.add(token.k);
  return Array.from(names);
}

/** Computed values under a skin's classes, set and removed in the same task: no intermediate render. */
function readTokens(baseId: string, dark: boolean, darkBase: boolean, names: readonly string[]): Tokens {
  const body = document.body;
  const before = body.className;
  const out: Tokens = {};
  try {
    const cls = body.classList;
    for (const c of Array.from(cls)) {
      if (c.startsWith("elpis-skin-") || c === "elpis-app-dark" || c === "elpis-dark-surface") cls.remove(c);
    }
    if (baseId) cls.add("elpis-skin-" + baseId);
    if (dark) cls.add("elpis-app-dark");
    if (dark || darkBase) cls.add("elpis-dark-surface");
    const cs = getComputedStyle(body);
    for (const n of names) out[n] = (cs.getPropertyValue(n) || "").trim();
  } finally {
    body.className = before;
  }
  return out;
}

function tokensFrom(base: Tokens, slate: Tokens): { main: Tokens; others: Tokens } {
  const main: Tokens = {};
  const others: Tokens = {};
  for (const token of SKIN_TOKENS) main[token.k] = base[token.k] || slate[token.k] || "";
  for (const n of Object.keys(base)) {
    if (MAIN_TOKENS.has(n) || DERIVED.has(n)) continue;
    const v = base[n]!;
    if (v && v !== slate[n] && tokenValueOk(v)) others[n] = v;
  }
  return { main, others };
}

let ctx2d: CanvasRenderingContext2D | null = null;
/** Any colour to #rrggbb for `<input type=color>` (alpha lost). */
export function skinHex(v: unknown): string {
  try {
    ctx2d ??= document.createElement("canvas").getContext("2d");
    if (ctx2d) {
      ctx2d.fillStyle = "#000000";
      ctx2d.fillStyle = String(v || "").trim();
      const f = String(ctx2d.fillStyle);
      if (/^#[0-9a-f]{6}$/i.test(f)) return f;
      const m = /rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/i.exec(f);
      if (m) return "#" + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, "0")).join("");
    }
  } catch (err) {
    log.debug("[admin-skins] color not parsed, black used", err);
  }
  return "#000000";
}

export function setupAdminSkins(ctx: CtxSkinsAdmin | null | undefined, http: HttpClient) {
  const toast = (m: string, type?: string): void => ctx?.showToast?.(m, type);
  /** What the server last said, and what the page shows of it with the choices made since. */
  const read = shallowRef<Answer>({ skins: [], default: "", enforced: false });
  const skinAdm = ref({ list: [] as SkinConsole[], default: "", enforced: false });
  const skinAdmBusy = ref("");
  const skinImportErr = ref("");
  const skinEd: Ref<SkinEditor | null> = ref(null);

  /** Choices made on screen and not saved yet. */
  const choices = computed<Choices>(() => {
    const { list, default: usual, enforced } = skinAdm.value;
    const before = new Map(read.value.skins.map((s) => [s.id, s.enabled]));
    const enabled = list.filter((s) => s.enabled !== before.get(s.id)).map((s) => [s.id, s.enabled]);
    return {
      ...(enabled.length ? { enabled: Object.fromEntries(enabled) as Record<string, boolean> } : {}),
      ...(usual === read.value.default ? {} : { default: usual }),
      ...(enforced === read.value.enforced ? {} : { enforced }),
    };
  });
  /** Takes the answer of the server; the choices not saved yet stay on screen. */
  function apply(answer: Answer, kept: Choices = choices.value): void {
    read.value = answer;
    skinAdm.value = {
      list: answer.skins.map((s) => ({ ...s, enabled: kept.enabled?.[s.id] ?? s.enabled })),
      default: kept.default ?? answer.default,
      enforced: kept.enforced ?? answer.enforced,
    };
  }
  /** The skin everybody gets, and the plain one, are always offered. */
  const skinLocked = (sk: SkinConsole): boolean => sk.id === "" || sk.id === skinAdm.value.default;
  function rereadAccount(): void {
    safelyOrWarn("[admin-skins] account skins reload failed", () => {
      void ctx?.reloadAppSkins?.();
    });
  }

  const loadAdminSkins = pageReader(
    http,
    "loadAdminSkins",
    "/api/admin/skins",
    schemaReponseSkinsConsole,
    apply,
  );

  async function send(body: Choices): Promise<boolean> {
    const r = await http.put("/api/admin/skins", body, schemaReponseSkinsConsole);
    if (r.type === "ok") {
      apply(r.value);
      rereadAccount();
      return true;
    }
    const message = failureText(
      r,
      t("admin:appearance.skins.update_failed"),
      t("admin:appearance.skins.update_unconfirmed"),
    );
    if (message !== null) toast(message, "error");
    return false;
  }
  declareDraft({
    id: "skins",
    page: "skins",
    get label() {
      return t("admin:nav.pages.skins.label");
    },
    inProgress: () => Object.keys(choices.value).length > 0,
    save: () => send(choices.value),
    discard: () => apply(read.value, {}),
  });

  function skinExport(sk: SkinConsole): void {
    const a = document.createElement("a");
    a.href = "/api/admin/skins/" + encodeURIComponent(sk.id) + "/export";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function skinDelete(sk: SkinConsole): Promise<void> {
    if (sk.source !== "plugin") return;
    const ok = await ctx?.openConfirm?.(
      t("admin:appearance.skins.delete_title", { name: sk.label }),
      t("admin:appearance.skins.delete_body"),
      true,
      t("common:actions.delete"),
    );
    if (!ok) return;
    skinAdmBusy.value = sk.id;
    try {
      const r = await http.delete("/api/admin/skins/" + encodeURIComponent(sk.id), schemaReponseSkinSupprime);
      if (r.type !== "ok") {
        const message = failureText(
          r,
          t("admin:appearance.skins.delete_failed"),
          t("admin:appearance.skins.delete_unconfirmed"),
        );
        if (message !== null) toast(message, "error");
        return;
      }
      apply(r.value);
      rereadAccount();
      toast(t("admin:appearance.skins.deleted"));
    } finally {
      skinAdmBusy.value = "";
    }
  }

  const sendZip = (file: File, overwrite: boolean) => {
    const form = new FormData();
    form.append("file", file);
    form.append("overwrite", overwrite ? "true" : "false");
    return http.request(
      "/api/admin/skins/import",
      { method: "POST", body: form },
      { schema: schemaReponseSkinEcrit },
    );
  };

  /** A skin just added is offered to nobody yet: proposes to offer it. */
  async function offerActivation(sk: SkinConsole, title: string): Promise<void> {
    if (!sk.id || sk.enabled) return rereadAccount();
    const accepted = await ctx?.openConfirm?.(
      title,
      t("admin:appearance.skins.activate_body"),
      false,
      t("admin:appearance.skins.activate"),
      t("admin:appearance.skins.later"),
    );
    if (accepted) await send({ enabled: { [sk.id]: true } });
  }

  async function skinImportFile(ev: Event): Promise<void> {
    const target = ev.target as HTMLInputElement | null;
    const file = target?.files?.[0];
    if (target) target.value = "";
    if (!file) return;
    skinImportErr.value = "";
    skinAdmBusy.value = "__import";
    try {
      let r = await sendZip(file, false);
      if (r.type === "conflict") {
        const ok = await ctx?.openConfirm?.(
          t("admin:appearance.skins.replace_title"),
          t("admin:appearance.skins.exists") + " " + t("admin:appearance.skins.state_kept"),
          true,
          t("admin:appearance.skins.replace"),
        );
        if (!ok) return;
        r = await sendZip(file, true);
      }
      if (r.type !== "ok") {
        skinImportErr.value =
          failureText(
            r,
            t("admin:appearance.skins.import_failed"),
            t("admin:appearance.skins.import_unconfirmed"),
          ) ?? "";
        return;
      }
      apply(r.value);
      const sk = r.value.skin;
      toast(t("admin:appearance.skins.imported_toast"));
      await offerActivation(sk, t("admin:appearance.skins.imported_title", { name: sk.label || sk.id }));
    } finally {
      skinAdmBusy.value = "";
    }
  }

  async function fillFrom(editor: SkinEditor, baseId: string): Promise<void> {
    const base = skinAdm.value.list.find((s) => s.id === baseId);
    const source = base?.source ?? "builtin";
    const id = base?.id ?? "";
    let detail: DetailSkin | null = null;
    if (base && source === "plugin") {
      const r = await http.get("/api/admin/skins/" + encodeURIComponent(id), schemaDetailSkin);
      if (r.type === "ok") detail = r.value;
    }
    const builtinId = source === "builtin" ? id : "";
    const darkBase = !!base?.darkBase;
    // Only the active skin's sheet is loaded: the base one is loaded while reading.
    const modes = await withStylesheets(builtinId, () => {
      const names = tokenNames(builtinId);
      const read = {} as Record<Modes, ReturnType<typeof tokensFrom>>;
      for (const mode of ["light", "dark"] as const) {
        const dark = mode === "dark";
        const slate = readTokens("", dark, false, names);
        let vals = readTokens(builtinId, dark, darkBase, names);
        if (detail) vals = { ...slate, ...(detail.tokens[mode] ?? {}) };
        read[mode] = tokensFrom(vals, slate);
      }
      return read;
    });
    editor.tokens = { light: modes.light.main, dark: modes.dark.main };
    editor.extra = { light: modes.light.others, dark: modes.dark.others };
    editor.darkBase = darkBase;
    editor.swatch =
      base?.sw.length === 3
        ? base.sw.slice()
        : [
            editor.tokens.light["--rail-bg"] ?? "",
            editor.tokens.light["--app-bg"] ?? "",
            editor.tokens.light["--accent"] ?? "",
          ];
    if (detail?.css && !editor.css) editor.css = detail.css;
  }

  async function skinNew(): Promise<void> {
    const editor: SkinEditor = {
      mode: "create",
      id: "",
      label: "",
      description: "",
      base: skinAdm.value.default || "olivia",
      darkBase: false,
      swatch: ["#0f172a", "#f8fafc", "#2563eb"],
      tokens: { light: {}, dark: {} },
      extra: { light: {}, dark: {} },
      css: "",
      editeurCss: "",
      brand: "",
      view: "light",
      error: "",
      saving: false,
    };
    await fillFrom(editor, editor.base);
    skinEd.value = editor;
  }

  async function skinEdBase(baseId: string): Promise<void> {
    if (!skinEd.value) return;
    skinEd.value.base = baseId;
    await fillFrom(skinEd.value, baseId);
  }

  async function skinEdit(sk: SkinConsole): Promise<void> {
    if (sk.source !== "plugin") return;
    const r = await http.get("/api/admin/skins/" + encodeURIComponent(sk.id), schemaDetailSkin);
    if (r.type !== "ok") {
      toast(t("admin:appearance.skins.unreadable"), "error");
      return;
    }
    const d = r.value;
    const names = tokenNames("");
    const editor: SkinEditor = {
      mode: "edit",
      id: d.id,
      label: d.label,
      description: d.description || "",
      base: "",
      darkBase: !!d.darkBase,
      swatch: d.swatch.slice(0, 3),
      tokens: { light: {}, dark: {} },
      extra: { light: {}, dark: {} },
      css: d.css || "",
      editeurCss: d.editeur_css || "",
      brand: typeof d.brand.name === "string" ? d.brand.name : "",
      version: d.version || "",
      author: d.author || "",
      license: d.license || "",
      view: "light",
      error: "",
      saving: false,
    };
    for (const mode of ["light", "dark"] as const) {
      const slate = readTokens("", mode === "dark", false, names);
      const modeTokens = d.tokens[mode] ?? {};
      for (const x of SKIN_TOKENS) editor.tokens[mode][x.k] = modeTokens[x.k] || slate[x.k] || "";
      for (const n of Object.keys(modeTokens))
        if (!MAIN_TOKENS.has(n)) editor.extra[mode][n] = modeTokens[n]!;
    }
    skinEd.value = editor;
  }

  const skinPreviewStyle = computed<Tokens>(() => {
    const editor = skinEd.value;
    if (!editor) return {};
    const m = editor.view === "dark" ? "dark" : "light";
    const style: Tokens = { ...editor.extra[m], ...editor.tokens[m] };
    const radius = style["--radius"];
    if (radius) {
      style["--radius-sm"] = "calc(" + radius + " - 4px)";
      style["--radius-md"] = "calc(" + radius + " - 2px)";
      style["--radius-lg"] = radius;
      style["--radius-xl"] = "calc(" + radius + " + 4px)";
    }
    return style;
  });
  const skinEdExtraCount = computed(() => {
    const editor = skinEd.value;
    return editor ? Object.keys(editor.extra.light).length + Object.keys(editor.extra.dark).length : 0;
  });

  async function skinEdSave(): Promise<boolean> {
    const editor = skinEd.value;
    if (!editor || editor.saving) return false;
    editor.error = "";
    const tokens: Record<Modes, Tokens> = { light: {}, dark: {} };
    for (const m of ["light", "dark"] as const) {
      Object.assign(tokens[m], editor.extra[m]);
      for (const token of SKIN_TOKENS) {
        const v = String(editor.tokens[m][token.k] || "").trim();
        if (v) tokens[m][token.k] = v;
      }
    }
    const body: Record<string, unknown> = {
      id: String(editor.id || "").trim(),
      label: editor.label,
      description: editor.description,
      darkBase: !!editor.darkBase,
      swatch: editor.swatch,
      tokens,
      css: editor.css || "",
      editeur_css: editor.editeurCss || "",
      brand: editor.brand ? { name: editor.brand } : null,
      update: editor.mode === "edit",
    };
    if (editor.mode === "edit")
      Object.assign(body, { version: editor.version, author: editor.author, license: editor.license });
    editor.saving = true;
    try {
      const r = await http.post("/api/admin/skins", body, schemaReponseSkinEcrit);
      if (r.type !== "ok") {
        editor.error =
          failureText(
            r,
            t("admin:appearance.skins.save_failed"),
            t("admin:appearance.skins.save_unconfirmed"),
          ) ?? "";
        return false;
      }
      apply(r.value);
      skinEd.value = null;
      const sk = r.value.skin;
      await offerActivation(sk, t("admin:appearance.skins.created_title", { name: sk.label || sk.id }));
      return true;
    } finally {
      editor.saving = false;
    }
  }
  declareDraft({
    id: "skin-editor",
    page: "skins",
    get label() {
      return skinEd.value?.label || t("admin:appearance.editor.new");
    },
    inProgress: () => skinEd.value !== null,
    save: skinEdSave,
    discard: () => {
      skinEd.value = null;
    },
  });

  return {
    SKIN_TOKENS,
    skinAdm,
    skinAdmBusy,
    skinLocked,
    skinImportErr,
    skinEd,
    skinPreviewStyle,
    skinEdExtraCount,
    loadAdminSkins,
    skinExport,
    skinDelete,
    skinImportFile,
    skinNew,
    skinEdBase,
    skinEdit,
    skinHex,
  };
}

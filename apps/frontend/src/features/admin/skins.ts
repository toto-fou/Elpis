// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/skins.ts — console › System › Appearance: instance skins (activation, default, import, token editor) via `/api/admin/skins*`. */
import {
  schemaDetailSkin,
  schemaReponseSkinEcrit,
  schemaReponseSkinSupprime,
  schemaReponseSkinsConsole,
} from "@elpis/contracts";
import type { DetailSkin, SkinConsole } from "@elpis/contracts";
import { computed, ref } from "vue";
import type { Ref } from "vue";

import type { HttpClient } from "../../platform/http/client";
import { failureMessage } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";
import { withStylesheets } from "../settings/skin";
import { log } from "../../platform/log";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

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

interface CtxSkinsAdmin {
  showToast?(message: string, type?: string): void;
  openConfirm?(
    title: string,
    message: string,
    danger: boolean,
    label?: string,
    cancel?: string,
  ): Promise<boolean>;
  reloadAppSkins?(): unknown;
}

interface SkinsState {
  loading: boolean;
  loaded: boolean;
  error: string;
  list: SkinConsole[];
  default: string;
  /** Every account gets the default skin. */
  enforced: boolean;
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
  const skinAdm: Ref<SkinsState> = ref({
    loading: false,
    loaded: false,
    error: "",
    list: [],
    default: "",
    enforced: false,
  });
  const skinAdmBusy = ref("");
  const skinImportInput: Ref<HTMLInputElement | null> = ref(null);
  const skinImportErr = ref("");
  const skinEd: Ref<SkinEditor | null> = ref(null);
  const skinAdmPlugins = computed(() => skinAdm.value.list.filter((s) => s.source === "plugin").length);
  const json = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  function apply(d: { skins: SkinConsole[]; default: string; enforced: boolean }): void {
    skinAdm.value.list = d.skins;
    skinAdm.value.default = d.default;
    skinAdm.value.enforced = d.enforced;
  }
  function rereadAccount(): void {
    try {
      void ctx?.reloadAppSkins?.();
    } catch (err) {
      log.warn("[admin-skins] account skins reload failed", err);
    }
  }

  async function loadAdminSkins(): Promise<void> {
    skinAdm.value.loading = true;
    skinAdm.value.error = "";
    try {
      const r = await http.request("/api/admin/skins", {}, { schema: schemaReponseSkinsConsole });
      if (r.type === "ok") {
        apply(r.value);
        skinAdm.value.loaded = true;
      } else {
        skinAdm.value.error = failureText(r, t("admin:appearance.skins.load_failed")) ?? "";
      }
    } finally {
      skinAdm.value.loading = false;
    }
  }

  async function putState(body: unknown, busyId: string): Promise<boolean> {
    skinAdmBusy.value = busyId;
    try {
      const r = await http.request("/api/admin/skins", json("PUT", body), {
        schema: schemaReponseSkinsConsole,
      });
      if (r.type !== "ok") {
        const message = failureText(
          r,
          t("admin:appearance.skins.update_failed"),
          t("admin:appearance.skins.update_unconfirmed"),
        );
        if (message !== null) toast(message, "error");
        return false;
      }
      apply(r.value);
      rereadAccount();
      return true;
    } finally {
      skinAdmBusy.value = "";
    }
  }

  const skinToggle = (sk: SkinConsole): Promise<boolean> | undefined =>
    sk.locked ? undefined : putState({ enabled: { [sk.id]: !sk.enabled } }, sk.id);
  const skinSetDefault = (sk: SkinConsole): Promise<boolean> | undefined =>
    sk.is_default ? undefined : putState({ default: sk.id }, sk.id);
  /** The switch follows the click, and goes back if the write fails. */
  async function skinEnforce(on: boolean | undefined): Promise<void> {
    skinAdm.value.enforced = on === true;
    if (!(await putState({ enforced: on === true }, "__enforced"))) skinAdm.value.enforced = on !== true;
  }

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
      const r = await http.request(
        "/api/admin/skins/" + encodeURIComponent(sk.id),
        { method: "DELETE" },
        { schema: schemaReponseSkinSupprime },
      );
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

  function skinImportPick(): void {
    skinImportErr.value = "";
    skinImportInput.value?.click();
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

  async function proposedActivation(sk: SkinConsole, title: string, fallback: string): Promise<void> {
    if (sk.id && !sk.enabled) {
      const accepted = await ctx?.openConfirm?.(
        title,
        t("admin:appearance.skins.activate_body"),
        false,
        t("admin:appearance.skins.activate"),
        t("admin:appearance.skins.later"),
      );
      if (accepted) await putState({ enabled: { [sk.id]: true } }, sk.id);
    } else {
      toast(fallback);
      rereadAccount();
    }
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
      await proposedActivation(
        sk,
        t("admin:appearance.skins.imported_title", { name: sk.label || sk.id }),
        t("admin:appearance.skins.imported_toast"),
      );
    } finally {
      skinAdmBusy.value = "";
    }
  }

  const skinBases = computed(() =>
    skinAdm.value.list.filter((s) => s.source === "builtin" || s.source === "plugin"),
  );

  async function fillFrom(editor: SkinEditor, baseId: string): Promise<void> {
    const base = skinAdm.value.list.find((s) => s.id === baseId);
    const source = base?.source ?? "builtin";
    const id = base?.id ?? "";
    let detail: DetailSkin | null = null;
    if (base && source === "plugin") {
      const r = await http.request(
        "/api/admin/skins/" + encodeURIComponent(id),
        {},
        { schema: schemaDetailSkin },
      );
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
    const r = await http.request(
      "/api/admin/skins/" + encodeURIComponent(sk.id),
      {},
      { schema: schemaDetailSkin },
    );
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

  const skinEdClose = (): void => {
    skinEd.value = null;
  };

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

  async function skinEdSave(): Promise<void> {
    const editor = skinEd.value;
    if (!editor || editor.saving) return;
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
      const r = await http.request("/api/admin/skins", json("POST", body), {
        schema: schemaReponseSkinEcrit,
      });
      if (r.type !== "ok") {
        editor.error =
          failureText(
            r,
            t("admin:appearance.skins.save_failed"),
            t("admin:appearance.skins.save_unconfirmed"),
          ) ?? "";
        return;
      }
      apply(r.value);
      skinEd.value = null;
      const sk = r.value.skin;
      await proposedActivation(
        sk,
        t("admin:appearance.skins.created_title", { name: sk.label || sk.id }),
        t("admin:appearance.skins.saved"),
      );
    } finally {
      editor.saving = false;
    }
  }

  return {
    SKIN_TOKENS,
    skinAdm,
    skinAdmBusy,
    skinAdmPlugins,
    skinImportInput,
    skinImportErr,
    skinEd,
    skinBases,
    skinPreviewStyle,
    skinEdExtraCount,
    loadAdminSkins,
    skinToggle,
    skinSetDefault,
    skinEnforce,
    skinExport,
    skinDelete,
    skinImportPick,
    skinImportFile,
    skinNew,
    skinEdBase,
    skinEdit,
    skinEdClose,
    skinEdSave,
    skinHex,
  };
}

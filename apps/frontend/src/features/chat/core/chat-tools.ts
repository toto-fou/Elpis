// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/chat-tools.ts — per-conversation tools and settings (ported from `app-chat.js`): MCP categories, manifest servers, unchecked tools, per-chat persistence (PUT /tools), plan mode, restored context occupancy, tool sheet. */
import { approvalChatModeSchema } from "@elpis/contracts";
import type { ApprovalChatMode } from "@elpis/contracts";
import { nextTick, watch } from "vue";
import { z } from "zod";

import { failureMessage } from "../../../platform/http/result";
import type { ApiResult } from "../../../platform/http/result";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import { log } from "../../../platform/log";
import { asStringArray, isObject } from "../../../utils/json-read";
import { categoryLabel } from "../../../utils/tool-categories";

import type { AttachedFile, McpCategory, ManifestServer } from "./state.ts";
import type { ChatCore } from "./links.ts";
import { captureSession } from "../../auth/session-guard";
import type { SessionManager } from "../../auth/session";
import type { Dict } from "./types.ts";

/** Documents of the Office tools, and the tool that reads each. */
const DOCUMENTS: readonly [RegExp, string][] = [
  [/\.pdf$/i, "pdf_read"],
  [/\.do[ct][xm]$/i, "docx_read"],
  [/\.(?:ppt|pot|pps)[xm]$/i, "pptx_read"],
  [/\.xl[st][xm]$/i, "xlsx_read"],
];

const schemaBody = z.unknown();

/** One switch of the MCP panel: a tool category, a declared server or an external one. */
export interface ToolChoice {
  key: string;
  label: string;
  group: TextKey;
  tools?: number | undefined;
  on: boolean;
  toggle(): void;
}

/** The `key` list of a registry reply `{ok, <key>: [...]}`, or null if the read failed. */
function readList(rep: ApiResult<unknown>, key: string): unknown[] | null {
  if (rep.type !== "ok") return null;
  const d = rep.value;
  if (!isObject(d) || !d["ok"]) return null;
  const l = d[key];
  return Array.isArray(l) ? (l as unknown[]) : [];
}

export function createChatTools(c: ChatCore, session: SessionManager) {
  const { r, ctx, e } = c;
  let putTimer: ReturnType<typeof setTimeout> | null = null;
  let putPending: { chatId: string; tools: string[] } | null = null;
  let lastSignature = "";
  let lastToolNotice = 0;

  // External MCP servers this account can display (Settings module list, fallback to personal servers).
  function pinnedServers(): { id?: unknown; name?: string; type?: string; shared?: boolean }[] {
    const p = ctx.pinnedServers;
    if (p && Array.isArray(p.value)) return p.value;
    return (r.settings.value?.mcp_servers || []).filter((s) => s && s.visible) as {
      id?: unknown;
      name?: string;
    }[];
  }

  // Tools actually removed: those of a checked category (an exclusion under an off category is ignored).
  function excludedNames(): string[] {
    const active = new Set<string>();
    for (const cat of e.mcpUserCategories.value || [])
      if (e.localTools.value[cat.name]) for (const t of cat.tools || []) active.add(t.name);
    return Object.keys(e.excludedTools.value).filter((n) => e.excludedTools.value[n] && active.has(n));
  }

  /** Per-chat state of the whole MCP panel: categories, `ext:<id>`, `mf:<name>`, exclusions `-<tool>`. */
  function activeToolCats(): string[] {
    const cats = Object.keys(e.localTools.value)
      .filter((k) => e.localTools.value[k])
      .sort();
    const ext = (r.config.value.active_mcp_ids || []).map((id) => "ext:" + id).sort();
    const mf = Object.keys(e.manifestTools.value)
      .filter((k) => e.manifestTools.value[k])
      .map((n) => "mf:" + n)
      .sort();
    const excl = excludedNames()
      .map((n) => "-" + n)
      .sort();
    return cats.concat(ext, mf, excl);
  }

  /** The switches of the MCP panel, in its order; a server of a type no longer used has none. */
  function toolChoices(): ToolChoice[] {
    const external = r.config.value.active_mcp_ids || [];
    const flip = (map: typeof e.localTools, name: string) => () => {
      map.value = { ...map.value, [name]: !map.value[name] };
    };
    return [
      ...e.mcpUserCategories.value.map((cat) => ({
        key: cat.name,
        label: categoryLabel(cat),
        group: "settings:mcp.panel.internal" as const,
        tools: cat.tools?.length,
        on: !!e.localTools.value[cat.name],
        toggle: flip(e.localTools, cat.name),
      })),
      ...e.manifestServers.value.map(({ name }) => ({
        key: "mf:" + name,
        label: name,
        group: "settings:mcp.panel.external" as const,
        on: !!e.manifestTools.value[name],
        toggle: flip(e.manifestTools, name),
      })),
      ...pinnedServers()
        .filter((s) => s.type !== "stdio")
        .map((s) => {
          const id = String(s.id);
          const on = external.includes(id);
          return {
            key: "ext:" + id,
            label: s.name || id,
            group: "settings:mcp.panel.external" as const,
            on,
            toggle: () => {
              r.config.value.active_mcp_ids = on ? external.filter((x) => x !== id) : [...external, id];
            },
          };
        }),
    ];
  }

  /** Tools of a category this chat may use: none while it is off. */
  function activeTools(cat: McpCategory): string[] {
    if (!e.localTools.value[cat.name]) return [];
    return (cat.tools || []).map((tool) => tool.name).filter((name) => !e.excludedTools.value[name]);
  }

  /** Tools a category keeps: the first one turns it on; without any, it goes off and forgets its choice. */
  function setActiveTools(cat: McpCategory, names: string[]): void {
    const excluded = { ...e.excludedTools.value };
    for (const { name } of cat.tools || []) {
      if (!names.length || names.includes(name)) delete excluded[name];
      else excluded[name] = true;
    }
    e.excludedTools.value = excluded;
    e.localTools.value = { ...e.localTools.value, [cat.name]: names.length > 0 };
  }

  /** Turns on the tools that open a file, in this chat only, and says so; false when this account has none. */
  function letOpen(file: string): boolean {
    const cats = e.mcpUserCategories.value;
    if (!cats.length) return true;
    const document = DOCUMENTS.find(([names]) => names.test(file))?.[1];
    const cat = cats.find(({ name }) => name === (document ? "office" : "fs"));
    if (!cat || r.settings.value.enable_mcp === false) return false;
    const reader = document ?? "read_file";
    if (e.localTools.value[cat.name] && !e.excludedTools.value[reader]) return true;
    const all = (cat.tools || []).map(({ name }) => name);
    const isOn = (name: string): boolean => name === reader || !e.excludedTools.value[name];
    setActiveTools(cat, e.localTools.value[cat.name] ? all.filter(isOn) : all);
    ctx.showToast(t("chat:composer.drop.tools_on", { tools: categoryLabel(cat) }), "info");
    return true;
  }

  /** Same for files of the composer, whose tools were not known yet or were set again since; one that nothing opens is said. */
  function letOpenAll(files: readonly AttachedFile[]): void {
    for (const { name, content } of files)
      if (content === undefined && !letOpen(name)) ctx.showToast(openRefusal(name), "warning");
  }

  /** Why a file cannot be opened: the user turned MCP off, or the account has no tool for it. */
  function openRefusal(name: string): string {
    return r.settings.value.enable_mcp === false
      ? t("chat:composer.drop.mcp_off", { name })
      : t("chat:composer.drop.no_tool", { name });
  }

  function toggleToolCatOpen(name: string): void {
    e.openToolCats.value = { ...e.openToolCats.value, [name]: !e.openToolCats.value[name] };
  }

  function openToolInfo(tool: Dict | null | undefined, cat: McpCategory | null | undefined): void {
    e.toolInfo.value = Object.assign({}, tool || {}, { cat: cat ? categoryLabel(cat) : "" });
  }

  function closeToolInfo(): void {
    e.toolInfo.value = null;
  }

  /** The chosen tools are not kept for this conversation: a notice at most every 30 s. */
  function reportUnregisteredTools(res: ApiResult<unknown>, sessionActive: () => boolean): void {
    const message = failureMessage(res, t("chat:core.tools.not_saved"));
    if (message === null || !sessionActive()) return;
    const now = Date.now();
    if (now - lastToolNotice < 30_000) return;
    lastToolNotice = now;
    ctx.showToast(message, "error");
  }

  function sendTools(): void {
    const p = putPending;
    putPending = null;
    if (putTimer) {
      clearTimeout(putTimer);
      putTimer = null;
    }
    if (!p || !p.chatId) return;
    lastSignature = p.chatId + "|" + p.tools.join(",");
    const sessionActive = captureSession(session);
    void ctx.http
      .put("/api/saved/chats/" + encodeURIComponent(p.chatId) + "/tools", { tools: p.tools })
      .then((res) => {
        if (res.type !== "ok") reportUnregisteredTools(res, sessionActive);
      });
  }

  /** Restore on load: null = chat from before the feature (current state kept), [] = everything unchecked. */
  function applyChatTools(saved: unknown): void {
    if (!Array.isArray(saved)) return;
    const suite: Record<string, boolean> = {};
    for (const k of Object.keys(e.localTools.value)) suite[k] = false;
    const suiteMf: Record<string, boolean> = {};
    for (const k of Object.keys(e.manifestTools.value)) suiteMf[k] = false;
    const extIds: string[] = [];
    const excluded: Record<string, boolean> = {};
    for (const k of saved as unknown[]) {
      if (typeof k !== "string" || !k) continue;
      if (k.startsWith("ext:")) extIds.push(k.slice(4));
      else if (k.startsWith("mf:")) suiteMf[k.slice(3)] = true;
      else if (k.startsWith("-")) excluded[k.slice(1)] = true;
      else suite[k] = true;
    }
    e.localTools.value = suite;
    e.manifestTools.value = suiteMf;
    e.excludedTools.value = excluded;
    // External ids restored as they are: filtering on lists still in flight would empty the selection in the database.
    r.config.value.active_mcp_ids = extIds;
    lastSignature = (r.currentChatId.value || "") + "|" + activeToolCats().join(",");
  }

  function applyChatPlanMode(v: unknown): void {
    e.planMode.value = !!v;
  }

  // Deferred by one tick: the conversation change resets these states right after.
  function applyChatCtxUsage(usage: unknown, chatId: unknown): void {
    void nextTick(() => {
      if (String(r.currentChatId.value) !== String(chatId)) return;
      const u = isObject(usage) ? usage : {};
      const used = Number(u["used"]) || 0;
      const total = Number(u["total"]) || 0;
      if (!(used > 0) || !(total > 0)) return;
      const pct = typeof u["pct"] === "number" ? u["pct"] : Math.min(100, Math.round((used / total) * 100));
      c.f.lastCtxUsed = used;
      e.ctxRealPct.value = pct;
      e.ctxUsage.value = { used, total, pct, persisted: true };
    });
  }

  // Read-only mode: local mirror set only after a successful round trip (blank chat: armed locally).
  async function setPlanMode(on: boolean): Promise<boolean> {
    const id = r.currentChatId.value;
    if (!id) {
      e.planMode.value = !!on;
      return true;
    }
    const res = await ctx.http.put("/api/saved/chats/" + encodeURIComponent(id) + "/plan-mode", {
      plan_mode: !!on,
    });
    const isDone = res.type === "ok";
    // Another chat may have been opened meanwhile: the mode shown is its own.
    if (r.currentChatId.value !== id) return isDone;
    if (isDone) e.planMode.value = !!on;
    else ctx.showToast(t("chat:composer.slash.plan.toggle_failed"), "error");
    return isDone;
  }

  /** The mode a chat was read with (none: it follows the account's default) and what it keeps allowed. */
  function applyChatApprovals(mode: unknown, grants: unknown): void {
    e.approvalMode.value = approvalChatModeSchema.safeParse(mode).data ?? null;
    e.approvalGrants.value = asStringArray(grants);
  }

  /** Same rule as the plan mode: the local mirror follows a successful round trip (blank chat: kept for its creation). */
  async function setApprovalMode(mode: ApprovalChatMode): Promise<boolean> {
    const id = r.currentChatId.value;
    if (!id) {
      e.approvalMode.value = mode;
      return true;
    }
    const res = await ctx.http.put("/api/saved/chats/" + encodeURIComponent(id) + "/approval-mode", {
      approval_mode: mode,
    });
    if (res.type !== "ok") {
      const message = failureMessage(res, t("chat:approval.mode.failed"));
      if (message !== null) ctx.showToast(message, "error");
      return false;
    }
    if (r.currentChatId.value === id) e.approvalMode.value = mode;
    return true;
  }

  function schedulePut(): void {
    const chatId = r.currentChatId.value;
    if (!chatId) return;
    const sig = chatId + "|" + activeToolCats().join(",");
    if (sig === lastSignature && !putPending) return;
    if (putPending && putPending.chatId !== chatId) sendTools();
    putPending = { chatId, tools: activeToolCats() };
    if (putTimer) clearTimeout(putTimer);
    putTimer = setTimeout(() => {
      putTimer = null;
      sendTools();
    }, 600);
  }
  watch(e.localTools, schedulePut, { deep: true });
  watch(e.excludedTools, schedulePut, { deep: true });
  watch(() => (r.config.value.active_mcp_ids || []).join(","), schedulePut);
  watch(e.manifestTools, schedulePut, { deep: true });

  async function loadManifestServers(): Promise<void> {
    try {
      const list = readList(await ctx.http.get("/api/mcp/manifest-servers", schemaBody), "servers");
      if (!list) return;
      const servers = list.filter((s): s is ManifestServer => isObject(s) && typeof s["name"] === "string");
      e.manifestServers.value = servers;
      const suite = { ...e.manifestTools.value };
      for (const s of servers) if (!(s.name in suite)) suite[s.name] = false;
      const valid = new Set(servers.map((s) => s.name));
      for (const k of Object.keys(suite)) if (!valid.has(k)) delete suite[k];
      e.manifestTools.value = suite;
    } catch (err) {
      log.warn("[mcp] loadManifestServers failed:", (err instanceof Error && err.message) || err);
    }
  }

  // Visible categories of the registry; existing toggles are kept, vanished ones removed; `false` when they could not be read.
  async function loadMcpUserCategories(): Promise<boolean> {
    try {
      const list = readList(await ctx.http.get("/api/mcp/categories", schemaBody), "categories");
      if (list) {
        const cats = list.filter((x): x is McpCategory => isObject(x) && typeof x["name"] === "string");
        e.mcpUserCategories.value = cats;
        const suite = { ...e.localTools.value };
        for (const cat of cats) if (!(cat.name in suite)) suite[cat.name] = false;
        const valid = new Set(cats.map((x) => x.name));
        for (const k of Object.keys(suite)) if (!valid.has(k)) delete suite[k];
        e.localTools.value = suite;
      } else {
        log.warn("[mcp] categories not read");
        return false;
      }
    } catch (err) {
      log.warn("[mcp] loadMcpUserCategories failed:", (err instanceof Error && err.message) || err);
      return false;
    }
    await loadManifestServers();
    return true;
  }

  /** Keys pre-checked for a new chat: categories and `default_on` servers of the manifest. */
  function defaultToolKeys(): string[] {
    const out: string[] = [];
    for (const cat of e.mcpUserCategories.value || []) if (cat && cat.default_on) out.push(cat.name);
    for (const s of e.manifestServers.value || []) if (s && s.default_on) out.push("mf:" + s.name);
    return out;
  }

  /** Blank home on load (no chat opened or resumed): the default tools, like "New chat". */
  function checkWelcomeDefaults(): void {
    const keys = defaultToolKeys();
    if (keys.length && !r.currentChatId.value && !r.messages.value.length) applyChatTools(keys);
  }

  watch(
    r.user,
    (u) => {
      if (u)
        void loadMcpUserCategories().then(() => {
          checkWelcomeDefaults();
          letOpenAll(e.attachedFiles.value);
        });
      else {
        e.localTools.value = {};
        e.mcpUserCategories.value = [];
        e.excludedTools.value = {};
      }
    },
    { immediate: true },
  );
  watch(e.showMcpPanel, (open) => {
    if (open && r.user.value) void loadMcpUserCategories();
  });

  return {
    pinnedServers,
    excludedNames,
    activeToolCats,
    toolChoices,
    activeTools,
    setActiveTools,
    letOpen,
    letOpenAll,
    openRefusal,
    toggleToolCatOpen,
    openToolInfo,
    closeToolInfo,
    applyChatTools,
    applyChatPlanMode,
    applyChatCtxUsage,
    setPlanMode,
    applyChatApprovals,
    setApprovalMode,
    loadMcpUserCategories,
    defaultToolKeys,
  };
}

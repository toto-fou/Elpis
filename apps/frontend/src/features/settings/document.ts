// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/document.ts — the account's settings document: read from the server and completed with its defaults, for the chat page and for the console. */
import { z } from "zod";

import { failureMessage } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { asObject, asObjectArray, isObject } from "../../utils/json-read";
import { differingKeys } from "./persistence";
import type { AppSettings, McpServer, SettingsContext, SettingsRefs } from "./types";

/** Read field by field (defaults applied afterwards): only a body that is not an object fails. */
const schemaDocument = z.record(z.string(), z.unknown());
const settingsMessage = (): string => t("settings:modal.errors.not_reloaded");

interface DocumentDeps {
  loadAppSkins(): Promise<boolean>;
  /** Chat page only. */
  resetPins?(): void;
  /** Chat page only. */
  loadSharedMcpServers?(): Promise<void>;
}

/** Personal list as the core serves it: never a secret; `has_auth` / `has_value` for the « unchanged » hint. */
export function normalizeMcpServers(raw: unknown): McpServer[] {
  return asObjectArray(raw).map((s, idx) => ({
    ...s,
    visible: s["visible"] !== undefined ? Boolean(s["visible"]) : true,
    type: typeof s["type"] === "string" && s["type"] ? s["type"] : "sse",
    command: typeof s["command"] === "string" ? s["command"] : "",
    id:
      typeof s["id"] === "string" && s["id"]
        ? s["id"]
        : s["unreadable"] === true && typeof s["id"] === "number"
          ? String(s["id"])
          : `server_${idx}_${Date.now()}`,
    name: typeof s["name"] === "string" ? s["name"] : "",
    url: typeof s["url"] === "string" ? s["url"] : "",
  }));
}

/** Defaults aligned with `api_get_settings`: the displayed value does not depend on whether the GET or the PUT filled the row. */
function fillDefaults(d: AppSettings): AppSettings {
  d.enable_editor ??= true;
  d.enable_preview ??= false;
  d.enable_mcp ??= true;
  d.enable_charts ??= false;
  d.auto_open_editor_on_write ??= true;
  d.dark_mode ??= false;
  d.dark_mode_auto ??= false;
  d.hide_thinking ??= false;
  d.web_step_screenshots ??= false;
  d.live_shell_enabled ??= true;
  d.jobs_wake ??= true;
  d.voice_input_enabled ??= false;
  d.voice_reply_enabled ??= false;
  d.voice_reply_tools_enabled ??= false;
  d.memory_enabled ??= false;
  d.image_enabled ??= true;
  d.image_tool_enabled ??= true;
  d.routine_tool_enabled ??= true;
  if (!isObject(d.image_prefs)) d.image_prefs = { ratio: "1:1", side: 1024, n: 1, enhance: false };
  d.agents_enabled ??= false;
  d.compression_enabled ??= false;
  d.compression_threshold_pct ??= 0;
  d.compression_threshold_tokens ??= 0;
  d.compression_max_rounds ??= 0;
  if (!Array.isArray(d.custom_agents)) d.custom_agents = [];
  if (!Array.isArray(d.shared_mcp_visible)) d.shared_mcp_visible = [];
  d.skin ??= "";
  d.skin_palette ??= "";
  d.welcome_mascot ??= "";
  d.editor_font_size ??= 14;
  d.editor_font_family ??= "JetBrains Mono";
  d.editor_tab_size ??= 4;
  d.editor_insert_spaces ??= true;
  d.editor_word_wrap ??= "off";
  d.editor_minimap ??= false;
  d.editor_line_numbers ??= true;
  d.editor_edit_highlight ??= true;
  d.editor_auto_save ??= "off";
  d.editor_persist_tabs ??= true;
  d.editor_follow_active ??= false;
  d.editor_ratio ??= 50;
  d.chat_width ??= 60;
  d.assistant_name ??= "Assistant";
  d.ui_lang ??= "";
  delete d.assistant_icon;
  delete d.assistant_avatar;
  d.mcp_servers = normalizeMcpServers(d.mcp_servers);
  return d;
}

export function createSettingsDocument(
  { user, settings }: Pick<SettingsRefs, "user" | "settings">,
  ctx: Pick<SettingsContext, "http" | "showToast" | "loadAvailableModels">,
  dep: DocumentDeps,
) {
  // Account whose document is in memory: after an account switch, the window waits for its own.
  let owner: string | null = null;

  /** Reads the document again; a key changed since `base` (typed during the read) keeps its displayed value. Returns the document received, or null. */
  async function loadSettingsData(
    base = JSON.stringify(settings.value),
    models = true,
  ): Promise<string | null> {
    void dep.loadAppSkins();
    const account = user.value?.username ?? null;
    try {
      const r = await ctx.http.request("/api/settings", {}, { schema: schemaDocument });
      if (r.type !== "ok") {
        // A network cut at startup is already reported elsewhere: no extra message.
        const message = r.type === "network" ? null : failureMessage(r, settingsMessage());
        if (message !== null) ctx.showToast(message, "error");
        return null;
      }
      const received = fillDefaults(r.value as AppSettings);
      owner = account;
      const snapshot = JSON.stringify(received);
      const shown = settings.value as Record<string, unknown>;
      for (const k of differingKeys(asObject(JSON.parse(base)), shown)) {
        if (shown[k] === undefined) delete received[k];
        else received[k] = shown[k];
      }
      if (JSON.stringify(received) !== JSON.stringify(shown)) {
        dep.resetPins?.();
        settings.value = received;
      }
      // Model selector shown or not: the first send needs the model and its settings (then: system events and polling).
      if (models) void ctx.loadAvailableModels?.();
      void dep.loadSharedMcpServers?.();
      return snapshot;
    } catch (err) {
      log.warn("[settings] settings load failed", err);
      ctx.showToast(settingsMessage(), "error");
      return null;
    }
  }

  return { loadSettingsData, isOwnDocument: () => owner === (user.value?.username ?? null) };
}

export type SettingsDocument = ReturnType<typeof createSettingsDocument>;

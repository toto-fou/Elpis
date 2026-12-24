// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/mcp.ts — the account's MCP servers: two-pane manager (list, editable detail, test, pinning), shared library, templates, address-led filling. */
import {
  schemaReponseServeurPartage,
  schemaReponseServeursPartages,
  schemaReponseTestMcp,
} from "@elpis/contracts";
import type { ServeurPartage } from "@elpis/contracts";
import type { Ref } from "vue";
import { z } from "zod";

import { asObjectArray, asObject } from "../../utils/json-read";
import { failureMessage, legacyErrorMessage } from "../../platform/http/result";
import type { Persistence } from "./persistence";
import { cloneValue } from "./types";
import type { ChatConfig, SettingsContext, McpPair, AppSettings, McpServer, VueApi } from "./types";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { log } from "../../platform/log";

/** Only the server list counts when the settings are re-read; each entry is normalized afterwards. */
const mcpSettingsSchema = z.looseObject({ mcp_servers: z.unknown().optional() });
const MAX_PAIRS = 20;
const FLASH_MS = 1600;

type McpScope = "personal" | "shared";
/** Selection key of a server not saved yet. */
const NEW_KEY = "new";

/** Single form for the detail: a personal or published server, `id` empty for a new one. */
interface McpForm {
  scope: McpScope;
  id: string;
  name: string;
  type: string;
  url: string;
  command: string;
  auth_mode: string;
  auth_user: string;
  auth_secret: string;
  has_auth: boolean;
  headers: McpPair[];
  env: McpPair[];
  enabled: boolean;
  /** Vault secret unreadable, removed or not carried over (read-only): to re-enter. */
  secret_error?: string;
}

/** Server shown in the MCP panel: personal (visible) or published by the shared library. */
interface PinnedServer {
  id: string;
  name: string;
  type: string;
  visible: boolean;
  shared?: boolean;
  [key: string]: unknown;
}

export interface McpTestState {
  busy: boolean;
  ok: boolean | null;
  msg: string;
  tools: number;
  ms: number;
  /** Names of the tools the last successful test listed. */
  names: string[];
}

type McpStateKind = "ok" | "err" | "none" | "busy";

type McpPreset = Pick<McpForm, "name" | "type" | "auth_mode" | "auth_user" | "headers" | "env"> &
  Partial<Pick<McpForm, "url" | "command">>;

const MCP_PRESETS: Readonly<Record<string, McpPreset>> = {
  jenkins: {
    name: "Jenkins",
    type: "sse",
    auth_mode: "basic",
    auth_user: "",
    headers: [],
    env: [],
  },
  wikijs: {
    name: "Wiki.js",
    type: "http",
    auth_mode: "bearer",
    auth_user: "",
    headers: [{ name: "X-API-Key", value: "", has_value: false }],
    env: [],
  },
};

export const MCP_TEMPLATES: readonly { key: string; label: string; type: string }[] = Object.entries(
  MCP_PRESETS,
).map(([preset, r]) => ({ key: preset, label: r.name, type: r.type }));
const PRESET_URLS = {
  jenkins: "settings:mcp.preset.jenkins_url",
  wikijs: "settings:mcp.preset.wikijs_url",
} as const satisfies Record<string, TextKey>;
/** Label of a server type: HTTP and SSE are protocol names, `stdio` reads "Local". */
export const mcpTypeLabel = (type: string): string =>
  type === "stdio" ? t("settings:mcp.type.local") : type === "http" ? "HTTP" : type === "sse" ? "SSE" : type;
/** Type an address points to: one ending in /sse is SSE, any other Streamable HTTP. */
export const mcpTypeFromUrl = (url: string): "http" | "sse" =>
  /\/sse\/?(?:[?#].*)?$/i.test(url.trim()) ? "sse" : "http";
/** Name proposed from the host: « https://mcp.gitea.example.com/mcp » gives « Gitea ». */
export function mcpNameFromUrl(url: string): string {
  const text = url.trim();
  if (!URL.canParse(text)) return "";
  const host = new URL(text).hostname;
  const label = host.split(".").find((l) => l && !/^(mcp|www|api|\d+)$/i.test(l)) ?? "";
  return label.charAt(0).toUpperCase() + label.slice(1);
}
/** Part of a template address to replace, in capitals: « VOTRE-JENKINS ». */
const placeholderOf = (url: string): string => /\b[A-Z]{2,}(?:-[A-Z]{2,})+\b/.exec(url)?.[0] ?? "";
export const MCP_ICONS: Readonly<Record<string, string>> = {
  http: "ph-globe",
  sse: "ph-broadcast",
  stdio: "ph-terminal-window",
};

const emptyForm = (scope: McpScope = "personal"): McpForm => ({
  scope,
  id: "",
  name: "",
  type: "http",
  url: "",
  command: "",
  auth_mode: "",
  auth_user: "",
  auth_secret: "",
  has_auth: false,
  headers: [],
  env: [],
  enabled: true,
  secret_error: "",
});

/** Pairs read from the server: the value is never returned; a field left empty leaves it unchanged. */
const emptyPairs = (src: readonly { name?: string; has_value?: boolean }[] | undefined): McpPair[] =>
  (src ?? []).map((p) => ({ name: p.name || "", value: "", has_value: !!p.has_value }));

/** Named entries of a pair list, ready to send; rows without a name are dropped. */
function pairPayload(paires: readonly McpPair[] | undefined): { name: string; value: string }[] {
  return (paires ?? [])
    .filter((p) => (p.name || "").trim())
    .map((p) => ({ name: p.name.trim(), value: p.value || "" }));
}

function formFrom(srv: Partial<McpServer> | ServeurPartage, scope: McpScope): McpForm {
  return {
    scope,
    id: String(srv.id ?? ""),
    name: srv.name || "",
    type: srv.type || "sse",
    url: srv.url || "",
    command: srv.command || "",
    auth_mode: srv.auth_mode || "",
    auth_user: srv.auth_user || "",
    auth_secret: "",
    has_auth: !!srv.has_auth,
    headers: emptyPairs(srv.headers),
    env: emptyPairs(srv.env),
    enabled: "enabled" in srv ? srv.enabled !== false : true,
    secret_error: typeof srv.secret_error === "string" ? srv.secret_error : "",
  };
}

const snapshotOf = (f: McpForm | null): string => (f ? JSON.stringify(f) : "");
/** What « Test » exercises, without any secret value: used to stale a result. */
const fingerprint = (f: McpForm): string =>
  JSON.stringify([
    f.type,
    f.url,
    f.command,
    f.auth_mode,
    f.auth_user,
    f.headers.map((p) => p.name),
    f.env.map((p) => p.name),
  ]);

/** Missing required fields, by field name (shown under the field); a template placeholder left in the address counts. */
export function mcpFormErrors(f: McpForm, placeholder = ""): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.name.trim()) e["name"] = t("settings:mcp.errors.name_required");
  if (f.type === "stdio") {
    if (!f.command.trim()) e["command"] = t("settings:mcp.errors.command_required");
  } else if (!f.url.trim()) e["url"] = t("settings:mcp.errors.address_required");
  else if (placeholder && f.url.includes(placeholder))
    e["url"] = t("settings:mcp.errors.replace_placeholder", { token: placeholder });
  return e;
}

/** Short or long label of the last test; « 0 errors » stays neutral, only the failure is coloured. */
export function mcpTestSummary(
  test: McpTestState | undefined,
  long = false,
): { kind: McpStateKind; text: string } {
  if (test?.busy) return { kind: "busy", text: t("settings:mcp.test.running") };
  if (!test || test.ok === null) return { kind: "none", text: t("settings:mcp.test.not_tested") };
  if (test.ok) {
    const tools = t("settings:mcp.test.tools", { count: test.tools });
    return {
      kind: "ok",
      text: long ? t("settings:mcp.test.tools_ms", { tools, ms: test.ms }) : tools,
    };
  }
  return {
    kind: "err",
    text: long ? t("settings:mcp.test.failed_detail", { message: test.msg }) : t("settings:mcp.test.failed"),
  };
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

/** Server without secret value, `has_auth` / `has_value` flags set as the core would return them. */
function withoutSecrets(srv: McpServer): McpServer {
  const { auth_secret, ...rest } = srv;
  const mask = (l: readonly McpPair[] | undefined): McpPair[] | undefined =>
    l?.map((p) => ({ name: p.name, value: "", has_value: !!p.value || !!p.has_value }));
  return {
    ...rest,
    has_auth: !!auth_secret || !!srv.has_auth,
    headers: mask(srv.headers),
    env: mask(srv.env),
  };
}

export function mcpAddPair(form: McpForm | null, kind: "headers" | "env"): void {
  if (!form || form[kind].length >= MAX_PAIRS) return;
  form[kind].push({ name: "", value: "", has_value: false });
}

export function mcpRemovePair(form: McpForm | null, kind: "headers" | "env", idx: number): void {
  form?.[kind].splice(idx, 1);
}

export function createMcp(
  vue: VueApi,
  settings: Ref<AppSettings>,
  config: Ref<ChatConfig>,
  ctx: SettingsContext,
  persistence: Persistence,
) {
  const { computed, ref } = vue;
  const { showToast, http } = ctx;
  const showMcpManagerModal = ref(false);
  const mcpSel: Ref<string | null> = ref(null);
  const mcpForm: Ref<McpForm | null> = ref(null);
  const mcpOrig = ref("");
  const mcpGuard: Ref<string | null> = ref(null);
  const mcpConfirming = ref(false);
  const mcpErrors: Ref<Record<string, string>> = ref({});
  const mcpError = ref("");
  const mcpBusy = ref(false);
  const mcpFlash = ref("");
  const mcpTests: Ref<Record<string, McpTestState>> = ref({});
  const mcpSearch = ref("");
  /** Name and type that still follow the address, until the person sets their own. */
  const mcpAuto = ref({ name: false, type: false });
  const mcpPlaceholder = ref("");
  const sharedMcpServers: Ref<ServeurPartage[]> = ref([]);
  let flashTimer: ReturnType<typeof setTimeout> | null = null;
  const inFlightTests = new Map<number, string | null>();
  const testedConfig: Record<string, string> = {};
  let testNumber = 0;

  /** Redirects in-flight tests (and the tested config) from one key to another; `null` drops them. */
  function retargetTests(source: string, dest: string | null): void {
    for (const [n, key] of inFlightTests) if (key === source) inFlightTests.set(n, dest);
    const c = testedConfig[source];
    delete testedConfig[source];
    if (dest && c !== undefined) testedConfig[dest] = c;
  }

  const mcpDirty = computed(() => !!mcpForm.value && snapshotOf(mcpForm.value) !== mcpOrig.value);
  const matches = (s: { name?: string; url?: string; command?: string; type?: string }): boolean => {
    const q = mcpSearch.value.trim().toLowerCase();
    return !q || [s.name, s.url, s.command, s.type].filter(Boolean).join(" ").toLowerCase().includes(q);
  };
  const mcpPersonalList = computed(() => (settings.value.mcp_servers ?? []).filter(matches));
  const mcpSharedList = computed(() => sharedMcpServers.value.filter(matches));

  async function loadSharedMcpServers(): Promise<void> {
    const r = await http.request("/api/mcp/shared-servers", {}, { schema: schemaReponseServeursPartages });
    if (r.type === "ok") {
      sharedMcpServers.value = r.value.servers;
      return;
    }
    const message = failureMessage(r, t("settings:mcp.errors.library_unavailable"));
    if (message !== null) showToast(message, "error");
  }

  const isSharedVisible = (id: string): boolean => (settings.value.shared_mcp_visible ?? []).includes(id);

  /** Single projection of the shared library into the « server » shape of the MCP panel. */
  const visibleSharedServers = computed(() =>
    sharedMcpServers.value
      .filter((s) => s.enabled && isSharedVisible(s.id))
      .map((s) => ({ id: s.id, name: s.name, type: s.type, visible: true, shared: true })),
  );
  const pinnedServers = computed<PinnedServer[]>(() => [
    ...(settings.value.mcp_servers ?? []).filter((s) => s.visible),
    ...visibleSharedServers.value,
  ]);
  const agentMcpChoices = computed<PinnedServer[]>(() => [
    ...(settings.value.mcp_servers ?? []),
    ...visibleSharedServers.value,
  ]);

  const removeActive = (id: string): void => {
    config.value.active_mcp_ids = (config.value.active_mcp_ids ?? []).filter((x) => x !== id);
  };

  async function toggleSharedVisibility(id: string): Promise<void> {
    const visibleIds = settings.value.shared_mcp_visible ?? (settings.value.shared_mcp_visible = []);
    const before = [...visibleIds];
    const activeBefore = cloneValue(config.value.active_mcp_ids ?? []);
    const i = visibleIds.indexOf(id);
    if (i >= 0) {
      visibleIds.splice(i, 1);
      removeActive(id);
    } else {
      visibleIds.push(id);
    }
    await persistence.persistKeys(["shared_mcp_visible"], {
      rollback: () => {
        settings.value.shared_mcp_visible = before;
        config.value.active_mcp_ids = activeBefore;
      },
    });
  }

  async function toggleServerVisibility(id: string): Promise<void> {
    const srv = settings.value.mcp_servers?.find((s) => s.id === id);
    if (!srv) return;
    const activeBefore = cloneValue(config.value.active_mcp_ids ?? []);
    srv.visible = !srv.visible;
    if (!srv.visible) removeActive(srv.id);
    await persistence.persistKeys(["mcp_servers"], {
      rollback: () => {
        srv.visible = !srv.visible;
        config.value.active_mcp_ids = activeBefore;
      },
    });
  }

  const mcpIsPinned = (scope: McpScope, id: string): boolean =>
    scope === "personal"
      ? !!settings.value.mcp_servers?.find((s) => s.id === id)?.visible
      : isSharedVisible(id);

  async function mcpTogglePanel(): Promise<void> {
    const f = mcpForm.value;
    if (!f?.id) return;
    await (f.scope === "personal" ? toggleServerVisibility(f.id) : toggleSharedVisibility(f.id));
  }

  /** Toggles the id in the active list; the per-chat state is pushed by the MCP panel watcher. */
  function activateExternalServer(id: string): void {
    if (!config.value.active_mcp_ids) config.value.active_mcp_ids = [];
    const i = config.value.active_mcp_ids.indexOf(id);
    if (i > -1) config.value.active_mcp_ids.splice(i, 1);
    else config.value.active_mcp_ids.push(id);
  }

  /** Loads the selection (« p:<id> », « s:<id> » or NEW_KEY) into the detail. */
  function load(key: string | null): void {
    mcpSel.value = key;
    mcpConfirming.value = false;
    mcpGuard.value = null;
    mcpErrors.value = {};
    mcpError.value = "";
    mcpFlash.value = "";
    retargetTests(NEW_KEY, null);
    delete mcpTests.value[NEW_KEY];
    mcpAuto.value = { name: key === NEW_KEY, type: key === NEW_KEY };
    mcpPlaceholder.value = "";
    const id = key ? key.slice(2) : "";
    if (key === NEW_KEY) mcpForm.value = emptyForm();
    else if (key?.startsWith("p:")) {
      const srv = settings.value.mcp_servers?.find((s) => s.id === id);
      mcpForm.value = srv ? formFrom(srv, "personal") : null;
    } else if (key?.startsWith("s:")) {
      const srv = sharedMcpServers.value.find((s) => s.id === id);
      mcpForm.value = srv ? formFrom(srv, "shared") : null;
    } else mcpForm.value = null;
    mcpOrig.value = key === NEW_KEY ? snapshotOf(emptyForm()) : snapshotOf(mcpForm.value);
  }

  const firstKey = (): string => {
    const p = settings.value.mcp_servers?.[0];
    return p ? `p:${p.id}` : NEW_KEY;
  };

  /** Changes the selection; an entry in progress goes through the guard first. */
  function mcpSelect(key: string): void {
    if (key === mcpSel.value || mcpBusy.value) return;
    if (mcpDirty.value) {
      mcpGuard.value = key;
      return;
    }
    load(key);
  }

  const mcpNew = (): void => mcpSelect(NEW_KEY);

  function mcpApplyTemplate(key: string): void {
    const p = MCP_PRESETS[key];
    const f = mcpForm.value;
    if (!p || !f || f.id) return;
    Object.assign(f, emptyForm(f.scope), cloneValue(p));
    f.url = t(PRESET_URLS[key as keyof typeof PRESET_URLS]);
    mcpPlaceholder.value = placeholderOf(f.url);
    mcpAuto.value = { name: false, type: false };
    mcpErrors.value = {};
  }

  function mcpSetType(type: string): void {
    const f = mcpForm.value;
    if (!f || type === "stdio") return;
    f.type = type;
    mcpAuto.value.type = false;
    mcpErrors.value = {};
  }

  /** Address typed: the type, and the name of a new server, follow it until the person sets them. */
  function mcpSetUrl(url: string): void {
    const f = mcpForm.value;
    if (!f) return;
    f.url = url;
    if (mcpAuto.value.type) f.type = mcpTypeFromUrl(url);
    if (mcpAuto.value.name) f.name = mcpNameFromUrl(url);
    mcpClearError("url");
  }

  function mcpSetName(name: string): void {
    const f = mcpForm.value;
    if (!f) return;
    f.name = name;
    mcpAuto.value.name = false;
    mcpClearError("name");
  }

  /** Scope of a new server. */
  function mcpSetScope(scope: McpScope): void {
    const f = mcpForm.value;
    if (!f || f.id) return;
    f.scope = scope;
  }

  const mcpClearError = (field: string): void => {
    if (mcpErrors.value[field]) delete mcpErrors.value[field];
  };

  function serverBody(f: McpForm): Record<string, unknown> {
    return {
      name: f.name.trim(),
      type: f.type || "sse",
      url: f.url.trim(),
      command: f.command.trim(),
      auth_mode: f.auth_mode || "",
      auth_user: f.auth_user || "",
      auth_secret: f.auth_secret || "",
      headers: pairPayload(f.headers),
      env: pairPayload(f.env),
    };
  }

  // After a save: the local copy held the secrets typed; the core's view (or else the redacted copy) replaces it.
  async function rereadPersonalServers(): Promise<void> {
    const r = await http.request("/api/settings", {}, { schema: mcpSettingsSchema });
    const read = r.type === "ok" ? normalizeMcpServers(r.value.mcp_servers) : null;
    if (r.type !== "ok") log.warn("[settings] MCP servers reread failed, redacted local copy kept", r.type);
    const own = read ?? (settings.value.mcp_servers ?? []).map(withoutSecrets);
    settings.value.mcp_servers = own;
    persistence.updateSnapshot((s) => {
      s["mcp_servers"] = cloneValue(own);
    });
  }

  async function savePersonal(f: McpForm): Promise<string | null> {
    if (!settings.value.mcp_servers) settings.value.mcp_servers = [];
    const list = settings.value.mcp_servers;
    const i = f.id ? list.findIndex((s) => s.id === f.id) : -1;
    const prev = i >= 0 ? list[i] : undefined;
    const local = f.type === "stdio";
    const srv: McpServer = {
      name: f.name.trim(),
      type: f.type,
      url: local ? "" : f.url.trim(),
      command: local ? f.command.trim() : "",
      visible: prev ? prev.visible !== false : true,
      id: prev?.id ?? `server_${Date.now()}`,
    };
    if (!local) {
      const mode = (f.auth_mode || "").trim();
      srv.auth_mode = mode;
      if (mode === "basic" || mode === "header") srv.auth_user = f.auth_user || "";
      if (mode && f.auth_secret) srv.auth_secret = f.auth_secret;
      srv.headers = pairPayload(f.headers) as McpPair[];
    } else {
      srv.env = pairPayload(f.env) as McpPair[];
    }
    const before = cloneValue(list);
    if (i >= 0) list[i] = srv;
    else list.push(srv);
    const ok = await persistence.persistKeys(["mcp_servers"], {
      rollback: () => {
        settings.value.mcp_servers = before;
      },
    });
    if (!ok) return null;
    await rereadPersonalServers();
    return srv.id;
  }

  async function savePublished(f: McpForm): Promise<string | null> {
    const url = f.id ? "/api/mcp/shared-servers/" + encodeURIComponent(f.id) : "/api/mcp/shared-servers";
    const r = await http.request(
      url,
      { method: f.id ? "PUT" : "POST" },
      { json: { ...serverBody(f), enabled: f.enabled }, schema: schemaReponseServeurPartage },
    );
    if (r.type === "ok" || r.type === "invalid") {
      // The core's response is authoritative if rereading the library fails.
      if (r.type === "ok") {
        const srv = r.value.server;
        const i = sharedMcpServers.value.findIndex((x) => x.id === srv.id);
        if (i >= 0) sharedMcpServers.value[i] = srv;
        else sharedMcpServers.value.push(srv);
      }
      await loadSharedMcpServers();
      return r.type === "ok" ? r.value.server.id : f.id || null;
    }
    mcpError.value =
      failureMessage(r, t("settings:mcp.errors.publish_refused"), {
        detail: true,
        network: t("settings:errors.network"),
        unconfirmed: t("settings:mcp.errors.publish_unconfirmed"),
      }) ?? "";
    return null;
  }

  function flash(text: string): void {
    mcpFlash.value = text;
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      mcpFlash.value = "";
    }, FLASH_MS);
  }

  /** Saves the detail (personal or published) then reloads it from the source; true if done. */
  async function mcpSave(): Promise<boolean> {
    const f = mcpForm.value;
    if (!f || mcpBusy.value) return false;
    mcpErrors.value = mcpFormErrors(f, mcpPlaceholder.value);
    mcpError.value = "";
    if (Object.keys(mcpErrors.value).length) return false;
    const fresh = !f.id;
    mcpBusy.value = true;
    try {
      const id = f.scope === "personal" ? await savePersonal(f) : await savePublished(f);
      if (!id) return false;
      const keyBefore = fresh ? NEW_KEY : id;
      if (testedConfig[keyBefore] === fingerprint(f)) {
        retargetTests(keyBefore, id);
        const trial = mcpTests.value[keyBefore];
        if (trial) mcpTests.value[id] = trial;
      } else {
        retargetTests(keyBefore, null);
        delete mcpTests.value[id];
      }
      load(`${f.scope === "personal" ? "p" : "s"}:${id}`);
      flash(
        fresh
          ? t(f.scope === "shared" ? "settings:mcp.flash.published" : "settings:mcp.flash.added")
          : t("common:states.saved"),
      );
      return true;
    } finally {
      mcpBusy.value = false;
    }
  }

  /** Tests the configuration as typed, without saving it; empty secret = the one already stored. */
  async function mcpRunTest(): Promise<void> {
    const f = mcpForm.value;
    if (!f) return;
    const key = f.id || NEW_KEY;
    const body = serverBody(f);
    if (f.scope === "shared") body["shared"] = true;
    if (f.id) body["id"] = f.id;
    const n = ++testNumber;
    inFlightTests.set(n, key);
    testedConfig[key] = fingerprint(f);
    mcpTests.value[key] = { busy: true, ok: null, msg: "", tools: 0, ms: 0, names: [] };
    let state: McpTestState;
    const r = await http.request(
      "/api/mcp/test",
      { method: "POST" },
      { json: body, schema: schemaReponseTestMcp },
    );
    if (r.type === "ok")
      state = r.value.ok
        ? {
            busy: false,
            ok: true,
            msg: "",
            tools: r.value.tools.length,
            ms: r.value.ms,
            names: r.value.tools,
          }
        : {
            busy: false,
            ok: false,
            msg: r.value.error || t("settings:mcp.test.failed"),
            tools: 0,
            ms: 0,
            names: [],
          };
    else if (r.type === "invalid")
      state = { busy: false, ok: false, msg: t("settings:mcp.test.failed"), tools: 0, ms: 0, names: [] };
    else if (r.type === "rejected" || r.type === "forbidden" || r.type === "conflict")
      state = {
        busy: false,
        ok: false,
        msg:
          failureMessage(r, t("settings:mcp.test.refused"), { detail: true }) ??
          t("settings:mcp.test.request_failed"),
        tools: 0,
        ms: 0,
        names: [],
      };
    else if (r.type === "server")
      state = { busy: false, ok: false, msg: legacyErrorMessage(r), tools: 0, ms: 0, names: [] };
    else
      state = {
        busy: false,
        ok: false,
        msg: t("settings:mcp.test.request_failed"),
        tools: 0,
        ms: 0,
        names: [],
      };
    const target = inFlightTests.get(n);
    inFlightTests.delete(n);
    if (target) mcpTests.value[target] = state;
  }

  const mcpRequestDelete = (): void => {
    mcpConfirming.value = true;
  };
  const mcpCancelDelete = (): void => {
    mcpConfirming.value = false;
  };

  /** Deletes the selection (personal or published server), confirmed inline. */
  async function mcpDelete(): Promise<void> {
    const key = mcpSel.value;
    if (!key || mcpBusy.value) return;
    const id = key.slice(2);
    mcpBusy.value = true;
    try {
      if (key.startsWith("p:")) {
        const before = cloneValue(settings.value.mcp_servers ?? []);
        const activeBefore = cloneValue(config.value.active_mcp_ids ?? []);
        settings.value.mcp_servers = (settings.value.mcp_servers ?? []).filter((s) => s.id !== id);
        removeActive(id);
        const ok = await persistence.persistKeys(["mcp_servers"], {
          rollback: () => {
            settings.value.mcp_servers = before;
            config.value.active_mcp_ids = activeBefore;
          },
        });
        if (!ok) return;
      } else {
        const r = await http.request("/api/mcp/shared-servers/" + encodeURIComponent(id), {
          method: "DELETE",
        });
        if (r.type !== "ok") {
          const message = failureMessage(r, t("settings:mcp.errors.delete_refused"), {
            detail: true,
            unconfirmed: t("settings:mcp.errors.delete_unconfirmed"),
          });
          if (message !== null) showToast(message, "error");
          return;
        }
        await loadSharedMcpServers();
      }
      delete mcpTests.value[id];
      load(firstKey());
    } catch {
      showToast(t("common:errors.network"), "error");
    } finally {
      mcpBusy.value = false;
      mcpConfirming.value = false;
    }
  }

  function closePanel(): void {
    showMcpManagerModal.value = false;
    try {
      const snap = asObject(JSON.parse(persistence.snapshot.value || "{}"));
      if (JSON.stringify(settings.value.mcp_servers ?? []) !== JSON.stringify(snap["mcp_servers"] ?? [])) {
        void persistence.persistKeys(["mcp_servers"]);
      }
    } catch (err) {
      log.warn("[settings] settings snapshot unreadable", err);
    }
    mcpForm.value = null;
    mcpSel.value = null;
    mcpOrig.value = "";
    mcpGuard.value = null;
    mcpConfirming.value = false;
  }

  /** Discards the entry and carries on with the action the guard held. */
  function mcpDiscard(): void {
    if (mcpBusy.value) return;
    const guard = mcpGuard.value;
    mcpGuard.value = null;
    if (guard === "close") closePanel();
    else if (guard) load(guard);
  }

  async function mcpGuardSave(): Promise<void> {
    if (mcpBusy.value) return;
    const guard = mcpGuard.value;
    mcpGuard.value = null;
    if (!(await mcpSave())) return;
    if (guard === "close") closePanel();
    else if (guard) load(guard);
  }

  function openMcpManager(): void {
    showMcpManagerModal.value = true;
    if (!mcpSel.value) load(firstKey());
    void loadSharedMcpServers();
  }

  /** Esc, close button or veil: closes the guard or the confirmation first, keeps an entry in progress. */
  function closeMcpManager(): void {
    if (mcpBusy.value) return;
    if (mcpGuard.value) mcpGuard.value = null;
    else if (mcpConfirming.value) mcpConfirming.value = false;
    else if (mcpDirty.value) mcpGuard.value = "close";
    else closePanel();
  }

  return {
    showMcpManagerModal,
    openMcpManager,
    closeMcpManager,
    mcpSel,
    mcpForm,
    mcpDirty,
    mcpGuard,
    mcpConfirming,
    mcpErrors,
    mcpError,
    mcpBusy,
    mcpFlash,
    mcpTests,
    mcpSearch,
    mcpAuto,
    mcpPlaceholder,
    mcpPersonalList,
    mcpSharedList,
    sharedMcpServers,
    pinnedServers,
    agentMcpChoices,
    loadSharedMcpServers,
    isSharedVisible,
    mcpIsPinned,
    mcpTogglePanel,
    activateExternalServer,
    mcpSelect,
    mcpNew,
    mcpApplyTemplate,
    mcpSetType,
    mcpSetScope,
    mcpSetUrl,
    mcpSetName,
    mcpClearError,
    mcpAddPair,
    mcpRemovePair,
    mcpSave,
    mcpRunTest,
    mcpRequestDelete,
    mcpCancelDelete,
    mcpDelete,
    mcpDiscard,
    mcpGuardSave,
  };
}

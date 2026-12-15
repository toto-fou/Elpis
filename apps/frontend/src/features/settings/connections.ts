// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/connections.ts — Settings › Secrets › MCP tokens: tool tokens (`/api/tokens*`) and authorized OAuth applications. */
import {
  schemaReponseAutorisationsOauth,
  schemaReponseJetonCree,
  schemaReponseJetons,
} from "@elpis/contracts";
import type { AutorisationOauth, Jeton, ReponseJetons } from "@elpis/contracts";
import { ref } from "vue";
import type { Ref } from "vue";

import { formatDate } from "../../platform/format";
import type { HttpClient } from "../../platform/http/client";
import { valueOrNull } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";
import { t } from "../../platform/i18n";

interface ConfigBlock {
  id: string;
  label: string;
  lang: string;
  text: string;
}

interface TokenForm {
  kind: string;
  name: string;
  families: Record<string, boolean>;
  days: number | string | null;
}

interface ConnectionsState {
  tokens: Jeton[];
  policy: ReponseJetons["policy"] | null;
  bridgeUrl: string;
  toolsUrl: string;
  /** List received from the server: before that, nothing is said to be « disabled ». */
  loaded: boolean;
  form: TokenForm | null;
  reveal: { token: string; item: Jeton } | null;
  tab: string;
  busy: boolean;
  error: string;
  grants: AutorisationOauth[];
  oauthEnabled: boolean;
}

interface ConnectionsContext {
  showToast?(message: string, type?: string): void;
  openConfirm?(title: string, message: string, danger: boolean, label: string): Promise<boolean>;
}

/** Product names of the clients a token can configure (data, not translated). */
const CLIENT_NAMES = {
  mcp: "MCP",
  vscode: "VS Code",
  opencode: "opencode",
  openapi: "OpenAPI",
  curl: "curl",
} as const;

/** Configuration blocks ready to copy for a token (or the placeholder); pure. */
export function buildBlocks(
  token: string | null | undefined,
  families: readonly string[] | null | undefined,
  bridgeUrl: string,
  toolsUrl: string,
): ConfigBlock[] {
  const tok = token || t("settings:tokens.config.placeholder");
  const fams = (families ?? []).filter(Boolean);
  const auth = { Authorization: "Bearer " + tok };
  const mcp: Record<string, unknown> = {};
  const vscode: Record<string, unknown> = {};
  const oc: Record<string, unknown> = {};
  for (const f of fams) {
    const url = bridgeUrl + "/" + f;
    mcp["elpis-" + f] = { type: "http", url, headers: auth };
    vscode["elpis-" + f] = { type: "http", url, headers: auth };
    oc["elpis-" + f] = { type: "remote", url, enabled: true, headers: auth };
  }
  const f0 = fams[0] ?? "fs";
  return [
    { id: "mcp", label: CLIENT_NAMES.mcp, lang: "json", text: JSON.stringify({ mcpServers: mcp }, null, 2) },
    {
      id: "vscode",
      label: CLIENT_NAMES.vscode,
      lang: "json",
      text: JSON.stringify({ servers: vscode }, null, 2),
    },
    {
      id: "opencode",
      label: CLIENT_NAMES.opencode,
      lang: "json",
      text: JSON.stringify({ mcp: oc }, null, 2),
    },
    {
      id: "openapi",
      label: CLIENT_NAMES.openapi,
      lang: "text",
      text: fams
        .map((f) => t("settings:tokens.config.openapi_entry", { url: toolsUrl + "/" + f, token: tok }))
        .join("\n\n"),
    },
    {
      id: "curl",
      label: CLIENT_NAMES.curl,
      lang: "shell",
      text: 'curl -s -H "Authorization: Bearer ' + tok + '" \\\n  ' + toolsUrl + "/" + f0 + "/openapi.json",
    },
  ];
}

function emptyState(): ConnectionsState {
  return {
    tokens: [],
    policy: null,
    bridgeUrl: "",
    toolsUrl: "",
    loaded: false,
    form: null,
    reveal: null,
    tab: "mcp",
    busy: false,
    error: "",
    grants: [],
    oauthEnabled: false,
  };
}

function detail<T>(r: ApiResult<T>, fallback: string): string {
  if (r.type === "rejected" || r.type === "forbidden" || r.type === "server" || r.type === "conflict") {
    return r.error.detail || fallback;
  }
  return r.type === "invalid" ? fallback : t("settings:errors.network");
}

export function setupConnections(ctx: ConnectionsContext | null | undefined, http: HttpClient) {
  const toast = (m: string, type?: string): void => ctx?.showToast?.(m, type);
  const cnxState: Ref<ConnectionsState> = ref(emptyState());
  const set = (patch: Partial<ConnectionsState>): void => {
    cnxState.value = { ...cnxState.value, ...patch };
  };
  const cnxReset = (): void => {
    cnxState.value = emptyState();
  };
  const json = (body: unknown): RequestInit => ({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  async function loadGrants(): Promise<void> {
    const d = valueOrNull(
      await http.request("/api/oauth/grants", {}, { schema: schemaReponseAutorisationsOauth }),
    );
    if (d) set({ grants: d.items, oauthEnabled: d.enabled });
  }

  async function loadConnections(): Promise<void> {
    const d = valueOrNull(await http.request("/api/tokens", {}, { schema: schemaReponseJetons }));
    if (d) {
      set({
        tokens: d.tokens,
        policy: d.policy,
        bridgeUrl: d.bridge_url,
        toolsUrl: d.tools_url,
        loaded: true,
      });
    }
    await loadGrants();
  }

  async function cnxRevokeGrant(g: AutorisationOauth): Promise<void> {
    const msg = t("settings:tokens.grant.remove_message", { name: g.client_name });
    if (
      ctx?.openConfirm &&
      !(await ctx.openConfirm(
        t("settings:tokens.grant.remove_title"),
        msg,
        true,
        t("settings:tokens.grant.remove"),
      ))
    )
      return;
    const r = await http.request("/api/oauth/grants/" + encodeURIComponent(g.grant_id), { method: "DELETE" });
    if (r.type === "ok") await loadGrants();
    else toast(t("settings:tokens.grant.remove_failed"), "error");
  }

  function cnxNew(): void {
    const pol = cnxState.value.policy ?? { families: [], max_days: 90 };
    const families: Record<string, boolean> = {};
    for (const f of pol.families) families[f.name] = f.name !== "desktop" && f.name !== "browser";
    const days = pol.max_days ? Math.min(30, pol.max_days) : 30;
    set({ form: { kind: "tools", name: "", families, days }, reveal: null, error: "" });
  }

  const cnxCancel = (): void => set({ form: null, error: "" });

  async function cnxCreate(): Promise<void> {
    const f = cnxState.value.form;
    if (!f || cnxState.value.busy) return;
    const families = Object.keys(f.families).filter((k) => f.families[k]);
    set({ busy: true, error: "" });
    try {
      const r = await http.request(
        "/api/tokens",
        json({ kind: f.kind, name: f.name, families, days: f.days }),
        { schema: schemaReponseJetonCree },
      );
      if (r.type !== "ok") {
        set({ error: detail(r, t("settings:tokens.create_failed")) });
        return;
      }
      const d = r.value;
      set({ form: null, reveal: { token: d.token, item: d.item }, tab: "mcp" });
      await loadConnections();
    } finally {
      set({ busy: false });
    }
  }

  async function cnxRegenerate(item: Jeton): Promise<void> {
    const msg = t("settings:tokens.regenerate_message", { name: item.name });
    if (
      ctx?.openConfirm &&
      !(await ctx.openConfirm(
        t("settings:tokens.regenerate_title"),
        msg,
        false,
        t("settings:tokens.regenerate"),
      ))
    )
      return;
    set({ busy: true });
    try {
      const r = await http.request(
        "/api/tokens/" + encodeURIComponent(String(item.id)) + "/regenerate",
        { method: "POST" },
        { schema: schemaReponseJetonCree },
      );
      if (r.type !== "ok") {
        toast(detail(r, t("settings:tokens.regenerate_failed")), "error");
        return;
      }
      const d = r.value;
      set({ reveal: { token: d.token, item: d.item }, form: null, tab: "mcp" });
      await loadConnections();
    } finally {
      set({ busy: false });
    }
  }

  async function cnxRevoke(item: Jeton): Promise<void> {
    const msg = t("settings:tokens.revoke_message", { name: item.name });
    if (
      ctx?.openConfirm &&
      !(await ctx.openConfirm(t("settings:tokens.revoke_title"), msg, true, t("settings:tokens.revoke")))
    )
      return;
    const r = await http.request("/api/tokens/" + encodeURIComponent(String(item.id)), { method: "DELETE" });
    if (r.type !== "ok") {
      toast(t("settings:tokens.revoke_failed"), "error");
      return;
    }
    if (cnxState.value.reveal?.item.id === item.id) set({ reveal: null });
    await loadConnections();
  }

  const cnxShowConfig = (item: Jeton): void => set({ reveal: { token: "", item }, form: null, tab: "mcp" });
  const cnxCloseReveal = (): void => set({ reveal: null });

  function cnxBlocks(): ConfigBlock[] {
    const rv = cnxState.value.reveal;
    if (!rv) return [];
    return buildBlocks(rv.token, rv.item.families, cnxState.value.bridgeUrl, cnxState.value.toolsUrl);
  }

  async function cnxCopy(text: string): Promise<void> {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      toast(t("common:states.copied"));
    } catch {
      toast(t("settings:tokens.copy_failed"), "error");
    }
  }

  const cnxSchemaHref = (family: string): string => "/api/tokens/schema/" + encodeURIComponent(family);
  function cnxDate(ts: unknown): string {
    if (!ts) return "";
    try {
      return formatDate(Number(ts) * 1000);
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      return "";
    }
  }

  return {
    cnxState,
    cnxReset,
    loadConnections,
    loadGrants,
    cnxRevokeGrant,
    cnxNew,
    cnxCancel,
    cnxCreate,
    cnxRegenerate,
    cnxRevoke,
    cnxShowConfig,
    cnxCloseReveal,
    cnxBlocks,
    cnxCopy,
    cnxSchemaHref,
    cnxDate,
  };
}

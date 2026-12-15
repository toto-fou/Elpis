// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/mcp-tools.ts — console › Models & services › MCP tools: mcp.json manifest (read, reload, export) and OAuth clients. */
import {
  schemaReponseClientsOauth,
  schemaReponseExportManifeste,
  schemaReponseManifesteAdmin,
  schemaReponseRechargementManifeste,
} from "@elpis/contracts";
import { ref } from "vue";
import type { Ref } from "vue";

import type { HttpClient } from "../../platform/http/client";
import { valueOrNull } from "../../platform/http/result";
import { t } from "../../platform/i18n";

type ClientOauth = (typeof schemaReponseClientsOauth)["_output"]["items"][number];
type Manifest = (typeof schemaReponseManifesteAdmin)["_output"]["manifest"];

interface CtxMcpAdmin {
  showToast?(message: string, type?: string): void;
  openConfirm?(title: string, message: string, danger: boolean, label?: string): Promise<boolean>;
}

export function setupAdminMcp(ctx: CtxMcpAdmin | null | undefined, http: HttpClient) {
  const toast = (m: string, type?: string): void => ctx?.showToast?.(m, type);
  const oauthClients: Ref<ClientOauth[]> = ref([]);
  const mcpManifest: Ref<Manifest | null> = ref(null);
  const mcpManifestBusy = ref(false);
  const mcpExportTransport = ref("http");
  const mcpExportToken = ref(false);

  async function loadOauthClients(): Promise<void> {
    const d = valueOrNull(
      await http.request("/api/admin/oauth/clients", {}, { schema: schemaReponseClientsOauth }),
    );
    oauthClients.value = d?.items ?? [];
  }

  async function deleteOauthClient(c: ClientOauth): Promise<void> {
    const ok = await ctx?.openConfirm?.(
      t("admin:connections.mcp.delete_title"),
      t("admin:connections.mcp.delete_body", { name: c.name || c.client_id }),
      true,
      t("common:actions.delete"),
    );
    if (!ok) return;
    const r = await http.request("/api/admin/oauth/clients?client_id=" + encodeURIComponent(c.client_id), {
      method: "DELETE",
    });
    if (r.type !== "ok") {
      toast(t("admin:connections.mcp.delete_failed"), "error");
      return;
    }
    await loadOauthClients();
  }

  async function loadMcpManifest(): Promise<void> {
    const d = valueOrNull(
      await http.request("/api/admin/mcp/manifest", {}, { schema: schemaReponseManifesteAdmin }),
    );
    mcpManifest.value = d ? d.manifest : null;
  }

  async function reloadMcpManifest(): Promise<void> {
    if (mcpManifestBusy.value) return;
    mcpManifestBusy.value = true;
    try {
      const d = valueOrNull(
        await http.request(
          "/api/admin/mcp/manifest/reload",
          { method: "POST" },
          { schema: schemaReponseRechargementManifeste },
        ),
      );
      if (d) {
        const withErrors = d.errors.length > 0;
        toast(
          withErrors
            ? t("admin:connections.mcp.manifest_reloaded_errors")
            : t("admin:connections.mcp.manifest_reloaded"),
          withErrors ? "warning" : "success",
        );
      } else toast(t("admin:connections.mcp.reload_failed"), "error");
    } finally {
      mcpManifestBusy.value = false;
      await loadMcpManifest();
    }
  }

  async function copyMcpExport(): Promise<void> {
    if (mcpManifestBusy.value) return;
    mcpManifestBusy.value = true;
    try {
      const q = new URLSearchParams({
        transport: mcpExportTransport.value,
        with_token: mcpExportToken.value ? "1" : "0",
      });
      const d = valueOrNull(
        await http.request(
          "/api/admin/mcp/manifest/export?" + q.toString(),
          {},
          { schema: schemaReponseExportManifeste },
        ),
      );
      if (!d) {
        toast(t("admin:connections.mcp.export_failed"), "error");
        return;
      }
      await navigator.clipboard.writeText(JSON.stringify({ mcpServers: d.mcpServers }, null, 2));
      const n = Object.keys(d.mcpServers).length;
      if (d.omis.length) {
        toast(
          t("admin:connections.mcp.export_copied_omitted", {
            count: n,
            transport: d.transport,
            omitted: d.omis.join(", "),
          }),
          "warning",
        );
      } else toast(t("admin:connections.mcp.export_copied", { count: n }));
    } catch {
      toast(t("admin:connections.mcp.export_failed"), "error");
    } finally {
      mcpManifestBusy.value = false;
    }
  }

  const mcpManifestRoleLabel = (role: string): string =>
    role === "toolhost"
      ? t("admin:connections.mcp.role.toolhost")
      : role === "app"
        ? t("admin:connections.mcp.role.app")
        : t("admin:connections.mcp.role.external");

  return {
    mcpManifest,
    mcpManifestBusy,
    loadMcpManifest,
    reloadMcpManifest,
    mcpManifestRoleLabel,
    oauthClients,
    loadOauthClients,
    deleteOauthClient,
    mcpExportTransport,
    mcpExportToken,
    copyMcpExport,
  };
}

// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/mcp-tools.ts — console › MCP servers: what mcp.json declares (read, reload, export), and the OAuth clients. */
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
import { copyText } from "../../utils/clipboard";
import type { PageDialogs } from "../../utils/dialogs";
import { pageReader } from "./load-tracking";

type ClientOauth = (typeof schemaReponseClientsOauth)["_output"]["items"][number];
type Manifest = (typeof schemaReponseManifesteAdmin)["_output"]["manifest"];
export type ManifestServer = Manifest["servers"][number];

export function setupAdminMcp(ctx: PageDialogs | null | undefined, http: HttpClient) {
  const toast = (m: string, type?: string): void => ctx?.showToast?.(m, type);
  /** `null` until they are read. */
  const oauthClients: Ref<ClientOauth[] | null> = ref(null);
  const mcpManifest: Ref<Manifest | null> = ref(null);
  const mcpManifestBusy = ref(false);
  const mcpExportTransport = ref("http");
  const mcpExportToken = ref(false);

  const loadOauthClients = pageReader(
    http,
    "loadOauthClients",
    "/api/admin/oauth/clients",
    schemaReponseClientsOauth,
    (reply) => (oauthClients.value = reply.items),
  );

  async function deleteOauthClient(c: ClientOauth): Promise<void> {
    const ok = await ctx?.openConfirm?.(
      t("admin:connections.mcp.delete_title"),
      t("admin:connections.mcp.delete_body", { name: c.name || c.client_id }),
      true,
      t("common:actions.delete"),
    );
    if (!ok) return;
    const r = await http.delete("/api/admin/oauth/clients?client_id=" + encodeURIComponent(c.client_id));
    if (r.type !== "ok") {
      toast(t("admin:connections.mcp.delete_failed"), "error");
      return;
    }
    await loadOauthClients();
  }

  const loadMcpManifest = pageReader(
    http,
    "loadMcpManifest",
    "/api/admin/mcp/manifest",
    schemaReponseManifesteAdmin,
    (reply) => (mcpManifest.value = reply.manifest),
  );

  async function reloadMcpManifest(): Promise<void> {
    if (mcpManifestBusy.value) return;
    mcpManifestBusy.value = true;
    try {
      const d = valueOrNull(
        await http.post("/api/admin/mcp/manifest/reload", undefined, schemaReponseRechargementManifeste),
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
        await http.get("/api/admin/mcp/manifest/export?" + q.toString(), schemaReponseExportManifeste),
      );
      if (!d) {
        toast(t("admin:connections.mcp.export_failed"), "error");
        return;
      }
      if (!(await copyText(JSON.stringify({ mcpServers: d.mcpServers }, null, 2)))) {
        toast(t("admin:connections.mcp.export_failed"), "error");
        return;
      }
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

  return {
    mcpManifest,
    mcpManifestBusy,
    loadMcpManifest,
    reloadMcpManifest,
    oauthClients,
    loadOauthClients,
    deleteOauthClient,
    mcpExportTransport,
    mcpExportToken,
    copyMcpExport,
  };
}
export type AdminMcp = ReturnType<typeof setupAdminMcp>;

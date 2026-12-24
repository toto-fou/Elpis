// SPDX-License-Identifier: MIT
/** apps/toolhost/src/manifest.ts — self-description of the host (`endpoints_view`, `export_mcp_servers` of toolhost/app.py): how a third-party application reaches each family. */
import { trimEndChars } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { StdioFallback } from "@elpis/mcp";

import { HTTP_MOUNT_PATH, SSE_MOUNT_PATH } from "./porte";

export interface HostView {
  readonly host: string;
  readonly port: number;
  /** Served network transports (`http`, `sse`). */
  readonly transports: readonly string[];
  /** Transports of a family; default: `transports`. */
  readonly transportsOf?: (family: string) => readonly string[];
  /** Live families, canonical order. */
  readonly families: readonly string[];
  /** stdio entry point of a family (`main.mjs --stdio --families <f>`). */
  readonly stdio: (family: string) => StdioFallback;
}

/** `endpoints_view`: `{family: {http, sse, stdio}}`; `base_url` = public origin of the host, else that of the bind. */
export function endpointsView(view: HostView, baseUrl = ""): Dict {
  const base = trimEndChars(baseUrl || `http://${view.host}:${view.port}`, "/");
  const out: Dict = {};
  for (const fam of view.families) {
    const row: Dict = {};
    const transports = view.transportsOf?.(fam) ?? view.transports;
    if (transports.includes("http")) row["http"] = `${base}${HTTP_MOUNT_PATH}/${fam}`;
    if (transports.includes("sse")) row["sse"] = `${base}${SSE_MOUNT_PATH}/${fam}`;
    const st = view.stdio(fam);
    row["stdio"] = { command: st.command, args: [...st.args] };
    out[fam] = row;
  }
  return out;
}

/** `export_mcp_servers`: `mcpServers` block ready to paste into another application; the token is never in it. */
export function exportMcpServers(view: HostView, transport = "http", baseUrl = "", prefix = "elpis-"): Dict {
  let t = (transport || "http").trim().toLowerCase();
  if (["streamable-http", "streamable_http", "remote"].includes(t)) t = "http";
  const servers: Dict = {};
  for (const [fam, eps] of Object.entries(endpointsView(view, baseUrl)) as [string, Dict][]) {
    const name = `${prefix}${fam.replaceAll("_", "-")}`;
    if (t === "stdio") servers[name] = view.stdio(fam);
    else if (Object.hasOwn(eps, t) && eps[t])
      servers[name] = { type: t, url: eps[t], headers: { Authorization: "Bearer <jeton de service>" } };
  }
  return { mcpServers: servers };
}

// SPDX-License-Identifier: MIT
/** packages/mcp/src/registre-local.ts — registre déprécié des serveurs MCP locaux (`mcp.local_servers`), façade vers le manifeste. */
import { estDict, lire, poserCle, stripPy, texteNet, veritePy } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { builtinLocalMcp, config } from "@elpis/config";

import { serviceUpstream as serviceUpstreamManifeste } from "./manifeste";

const TRANSPORTS_RESEAU = ["sse", "streamable-http"];
const TRANSPORTS_VALIDES = ["stdio", "sse", "streamable-http"];

function normaliserTransport(raw: unknown): string {
  const t = texteNet(raw).toLowerCase();
  if (["http", "streamable_http", "streamablehttp"].includes(t)) return "streamable-http";
  return TRANSPORTS_VALIDES.includes(t) ? t : "stdio";
}

/** Descripteur brut → forme normalisée, ou `null` s'il est inexploitable. */
function normaliser(name: string, raw: unknown): Dict | null {
  if (!estDict(raw)) return null;
  const d: Dict = { ...raw };
  poserCle(d, "name", name);
  poserCle(d, "transport", normaliserTransport(lire(d, "transport")));
  poserCle(d, "builtin", veritePy(lire(d, "builtin")));
  if (TRANSPORTS_RESEAU.includes(d["transport"] as string)) {
    if (!texteNet(lire(d, "url")) && !d["builtin"]) return null;
  } else if (!texteNet(lire(d, "command")) && !d["builtin"]) return null;
  return d;
}

function integre(): Dict {
  const d: Dict = { ...builtinLocalMcp() };
  poserCle(d, "name", "local-tools");
  poserCle(d, "transport", normaliserTransport(lire(d, "transport")));
  poserCle(d, "builtin", true);
  return d;
}

/** Serveurs MCP locaux déclarés, nom → descripteur : « local-tools » toujours présent, les autres noms s'ajoutent. */
export function localServers(): Record<string, Dict> {
  const out: Record<string, Dict> = { "local-tools": integre() };
  const raw: unknown = config.LOCAL_MCP_SERVERS_RAW;
  if (estDict(raw)) {
    for (const [name, spec] of Object.entries(raw)) {
      if (!stripPy(name) || name === "local-tools") continue;
      const norm = normaliser(stripPy(name), spec);
      if (norm !== null) poserCle(out, stripPy(name), norm);
    }
  }
  return out;
}

/** `(url, jeton)` du service intégré pour le relais `/api/mcp-bridge` (source unique : le manifeste). */
export function serviceUpstream(): [string | null, string] {
  return serviceUpstreamManifeste();
}

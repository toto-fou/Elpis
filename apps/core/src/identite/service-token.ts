// SPDX-License-Identifier: MIT
/** apps/core/src/identite/service-token.ts — service token of the toolhost: the manifest entry's token, else LOCAL_MCP_TOKEN. */
import { bestEffort, texteNet } from "@elpis/common";
import { config } from "@elpis/config";
import { toolhostEntry } from "@elpis/mcp";

function jetonDuManifeste(): string {
  return bestEffort("toolhost manifest token", () => toolhostEntry()?.token) ?? "";
}

/** `_service_token` : jeton de l'entrée toolhost du manifeste, sinon LOCAL_MCP_TOKEN. */
export function jetonServiceDuManifeste(): string {
  return jetonDuManifeste() || texteNet(config.LOCAL_MCP_TOKEN);
}

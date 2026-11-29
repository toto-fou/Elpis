// SPDX-License-Identifier: MIT
/** packages/mcp/src/outils.ts — texte à la Python pour le paquet MCP. */
import { texteOu } from "@elpis/common";

/** `str(x or "")`. */
export function texte(v: unknown): string {
  return texteOu(v, "");
}

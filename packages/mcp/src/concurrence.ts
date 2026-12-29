// SPDX-License-Identifier: MIT
/** packages/mcp/src/concurrence.ts — bornes de délai par signal et course contre une annulation. */
import { DelaiDepasse, dormirMs, journalDe, raisonAnnulation, signalBorne, within } from "@elpis/common";

export { DelaiDepasse, dormirMs as dormir, raisonAnnulation, signalBorne };

/** Course entre une promesse et l'annulation d'un signal ; la panne d'une promesse abandonnée est seulement tracée. */
export function course<T>(promesse: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  promesse.catch((e: unknown) => {
    if (signal?.aborted)
      journalDe("MCP_POOL").debug(
        `abandoned call failed after abort: ${e instanceof Error ? e.name : "error"}`,
      );
  });
  return within(promesse, { signal });
}

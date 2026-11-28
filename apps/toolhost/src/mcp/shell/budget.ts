// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/shell/budget.ts — plancher de débord du shell (`tokens_to_chars_stable(BUDGET.emit_cap_min_tokens)`) lu une fois dans `context_config.json › budgets`. */
import { CHARS_PER_TOKEN, cheminContextConfig, parseContextConfig, readJsonFile } from "@elpis/config";

/** `budgets.emit_cap_min_tokens` read by the schema the core reads it with: 2400 when absent or unreadable. */
export function emitCapMinTokens(contexte: unknown): number {
  return parseContextConfig(contexte).file.budgets.emit_cap_min_tokens;
}

let plancher: number | null = null;

/** Seuil de débord en caractères, figé au premier appel (ratio stable 3,3 : la même sortie déborde toujours pareil). */
export function plancherDebord(): number {
  plancher ??= Math.max(
    0,
    Math.trunc(emitCapMinTokens(readJsonFile(cheminContextConfig())) * CHARS_PER_TOKEN),
  );
  return plancher;
}

/** Oublie le seuil retenu (tests). */
export function oublierPlancherDebord(): void {
  plancher = null;
}

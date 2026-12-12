// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/shell/budget.ts — output budget of the runs in the sandbox (`execute_shell`, `skill_run_script`): inline limit, spill threshold read once from `context_config.json › budgets`, whole output saved under `/work/.tool-output/`, hint to read it. */
import { randomBytes } from "node:crypto";

import type { Dict } from "@elpis/common";
import { CHARS_PER_TOKEN, cheminContextConfig, parseContextConfig, readJsonFile } from "@elpis/config";
import { toContainer } from "@elpis/security";

/** Characters of stdout and of stderr shown inline; beyond, the tail is kept and the output is saved whole. */
export const DEFAULT_MAX_OUTPUT = 20_000;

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

/** Unique part of a tool log name, `<epoch seconds>-<6 hex digits>`: the form the purge matches. */
export function logStamp(): string {
  return `${Math.floor(Date.now() / 1000)}-${randomBytes(3).toString("hex")}`;
}

/** File of `/work` where the whole output of a run is saved when it is too long to show. */
export function spillFile(tool: "shell" | "skill"): string {
  return `.tool-output/${tool}-${logStamp()}.log`;
}

/** Output options of a run for the bridge: inline limit, whole output saved to `spill` (none: `null`) beyond `threshold` characters, binary streams summarized. */
export function spillOptions(
  spill: string | null,
  threshold: number,
): { maxOutput: number; autoSpillRel: string | null; spillOverChars: number; resumerBinaire: true } {
  return {
    maxOutput: DEFAULT_MAX_OUTPUT,
    autoSpillRel: spill,
    spillOverChars: threshold,
    resumerBinaire: true,
  };
}

/** The bridge's save flags (`apercu`, `auto_saved`) turned into `saved_to` and a hint telling where the whole output is and how to read it; a skill script may run without the shell or the file tools, so its hint offers them as options. */
export function noteSavedOutput(
  result: Dict,
  spillRel: string | null,
  stdoutRel: string | null = null,
  tool: "shell" | "skill" = "shell",
): void {
  const shortened = result["apercu"] === true;
  delete result["apercu"];
  const hint = (phrase: string): void => {
    result["hint"] = ((typeof result["hint"] === "string" ? result["hint"] : "") + phrase).trim();
  };
  const lire = (ct: string): string =>
    tool === "shell"
      ? `with read_file(path="${ct}", grep="...") or tail; do not re-run the command just to see more.`
      : `with read_file(path="${ct}", grep="...") or tail in execute_shell, if this session has either; do not run the script again just to see more.`;
  const readTheRest = (ct: string, what: string): string =>
    ` Output shortened to its head and tail — the FULL ${what} was saved to ${ct}. Read the part you need ${lire(ct)}`;
  if (stdoutRel !== null && Object.hasOwn(result, "saved_bytes")) {
    result["saved_to"] = toContainer(stdoutRel);
    if (shortened) hint(readTheRest(toContainer(stdoutRel), "stdout"));
    return;
  }
  const saved = result["auto_saved"] === true;
  delete result["auto_saved"];
  if (!saved || spillRel === null) return;
  const ct = toContainer(spillRel);
  result["saved_to"] = ct;
  hint(
    shortened
      ? readTheRest(ct, "output")
      : result["stdout_binary"] === true || result["stderr_binary"] === true
        ? ""
        : result["truncated"] === true
          ? ` Output truncated — the FULL output was saved to ${ct}. ` +
            (tool === "shell"
              ? "Use read_file with grep/tail on it; do not re-run the command just to see more."
              : `Read it ${lire(ct)}`)
          : ` Full output also saved to ${ct} (the stdout below is COMPLETE — no need to read the file).`,
  );
}

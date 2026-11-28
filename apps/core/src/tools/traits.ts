// SPDX-License-Identifier: MIT
/** apps/core/src/tools/traits.ts — ce qu'un outil fait (sériel, rejouable, lecture seule, mutant), décidé en un seul endroit. */
import { LLAMA_TOOL_SERIAL_PREFIXES } from "../llm/constantes";
import { extractAnnotations, toolInfo, toolPolicy } from "./categories";
import type { ToolDescriptor } from "./tool-descriptor-schema";

export interface ToolTraits {
  readonly serial: boolean;
  readonly replaySafe: boolean;
  readonly readOnly: boolean;
  readonly mutates: boolean;
}

/** Parallélisables, mais un rejeu relancerait l'action (commande, clic…). */
const REPLAY_UNSAFE_PREFIXES = ["execute_shell", "shell_", "run_", "desktop_", "pw_", "browser_"] as const;

function commencePar(nom: string, prefixes: readonly string[]): boolean {
  return prefixes.some((p) => nom.startsWith(p));
}

/** Traits de `name` : l'objet de `list_tools()` fait foi s'il est fourni, sinon le registre ; non déclaré = replis prudents par nom. */
export function toolTraits(name: string | null | undefined, tool: ToolDescriptor | null = null): ToolTraits {
  const nom = (name || "").trim();
  const pol = toolPolicy(nom);
  const readOnly = (tool !== null ? extractAnnotations(tool) : toolInfo(nom)).read_only;
  const prefixe = commencePar(nom, LLAMA_TOOL_SERIAL_PREFIXES);
  const serial = pol.serial ?? prefixe;
  const replaySafe =
    pol.replay_safe ?? (nom !== "" && !serial && !prefixe && !commencePar(nom, REPLAY_UNSAFE_PREFIXES));
  return Object.freeze({
    serial,
    replaySafe,
    readOnly: readOnly === true,
    mutates: readOnly !== undefined ? !readOnly : commencePar(nom.toLowerCase(), LLAMA_TOOL_SERIAL_PREFIXES),
  });
}

// SPDX-License-Identifier: MIT
/** packages/common/src/legacy/json.ts — JSON written as Python's `json.dumps` writes it. */
import { serialize } from "../canonical-json";
import { DecimalJson } from "../json";
import { clesOrdonnees } from "./ordre";

export interface OptionsDumps {
  ensureAscii?: boolean;
  separators?: readonly [string, string];
  allowNan?: boolean;
}

/** The name the frozen zones (desktop, OAuth) and the old HTTP layer import `DecimalJson` by. */
export { DecimalJson as FlottantPy };

/** `float(x)` to write: a whole or non-finite number as `FlottantPy` (as `pyJsonLoads` reads it), any other as it is. */
export function versFlottantPy(x: number): number | DecimalJson {
  return Number.isInteger(x) || !Number.isFinite(x) ? new DecimalJson(x) : x;
}

/** `json.dumps(valeur, …)` de Python ; les clés suivent l'ordre Python retenu (clés entières comprises). */
export function pyJsonDumps(valeur: unknown, options: OptionsDumps = {}): string {
  const [itemSeparator, keySeparator] = options.separators ?? [", ", ": "];
  return serialize(valeur, {
    itemSeparator,
    keySeparator,
    keys: clesOrdonnees,
    nonFinite: options.allowNan ?? true,
    text: (options.ensureAscii ?? true) ? "ascii" : "verbatim",
    refusals: {
      nonFinite: "float value outside JSON",
      circular: "circular reference detected",
      root: "root value not serializable to JSON",
    },
  });
}

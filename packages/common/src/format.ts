// SPDX-License-Identifier: MIT
/** packages/common/src/format.ts — the tool-result wrapper template: named fields and doubled braces only. */

/** Gabarit `str.format` limité à `{tool}`, `{result}` et aux accolades doublées ; tout autre champ lève. */
export function formatGabarit(gabarit: string, champs: Readonly<Record<string, string>>): string {
  return gabarit.replace(/\{\{|\}\}|\{([^{}]*)\}|[{}]/gu, (m, nom: string | undefined) => {
    if (m === "{{") return "{";
    if (m === "}}") return "}";
    if (nom !== undefined && Object.hasOwn(champs, nom)) return champs[nom]!;
    throw new Error(`champ de gabarit non pris en charge : ${m}`);
  });
}

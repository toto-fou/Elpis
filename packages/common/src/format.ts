// SPDX-License-Identifier: MIT
/** packages/common/src/format.ts — the tool-result wrapper template (named fields and doubled braces only) and readable sizes. */

/** Gabarit `str.format` limité à `{tool}`, `{result}` et aux accolades doublées ; tout autre champ lève. */
export function formatGabarit(gabarit: string, champs: Readonly<Record<string, string>>): string {
  return gabarit.replace(/\{\{|\}\}|\{([^{}]*)\}|[{}]/gu, (m, nom: string | undefined) => {
    if (m === "{{") return "{";
    if (m === "}}") return "}";
    if (nom !== undefined && Object.hasOwn(champs, nom)) return champs[nom]!;
    throw new Error(`champ de gabarit non pris en charge : ${m}`);
  });
}

/** Taille en unités binaires (Kio, Mio, Gio, Tio), une décimale sous 10. */
export function tailleLisible(octets: number): string {
  const unites = ["o", "Kio", "Mio", "Gio", "Tio"];
  let v = octets;
  let i = 0;
  while (v >= 1024 && i < unites.length - 1) {
    v /= 1024;
    i += 1;
  }
  const texte =
    v < 10 && i > 0 ? v.toLocaleString("fr-FR", { maximumFractionDigits: 1 }) : String(Math.round(v));
  return `${texte} ${unites[i]}`;
}

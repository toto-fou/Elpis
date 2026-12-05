// SPDX-License-Identifier: MIT
/** apps/core/src/cli/rag.ts — checks of the `rag` command of `./elpis doctor`: Office previews isolation. */
import { configFile } from "@elpis/config";

import type { Sorties } from "./commun";

export type NiveauDiagnostic = "ok" | "warn" | "info";
export interface LigneDiagnostic {
  readonly niveau: NiveauDiagnostic;
  readonly texte: string;
}

/** Aperçus Office sans isolation (`office_preview.isolation = "none"`) : à corriger. */
function office(l: LigneDiagnostic[]): void {
  if (configFile().office_preview.isolation.trim().toLowerCase() === "none")
    l.push({
      niveau: "warn",
      texte:
        'aperçus Office : SANS isolation (office_preview.isolation = "none" : à retirer, bubblewrap requis)',
    });
}

/** `rag` : une ligne « niveau<TAB>texte » par contrôle ; code 1 si un contrôle a échoué. */
export function commandeDiagnosticRag(s: Sorties): number {
  const lignes: LigneDiagnostic[] = [];
  office(lignes);
  for (const x of lignes) s.sortie(`${x.niveau}\t${x.texte.replace(/[\t\n]/gu, " ")}\n`);
  return lignes.some((x) => x.niveau === "warn") ? 1 : 0;
}

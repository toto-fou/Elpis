// SPDX-License-Identifier: MIT
/** apps/core/src/cli/office-doctor.ts — checks of the `office` command of `./elpis doctor`: Office previews isolation. */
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

/** `office`: one "level<TAB>text" line per check; exit code 1 when a check failed. */
export function officeDoctorCommand(s: Sorties): number {
  const lignes: LigneDiagnostic[] = [];
  office(lignes);
  for (const x of lignes) s.sortie(`${x.niveau}\t${x.texte.replace(/[\t\n]/gu, " ")}\n`);
  return lignes.some((x) => x.niveau === "warn") ? 1 : 0;
}

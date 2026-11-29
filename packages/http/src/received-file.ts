// SPDX-License-Identifier: MIT
/** packages/http/src/received-file.ts — champ fichier d'un formulaire multipart (`FichierRecu`) en schéma Zod, et liste d'un champ répété. */
import { z } from "zod";

import type { Formulaire, ValeurFormulaire } from "./multipart";

/** A file part of a multipart form, as `lireFormulaire` gives it: parse `form.get("file")` with it through `parseInput("body", …)`. */
export const receivedFile = z.object({
  filename: z.string(),
  contentType: z.string(),
  chemin: z.string(),
  taille: z.number(),
});

/** Every value of a repeated form field; none at all is an absent field (`undefined`, "champ requis"). */
export function formList(f: Formulaire, nom: string): ValeurFormulaire[] | undefined {
  const valeurs = f.getAll(nom);
  return valeurs.length === 0 ? undefined : valeurs;
}

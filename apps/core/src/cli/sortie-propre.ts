// SPDX-License-Identifier: MIT
/** apps/core/src/cli/sortie-propre.ts — texte imprimé par `auth status` et `auth doctor` : sans caractère de contrôle, identifiants de fournisseur au motif admis. */
import { REGEX_ID_FOURNISSEUR } from "@elpis/contracts";

/** Texte sans caractère de contrôle : rien d'un fichier ou d'une base ne peut commander le terminal. */
export function propre(texte: string): string {
  return texte.replace(/\p{Cc}/gu, "?");
}

/** Identifiant d'un fournisseur aux réglages invalides : imprimé seulement s'il respecte le motif des identifiants, sinon « ? ». */
export function identifiantAffichable(id: string | null): string {
  return id !== null && REGEX_ID_FOURNISSEUR.test(id) ? id : "?";
}

// SPDX-License-Identifier: MIT
/** apps/core/src/rag/chat.ts — third-party text made inert inside a tagged prompt block (the secrets announcement uses it). */
import { neutraliserJetonsRole, neutraliserMarqueursTour } from "@elpis/security";

/** Texte d'un tiers rendu inerte dans un bloc balisé : ni balise, ni jeton de rôle, ni marqueur de tour entre crochets (MiniMax, GLM… : les chevrons sont déjà échappés), ni caractère de contrôle, ni retour à la ligne. */
export function echapperRag(texte: string): string {
  return neutraliserMarqueursTour(
    neutraliserJetonsRole(texte)
      .replace(/[\p{Cc}\u2028\u2029]+/gu, " ")
      .replace(/&/gu, "&amp;")
      .replace(/</gu, "&lt;")
      .replace(/>/gu, "&gt;")
      .replace(/"/gu, "&quot;")
      .replace(/ {2,}/gu, " ")
      .trim(),
  );
}

// SPDX-License-Identifier: MIT
/** apps/core/src/llm/jetons-raisonnement.ts — tokens brûlés à RÉFLÉCHIR : déclarés par le backend, sinon tokenisés, sinon estimés (bornés par la sortie). */
import { countTokensExact, measuredCharsPerToken } from "../context/tokens";
import { journal } from "../journal";
import { currentTarget } from "./cible";

const log = journal("think_tokens");

/** Au-delà, pas de `/tokenize` : l'estimation suffit à un chiffre d'affichage. */
export const TOKENIZE_MAX_CHARS = 400_000;

/** Estimation au ratio chars/token MESURÉ du modèle, plancher 1 pour un texte non vide. */
export function estimateThinkingTokens(
  thinking: string | null | undefined,
  modelId: string | null = null,
): number {
  const texte = thinking || "";
  if (!texte) return 0;
  let ratio: number;
  try {
    ratio = measuredCharsPerToken(modelId);
  } catch {
    ratio = 3.3;
  }
  return Math.max(1, Math.trunc(texte.length / Math.max(1.0, ratio)));
}

/** `[reasoning tokens, estimated]` for ONE turn: the `reasoning` the engine declared, else counted, else estimated; capped by `outputTokens` when it is known; never throws. */
export async function measureThinkingTokens(
  thinking: string | null | undefined,
  options: { modelId?: string | null; reasoning?: number | null; outputTokens?: number } = {},
): Promise<[number, boolean]> {
  const texte = thinking || "";
  const plafond = options.outputTokens ?? 0;
  const borne = (n: number): number => (plafond > 0 ? Math.min(n, plafond) : n);
  const natif = options.reasoning ?? null;
  if (natif !== null) return [borne(natif), false];
  if (!texte.trim()) return [0, false];
  let local: boolean;
  try {
    local = currentTarget().profil.capacites.tokenisation !== null;
  } catch {
    local = false;
  }
  const longueur = texte.length;
  if (local && longueur <= TOKENIZE_MAX_CHARS) {
    try {
      const n = await countTokensExact(texte, options.modelId || null);
      if (typeof n === "number" && n >= 0) return [borne(n), false];
    } catch {
      log.debug("/tokenize indisponible — repli estimé");
    }
  } else if (local) {
    log.debug(
      `raisonnement de ${longueur} chars > ${TOKENIZE_MAX_CHARS} — estimation directe (pas de /tokenize)`,
    );
  }
  return [borne(estimateThinkingTokens(texte, options.modelId ?? null)), true];
}

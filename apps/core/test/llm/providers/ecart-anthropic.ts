// SPDX-License-Identifier: MIT
/** apps/core/test/llm/providers/ecart-anthropic.ts — deliberate deviations from the recorded Python vectors: adaptive thinking requested with tools too (`corpsAnthropicTs`), an error event without message quoted as JSON (`fluxAnthropicTs`). */
type Dict = Record<string, unknown>;

interface StreamOutcome {
  nom: string;
  resultat?: Dict;
  erreur?: { type: string; message: string; statut?: number; corps?: string };
  evenements: unknown[];
}

/** Recorded stream outcome brought to the TS reader: an error event without message is quoted as JSON. */
export function fluxAnthropicTs(c: StreamOutcome): Omit<StreamOutcome, "nom"> {
  if (c.nom === "erreur_inconnue" && c.erreur)
    return {
      ...c,
      erreur: { ...c.erreur, message: c.erreur.message.replace("{'type': 'bizarre'}", '{"type":"bizarre"}') },
    };
  return c;
}

/** Corps Python ramené au TS : avec outils et réflexion demandée, le `thinking` adaptatif du modèle s'ajoute (le budget fixe reste sans outils). */
export function corpsAnthropicTs(
  pense: boolean,
  corps: Dict,
  reflexion: (modele: string, maxTokens: number) => Dict | null,
): Dict {
  if (!pense || !("tools" in corps) || "thinking" in corps) return corps;
  const cfg = reflexion(String(corps["model"]), Number(corps["max_tokens"]));
  return cfg?.["type"] === "adaptive" ? { ...corps, thinking: cfg } : corps;
}

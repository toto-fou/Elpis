// SPDX-License-Identifier: MIT
/** apps/core/test/llm/providers/ecart-anthropic.ts — écart voulu à l'ancien cœur Python : la réflexion adaptative (Claude ≥ 4.6) est demandée aussi avec des outils. */
type Dict = Record<string, unknown>;

interface StreamOutcome {
  nom: string;
  resultat?: Dict;
  erreur?: { type: string; message: string; statut?: number; corps?: string };
  evenements: unknown[];
}

/** Recorded stream outcome brought to the TS reader: an error without message is quoted as JSON, a delta with no open block is a malformed stream. */
export function fluxAnthropicTs(c: StreamOutcome): Omit<StreamOutcome, "nom"> {
  if (c.nom === "erreur_inconnue" && c.erreur)
    return {
      ...c,
      erreur: { ...c.erreur, message: c.erreur.message.replace("{'type': 'bizarre'}", '{"type":"bizarre"}') },
    };
  if (c.nom === "lignes_bizarres")
    return {
      erreur: {
        type: "ProviderEventError",
        message: "Anthropic stream event content_block_delta names no open block",
      },
      evenements: [],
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

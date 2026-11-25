// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/contrat.ts — forme d'une route sous contrat et fabriques `c`, `t`, `flux` partagées par les listes de routes par domaine. */
import type { z } from "zod";

export type Methode = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ContratRoute {
  readonly methode: Methode;
  /** Chemin à la Fastify (`:chat_id`), tel que le core le monte. */
  readonly chemin: string;
  readonly domaine: string;
  readonly corps?: z.ZodType;
  /** Réponse de succès (200, ou `statut`) ; `null` : 204 sans corps. */
  readonly reponse: z.ZodType | null;
  /** Code HTTP de succès quand ce n'est pas 200 (webhook : 202). */
  readonly statut?: number;
}

/** Route de l'hôte : `flux` décrit chaque ligne d'une réponse NDJSON (la réponse JSON est alors nulle). */
export interface ContratToolhost extends ContratRoute {
  readonly flux?: z.ZodType;
}

export function c(
  domaine: string,
  methode: Methode,
  chemin: string,
  reponse: z.ZodType | null,
  corps?: z.ZodType,
): ContratRoute {
  return corps === undefined
    ? { methode, chemin, domaine, reponse }
    : { methode, chemin, domaine, reponse, corps };
}

export function t(
  domaine: string,
  methode: Methode,
  chemin: string,
  reponse: z.ZodType | null,
  corps?: z.ZodType,
): ContratToolhost {
  return c(domaine, methode, chemin, reponse, corps);
}

export function flux(
  domaine: string,
  chemin: string,
  evenements: z.ZodType,
  corps?: z.ZodType,
): ContratToolhost {
  return { ...c(domaine, "POST", chemin, null, corps), flux: evenements };
}

// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/contrat.ts — shape of a route under contract and the `c`, `t`, `flux` factories shared by the per-domain route lists. */
import type { z } from "zod";

export type Methode = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ContratRoute {
  readonly methode: Methode;
  /** Fastify-style path (`:chat_id`), as the core mounts it. */
  readonly chemin: string;
  readonly domaine: string;
  readonly corps?: z.ZodType;
  /** Success response (200, or `statut`); `null`: 204 without a body. */
  readonly reponse: z.ZodType | null;
  /** Success HTTP code when it is not 200 (webhook: 202). */
  readonly statut?: number;
}

/** Tool-host route: `flux` describes each line of an NDJSON response (the JSON response is then null). */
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

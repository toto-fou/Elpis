// SPDX-License-Identifier: MIT
/** packages/http/src/requete.ts — request reading: header, first header of a repeated name, path parameter. */
import type { FastifyRequest } from "fastify";

/** En-tête de ce nom ; le premier s'il arrive en tableau. */
export function entete(requete: FastifyRequest, nom: string): string | undefined {
  const v = requete.headers[nom];
  return Array.isArray(v) ? v[0] : v;
}

/** First header of this name (Node joins duplicates). */
export function premierEntete(requete: FastifyRequest, nom: string): string | undefined {
  const distincts = (requete.raw as { headersDistinct?: Record<string, string[] | undefined> })
    .headersDistinct;
  return distincts?.[nom]?.[0] ?? entete(requete, nom);
}

/** Paramètre de chemin `nom` (`id` par défaut), chaîne vide s'il manque. */
export function parametreChemin(requete: FastifyRequest, nom = "id"): string {
  const brut = (requete.params as Record<string, unknown> | undefined)?.[nom];
  return typeof brut === "string" ? brut : "";
}

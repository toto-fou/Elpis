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

/** First header of this name as received, without the limit of `headersDistinct` on their number. */
export function firstRawHeader(req: FastifyRequest, name: string): string | undefined {
  const raw = req.raw.rawHeaders;
  for (let i = 0; i + 1 < raw.length; i += 2) if (raw[i]?.toLowerCase() === name) return raw[i + 1];
  return undefined;
}

/** Paramètre de chemin `nom` (`id` par défaut), chaîne vide s'il manque. */
export function parametreChemin(requete: FastifyRequest, nom = "id"): string {
  const brut = (requete.params as Record<string, unknown> | undefined)?.[nom];
  return typeof brut === "string" ? brut : "";
}

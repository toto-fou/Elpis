// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/contrat.ts — shape of a route under contract, `contracts` for the per-domain route tables, and the lookup of a request in a registry. */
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

type Reply = ContratRoute["reponse"];
type Row = Reply | [reply: Reply, body: z.ZodType] | Omit<ContratToolhost, "methode" | "chemin" | "domaine">;

/** Routes of a domain by `METHOD /path`: the reply, `[reply, body]`, or named fields when there is a status or a stream. */
export function contracts(
  domaine: string,
  rows: Readonly<Record<`${Methode} /${string}`, Row>>,
): readonly ContratToolhost[] {
  return Object.entries(rows).map(([route, row]) => {
    const [methode, chemin] = route.split(" ") as [Methode, string];
    if (Array.isArray(row)) return { methode, chemin, domaine, reponse: row[0], corps: row[1] };
    return { methode, chemin, domaine, ...(row !== null && "reponse" in row ? row : { reponse: row }) };
  });
}

/** Lookup of the contract of a concrete request (query string ignored); a fixed path wins over a parameterised one. */
export function contractLookup<T extends ContratRoute>(registry: readonly T[]) {
  const patterns = registry.map((r) => {
    const path = r.chemin.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&").replace(/:[^/]+/gu, "[^/]+");
    return { r, re: new RegExp(`^${path}$`, "u"), fixed: !r.chemin.includes(":") };
  });
  return (method: string, url: string): T | undefined => {
    const path = url.split("?")[0] ?? url;
    const found = patterns.filter((p) => p.r.methode === method && p.re.test(path));
    return (found.find((p) => p.fixed) ?? found[0])?.r;
  };
}

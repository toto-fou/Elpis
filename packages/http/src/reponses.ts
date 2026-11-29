// SPDX-License-Identifier: MIT
/** packages/http/src/reponses.ts — JSON reply bodies: the app's serializer (`JSON.stringify`) and the Python-compatible writer `reponseJsonPy` (frozen zones only). */
import { pyJsonDumps } from "@elpis/common";
import type { FastifyReply } from "fastify";

/** Reply body of a returned value: `JSON.stringify`, so NaN and ±Infinity are written `null` and a lone surrogate is escaped; a bigint or a cycle throws (a 500 that names the producer to fix). */
export function serialiserReponse(charge: unknown): string {
  return (JSON.stringify(charge) as string | undefined) ?? "null";
}

/** `JSONResponse` d'une valeur relue par pyJsonLoads (FlottantPy, bigint, ordre Python des clés) : écrite par pyJsonDumps. */
export function reponseJsonPy(
  reponse: FastifyReply,
  valeur: unknown,
  entetes: Readonly<Record<string, string>> = {},
): FastifyReply {
  const texte = pyJsonDumps(valeur, { ensureAscii: false, separators: [",", ":"], allowNan: false });
  if (!texte.isWellFormed()) throw new Error("'utf-8' codec can't encode character: surrogates not allowed");
  return reponse.headers(entetes).type("application/json; charset=utf-8").send(texte);
}

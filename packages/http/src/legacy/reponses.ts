// SPDX-License-Identifier: MIT
/** packages/http/src/legacy/reponses.ts — the Python-compatible JSON reply writer of the frozen zones. */
import { pyJsonDumps } from "@elpis/common/legacy";
import type { FastifyReply } from "fastify";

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

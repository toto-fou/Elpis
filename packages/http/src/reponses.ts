// SPDX-License-Identifier: MIT
/** packages/http/src/reponses.ts — JSON reply bodies: the app's serializer (`JSON.stringify`) and the Python-compatible writers (`reponseJsonPy`, `repondreAnnote`). */
import { clesOrdonnees, estDict, FlottantPy, noterOrdreDesCles, objetNu, pyJsonDumps } from "@elpis/common";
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

/** Réponse d'une route annotée (`-> Dict[str, Any]`) : le modèle de réponse de FastAPI écrit NaN et ±inf en `null` (E19). */
export function nonFinisEnNul(v: unknown): unknown {
  if (v instanceof FlottantPy) return Number.isFinite(v.valeur) ? v : null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (Array.isArray(v)) return v.map(nonFinisEnNul);
  if (!estDict(v)) return v;
  const cles = clesOrdonnees(v);
  const out = objetNu();
  for (const k of cles) out[k] = nonFinisEnNul(v[k]);
  noterOrdreDesCles(out, cles);
  return out;
}

/** `reponseJsonPy` d'une route annotée : NaN et ±inf en `null`. */
export function repondreAnnote(rep: FastifyReply, valeur: unknown): FastifyReply {
  return reponseJsonPy(rep, nonFinisEnNul(valeur));
}

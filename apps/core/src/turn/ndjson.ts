// SPDX-License-Identifier: MIT
/** apps/core/src/turn/ndjson.ts — flux NDJSON des routes de chat : ligne d'événement (`_ndjson_line`) et en-têtes (sortie : `ouvrirFlux` de @elpis/http). */
import { stringifyExactInts } from "@elpis/common";

/** En-têtes de la `StreamingResponse` NDJSON des routes de chat. */
export const ENTETES_NDJSON: Readonly<Record<string, string>> = {
  "content-type": "application/x-ndjson; charset=utf-8",
  "cache-control": "no-cache",
  "x-accel-buffering": "no",
};

/** One event as a line; an integer beyond 2^53 of a call's arguments is written with its digits. */
export function ligneNdjson(ev: unknown): string {
  return stringifyExactInts(ev) + "\n";
}

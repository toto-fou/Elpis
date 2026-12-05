// SPDX-License-Identifier: MIT
/** packages/http/src/reponses.ts — JSON reply bodies: the app's serializer (`JSON.stringify`). */

/** Reply body of a returned value: `JSON.stringify`, so NaN and ±Infinity are written `null` and a lone surrogate is escaped; a bigint or a cycle throws (a 500 that names the producer to fix). */
export function serialiserReponse(charge: unknown): string {
  return (JSON.stringify(charge) as string | undefined) ?? "null";
}

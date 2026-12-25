// SPDX-License-Identifier: MIT
/** packages/common/src/bounded-map.ts — cache entries whose keys come from clients. */

/** Sets an entry and drops the oldest beyond `max`; a key over 1,000 characters is not kept. */
export function setBounded<V>(map: Map<string, V>, key: string, value: V, max = 500): void {
  if (key.length > 1000) return;
  map.delete(key);
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value!);
}

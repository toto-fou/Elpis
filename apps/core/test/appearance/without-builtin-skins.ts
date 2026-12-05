// SPDX-License-Identifier: MIT
/** apps/core/test/appearance/without-builtin-skins.ts — a JSON value without the list entries that are built-in skins: their data belongs to the registry tests. */
import { builtinSkins } from "../../src/appearance/skins";

/** The value with each array element that is an object whose `id` is a built-in skin removed, at any depth. */
export function withoutBuiltinSkins(v: unknown): unknown {
  const ids = new Set(builtinSkins().map((e) => e.id));
  const strip = (x: unknown): unknown => {
    if (Array.isArray(x))
      return x
        .filter((e) => !(e !== null && typeof e === "object" && ids.has(String((e as { id?: unknown }).id))))
        .map(strip);
    if (x !== null && typeof x === "object")
      return Object.fromEntries(Object.entries(x).map(([k, e]) => [k, strip(e)]));
    return x;
  };
  return strip(v);
}

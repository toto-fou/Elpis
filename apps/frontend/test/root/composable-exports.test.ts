// SPDX-License-Identifier: MIT
/** apps/frontend/test/root/composable-exports.test.ts — two modules flattened into the root never expose the same name: the last one spread would silently hide the other. Read from their types, which see through the parts a surface is spread from; checked by vue-tsc. */
import { describe, expectTypeOf, it } from "vitest";

import type { Modules } from "../../src/app/root/types";

/** Surfaces of the chat page; the console mounts its own modules on another page. */
type Surfaces = { [K in Exclude<keyof Modules, "admin">]: NonNullable<Modules[K]> };
/** Names two surfaces share; the internal ones (`_…`) are left out, nothing reads them from the root. */
type Shared<S> = Exclude<
  { [A in keyof S]: { [B in keyof S]: A extends B ? never : keyof S[A] & keyof S[B] }[keyof S] }[keyof S],
  `_${string}`
>;

describe("root composable exports", () => {
  it("no name is exposed by two modules, but `resetOnLogout`, which the root calls module by module", () => {
    expectTypeOf<Shared<Surfaces>>().toEqualTypeOf<"resetOnLogout">();
  });
});

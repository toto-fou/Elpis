// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/domain.ts — a domain: what a page root provides once and components read by its key. */
import { inject, provide } from "vue";
import type { InjectionKey } from "vue";

/** The key itself when `Root` has every member of its domain, else the names it lacks. */
type Carried<Root, K> =
  K extends InjectionKey<infer T>
    ? [Exclude<keyof T, keyof Root>] extends [never]
      ? K
      : { missing: Exclude<keyof T, keyof Root> }
    : never;

/** Provides a page root under each key, from its `setup`: components read it by name, so a member it lacks fails the build instead of reading `undefined`. */
export function provideDomains<Root extends object, K extends readonly InjectionKey<unknown>[]>(
  root: Root,
  ...keys: K & { [I in keyof K]: Carried<Root, K[I]> }
): void {
  for (const key of keys) provide(key as InjectionKey<object>, root);
}

/** Reads a domain provided by an ancestor; its absence is a mount error, not a silent case. */
export function useDomain<T>(key: InjectionKey<T>): T {
  const value = inject(key, null);
  if (value === null) throw new Error(`domain not provided: ${String(key.description)}`);
  return value;
}

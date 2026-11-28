// SPDX-License-Identifier: MIT
/** apps/toolhost/test/seeded.ts — a small seeded generator (mulberry32) for the proof tests, so a failing case can be replayed. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One element of `items`, chosen by `random`. */
export function pick<T>(random: () => number, items: readonly T[]): T {
  return items[Math.floor(random() * items.length)] as T;
}

/** An arbitrary JSON-like value: scalars of every kind, nested lists and objects, prototype names as keys. */
export function arbitraryValue(random: () => number, depth = 0): unknown {
  const scalars: unknown[] = [
    null,
    true,
    false,
    0,
    1,
    -1,
    1.5,
    1e20,
    "",
    " ",
    "5",
    " 5 ",
    "1_0",
    "٣",
    "nan",
    "text",
    "a,b",
    "__proto__",
    "constructor",
  ];
  const kind = random();
  if (depth >= 2 || kind < 0.6) return pick(random, scalars);
  if (kind < 0.8)
    return Array.from({ length: Math.floor(random() * 4) }, () => arbitraryValue(random, depth + 1));
  const keys = [
    "bind",
    "host",
    "port",
    "families",
    "scopes",
    "hosts",
    "user_id",
    "username",
    "ok",
    "__proto__",
    "constructor",
    "x",
  ];
  const out: Record<string, unknown> = {};
  for (let i = Math.floor(random() * 5); i > 0; i--)
    Object.defineProperty(out, pick(random, keys), {
      value: arbitraryValue(random, depth + 1),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  return out;
}

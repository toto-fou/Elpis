// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/nesting.ts — depth of a JSON value; without zod, so a thread loads it alone. */
/** Whether `value` nests arrays and objects more than `max` levels deep (iterative: the depth costs no stack). */
export function nestedDeeperThan(value: unknown, max: number): boolean {
  const stack: [unknown, number][] = [[value, 0]];
  for (let top = stack.pop(); top !== undefined; top = stack.pop()) {
    const [v, depth] = top;
    if (v === null || typeof v !== "object") continue;
    if (depth >= max) return true;
    for (const child of Array.isArray(v) ? v : Object.values(v))
      if (child !== null && typeof child === "object") stack.push([child, depth + 1]);
  }
  return false;
}

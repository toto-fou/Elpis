// SPDX-License-Identifier: MIT
/** packages/office/src/text/alignment.ts — two lists side by side: what they share in the same order, and what is only in one. */

/** Pairs compared at most; past them, what two items share is looked for a little further only. */
const PAIRS_MOST = 4_000_000;
const AHEAD = 40;
const NONE = AHEAD + 1;

/** The steps from one list to the other: both when they share an item, one side alone otherwise. */
export function alignment<Item>(
  olds: readonly Item[],
  news: readonly Item[],
  isSame: (a: Item, b: Item) => boolean,
  most = PAIRS_MOST,
): (readonly [Item | undefined, Item | undefined])[] {
  const same = (i: number, j: number): boolean => isSame(olds[i] as Item, news[j] as Item);
  let start = 0;
  while (start < olds.length && start < news.length && same(start, start)) start += 1;
  let [oldEnd, newEnd] = [olds.length, news.length];
  while (oldEnd > start && newEnd > start && same(oldEnd - 1, newEnd - 1))
    [oldEnd, newEnd] = [oldEnd - 1, newEnd - 1];
  const [rows, columns] = [oldEnd - start, newEnd - start];
  const steps: (readonly [Item | undefined, Item | undefined])[] = [];
  for (let i = 0; i < start; i++) steps.push([olds[i], news[i]]);
  if (rows * columns <= most) {
    // Length of the longest list shared from each pair on.
    const width = columns + 1;
    const lengths = new Uint32Array((rows + 1) * width);
    const at = (i: number, j: number): number => lengths[i * width + j] ?? 0;
    for (let i = rows - 1; i >= 0; i--)
      for (let j = columns - 1; j >= 0; j--)
        lengths[i * width + j] = same(start + i, start + j)
          ? at(i + 1, j + 1) + 1
          : Math.max(at(i + 1, j), at(i, j + 1));
    let [i, j] = [0, 0];
    while (i < rows && j < columns)
      if (same(start + i, start + j)) steps.push([olds[start + i++], news[start + j++]]);
      else if (at(i + 1, j) >= at(i, j + 1)) steps.push([olds[start + i++], undefined]);
      else steps.push([undefined, news[start + j++]]);
    while (i < rows) steps.push([olds[start + i++], undefined]);
    while (j < columns) steps.push([undefined, news[start + j++]]);
  } else {
    let [i, j] = [start, start];
    while (i < oldEnd || j < newEnd) {
      const isEnd = i === oldEnd || j === newEnd;
      let [skipped, added] = isEnd ? [oldEnd - i, newEnd - j] : [NONE, NONE];
      for (let far = 0; !isEnd && far <= AHEAD && skipped + added > far; far++)
        for (let a = Math.max(0, far - (newEnd - j - 1)); a <= far && i + a < oldEnd; a++)
          if (same(i + a, j + far - a)) {
            [skipped, added] = [a, far - a];
            break;
          }
      const isFound = isEnd || skipped < NONE;
      if (!isFound) [skipped, added] = [1, 1];
      while (skipped-- > 0) steps.push([olds[i++], undefined]);
      while (added-- > 0) steps.push([undefined, news[j++]]);
      if (isFound && !isEnd) steps.push([olds[i++], news[j++]]);
    }
  }
  for (let i = oldEnd, j = newEnd; i < olds.length; i++, j++) steps.push([olds[i], news[j]]);
  return steps;
}

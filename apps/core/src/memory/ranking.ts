// SPDX-License-Identifier: MIT
/** apps/core/src/memory/ranking.ts — which texts answer a question: BM25 (MiniSearch) over French and English stems, then a gate on the share of the question they cover, or an identifier in common; no model. */
import { stemmer as englishStem } from "@orama/stemmers/english";
import { stemmer as frenchStem } from "@orama/stemmers/french";
import { stopwords as englishStops } from "@orama/stopwords/english";
import { stopwords as frenchStops } from "@orama/stopwords/french";
import MiniSearch from "minisearch";

const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const STOPS = new Set([...frenchStops, ...englishStops].map(fold));

/** Words that carry meaning, folded, each once. */
export function keywords(text: string): string[] {
  const words = fold(text).split(/[^\p{L}\p{N}]+/u);
  return [...new Set(words.filter((w) => w.length > 1 && !STOPS.has(w)))];
}

/** File names, constants and codes of a question (`auth.ts`, `MAX_SIZE`, `FACT020`): one found as it is in a text is enough. */
const IDENTIFIER =
  /(?<![\p{L}\p{N}_])(?:[\p{L}_][\p{L}\p{N}_-]*\.[a-z]{1,5}|\p{Lu}[\p{Lu}\p{N}_-]{3,}|\p{Lu}+\p{N}{2,}|\p{L}+_[\p{L}\p{N}_]+)(?![\p{L}\p{N}_])/gu;

const stems = (word: string): string[] =>
  /\d/.test(word) ? [word] : [...new Set([frenchStem(word), englishStem(word)])];

export interface Ranked<T> {
  readonly item: T;
  /** Share of the information of the question found in the text, 0 to 1. */
  readonly coverage: number;
}

/** The texts that cover at least `gate` of the question, best first; a first line weighs double, as a title. */
export function rank<T extends { readonly text: string }>(
  question: string,
  items: readonly T[],
  { gate, limit }: { gate: number; limit: number },
): Ranked<T>[] {
  const words = keywords(question);
  if (!words.length || !items.length) return [];
  const index = new MiniSearch<{ id: number; title: string; text: string }>({
    fields: ["title", "text"],
    tokenize: keywords,
    processTerm: stems,
    searchOptions: { boost: { title: 2 } },
  });
  index.addAll(items.map(({ text }, id) => ({ id, title: text.split("\n", 1)[0] ?? "", text })));
  const names = [...new Set(question.match(IDENTIFIER) ?? [])].map((n) => fold(n).replace(/\.[a-z]+$/u, ""));
  const named = (id: number): boolean => {
    const text = fold(items[id]?.text ?? "");
    return names.some((n) => text.includes(n));
  };
  const score = new Map<number, number>();
  const covered = new Map<number, number>();
  let total = 0;
  for (const word of words) {
    const hits = index.search(word);
    const weight = Math.log(1 + (items.length - hits.length + 0.5) / (hits.length + 0.5));
    total += weight;
    for (const h of hits) {
      score.set(h.id as number, (score.get(h.id as number) ?? 0) + h.score);
      covered.set(h.id as number, (covered.get(h.id as number) ?? 0) + weight);
    }
  }
  return [...score]
    .map(([id, s]) => ({ id, s, coverage: (covered.get(id) ?? 0) / total }))
    .filter((r) => r.coverage >= gate || named(r.id))
    .sort((a, b) => b.s - a.s || b.id - a.id)
    .slice(0, limit)
    .map(({ id, coverage }) => ({ item: items[id] as T, coverage }));
}

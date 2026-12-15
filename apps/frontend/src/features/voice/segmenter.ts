// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/voice/segmenter.ts — splits a streaming text into speakable sentences, code removed, abbreviations and numbered lists respected. */

interface SegmenterSettings {
  first?: number;
  next?: number;
}

export interface Segmenter {
  push(delta: string): string[];
  flush(): string[];
  reset(): void;
}

/** Abbreviations whose dot does not end a sentence. */
const ABBREVIATIONS = new Set(
  (
    "m mm mme mlle mgr dr pr me st ste cf ex env art chap fig vol " +
    "no nos p pp ed trad dir coll janv fevr avr juil sept oct nov dec " +
    "tel fax av bd pl rte etc vs ie eg"
  ).split(" "),
);

const SENTENCE_END = ".!?…";
const MEMBER_END = ",;:";
const CLOSERS = "\"')]}»”";
const DECIMAL = /\d[.,]\d/;

function isAbbreviation(text: string, iPoint: number): boolean {
  let start = iPoint;
  while (start > 0 && (/[a-zA-ZÀ-ÿ]/.test(text[start - 1] ?? "") || text[start - 1] === ".")) start--;
  const word = text.slice(start, iPoint).toLowerCase().replace(/\./g, "");
  if (!word) return false;
  if (word.length === 1) return true;
  return ABBREVIATIONS.has(word);
}

function groupEnd(text: string, i: number): number {
  let end = i + 1;
  for (;;) {
    while (
      end < text.length &&
      (SENTENCE_END.indexOf(text[end] ?? "") >= 0 || CLOSERS.indexOf(text[end] ?? "") >= 0)
    ) {
      end++;
    }
    // French typography: "… ?" — a space separates the punctuation from the closing quote (data rule, kept).
    if (
      end + 1 < text.length &&
      (text[end] === " " || text[end] === " ") &&
      CLOSERS.indexOf(text[end + 1] ?? "") >= 0
    ) {
      end += 2;
      continue;
    }
    return end;
  }
}

/** "1. First point": the dot of a numbered list is not a sentence end. */
function isNumberedBullet(text: string, i: number): boolean {
  let j = i - 1;
  while (j >= 0 && /\d/.test(text[j] ?? "")) j--;
  if (j === i - 1) return false;
  while (j >= 0 && (text[j] === " " || text[j] === "\t")) j--;
  return j < 0 || text[j] === "\n";
}

function isSentenceEnd(text: string, i: number): boolean {
  const c = text[i] ?? "";
  if (SENTENCE_END.indexOf(c) < 0) return false;
  if (c === "." && DECIMAL.test(text.slice(Math.max(0, i - 1), i + 2))) return false;
  if (c === "." && isNumberedBullet(text, i)) return false;
  if (c === "." && isAbbreviation(text, i)) return false;
  const end = groupEnd(text, i);
  if (end >= text.length) return false;
  return /\s/.test(text[end] ?? "");
}

/** Accumulates the model stream and returns speakable chunks; `first` shorter than `next` so the sound starts early. */
export function createSegmenter(settings?: SegmenterSettings): Segmenter {
  const first = (settings && settings.first) || 40;
  const next = (settings && settings.next) || 160;
  let buffer = "";
  let emitted = 0;
  let inCode = false;
  let remainder = "";

  function nextFence(t: string): number {
    const a = t.indexOf("```");
    const b = t.indexOf("~~~");
    if (a < 0) return b;
    if (b < 0) return a;
    return Math.min(a, b);
  }

  /** Removes code in the stream; a fence opener at the end of a fragment is kept for the next one. */
  function codeFilter(delta: string): { text: string; rest: string } {
    let output = "";
    let rest = delta;
    for (;;) {
      const i = nextFence(rest);
      if (i < 0) {
        let guard = 0;
        if (rest.endsWith("``") || rest.endsWith("~~")) guard = 2;
        else if (rest.endsWith("`") || rest.endsWith("~")) guard = 1;
        const chunk = guard ? rest.slice(0, rest.length - guard) : rest;
        if (!inCode) output += chunk;
        return { text: output, rest: guard ? rest.slice(rest.length - guard) : "" };
      }
      const before = rest.slice(0, i);
      rest = rest.slice(i + 3);
      if (!inCode) output += `${before} `;
      inCode = !inCode;
    }
  }

  function cut(): number | null {
    if (!buffer.trim()) return null;
    const limit = emitted === 0 ? first : next;
    for (let i = 0; i < buffer.length; i++) {
      if (SENTENCE_END.indexOf(buffer[i] ?? "") >= 0 && isSentenceEnd(buffer, i)) return groupEnd(buffer, i);
    }
    if (buffer.length < limit) return null;
    const window = buffer.slice(0, limit);
    for (let i = window.length - 1; i > 0; i--) {
      if (
        MEMBER_END.indexOf(window[i] ?? "") >= 0 &&
        i + 1 < buffer.length &&
        /\s/.test(buffer[i + 1] ?? "")
      ) {
        return i + 1;
      }
    }
    // No punctuation in the window: wait up to twice the threshold rather than cut mid-breath.
    if (buffer.length < 2 * limit) return null;
    const space = buffer.slice(0, 2 * limit).lastIndexOf(" ");
    if (space > 0) return space + 1;
    return buffer.length >= 3 * limit ? 2 * limit : null;
  }

  return {
    push(delta) {
      if (!delta) return [];
      const r = codeFilter(remainder + delta);
      remainder = r.rest;
      buffer += r.text;
      const chunks: string[] = [];
      for (;;) {
        const i = cut();
        if (i === null) break;
        const raw = buffer.slice(0, i);
        buffer = buffer.slice(i).replace(/^\s+/, "");
        if (raw.trim()) {
          emitted++;
          chunks.push(raw.trim());
        }
      }
      return chunks;
    },
    flush() {
      const r = codeFilter(remainder);
      remainder = "";
      buffer += r.text;
      const rest = buffer.trim();
      buffer = "";
      if (!rest) return [];
      emitted++;
      return [rest];
    },
    reset() {
      buffer = "";
      remainder = "";
      emitted = 0;
      inCode = false;
    },
  };
}

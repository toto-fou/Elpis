// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/stream/thinking-title.ts — readable title taken from the ongoing reasoning, for the status bar (ported from `chat/_thinking_title.js`). */

import { t } from "../../../platform/i18n";

/** Capitalizes the first letter and strips leading punctuation. */
export function _cap(s: string | null | undefined): string {
  const text = (s || "").trim().replace(/^[,;:-]+\s*/, "");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Patterns match French and English model phrasing (French data: kept).
const STEPS: ReadonlyArray<readonly [RegExp, (m: RegExpMatchArray) => string]> = [
  [
    /(?:let me|let's|je dois|je vais|I need to|I should|I'll|il faut|nous devons)\s+([^.!?\n]{5,50})/i,
    (m) => _cap(m[1]),
  ],
  [/(?:first[,:]?|d'abord[,:]?|étape 1|step 1)\s*([^.!?\n]{5,50})/i, () => t("chat:stream.thinking.initial")],
  [/(?:now[,:]?|next[,:]?|ensuite[,:]?|maintenant[,:]?)\s+([^.!?\n]{5,50})/i, (m) => _cap(m[1])],
  [/(?:wait|hmm|actually|en fait)\s*[,]?\s*([^.!?\n]{5,50})/i, () => t("chat:stream.thinking.checking")],
  [
    /(?:calculat|calculons|comput|let me calc)\s*([^.!?\n]{0,40})/i,
    () => t("chat:stream.thinking.calculating"),
  ],
  [
    /(?:the answer|la réponse|the result|le résultat)\s*(?:is|=|est)?\s*([^.!?\n]{2,40})/i,
    () => t("chat:stream.thinking.answering"),
  ],
  [
    /(?:in conclusion|en conclusion|to summarize|pour résumer|finally|finalement)\s*([^.!?\n]{5,50})/i,
    () => t("chat:stream.thinking.conclusion"),
  ],
];

/** Title (55 characters at most) from the last 2 000 characters of the reasoning. */
export function _thinkingTitle(text: string | null | undefined): string {
  const last = (text || "").slice(-2000).trim();
  for (const [re, fn] of STEPS) {
    const m = last.match(re);
    if (m) {
      const title = fn(m);
      if (title && title.length >= 3) return title.slice(0, 55);
    }
  }
  const phrases = last
    .split(/[.!?\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 8);
  if (phrases.length > 0) return _cap(phrases[phrases.length - 1]).slice(0, 55);
  return t("chat:stream.thinking.default");
}

export function setupChatThinkingTitle(): { _thinkingTitle: typeof _thinkingTitle; _cap: typeof _cap } {
  return { _thinkingTitle, _cap };
}

// SPDX-License-Identifier: MIT
/** apps/frontend/test/i18n/pseudo.ts — for the pseudo-language tests: the visible texts, titles and labels of a zone that no catalogue marked. */
import { PSEUDO_CLOSE, PSEUDO_OPEN } from "@elpis/i18n";

/** Texts of a zone that do not come from a catalogue: data (a tool's name, its arguments) and signs. */
export function unmarked(root: HTMLElement, data: readonly string[]): string[] {
  const out: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n.textContent ?? "");
  for (const el of root.querySelectorAll("[title], [aria-label], [placeholder], [alt]"))
    for (const a of ["title", "aria-label", "placeholder", "alt"]) out.push(el.getAttribute(a) ?? "");
  return out
    .map((s) => s.trim())
    .filter((s) => /\p{L}/u.test(s))
    .filter((s) => !(s.startsWith(PSEUDO_OPEN) && s.endsWith(PSEUDO_CLOSE)))
    .filter((s) => !data.some((d) => s.includes(d)));
}

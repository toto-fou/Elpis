// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/html-block.ts — HTML of a stream block set in the DOM (`v-html-block` directive): a code block that only grows, or closes, and a text that grows just before the stream caret receive only their new characters at the end of their text node (a selection made inside survives); any other change resets the HTML. */
import type { ObjectDirective } from "vue";

/** Stream caret as the Markdown engine inserts it in the active block. */
export const CARET = '<span class="elpis-stream-caret" aria-hidden="true"></span>';
const ENTITY = /&(amp|lt|gt|quot|#39|#x27);/g;
const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#39": "'",
  "#x27": "'",
};

/** Code block of the last HTML set: text node of its `code`, its length, start and end of its escaped text in the HTML. */
interface Code {
  node: Text;
  length: number;
  start: number;
  end: number;
}

/** Last HTML set in a block, its code block and its caret (element and position in the HTML). */
interface Placement {
  html: string;
  code: Code | null;
  cursor: { el: Element; pos: number } | null;
}

const placements = new WeakMap<Element, Placement>();

/** Text of an escaped HTML; `null` if an unknown entity is in it (the fallback then sets the HTML). */
function decoder(s: string): string | null {
  if (s.indexOf("&") === -1) return s;
  if (s.replace(ENTITY, "").indexOf("&") !== -1) return null;
  return s.replace(ENTITY, (_, e: string) => ENTITIES[e] ?? "");
}

/** Start of the text of the `code` of a code block (`<pre …><code …>`), or -1. */
function codeStart(html: string): number {
  const k = html.indexOf("<code");
  if (k === -1) return -1;
  const p = html.lastIndexOf("<pre", k);
  if (p === -1 || html.indexOf(">", p) + 1 !== k) return -1;
  return html.indexOf(">", k) + 1 || -1;
}

/** Remembers what the block's DOM holds for `html`: the code's text node and the caret, if they are still there. */
function keep(el: Element, html: string, node: ChildNode | null | undefined, caret: Element | null): void {
  const start = codeStart(html);
  const end = start === -1 ? -1 : html.indexOf("<", start);
  const pos = html.indexOf(CARET);
  placements.set(el, {
    html,
    code: end !== -1 && node instanceof Text ? { node, length: node.length, start, end } : null,
    cursor: caret && pos !== -1 && pos === html.lastIndexOf(CARET) ? { el: caret, pos } : null,
  });
}

function keepDom(el: HTMLElement, html: string): void {
  const carets = el.getElementsByClassName("elpis-stream-caret");
  keep(
    el,
    html,
    el.querySelector("pre > code")?.firstChild,
    carets.length === 1 ? (carets[0] ?? null) : null,
  );
}

/** Adds to the code's text node the characters that extend the last HTML set; false if `html` does not continue it. */
function extendCode(el: Element, p: Placement, html: string): boolean {
  const c = p.code;
  // Node removed or modified by another (highlighting, pills): fallback.
  if (!c || c.node.length !== c.length || !el.contains(c.node)) return false;
  if (c.node.parentElement?.hasAttribute("data-hl")) return false;
  const { html: before } = p;
  const { start, end } = c;
  if (!html.startsWith(before.slice(0, start))) return false;
  let freshEnd: number;
  let appended: string | null;
  if (html.startsWith(before.slice(start, end), start)) {
    freshEnd = html.indexOf("<", end);
    appended = freshEnd === -1 ? null : decoder(html.slice(end, freshEnd));
  } else {
    // Frozen block: the final render's escaping differs from the stream's, the texts are compared.
    freshEnd = html.indexOf("<", start);
    const a = decoder(before.slice(start, end));
    const n = freshEnd === -1 ? null : decoder(html.slice(start, freshEnd));
    appended =
      a !== null && n !== null && n.startsWith(a) && c.length === a.length ? n.slice(a.length) : null;
  }
  if (appended === null) return false;
  const queueBefore = before.slice(end);
  const queue = html.slice(freshEnd);
  let caret: ChildNode | null = null;
  let suite = "";
  if (queue !== queueBefore) {
    // Fence closed: the stream caret goes, the final render adds at most one line break after the block.
    const rest = queueBefore.startsWith(CARET) ? queueBefore.slice(CARET.length) : null;
    caret = c.node.nextSibling;
    if (rest === null || !queue.startsWith(rest) || !(caret instanceof Element)) return false;
    if (!caret.classList.contains("elpis-stream-caret")) return false;
    suite = queue.slice(rest.length);
    if (suite.trim()) return false;
  }
  if (appended) c.node.appendData(appended);
  caret?.remove();
  if (suite) el.appendChild(el.ownerDocument.createTextNode(suite));
  keep(el, html, c.node, caret ? null : (p.cursor?.el ?? null));
  return true;
}

/** Text inserted just before the caret, without tag: added to the text node that precedes it; false otherwise. */
function insertBeforeCursor(el: Element, p: Placement, html: string): boolean {
  const cu = p.cursor;
  const n = html.length - p.html.length;
  if (!cu || n <= 0 || !el.contains(cu.el)) return false;
  const text = cu.el.previousSibling;
  if (!(text instanceof Text) || !html.startsWith(p.html.slice(0, cu.pos))) return false;
  if (html.slice(cu.pos + n) !== p.html.slice(cu.pos)) return false;
  const raw = html.slice(cu.pos, cu.pos + n);
  const appended = raw.indexOf("<") === -1 && html.charCodeAt(cu.pos - 1) !== 62 ? decoder(raw) : null;
  if (appended === null) return false;
  text.appendData(appended);
  keep(el, html, p.code?.node, cu.el);
  return true;
}

function place(el: HTMLElement, html: string): void {
  const p = placements.get(el);
  if (p && (extendCode(el, p, html) || insertBeforeCursor(el, p, html))) return;
  el.innerHTML = html;
  keepDom(el, html);
}

/** `v-html-block`: like `v-html` (already sanitised HTML), with the addition at the end of the text node for a code block or a growing text. */
export const vHtmlBlock: ObjectDirective<HTMLElement, string> = {
  beforeMount(el, b) {
    place(el, b.value);
  },
  beforeUpdate(el, b) {
    if (b.value !== b.oldValue) place(el, b.value);
  },
};

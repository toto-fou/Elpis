// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/svg.ts — SVG cleaning by DOMPurify (SVG profile, HTML parsing like the innerHTML that follows) and removal of remote media; no imports, loadable as is by Node and the browser. */
import { log } from "../../../platform/log";

export interface PurifySvg {
  sanitize(source: string, config: Readonly<Record<string, unknown>>): unknown;
}

const HREF_TAGS = new Set(["image", "use", "feimage"]);
/** What may precede the root element of an SVG file: XML declaration, DOCTYPE, comments. */
const PROLOGUE = /^\s*(<\?xml[^>]*\?>\s*|<!DOCTYPE[^>]*>\s*|<!--[\s\S]*?-->\s*)*/i;
const CSS_DISTANT = /@import|image-set|url\s*\(\s*(?!['"]?\s*(?:#|data:image\/))/i;

/** Whether some CSS loads a remote file, its escapes decoded first (`u\\72l(` is `url(`). */
function isRemoteCss(css: string): boolean {
  return CSS_DISTANT.test(
    css.replace(/\\(?:([0-9a-f]{1,6})\s?|(.))/gi, (_, hex: string | undefined, char: string) =>
      hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)) : char,
    ),
  );
}

function hrefDistant(v: string): boolean {
  const s = v.trim();
  return !!s && s[0] !== "#" && !/^data:image\//i.test(s);
}

let scopes = 0;

/** What holds the styles of one SVG to it: the class of its root, and the names of its `@keyframes`. */
interface Scope {
  readonly name: string;
  readonly keyframes: ReadonlySet<string>;
}

/** Declarations kept inside the drawing: no `position`, its animations renamed like its `@keyframes`. */
function holdStyle(style: CSSStyleDeclaration, scope: Scope): void {
  style.removeProperty("position");
  // With a `var()`, only the shorthand has a value.
  const key = style.animationName ? "animationName" : "animation";
  if (style[key])
    style[key] = style[key].replace(/[\w-]+/g, (w) => (scope.keyframes.has(w) ? `${scope.name}-${w}` : w));
}

/** Selectors of a list, each held to the drawing with its own weight (one `:is()` around the list would give all of them the highest). */
function scopedSelectors(list: string, scope: Scope): string {
  const parts: string[] = [];
  let [depth, start] = [0, 0];
  for (const m of `${list},`.matchAll(/\\.|"(?:\\.|[^"\\])*"|[()[\],]/gs)) {
    if (m[0] === "(" || m[0] === "[") depth++;
    else if (m[0] === ")" || m[0] === "]") depth--;
    else if (m[0] === "," && depth === 0) {
      const one = list.slice(start, m.index).replace(/:root\b/gi, `.${scope.name}`);
      parts.push(`:where(.${scope.name},.${scope.name} *):is(${one})`);
      start = m.index + 1;
    }
  }
  return parts.join(",");
}

/** Rules of an SVG held to its elements: inline, they would restyle the whole page. */
function scopedRules(rules: CSSRuleList, scope: Scope): string {
  return [...rules]
    .map((r) => {
      if (r instanceof CSSStyleRule) {
        holdStyle(r.style, scope);
        return `${scopedSelectors(r.selectorText, scope)}{${r.style.cssText}${scopedRules(r.cssRules, scope)}}`;
      }
      if (r instanceof CSSKeyframesRule) {
        r.name = `${scope.name}-${r.name}`;
        for (const k of r.cssRules) (k as CSSKeyframeRule).style.removeProperty("position");
        return r.cssText;
      }
      // `@media`, `@supports`, `@layer`: the same condition around the held rules.
      if (r instanceof CSSGroupingRule)
        return `${r.cssText.slice(0, r.cssText.indexOf("{"))}{${scopedRules(r.cssRules, scope)}}`;
      return "";
    })
    .join("\n");
}

/** Sanitised SVG (root `svg` tag required), or null: the caller then shows the code, never uncleaned SVG. */
export function sanitizeSvg(rawText: unknown, purify: PurifySvg | null | undefined): string | null {
  if (!rawText || !purify || typeof purify.sanitize !== "function") return null;
  const src = String(rawText as string).replace(PROLOGUE, "");
  let frag: unknown;
  try {
    frag = purify.sanitize(src, {
      USE_PROFILES: { svg: true, svgFilters: true },
      ADD_TAGS: ["use"],
      RETURN_DOM_FRAGMENT: true,
    });
  } catch (err) {
    log.warnThrottled("svg", "[chat] svg sanitizer failed", err);
    return null;
  }
  const root = (frag as DocumentFragment | null)?.firstElementChild;
  if (!root || root.nodeName.toLowerCase() !== "svg") return null;
  const all = [root, ...root.querySelectorAll("*")];
  for (const el of all) {
    const tag = el.nodeName.toLowerCase();
    if (tag === "style" && isRemoteCss(el.textContent || "")) el.remove();
    for (const { name, value } of [...el.attributes]) {
      const isHref = HREF_TAGS.has(tag) && (name === "href" || name === "xlink:href");
      const isRemote = isHref && (tag === "use" ? value.trim()[0] !== "#" : hrefDistant(value));
      if (isRemote || isRemoteCss(value)) el.removeAttribute(name);
    }
  }
  const sheets = [...root.querySelectorAll("style")];
  const names = sheets.flatMap((el) => [...(el.textContent || "").matchAll(/keyframes\s+([\w-]+)/gi)]);
  const scope: Scope = { name: `svg-scope-${++scopes}`, keyframes: new Set(names.map((m) => m[1]!)) };
  root.classList.add(scope.name);
  for (const el of sheets) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(el.textContent || "");
    el.textContent = scopedRules(sheet.cssRules, scope);
  }
  for (const el of all) if (el.hasAttribute("style")) holdStyle((el as SVGElement).style, scope);
  return root.outerHTML;
}

/** A block not labelled `svg` whose text is an SVG file: its first element, after the prologue, is `<svg` (an HTML page that holds an SVG is not one). */
export function looksLikeSvg(rawText: unknown): boolean {
  if (!rawText) return false;
  return /^<svg[\s/>]/i.test(String(rawText as string).replace(PROLOGUE, ""));
}

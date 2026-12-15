// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/svg.ts — SVG cleaning by DOMPurify (SVG profile, HTML parsing like the innerHTML that follows) and removal of remote media; no imports, loadable as is by Node and the browser. */
import { log } from "../../../platform/log";

export interface PurifySvg {
  sanitize(source: string, config: Readonly<Record<string, unknown>>): unknown;
}

const HREF_TAGS = new Set(["image", "use", "feimage"]);
/** What may precede the root element of an SVG file: XML declaration, DOCTYPE, comments. */
const PROLOGUE = /^\s*(<\?xml[^>]*\?>\s*|<!DOCTYPE[^>]*>\s*|<!--[\s\S]*?-->\s*)*/i;
const CSS_DISTANT = /@import|url\s*\(\s*(?!['"]?\s*(?:#|data:image\/))/i;

function hrefDistant(v: string): boolean {
  const s = v.trim();
  return !!s && s[0] !== "#" && !/^data:image\//i.test(s);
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
  root.querySelectorAll("*").forEach((el) => {
    const tag = el.nodeName.toLowerCase();
    if (HREF_TAGS.has(tag)) {
      for (const at of ["href", "xlink:href"]) {
        if (!el.hasAttribute(at)) continue;
        const v = String(el.getAttribute(at)).trim();
        if (tag === "use" ? v[0] !== "#" : hrefDistant(v)) el.removeAttribute(at);
      }
    }
    if (tag === "style" && CSS_DISTANT.test(el.textContent || "")) el.remove();
    else if (el.hasAttribute("style") && CSS_DISTANT.test(el.getAttribute("style") || ""))
      el.removeAttribute("style");
  });
  return root.outerHTML;
}

/** A block not labelled `svg` whose text is an SVG file: its first element, after the prologue, is `<svg` (an HTML page that holds an SVG is not one). */
export function looksLikeSvg(rawText: unknown): boolean {
  if (!rawText) return false;
  return /^<svg[\s/>]/i.test(String(rawText as string).replace(PROLOGUE, ""));
}

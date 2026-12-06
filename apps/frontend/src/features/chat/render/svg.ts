// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/svg.ts — nettoyage SVG par DOMPurify (profil SVG, analyse HTML comme l'innerHTML qui suit) et retrait des médias distants ; sans import, chargeable tel quel par Node et le navigateur. */
import { journal } from "../../../platform/journal";

export interface PurifySvg {
  sanitize(source: string, config: Readonly<Record<string, unknown>>): unknown;
}

const BALISES_HREF = new Set(["image", "use", "feimage"]);
/** What may precede the root element of an SVG file: XML declaration, DOCTYPE, comments. */
const PROLOGUE = /^\s*(<\?xml[^>]*\?>\s*|<!DOCTYPE[^>]*>\s*|<!--[\s\S]*?-->\s*)*/i;
const CSS_DISTANT = /@import|url\s*\(\s*(?!['"]?\s*(?:#|data:image\/))/i;

function hrefDistant(v: string): boolean {
  const s = v.trim();
  return !!s && s[0] !== "#" && !/^data:image\//i.test(s);
}

/** SVG purifié (balise racine `svg` exigée), ou null : l'appelant affiche alors le code, jamais du SVG non nettoyé. */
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
    journal.warnThrottled("svg", "[chat] svg sanitizer failed", err);
    return null;
  }
  const root = (frag as DocumentFragment | null)?.firstElementChild;
  if (!root || root.nodeName.toLowerCase() !== "svg") return null;
  root.querySelectorAll("*").forEach((el) => {
    const tag = el.nodeName.toLowerCase();
    if (BALISES_HREF.has(tag)) {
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
export function ressembleASvg(rawText: unknown): boolean {
  if (!rawText) return false;
  return /^<svg[\s/>]/i.test(String(rawText as string).replace(PROLOGUE, ""));
}

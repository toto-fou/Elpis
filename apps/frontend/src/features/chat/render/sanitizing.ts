// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/sanitizing.ts — DOMPurify sanitising of all rendered HTML and neutralising of remote media. */
import type DOMPurify from "dompurify";

import { isHttpUrl } from "../../../utils/safe-url.ts";
import { escapeHtml } from "../../../utils/pure-utils.ts";
import { t } from "../../../platform/i18n.ts";
import { log } from "../../../platform/log";

const FORBIDDEN_TAGS = ["script", "style", "iframe", "object", "embed", "link", "meta", "base", "form"];
const FORBIDDEN_ATTRIBUTES = ["onerror", "onload", "onclick", "onmouseover", "onfocus", "onblur"];
const MEDIAS = /<(img|video|audio|source|track|input)\b|style\s*=/i;
const FLOATING_POSITION = /position\s*:\s*(fixed|sticky)/gi;
const hooks = new WeakSet<object>();
const SAFE_STYLE_PROPERTIES = new Set([
  "color",
  "background",
  "background-color",
  "opacity",
  "text-align",
  "vertical-align",
  "text-decoration",
  "text-decoration-line",
  "text-decoration-color",
  "text-transform",
  "text-indent",
  "text-overflow",
  "white-space",
  "word-break",
  "overflow-wrap",
  "font-weight",
  "font-style",
  "font-size",
  "font-family",
  "line-height",
  "letter-spacing",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "border",
  "border-top",
  "border-right",
  "border-bottom",
  "border-left",
  "border-color",
  "border-style",
  "border-width",
  "border-radius",
  "border-collapse",
  "border-spacing",
  "width",
  "max-width",
  "min-width",
  "display",
  "gap",
  "list-style-type",
  "flex",
  "flex-direction",
  "flex-wrap",
  "flex-grow",
  "flex-shrink",
  "flex-basis",
  "align-items",
  "align-self",
  "justify-content",
  "grid-template-columns",
]);

type Purify = typeof DOMPurify;
interface AttributeDatum {
  attrName?: string;
  attrValue?: string;
}

/** A URL that would trigger a request to a third party (or an unknown protocol) on mere display. */
function isRemoteMedia(value: unknown): boolean {
  const s = (typeof value === "string" ? value : "").trim();
  if (!s) return false;
  if (/^data:image\//i.test(s) || /^blob:/i.test(s)) return false;
  if (/^data:/i.test(s)) return true;
  try {
    const u = new URL(s, window.location.href);
    if (u.protocol === "http:" || u.protocol === "https:") return u.origin !== window.location.origin;
    return true;
  } catch (err) {
    log.debug("[chat] media URL unparsable, treated as remote", err);
    return true;
  }
}

/** Remote image replaced by an http(s) link (removed otherwise), other remote media and inline `url(...)` removed (anti-exfiltration). */
function neutralizeRemoteMedia(html: string): string {
  if (!html || !MEDIAS.test(html)) return html;
  try {
    const doc = new DOMParser().parseFromString("<div>" + html + "</div>", "text/html");
    const root = doc.body.firstElementChild;
    if (!root) return html;
    for (const img of Array.from(root.querySelectorAll("img"))) {
      img.removeAttribute("srcset");
      img.removeAttribute("sizes");
      const src = img.getAttribute("src") ?? "";
      if (!isRemoteMedia(src)) continue;
      if (!isHttpUrl(src)) {
        img.replaceWith(doc.createTextNode((img.getAttribute("alt") ?? "").trim()));
        continue;
      }
      const a = doc.createElement("a");
      a.setAttribute("href", src);
      a.setAttribute("target", "_blank");
      a.setAttribute("rel", "noopener noreferrer nofollow");
      a.className = "elpis-ext-img";
      a.title = t("chat:render.external_image");
      let host = "";
      try {
        host = new URL(src, window.location.href).hostname;
      } catch {
        host = "";
      }
      const iconClass = doc.createElement("i");
      iconClass.className = "ph ph-image";
      a.appendChild(iconClass);
      const alt = (img.getAttribute("alt") ?? "").trim();
      a.appendChild(
        doc.createTextNode(
          " " +
            (alt ? alt + " — " : "") +
            (host ? t("chat:render.external_image_from", { host }) : t("chat:render.external_image_link")),
        ),
      );
      img.parentNode?.replaceChild(a, img);
    }
    for (const el of Array.from(root.querySelectorAll("video, audio, source, track, input"))) {
      for (const at of ["src", "poster", "srcset"]) {
        if (el.hasAttribute(at) && isRemoteMedia(el.getAttribute(at))) el.removeAttribute(at);
      }
    }
    for (const el of Array.from(root.querySelectorAll("[style]"))) {
      if (/url\s*\(/i.test(el.getAttribute("style") ?? "")) el.removeAttribute("style");
    }
    return root.innerHTML;
  } catch (err) {
    log.warnThrottled("media-filter", "[chat] external media filter failed", err);
    return html;
  }
}

/** Keeps only the safe presentation declarations of inline style (allow-list, without `url(`, `expression` or escapes). */
function filterStyle(value: string): string {
  const output: string[] = [];
  let depth = 0;
  let start = 0;
  const decls: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    else if (c === ";" && depth === 0) {
      decls.push(value.slice(start, i));
      start = i + 1;
    }
  }
  decls.push(value.slice(start));
  for (const d of decls) {
    const k = d.indexOf(":");
    if (k < 1) continue;
    const prop = d.slice(0, k).trim().toLowerCase();
    const val = d.slice(k + 1).trim();
    if (!SAFE_STYLE_PROPERTIES.has(prop) || !val) continue;
    if (
      /url\s*\(|image-set|cross-fade|element\s*\(|expression|@import|javascript:|\\|\/\*|var\s*\(/i.test(val)
    )
      continue;
    output.push(prop + ":" + val);
  }
  return output.join(";");
}

/** Hooks of all DOMPurify passes: `style` outside SVG filtered by allow-list (`position:fixed|sticky` brought back to `static` elsewhere), link with `target` without access to `window.opener`. */
function installHooks(purify: Purify): void {
  if (hooks.has(purify)) return;
  hooks.add(purify);
  purify.addHook("uponSanitizeAttribute", (node, raw) => {
    const data = raw as AttributeDatum;
    if (data.attrName === "style" && data.attrValue) {
      data.attrValue = data.attrValue.replace(FLOATING_POSITION, "position:static");
      const inSvg = node instanceof Element && node.closest("svg") !== null;
      if (!inSvg) data.attrValue = filterStyle(data.attrValue);
    }
  });
  purify.addHook("afterSanitizeAttributes", (node) => {
    if (node instanceof Element && node.hasAttribute("target"))
      node.setAttribute("rel", "noopener noreferrer");
  });
}

/** Sanitiser of an HTML; `decorate` works on the sanitised nodes of an HTML with code blocks, before they become text. */
export type Purifier = (html: unknown, decorate?: (root: ParentNode) => void) => string;

/** Sanitises an HTML; without a usable DOMPurify, the text is escaped (never raw HTML). */
export function createPurifier(purify: Purify | undefined): Purifier {
  if (purify && typeof purify.sanitize === "function") installHooks(purify);
  return (html, decorate) => {
    if (html === null || html === undefined) return "";
    const raw = String(html as string);
    if (!raw) return "";
    if (purify && typeof purify.sanitize === "function") {
      try {
        const config = {
          ADD_ATTR: ["target"],
          FORBID_TAGS: FORBIDDEN_TAGS,
          FORBID_ATTR: FORBIDDEN_ATTRIBUTES,
        };
        if (!decorate || !/<pre/i.test(raw)) return neutralizeRemoteMedia(purify.sanitize(raw, config));
        const holder = document.createElement("template");
        holder.content.append(purify.sanitize(raw, { ...config, RETURN_DOM_FRAGMENT: true }) ?? "");
        decorate(holder.content);
        return neutralizeRemoteMedia(holder.innerHTML);
      } catch (err) {
        log.warnThrottled("sanitizer", "[chat] sanitizer failed, text escaped", err);
        return escapeHtml(raw);
      }
    }
    return escapeHtml(raw);
  };
}

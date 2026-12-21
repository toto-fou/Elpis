// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/code-blocks.ts — code block decoration (wrapper, header, actions) added to sanitised nodes, and Copy / Preview actions by event delegation. */
import { restaurerMarqueursTour } from "@elpis/common/marqueurs-tour";

import { escapeHtml } from "../../../utils/pure-utils.ts";
import { openPreview } from "./preview.ts";
import { looksLikeSvg } from "./svg.ts";
import { t } from "../../../platform/i18n.ts";
import { log } from "../../../platform/log";

/** Attribute of the decoration's commands: outside the DOMPurify allow-list, so absent from any HTML written by the model. */
export const ACTION_ATTRIBUTE = "elpis-act";

const SPECIAL_LANGUAGES = new Set(["chart-ref", "elpis-skin", "mermaid", "svg"]);
const SVG_LANGUAGES = new Set(["", "xml", "html", "plaintext"]);
const copyIcon = (): string =>
  `<i class="ph ph-copy"></i><span class="sr-only">${t("common:actions.copy")}</span>`;
const copyFailedIcon = (): string =>
  `<i class="ph ph-warning"></i><span class="sr-only">${t("chat:render.copy_failed")}</span>`;
const copiedIcon = (): string =>
  `<i class="ph ph-check text-green-400"></i><span class="sr-only">${t("chat:render.copied")}</span>`;
const previewIcon = (): string => `<i class="ph ph-eye"></i><span>${t("chat:render.preview")}</span>`;
const codeIcon = (): string => `<i class="ph ph-code"></i><span>${t("chat:render.code")}</span>`;
const previewTitle = (): string => t("chat:render.show_page");
const codeTitle = (): string => t("chat:render.back_to_code");
const copyButton = (): string =>
  `<button type="button" class="copy-btn" ${ACTION_ATTRIBUTE}="copier" title="${t("common:actions.copy")}" aria-label="${t("common:actions.copy")}">${copyIcon()}</button>`;
const previewButton = (): string =>
  `<button type="button" ${ACTION_ATTRIBUTE}="apercu" title="${previewTitle()}">${previewIcon()}</button>`;

interface PreviewOpen {
  frame: HTMLIFrameElement;
  cancel: () => void;
}

const previews = new WeakMap<Element, PreviewOpen>();
const handled = new WeakSet<Event>();
let installed = false;

/** Language (in lowercase) read from the `class` attribute of a `code`: first `language-…` class. */
function languageOfClasses(classes: string): string {
  for (const c of classes.split(/\s+/)) if (c.startsWith("language-")) return c.slice(9).toLowerCase();
  return "";
}

/** True for an ordinary code block; false for the languages replaced by a card, a chart or a diagram, and for code that is an SVG. */
export function isPlainBlock(lang: string, text: () => string): boolean {
  if (SPECIAL_LANGUAGES.has(lang)) return false;
  return !(SVG_LANGUAGES.has(lang) && looksLikeSvg(text()));
}

/** Wrapper, header and actions around a block; `classes` and `body` are already safe HTML. */
export function wrapBlock(lang: string, classes: string, body: string): string {
  const language = lang.toLowerCase();
  return (
    '<div class="code-wrapper relative group mb-4"><div class="copy-sticky"><div class="code-actions">' +
    (language === "html" ? previewButton() : "") +
    copyButton() +
    '</div></div><div class="code-header flex justify-between items-center px-3 py-1.5"><span class="text-xs font-bold text-gray-400 font-mono">' +
    escapeHtml((language || "code").toUpperCase()) +
    '</span></div><pre class="custom-style-applied" data-cb-done="1"><code class="' +
    classes +
    '">' +
    body +
    "</code></pre></div>"
  );
}

/** Decorates the ordinary `<pre><code>` blocks of sanitised nodes; the others stay as they are. Never on a string: an attribute value could pass for a block. */
export function wrapCodeBlocks(root: ParentNode): void {
  for (const code of root.querySelectorAll("pre > code[class]")) {
    const pre = code.parentElement;
    if (!pre || pre.attributes.length || pre.childNodes.length > 1 || code.attributes.length > 1) continue;
    const lang = languageOfClasses(code.className);
    if (!isPlainBlock(lang, () => code.textContent)) continue;
    const shell = document.createElement("template");
    shell.innerHTML = wrapBlock(lang, "", "");
    shell.content.querySelector("code")?.replaceWith(code);
    pre.replaceWith(shell.content);
  }
}

function preOf(wrapper: Element): HTMLElement | null {
  return (Array.from(wrapper.children).find((c) => c.tagName === "PRE") as HTMLElement | undefined) ?? null;
}

function codeText(wrapper: Element): string {
  const pre = preOf(wrapper);
  return (pre?.querySelector("code") ?? pre)?.textContent ?? "";
}

/** Copies `raw` (turn markers restored) to the clipboard and shows "Copied" on the button for two seconds. */
export async function copyText(raw: string, button: HTMLElement): Promise<void> {
  const text = restaurerMarqueursTour(raw);
  try {
    if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
    else {
      const ta = Object.assign(document.createElement("textarea"), { value: text });
      ta.style.cssText = "position:fixed;left:-9999px";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    button.innerHTML = copiedIcon();
    setTimeout(() => {
      button.innerHTML = copyIcon();
    }, 2000);
  } catch (err) {
    log.warn("[chat] code copy failed", err);
    button.innerHTML = copyFailedIcon();
    setTimeout(() => {
      button.innerHTML = copyIcon();
    }, 2000);
  }
}

/** Copy button built in the DOM, for fallback blocks that lack the engine's decoration. */
export function createCopyButton(raw: string): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.className = "copy-btn";
  btn.title = t("common:actions.copy");
  btn.setAttribute("aria-label", t("common:actions.copy"));
  btn.innerHTML = copyIcon();
  btn.onclick = () => void copyText(raw, btn);
  return btn;
}

function togglePreview(button: HTMLElement, wrapper: Element): void {
  const pre = preOf(wrapper);
  const open = previews.get(wrapper);
  open?.cancel();
  if (open) {
    open.frame.remove();
    previews.delete(wrapper);
    if (pre) pre.style.display = "";
    button.innerHTML = previewIcon();
    button.title = previewTitle();
    return;
  }
  const frame = document.createElement("iframe");
  frame.className = "code-preview-frame";
  previews.set(wrapper, { frame, cancel: openPreview(frame, codeText(wrapper)) });
  wrapper.appendChild(frame);
  if (pre) pre.style.display = "none";
  button.innerHTML = codeIcon();
  button.title = codeTitle();
}

/** Runs the action of a decoration command hit by the event; the text is read at click time. False if the event concerns none. */
export function actOnWrapper(event: Event): boolean {
  if (handled.has(event)) return true;
  const target = event.target as Element | null;
  const button =
    target && typeof target.closest === "function"
      ? target.closest<HTMLElement>("button[" + ACTION_ATTRIBUTE + "]")
      : null;
  const wrapper = button?.closest(".code-wrapper");
  if (!button || !wrapper) return false;
  handled.add(event);
  const action = button.getAttribute(ACTION_ATTRIBUTE);
  if (action === "copier") void copyText(codeText(wrapper), button);
  else if (action === "apercu") togglePreview(button, wrapper);
  return true;
}

/** Single click listener on the decoration across the whole page, for Markdown bodies that do not forward their clicks. */
export function installCodeDelegation(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener("click", actOnWrapper);
}

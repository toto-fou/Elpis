// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/motion.ts — interface animations: the account's choice (follow the system, full, reduced) applied to the code and the style sheets, kept in the browser for the next load. */

import { log } from "./log";

export type MotionChoice = "system" | "full" | "reduced";

/** Local storage key: the last choice applied in this browser (absent: follow the system). */
export const MOTION_STORAGE_KEY = "elpis-mouvement";
const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";
const REDUCED_PATTERN = /\(\s*prefers-reduced-motion\s*(?::\s*(reduce|no-preference)\s*)?\)/g;

let choice: MotionChoice = "system";
let matchMediaSource: typeof window.matchMedia | undefined;
let systemQuery: MediaQueryList | null = null;
// Inverted rules and their original text: strong references, so a rule read again keeps its identity.
const originals = new Map<CSSMediaRule, string>();
let seenSheets = new WeakSet<CSSStyleSheet>();
let observer: MutationObserver | null = null;

/** Choice read from a setting or from storage; any other value follows the system. */
export function readMotionChoice(v: unknown): MotionChoice {
  return v === "full" || v === "reduced" ? v : "system";
}

/** The system's "reduce motion" preference; the query list is kept (read at every frame of the thread glide). */
function systemPrefersReduced(): boolean {
  try {
    if (window.matchMedia !== matchMediaSource) {
      systemQuery?.removeEventListener?.("change", apply);
      matchMediaSource = window.matchMedia;
      systemQuery = window.matchMedia(REDUCED_QUERY);
      systemQuery.addEventListener?.("change", apply);
    }
    return !!systemQuery?.matches;
  } catch (err) {
    log.debug("[motion] media query unavailable", err);
    return false;
  }
}

/** Reduced motion for this choice: the account's, otherwise the system preference. */
export function reducedMotionFor(c: MotionChoice): boolean {
  return c === "system" ? systemPrefersReduced() : c === "reduced";
}

/** Reduced motion in force on the page. */
export function reducedMotion(): boolean {
  return reducedMotionFor(choice);
}

/** The choice this browser kept: set at load, the account settings confirm it. */
export function storedMotionChoice(): MotionChoice {
  try {
    return readMotionChoice(localStorage.getItem(MOTION_STORAGE_KEY));
  } catch (err) {
    log.debug("[motion] stored choice unreadable", err);
    return "system";
  }
}

/** Inverts the motion preference read by the media queries of these rules, groups and nested rules included. */
function invert(rules: CSSRuleList): void {
  for (const r of Array.from(rules)) {
    if (r instanceof CSSMediaRule && !originals.has(r)) {
      const text = r.media.mediaText;
      if (text.includes("prefers-reduced-motion")) {
        originals.set(r, text);
        r.media.mediaText = text.replace(
          REDUCED_PATTERN,
          (_, v) => `(prefers-reduced-motion: ${v === "no-preference" ? "reduce" : "no-preference"})`,
        );
      }
    }
    const children = (r as Partial<CSSGroupingRule>).cssRules;
    if (children?.length) invert(children);
  }
}

/** A sheet loaded later (skin, page on demand): inverted in turn. */
function onSheetLoad(e: Event): void {
  if (e.target instanceof HTMLLinkElement) apply();
}

/** Brings the sheets in line with the choice: inverted when it contradicts the system (sheets only read the system), restored otherwise. */
function apply(): void {
  if (typeof document === "undefined") return;
  if (choice === "system" || (choice === "reduced") === systemPrefersReduced()) {
    for (const [rule, text] of originals) rule.media.mediaText = text;
    originals.clear();
    seenSheets = new WeakSet();
    observer?.disconnect();
    observer = null;
    document.removeEventListener("load", onSheetLoad, true);
    return;
  }
  for (const sheet of Array.from(document.styleSheets)) {
    if (seenSheets.has(sheet)) continue;
    seenSheets.add(sheet);
    try {
      invert(sheet.cssRules);
    } catch (err) {
      log.debug("[motion] stylesheet unreadable", err);
    }
  }
  if (observer) return;
  observer = new MutationObserver(apply);
  observer.observe(document.head, { childList: true, subtree: true, characterData: true });
  document.addEventListener("load", onSheetLoad, true);
}

/** Applies the account's choice and keeps it for the next page load. */
export function setMotion(v: unknown): void {
  choice = readMotionChoice(v);
  try {
    if (choice === "system") localStorage.removeItem(MOTION_STORAGE_KEY);
    else localStorage.setItem(MOTION_STORAGE_KEY, choice);
  } catch (err) {
    log.debug("[motion] choice not stored", err);
  }
  apply();
}

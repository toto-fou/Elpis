// SPDX-License-Identifier: MIT
/** services/browser/src/locator.ts — target resolution: Playwright's official locators, refs given by pw_find, fallbacks (shadow DOM, frames, text), candidates and not-found errors. */
import type { Frame, Locator, Page } from "playwright";

import type { RefLocator, ServiceContext } from "./context.ts";
import { climbToInteractive, innermostVisible, firstVisible } from "./interaction.ts";
import type { Box, DescribedElement, ClickPoint } from "./page_util.ts";
import { clickPoint, sourceOf } from "./page_util.ts";
import { codedError } from "./request.ts";
import type { TargetParams, TargetSuggestion } from "./result_util.ts";
import { rankSuggestions, describeLocator, escapeCss, xpathLiteral, ariaNodes } from "./result_util.ts";
import { noteFailure, tolerated } from "./best-effort.ts";

/** Scope of a locator: the page or one of its frames (same Locator API). */
type Scope = Page | Frame;

/** What resolveOfficialLocator reads: the target, plus the whole accessible name (`whole_name`) and a CSS filter on a descendant (`filter_has`). */
export interface LocatorParams extends TargetParams {
  whole_name?: boolean;
  filter_has?: string;
}

/** Target of a tool (ref or by_*) as received: `nth` can come empty (''). */
type ToolParams = Omit<LocatorParams, "nth"> & { nth?: number | string | null };

/** List kept for a by_* target: `n` elements, by whole name (`exact`, `partial` = matches by substring) or by substring. */
interface TargetList {
  list: Locator;
  n: number;
  nameMatch: "exact" | "substring" | null;
  partial?: number;
  params: LocatorParams;
}

/** Target of a tool: the `nth` element or the whole list (`loc`); `refBase` when a ref gave it. */
export interface ResolvedTarget extends TargetList {
  nth: number | null;
  loc: Locator;
  refBase?: string;
}

/** Element found in the page with its checked click point. */
type FoundPoint = ClickPoint & { found: true };

/** Element found by the fallback ladder: its locator and the page or frame that holds it. */
interface LocatorFallback {
  locator: Locator;
  frame: Scope;
  strategy: string;
  coords?: undefined;
}

/** Element that only its position reaches (shadow DOM, text walk): checked click point. */
interface PointFallback {
  locator: null;
  frame: Page;
  strategy: "shadow-dom" | "shadow-dom-text" | "js-text-walk";
  coords: { x: number; y: number };
  hit: boolean;
  cover?: DescribedElement | null;
  element: DescribedElement;
}

/** Text taken for a selector that matches nothing. */
interface MissingFallback {
  locator: null;
  frame: Page;
  strategy: "not_found";
  coords?: undefined;
}

export type Fallback = LocatorFallback | PointFallback | MissingFallback;

/** Element as describeNode describes it: ARIA role, approximate accessible name, states; `in_viewport` and `xpath` on request. */
export interface DescribedNode {
  tag: string;
  role: string | null;
  name: string;
  text: string;
  checked?: boolean | "mixed";
  value?: string;
  disabled?: true;
  expanded?: boolean;
  in_viewport?: boolean;
  xpath?: string;
}

/** Element read by describeNode: the form control properties, absent from the other elements. */
type ElementLu = Element &
  Partial<
    Pick<
      HTMLInputElement,
      "checked" | "disabled" | "indeterminate" | "labels" | "multiple" | "size" | "value"
    >
  >;

type RoleAria = Parameters<Page["getByRole"]>[0];

/** Candidate of an ambiguous target, with a ref that pw_act can use again. */
interface TargetCandidate {
  index: number;
  ref: string;
  role: string | null;
  name: string;
  text?: string;
}

/** Click state of a locator: its checked click point when it is visible. */
type ClickState = (ClickPoint & { visible: true }) | { visible: false };

/** Visible interactive element close to a failed selector. */
interface Alternative {
  selector: string;
  tag: string;
  text: string;
  aria_label: string;
  rect: Box;
  center: { x: number; y: number };
}

/** Options of resolveFallback: target fields for the not-found error, accepted click position, grace wait. */
interface FallbackOptions {
  params?: TargetParams | null;
  coords?: boolean;
  graceMs?: number;
}

// Element found in the open shadow roots by a CSS selector (any depth): checked click point (`clickPoint`), else null.
async function shadowDOMQuery(page: Page, selector: string): Promise<FoundPoint | null> {
  try {
    return await page.evaluate(
      ({ sel, srcPoint }) => {
        const atPoint = new Function(`return (${srcPoint})`)() as typeof clickPoint;
        function deepQuery(root: ParentNode): FoundPoint | null {
          try {
            const el = root.querySelector(sel);
            const p = el ? atPoint(el) : null;
            if (p) return { found: true, ...p };
          } catch (e) {
            if (!(e instanceof DOMException && e.name === "SyntaxError")) throw e;
            /* invalid selector here: the shadow roots are still scanned */
          }
          for (const child of root.querySelectorAll("*")) {
            if (!child.shadowRoot) continue;
            const result = deepQuery(child.shadowRoot);
            if (result) return result;
          }
          return null;
        }
        return deepQuery(document);
      },
      { sel: selector, srcPoint: sourceOf(clickPoint) },
    );
  } catch (e) {
    noteFailure("localisateur.deepQuery", e);
    return null;
  }
}

// Element whose RENDERED text (without <script> nor <style>) contains `text`, page and open shadow roots: checked click point, else null.
export async function shadowDOMQueryByText(page: Page, text: string): Promise<FoundPoint | null> {
  try {
    return await page.evaluate(
      ({ txt, srcPoint }) => {
        const atPoint = new Function(`return (${srcPoint})`)() as typeof clickPoint;
        const wanted = txt.toLowerCase();
        const renderedText = (el: Element) => {
          let t = "";
          const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
            acceptNode: (n) =>
              n.parentElement && /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(n.parentElement.tagName)
                ? NodeFilter.FILTER_REJECT
                : NodeFilter.FILTER_ACCEPT,
          });
          while (w.nextNode()) t += w.currentNode.textContent;
          return t.replace(/\s+/g, " ").trim();
        };
        function deepTextQuery(root: ParentNode): FoundPoint | null {
          for (const el of root.querySelectorAll(
            'button, a, [role="button"], [role="link"], span, div, li, td, th, label',
          )) {
            const elText = renderedText(el);
            if (elText.length < 200 && elText.toLowerCase().includes(wanted)) {
              const p = atPoint(el);
              if (p) return { found: true, ...p };
            }
          }
          for (const el of root.querySelectorAll("*")) {
            if (!el.shadowRoot) continue;
            const result = deepTextQuery(el.shadowRoot);
            if (result) return result;
          }
          return null;
        }
        return deepTextQuery(document);
      },
      { txt: text, srcPoint: sourceOf(clickPoint) },
    );
  } catch (e) {
    noteFailure("localisateur.deepTextQuery", e);
    return null;
  }
}

// Attached frames of the page, once each (page.frames() already gives the nested ones).
export function getAllFrames(page: Page, maxDepth = 5): Frame[] {
  const frames: Frame[] = [];
  const views = new Set<Frame>();
  function collect(frameList: Frame[], depth: number) {
    if (depth > maxDepth) return;
    for (const f of frameList) {
      if (views.has(f) || f.isDetached()) continue;
      views.add(f);
      frames.push(f);
      try {
        collect(f.childFrames(), depth + 1);
      } catch (e) {
        noteFailure("localisateur.collect", e);
        /* frame detached meanwhile */
      }
    }
  }
  collect([page.mainFrame()], 0);
  return frames;
}

export function isLikelyText(selector: string): boolean {
  // Whatever looks like human text is accepted: only clear CSS or XPath patterns are left out.
  if (!selector || selector.length < 2) return false;
  if (selector.startsWith("#") || selector.startsWith(".") || selector.startsWith("[")) return false;
  if (selector.startsWith("//") || selector.startsWith("(//")) return false;
  if (selector.startsWith("css=") || selector.startsWith("xpath=") || selector.startsWith("id="))
    return false;
  if (selector.includes(">>") || selector.includes("::")) return false;
  // If it has alphabetic characters (any script) and no CSS combinators, it's likely text
  if (/[{}>+~]/.test(selector)) return false;
  return /[a-zA-ZÀ-ÿа-яА-Я\u4e00-\u9fff]/.test(selector);
}

async function tryLocatorInContext(
  scope: Scope,
  selector: string,
  visTimeout = 150,
): Promise<Locator | null> {
  try {
    const isXPath = selector.startsWith("//") || selector.startsWith("(//");
    const loc = isXPath ? scope.locator(`xpath=${selector}`) : scope.locator(selector);
    const count = await loc.count().catch(tolerated("localisateur.count", 0));
    if (count > 0) {
      const first = loc.first();
      const visible = await first
        .isVisible({ timeout: visTimeout })
        .catch(tolerated("localisateur.isVisible", false));
      if (visible) return first;
    }
  } catch (e) {
    noteFailure("localisateur.tryLocatorInContext", e);
    /* invalid selector for this scope */
  }
  return null;
}

function escapeRegex(s: unknown): string {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Element described IN the page: ARIA role (explicit, else the implicit one of the HTML), approximate accessible name, states, without the value of a checkbox.
export function describeNode(el: ElementLu, { xpath = false }: { xpath?: boolean } = {}): DescribedNode {
  const tag = el.tagName.toLowerCase();
  const type = (el.getAttribute("type") || "").toLowerCase();
  const implicit = () => {
    if (tag === "input") {
      if (type === "hidden" || type === "file" || type === "color") return null;
      if (type === "checkbox" || type === "radio") return type;
      if (["button", "submit", "reset", "image"].includes(type)) return "button";
      if (type === "range") return "slider";
      if (type === "number") return "spinbutton";
      if (type === "search") return el.hasAttribute("list") ? "combobox" : "searchbox";
      return el.hasAttribute("list") ? "combobox" : "textbox";
    }
    if (tag === "a" || tag === "area") return el.hasAttribute("href") ? "link" : null;
    if (tag === "select") return el.multiple || el.size! > 1 ? "listbox" : "combobox";
    if (/^h[1-6]$/.test(tag)) return "heading";
    if (tag === "img") return el.getAttribute("alt") === "" ? "presentation" : "img";
    return (
      (
        {
          button: "button",
          summary: "button",
          textarea: "textbox",
          option: "option",
          nav: "navigation",
          main: "main",
          ul: "list",
          ol: "list",
          li: "listitem",
          table: "table",
          tr: "row",
          td: "cell",
          th: "columnheader",
          dialog: "dialog",
          progress: "progressbar",
          form: "form",
          fieldset: "group",
          article: "article",
          aside: "complementary",
          header: "banner",
          footer: "contentinfo",
        } as Record<string, string>
      )[tag] || null
    );
  };
  const role = (el.getAttribute("role") || "").trim().split(/\s+/)[0] || implicit();
  const net = (s: unknown) =>
    String(s || "")
      .replace(/\s+/g, " ")
      .trim();
  const field = ["input", "select", "textarea"].includes(tag);
  const parId = (ids: string) =>
    ids
      .split(/\s+/)
      .map((id) => (document.getElementById(id) || ({} as { textContent?: string })).textContent || "")
      .join(" ");
  const accessibleName =
    net(el.getAttribute("aria-label")) ||
    net(parId(el.getAttribute("aria-labelledby") || "")) ||
    net(
      el.labels
        ? Array.from(el.labels)
            .map((l) => l.textContent)
            .join(" ")
        : "",
    ) ||
    (field ? "" : net(el.textContent)) ||
    (["button", "submit", "reset"].includes(type) ? net(el.value) : "") ||
    net(el.getAttribute("alt")) ||
    net(el.getAttribute("title")) ||
    net(el.getAttribute("placeholder"));
  const out: DescribedNode = {
    tag,
    role,
    name: accessibleName.substring(0, 80),
    text: field ? "" : net(el.textContent).substring(0, 80),
  };
  const caseNative = tag === "input" && (type === "checkbox" || type === "radio");
  if (
    (["checkbox", "radio", "switch", "menuitemcheckbox", "menuitemradio"] as (string | null)[]).includes(role)
  ) {
    const aria = el.getAttribute("aria-checked");
    out.checked = caseNative
      ? el.indeterminate
        ? "mixed"
        : el.checked
      : aria === "mixed"
        ? "mixed"
        : aria === "true";
  } else if (field && !["button", "submit", "reset", "image", "hidden", "file", "password"].includes(type)) {
    out.value = String(el.value || "").substring(0, 80);
  }
  if (
    el.disabled ||
    el.getAttribute("aria-disabled") === "true" ||
    (el.closest && el.closest("fieldset:disabled"))
  )
    out.disabled = true;
  const open = el.getAttribute("aria-expanded");
  if (open !== null) out.expanded = open === "true";
  if (xpath) {
    const path = (n: Element | null): string => {
      if (n!.id && /^[a-zA-Z][\w-]*$/.test(n!.id)) return `//*[@id="${n!.id}"]`;
      const parts: string[] = [];
      while (n && n.nodeType === 1 && n.tagName !== "HTML") {
        let i = 1,
          sib = n.previousElementSibling;
        while (sib) {
          if (sib.tagName === n.tagName) i++;
          sib = sib.previousElementSibling;
        }
        parts.unshift(`${n.tagName.toLowerCase()}[${i}]`);
        n = n.parentElement;
      }
      return "/html/" + parts.join("/");
    };
    const r = el.getBoundingClientRect();
    out.in_viewport = r.top >= 0 && r.top <= window.innerHeight;
    out.xpath = path(el);
  }
  return out;
}

// Explicit fields (by_role, by_text…) go straight to Playwright's getBy* API: no CSS string to parse.
export function resolveOfficialLocator(page: Scope, params: LocatorParams): Locator | null {
  const {
    by_role,
    by_name,
    by_text,
    by_label,
    by_placeholder,
    by_test_id,
    by_alt,
    by_title,
    by_css,
    by_xpath,
    filter_has_text,
    filter_has,
    nth,
    exact = false,
  } = params;
  let loc: Locator;
  if (by_role) {
    const opts: { name?: string | RegExp; exact?: boolean } = {};
    // whole_name: the whole name (case and edge spaces ignored) instead of a substring.
    const cut = typeof by_name === "string" && by_name.length > 1 && by_name.endsWith("…");
    const accessibleName = cut ? by_name.slice(0, -1) : by_name;
    if (by_name)
      opts.name =
        exact && !cut
          ? by_name
          : new RegExp(
              params.whole_name && !cut
                ? `^\\s*${escapeRegex(accessibleName)}\\s*$`
                : cut
                  ? `^\\s*${escapeRegex(accessibleName)}`
                  : escapeRegex(accessibleName),
              "i",
            );
    if (exact) opts.exact = true;
    loc = page.getByRole(by_role as RoleAria, opts);
  } else if (by_text) {
    loc = page.getByText(by_text, { exact });
  } else if (by_label) {
    loc = page.getByLabel(by_label, { exact });
  } else if (by_placeholder) {
    loc = page.getByPlaceholder(by_placeholder, { exact });
  } else if (by_alt) {
    loc = page.getByAltText(by_alt, { exact });
  } else if (by_title) {
    loc = page.getByTitle(by_title, { exact });
  } else if (by_test_id) {
    loc = page.getByTestId(by_test_id);
  } else if (by_css) {
    loc = page.locator(by_css);
  } else if (by_xpath) {
    loc = page.locator(`xpath=${by_xpath}`);
  } else {
    return null;
  }
  if (filter_has_text) loc = loc.filter({ hasText: filter_has_text });
  if (filter_has) loc = loc.filter({ has: page.locator(filter_has) });
  if (nth !== undefined && nth !== null && nth >= 0) loc = loc.nth(nth);
  return loc;
}

// Locators of a session by opaque ref, so that pw_act reuses what pw_find found.
export const REF_TTL_MS = 5 * 60 * 1000; // 5 minutes

export function storeLocatorRef(
  ctx: ServiceContext,
  sid: string,
  locator: Locator,
  params: LocatorParams,
  frame: RefLocator["frame"] = null,
): string {
  const { locatorRefs } = ctx;
  const ref = `loc_${Math.random().toString(36).substring(2, 14)}`;
  locatorRefs.set(ref, {
    sid,
    locator,
    params,
    frame,
    expires_at: Date.now() + REF_TTL_MS,
  });
  // Expired refs are dropped once the table has grown.
  if (locatorRefs.size > 200) {
    const now = Date.now();
    for (const [k, v] of locatorRefs.entries()) {
      if (v.expires_at < now) locatorRefs.delete(k);
    }
  }
  return ref;
}

export function resolveRef(
  ctx: ServiceContext,
  ref: string,
  page: Page,
  sid: string | null = null,
): Locator | null {
  const { locatorRefs } = ctx;
  const entry = locatorRefs.get(ref);
  if (!entry) return null;
  if (entry.expires_at < Date.now()) {
    locatorRefs.delete(ref);
    return null;
  }
  // Cross-session safety: a ref minted for session A must not be usable in B.
  if (sid && entry.sid !== sid) return null;
  // Resolved again from its fields (a stored Locator can be detached), on the frame it came from.
  let scope: Scope = page;
  if (entry.frame && (entry.frame.name || entry.frame.url)) {
    const fr = page
      .frames()
      .find(
        (f) =>
          (entry.frame!.name && f.name() === entry.frame!.name) ||
          (entry.frame!.url && f.url() === entry.frame!.url),
      );
    if (fr) scope = fr;
  }
  return resolveOfficialLocator(scope, entry.params);
}

// Short wait for an absent target before "element_not_found" (the page may finish rendering).
export const NOT_FOUND_GRACE_MS = 2000;
// Shared cap of the large outputs (eval, extract, text), in JSON characters counted as the client does: under its budget of 24,000 nothing is cut again.
export const OUTPUT_CEILING = 20_000;
export const CEILING_HINT = `Output capped at ${OUTPUT_CEILING} characters.`;

// Default time of a gesture, shared by /action and /chain, below the client's 10 s: the error of the service arrives first.
export const ACTION_TIMEOUT_MS = 8000;

// Number of elements of a locator, after a short wait (`graceMs`) when there is none yet.
export async function waitForPresence(loc: Locator, graceMs: number): Promise<number> {
  let n = await loc.count().catch(tolerated("localisateur.count", 0));
  const fin = Date.now() + Math.max(0, graceMs);
  while (n === 0 && Date.now() < fin) {
    await new Promise((r) => setTimeout(r, 200));
    n = await loc.count().catch(tolerated("localisateur.count", 0));
  }
  return n;
}

// A by_* target resolved the same way by every tool: whole name preferred to a substring, `nth` counted on the kept list (`list`, `n`); `loc` = the `nth` element or the list.
export async function resolveTarget(
  scope: Scope,
  params: ToolParams | null | undefined,
  graceMs = 0,
): Promise<ResolvedTarget | null> {
  const { nth, ...withoutNth }: ToolParams = params || {};
  const base = resolveOfficialLocator(scope, withoutNth);
  if (!base) return null;
  const n0 = await waitForPresence(base, graceMs);
  let r: TargetList = { list: base, n: n0, nameMatch: null, params: withoutNth };
  if (
    n0 > 0 &&
    withoutNth.by_role &&
    withoutNth.by_name &&
    !withoutNth.exact &&
    !withoutNth.whole_name &&
    !String(withoutNth.by_name).endsWith("…")
  ) {
    const integer = { ...withoutNth, whole_name: true };
    const wholeLoc = resolveOfficialLocator(scope, integer)!;
    const ne = await wholeLoc.count().catch(tolerated("localisateur.count", 0));
    r =
      ne > 0
        ? { list: wholeLoc, n: ne, nameMatch: "exact", partial: n0, params: integer }
        : { ...r, nameMatch: "substring" };
  }
  const k = nth === undefined || nth === null || nth === "" ? null : Number(nth);
  if (k === null || !Number.isInteger(k) || k < 0) return { ...r, nth: null, loc: r.list };
  return { ...r, nth: k, loc: r.list.nth(k), params: { ...r.params, nth: k } };
}

// Does the fallback selector find an element (smartResolveLocator: text, attributes, iframes, shadow DOM)?
export async function foundByFallback(page: Page, selector: string): Promise<boolean> {
  try {
    const r = await smartResolveLocator(page, selector);
    if (r.coords) return true;
    if (!r.locator) return false;
    return (
      r.strategy !== "fallback" || (await r.locator.count().catch(tolerated("localisateur.count", 0))) > 0
    );
  } catch (e) {
    noteFailure("localisateur.trouveParRepli", e);
    return false;
  }
}

// Fallback by string: a real element (a CSS/XPath selector may appear within `graceMs`), else element_not_found with the closest targets; `coords` allowed for a click only.
export function resolveFallback(
  page: Page,
  selector: string,
  options?: FallbackOptions & { coords?: false },
): Promise<LocatorFallback>;
export function resolveFallback(
  page: Page,
  selector: string,
  options: FallbackOptions & { coords: true },
): Promise<LocatorFallback | PointFallback>;
export async function resolveFallback(
  page: Page,
  selector: string,
  { params = null, coords = false, graceMs = NOT_FOUND_GRACE_MS }: FallbackOptions = {},
): Promise<LocatorFallback | PointFallback> {
  const r = await smartResolveLocator(page, selector);
  if (r.coords && coords) return r;
  if (r.locator && (r.strategy !== "fallback" || (await waitForPresence(r.locator, graceMs)) > 0)) return r;
  throw await notFoundError(
    page,
    params,
    selector,
    r.coords ? " (only reachable by its position: use action=click)" : "",
  );
}

// A box ticked by script as a last resort: a real checkbox or radio button only, else the error of the gesture.
export async function checkByScript(locator: Locator, state: boolean, error: unknown): Promise<void> {
  const found = await locator
    .evaluate(
      (el: HTMLInputElement, v) => {
        if (el.tagName !== "INPUT" || !["checkbox", "radio"].includes(el.type)) return false;
        el.checked = v;
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      },
      state,
      { timeout: 1000 },
    )
    .catch(tolerated("localisateur.evaluate", false));
  if (!found) throw error;
}

// A click that would reach another element than the target (layer, banner, dialog over it): nothing was clicked.
export function interceptionError(
  target: DescribedElement | null | undefined,
  covering: DescribedElement | null | undefined,
) {
  const what = target && target.css ? `<${target.css}>` : "the target";
  const obstacle =
    covering && covering.css
      ? `<${covering.css}>${covering.text ? ` ("${covering.text}")` : ""}`
      : "another element";
  return codedError(
    "click_intercepted",
    `The click on ${what} would land on ${obstacle}, which covers it: nothing was clicked.`,
    {
      covering_element: covering || null,
      target_element: target || null,
      fix: 'Close or remove what covers the element (its close button, pw_act action="press" value="Escape"), or wait until it is gone (pw_wait condition="hidden" on it), then retry.',
    },
  );
}

// Click state of a locator (`clickPoint` in its frame); null when it is no longer attached.
export async function clickState(
  loc: Locator,
  position: { x?: number; y?: number } | null = null,
): Promise<ClickState | null> {
  return loc
    .evaluate(clickPoint, position, { timeout: 1500 })
    .then(
      (p): ClickState => (p ? { visible: true, ...p } : { visible: false }),
      tolerated("localisateur.etatClic", null),
    );
}

// Targets offered for one that is not found: roles and names of the page's ARIA snapshot, closest first.
export async function targetSuggestions(
  page: Page,
  params: TargetParams | null | undefined,
  selector: string | null | undefined,
  max = 5,
): Promise<TargetSuggestion[]> {
  const p: TargetParams = params || {};
  const wanted =
    p.by_name ||
    p.by_text ||
    p.by_label ||
    p.by_placeholder ||
    p.by_title ||
    p.by_alt ||
    p.by_test_id ||
    (selector && isLikelyText(selector) ? selector : "");
  let snapshot: string;
  try {
    snapshot = await page.locator("body").ariaSnapshot({ timeout: 2000 });
  } catch (e) {
    noteFailure("localisateur.suggestionsCible", e);
    return [];
  }
  return rankSuggestions(ariaNodes(snapshot), { name: wanted || "", role: p.by_role || "" }, max);
}

// The "element_not_found" error of a target, with the targets offered.
export async function notFoundError(
  page: Page,
  params: TargetParams | null | undefined,
  selector: string | null | undefined,
  detail = "",
) {
  const expr = describeLocator(params || {}, { first: false }) || JSON.stringify(selector || "");
  const suggestions = await targetSuggestions(page, params, selector).catch(
    tolerated("localisateur.suggestionsCible", []),
  );
  return codedError("element_not_found", `No element matches ${expr} on this page${detail}.`, {
    suggestions,
    fix: suggestions.length
      ? 'Retry with one of the `suggestions` targets, or look at the page with pw_find / pw_page(action="inspect").'
      : 'Look at the page with pw_page(action="inspect"); if the element shows up later, wait for it first (pw_wait condition="visible").',
  });
}

// First elements of an ambiguous target, each with a ref that pw_act can use again.
export async function targetCandidates(
  ctx: ServiceContext,
  loc: Locator,
  sid: string,
  params: LocatorParams,
  n: number,
  {
    refBase = null,
    frame = null,
    max = 5,
  }: { refBase?: string | null; frame?: RefLocator["frame"]; max?: number } = {},
): Promise<TargetCandidate[]> {
  const base = refBase || storeLocatorRef(ctx, sid, loc, params, frame);
  const out: TargetCandidate[] = [];
  for (let i = 0; i < Math.min(n, max); i++) {
    const d = await loc.nth(i).evaluate(describeNode).catch(tolerated("localisateur.evaluate", null));
    if (!d) continue;
    out.push({
      index: i,
      ref: `${base}#${i}`,
      role: d.role,
      name: d.name,
      ...(d.text && d.text !== d.name ? { text: d.text } : {}),
    });
  }
  return out;
}

export async function smartResolveLocator(page: Page, selector: string): Promise<Fallback> {
  // Models write tag:text("X") and text="X", which page.locator() refuses: both become :has-text(), Playwright's CSS extension.
  const origSelector = selector;
  selector = selector.replace(/:text\((["'`])([^"'`]+)\1\)/g, ":has-text($1$2$1)");
  selector = selector.replace(/:text=(["'`])([^"'`]+)\1/g, ":has-text($1$2$1)");
  if (/^text=["']/.test(selector)) {
    const m = selector.match(/^text=(["'])(.+)\1$/);
    if (m) selector = `*:has-text("${escapeCss(m[2]!.replace(/\\(.)/gs, "$1"))}")`;
  }
  if (selector !== origSelector) {
    console.log(`[smartResolve] Auto-rewrite: ${origSelector} → ${selector}`);
  }

  const isXPath = selector.startsWith("//") || selector.startsWith("(//");
  const isPlaywrightSyntax =
    selector.includes("text=") ||
    selector.includes("role=") ||
    selector.includes(">>") ||
    selector.startsWith("css=") ||
    selector.startsWith("xpath=");
  const textLike = isLikelyText(selector);
  const VIS_T = 150; // fast visibility probe timeout

  // Direct selector (CSS, XPath, Playwright syntax).
  const mainLoc = await tryLocatorInContext(page, selector, VIS_T);
  if (mainLoc) return { locator: mainLoc, frame: page, strategy: "direct" };

  // Text matching, what a model asks most often, for apps built on <div> and <span>.
  if (!isXPath && !isPlaywrightSyntax && textLike) {
    // 2a. getByText — direct text content match (case-insensitive)
    try {
      const tl = page.getByText(selector, { exact: false }).first();
      if (
        (await tl.count().catch(tolerated("localisateur.count", 0))) > 0 &&
        (await tl.isVisible({ timeout: VIS_T }).catch(tolerated("localisateur.isVisible", false)))
      ) {
        // Found text, but check if we should climb to interactive ancestor
        const climbed = await climbToInteractive(tl);
        return { locator: climbed || tl, frame: page, strategy: climbed ? "text+climb" : "text" };
      }
    } catch (e) {
      noteFailure("localisateur.smartResolveLocator", e);
      /* next strategy */
    }

    // The container that holds the text in a descendant: <div class="btn"><span>Valider</span></div>.
    try {
      for (const tag of ["button", "a", '[role="button"]', "[onclick]", "div", "span", "li", "td", "label"]) {
        const ht = await innermostVisible(page.locator(`${tag}:has-text("${escapeCss(selector)}")`));
        if (ht) return { locator: ht, frame: page, strategy: `has-text(${tag})` };
      }
    } catch (e) {
      noteFailure("localisateur.smartResolveLocator", e);
      /* next strategy */
    }

    // 2c. getByRole with name — covers buttons, links, etc. with accessible name
    try {
      for (const role of ["button", "link", "menuitem", "tab", "option", "checkbox", "radio"] as const) {
        const rl = page.getByRole(role, { name: selector, exact: false }).first();
        if (
          (await rl.count().catch(tolerated("localisateur.count", 0))) > 0 &&
          (await rl.isVisible({ timeout: VIS_T }).catch(tolerated("localisateur.isVisible", false)))
        )
          return { locator: rl, frame: page, strategy: `role(${role})` };
      }
    } catch (e) {
      noteFailure("localisateur.smartResolveLocator", e);
      /* next strategy */
    }

    // XPath on the OWN text of a rendered element (never html/body nor the source of a <script>), case ignored on a second try.
    try {
      const rendered =
        "not(ancestor-or-self::script or ancestor-or-self::style or ancestor-or-self::noscript or ancestor-or-self::template)";
      const xpaths = [
        `//body//*[${rendered}][text()[contains(normalize-space(.), ${xpathLiteral(selector)})]]`,
        `//body//*[${rendered}][text()[contains(translate(normalize-space(.), 'ABCDEFGHIJKLMNOPQRSTUVWXYZÀÂÄÉÈÊËÏÎÔÙÛÜÇ', 'abcdefghijklmnopqrstuvwxyzàâäéèêëïîôùûüç'), ${xpathLiteral(selector.toLowerCase())})]]`,
      ];
      for (const xp of xpaths) {
        const xl = await firstVisible(page.locator(`xpath=${xp}`));
        if (xl) {
          const climbed = await climbToInteractive(xl);
          return {
            locator: climbed || xl,
            frame: page,
            strategy: climbed ? "xpath-text+climb" : "xpath-text",
          };
        }
      }
    } catch (e) {
      noteFailure("localisateur.smartResolveLocator", e);
      /* next strategy */
    }

    // 2e. Text search in iframes
    try {
      const allFrames = getAllFrames(page);
      for (const frame of allFrames) {
        if (frame === page.mainFrame() || frame.isDetached()) continue;
        try {
          const fl = await firstVisible(frame.getByText(selector, { exact: false }));
          if (fl) return { locator: fl, frame, strategy: "iframe-text" };
        } catch (e) {
          noteFailure("localisateur.smartResolveLocator", e);
          /* next frame */
        }
      }
    } catch (e) {
      noteFailure("localisateur.smartResolveLocator", e);
      /* next strategy */
    }
  }

  // The same selector in the iframes.
  try {
    const allFrames = getAllFrames(page);
    for (const frame of allFrames) {
      if (frame === page.mainFrame() || frame.isDetached()) continue;
      const frameLoc = await tryLocatorInContext(frame, selector, VIS_T);
      if (frameLoc) return { locator: frameLoc, frame, strategy: "iframe" };
    }
  } catch (e) {
    noteFailure("localisateur.smartResolveLocator", e);
    /* next strategy */
  }

  // Attributes: aria-label, placeholder, name, title.
  if (!isXPath && !isPlaywrightSyntax) {
    const escapedSel = escapeCss(selector);
    const attrChecks = [
      { sel: `[aria-label="${escapedSel}"]`, name: "aria-label" },
      { sel: `[placeholder="${escapedSel}"]`, name: "placeholder" },
      { sel: `[name="${escapedSel}"]`, name: "name" },
      { sel: `[title="${escapedSel}"]`, name: "title" },
      // Case-insensitive via CSS i flag (works in modern browsers)
      { sel: `[aria-label="${escapedSel}" i]`, name: "aria-label-i" },
    ];
    for (const { sel, name } of attrChecks) {
      try {
        const al = page.locator(sel).first();
        if (
          (await al.count().catch(tolerated("localisateur.count", 0))) > 0 &&
          (await al.isVisible({ timeout: VIS_T }).catch(tolerated("localisateur.isVisible", false)))
        )
          return { locator: al, frame: page, strategy: name };
      } catch (e) {
        noteFailure("localisateur.smartResolveLocator", e);
        /* next attribute */
      }
    }

    // data-testid, data-cy, data-qa
    for (const attr of ["data-testid", "data-cy", "data-qa", "data-automation", "data-test"]) {
      try {
        const al = page.locator(`[${attr}="${escapedSel}"]`).first();
        if (
          (await al.count().catch(tolerated("localisateur.count", 0))) > 0 &&
          (await al.isVisible({ timeout: VIS_T }).catch(tolerated("localisateur.isVisible", false)))
        )
          return { locator: al, frame: page, strategy: attr };
      } catch (e) {
        noteFailure("localisateur.smartResolveLocator", e);
        /* next attribute */
      }
    }
  }

  // Shadow DOM.
  if (!isXPath) {
    const shadowResult = await shadowDOMQuery(page, selector);
    if (shadowResult?.found)
      return {
        locator: null,
        frame: page,
        strategy: "shadow-dom",
        coords: { x: shadowResult.x, y: shadowResult.y },
        hit: shadowResult.hit,
        cover: shadowResult.cover,
        element: shadowResult.element,
      };
    if (textLike) {
      const shadowTextResult = await shadowDOMQueryByText(page, selector);
      if (shadowTextResult?.found)
        return {
          locator: null,
          frame: page,
          strategy: "shadow-dom-text",
          coords: { x: shadowTextResult.x, y: shadowTextResult.y },
          hit: shadowTextResult.hit,
          cover: shadowTextResult.cover,
          element: shadowTextResult.element,
        };
    }
  }

  // Last resort: any element with the text, then up to its clickable ancestor.
  if (textLike) {
    try {
      const jsResult = await page.evaluate(
        ({ text, srcPoint }): FoundPoint | { found: false } => {
          const atPoint = new Function(`return (${srcPoint})`)() as typeof clickPoint;
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
            acceptNode: (n) =>
              n.parentElement && /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(n.parentElement.tagName)
                ? NodeFilter.FILTER_REJECT
                : NodeFilter.FILTER_ACCEPT,
          });
          const needle = text.toLowerCase().trim();
          while (walker.nextNode()) {
            const node = walker.currentNode;
            if (node.textContent!.toLowerCase().trim().includes(needle)) {
              let el = node.parentElement;
              // Climb to nearest interactive ancestor
              const interactiveTags = new Set(["A", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "LABEL"]);
              let candidate = el;
              for (let i = 0; i < 8 && candidate; i++) {
                if (interactiveTags.has(candidate.tagName)) {
                  el = candidate;
                  break;
                }
                if (
                  candidate.getAttribute("role") === "button" ||
                  candidate.getAttribute("role") === "link" ||
                  candidate.getAttribute("role") === "menuitem" ||
                  candidate.getAttribute("role") === "tab" ||
                  candidate.hasAttribute("onclick") ||
                  candidate.hasAttribute("tabindex") ||
                  candidate.style.cursor === "pointer" ||
                  window.getComputedStyle(candidate).cursor === "pointer"
                ) {
                  el = candidate;
                  break;
                }
                candidate = candidate.parentElement;
              }
              if (!el) continue;
              const p = atPoint(el);
              if (p) return { found: true, ...p };
            }
          }
          return { found: false };
        },
        { text: selector, srcPoint: sourceOf(clickPoint) },
      );
      if (jsResult?.found)
        return {
          locator: null,
          frame: page,
          strategy: "js-text-walk",
          coords: { x: jsResult.x, y: jsResult.y },
          hit: jsResult.hit,
          cover: jsResult.cover,
          element: jsResult.element,
        };
    } catch (e) {
      noteFailure("localisateur.smartResolveLocator", e);
      /* next strategy */
    }
  }

  // CSS/XPath selector as it is, never a text taken for a selector.
  if (textLike && !isPlaywrightSyntax) return { locator: null, frame: page, strategy: "not_found" };
  const fallback = isXPath ? page.locator(`xpath=${selector}`) : page.locator(selector);
  return { locator: fallback.first(), frame: page, strategy: "fallback" };
}

// Visible interactive elements close to a selector that failed.
export async function findAlternatives(
  page: Page,
  failedSelector: string,
  maxSuggestions = 5,
): Promise<Alternative[]> {
  try {
    return await page.evaluate(
      ({ selector, max }) => {
        const results: Alternative[] = [];
        // Gather all interactive elements
        const interactives = document.querySelectorAll<HTMLElement>(
          'button, a, input, select, textarea, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [onclick], [tabindex]',
        );
        const needle = (selector || "").toLowerCase().trim();

        for (const el of interactives) {
          if (results.length >= max) break;
          const text = (el.textContent || "").trim().substring(0, 80);
          const ariaLabel = el.getAttribute("aria-label") || "";
          const placeholder = el.getAttribute("placeholder") || "";
          const title = el.getAttribute("title") || "";
          const rect = el.getBoundingClientRect();

          if (rect.width === 0 || rect.height === 0) continue;
          if (!el.offsetParent && el.tagName !== "BODY") continue; // hidden

          // Score similarity
          const haystack = `${text} ${ariaLabel} ${placeholder} ${title}`.toLowerCase();
          if (
            !needle ||
            haystack.includes(needle) ||
            needle.split(" ").some((w) => w.length > 2 && haystack.includes(w))
          ) {
            const tag = el.tagName.toLowerCase();
            const id = el.id ? `#${el.id}` : "";
            const cls =
              el.className && typeof el.className === "string" ? `.${el.className.split(" ")[0]}` : "";
            results.push({
              selector: id || `${tag}${cls}`,
              tag,
              text: text.substring(0, 60),
              aria_label: ariaLabel.substring(0, 40),
              rect: {
                x: Math.round(rect.x),
                y: Math.round(rect.y),
                w: Math.round(rect.width),
                h: Math.round(rect.height),
              },
              center: { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) },
            });
          }
        }
        return results;
      },
      { selector: failedSelector, max: maxSuggestions },
    );
  } catch (e) {
    noteFailure("localisateur.text", e);
    return [];
  }
}

// Target of a tool by ref or by_* (resolveTarget): `{ loc, n, nth… }`, `null` without criteria or for an unknown ref.
export async function targetFromParams(
  ctx: ServiceContext,
  page: Page,
  params: ToolParams | null | undefined,
  sid: string | null = null,
  graceMs = 0,
): Promise<ResolvedTarget | null> {
  if (!params) return null;
  const { ref, ...byParams } = params;
  if (ref) {
    const [baseRef, idxStr] = String(ref).split("#") as [string, string?];
    let loc = resolveRef(ctx, baseRef, page, sid);
    if (loc && idxStr !== undefined) loc = loc.nth(parseInt(idxStr, 10));
    return loc
      ? {
          loc,
          list: loc,
          n: await waitForPresence(loc, graceMs),
          nth: null,
          nameMatch: null,
          params: {},
          refBase: baseRef,
        }
      : null;
  }
  if (!Object.values(byParams).some((v) => v !== undefined && v !== null && v !== "")) return null;
  return resolveTarget(page, byParams, graceMs);
}

// Locator of a tool (/expect, /wait_for, captures, drag): first element if `first` (except a ref), the whole list for the counts.
export async function locatorFromParams(
  ctx: ServiceContext,
  page: Page,
  params: ToolParams | null | undefined,
  sid: string | null = null,
  { first = true }: { first?: boolean } = {},
): Promise<Locator | null> {
  const c = await targetFromParams(ctx, page, params, sid);
  if (!c) return null;
  return first && !c.refBase ? c.loc.first() : c.loc;
}

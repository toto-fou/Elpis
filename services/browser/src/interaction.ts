// SPDX-License-Identifier: MIT
/** services/browser/src/interaction.ts — gestures on a resolved element: interactive ancestor, overlays removed, form field of a label, ancestors for the AX memory, smart click. */
import type { Frame, Locator, Page } from "playwright";

import {
  decrireNoeud,
  erreurInterception,
  erreurIntrouvable,
  etatClic,
  resoudreRepli,
} from "./localisateur.ts";
import { erreurCodee } from "./requete.ts";
import { codeErreur } from "./result_util.ts";
import type { ParamsCible } from "./result_util.ts";
import { noteFailure, tolerated } from "./best-effort.ts";

type ChampFormulaire = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** Field found in the page for a label or a nearby text: method, and selector to locate it again. */
interface ChampResolu {
  method: string;
  id?: string;
  selector?: string | null;
  index?: boolean;
}

/** Real form field of a label, and the method that found it. */
interface ChampFormulaireResolu {
  locator: Locator;
  method: string;
}

/** Semantic ancestor of an element for the AX memory (closest first). */
interface AncetreAx {
  tag: string;
  role: string;
  name: string;
  expandable: boolean;
}

type OptionsClicPw = NonNullable<Parameters<Locator["click"]>[0]>;

interface OptionsSmartClick {
  timeout?: number;
  button?: OptionsClicPw["button"];
  /** Click point in the element, in pixels from its top left corner. */
  position?: { x: number; y: number } | null;
  params?: ParamsCible | null;
}

/** Clicked element: checked click point (`pointDeClic`) or described node (`decrireNoeud`). */
export interface ElementClique {
  css: string;
  role?: string;
  name?: string;
  text?: string;
  disabled?: true;
}

/** Click of smartClick that worked; a click by coordinates has neither `locator` nor `cadre`. */
interface ClicReussi {
  success: true;
  strategy: string;
  resolved: string;
  element?: ElementClique;
  locator?: Locator | null;
  cadre?: Page | Frame | null;
}

// First visible element of a list (the first `max` are looked at), else null.
export async function premierVisible(loc: Locator, max = 10): Promise<Locator | null> {
  const n = Math.min(await loc.count().catch(tolerated("interaction.count", 0)), max);
  for (let i = 0; i < n; i++)
    if (await loc.nth(i).isVisible({ timeout: 150 }).catch(tolerated("interaction.isVisible", false)))
      return loc.nth(i);
  return null;
}

// Innermost visible element of a list (none of the others below it): the button, not the page that holds it.
export async function plusInterieurVisible(loc: Locator): Promise<Locator | null> {
  const k = await loc
    .evaluateAll((els) => {
      const liste = els.slice(0, 400);
      for (let i = 0; i < liste.length; i++) {
        const e = liste[i]!;
        if (liste.some((o) => o !== e && e.contains(o))) continue;
        const r = e.getBoundingClientRect(),
          cs = getComputedStyle(e);
        if (r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none") return i;
      }
      return -1;
    })
    .catch(() => -1);
  return k >= 0 ? loc.nth(k) : null;
}

// From a text node up to the ancestor that really is interactive (apps built on <div> put the handler, the role and the state there), as long as it stays tight around the text (area at most 6 times); null when nothing better is found.
export async function climbToInteractive(_locator: Locator): Promise<Locator | null> {
  try {
    const handle = await _locator
      .elementHandle({ timeout: 500 })
      .catch(tolerated("interaction.elementHandle", null));
    if (!handle) return null;
    // A path, not a handle: marking the node would trigger the MutationObserver of the page.
    const xpath = await handle
      .evaluate((el) => {
        const INTERACTIVE_TAGS = new Set(["a", "button", "input", "select", "textarea", "label", "summary"]);
        const INTERACTIVE_ROLES = new Set([
          "button",
          "link",
          "checkbox",
          "radio",
          "tab",
          "menuitem",
          "option",
          "combobox",
          "switch",
          "slider",
          "spinbutton",
          "treeitem",
          "gridcell",
        ]);
        function looksInteractive(node: HTMLElement | SVGElement | null): boolean {
          if (!node || node.nodeType !== 1) return false;
          const tag = node.tagName.toLowerCase();
          if (INTERACTIVE_TAGS.has(tag)) return true;
          const role = (node.getAttribute("role") || "").toLowerCase();
          if (INTERACTIVE_ROLES.has(role)) return true;
          if (node.hasAttribute("onclick")) return true;
          if (typeof node.onclick === "function") return true;
          const ti = node.getAttribute("tabindex");
          if (ti !== null && ti !== "-1") return true;
          try {
            if (window.getComputedStyle(node).cursor === "pointer") return true;
          } catch (e) {
            if (!(e instanceof DOMException)) throw e;
            /* style unreadable: not interactive by its cursor */
          }
          return false;
        }
        function absXPath(node: Element | null): string {
          const parts: string[] = [];
          while (node && node.nodeType === 1 && node.tagName !== "HTML") {
            let i = 1,
              sib = node.previousElementSibling;
            while (sib) {
              if (sib.tagName === node.tagName) i++;
              sib = sib.previousElementSibling;
            }
            parts.unshift(node.tagName.toLowerCase() + "[" + i + "]");
            node = node.parentElement;
          }
          return "/html/" + parts.join("/");
        }
        const startRect = el.getBoundingClientRect();
        const startArea = Math.max(1, startRect.width * startRect.height);
        // The starting node is already the right one.
        if (looksInteractive(el)) return null;
        let node = el.parentElement;
        let hops = 0;
        while (node && hops < 6 && node.tagName !== "BODY" && node.tagName !== "HTML") {
          const r = node.getBoundingClientRect();
          if (r.width * r.height > startArea * 6) break; // too wide: stop
          if (looksInteractive(node)) return absXPath(node);
          node = node.parentElement;
          hops++;
        }
        return null;
      })
      .catch(tolerated("interaction.evaluate", null));
    try {
      await handle.dispose();
    } catch (e) {
      noteFailure("interaction.absXPath", e);
      /* handle already gone */
    }
    if (!xpath) return null;
    // Both callers build their locator on the main page: it is located again there.
    const loc = _locator.page().locator(`xpath=${xpath}`).first();
    if ((await loc.count().catch(tolerated("interaction.count", 0))) === 0) return null;
    return loc;
  } catch (e) {
    noteFailure("interaction.absXPath", e);
    return null;
  }
}

export async function scrollIntoViewIfNeeded(locator: Locator): Promise<void> {
  try {
    await locator.scrollIntoViewIfNeeded({ timeout: 3000 });
  } catch {
    try {
      await locator.evaluate((el) =>
        el.scrollIntoView({ behavior: "instant", block: "center", inline: "center" }),
      );
    } catch (e) {
      noteFailure("interaction.scrollIntoViewIfNeeded", e);
      /* detached: left as is */
    }
  }
}

export async function safeRemoveOverlays(page: Page, aggressive = false): Promise<void> {
  try {
    await page.evaluate((agg) => {
      // ── Phase 1: Known cookie/GDPR banners (always safe) ──
      const cookieSelectors = [
        "#onetrust-banner-sdk",
        "#onetrust-consent-sdk",
        ".cookie-banner",
        ".cookie-consent",
        "#cookie-law-info-bar",
        ".fc-consent-root",
        "#CybotCookiebotDialog",
        ".cc-window",
        "#gdpr-consent-tool-wrapper",
        ".cc-banner",
        "#cookie-notice",
        ".cookie-notice",
        "#cookiebanner",
        ".cookie-wall",
        "#cookies-eu-banner",
        ".js-cookie-consent",
        "#tarteaucitron",
        ".tarteaucitronAlertBig",
        "#axeptio_overlay",
        ".didomi-popup",
        "#usercentrics-root",
        ".cky-consent-container",
        ".qc-cmp-ui-container",
      ];
      cookieSelectors.forEach((sel) =>
        document.querySelectorAll(sel).forEach((el) => {
          try {
            el.remove();
          } catch (e) {
            if (!(e instanceof DOMException)) throw e;
            /* already detached */
          }
        }),
      );

      // ── Phase 2: Chat widgets & newsletter popups ──
      const widgetSelectors = [
        "#hubspot-messages-iframe-container",
        "#intercom-container",
        "#drift-widget",
        ".crisp-client",
        "#tidio-chat",
        "#zsiq_float",
        ".zopim",
        "#launcher",
        '[class*="newsletter-popup"]',
        '[class*="popup-modal"]',
        '[class*="exit-intent"]',
        '[class*="subscribe-popup"]',
        '[id*="newsletter"]',
        // Toast notifications
        ".toast",
        ".Toastify",
        '[class*="snackbar"]',
        '[class*="notification-bar"]',
        ".notistack-SnackbarContainer",
        ".notyf",
      ];
      widgetSelectors.forEach((sel) =>
        document.querySelectorAll(sel).forEach((el) => {
          try {
            el.remove();
          } catch (e) {
            if (!(e instanceof DOMException)) throw e;
            /* already detached */
          }
        }),
      );

      // ── Phase 3: Generic modal backdrops (only the backdrop, not the modal itself) ──
      document.querySelectorAll('.modal-backdrop, .overlay-backdrop, [class*="backdrop"]').forEach((el) => {
        try {
          el.remove();
        } catch (e) {
          if (!(e instanceof DOMException)) throw e;
          /* already detached */
        }
      });

      // ── Phase 4: Unlock body scroll ──
      document.body.style.overflow = "";
      document.body.style.position = "";
      document.body.style.top = "";
      document.body.style.width = "";
      document.body.classList.remove("modal-open", "no-scroll", "overflow-hidden");
      document.documentElement.style.overflow = "";

      // ── Phase 5: High z-index fixed overlays (only if aggressive or clearly blocking) ──
      document.querySelectorAll("*").forEach((el) => {
        const style = window.getComputedStyle(el);
        const z = parseInt(style.zIndex) || 0;
        const pos = style.position;
        if (z > 9000 && (pos === "fixed" || pos === "absolute")) {
          const rect = el.getBoundingClientRect();
          const tag = el.tagName.toLowerCase();
          // Never remove navigation, headers, or sidebars
          if (["nav", "header", "aside", "footer"].includes(tag)) return;
          const role = el.getAttribute("role");
          // In non-aggressive mode, don't remove dialogs (they might be intentional)
          if (!agg && (role === "dialog" || role === "alertdialog")) return;
          // Only remove if it covers a significant portion of the viewport
          if (rect.width > window.innerWidth * 0.3 && rect.height > window.innerHeight * 0.15) {
            try {
              el.remove();
            } catch (e) {
              if (!(e instanceof DOMException)) throw e;
              /* already detached */
            }
          }
        }
      });

      // ── Phase 6: position:sticky elements that may cover content ──
      document.querySelectorAll("*").forEach((el) => {
        const style = window.getComputedStyle(el);
        if (style.position === "sticky" || style.position === "fixed") {
          const z = parseInt(style.zIndex) || 0;
          if (z > 100 && el.tagName.toLowerCase() !== "nav" && el.tagName.toLowerCase() !== "header") {
            const rect = el.getBoundingClientRect();
            // Small sticky bars (cookie bars, notification bars)
            if (rect.height < 100 && rect.width > window.innerWidth * 0.5) {
              try {
                el.remove();
              } catch (e) {
                if (!(e instanceof DOMException)) throw e;
                /* already detached */
              }
            }
          }
        }
      });
    }, aggressive);
  } catch (e) {
    noteFailure("interaction.safeRemoveOverlays", e);
    /* page closed or navigating: nothing removed */
  }
}

// From a <label> or a text near a form field to the field to fill.
export async function resolveFormInput(
  page: Page,
  locator: Locator,
  originalSelector: string,
): Promise<ChampFormulaireResolu | null> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the selector is passed to the page, unused here
    const resolved = await locator.evaluate((el, sel): ChampResolu | null => {
      const tag = el.tagName.toLowerCase();

      // Already an input? Return as-is
      if (["input", "textarea", "select"].includes(tag)) return null;

      // It's a <label> — find associated input
      if (tag === "label") {
        // Method 1: <label for="xxx">
        const forAttr = el.getAttribute("for");
        if (forAttr) {
          const target = document.getElementById(forAttr);
          if (target) return { method: "label-for", id: forAttr };
        }
        // Method 2: <label><input> nested inside
        const nested = el.querySelector<ChampFormulaire>("input, textarea, select");
        if (nested) {
          const nid = nested.id || nested.name || nested.getAttribute("data-testid");
          return { method: "label-nested", selector: nid ? `#${nid}` : null, index: true };
        }
      }

      // Text near a form field: the closest input of the same row or container.
      const searchContainers: HTMLElement[] = [];
      let parent = el.parentElement;
      for (let i = 0; i < 5 && parent; i++) {
        searchContainers.push(parent);
        parent = parent.parentElement;
      }

      for (const container of searchContainers) {
        const inputs = container.querySelectorAll<ChampFormulaire>(
          'input:not([type="hidden"]):not([type="submit"]):not([type="button"]), textarea, select',
        );
        if (inputs.length === 1) {
          // Only one input in the container — it's probably the target
          const inp = inputs[0]!;
          const id = inp.id || inp.name || inp.getAttribute("data-testid");
          return {
            method: "nearby-single",
            selector: id ? (inp.id ? `#${id}` : `[name="${id}"]`) : null,
            index: true,
          };
        }
        if (inputs.length > 1) {
          // Multiple inputs — find the one closest to our text
          const elRect = el.getBoundingClientRect();
          let closest: ChampFormulaire | null = null,
            minDist = Infinity;
          for (const inp of inputs) {
            const inpRect = inp.getBoundingClientRect();
            const dx = inpRect.left - elRect.right;
            const dy = Math.abs(inpRect.top - elRect.top);
            const dist = Math.sqrt(dx * dx + dy * dy);
            if (dist < minDist) {
              minDist = dist;
              closest = inp;
            }
          }
          if (closest && minDist < 500) {
            const id = closest.id || closest.name || closest.getAttribute("data-testid");
            return {
              method: "nearby-closest",
              selector: id ? (closest.id ? `#${id}` : `[name="${id}"]`) : null,
              index: true,
            };
          }
        }
      }

      // Also try: aria-labelledby reverse lookup
      const elText = el.textContent.trim().toLowerCase();
      const allInputs = document.querySelectorAll<ChampFormulaire>("input, textarea, select");
      for (const inp of allInputs) {
        const ariaLabel = (inp.getAttribute("aria-label") || "").toLowerCase();
        const placeholder = (inp.getAttribute("placeholder") || "").toLowerCase();
        const name = (inp.getAttribute("name") || "").toLowerCase();
        if (ariaLabel.includes(elText) || placeholder.includes(elText) || name.includes(elText)) {
          const id = inp.id || inp.name;
          return {
            method: "aria-match",
            selector: id ? (inp.id ? `#${id}` : `[name="${id}"]`) : null,
            index: true,
          };
        }
      }

      return null;
    }, originalSelector);

    if (resolved) {
      // Re-resolve to get the actual input locator
      if (resolved.selector) {
        const inputLoc = page.locator(resolved.selector).first();
        if ((await inputLoc.count().catch(tolerated("interaction.count", 0))) > 0) {
          return { locator: inputLoc, method: resolved.method };
        }
      }
      if (resolved.index) {
        // Fallback: find nearest input via label's container
        const containerInput = locator.locator("..").locator("input, textarea, select").first();
        if ((await containerInput.count().catch(tolerated("interaction.count", 0))) > 0) {
          return { locator: containerInput, method: "container-child" };
        }
      }
    }
  } catch (e) {
    noteFailure("interaction.name", e);
    /* element gone: keep the original locator */
  }
  return null; // Return null = use original locator
}

// Semantic ancestors (3 at most, closest first) of the element of a successful gesture, for the AX memory of the host; empty when there is none or on a failure.
export async function captureAncestors(locator: Locator | null | undefined): Promise<AncetreAx[]> {
  if (!locator) return [];
  try {
    const handle = await locator
      .elementHandle({ timeout: 500 })
      .catch(tolerated("interaction.elementHandle", null));
    if (!handle) return [];
    const ancestors = await handle.evaluate((el) => {
      const SEMANTIC_TAGS = new Set([
        "header",
        "nav",
        "main",
        "aside",
        "footer",
        "form",
        "section",
        "article",
        "dialog",
      ]);
      const SEMANTIC_ROLES = new Set([
        "banner",
        "navigation",
        "main",
        "complementary",
        "contentinfo",
        "form",
        "search",
        "dialog",
        "menu",
        "menubar",
        "menuitem",
        "toolbar",
        "tablist",
        "tab",
        "tabpanel",
        "region",
      ]);
      const out: AncetreAx[] = [];
      let cur = el.parentElement;
      let depth = 0;
      const MAX_DEPTH = 3;
      while (cur && depth < MAX_DEPTH) {
        const tag = (cur.tagName || "").toLowerCase();
        const role = (cur.getAttribute("role") || "").toLowerCase();
        const ariaLabel = cur.getAttribute("aria-label") || "";
        const ariaHaspopup = cur.getAttribute("aria-haspopup");
        const ariaExpanded = cur.getAttribute("aria-expanded");
        // Semantic: a landmark tag, an explicit role, something expandable or a meaningful aria-label.
        const isSemanticTag = SEMANTIC_TAGS.has(tag);
        const isSemanticRole = role && SEMANTIC_ROLES.has(role);
        const isExpandable = ariaHaspopup !== null || ariaExpanded !== null;
        const hasAriaLabel = ariaLabel && ariaLabel.length > 0;
        if (isSemanticTag || isSemanticRole || isExpandable || hasAriaLabel) {
          // Extract accessible name : aria-label > heading > text
          let name = ariaLabel;
          if (!name) {
            const heading = cur.querySelector("h1,h2,h3,h4,h5,h6,legend");
            if (heading) name = (heading.textContent || "").trim().slice(0, 80);
          }
          if (!name) {
            // Fallback : first meaningful text child
            const txt = (cur.textContent || "").trim();
            if (txt.length > 0 && txt.length < 80) name = txt;
          }
          // Determine effective role (landmark tags map to aria roles)
          let effRole = role;
          if (!effRole) {
            const TAG_TO_ROLE: Record<string, string> = {
              header: "banner",
              nav: "navigation",
              main: "main",
              aside: "complementary",
              footer: "contentinfo",
              form: "form",
              section: "region",
              article: "article",
              dialog: "dialog",
            };
            effRole = TAG_TO_ROLE[tag] || tag;
          }
          out.push({
            tag: tag,
            role: effRole,
            name: (name || "").slice(0, 80),
            expandable: isExpandable,
          });
          depth += 1;
        }
        cur = cur.parentElement;
      }
      return out;
    });
    return Array.isArray(ancestors) ? ancestors : [];
  } catch (e) {
    noteFailure("interaction.txt", e);
    return [];
  }
}

// Click through the fallback ladder: a success only on a real, visible element that the click reaches (point checked before any forced click or click by coordinates); else element_not_found, click_intercepted or the error of the first try.
export async function smartClick(
  page: Page,
  selector: string,
  opts: OptionsSmartClick = {},
): Promise<ClicReussi> {
  const { timeout = 8000, button = "left", position = null, params = null } = opts;
  const FAST = 2000;
  const resolved = await resoudreRepli(page, selector, { params, coords: true });
  const fin = (strategy: string): ClicReussi => ({
    success: true,
    strategy,
    resolved: resolved.strategy,
    locator: resolved.locator || null,
    cadre: resolved.frame || null,
    ...(decrit ? { element: decrit } : {}),
  });

  // Shadow DOM or text walk: click by coordinates, point checked in the page.
  if (resolved.coords) {
    if (!resolved.hit) throw erreurInterception(resolved.element, resolved.cover);
    if (resolved.element && resolved.element.disabled)
      throw erreurCodee("element_disabled", `<${resolved.element.css}> is disabled: nothing was clicked.`);
    await page.mouse.click(resolved.coords.x, resolved.coords.y, { button });
    return {
      success: true,
      strategy: resolved.strategy,
      resolved: resolved.strategy,
      element: resolved.element,
    };
  }

  const loc: Locator = resolved.locator!;
  const errors: string[] = [];
  let premiere: Error;
  const vu = await loc
    .evaluate(decrireNoeud, {}, { timeout: 1000 })
    .catch(tolerated("interaction.evaluate", null));
  const decrit = vu
    ? { css: vu.tag, ...(vu.role ? { role: vu.role } : {}), ...(vu.name ? { name: vu.name } : {}) }
    : null;

  // 1. Playwright's click (waits until the element is actionable and not covered).
  try {
    await scrollIntoViewIfNeeded(loc);
    await loc.click({ timeout, button, ...(position ? { position } : {}) });
    return fin("1-playwright");
  } catch (e) {
    premiere = e as Error;
    errors.push(`S1: ${(e as Error).message.substring(0, 80)}`);
  }

  // 2. Known banners removed, pointer-events restored, then the point checked.
  await safeRemoveOverlays(page);
  await loc
    .evaluate((el) => {
      let node: HTMLElement | SVGElement | null = el;
      for (let i = 0; i < 10 && node; i++) {
        if (window.getComputedStyle(node).pointerEvents === "none") node.style.pointerEvents = "auto";
        node = node.parentElement;
      }
    })
    .catch(tolerated("interaction.evaluate"));
  await page.waitForTimeout(100);
  const etat = await etatClic(loc, position);
  if (!etat) throw await erreurIntrouvable(page, params, selector, " (it left the page)");
  if (!etat.visible)
    throw Object.assign(premiere, {
      code: codeErreur(premiere.message) === "timeout" ? "timeout" : "element_not_visible",
    });
  if (!etat.hit) throw erreurInterception(etat.element, etat.cover);
  if (etat.disabled) throw Object.assign(premiere, { code: "element_disabled" });
  try {
    await loc.click({ timeout: FAST, button, ...(position ? { position } : {}) });
    return fin("2-overlay+pointer-fix");
  } catch (e) {
    errors.push(`S2: ${(e as Error).message.substring(0, 80)}`);
  }

  // 3. Forced click at the checked point (the element is the first one touched there).
  try {
    await loc.click({ timeout: FAST, force: true, button, ...(position ? { position } : {}) });
    return fin("3-force");
  } catch (e) {
    errors.push(`S3: ${(e as Error).message.substring(0, 80)}`);
  }

  // 4. JS click on the visible element itself (a left click: never in place of another button).
  if (button === "left")
    try {
      await loc.evaluate((el: HTMLElement) => el.click());
      return fin("5-js-click");
    } catch (e) {
      errors.push(`S5: ${(e as Error).message.substring(0, 80)}`);
    }

  throw Object.assign(
    new Error(
      `smartClick failed on "${selector}" (resolved via ${resolved.strategy}):\n${errors.join("\n")}`,
    ),
    { code: "click_failed" },
  );
}

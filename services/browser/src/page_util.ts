// SPDX-License-Identifier: MIT
/** services/browser/src/page_util.ts — functions run IN the page (serialized by `sourceOf`): selector that designates one element (shadow DOM included), candidates of an inspection, checked click point, changed regions of a visual diff; and the selector of the declared targets. */

/** Element that `clickPoint` describes (short CSS, role, text). */
export interface DescribedElement {
  css: string;
  role?: string;
  text?: string;
  disabled?: true;
}

/** Click point of a visible element: touched or not, what covers it, off screen. */
export interface ClickPoint {
  x: number;
  y: number;
  hit: boolean;
  element: DescribedElement;
  offscreen?: true;
  disabled?: boolean;
  cover?: DescribedElement | null;
}

/** Changed region of a visual diff (pixels), and box of a region. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface ModifiedZone extends Box {
  pixels: number;
}

/** Busiest changed regions, their number and the box of them all. */
export interface ModifiedRegions {
  regions: ModifiedZone[];
  total: number;
  bbox: Box | null;
}

/** Element read in the page: the form control fields are undefined on the other elements. */
export type PageField = Element &
  Partial<Pick<HTMLInputElement, "type" | "value" | "disabled" | "checked" | "required">> &
  Partial<Pick<HTMLSelectElement, "options" | "multiple">> & { onclick?: unknown };

/** Cache of the walked roots (document, shadow roots), kept on the function in the page. */
type RootsCache = { roots?: WeakMap<Node, ParentNode[]> };

/** Source of a self-contained function, to rebuild in the page with `new Function('return (' + src + ')')()`. */
export function sourceOf(fn: (...args: never[]) => unknown): string {
  return fn.toString();
}

// Unique for Playwright, which pierces open shadow roots: the candidate is kept when it designates `el` alone, else an `nth-of-type` path from the ancestor with a unique id; in a shadow root, `<unique host> >> <inside>` (`candidateOf` gives the candidate of the host).
export function uniqueSelector(
  el: Element,
  candidate?: string | null,
  candidateOf: ((host: Element) => string | null) | null = null,
): string {
  const root: Node = el.getRootNode ? el.getRootNode() : document;
  const host: Element | null = root && (root as ShadowRoot).host ? (root as ShadowRoot).host : null;
  const scope: Element | Document = host || document;
  const cache =
    (uniqueSelector as RootsCache).roots || ((uniqueSelector as RootsCache).roots = new WeakMap());
  if (!cache.has(scope)) {
    const list: ParentNode[] = (scope as Element).shadowRoot
      ? [scope, (scope as Element).shadowRoot!]
      : [scope];
    for (let i = 0; i < list.length; i++)
      for (const e of list[i]!.querySelectorAll("*")) if (e.shadowRoot) list.push(e.shadowRoot);
    cache.set(scope, list);
  }
  const all = (sel: string): Element[] => {
    const seen = new Set<Element>();
    for (const r of cache.get(scope)!) for (const e of r.querySelectorAll(sel)) seen.add(e);
    return [...seen];
  };
  const isUnique = (sel: string, target: Element): boolean => {
    try {
      const m = all(sel);
      return m.length === 1 && m[0] === target;
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "SyntaxError")) throw e;
      return false;
    }
  };
  const prefix = host
    ? `${uniqueSelector(host, candidateOf ? candidateOf(host) : null, candidateOf)} >> `
    : "";
  const text = /^([a-z][a-z0-9-]*):(has-text|text-is)\("((?:[^"\\]|\\.)*)"\)$/i.exec(candidate || "");
  if (text) {
    const exact = text[2]!.toLowerCase() === "text-is";
    const wanted = text[3]!.replace(/\\(.)/g, "$1").replace(/\s+/g, " ").trim();
    const normalized = (e: Element): string => (e.textContent || "").replace(/\s+/g, " ").trim();
    const same = all(text[1]!).filter((e) =>
      exact ? normalized(e) === wanted : normalized(e).toLowerCase().includes(wanted.toLowerCase()),
    );
    if (same.length === 1 && same[0] === el) return prefix + candidate!;
  } else if (candidate && isUnique(candidate, el)) return prefix + candidate;
  const parts: string[] = [];
  for (let cur: Element | null = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
    if (cur.id && isUnique("#" + CSS.escape(cur.id), cur)) {
      parts.unshift("#" + CSS.escape(cur.id));
      break;
    }
    const tag = cur.tagName.toLowerCase();
    if (cur === document.body || !cur.parentElement) {
      parts.unshift(tag);
      break;
    }
    const siblings = Array.from(cur.parentElement.children).filter((c) => c.tagName === cur!.tagName);
    parts.unshift(siblings.length > 1 ? `${tag}:nth-of-type(${siblings.indexOf(cur) + 1})` : tag);
  }
  return prefix + parts.join(" > ");
}

/** Selector of what the HTML declares interactive: tags, handlers, focus, columns of a drag and drop, and the roles every inspection lists, plus `roles`. */
export const interactiveQuery = (...roles: string[]): string =>
  [
    "a[href]",
    "a[onclick]",
    "button",
    'input:not([type="hidden"])',
    "select",
    "textarea",
    "[onclick]",
    '[tabindex]:not([tabindex="-1"])',
    '[draggable="true"]',
    ...[
      "button",
      "link",
      "checkbox",
      "radio",
      "tab",
      "menuitem",
      "option",
      "combobox",
      "switch",
      "treeitem",
      "gridcell",
      "listbox",
      ...roles,
    ].map((role) => `[role="${role}"]`),
  ].join(", ");

// Candidates of an inspection, in two passes: what `query` designates, in the page then in its open shadow roots (querySelectorAll never crosses them, Playwright does), then the elements made interactive by style, script or class (`why`), since the apps that use addEventListener declare nothing in the HTML. `hostSelector` names the host of an element in the shadow (`inShadow`); `onShadow` and `onStyle` see each shadow root and each swept element.
export function collectCandidates(
  query: string,
  pierceShadow: boolean,
  hostSelector: (host: Element) => string,
  onShadow: (host: string, root: ShadowRoot, declared: number) => void = () => {},
  onStyle: (el: Element, cs: CSSStyleDeclaration) => void = () => {},
) {
  const candidates = Array.from(document.querySelectorAll<PageField>(query));
  const inShadow = new WeakMap<Element, string>();
  let shadowHosts = 0;
  const walkShadow = (root: Document | ShadowRoot, depth: number) => {
    if (depth > 4) return;
    for (const host of root.querySelectorAll("*")) {
      const sr = host.shadowRoot;
      if (!sr) continue;
      shadowHosts++;
      const name = hostSelector(host);
      const inner = sr.querySelectorAll<PageField>(query);
      for (const el of inner) {
        if (inShadow.has(el)) continue;
        inShadow.set(el, name);
        candidates.push(el);
      }
      onShadow(name, sr, inner.length);
      walkShadow(sr, depth + 1);
    }
  };
  if (pierceShadow)
    try {
      walkShadow(document, 0);
    } catch (e) {
      if (!(e instanceof DOMException || e instanceof RangeError)) throw e;
    }

  // Widget classes of the most common <div> frameworks.
  const WIDGET_CLASS =
    /(^|\s)(gwt-|x-btn|x-grid|x-tool|x-tab|v-button|v-select|dijit|z-button|ui-button|ui-menu-item|mdc-button|mat-button|ant-btn|el-button|btn|button|clickable|link|menu-item|list-item|option|tab)/i;
  const declared = new WeakSet<Element>(candidates);
  const why = new WeakMap<Element, string>();
  const swept: PageField[] = [];
  // Only plausible containers are swept, and what already holds a declared candidate is left out: a <div> around a <button> would be listed in its place.
  for (const el of document.querySelectorAll<PageField>("div, span, td, li, i, img, p, label, section, a")) {
    let cs: CSSStyleDeclaration;
    try {
      cs = window.getComputedStyle(el);
    } catch {
      continue;
    }
    onStyle(el, cs);
    if (declared.has(el)) continue;
    const reason =
      cs.cursor === "pointer"
        ? "cursor"
        : typeof el.onclick === "function"
          ? "onclick-prop"
          : typeof el.className === "string" && WIDGET_CLASS.test(el.className)
            ? "widget-class"
            : null;
    if (!reason || el.querySelector(query)) continue;
    why.set(el, reason);
    swept.push(el);
  }
  // The OUTERMOST node of each chain is kept: the container that carries the handler, not its cell.
  for (const el of swept) {
    let ancestor = el.parentElement;
    for (let hops = 1; hops < 8 && ancestor && !why.has(ancestor); hops++) ancestor = ancestor.parentElement;
    if (!ancestor || !why.has(ancestor)) candidates.push(el);
  }
  return { candidates, inShadow, shadowHosts, why };
}

// Click point of a visible element (scrolled into view; `pos` from its corner, else the centre): touched when the element at the point is itself, a descendant (shadow included) or its <label>; else what covers it. null when it is not visible.
export function clickPoint(el: Element, pos: { x?: number; y?: number } | null = null): ClickPoint | null {
  const describe = (e: Element): DescribedElement => {
    const tag = e.tagName.toLowerCase();
    const classes =
      typeof e.className === "string" ? e.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
    const text = String((e as HTMLElement).innerText || e.textContent || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60);
    const role = e.getAttribute("role");
    return {
      css: tag + (e.id ? `#${e.id}` : "") + classes.map((c) => `.${c}`).join(""),
      ...(role ? { role } : {}),
      ...(text ? { text } : {}),
    };
  };
  const cs = getComputedStyle(el);
  let r = el.getBoundingClientRect();
  if (cs.display === "none" || cs.visibility === "hidden" || r.width <= 0 || r.height <= 0) return null;
  const dx = pos && Number.isFinite(pos.x) ? pos.x! : r.width / 2;
  const dy = pos && Number.isFinite(pos.y) ? pos.y! : r.height / 2;
  const outside = (): boolean =>
    r.left + dx < 0 || r.top + dy < 0 || r.left + dx >= innerWidth || r.top + dy >= innerHeight;
  if (outside()) {
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    r = el.getBoundingClientRect();
  }
  const x = r.left + dx,
    y = r.top + dy,
    element = describe(el);
  const inactive =
    (el as HTMLButtonElement).disabled === true ||
    el.getAttribute("aria-disabled") === "true" ||
    Boolean(el.closest && el.closest("fieldset:disabled"));
  if (inactive) element.disabled = true;
  if (outside()) return { x, y, hit: false, offscreen: true, element };
  let hit = document.elementFromPoint(x, y);
  while (hit && hit.shadowRoot) {
    const d = hit.shadowRoot.elementFromPoint(x, y);
    if (!d || d === hit) break;
    hit = d;
  }
  for (let n: Node | null = hit; n; n = n.parentNode || (n as ShadowRoot).host)
    if (n === el) return { x, y, hit: true, element, disabled: inactive };
  if (hit && hit.tagName === "LABEL" && (hit as HTMLLabelElement).control === el)
    return { x, y, hit: true, element, disabled: inactive };
  return { x, y, hit: false, cover: hit ? describe(hit) : null, element };
}

// Marked cells grouped by 8-neighbourhood: boxes to the pixel, busiest first (`max` at most), plus the box of them all.
export function modifiedRegions(
  cols: number,
  rows: number,
  account: ArrayLike<number>,
  x0: ArrayLike<number>,
  y0: ArrayLike<number>,
  x1: ArrayLike<number>,
  y1: ArrayLike<number>,
  max: number,
): ModifiedRegions {
  const seen = new Uint8Array(cols * rows);
  const zones: ModifiedZone[] = [];
  for (let c = 0; c < cols * rows; c++) {
    if (!account[c] || seen[c]) continue;
    let gx = Infinity,
      gy = Infinity,
      dx = -1,
      dy = -1,
      pixels = 0;
    const pile = [c];
    seen[c] = 1;
    while (pile.length) {
      const k = pile.pop()!;
      pixels += account[k]!;
      gx = Math.min(gx, x0[k]!);
      gy = Math.min(gy, y0[k]!);
      dx = Math.max(dx, x1[k]!);
      dy = Math.max(dy, y1[k]!);
      const cx = k % cols,
        cy = (k - cx) / cols;
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          const nx = cx + ox,
            ny = cy + oy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const v = ny * cols + nx;
          if (account[v] && !seen[v]) {
            seen[v] = 1;
            pile.push(v);
          }
        }
    }
    zones.push({ x: gx, y: gy, w: dx - gx + 1, h: dy - gy + 1, pixels });
  }
  if (!zones.length) return { regions: [], total: 0, bbox: null };
  let bx = Infinity,
    by = Infinity,
    bx2 = -1,
    by2 = -1;
  for (const z of zones) {
    bx = Math.min(bx, z.x);
    by = Math.min(by, z.y);
    bx2 = Math.max(bx2, z.x + z.w);
    by2 = Math.max(by2, z.y + z.h);
  }
  zones.sort((a, b) => b.pixels - a.pixels || a.y - b.y || a.x - b.x);
  return {
    regions: zones.slice(0, max),
    total: zones.length,
    bbox: { x: bx, y: by, w: bx2 - bx, h: by2 - by },
  };
}

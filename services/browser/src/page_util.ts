// SPDX-License-Identifier: MIT
/** services/browser/src/page_util.ts — functions run IN the page (serialized by `sourceDe`): selector that designates one element (shadow DOM included), checked click point, changed regions of a visual diff. */

/** Element that `pointDeClic` describes (short CSS, role, text). */
export interface ElementDecrit {
  css: string;
  role?: string;
  text?: string;
  disabled?: true;
}

/** Click point of a visible element: touched or not, what covers it, off screen. */
export interface PointDeClic {
  x: number;
  y: number;
  hit: boolean;
  element: ElementDecrit;
  offscreen?: true;
  disabled?: boolean;
  cover?: ElementDecrit | null;
}

/** Changed region of a visual diff (pixels), and box of a region. */
export interface Boite {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface ZoneModifiee extends Boite {
  pixels: number;
}

/** Busiest changed regions, their number and the box of them all. */
export interface RegionsModifiees {
  regions: ZoneModifiee[];
  total: number;
  bbox: Boite | null;
}

/** Cache of the walked roots (document, shadow roots), kept on the function in the page. */
type CacheRacines = { racines?: WeakMap<Node, ParentNode[]> };

/** Source of a self-contained function, to rebuild in the page with `new Function('return (' + src + ')')()`. */
export function sourceDe(fn: (...args: never[]) => unknown): string {
  return fn.toString();
}

// Unique for Playwright, which pierces open shadow roots: the candidate is kept when it designates `el` alone, else an `nth-of-type` path from the ancestor with a unique id; in a shadow root, `<unique host> >> <inside>` (`candidatDe` gives the candidate of the host).
export function selecteurUnique(
  el: Element,
  candidat?: string | null,
  candidatDe: ((hote: Element) => string | null) | null = null,
): string {
  const racine: Node = el.getRootNode ? el.getRootNode() : document;
  const hote: Element | null = racine && (racine as ShadowRoot).host ? (racine as ShadowRoot).host : null;
  const portee: Element | Document = hote || document;
  const cache =
    (selecteurUnique as CacheRacines).racines || ((selecteurUnique as CacheRacines).racines = new WeakMap());
  if (!cache.has(portee)) {
    const liste: ParentNode[] = (portee as Element).shadowRoot
      ? [portee, (portee as Element).shadowRoot!]
      : [portee];
    for (let i = 0; i < liste.length; i++)
      for (const e of liste[i]!.querySelectorAll("*")) if (e.shadowRoot) liste.push(e.shadowRoot);
    cache.set(portee, liste);
  }
  const tous = (sel: string): Element[] => {
    const vus = new Set<Element>();
    for (const r of cache.get(portee)!) for (const e of r.querySelectorAll(sel)) vus.add(e);
    return [...vus];
  };
  const seul = (sel: string, cible: Element): boolean => {
    try {
      const m = tous(sel);
      return m.length === 1 && m[0] === cible;
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "SyntaxError")) throw e;
      return false;
    }
  };
  const prefixe = hote
    ? `${selecteurUnique(hote, candidatDe ? candidatDe(hote) : null, candidatDe)} >> `
    : "";
  const texte = /^([a-z][a-z0-9-]*):(has-text|text-is)\("((?:[^"\\]|\\.)*)"\)$/i.exec(candidat || "");
  if (texte) {
    const exact = texte[2]!.toLowerCase() === "text-is";
    const voulu = texte[3]!.replace(/\\(.)/g, "$1").replace(/\s+/g, " ").trim();
    const norme = (e: Element): string => (e.textContent || "").replace(/\s+/g, " ").trim();
    const memes = tous(texte[1]!).filter((e) =>
      exact ? norme(e) === voulu : norme(e).toLowerCase().includes(voulu.toLowerCase()),
    );
    if (memes.length === 1 && memes[0] === el) return prefixe + candidat!;
  } else if (candidat && seul(candidat, el)) return prefixe + candidat;
  const parties: string[] = [];
  for (let cur: Element | null = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
    if (cur.id && seul("#" + CSS.escape(cur.id), cur)) {
      parties.unshift("#" + CSS.escape(cur.id));
      break;
    }
    const tag = cur.tagName.toLowerCase();
    if (cur === document.body || !cur.parentElement) {
      parties.unshift(tag);
      break;
    }
    const freres = Array.from(cur.parentElement.children).filter((c) => c.tagName === cur!.tagName);
    parties.unshift(freres.length > 1 ? `${tag}:nth-of-type(${freres.indexOf(cur) + 1})` : tag);
  }
  return prefixe + parties.join(" > ");
}

// Click point of a visible element (scrolled into view; `pos` from its corner, else the centre): touched when the element at the point is itself, a descendant (shadow included) or its <label>; else what covers it. null when it is not visible.
export function pointDeClic(el: Element, pos: { x?: number; y?: number } | null = null): PointDeClic | null {
  const decrire = (e: Element): ElementDecrit => {
    const tag = e.tagName.toLowerCase();
    const classes =
      typeof e.className === "string" ? e.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
    const texte = String((e as HTMLElement).innerText || e.textContent || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60);
    const role = e.getAttribute("role");
    return {
      css: tag + (e.id ? `#${e.id}` : "") + classes.map((c) => `.${c}`).join(""),
      ...(role ? { role } : {}),
      ...(texte ? { text: texte } : {}),
    };
  };
  const cs = getComputedStyle(el);
  let r = el.getBoundingClientRect();
  if (cs.display === "none" || cs.visibility === "hidden" || r.width <= 0 || r.height <= 0) return null;
  const dx = pos && Number.isFinite(pos.x) ? pos.x! : r.width / 2;
  const dy = pos && Number.isFinite(pos.y) ? pos.y! : r.height / 2;
  const dehors = (): boolean =>
    r.left + dx < 0 || r.top + dy < 0 || r.left + dx >= innerWidth || r.top + dy >= innerHeight;
  if (dehors()) {
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    r = el.getBoundingClientRect();
  }
  const x = r.left + dx,
    y = r.top + dy,
    element = decrire(el);
  const inactif =
    (el as HTMLButtonElement).disabled === true ||
    el.getAttribute("aria-disabled") === "true" ||
    Boolean(el.closest && el.closest("fieldset:disabled"));
  if (inactif) element.disabled = true;
  if (dehors()) return { x, y, hit: false, offscreen: true, element };
  let touche = document.elementFromPoint(x, y);
  while (touche && touche.shadowRoot) {
    const d = touche.shadowRoot.elementFromPoint(x, y);
    if (!d || d === touche) break;
    touche = d;
  }
  for (let n: Node | null = touche; n; n = n.parentNode || (n as ShadowRoot).host)
    if (n === el) return { x, y, hit: true, element, disabled: inactif };
  if (touche && touche.tagName === "LABEL" && (touche as HTMLLabelElement).control === el)
    return { x, y, hit: true, element, disabled: inactif };
  return { x, y, hit: false, cover: touche ? decrire(touche) : null, element };
}

// Marked cells grouped by 8-neighbourhood: boxes to the pixel, busiest first (`max` at most), plus the box of them all.
export function regionsModifiees(
  cols: number,
  rows: number,
  compte: ArrayLike<number>,
  x0: ArrayLike<number>,
  y0: ArrayLike<number>,
  x1: ArrayLike<number>,
  y1: ArrayLike<number>,
  max: number,
): RegionsModifiees {
  const vu = new Uint8Array(cols * rows);
  const zones: ZoneModifiee[] = [];
  for (let c = 0; c < cols * rows; c++) {
    if (!compte[c] || vu[c]) continue;
    let gx = Infinity,
      gy = Infinity,
      dx = -1,
      dy = -1,
      pixels = 0;
    const pile = [c];
    vu[c] = 1;
    while (pile.length) {
      const k = pile.pop()!;
      pixels += compte[k]!;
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
          if (compte[v] && !vu[v]) {
            vu[v] = 1;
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

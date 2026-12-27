// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/skin.ts — skin applied to the page: stylesheets of the active skin only (loaded before the switch), body classes, and the last known state kept in the browser for the pre-render script of the next page (packages/contracts/src/habillage-script.ts). */
import { PREFIXE_PERSO } from "@elpis/contracts";
import { log } from "../../platform/log";

/** Local storage key; its shape (`StoredSkin`) is the one the pre-render script reads. */
export const SKIN_STORAGE_KEY = "elpis-habillage";

export type ModeTheme = "system" | "light" | "dark";

/** Skin as the page holds it. */
export interface AppliedSkin {
  readonly id: string;
  readonly palette: string;
  readonly mode: ModeTheme;
  readonly dark: boolean;
  /** Dark-based skin (`darkBase`). */
  readonly base: boolean;
  /** Stylesheets served by the core: imported skin or personal skin. */
  readonly stylesheets: readonly string[];
}

/** Shape kept in the browser and on the page's template: skin id, palette, mode, dark base, served stylesheets. */
interface StoredSkin {
  id: string;
  p: string;
  m: ModeTheme;
  b: boolean;
  f: string[];
}

const PALETTE_PATTERN = /^[a-z][a-z0-9_-]{1,31}$/;
const MANAGED = /^elpis-(?:skin-|palette-|app-dark$|dark-surface$)/;
const MODES: readonly unknown[] = ["system", "light", "dark"];
/** Stylesheet served by the core, the only form accepted from storage (same pattern as the pre-render script). */
const SERVED_PATTERN = /^\/api\/skins\/[\w/.-]+\.css(?:\?v=[\w.-]*)?$/;
/** Inert template of the built-in skins' stylesheets (index.html, admin.html). */
const ID_MODEL = "elpis-habillages";
const ID_SERVED = "elpis-plugin-skin";

const loads = new WeakMap<HTMLLinkElement, Promise<void>>();
const active = new Set<HTMLLinkElement>();
let last: AppliedSkin | null = null;

/** Body class name for a skin id; a personal skin never exposes its id in the class. */
export function skinClass(id: string): string {
  return id.startsWith(PREFIXE_PERSO) ? "perso" : id;
}

/** Skin the page opened with, as the pre-render script left it on the template; `null` when it does not read. */
export function openingSkin(): StoredSkin | null {
  try {
    const raw: unknown = JSON.parse(document.getElementById(ID_MODEL)?.dataset["skin"] ?? "null");
    if (!raw || typeof raw !== "object") return null;
    const o = raw as Record<string, unknown>;
    if (typeof o["id"] !== "string") return null;
    const f = o["f"];
    return {
      id: o["id"],
      p: typeof o["p"] === "string" ? o["p"] : "",
      m: MODES.includes(o["m"]) ? (o["m"] as ModeTheme) : "light",
      b: o["b"] === true,
      f: Array.isArray(f)
        ? f.filter((x): x is string => typeof x === "string" && SERVED_PATTERN.test(x))
        : [],
    };
  } catch (err) {
    log.debug("[settings] opening skin unreadable", err);
    return null;
  }
}

/** Starting appearance settings: those of the skin the page opened with, otherwise Olivia light. */
export function skinSettings() {
  const m = openingSkin();
  return {
    skin: m?.id ?? "olivia",
    skin_palette: m?.p ?? "",
    dark_mode: m?.m === "dark",
    dark_mode_auto: m?.m === "system",
  };
}

/** Head link for `href` and `rel` (a failed stylesheet is retried), placed after the template when needed or, if served, at the end of the head; once loaded it stays inert until active. */
function link(href: string, rel: string, model?: Element): HTMLLinkElement {
  for (const l of document.head.querySelectorAll<HTMLLinkElement>("link[data-habillage]")) {
    if (l.getAttribute("href") !== href || l.rel !== rel) continue;
    if (rel !== "stylesheet" || l.sheet || loads.has(l)) return l;
    l.remove();
  }
  const l = model ? (document.importNode(model) as HTMLLinkElement) : document.createElement("link");
  if (!model) {
    l.rel = rel;
    l.setAttribute("href", href);
    l.dataset["habillage"] = "";
  }
  // The tab icon never tells when it is loaded.
  if (rel !== "icon")
    loads.set(
      l,
      new Promise<void>((done) => {
        const finish = (): void => {
          loads.delete(l);
          if (l.sheet && !active.has(l)) l.sheet.disabled = true;
          done();
        };
        l.addEventListener("load", finish, { once: true });
        l.addEventListener("error", finish, { once: true });
      }),
    );
  const anchor = model ? document.getElementById(ID_MODEL) : null;
  if (anchor) anchor.after(l);
  else document.head.append(l);
  return l;
}

/** Links of a skin: those of the page template for a built-in skin (stylesheets, font), then its served stylesheets. */
function links(id: string, stylesheets: readonly string[], icon = true): HTMLLinkElement[] {
  const klass = skinClass(id);
  const model = document.getElementById(ID_MODEL);
  const builtin =
    klass && model instanceof HTMLTemplateElement
      ? Array.from(model.content.querySelectorAll("link")).filter(
          (m) => m.dataset["habillage"] === klass && (icon || m.rel !== "icon"),
        )
      : [];
  return [
    ...builtin.map((m) => link(m.getAttribute("href") ?? "", m.rel, m)),
    ...stylesheets.map((f) => link(f, "stylesheet")),
  ];
}

/** Loads still in progress among these links. */
function waits(placed: readonly HTMLLinkElement[]): Promise<void>[] {
  return placed.map((l) => loads.get(l)).filter((p) => p !== undefined);
}

/** Body classes of a skin, without touching those that stay: no style recalculation if nothing changes. */
function setClasses(h: AppliedSkin): void {
  const cls = document.body.classList;
  const wanted = new Set<string>();
  if (h.id) wanted.add("elpis-skin-" + skinClass(h.id));
  if (PALETTE_PATTERN.test(h.palette)) wanted.add("elpis-palette-" + h.palette);
  if (h.dark) wanted.add("elpis-app-dark");
  if (h.dark || h.base) wanted.add("elpis-dark-surface");
  for (const c of Array.from(cls)) if (MANAGED.test(c) && !wanted.has(c)) cls.remove(c);
  for (const c of wanted) if (!cls.contains(c)) cls.add(c);
}

/** Stylesheets and classes switched together; the stylesheets of other skins are disabled, served ones and the tab icon removed. */
function switchTo(h: AppliedSkin, placed: readonly HTMLLinkElement[]): void {
  active.clear();
  for (const l of placed) {
    active.add(l);
    if (l.sheet) l.sheet.disabled = false;
  }
  setClasses(h);
  for (const l of document.head.querySelectorAll<HTMLLinkElement>("link[data-habillage]")) {
    if (active.has(l)) continue;
    if (l.rel === "icon" || l.getAttribute("href")?.startsWith("/api/")) l.remove();
    else if (l.sheet) l.sheet.disabled = true;
  }
  const served = placed.find((l) => l.getAttribute("href")?.startsWith("/api/"));
  if (served) served.id = ID_SERVED;
  try {
    const m: StoredSkin = { id: h.id, p: h.palette, m: h.mode, b: h.base, f: [...h.stylesheets] };
    localStorage.setItem(SKIN_STORAGE_KEY, JSON.stringify(m));
  } catch (err) {
    log.debug("[settings] theme not stored", err);
  }
}

/** Applies the skin and keeps it for the next load; a missing stylesheet is loaded before the switch, the last request wins. */
export async function applySkin(h: AppliedSkin): Promise<void> {
  if (!document.body) return;
  last = h;
  const placed = links(h.id, h.stylesheets);
  const waiting = waits(placed);
  if (waiting.length) await Promise.all(waiting);
  if (last === h) switchTo(h, placed);
}

/** Reads under the stylesheets of a built-in skin, loaded if needed, without changing the applied skin (console skin editor). */
export async function withStylesheets<T>(id: string, read: () => T): Promise<T> {
  const placed = links(id, [], false);
  await Promise.all(waits(placed));
  for (const l of placed) if (l.sheet) l.sheet.disabled = false;
  try {
    return read();
  } finally {
    for (const l of placed) if (l.sheet) l.sheet.disabled = !active.has(l);
  }
}

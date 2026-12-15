// SPDX-License-Identifier: MIT
/** apps/frontend/src/models/scenario-model.ts — pure model of a desktop test scenario: replayable steps, anchors, expectations, element tree. */
import { sansFormule } from "@elpis/common/csv";

import { t } from "../platform/i18n";
import type { TextKey } from "../platform/i18n";
import { log } from "../platform/log";

export interface UiElement {
  id?: string | number | null;
  label?: string;
  role?: string;
  name?: string | null;
  unnamed?: boolean;
  auto_id?: string;
  source?: string;
  depth?: number;
  box?: number[];
  center?: number[];
  patterns?: string[];
  states?: string[];
  query?: string;
  [key: string]: unknown;
}

export interface Anchor {
  id?: string | number | null;
  label?: string;
  role?: string;
  query?: string;
  path?: string;
  auto_id?: string;
  source?: string;
  ambiguous?: boolean;
  near?: string;
  side?: string;
  image?: string;
  window?: string;
  rel?: number[];
  center?: number[];
  x?: number;
  y?: number;
  [key: string]: unknown;
}

export interface ActionArgs {
  text?: string;
  keys?: string;
  modifiers?: unknown;
  app?: string;
  target?: string;
  button?: string;
  clicks?: number | string;
  dy?: number | string;
  x?: number | string | null;
  y?: number | string | null;
  x2?: number | string | null;
  y2?: number | string | null;
  op?: string;
  element_id?: string | number | null;
  query?: string;
  [key: string]: unknown;
}

export interface Expectation {
  kind?: string;
  query?: string;
  anchor?: Anchor;
  cmp?: string;
  match?: unknown;
  expected?: string;
  state?: string;
  role?: string;
  op?: string;
  count?: number;
  [key: string]: unknown;
}

export interface ScenarioStep {
  op: string;
  anchor: Anchor;
  args: ActionArgs;
  assert?: { type: string };
  expect?: Expectation;
  sigBefore?: string;
  sigAfter?: string;
  [key: string]: unknown;
}

interface TreeRow {
  el: UiElement;
  depth: number;
  hasChildren: boolean;
  collapsed: boolean;
}

interface Layer {
  index: number;
  id: string | number | null | undefined;
  label: string;
  role: string;
  box: number[] | null | undefined;
  count: number;
}

export interface AuditRow {
  id: UiElement["id"];
  role: string;
  missing: string;
  volatile: boolean;
  path: string;
  near: string;
  box: number[] | undefined;
}

export interface Audit {
  interactive: number;
  rows: AuditRow[];
  unnamed: number;
}

type Elements = readonly (UiElement | null | undefined)[] | null | undefined;

export const ANCHOR_FIELDS = ["id", "label", "role", "source", "box", "center", "auto_id"];
export const INTERACTIVE_ROLES = [
  "button",
  "checkbox",
  "radiobutton",
  "edit",
  "combobox",
  "listitem",
  "tab",
  "tabitem",
  "menuitem",
  "slider",
  "hyperlink",
  "spinner",
  "treeitem",
  "splitbutton",
];
const WINDOW_ROLES = ["window", "dialog", "frame", "document", "pane", "panel"];
const MIN_TIMEOUT_MS = 1500;
const MAX_TIMEOUT_MS = 300000;
const DEFAULT_TIMEOUT_MS = 30000;

const presentElements = (elements: Elements): UiElement[] =>
  (elements ?? []).filter((e): e is UiElement => !!e);

/** Real name of an element: a label made up from the role identifies nothing. */
export function realName(el: UiElement | null | undefined): string {
  if (!el) return "";
  if (el.unnamed) return "";
  if (el.name !== undefined && el.name !== null) return String(el.name);
  const label = String(el.label || "");
  if (label && el.role && label === String(el.role)) return "";
  if (label === "element") return "";
  return label;
}

/** Volatile `view_N` auto_id of a Chromium/WebView2 engine: never a reliable identity. */
export function volatileId(id: unknown): boolean {
  return !!id && /^view_\d+$/i.test(String(id));
}

const inTree = (el: UiElement | null | undefined): el is UiElement => !!el && el.source !== "vision";
const depthOf = (el: UiElement | null | undefined): number => Number((el && el.depth) || 0);

function inBox(box: unknown, pt: readonly number[] | null | undefined): boolean {
  return (
    Array.isArray(box) &&
    box.length === 4 &&
    !!pt &&
    pt.length >= 2 &&
    (pt[0] as number) >= box[0] &&
    (pt[0] as number) <= box[2] &&
    (pt[1] as number) >= box[1] &&
    (pt[1] as number) <= box[3]
  );
}

function centerOf(el: UiElement | null | undefined): number[] | null {
  if (el && Array.isArray(el.center) && el.center.length >= 2) return el.center;
  const b = el && el.box;
  return Array.isArray(b) && b.length === 4
    ? [((b[0] ?? 0) + (b[2] ?? 0)) / 2, ((b[1] ?? 0) + (b[3] ?? 0)) / 2]
    : null;
}

const norm = (s: unknown): string =>
  String(s || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

interface NamedElement {
  e: UiElement;
  nm: string;
  c: number[];
}

/** Index of a list, built in one pass: first position by object and by id, parent and children; counts, roots and labels on demand. */
interface ElementIndex {
  readonly els: readonly (UiElement | null | undefined)[];
  readonly byObject: Map<unknown, number>;
  readonly byId: Map<unknown, number>;
  readonly parent: Int32Array;
  readonly children: (UiElement[] | undefined)[];
  autoIdCounts?: Map<unknown, number>;
  nameCounts?: Map<string, Map<string, number>>;
  roots?: UiElement[];
  named?: NamedElement[];
}

/** The parent of a tree element is the nearest earlier, shallower one: a stack of candidates gives it in one pass. */
export function indexElements(elements: Elements): ElementIndex {
  const els = elements ?? [];
  const ix: ElementIndex = {
    els,
    byObject: new Map(),
    byId: new Map(),
    parent: new Int32Array(els.length).fill(-1),
    children: [],
  };
  const depths = new Float64Array(els.length);
  const stack: number[] = [];
  for (let i = 0; i < els.length; i++) {
    const e = els[i];
    if (!e) continue;
    if (!ix.byObject.has(e)) ix.byObject.set(e, i);
    if (e.id !== undefined && !ix.byId.has(e.id)) ix.byId.set(e.id, i);
    if (!inTree(e)) continue;
    const d = (depths[i] = depthOf(e));
    for (let k = stack.length - 1; k >= 0; k--) {
      const j = stack[k] as number;
      if ((depths[j] as number) < d) {
        ix.parent[i] = j;
        (ix.children[j] ??= []).push(e);
        break;
      }
    }
    while (stack.length && (depths[stack[stack.length - 1] as number] as number) >= d) stack.pop();
    stack.push(i);
  }
  return ix;
}

/** Position of the first element that is `el` or has its id; -1 when not in the list. */
function position(ix: ElementIndex, el: UiElement | null | undefined): number {
  if (!el) return -1;
  const a = ix.byObject.get(el) ?? -1;
  const b = el.id !== undefined && !Number.isNaN(el.id) ? (ix.byId.get(el.id) ?? -1) : -1;
  return a < 0 || (b >= 0 && b < a) ? b : a;
}

/** A shared id points at another element's position: a linear walk from that position settles it. */
export function elementParent(
  elements: Elements,
  el: UiElement | null | undefined,
  ix: ElementIndex = indexElements(elements),
): UiElement | null {
  const i = position(ix, el);
  if (i < 0 || !inTree(el)) return null;
  if (ix.els[i] === el) {
    const p = ix.parent[i] as number;
    return p >= 0 ? (ix.els[p] as UiElement) : null;
  }
  const d = depthOf(el);
  for (let j = i - 1; j >= 0; j--) {
    const e = ix.els[j];
    if (inTree(e) && depthOf(e) < d) return e;
  }
  return null;
}

/** Ancestors, root first (without the element itself). */
export function elementAncestors(
  elements: Elements,
  el: UiElement | null | undefined,
  ix: ElementIndex = indexElements(elements),
): UiElement[] {
  const out: UiElement[] = [];
  let p = elementParent(ix.els, el, ix);
  let guard = 0;
  while (p && guard++ < 64) {
    out.unshift(p);
    p = elementParent(ix.els, p, ix);
  }
  return out;
}

/** Direct children in list order; outside the index (shared id, unreadable depth), a linear walk. */
export function elementChildren(
  elements: Elements,
  el: UiElement | null | undefined,
  ix: ElementIndex = indexElements(elements),
): UiElement[] {
  const i = position(ix, el);
  if (i < 0 || !inTree(el)) return [];
  const d = depthOf(el);
  if (ix.els[i] === el && !Number.isNaN(d)) return ix.children[i] ?? [];
  const out: UiElement[] = [];
  let runMin = Infinity;
  for (let j = i + 1; j < ix.els.length; j++) {
    const e = ix.els[j];
    if (!inTree(e)) continue;
    const dj = depthOf(e);
    if (dj <= d) break;
    if (dj <= runMin) out.push(e);
    if (dj < runMin) runMin = dj;
  }
  return out;
}

export function elementRoots(elements: Elements, ix: ElementIndex = indexElements(elements)): UiElement[] {
  return (ix.roots ??= ix.els.filter(
    (e): e is UiElement => inTree(e) && elementParent(ix.els, e, ix) === null,
  ));
}

export function elementDescendants(
  elements: Elements,
  el: UiElement | null | undefined,
  ix: ElementIndex = indexElements(elements),
): UiElement[] {
  const i = position(ix, el);
  const out: UiElement[] = [];
  if (i < 0 || !inTree(el)) return out;
  const d = depthOf(el);
  for (let j = i + 1; j < ix.els.length; j++) {
    const e = ix.els[j];
    if (!inTree(e)) continue;
    if (depthOf(e) <= d) break;
    out.push(e);
  }
  return out;
}

function autoIdCount(ix: ElementIndex, aid: unknown): number {
  if (!ix.autoIdCounts) {
    const counts = (ix.autoIdCounts = new Map());
    for (const e of ix.els) if (e && e.auto_id) counts.set(e.auto_id, (counts.get(e.auto_id) ?? 0) + 1);
  }
  return ix.autoIdCounts.get(aid) ?? 0;
}

function nameRoleCount(ix: ElementIndex, nm: string, role: string): number {
  if (!ix.nameCounts) {
    const counts = (ix.nameCounts = new Map<string, Map<string, number>>());
    for (const e of ix.els) {
      const n = norm(realName(e));
      if (!n) continue;
      const r = norm(e && e.role);
      let perRole = counts.get(n);
      if (!perRole) counts.set(n, (perRole = new Map()));
      perRole.set(r, (perRole.get(r) ?? 0) + 1);
    }
  }
  return ix.nameCounts.get(nm)?.get(role) ?? 0;
}

/** A name (+ role) carried by several elements of the frame: the path settles it. */
export function isAmbiguous(
  elements: Elements,
  el: UiElement | null | undefined,
  ix: ElementIndex = indexElements(elements),
): boolean {
  const nm = norm(realName(el));
  return !!nm && nameRoleCount(ix, nm, norm(el && el.role)) > 1;
}

function uniqueAid(ix: ElementIndex, el: UiElement | null | undefined): boolean {
  if (!el || !el.auto_id || volatileId(el.auto_id) || String(el.auto_id).indexOf("/") >= 0) return false;
  return autoIdCount(ix, el.auto_id) <= 1;
}

function anchorSeg(el: UiElement, ix: ElementIndex): string {
  if (uniqueAid(ix, el)) return "#" + el.auto_id;
  return (el.role ? String(el.role) + ":" : "") + realName(el);
}

function anchorable(ix: ElementIndex, el: UiElement | null | undefined): boolean {
  if (!el) return false;
  const nm = realName(el);
  return !!(uniqueAid(ix, el) || (nm && nm.indexOf("/") < 0 && !isAmbiguous(ix.els, el, ix)));
}

function seg(el: UiElement, siblings: readonly UiElement[]): string {
  const role = String(el.role || "") || "element";
  let n = 0;
  let k = 0;
  for (const s of siblings) {
    if (String((s && s.role) || "") === String(el.role || "")) {
      n++;
      if (s === el || s.id === el.id) k = n;
    }
  }
  return role + "[" + (k || 1) + "]";
}

/** Structural path `<anchor>/role[n]/…` of an element; empty outside the tree. */
export function elementPath(
  elements: Elements,
  el: UiElement | null | undefined,
  ix: ElementIndex = indexElements(elements),
): string {
  if (!inTree(el) || position(ix, el) < 0) return "";
  if (anchorable(ix, el)) return anchorSeg(el, ix);
  const chain = elementAncestors(ix.els, el, ix).concat([el]);
  let start = -1;
  for (let i = chain.length - 2; i >= 0; i--) {
    if (anchorable(ix, chain[i])) {
      start = i;
      break;
    }
  }
  const segs: string[] = [];
  if (start >= 0) segs.push(anchorSeg(chain[start] as UiElement, ix));
  else {
    segs.push(seg(chain[0] as UiElement, elementRoots(ix.els, ix)));
    start = 0;
  }
  for (let j = start + 1; j < chain.length; j++) {
    segs.push(seg(chain[j] as UiElement, elementChildren(ix.els, chain[j - 1] as UiElement, ix)));
  }
  return segs.join("/");
}

export interface PathSegment {
  auto_id?: string;
  role?: string;
  name?: string;
  n?: number;
}

/** A path step read as {auto_id} | {role, name} | {name} | {role, n}. */
export function parsePathSeg(raw: unknown): PathSegment | null {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (s.charAt(0) === "#") return { auto_id: s.slice(1) };
  const m = /^([a-z_]+)\[(\d+)\]$/i.exec(s);
  if (m) return { role: (m[1] ?? "").toLowerCase(), n: parseInt(m[2] ?? "", 10) || 1 };
  const c = s.indexOf(":");
  if (c > 0 && /^[a-z_]+$/i.test(s.slice(0, c)))
    return { role: s.slice(0, c).toLowerCase(), name: s.slice(c + 1) };
  return { name: s };
}

function matchSeg(
  el: UiElement | null | undefined,
  p: PathSegment | null,
  siblings: readonly UiElement[],
): boolean {
  if (!el || !p) return false;
  if (p.auto_id !== undefined) return String(el.auto_id || "") === p.auto_id;
  if (p.name !== undefined) {
    if (p.role && norm(el.role) !== p.role) return false;
    return norm(realName(el)) === norm(p.name);
  }
  if (norm(el.role) !== p.role) return false;
  let k = 0;
  for (const s of siblings) {
    if (norm(s.role) === p.role) {
      k++;
      if (s === el) return k === p.n;
    }
  }
  return false;
}

/** Resolves a path in the list (strict, or relaxed: anchor then the Nth descendant of that role). */
export function resolvePath(elements: Elements, path: unknown, relaxed: boolean = true): UiElement | null {
  const els = elements ?? [];
  const ix = indexElements(els);
  const segs = String(path || "")
    .split("/")
    .map(parsePathSeg)
    .filter((s): s is PathSegment => !!s);
  const first = segs[0];
  if (!first) return null;
  const pool =
    first.n !== undefined && first.auto_id === undefined && first.name === undefined
      ? elementRoots(els, ix)
      : presentElements(els).filter(inTree);
  let anchor: UiElement | null = null;
  for (const p of pool) {
    if (matchSeg(p, first, pool)) {
      anchor = p;
      break;
    }
  }
  if (!anchor && relaxed && first.auto_id) {
    const tail = first.auto_id.split(".").pop() ?? "";
    for (const p of pool) {
      const aid = String(p.auto_id || "");
      if (aid === tail || aid.slice(-(tail.length + 1)) === "." + tail) {
        anchor = p;
        break;
      }
    }
  }
  let cur: UiElement | null = anchor;
  for (let s = 1; cur && s < segs.length; s++) {
    const kids = elementChildren(els, cur, ix);
    let next: UiElement | null = null;
    for (const k of kids) {
      if (matchSeg(k, segs[s] ?? null, kids)) {
        next = k;
        break;
      }
    }
    cur = next;
  }
  if (cur || !relaxed || !anchor || segs.length < 2) return cur || null;
  const last = segs[segs.length - 1] as PathSegment;
  const sub = elementDescendants(els, anchor, ix);
  if (last.n !== undefined) {
    const same = sub.filter((e) => norm(e.role) === last.role);
    return last.n > 0 && last.n <= same.length ? (same[last.n - 1] ?? null) : null;
  }
  for (const e of sub) if (matchSeg(e, last, sub)) return e;
  return null;
}

function namedElements(els: readonly (UiElement | null | undefined)[]): NamedElement[] {
  const out: NamedElement[] = [];
  for (const e of els) {
    if (!inTree(e)) continue;
    const nm = realName(e);
    const c = centerOf(e);
    if (nm && nm.length <= 60 && c) out.push({ e, nm, c });
  }
  return out;
}

/** Nearest named label (same parent first, then geometry) and its side. */
export function nearestLabel(
  elements: Elements,
  el: UiElement | null | undefined,
  ix: ElementIndex = indexElements(elements),
): { label: string; side: string } | null {
  const c = centerOf(el);
  if (!c) return null;
  const parent = elementParent(ix.els, el, ix);
  const pools: NamedElement[][] = [];
  if (parent) pools.push(namedElements(elementChildren(ix.els, parent, ix)));
  pools.push((ix.named ??= namedElements(ix.els)));
  for (const pool of pools) {
    let best: { label: string; dx: number; dy: number } | null = null;
    let bestD = Infinity;
    for (const x of pool) {
      if (x.e === el) continue;
      const dx = (c[0] ?? 0) - (x.c[0] ?? 0);
      const dy = (c[1] ?? 0) - (x.c[1] ?? 0);
      const d = Math.sqrt(dx * dx + dy * dy) + Math.abs(dy);
      if (d < bestD) {
        bestD = d;
        best = { label: x.nm, dx, dy };
      }
    }
    if (best && bestD < 600) {
      const side =
        Math.abs(best.dx) >= Math.abs(best.dy)
          ? best.dx > 0
            ? "right"
            : "left"
          : best.dy > 0
            ? "below"
            : "above";
      return { label: best.label, side };
    }
  }
  return null;
}

/** Window (root) of the element and the relative position of its center in its rectangle. */
export function windowAnchor(
  elements: Elements,
  el: UiElement | null | undefined,
  ix: ElementIndex = indexElements(elements),
): { window: string; rel: [number, number] } | null {
  const ancestors = elementAncestors(ix.els, el, ix);
  const root = ancestors.length ? (ancestors[0] as UiElement) : null;
  if (!root || !Array.isArray(root.box) || root.box.length !== 4) return null;
  const c = centerOf(el);
  if (!c) return null;
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = root.box;
  const w = x2 - x1;
  const h = y2 - y1;
  if (w <= 0 || h <= 0) return null;
  const ident = root.auto_id ? "#" + root.auto_id : realName(root);
  if (!ident) return null;
  return {
    window: ident,
    rel: [
      Math.round((((c[0] ?? 0) - x1) / w) * 1000) / 1000,
      Math.round((((c[1] ?? 0) - y1) / h) * 1000) / 1000,
    ],
  };
}

function buildAnchor(el: UiElement, elements: Elements, index?: ElementIndex): Anchor {
  const a: Anchor = {};
  for (const k of ANCHOR_FIELDS) {
    if (k === "label") continue;
    const v = el[k];
    if (v !== undefined && v !== null && v !== "") a[k] = v;
  }
  const nm = realName(el);
  if (nm) a.label = nm;
  const ix = elements && elements.length ? (index ?? indexElements(elements)) : null;
  if (ix) {
    const p = elementPath(ix.els, el, ix);
    if (p) a.path = p;
    if (nm && isAmbiguous(ix.els, el, ix)) a["ambiguous"] = true;
    if (!nm && !el.auto_id) {
      const neighbor = nearestLabel(ix.els, el, ix);
      if (neighbor) {
        a["near"] = neighbor.label;
        a["side"] = neighbor.side;
      }
    }
    const w = windowAnchor(ix.els, el, ix);
    if (w) {
      a["window"] = w.window;
      a["rel"] = w.rel;
    }
  }
  if (a["auto_id"] && volatileId(a["auto_id"])) {
    a["volatile_id"] = true;
    if (nm || a.path) delete a["auto_id"];
  }
  if (a["auto_id"] && ix && autoIdCount(ix, a["auto_id"]) > 1) {
    a["shared_id"] = true;
    if (nm || a.path) delete a["auto_id"];
  }
  return a;
}

/** `ix`: index already built on `elements` (inspector hover). */
export function anchorFromElement(
  el: UiElement | null | undefined,
  elements?: Elements,
  ix?: ElementIndex,
): Anchor {
  return buildAnchor(el || {}, elements, ix);
}

/** Interactive controls of the tree, and those lacking a name or a stable auto_id. */
function auditableControls(elements: Elements): {
  interactive: number;
  toName: { e: UiElement; role: string; nm: string; stableAid: boolean }[];
} {
  let interactive = 0;
  const toName: { e: UiElement; role: string; nm: string; stableAid: boolean }[] = [];
  for (const e of elements ?? []) {
    if (!inTree(e)) continue;
    const role = String(e.role || "").toLowerCase();
    if (INTERACTIVE_ROLES.indexOf(role) < 0) continue;
    interactive++;
    const nm = realName(e);
    const stableAid = !!(e.auto_id && !volatileId(e.auto_id));
    if (!(nm && stableAid)) toName.push({ e, role, nm, stableAid });
  }
  return { interactive, toName };
}

/** Audit counts, without paths or neighbors: the button shows them on every frame. */
export function a11yAuditResume(elements?: Elements): { interactive: number; rows: number; unnamed: number } {
  const { interactive, toName } = auditableControls(elements);
  return { interactive, rows: toName.length, unnamed: toName.filter((c) => !c.nm).length };
}

const MISSING_KEYS = {
  nameAndId: "studio:model.audit.missing_name_and_id",
  name: "studio:model.audit.missing_name",
  id: "studio:model.audit.missing_id",
} as const satisfies Record<string, TextKey>;

/** Accessibility audit: interactive controls lacking a name or a stable auto_id. */
export function a11yAudit(elements?: Elements, ix: ElementIndex = indexElements(elements)): Audit {
  const { interactive, toName } = auditableControls(elements);
  const rows = toName.map(({ e, role, nm, stableAid }): AuditRow => ({
    id: e.id,
    role,
    missing: t(MISSING_KEYS[!nm && !stableAid ? "nameAndId" : !nm ? "name" : "id"]),
    volatile: !!(e.auto_id && volatileId(e.auto_id)),
    path: elementPath(ix.els, e, ix),
    near: nearestLabel(ix.els, e, ix)?.label ?? "",
    box: e.box,
  }));
  return { interactive, rows, unnamed: toName.filter((c) => !c.nm).length };
}

/** Cell of the `;`-separated export: formula neutralized (a number stays a number), field quoted when it holds `;`, `"` or a line break. */
function csvCell(v: unknown): string {
  const t = sansFormule(v, String(v ?? ""), ";");
  return /[;"\r\n]/u.test(t) ? `"${t.replaceAll('"', '""')}"` : t;
}

export function a11yAuditCsv(audit?: Audit | null): string {
  const out = [t("studio:model.audit.csv_header")];
  for (const r of (audit && audit.rows) || []) {
    const b: readonly (number | string)[] = r.box || ["", "", "", ""];
    out.push([r.role, r.missing, r.path, r.near, b[0], b[1], b[2], b[3]].map(csvCell).join(";"));
  }
  return out.join("\n");
}

/** Action arguments kept (defaults are left out for a clean step). */
export function pickActionArgs(input?: ActionArgs | null): ActionArgs {
  const args = input || {};
  const out: ActionArgs = {};
  for (const k of ["text", "keys", "modifiers", "app"]) {
    if (args[k]) out[k] = args[k];
  }
  if (args.button && args.button !== "left") out.button = args.button;
  if (args.clicks && Number(args.clicks) > 1) out.clicks = Number(args.clicks);
  if (typeof args.dy === "number" && args.dy !== 0) out.dy = args.dy;
  else if (args.dy && Number(args.dy) !== 0) out.dy = Number(args.dy);
  if (args.x2 !== undefined && args.x2 !== null && args.y2 !== undefined && args.y2 !== null) {
    out.x2 = Number(args.x2);
    out.y2 = Number(args.y2);
  }
  return out;
}

/** Expectation inferred from the operation (launch: window ready), else null (implicit stable). */
export function inferDefaultExpect(op: string): Expectation | null {
  if (op === "launch") return { kind: "window_ready", query: "" };
  return null;
}

interface ActInput {
  [key: string]: unknown;
  args?: ActionArgs | null;
  elements?: Elements;
  op?: string;
}

export function scenarioStepFromAct(raw?: ActInput | null): ScenarioStep {
  const input = raw || {};
  const args = input.args || {};
  const elements = input.elements || [];
  const op = args.op || input.op || "click";
  let anchor: Anchor | null = null;
  if (args.element_id) {
    for (const e of elements) {
      if (e && String(e.id) === String(args.element_id)) {
        anchor = buildAnchor(e, elements);
        break;
      }
    }
  }
  if (!anchor && args.query) anchor = { query: String(args.query) };
  if (!anchor && args.x !== undefined && args.x !== null && args.y !== undefined && args.y !== null) {
    anchor = { x: Number(args.x), y: Number(args.y) };
  }
  if (!anchor && args.element_id) anchor = { id: args.element_id, lost: true };
  if (!anchor) anchor = {};
  const step: ScenarioStep = { op, anchor, args: pickActionArgs(args), assert: { type: "action_ok" } };
  const ex = inferDefaultExpect(op);
  if (ex) step.expect = ex;
  return step;
}

/** A click on a checkbox becomes check/uncheck from its state before the click (the script aims at a state). */
function toggleOp(op: string, el: UiElement | null | undefined): string {
  if (op !== "click" || !el) return op;
  const role = String(el.role || "").toLowerCase();
  const pats = Array.isArray(el.patterns) ? el.patterns : [];
  const itemRole =
    ["treeitem", "listitem", "dataitem", "menuitem", "tabitem", "radiobutton"].indexOf(role) >= 0;
  const toggle =
    role === "checkbox" || (pats.indexOf("toggle") >= 0 && pats.indexOf("selectionitem") < 0 && !itemRole);
  if (!toggle) return op;
  const states = (el.states || []).map((x) => String(x).toLowerCase());
  return states.indexOf("checked") >= 0 ? "uncheck" : "check";
}

interface DirectInput {
  [key: string]: unknown;
  element?: UiElement | null;
  op?: string;
  elements?: Elements;
  args?: ActionArgs | null;
}

export function scenarioStepFromDirect(raw?: DirectInput | null): ScenarioStep {
  const input = raw || {};
  const el = input.element || {};
  const op = toggleOp(input.op || "click", el);
  const step: ScenarioStep = {
    op,
    anchor: buildAnchor(el, input.elements || []),
    args: pickActionArgs(input.args || {}),
    assert: { type: "action_ok" },
  };
  if (op === "double_click" || Number((input.args || {}).clicks) === 2) step.expect = { kind: "stable" };
  return step;
}

/** Is a tool result (JSON string or object) a success? */
export function resultOk(result: unknown): boolean {
  if (result == null) return false;
  let obj: unknown = result;
  if (typeof result === "string") {
    try {
      obj = JSON.parse(result);
    } catch (err) {
      log.debug("[scenario] tool result is not JSON, read as text", err);
      return !/"(ok)"\s*:\s*false|"error"/.test(result);
    }
  }
  if (obj && typeof obj === "object") {
    const o = obj as { ok?: unknown; error?: unknown };
    if (o.ok === false) return false;
    if (o.error) return false;
    return true;
  }
  return true;
}

export function summarizeStep(step?: Partial<ScenarioStep> | null): string {
  if (!step) return "";
  const op = step.op || "?";
  const a = step.anchor || {};
  const who =
    a.label ||
    a.query ||
    (a.id ? "#" + a.id : null) ||
    (a["x"] !== undefined ? "(" + String(a["x"]) + "," + String(a["y"]) + ")" : "");
  const args = step.args || {};
  if (op === "type" || op === "paste") return t("studio:model.step.quoted", { op, value: args.text || "" });
  if (op === "key") return "key " + (args.keys || "");
  if (op === "scroll") return "scroll " + (args.dy || 0);
  if (op === "drag") return "drag → (" + String(args.x2) + "," + String(args.y2) + ")";
  if (op === "launch") return t("studio:model.step.launch", { app: args.app || args.target || "" });
  return who ? t("studio:model.step.quoted", { op, value: who }) : op;
}

/** Hamming distance between two hex signatures; 64 when no conclusion is possible. */
export function hamming(a?: string | null, b?: string | null): number {
  if (!a || !b || a.length !== b.length) return 64;
  let x: bigint;
  try {
    x = BigInt("0x" + a) ^ BigInt("0x" + b);
  } catch (err) {
    log.debug("[scenario] signature not hexadecimal", err);
    return 64;
  }
  let c = 0;
  while (x > 0n) {
    c += Number(x & 1n);
    x >>= 1n;
  }
  return c;
}

/** L'action a-t-elle eu un effet visible ? 'changed' | 'none' | 'unknown'. */
export function frameEffect(
  before?: string | null,
  after?: string | null,
  threshold?: number | null,
): "changed" | "none" | "unknown" {
  const limit = threshold == null ? 6 : threshold;
  if (!before || !after) return "unknown";
  return hamming(before, after) > limit ? "changed" : "none";
}

export function isWindowRole(role: unknown): boolean {
  return WINDOW_ROLES.indexOf(String(role || "").toLowerCase()) >= 0;
}

export function clampTimeout(ms: unknown): number {
  const v = Number(ms);
  if (!isFinite(v)) return DEFAULT_TIMEOUT_MS;
  return Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, Math.round(v)));
}

function elKey(el: UiElement): string {
  const label = ((el && el.label) || "").trim().toLowerCase();
  const role = ((el && el.role) || "").toLowerCase();
  return label ? label + "\u0001" + role : "#" + ((el && el.id) || "");
}

function area(el: UiElement): number {
  const b = el && el.box;
  if (!b || b.length < 4) return 0;
  return Math.max(0, (b[2] ?? 0) - (b[0] ?? 0)) * Math.max(0, (b[3] ?? 0) - (b[1] ?? 0));
}

/** Elements that appeared (largest area first) and disappeared between two observations. */
export function diffElements(
  before?: readonly UiElement[] | null,
  after?: readonly UiElement[] | null,
): { added: UiElement[]; removed: UiElement[] } {
  const b = before || [];
  const a = after || [];
  const bk: Record<string, boolean> = {};
  const ak: Record<string, boolean> = {};
  for (const e of b) bk[elKey(e)] = true;
  for (const e of a) ak[elKey(e)] = true;
  const added = a.filter((e) => !bk[elKey(e)]);
  const removed = b.filter((e) => !ak[elKey(e)]);
  added.sort((x, y) => area(y) - area(x));
  return { added, removed };
}

function formatDuration(ms: unknown): string {
  const seconds = Math.round(clampTimeout(ms) / 1000);
  return seconds >= 60
    ? t("studio:model.duration.minutes", { value: Math.round(seconds / 6) / 10 })
    : t("studio:model.duration.seconds", { value: seconds });
}

function comparisonSuffix(expect: Expectation | null | undefined): string {
  const cmp = (expect && expect.cmp) || (expect && expect.match ? "regex" : "");
  return cmp === "exact" ? t("studio:model.cmp.exact") : cmp === "regex" ? t("studio:model.cmp.regex") : "";
}

/** Readable summary of an expectation (UI badge, replay log). */
export function summarizeExpect(input?: Expectation | null, timeoutMs?: unknown): string {
  const expect = input || {};
  const timeout = formatDuration(timeoutMs);
  const query = expect.query || (expect.anchor && (expect.anchor.label || expect.anchor.query)) || "";
  const expected = expect.expected || "";
  switch (expect.kind) {
    case "element":
      return t("studio:model.expect.element", { query, timeout });
    case "element_gone":
      return t("studio:model.expect.element_gone", { query, timeout });
    case "text":
      return t("studio:model.expect.text", { query, cmp: comparisonSuffix(expect), timeout });
    case "text_gone":
      return t("studio:model.expect.text_gone", { query, cmp: comparisonSuffix(expect), timeout });
    case "appear":
      return t("studio:model.expect.appear", { timeout });
    case "window_ready":
      return query
        ? t("studio:model.expect.window_ready_named", { query, timeout })
        : t("studio:model.expect.window_ready", { timeout });
    case "value":
      return t("studio:model.expect.value", { query, expected, cmp: comparisonSuffix(expect), timeout });
    case "value_gone":
      return t("studio:model.expect.value_gone", { query, expected, cmp: comparisonSuffix(expect), timeout });
    case "state":
      return t("studio:model.expect.state", { query, state: expect.state || "?", timeout });
    case "count":
      return t("studio:model.expect.count", {
        target: query || expect.role || "*",
        op: expect.op || "==",
        value: expect.count || 0,
        timeout,
      });
    case "pause":
      return t("studio:model.expect.pause", { timeout });
    case "none":
      return t("studio:model.expect.none");
    default:
      return t("studio:model.expect.stable", { timeout });
  }
}

/** Flat list (pre-order + depth) as the visible rows of a collapsible tree; flat search when `filter` is set. */
export function elementTreeRows(
  elements?: readonly UiElement[] | null,
  collapsed?: Record<string, boolean> | null,
  filter?: unknown,
): TreeRow[] {
  const els = elements || [];
  const folded = collapsed || {};
  const f = String(filter || "")
    .trim()
    .toLowerCase();
  const rows: TreeRow[] = [];
  if (f) {
    for (const e of els) {
      const hay = ((e.label || "") + " " + (e.role || "") + " " + (e.auto_id || "")).toLowerCase();
      if (hay.indexOf(f) >= 0) rows.push({ el: e, depth: 0, hasChildren: false, collapsed: false });
    }
    return rows;
  }
  let hideBelow = -1;
  for (let i = 0; i < els.length; i++) {
    const el = els[i] as UiElement;
    const depth = Number(el.depth || 0);
    if (hideBelow >= 0 && depth > hideBelow) continue;
    hideBelow = -1;
    const nextDepth = i + 1 < els.length ? Number((els[i + 1] as UiElement).depth || 0) : -1;
    const hasChildren = nextDepth > depth;
    const isCollapsed = hasChildren && !!folded[String(el.id)];
    rows.push({ el, depth, hasChildren, collapsed: isCollapsed });
    if (isCollapsed) hideBelow = depth;
  }
  return rows;
}

/** The deepest element under a point: the smallest that contains it, then the deepest. */
export function deepestAt(elements: Elements, point: readonly number[]): UiElement | null {
  let best: UiElement | null = null;
  let bestA = Infinity;
  for (const el of elements ?? []) {
    const b = el && el.box;
    if (!el || !b || b.length < 4 || !inBox(b, point)) continue;
    const a = Math.max(0, (b[2] ?? 0) - (b[0] ?? 0)) * Math.max(0, (b[3] ?? 0) - (b[1] ?? 0));
    if (a < bestA || (a === bestA && best && depthOf(el) > depthOf(best))) {
      best = el;
      bestA = a;
    }
  }
  return best;
}

/** Layers: each root (depth 0, not vision) opens a layer; vision boxes join the layer that contains their center. */
export function elementLayers(elements?: Elements): { layers: Layer[]; layerOf: Record<string, number> } {
  const els = elements ?? [];
  const layers: Layer[] = [];
  const layerOf: Record<string, number> = {};
  const orphans: UiElement[] = [];
  let current = 0;
  for (const el of els) {
    if (!el) continue;
    const isRoot = Number(el.depth || 0) === 0 && el.source !== "vision";
    if (isRoot) {
      current = layers.length + 1;
      layers.push({
        index: current,
        id: el.id,
        label: el.label || el.role || t("studio:model.layer.default", { index: current }),
        role: el.role || "",
        box: el.box,
        count: 0,
      });
    }
    if (el.source === "vision" || !current) {
      orphans.push(el);
      continue;
    }
    layerOf[String(el.id)] = current;
    (layers[current - 1] as Layer).count++;
  }
  for (const el of orphans) {
    const c = centerOf(el);
    let hit = 0;
    for (const l of layers) {
      if (inBox(l.box, c)) {
        hit = l.index;
        break;
      }
    }
    if (!hit) {
      if (!layers.length)
        layers.push({
          index: 1,
          id: null,
          label: t("studio:model.layer.no_window"),
          role: "",
          box: null,
          count: 0,
        });
      hit = 1;
    }
    layerOf[String(el.id)] = hit;
    (layers[hit - 1] as Layer).count++;
  }
  return { layers, layerOf };
}

/** Filters by active layers (empty = all) and by maximum depth (0 = all; vision always passes). */
export function filterByLayers(
  elements?: Elements,
  on?: Record<string, boolean> | null,
  depthMax?: number | null,
  layerOf?: Record<string, number> | null,
): UiElement[] {
  const els = elements ?? [];
  const keys = on ? Object.keys(on).filter((k) => on[k]) : [];
  const lo = layerOf || elementLayers(els).layerOf;
  const dm = Number(depthMax || 0);
  return presentElements(els).filter((el) => {
    if (keys.length && !(on && on[String(lo[String(el.id)])])) return false;
    if (dm > 0 && el.source !== "vision" && Number(el.depth || 0) > dm - 1) return false;
    return true;
  });
}

export function layerOrdinal(index: number): string {
  return index === 1 ? t("studio:model.layer.first") : t("studio:model.layer.nth", { index });
}

/** A box is visible when it overlaps the [0,0,W,H] frame; unknown dimensions: yes. */
export function boxOnScreen(box: unknown, W?: number, H?: number): boolean {
  if (!Array.isArray(box) || box.length !== 4 || !box.every((n) => typeof n === "number" && isFinite(n)))
    return false;
  if (!W || !H) return true;
  return (box[2] as number) > 0 && (box[3] as number) > 0 && (box[0] as number) < W && (box[1] as number) < H;
}

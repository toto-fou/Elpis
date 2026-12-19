// SPDX-License-Identifier: MIT
/** services/browser/src/routes/page.ts — page tools: /screenshot, /a11y_audit, /visual, /element_info, /wait_for, /network, /extract_table, /extract_text. */
import path from "path";
import type { Application, Request, Response } from "express";
import type { Frame, Page } from "playwright";
import { keepImage, explicitScreenshotName } from "../captures.ts";
import type { ServiceContext } from "../contexte.ts";
import { accountFile, giveFile } from "../handover.ts";
import {
  INDICE_PLAFOND,
  PLAFOND_SORTIE,
  attendrePresence,
  getAllFrames,
  resoudreRepli,
} from "../localisateur.ts";
import { regionsModifiees, selecteurUnique, sourceDe } from "../page_util.ts";
import type { Boite, RegionsModifiees } from "../page_util.ts";
import { SCREENSHOT_DIR } from "../settings.ts";
import { intercepteurs, repondreErreur } from "../requete.ts";
import { bornerValeur, couperTexte, jsonLength, summarizeNetwork } from "../result_util.ts";
import { bestEffort, handleExpected, tolerated } from "../best-effort.ts";

// ======================== VISUAL REGRESSION (in-browser canvas diff) ========================
// Compares the page (or an element) to a "golden" baseline: the first run (or update=true) records it, otherwise a pixel diff by canvas IN the page (no Node dependency) also yields a red heatmap a vision model can inspect; passed = diff_ratio <= threshold.
// Changed regions returned by /visual (busiest first; diff_bbox covers every region).
const VISUAL_MAX_REGIONS = 10;
// Most changed pixels tolerated when no threshold is given.
const VISUAL_DEFAULT_MAX_PIXELS = 200;
const VISUAL_WAIT_MS = parseInt(process.env.PW_VISUAL_WAIT_MS || "5000", 10);
const MASK_COLOR = "#FF00FF";

/** Element as the page-side callbacks read it: the form control, link and list properties it may have. */
type PageElement = HTMLElement &
  Partial<
    Pick<HTMLInputElement, "type" | "value" | "placeholder" | "disabled" | "checked" | "readOnly" | "src"> &
      Pick<HTMLAnchorElement, "href"> &
      Pick<HTMLSelectElement, "options">
  >;

/** Interactive element numbered on the annotated screenshot. */
interface AnnotatedElement {
  idx: number;
  tag: string;
  role: string | null;
  text: string;
  rect: Boite;
  center: { x: number; y: number };
  disabled: boolean;
}

/** WCAG violation found by /a11y_audit. */
interface Violation {
  rule: string;
  impact: string;
  selector: string;
  message: string;
  text: string;
  id?: string;
  count?: number;
}

/** Sizes of the baseline and of the current screenshot compared by /visual. */
interface VisualDims {
  baseline: { w: number; h: number };
  current: { w: number; h: number };
}

/** Comparison done in the page by /visual: sizes too small to compare, or diff of the common area. */
type VisualComparison =
  | { size_mismatch: true; dims: VisualDims }
  | {
      size_mismatch?: undefined;
      w: number;
      h: number;
      diff_pixels: number;
      total: number;
      diff_ratio: number;
      dims: VisualDims;
      size_drift: number;
      diff_png: string;
      zones: RegionsModifiees;
    };

/** Page or frame searched by /wait_for (a page has no isDetached). */
type FrameLike = Pick<Frame, "waitForSelector"> & Partial<Pick<Frame, "isDetached">>;

/** Body of /screenshot. */
interface ScreenshotBody {
  session_id: string;
  selector?: string;
  full_page?: boolean;
  annotate?: boolean;
  skip_image?: boolean;
}

/** Body of /a11y_audit. */
interface AuditBody {
  scope?: string;
}

/** Body of /visual. */
interface VisualBody {
  name?: string;
  selector?: string | null;
  threshold?: number;
  pixel_tolerance?: number;
  update?: boolean;
  mask?: string[];
}

/** Body of /element_info. */
interface ElementBody {
  selector: string;
}

/** Body of /wait_for. */
interface WaitBody {
  selector: string;
  state?: "attached" | "detached" | "visible" | "hidden";
  timeout?: number;
}

/** Query of /network (a type, not an interface: it must stay assignable to the generic Query). */
type NetworkQuery = {
  filter?: string;
  last?: string;
  types?: string;
};

/** Body of /extract_table. */
interface TableBody {
  selector?: string;
  max_rows?: number | string;
  offset?: number | string;
  styles?: boolean;
}

/** Body of /extract_text. */
interface TextBody {
  selector?: string;
  include_hidden?: boolean;
  include_frames?: boolean;
  pierce_shadow?: boolean;
  offset?: number | string;
}

// Rectangles of the masked zones in screenshot pixels (whole page, or relative to the `selector` element), and the masks with no element.
async function maskedZones(page: Page, selector: string | null, masks: string[]) {
  const rects: Boite[] = [],
    missing: string[] = [];
  const origin = selector
    ? await page
        .locator(selector)
        .first()
        .evaluate((e) => {
          const r = e.getBoundingClientRect();
          return { x: r.left, y: r.top };
        })
        .catch(() => ({ x: 0, y: 0 }))
    : null;
  for (const m of masks) {
    const boxes = await page
      .locator(m)
      .evaluateAll(
        (els, rel) =>
          els
            .map((e) => {
              const r = e.getBoundingClientRect(),
                k = window.devicePixelRatio || 1;
              const x0 = rel ? r.left - rel.x : r.left + window.scrollX,
                y0 = rel ? r.top - rel.y : r.top + window.scrollY;
              return {
                x: Math.floor(x0 * k),
                y: Math.floor(y0 * k),
                w: Math.ceil(r.width * k) + 1,
                h: Math.ceil(r.height * k) + 1,
              };
            })
            .filter((b) => b.w > 1 && b.h > 1),
        origin,
      )
      .catch(tolerated("page.evaluateAll", []));
    if (boxes.length) rects.push(...boxes);
    else missing.push(m);
  }
  return { rects, missing };
}

// ======================== EXTRACT TEXT ========================
// Part of a text from `offset`, under the shared cap: total length, and the continuation to ask for when some remains.
function textChunk(full: string, offset: number) {
  const chunk = couperTexte(full.slice(offset), PLAFOND_SORTIE);
  const end = offset + chunk.length;
  return {
    text: chunk,
    total_length: full.length,
    ...(offset ? { offset } : {}),
    ...(end < full.length
      ? {
          truncated: true,
          next_offset: end,
          omitted: `${full.length - end} of ${full.length} characters after this part`,
          hint: `${INDICE_PLAFOND} Call again with offset=${end} for the rest, or narrow with target=.`,
        }
      : {}),
  };
}

export function registerPageRoutes(app: Application, ctx: ServiceContext) {
  const { getSession, autoSnapshot } = intercepteurs(ctx);
  // ======================== ANNOTATED SCREENSHOT ========================
  app.post(
    "/screenshot",
    getSession,
    autoSnapshot,
    async (req: Request<ScreenshotBody>, res: Response): Promise<Response | void> => {
      try {
        const { page } = req.session!;
        const { selector, full_page = false, annotate = false, skip_image = false } = req.body;
        const filename = explicitScreenshotName(req);
        const filepath = path.join(SCREENSHOT_DIR, filename);

        if (selector && !skip_image) {
          const { locator } = await resoudreRepli(page, selector);
          await locator.screenshot({ path: filepath });
        } else if (annotate) {
          const elementsMap = await page.evaluate(() => {
            const interactives = document.querySelectorAll<PageElement>(
              'a, button, input, select, textarea, [role="button"], [role="link"], [role="checkbox"], ' +
                '[role="tab"], [role="menuitem"], [role="option"], [role="combobox"], [onclick], ' +
                '[tabindex]:not([tabindex="-1"]), summary',
            );
            const map: AnnotatedElement[] = [];
            let idx = 0;
            interactives.forEach((el) => {
              const rect = el.getBoundingClientRect();
              if (rect.width < 5 || rect.height < 5) return;
              const style = window.getComputedStyle(el);
              if (style.display === "none" || style.visibility === "hidden") return;
              const label = document.createElement("div");
              label.textContent = String(idx);
              label.style.cssText = `position:fixed;z-index:99999;background:#FF0000;color:#FFF;font-size:11px;font-weight:bold;padding:1px 4px;border-radius:3px;pointer-events:none;line-height:1.2;left:${rect.left}px;top:${Math.max(0, rect.top - 16)}px;`;
              label.className = "__pw_annotation__";
              document.body.appendChild(label);
              const border = document.createElement("div");
              border.style.cssText = `position:fixed;z-index:99998;border:2px solid #FF0000;pointer-events:none;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;`;
              border.className = "__pw_annotation__";
              document.body.appendChild(border);
              map.push({
                idx,
                tag: el.tagName.toLowerCase(),
                role: el.getAttribute("role"),
                text: (
                  el.textContent ||
                  (el.type === "password" ? "" : el.value) ||
                  el.placeholder ||
                  el.getAttribute("aria-label") ||
                  ""
                )
                  .trim()
                  .substring(0, 80),
                rect: {
                  x: Math.round(rect.left),
                  y: Math.round(rect.top),
                  w: Math.round(rect.width),
                  h: Math.round(rect.height),
                },
                center: {
                  x: Math.round(rect.left + rect.width / 2),
                  y: Math.round(rect.top + rect.height / 2),
                },
                disabled: el.disabled || el.getAttribute("aria-disabled") === "true",
              });
              idx++;
            });
            return map;
          });
          if (!skip_image) await page.screenshot({ path: filepath, fullPage: false });
          await page.evaluate(() =>
            document.querySelectorAll(".__pw_annotation__").forEach((el) => el.remove()),
          );
          return res.json({
            status: "success",
            screenshot: skip_image ? null : filename,
            elements: elementsMap,
          });
        } else if (!skip_image) {
          await page.screenshot({ path: filepath, fullPage: full_page });
        }
        res.json({ status: "success", screenshot: skip_image ? null : filename });
      } catch (e) {
        repondreErreur(res, e);
      }
    },
  );

  // ======================== A11Y AUDIT (WCAG — dependency-free) ========================
  // In-house WCAG checker injected in the page; NO external lib (axe-core is MPL-2.0, outside the MIT/Apache-2.0 policy). Covers the high-impact violations for a UI: image alt, field label, accessible name, AA contrast, duplicate ids, document lang, heading order, positive tabindex.
  app.post("/a11y_audit", getSession, async (req: Request<AuditBody>, res: Response) => {
    try {
      const { page } = req.session!;
      const scope = req.body.scope || "body";
      const report = await page.evaluate(
        ({ scopeSel, srcUnique }) => {
          const root = document.querySelector(scopeSel) || document.body;
          const V: Violation[] = [];
          const unique: typeof selecteurUnique = new Function(`return (${srcUnique})`)();
          // Readable selector (id, classes) when it designates this element alone, otherwise a path checked unique.
          const candidate = (el: Element) => {
            let s = el.tagName.toLowerCase();
            if (el.id) s = "#" + CSS.escape(el.id);
            else if (typeof el.className === "string" && el.className.trim())
              s +=
                "." +
                el.className
                  .trim()
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((c) => CSS.escape(c))
                  .join(".");
            return s;
          };
          const sel = (el: Element | null | undefined) =>
            el && el.tagName ? unique(el, candidate(el), candidate) : "";
          const add = (rule: string, impact: string, el: Element, message: string) =>
            V.push({
              rule,
              impact,
              selector: sel(el),
              message,
              text: ((el && el.textContent) || "").trim().slice(0, 60),
            });
          const visible = (el: Element) => {
            const r = el.getBoundingClientRect();
            const st = getComputedStyle(el);
            return (
              r.width > 0 &&
              r.height > 0 &&
              st.visibility !== "hidden" &&
              st.display !== "none" &&
              el.getAttribute("aria-hidden") !== "true"
            );
          };
          const accName = (el: Element & { labels?: NodeListOf<HTMLLabelElement> | null }) => {
            const al = el.getAttribute("aria-label");
            if (al && al.trim()) return al.trim();
            const lb = el.getAttribute("aria-labelledby");
            if (lb) {
              const t = lb
                .split(/\s+/)
                .map((id) => {
                  const e = document.getElementById(id);
                  return e ? e.textContent : "";
                })
                .join(" ")
                .trim();
              if (t) return t;
            }
            if (el.labels && el.labels.length)
              return [...el.labels]
                .map((l) => l.textContent)
                .join(" ")
                .trim();
            const ti = el.getAttribute("title");
            if (ti && ti.trim()) return ti.trim();
            if (el.tagName === "BUTTON" || el.getAttribute("role") === "button" || el.tagName === "A")
              return (el.textContent || "").trim();
            const ph = el.getAttribute("placeholder");
            if (ph && ph.trim()) return ph.trim();
            return "";
          };
          // 1. images without alt
          root.querySelectorAll("img").forEach((img) => {
            if (
              !visible(img) ||
              img.getAttribute("role") === "presentation" ||
              img.getAttribute("aria-hidden") === "true"
            )
              return;
            if (img.getAttribute("alt") === null)
              add("image-alt", "serious", img, "<img> without alt attribute");
          });
          // 2. form fields without accessible name
          root
            .querySelectorAll(
              "input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]), select, textarea",
            )
            .forEach((el) => {
              if (visible(el) && !accName(el))
                add("label", "serious", el, `<${el.tagName.toLowerCase()}> without label/aria-label`);
            });
          // 3. buttons/links without accessible name
          root.querySelectorAll("button, a[href], [role=button]").forEach((el) => {
            if (visible(el) && !accName(el))
              add("control-name", "serious", el, `${el.tagName.toLowerCase()} without accessible name`);
          });
          // 4. duplicate ids
          const ids: Record<string, Element[]> = {};
          root.querySelectorAll("[id]").forEach((el) => {
            (ids[el.id] = ids[el.id] || []).push(el);
          });
          Object.entries(ids)
            .filter(([, els]) => els.length > 1)
            .forEach(([id, els]) =>
              V.push({
                rule: "duplicate-id",
                impact: "moderate",
                selector: sel(els[0]),
                id,
                count: els.length,
                message: `id "${id}" duplicated ${els.length}×`,
                text: "",
              }),
            );
          // 5. document lang
          if (!document.documentElement.getAttribute("lang"))
            V.push({
              rule: "html-lang",
              impact: "serious",
              selector: "html",
              message: "<html> without lang attribute",
              text: "",
            });
          // 6. heading order
          let prev = 0;
          root.querySelectorAll("h1,h2,h3,h4,h5,h6").forEach((h) => {
            if (!visible(h)) return;
            const lvl = +h.tagName[1]!;
            if (prev && lvl > prev + 1)
              add("heading-order", "moderate", h, `heading level skipped h${prev}→h${lvl}`);
            prev = lvl;
          });
          // 7. positive tabindex
          root.querySelectorAll("[tabindex]").forEach((el) => {
            const t = parseInt(el.getAttribute("tabindex")!, 10);
            if (t > 0) add("tabindex", "moderate", el, `tabindex=${t} (>0) breaks the tab order`);
          });
          // 8. text contrast (WCAG 2.x AA: 4.5:1, 3:1 for large text); background resolved through the ancestors, images and gradients skipped
          const MAX_CONTRAST = 500;
          const parseRGBA = (s: string) => {
            const m = String(s).match(/[\d.]+/g);
            return m && m.length >= 3
              ? { c: m.slice(0, 3).map(Number), a: m.length > 3 ? Number(m[3]) : 1 }
              : null;
          };
          const lum = (rgb: number[]) => {
            const f = (c: number) => {
              c /= 255;
              return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
            };
            return 0.2126 * f(rgb[0]!) + 0.7152 * f(rgb[1]!) + 0.0722 * f(rgb[2]!);
          };
          const over = (top: { c: number[]; a: number }, under: number[]) =>
            top.c.map((v, i) => v * top.a + under[i]! * (1 - top.a));
          // Effective background: ancestor background layers composed on white; `null` when an image or a gradient intervenes.
          const bgOf = (el: Element) => {
            const layers: { c: number[]; a: number }[] = [];
            for (let e: Element | null = el; e; e = e.parentElement) {
              const st = getComputedStyle(e);
              if (st.backgroundImage && st.backgroundImage !== "none") return null;
              const k = parseRGBA(st.backgroundColor);
              if (k && k.a > 0) {
                layers.push(k);
                if (k.a >= 1) break;
              }
            }
            return layers.reduceRight((under, k) => over(k, under), [255, 255, 255]);
          };
          const seen = new Set();
          let skippedBg = 0,
            checked = 0,
            capped = false;
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const el = n.parentElement;
            if (
              !el ||
              seen.has(el) ||
              !n.textContent!.trim() ||
              /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName)
            )
              continue;
            seen.add(el);
            if (!visible(el) || el.closest("[disabled]")) continue;
            if (checked >= MAX_CONTRAST) {
              capped = true;
              break;
            }
            const st = getComputedStyle(el);
            const fgRaw = parseRGBA(st.color);
            if (!fgRaw) continue;
            const bg = bgOf(el);
            if (!bg) {
              skippedBg++;
              continue;
            }
            checked++;
            const fg = over(fgRaw, bg);
            const L1 = lum(fg) + 0.05,
              L2 = lum(bg) + 0.05;
            const ratio = Math.max(L1, L2) / Math.min(L1, L2);
            const fs = parseFloat(st.fontSize),
              large = fs >= 24 || (fs >= 18.66 && +st.fontWeight >= 700);
            const min = large ? 3 : 4.5;
            if (ratio < min)
              add(
                "color-contrast",
                "serious",
                el,
                `contrast ${ratio.toFixed(2)}:1 < ${min}:1 (WCAG AA, ${large ? "large" : "normal"} text)`,
              );
          }
          const by_impact = V.reduce<Record<string, number>>((a, v) => {
            a[v.impact] = (a[v.impact] || 0) + 1;
            return a;
          }, {});
          const by_rule = V.reduce<Record<string, number>>((a, v) => {
            a[v.rule] = (a[v.rule] || 0) + 1;
            return a;
          }, {});
          // `total/by_impact` alone cannot tell 45 real contrast violations from an incomplete checker: say what ran and what was skipped.
          return {
            ok: true,
            scope: scopeSel,
            violations: V.slice(0, 100),
            total: V.length,
            truncated: V.length > 100,
            by_impact,
            by_rule,
            rules_run: [
              "image-alt",
              "label",
              "control-name",
              "duplicate-id",
              "html-lang",
              "heading-order",
              "tabindex",
              "color-contrast",
            ],
            contrast_sampled: checked,
            contrast_capped: capped,
            ...(skippedBg
              ? {
                  contrast_skipped: skippedBg,
                  contrast_note: `${skippedBg} text element(s) on an image or gradient background were not checked: verify them by eye.`,
                }
              : {}),
            passed: V.length === 0,
          };
        },
        { scopeSel: scope, srcUnique: sourceDe(selecteurUnique) },
      );
      res.json(report);
    } catch (e) {
      res.status(500).json({ error: (e as Error).message });
    }
  });

  app.post(
    "/visual",
    getSession,
    async (req: Request<VisualBody>, res: Response): Promise<Response | void> => {
      try {
        const { page } = req.session!;
        const name = (req.body.name || "default").replace(/[^a-zA-Z0-9_-]/g, "_");
        const selector = req.body.selector || null;
        // Without explicit threshold: at most 0.1% of the pixels AND at most VISUAL_DEFAULT_MAX_PIXELS (0.86% of a small page used to pass as 1%).
        const explicitThreshold = typeof req.body.threshold === "number";
        const threshold = explicitThreshold ? req.body.threshold! : 0.001;
        const tol = typeof req.body.pixel_tolerance === "number" ? req.body.pixel_tolerance : 30;
        const update = req.body.update === true;
        // Baselines per owner: an account neither compares against nor overwrites another's.
        const baselines = `baselines/${req.session!.owner}`;
        const baseline = update ? null : await accountFile(`${baselines}/${name}.png`);

        // Missing element: clear error after a short wait, not the 30 s of the screenshot.
        if (selector && !(await attendrePresence(page.locator(selector), VISUAL_WAIT_MS))) {
          return res.status(404).json({
            error: `No element matches selector ${JSON.stringify(selector)} (waited ${VISUAL_WAIT_MS / 1000} s).`,
            code: "element_not_found",
            fix: "Check the selector with pw_find, or compare the whole page without selector=.",
          });
        }
        // Masked zones (mask=): painted the same color in the capture and in the baseline before comparing.
        const masks = Array.isArray(req.body.mask)
          ? req.body.mask.filter((m) => typeof m === "string" && m.trim()).slice(0, 20)
          : [];
        const target = selector ? page.locator(selector).first() : page;
        const curBuf = await target.screenshot({
          ...(selector ? {} : { fullPage: true }),
          timeout: VISUAL_WAIT_MS,
          ...(masks.length ? { mask: masks.map((m) => page.locator(m)), maskColor: MASK_COLOR } : {}),
        });
        const maskZones = masks.length
          ? await maskedZones(page, selector, masks)
          : { rects: [], missing: [] };

        const masked = masks.length
          ? {
              masked: maskZones.rects.length,
              ...(maskZones.missing.length ? { mask_not_found: maskZones.missing } : {}),
            }
          : {};
        // Same bytes: no pixel to compare.
        const same = { passed: true, size_mismatch: false, pixel_diff_failed: false, fail_reason: null };
        if (baseline?.equals(curBuf))
          return res.json({ ok: true, name, ...same, ...masked, diff_ratio: 0, diff_pixels: 0 });
        if (baseline === null) {
          const given = await giveFile(baselines, `${name}.png`, curBuf);
          return res.json({
            ok: true,
            name,
            ...same,
            ...masked,
            baseline: given.path,
            baseline_created: true,
            message: update ? "baseline updated" : "baseline created (first run)",
          });
        }

        const baseB64 = "data:image/png;base64," + baseline.toString("base64");
        const curB64 = "data:image/png;base64," + curBuf.toString("base64");
        const result = await page.evaluate(
          async ({
            baseB64,
            curB64,
            tol,
            srcRegions,
            maxRegions,
            rects,
            color,
          }): Promise<VisualComparison> => {
            const load = (src: string) =>
              new Promise<HTMLImageElement>((ok, ko) => {
                const i = new Image();
                i.onload = () => ok(i);
                i.onerror = ko;
                i.src = src;
              });
            const [a, b] = await Promise.all([load(baseB64), load(curB64)]);
            // A fullPage capture is NOT pixel-stable (measured: scrollHeight goes from 1621 to 1622 between setting the baseline and the next capture, which itself triggers a reflow), so rejecting different dimensions made pw_visual unusable. Compare the INTERSECTION and report the size drift: a real layout change still shows, by enough moved pixels or a drift beyond the tolerance.
            const dims = { baseline: { w: a.width, h: a.height }, current: { w: b.width, h: b.height } };
            const w = Math.min(a.width, b.width),
              h = Math.min(a.height, b.height);
            if (w < 2 || h < 2) return { size_mismatch: true, dims };
            const dw = Math.abs(a.width - b.width),
              dh = Math.abs(a.height - b.height);
            const size_drift = Math.max(dw / Math.max(1, w), dh / Math.max(1, h));
            const c = document.createElement("canvas");
            c.width = w;
            c.height = h;
            const x = c.getContext("2d")!;
            const paint = () => {
              x.fillStyle = color;
              for (const r of rects) x.fillRect(r.x, r.y, r.w, r.h);
            };
            x.drawImage(a, 0, 0);
            paint();
            const da = x.getImageData(0, 0, w, h).data;
            x.clearRect(0, 0, w, h);
            x.drawImage(b, 0, 0);
            paint();
            const db = x.getImageData(0, 0, w, h).data;
            const out = x.createImageData(w, h),
              od = out.data;
            let nd = 0;
            const C = 16,
              cols = Math.ceil(w / C),
              rows = Math.ceil(h / C);
            const nc = new Uint32Array(cols * rows),
              cx0 = new Uint32Array(cols * rows),
              cy0 = new Uint32Array(cols * rows);
            const cx1 = new Uint32Array(cols * rows),
              cy1 = new Uint32Array(cols * rows);
            for (let i = 0; i < da.length; i += 4) {
              if (
                Math.abs(da[i]! - db[i]!) > tol ||
                Math.abs(da[i + 1]! - db[i + 1]!) > tol ||
                Math.abs(da[i + 2]! - db[i + 2]!) > tol
              ) {
                nd++;
                od[i] = 255;
                od[i + 1] = 0;
                od[i + 2] = 0;
                od[i + 3] = 255; // red = difference
                const p = i >> 2,
                  px = p % w,
                  py = (p - px) / w,
                  k = ((py / C) | 0) * cols + ((px / C) | 0);
                if (!nc[k]!++) {
                  cx0[k] = px;
                  cy0[k] = py;
                  cx1[k] = px;
                  cy1[k] = py;
                } else {
                  if (px < cx0[k]!) cx0[k] = px;
                  if (px > cx1[k]!) cx1[k] = px;
                  cy1[k] = py;
                }
              } else {
                od[i] = db[i]!;
                od[i + 1] = db[i + 1]!;
                od[i + 2] = db[i + 2]!;
                od[i + 3] = 60;
              } // faded background
            }
            x.putImageData(out, 0, 0);
            const zones: RegionsModifiees = new Function(`return (${srcRegions})`)()(
              cols,
              rows,
              nc,
              cx0,
              cy0,
              cx1,
              cy1,
              maxRegions,
            );
            return {
              w,
              h,
              diff_pixels: nd,
              total: w * h,
              diff_ratio: nd / (w * h),
              dims,
              size_drift,
              diff_png: nd ? c.toDataURL("image/png") : "",
              zones,
            };
          },
          {
            baseB64,
            curB64,
            tol,
            srcRegions: sourceDe(regionsModifiees),
            maxRegions: VISUAL_MAX_REGIONS,
            rects: maskZones.rects,
            color: MASK_COLOR,
          },
        );

        if (result.size_mismatch) {
          return res.json({
            ok: true,
            name,
            passed: false,
            size_mismatch: true,
            pixel_diff_failed: null,
            fail_reason: "size_mismatch",
            dims: result.dims,
            message: "The images cannot be compared (run again with update=true if the change is intended).",
          });
        }
        // Tolerated size drift: beyond it, it is a real layout change and must fail the comparison even when the common pixels are identical.
        const SIZE_DRIFT_MAX = 0.02;
        const sizeChanged = (result.size_drift || 0) > SIZE_DRIFT_MAX;

        // Two DISTINCT failure causes, said separately: pixels beyond the threshold, and/or dimensions that moved.
        const pixelFailed =
          result.diff_ratio > threshold ||
          (!explicitThreshold && result.diff_pixels > VISUAL_DEFAULT_MAX_PIXELS);
        const failReason =
          [pixelFailed ? "pixel_diff" : null, sizeChanged ? "size_mismatch" : null]
            .filter(Boolean)
            .join("+") || null;
        res.json({
          ok: true,
          name,
          passed: !pixelFailed && !sizeChanged,
          threshold,
          ...masked,
          ...(explicitThreshold ? {} : { max_diff_pixels: VISUAL_DEFAULT_MAX_PIXELS }),
          pixel_diff_failed: pixelFailed,
          size_mismatch: sizeChanged,
          fail_reason: failReason,
          diff_ratio: result.diff_ratio,
          diff_pixels: result.diff_pixels,
          diff_bbox: result.zones.bbox,
          diff_regions: result.zones.regions,
          diff_regions_total: result.zones.total,
          diff_regions_truncated: result.zones.total > result.zones.regions.length,
          compared: { w: result.w, h: result.h },
          dims: result.dims,
          ...(result.size_drift ? { size_drift: result.size_drift } : {}),
          ...(sizeChanged ? { size_changed: true, message: "The page changed its dimensions." } : {}),
          ...(result.diff_png
            ? { diff_url: keepImage(req.sessionId!, Buffer.from(result.diff_png.split(",")[1]!, "base64")) }
            : {}),
        });
      } catch (e) {
        res.status(500).json({ error: (e as Error).message });
      }
    },
  );

  // ======================== ELEMENT INFO ========================
  app.post("/element_info", getSession, autoSnapshot, async (req: Request<ElementBody>, res: Response) => {
    try {
      const { page } = req.session!;
      const { locator } = await resoudreRepli(page, req.body.selector);
      const info = await locator.evaluate((el: PageElement) => {
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        function toHex(rgb: string) {
          const m = rgb?.match(/[\d.]+/g);
          if (!m || m.length < 3) return null;
          const [r, g, b, a] = m.map(Number);
          if (a !== undefined && a < 0.05) return null;
          return "#" + [r, g, b].map((x) => Math.round(x!).toString(16).padStart(2, "0")).join("");
        }
        return {
          tag: el.tagName.toLowerCase(),
          id: el.id,
          classes: el.className?.toString() || "",
          text: el.textContent?.trim().substring(0, 300),
          // Value of a password field is never returned, neither by property nor by attribute.
          value: el.type === "password" ? undefined : el.value,
          href: el.href,
          src: el.src,
          visible: style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0",
          enabled: !el.disabled,
          checked: el.checked,
          readOnly: el.readOnly,
          contentEditable: el.contentEditable === "true",
          attributes: Object.fromEntries(
            Array.from(el.attributes)
              .filter((a) => !(el.type === "password" && a.name === "value"))
              .map((a) => [a.name, a.value.substring(0, 200)]),
          ),
          rect: {
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            w: Math.round(rect.width),
            h: Math.round(rect.height),
          },
          center: { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) },
          in_viewport: rect.top >= 0 && rect.top < window.innerHeight,
          childCount: el.children.length,
          computedStyle: {
            display: style.display,
            position: style.position,
            cursor: style.cursor,
            zIndex: style.zIndex,
            overflow: style.overflow,
            pointerEvents: style.pointerEvents,
          },
          colors: {
            text: toHex(style.color),
            bg: toHex(style.backgroundColor),
            border: toHex(style.borderColor),
          },
          options:
            el.tagName === "SELECT"
              ? Array.from(el.options!).map((o) => ({ value: o.value, label: o.text, selected: o.selected }))
              : undefined,
        };
      });
      res.json(info);
    } catch (e) {
      repondreErreur(res, e);
    }
  });

  // ======================== WAIT FOR ========================
  app.post("/wait_for", getSession, autoSnapshot, async (req: Request<WaitBody>, res: Response) => {
    try {
      const { page } = req.session!;
      const { selector, state = "visible", timeout = 15000 } = req.body;
      const allFrames: FrameLike[] = [page, ...getAllFrames(page)];
      let found = false;
      for (const frame of allFrames) {
        if (frame.isDetached?.()) continue;
        try {
          await frame.waitForSelector(selector, { state, timeout: Math.min(timeout, 5000) });
          found = true;
          break;
        } catch (e) {
          handleExpected("page.waitForSelector", e);
        }
      }
      if (!found) await page.waitForSelector(selector, { state, timeout });
      res.json({ status: "found" });
    } catch (e) {
      res.status(500).json({ error: (e as Error).message, status: "not_found" });
    }
  });

  // ======================== NETWORK LOG ========================
  // Documents + XHR/fetch, `by_host` over the whole filtered log, `total` before the cap, and under the cap the document / same-origin entries first (see summarizeNetwork).
  app.get(
    "/network",
    getSession,
    autoSnapshot,
    async (req: Request<unknown, NetworkQuery>, res: Response) => {
      try {
        const { networkLog, page } = req.session!;
        const { filter, last = 50, types } = req.query;
        const typeSet = types
          ? new Set(
              String(types)
                .split(",")
                .map((t) => t.trim())
                .filter(Boolean),
            )
          : null;
        const out = summarizeNetwork(networkLog, { last, filter: filter || "", types: typeSet });
        const pageUrl = bestEffort("page.url", () => page.url()) ?? "";
        res.json({ ...out, page_url: pageUrl });
      } catch (e) {
        res.status(500).json({ error: (e as Error).message });
      }
    },
  );

  // ======================== EXTRACT TABLE ========================
  // Table rows by page (`max_rows`, 50 by default, `offset`), cell text only except `styles` (colors), under the shared cap.
  app.post(
    "/extract_table",
    getSession,
    autoSnapshot,
    async (req: Request<TableBody>, res: Response): Promise<Response | void> => {
      try {
        const { page } = req.session!;
        const selector = req.body.selector || "table";
        const maxRows = Math.max(1, Math.min(parseInt(String(req.body.max_rows), 10) || 50, 500));
        const offset = Math.max(0, parseInt(String(req.body.offset), 10) || 0);
        const styles = req.body.styles === true;
        const data = await page.evaluate(
          ({ sel, offset, maxRows, styles }) => {
            function toHex(rgb: string) {
              const m = rgb?.match(/[\d.]+/g);
              if (!m || m.length < 3) return null;
              const [r, g, b, a] = m.map(Number);
              if (a !== undefined && a < 0.05) return null;
              return "#" + [r, g, b].map((x) => Math.round(x!).toString(16).padStart(2, "0")).join("");
            }
            const cellText = (c: HTMLElement) => (c.innerText || "").replace(/\s+/g, " ").trim();
            let table: HTMLElement | null;
            try {
              table = document.querySelector<HTMLElement>(sel);
            } catch (e) {
              if (!(e instanceof DOMException && e.name === "SyntaxError")) throw e;
              return { error: `Invalid selector "${sel}".` };
            }
            if (!table) return { error: `No element matches "${sel}".` };
            const tag = table.tagName.toLowerCase();

            if (tag === "table") {
              const headCells = Array.from(
                table.querySelectorAll<HTMLElement>("thead th, thead td, tr:first-child th"),
              );
              const headers = headCells.map(cellText);
              const allRows = Array.from(table.querySelectorAll("tbody tr, tr")).filter(
                (row, i) =>
                  !(i === 0 && headers.length > 0 && row.querySelector("th")) &&
                  row.querySelectorAll("td, th").length > 0,
              );
              const rows = allRows.slice(offset, offset + maxRows).map((row) => {
                const out: Record<string, unknown> = {};
                const actions: { column: string; text: string; tag: string; href?: string }[] = [];
                row.querySelectorAll<HTMLElement>("td, th").forEach((c, j) => {
                  const key = headers[j] || `col_${j}`;
                  if (styles) {
                    const cs = window.getComputedStyle(c);
                    out[key] = { text: cellText(c), bg: toHex(cs.backgroundColor), color: toHex(cs.color) };
                  } else out[key] = cellText(c);
                  for (const btn of c.querySelectorAll<PageElement>('button, a, [role="button"]'))
                    actions.push({
                      column: key,
                      text: btn.textContent!.trim().substring(0, 50),
                      tag: btn.tagName.toLowerCase(),
                      ...(btn.href ? { href: btn.href } : {}),
                    });
                });
                if (styles) out._row_bg = toHex(window.getComputedStyle(row).backgroundColor);
                if (actions.length) out._actions = actions;
                return out;
              });
              return {
                type: "html-table",
                headers,
                rows,
                total_rows: allRows.length,
                ...(styles
                  ? {
                      headers_with_colors: headCells.map((c) => {
                        const cs = window.getComputedStyle(c);
                        return { text: cellText(c), bg: toHex(cs.backgroundColor), color: toHex(cs.color) };
                      }),
                    }
                  : {}),
              };
            }

            // Pseudo-table (divs with role=grid, etc.)
            const roleRows = Array.from(
              table.querySelectorAll('[role="row"], [style*="display: table-row"], [class*="row"]'),
            )
              .map((row) =>
                Array.from(
                  row.querySelectorAll<HTMLElement>(
                    '[role="gridcell"], [role="columnheader"], [style*="display: table-cell"], [class*="cell"], [class*="col"]',
                  ),
                ).map(cellText),
              )
              .filter((cells) => cells.length > 0);
            if (roleRows.length > 0)
              return {
                type: "pseudo-table",
                rows: roleRows.slice(offset, offset + maxRows),
                total_rows: roleRows.length,
              };

            return { text: cellText(table).substring(0, 5000), type: "raw" };
          },
          { sel: selector, offset, maxRows, styles },
        );
        if (data.error)
          return res.status(404).json({
            error: data.error,
            code: "element_not_found",
            fix: 'List the tables with pw_page(action="inspect") (tables[].selector) and pass one as target=.',
          });
        if (!Array.isArray(data.rows)) return res.json(data);
        const { rows, ...header } = data;
        const b = bornerValeur(rows, PLAFOND_SORTIE - jsonLength(header) - 400);
        const rendered = b.value!.length;
        const nextOffset = offset + rendered < data.total_rows! ? offset + rendered : null;
        res.json({
          ...header,
          rows: b.value,
          offset,
          count: rendered,
          ...(nextOffset !== null
            ? {
                truncated: true,
                next_offset: nextOffset,
                omitted: `${data.total_rows! - offset - rendered} of ${data.total_rows} rows after this page`,
                hint: `${b.truncated ? `${INDICE_PLAFOND} ` : ""}Call again with offset=${nextOffset} for the next rows (max= rows per call, up to 500).`,
              }
            : {}),
        });
      } catch (e) {
        res.status(500).json({ error: (e as Error).message });
      }
    },
  );
  app.post(
    "/extract_text",
    getSession,
    autoSnapshot,
    async (req: Request<TextBody>, res: Response): Promise<Response | void> => {
      try {
        const { page } = req.session!;
        const {
          selector = "body",
          include_hidden = false,
          include_frames = false,
          pierce_shadow = true,
        } = req.body;
        const offset = Math.max(0, parseInt(String(req.body.offset), 10) || 0);
        const { locator } = await resoudreRepli(page, selector);
        const text = include_hidden
          ? await locator.evaluate((el) => el.textContent)
          : await locator.innerText();
        const clean = (t: string | null) => (t || "").replace(/\s+/g, " ").trim();
        // The OWN text of an (open) shadow root never appears in innerText: that of the hosts INSIDE the target (itself included) is added.
        let shadowText = "";
        if (pierce_shadow !== false) {
          shadowText = await locator
            .evaluate(
              (target) => {
                const parts: string[] = [];
                const textOf = (root: Node) => {
                  let out = "";
                  const it = document.createNodeIterator(root, NodeFilter.SHOW_TEXT, {
                    acceptNode: (n) => {
                      const p = n.parentElement;
                      return p && /^(STYLE|SCRIPT|TEMPLATE|NOSCRIPT)$/.test(p.tagName)
                        ? NodeFilter.FILTER_REJECT
                        : NodeFilter.FILTER_ACCEPT;
                    },
                  });
                  let n: Node | null;
                  while ((n = it.nextNode())) out += n.textContent + " ";
                  return out.replace(/\s+/g, " ").trim();
                };
                const visitHost = (host: Element, depth: number) => {
                  const sr = host.shadowRoot;
                  if (!sr) return;
                  const t = textOf(sr);
                  if (t) parts.push(`[shadow ${host.tagName.toLowerCase()}] ${t.substring(0, 2000)}`);
                  walk(sr, depth + 1);
                };
                const walk = (root: Element | ShadowRoot, depth: number) => {
                  if (depth > 4) return;
                  for (const host of root.querySelectorAll("*")) visitHost(host, depth);
                };
                visitHost(target, 0);
                walk(target, 0);
                return parts.join("\n");
              },
              undefined,
              { timeout: 3000 },
            )
            .catch(tolerated("page.evaluate", ""));
        }
        // The text of an <iframe> NEVER appears in its parent document's: on a framed app extract_text returned the shell only; opt-in so documents are not mixed by default.
        if (include_frames) {
          const parts = [clean(text)];
          const kids = getAllFrames(page).filter((f) => f !== page.mainFrame() && !f.isDetached());
          let read = 0;
          for (const f of kids) {
            try {
              const ft = await Promise.race([
                f.locator("body").innerText(),
                new Promise<null>((r) => setTimeout(() => r(null), 2500)),
              ]);
              if (ft && clean(ft)) {
                parts.push(`\n[iframe ${f.url()}]\n` + clean(ft));
                read++;
              }
            } catch (e) {
              handleExpected("page.frameText", e);
            }
          }
          if (shadowText) parts.push(shadowText);
          return res.json({
            ...textChunk(parts.join("\n"), offset),
            frames_read: read,
            frames_total: kids.length,
            ...(shadowText ? { shadow_text_included: true } : {}),
          });
        }
        res.json({
          ...textChunk(clean(text) + (shadowText ? "\n" + shadowText : ""), offset),
          ...(shadowText ? { shadow_text_included: true } : {}),
        });
      } catch (e) {
        repondreErreur(res, e);
      }
    },
  );
}

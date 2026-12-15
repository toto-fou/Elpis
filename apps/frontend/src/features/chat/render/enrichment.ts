// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/enrichment.ts — enrichment pass over Markdown bodies: deferred highlighting, charts, Mermaid, SVG, skin cards; idempotent (data-cb-done). */
import DOMPurify from "dompurify";

import { t } from "../../../platform/i18n.ts";
import { ensureVendor } from "../../../platform/vendor.ts";
import { reducedMotion } from "../../../utils/dom.ts";
import { skinCard } from "./skin-card.ts";
import { scheduleHighlighting } from "./highlighting.ts";
import { ElpisCharts } from "./charts.ts";
import type { RawOption } from "./chart-option.ts";
import { actOnWrapper, createCopyButton } from "./code-blocks.ts";
import { openDiagramZoom } from "./diagram-zoom.ts";
import { looksLikeSvg, sanitizeSvg } from "./svg.ts";
import type { PurifySvg } from "./svg.ts";
import { log } from "../../../platform/log";

interface Mermaid {
  initialize(config: Readonly<Record<string, unknown>>): void;
  render(id: string, source: string): Promise<{ svg: string }>;
}

interface EnrichmentGlobals {
  mermaid?: Mermaid;
  echarts?: unknown;
}

interface EnrichmentDeps {
  /** JSON body of a route (rejects if reading fails). */
  readJson: (url: string) => Promise<unknown>;
  currentChat: () => string;
}

/** Marker of bodies owned by a component: the legacy pass (wide scope) does not touch them. */
export const COMPONENT_ATTRIBUTE = "data-elpis-enrichi";
/** Area where a chart is not drawn (step text, agent panel): only the final reply draws one. */
export const NO_CHARTS_ATTRIBUTE = "data-sans-graphiques";

const CACHE_CHARTS_MAX = 100;
const chartCache = new Map<string, unknown>();
let mermaidCounter = 0;
let svgCounter = 0;
let deps: EnrichmentDeps = {
  readJson: (url) => fetch(url, { credentials: "same-origin" }).then((r) => r.json() as Promise<unknown>),
  currentChat: () => "",
};

function g(): EnrichmentGlobals {
  return window as unknown as EnrichmentGlobals;
}

/** Wires the authenticated HTTP client and the current chat (chart-ref); called by the legacy render setup. */
export function configureEnrichment(dep: Partial<EnrichmentDeps>): void {
  deps = { ...deps, ...dep };
}

function cleanSvg(raw: unknown): string | null {
  return sanitizeSvg(raw, DOMPurify as unknown as PurifySvg);
}

function darkSurface(): boolean {
  try {
    return document.body.classList.contains("elpis-dark-surface");
  } catch (err) {
    log.debug("[chat] theme probe failed", err);
    return false;
  }
}

function themeMermaid(): string {
  return darkSurface() ? "dark" : "default";
}

function initMermaid(m: Mermaid): void {
  m.initialize({
    startOnLoad: false,
    theme: themeMermaid(),
    securityLevel: "strict",
    flowchart: { useMaxWidth: true, htmlLabels: false },
    sequence: { useMaxWidth: true },
    gantt: { useMaxWidth: true },
  });
}

function keepChart(key: string, config: unknown): void {
  if (chartCache.has(key)) chartCache.delete(key);
  chartCache.set(key, config);
  while (chartCache.size > CACHE_CHARTS_MAX) {
    const oldest = chartCache.keys().next().value;
    if (oldest === undefined) break;
    chartCache.delete(oldest);
  }
}

/** Charts whose host has left the DOM (editing, virtual scroll, chat change). */
export function sweepCharts(): void {
  ElpisCharts.sweep();
}

export function clearCharts(): void {
  ElpisCharts.disposeAll();
}

function replace(oldEl: Element, newEl: Element): void {
  if (oldEl.parentNode) oldEl.parentNode.replaceChild(newEl, oldEl);
}

function errorMessage(e: unknown): string {
  if (e && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  return String(e as string);
}

function chartError(pre: Element, rawText: string, renderErr?: unknown): void {
  const wrapper = document.createElement("div");
  wrapper.className = "chart-render-error rounded-xl border border-amber-200 bg-amber-50 p-4 mb-4";
  const head = document.createElement("div");
  head.className = "flex items-start gap-2 mb-2";
  const icon = document.createElement("i");
  icon.className = "ph ph-warning-circle text-amber-600 text-base mt-0.5";
  head.appendChild(icon);
  const middle = document.createElement("div");
  middle.className = "flex-1";
  const titleEl = document.createElement("div");
  titleEl.className = "text-xs font-bold text-amber-800 uppercase tracking-wide";
  titleEl.textContent = t("chat:charts.not_rendered");
  middle.appendChild(titleEl);
  const reasonEl = document.createElement("div");
  reasonEl.className = "text-xs text-amber-700 mt-0.5";
  reasonEl.textContent = renderErr
    ? t("chat:charts.render_error", { message: errorMessage(renderErr) })
    : t("chat:charts.load_failed");
  middle.appendChild(reasonEl);
  head.appendChild(middle);
  const toggleBtn = document.createElement("button");
  toggleBtn.className =
    "toggle-raw text-[10px] text-amber-600 hover:text-amber-800 font-medium flex items-center gap-1";
  const btnIcon = document.createElement("i");
  btnIcon.className = "ph ph-code text-xs";
  toggleBtn.appendChild(btnIcon);
  toggleBtn.appendChild(document.createTextNode(" " + t("chat:charts.view_code")));
  head.appendChild(toggleBtn);
  wrapper.appendChild(head);
  const codeBlock = document.createElement("pre");
  codeBlock.className =
    "hidden text-[10px] font-mono text-slate-700 bg-white border border-amber-200 rounded-lg p-3 mt-2 max-h-48 overflow-auto whitespace-pre-wrap";
  codeBlock.textContent = rawText;
  wrapper.appendChild(codeBlock);
  toggleBtn.onclick = () => codeBlock.classList.toggle("hidden");
  replace(pre, wrapper);
}

function oldChartNotice(pre: Element): void {
  const box = document.createElement("div");
  box.className =
    "chart-render-error rounded-xl border border-dashed p-3 mb-4 text-xs " +
    (darkSurface() ? "border-slate-600 text-slate-400" : "border-slate-300 text-slate-500");
  const ic = document.createElement("i");
  ic.className = "ph ph-chart-bar mr-1";
  box.appendChild(ic);
  box.appendChild(document.createTextNode(t("chat:charts.legacy")));
  replace(pre, box);
}

function isEchartsOption(cfg: unknown): cfg is RawOption {
  if (!cfg || typeof cfg !== "object") return false;
  const e = (cfg as { _elpis?: unknown })._elpis;
  return !!e && typeof e === "object";
}

function mountChart(pre: Element, cfg: unknown): void {
  if (!pre.parentNode) return;
  if (!isEchartsOption(cfg)) {
    oldChartNotice(pre);
    return;
  }
  const option = cfg;
  const w = g();
  const go = (): void => {
    if (pre.parentNode) ElpisCharts.mount(pre, option);
  };
  if (w.echarts) {
    go();
    return;
  }
  ensureVendor("echarts").then(go, (e: unknown) => {
    chartError(pre, t("chat:charts.echarts_failed"), e);
  });
}

// Outside the final reply, the reference becomes a discreet mention; the chart is drawn in the reply.
function chartOrReference(target: Element, raw: string): void {
  if (!target.closest("[" + NO_CHARTS_ATTRIBUTE + "]")) return chartReferenceBlock(target, raw);
  const note = document.createElement("span");
  note.className = "text-[12px] italic text-slate-400";
  note.setAttribute("data-renvoi-graphique", raw.trim());
  note.textContent = t("chat:charts.in_answer");
  target.replaceWith(note);
}

// Outside the final reply, the skin wrapper becomes a discreet mention; the card is mounted in the reply.
function skinOrReference(pre: HTMLElement, rawText: string): void {
  if (!pre.closest("[" + NO_CHARTS_ATTRIBUTE + "]")) return skinCard(pre, rawText);
  const note = document.createElement("span");
  note.className = "text-[12px] italic text-slate-400";
  note.textContent = t("chat:render.skin_in_answer");
  pre.replaceWith(note);
}

function chartReferenceBlock(pre: Element, raw: string): void {
  const chartId = String(raw || "")
    .trim()
    .toLowerCase();
  if (!chartId) {
    chartError(pre, t("chat:charts.ref_empty"));
    return;
  }
  const cached = chartCache.get(chartId);
  if (cached) {
    mountChart(pre, cached);
    return;
  }
  const code = pre.querySelector("code");
  if (code) code.textContent = t("chat:charts.loading", { id: chartId });
  const cid = deps.currentChat();
  const url =
    "/api/charts/" + encodeURIComponent(chartId) + (cid ? "?chat_id=" + encodeURIComponent(cid) : "");
  deps
    .readJson(url)
    .then((data) => {
      const d = (data ?? {}) as { ok?: unknown; config?: unknown; detail?: unknown };
      if (d.ok && d.config) {
        keepChart(chartId, d.config);
        mountChart(pre, d.config);
      } else {
        const detail = typeof d.detail === "string" && d.detail ? d.detail : t("chat:charts.ref_not_found");
        chartError(pre, t("chat:charts.ref_error", { id: chartId, detail }));
      }
    })
    .catch((err: unknown) => chartError(pre, t("chat:charts.ref_load_failed", { id: chartId }), err));
}

const REF_TEXT = /!([0-9a-fA-F]{12})\b/;
const REF_CODE = /^\s*!([0-9a-fA-F]{12})\s*$/;

function chartRefHolder(): HTMLDivElement {
  const holder = document.createElement("div");
  holder.className = "chart-ref-holder";
  return holder;
}

/** `!id` references (12 hex) inline or in inline code: replaced by a chart. */
function inlineReferences(scope: ParentNode, bodies: readonly Element[]): void {
  scope.querySelectorAll(".markdown-body code").forEach((codeEl) => {
    if (codeEl.closest(".chart-ref-holder")) return;
    const mm = (codeEl.textContent || "").match(REF_CODE);
    if (!mm || !mm[1]) return;
    const pre = codeEl.parentNode as Element | null;
    const target =
      pre && pre.tagName === "PRE" && (pre.textContent || "").trim() === (codeEl.textContent || "").trim()
        ? pre
        : codeEl;
    if (!target.parentNode) return;
    const holder = chartRefHolder();
    target.parentNode.replaceChild(holder, target);
    chartOrReference(holder, mm[1]);
  });
  for (const body of bodies) {
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        let p = node.parentNode as Element | null;
        while (p && p !== body) {
          const tag = p.tagName;
          if (tag === "PRE" || tag === "CODE" || tag === "A") return NodeFilter.FILTER_REJECT;
          if (
            p.classList &&
            (p.classList.contains("chart-render") ||
              p.classList.contains("chart-render-error") ||
              p.classList.contains("chart-ref-holder"))
          )
            return NodeFilter.FILTER_REJECT;
          p = p.parentNode as Element | null;
        }
        return REF_TEXT.test(node.nodeValue || "") ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      },
    });
    const hits: Text[] = [];
    let n: Node | null;
    while ((n = walker.nextNode())) hits.push(n as Text);
    for (const textNode of hits) {
      let node: Text | null = textNode;
      let m: RegExpMatchArray | null;
      let guard = 256;
      while (node && (m = (node.nodeValue || "").match(REF_TEXT)) && guard-- > 0) {
        try {
          const after: Text = node.splitText(m.index ?? 0);
          const rest: Text = after.splitText(m[0].length);
          const holder = chartRefHolder();
          if (!after.parentNode) break;
          after.parentNode.replaceChild(holder, after);
          chartOrReference(holder, m[1] ?? "");
          node = rest;
        } catch {
          break;
        }
      }
    }
  }
}

function normalizeMermaidSvg(svgEl: SVGElement): void {
  let natW = 0;
  const vb = svgEl.getAttribute("viewBox");
  if (vb) {
    const p = vb.split(/[\s,]+/).map(parseFloat);
    if (p.length === 4 && (p[2] ?? 0) > 0) natW = p[2] ?? 0;
  }
  if (!natW) natW = parseFloat(svgEl.getAttribute("width") || "") || 0;
  svgEl.removeAttribute("width");
  svgEl.removeAttribute("height");
  svgEl.style.display = "block";
  svgEl.style.margin = "0 auto";
  svgEl.style.height = "auto";
  svgEl.style.width = "100%";
  if (natW > 0) svgEl.style.maxWidth = Math.round(Math.max(natW, 360)) + "px";
}

function attachZoom(target: Element, card: Element, safe: string): void {
  const svgEl = target.querySelector("svg");
  if (!svgEl) return;
  normalizeMermaidSvg(svgEl);
  svgEl.style.cursor = "zoom-in";
  svgEl.addEventListener("click", () => openDiagramZoom(safe, cleanSvg));
  const zoomBtn = card.querySelector<HTMLElement>('[data-act="zoom"]');
  if (zoomBtn) zoomBtn.onclick = () => openDiagramZoom(safe, cleanSvg);
}

function fallbackCodeBlock(pre: HTMLElement, rawText: string, label: string): void {
  const wrapper = document.createElement("div");
  wrapper.className = "code-wrapper relative group mb-4";
  const header = document.createElement("div");
  header.className = "code-header flex justify-between items-center px-3 py-1.5";
  const hdrSpan = document.createElement("span");
  hdrSpan.className = "text-xs font-bold text-gray-400 font-mono";
  hdrSpan.textContent = label;
  header.appendChild(hdrSpan);
  const btn = createCopyButton(rawText);
  pre.parentNode?.insertBefore(wrapper, pre);
  const copyHolder = document.createElement("div");
  copyHolder.className = "copy-sticky";
  const actions = document.createElement("div");
  actions.className = "code-actions";
  actions.appendChild(btn);
  copyHolder.appendChild(actions);
  wrapper.appendChild(copyHolder);
  wrapper.appendChild(header);
  wrapper.appendChild(pre);
}

function mermaidBlock(pre: HTMLElement, rawText: string): void {
  const w = g();
  const m = w.mermaid;
  if (!m) {
    if (pre.dataset.mermaidPending === "1") return;
    pre.dataset.mermaidPending = "1";
    ensureVendor("mermaid").then(
      () => {
        delete pre.dataset.mermaidPending;
        if (pre.isConnected) mermaidBlock(pre, rawText);
      },
      () => {
        delete pre.dataset.mermaidPending;
        if (pre.isConnected) fallbackCodeBlock(pre, rawText, "MERMAID");
      },
    );
    return;
  }
  const wrapper = document.createElement("div");
  wrapper.className =
    "mermaid-render rounded-xl border p-4 mb-4 shadow-sm " +
    (darkSurface() ? "border-slate-700 bg-slate-800" : "border-slate-200 bg-white");
  const hdr = document.createElement("div");
  hdr.className = "flex items-center justify-between mb-3";
  hdr.innerHTML =
    '<span class="text-xs font-bold text-slate-500 uppercase tracking-wide flex items-center gap-1.5"><i class="ph ph-graph text-indigo-500"></i> ' +
    t("chat:render.diagram") +
    "</span>" +
    '<div class="flex items-center gap-2">' +
    '<button data-act="zoom" class="text-[10px] text-slate-400 hover:text-indigo-600 flex items-center gap-1 transition-colors" title="' +
    t("chat:render.enlarge") +
    '"><i class="ph ph-arrows-out text-xs"></i> ' +
    t("chat:render.enlarge") +
    "</button>" +
    '<button data-act="code" class="text-[10px] text-slate-400 hover:text-slate-600 flex items-center gap-1 transition-colors" title="' +
    t("chat:charts.view_code") +
    '"><i class="ph ph-code text-xs"></i></button>' +
    "</div>";
  wrapper.appendChild(hdr);
  const codeBlock = document.createElement("pre");
  codeBlock.className =
    "hidden text-[10px] font-mono text-slate-600 bg-slate-50 rounded-lg p-3 mb-3 max-h-40 overflow-auto whitespace-pre-wrap";
  codeBlock.textContent = rawText;
  codeBlock.setAttribute("data-mermaid-src", "1");
  wrapper.appendChild(codeBlock);
  const btnCode = hdr.querySelector<HTMLElement>('[data-act="code"]');
  if (btnCode) btnCode.onclick = () => codeBlock.classList.toggle("hidden");
  const renderDiv = document.createElement("div");
  renderDiv.className = "flex justify-center overflow-auto custom-scrollbar";
  renderDiv.style.maxHeight = "70vh";
  renderDiv.setAttribute("data-mermaid-target", "1");
  wrapper.appendChild(renderDiv);
  replace(pre, wrapper);
  const mid = "mermaid_" + ++mermaidCounter;
  const error = (msg: string): void => {
    renderDiv.textContent = "";
    const el = document.createElement("div");
    el.className = "text-red-500 text-xs p-2";
    el.textContent = t("chat:render.mermaid_error", { message: msg });
    renderDiv.appendChild(el);
  };
  try {
    initMermaid(m);
    m.render(mid, rawText.trim()).then(
      ({ svg }) => {
        const safe = cleanSvg(svg) || "";
        renderDiv.innerHTML = safe;
        attachZoom(renderDiv, hdr, safe);
      },
      (e: unknown) => error(e && typeof e === "object" && "message" in e ? errorMessage(e) : ""),
    );
  } catch (e) {
    error(e instanceof Error ? e.message : "");
  }
}

function svgBlock(pre: HTMLElement, rawText: string): void {
  const safeSvg = cleanSvg(rawText);
  if (!safeSvg) {
    fallbackCodeBlock(pre, rawText, t("chat:render.svg_invalid"));
    return;
  }
  const wrapper = document.createElement("div");
  wrapper.className = "svg-render rounded-xl border border-slate-200 bg-white mb-4 shadow-sm overflow-hidden";
  const hdr = document.createElement("div");
  hdr.className = "flex items-center justify-between px-4 py-2.5 border-b border-slate-100 bg-slate-50/50";
  hdr.innerHTML =
    '<span class="text-xs font-bold text-slate-500 uppercase tracking-wide flex items-center gap-1.5">' +
    '<i class="ph ph-paint-brush text-rose-500"></i> ' +
    t("chat:render.illustration") +
    "</span>";
  const copyBtn = document.createElement("button");
  copyBtn.className =
    "text-[10px] text-slate-400 hover:text-rose-600 flex items-center gap-1 transition-colors font-medium";
  const copyLabel = '<i class="ph ph-copy text-xs"></i> ' + t("common:actions.copy");
  copyBtn.innerHTML = copyLabel;
  copyBtn.title = t("chat:render.copy_svg");
  hdr.appendChild(copyBtn);
  wrapper.appendChild(hdr);
  const copy = (): void => {
    copyBtn.innerHTML = '<i class="ph ph-check text-xs text-green-500"></i> ' + t("chat:render.copied");
    setTimeout(() => {
      copyBtn.innerHTML = copyLabel;
    }, 1500);
  };
  copyBtn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(safeSvg);
      copy();
    } catch (err) {
      try {
        const ta = document.createElement("textarea");
        ta.value = safeSvg;
        ta.style.cssText = "position:fixed;left:-9999px;top:0;";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
        copy();
      } catch (err2) {
        log.warn("[chat] diagram copy failed", err, err2);
        copyBtn.innerHTML = '<i class="ph ph-warning text-xs"></i> ' + t("chat:render.copy_failed");
        setTimeout(() => {
          copyBtn.innerHTML = copyLabel;
        }, 1500);
      }
    }
  };
  const renderDiv = document.createElement("div");
  renderDiv.className = "svg-canvas flex justify-center items-center p-4 overflow-auto";
  renderDiv.style.maxHeight = "600px";
  renderDiv.innerHTML = safeSvg;
  const svgEl = renderDiv.querySelector("svg");
  if (svgEl) {
    svgEl.style.maxWidth = "100%";
    svgEl.style.height = "auto";
    svgEl.setAttribute("data-svg-id", "chat_svg_" + ++svgCounter);
  }
  wrapper.appendChild(renderDiv);
  replace(pre, wrapper);
}

function enrichPre(pre: HTMLElement): void {
  if (pre.hasAttribute("data-cb-done")) return;
  const parent = pre.parentNode as Element | null;
  if (!parent || parent.classList?.contains("code-wrapper")) return;
  pre.setAttribute("data-cb-done", "1");
  const code = pre.querySelector("code");
  const langClass = code ? Array.from(code.classList).find((c) => c.startsWith("language-")) : "";
  const lang = langClass ? langClass.replace("language-", "").toLowerCase() : "";
  const rawText = (code ? code.textContent : pre.textContent) || "";
  if (lang === "chart-ref") return chartOrReference(pre, rawText);
  if (lang === "elpis-skin") return skinOrReference(pre, rawText);
  if (lang === "mermaid") return mermaidBlock(pre, rawText);
  if (lang === "svg") return svgBlock(pre, rawText);
  if ((lang === "" || lang === "xml" || lang === "html" || lang === "plaintext") && looksLikeSvg(rawText))
    return svgBlock(pre, rawText);
}

function outsideComponent(el: Element, scope: Element | Document, exclude: boolean): boolean {
  if (!exclude) return true;
  const owner = el.closest("[" + COMPONENT_ATTRIBUTE + "]");
  return !owner || (scope instanceof Element && owner === scope);
}

/** Enriches the `pre` blocks of the Markdown bodies in `scope`; `excludeComponents` skips the bodies owned by a component. */
export function enrichBlocks(scope: Element | Document, excludeComponents = false): void {
  sweepCharts();
  const bodies: Element[] = [];
  if (scope instanceof Element && scope.matches(".markdown-body")) bodies.push(scope);
  scope.querySelectorAll(".markdown-body").forEach((b) => bodies.push(b));
  const kept = bodies.filter((b) => outsideComponent(b, scope, excludeComponents));
  for (const body of kept) {
    if (body.querySelector("pre:not([data-cb-done])"))
      body.querySelectorAll(".svg-render").forEach((el) => el.remove());
  }
  scope.querySelectorAll<HTMLElement>(".markdown-body pre").forEach((pre) => {
    if (outsideComponent(pre, scope, excludeComponents)) enrichPre(pre);
  });
  const scopeBlocks = excludeComponents ? kept : bodies;
  if (excludeComponents) for (const b of kept) inlineReferences(b, [b]);
  else inlineReferences(scope, scopeBlocks);
  scheduleHighlighting(scope);
}

/** Enriches a block already in place in a Markdown body (wrapper of a frozen block): special `pre` blocks, inline `!id` references, highlighting; the body is not touched. */
export function enrichBlock(block: Element): void {
  block.querySelectorAll<HTMLElement>("pre").forEach((pre) => enrichPre(pre));
  inlineReferences(block, [block]);
  scheduleHighlighting(block);
}

const pending = new Set<() => void>();
let scheduledWait = false;

function clearPending(): void {
  scheduledWait = false;
  const tasks = [...pending];
  pending.clear();
  for (const t of tasks) t();
}

/** Enrichment of a body just mounted: batched and deferred after the first display (loading a long chat). */
export function scheduleEnrichment(task: () => void): void {
  pending.add(task);
  if (scheduledWait) return;
  scheduledWait = true;
  if (typeof window.requestIdleCallback === "function")
    window.requestIdleCallback(clearPending, { timeout: 200 });
  else setTimeout(clearPending, 50);
}

export function cancelEnrichment(task: () => void): void {
  pending.delete(task);
}

/** Re-themes visuals already rendered (dark mode, skin): Mermaid cards, ECharts charts, re-rendered diagrams. */
export function rethemeVisuals(): void {
  try {
    const dark = darkSurface();
    document.querySelectorAll(".mermaid-render").forEach((el) => {
      el.classList.toggle("bg-white", !dark);
      el.classList.toggle("border-slate-200", !dark);
      el.classList.toggle("bg-slate-800", dark);
      el.classList.toggle("border-slate-700", dark);
    });
    ElpisCharts.rethemeAll();
    const m = g().mermaid;
    if (!m) return;
    initMermaid(m);
    document.querySelectorAll(".mermaid-render").forEach((wrap) => {
      const srcEl = wrap.querySelector("[data-mermaid-src]");
      const target = wrap.querySelector("[data-mermaid-target]");
      if (!srcEl || !target || !target.querySelector("svg")) return;
      const src = (srcEl.textContent || "").trim();
      if (!src) return;
      m.render("mermaid_" + ++mermaidCounter, src).then(
        ({ svg }) => {
          const safe = cleanSvg(svg) || "";
          if (!safe) return;
          target.innerHTML = safe;
          attachZoom(target, wrap, safe);
        },
        (err: unknown) => log.debug("[chat] diagram re-render failed, previous theme kept", err),
      );
    });
  } catch (err) {
    log.debug("[chat] theme refresh skipped", err);
  }
}

interface MarkdownClickActions {
  openInEditor?: (path: string, line?: number | null, column?: number | null) => void;
  parsePath?: (text: string) => { path: string; line?: number | null; col?: number | null } | null;
}

/** Click in a Markdown body: action of a code block (Copy, Preview), `file:line` path to the editor (the written one, `data-chemin`, when displayed without `/work`), `/work/…` link to the editor without following the URL, internal anchor to its heading. */
export function markdownClick(event: Event, actions: MarkdownClickActions): void {
  if (actOnWrapper(event)) return;
  const target = event.target as Element | null;
  if (!target || typeof target.closest !== "function") return;
  const pathCode = target.closest("code.elpis-path-link");
  if (pathCode && !pathCode.closest("pre") && actions.openInEditor && actions.parsePath) {
    const parsed = actions.parsePath(pathCode.getAttribute("data-chemin") ?? (pathCode.textContent || ""));
    if (parsed) {
      event.preventDefault();
      if (parsed.path) actions.openInEditor(parsed.path, parsed.line, parsed.col);
      return;
    }
  }
  const link = target.closest("a");
  if (!link) return;
  const href = link.getAttribute("href");
  const path = href && (href === "/work" || href.startsWith("/work/")) ? actions.parsePath?.(href) : null;
  if (path && actions.openInEditor) {
    event.preventDefault();
    if (path.path) actions.openInEditor(path.path, path.line, path.col);
    return;
  }
  if (!href || !href.startsWith("#") || href.length < 2) return;
  event.preventDefault();
  const el = anchorTarget(href, target.closest(".markdown-body") || document);
  if (el) el.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
}

/** Target of an internal `#id` anchor: the element with id `id`, else the first heading of `container` whose text gives `id`. */
function anchorTarget(href: string, container: ParentNode): Element | null {
  let id = href.substring(1);
  try {
    id = decodeURIComponent(id);
  } catch (err) {
    log.debug("[chat] anchor not decodable", err);
  }
  const el = document.getElementById(id);
  if (el) return el;
  for (const h of container.querySelectorAll("h1,h2,h3,h4,h5,h6")) {
    const hId = (h.textContent || "")
      .trim()
      .toLowerCase()
      .replace(/[^\wÀ-￿\s-]/g, "")
      .replace(/\s+/g, "-");
    if (hId === id || hId.includes(id.replace(/[^a-z0-9-]/g, ""))) return h;
  }
  return null;
}

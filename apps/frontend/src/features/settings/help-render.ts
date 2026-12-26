// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/help-render.ts — help window guide: split into sections by heading, only the displayed section rendered, links to a clip (`media/help/<language>/*.webm`) placed as players loaded when the screen approaches. */
import * as marked from "marked";

import { t } from "../../platform/i18n";
import { reducedMotion } from "../../platform/motion";
import { escapeHtml } from "../../utils/pure-utils";
import { enrichBlock } from "../chat/render/enrichment";
import { wrapCodeBlocks } from "../chat/render/code-blocks";
import { markdownEngine, purifier } from "../chat/render/instance";
import { log } from "../../platform/log";

const KEY_MARKER = /^<!--\s*help:\s*([a-z0-9-]+)\s*-->\s*$/;
/** Link to a guide clip: only the language and the file name count, the folder is fixed on the server. */
const CLIP = /(?:^|\/)media\/help\/([A-Za-z-]{2,12}\/[a-z0-9-]{1,64}\.webm)$/;
const ROUTE_CLIPS = "/api/help/media/";
/** A clip closer than this distance to the screen is loaded. */
const APPROACH_MARGIN = "300px 0px";
/** Share of a clip (or of the screen, for a clip taller than it) to be seen for it to play. */
const VISIBLE_SHARE = 0.6;
const SECTIONS_KEPT = 12;

export interface HelpSection {
  /** Anchor of the heading, the one of the guide's `#…` links. */
  id: string;
  /** Context-opening key (`<!-- help: key -->` under the heading), empty otherwise. */
  key: string;
  title: string;
  /** Top-level heading that tops the section, empty before the first. */
  group: string;
  md: string;
  /** Anchors of the section's sub-headings, in text order. */
  anchors: string[];
  /** Heading and text without accents or case, for the search. */
  search: string;
}

interface MdToken {
  type: string;
  raw: string;
  depth?: number;
  text?: string;
}

/** Text of a Markdown heading without its inline markup. */
function headingText(raw: string): string {
  return raw
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*]/g, "")
    .trim();
}

/** Anchor of a heading, as in a published Markdown: lower case, punctuation removed, each space a dash. */
export function headingAnchor(title: string): string {
  return headingText(title)
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");
}

/** Text folded for the search: without accents or case. */
export function foldText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

// Free anchor for this heading: a heading already seen gets a suffix, in document order.
function freeAnchor(title: string, seen: Map<string, number>): string {
  const base = headingAnchor(title);
  let anchor = base;
  while (seen.has(anchor)) {
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    anchor = `${base}-${n}`;
  }
  seen.set(anchor, 0);
  return anchor;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const RAW_BLOCK = /^ {0,3}<(pre|script|style|textarea)\b/i;

// Guide chunks, cut before a level 1 or 2 heading that follows a blank line, outside a code block, comment or raw HTML block: the engine reads them one by one without the result changing.
function chunks(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  let fence = "";
  let closing = "";
  let blank = true;
  for (let i = 0; i < text.length;) {
    const nl = text.indexOf("\n", i);
    const end = nl === -1 ? text.length : nl + 1;
    const line = text.slice(i, end);
    if (fence) {
      const f = FENCE.exec(line)?.[1];
      if (
        f &&
        f[0] === fence[0] &&
        f.length >= fence.length &&
        !line.slice(line.indexOf(f) + f.length).trim()
      )
        fence = "";
    } else if (closing) {
      if (line.toLowerCase().includes(closing)) closing = "";
    } else {
      if (blank && i > start && /^#{1,2}[ \t]/.test(line)) {
        out.push(text.slice(start, i));
        start = i;
      }
      fence = FENCE.exec(line)?.[1] ?? "";
      const raw = RAW_BLOCK.exec(line)?.[1]?.toLowerCase();
      const expected = raw ? `</${raw}>` : /^ {0,3}<!--/.test(line) ? "-->" : "";
      if (expected && !line.toLowerCase().includes(expected)) closing = expected;
    }
    blank = !line.trim();
    i = end;
  }
  out.push(text.slice(start));
  return out;
}

// End of section without blank lines or rule separators.
function trimRules(md: string): string {
  let end = md.length;
  while (end > 0) {
    const start = md.lastIndexOf("\n", end - 1) + 1;
    const line = md.slice(start, end).trim();
    if (line && !/^(?:-{3,}|\*{3,}|_{3,})$/.test(line)) break;
    end = Math.max(0, start - 1);
  }
  return md.slice(0, end).trimEnd();
}

// Link definition rewritten for all sections: address in angle brackets, title in quotes, backslashes and delimiters escaped.
function linkDefinition(name: string, address: string, title?: string | null): string {
  const target = address.replace(/[\\<>]/g, "\\$&");
  const caption = title ? ` "${title.replace(/[\\"]/g, "\\$&")}"` : "";
  return `[${name}]: <${target}>${caption}\n`;
}

interface GuideReader {
  /** Reads the guide for `budget` milliseconds at most; true when everything is read. */
  advance(budget: number): boolean;
  /** Sections read, to be requested once reading is finished. */
  sections(): HelpSection[];
}

/** Reads the guide into sections, in slices: one section per level 2 heading (the document title is dropped, a level 1 heading names the group of the sections that follow it); link definitions apply to all. */
export function readGuide(text: string): GuideReader {
  const rest = text.trim() ? chunks(text.replace(/\r\n|\r/g, "\n")) : [];
  const sections: HelpSection[] = [];
  const seen = new Map<string, number>();
  let definitions = "";
  let group = "";
  let titled = false;
  let current: HelpSection | null = null;
  let index = 0;
  const openSection = (title: string, id: string): HelpSection => {
    const section = { id, key: "", title, group, md: "", anchors: [], search: "" };
    sections.push(section);
    return section;
  };
  // Block tokens only, link definitions kept apart in `definitions`: the inline text of a section is read only when displayed.
  const readChunk = (chunk: string): void => {
    const lexer = new marked.Lexer();
    const tokens = lexer.blockTokens(chunk) as MdToken[];
    for (const [name, l] of Object.entries(lexer.tokens.links))
      definitions += linkDefinition(name, l.href, l.title);
    for (const j of tokens) {
      if (j.type === "def") continue;
      if (j.type === "heading" && (j.depth === 1 || j.depth === 2)) {
        const title = headingText(j.text ?? "");
        const id = freeAnchor(title, seen);
        if (j.depth === 1) {
          if (titled) group = title;
          titled = true;
          current = null;
        } else {
          current = openSection(title, id);
          current.md = j.raw;
        }
        continue;
      }
      if (!current) {
        if (j.type === "space" || j.type === "hr") continue;
        current = openSection(group || t("settings:help.overview"), `_${sections.length}`);
        current.md = `## ${current.title}\n\n`;
      }
      const key = j.type === "html" ? KEY_MARKER.exec(j.raw)?.[1] : undefined;
      if (key) {
        current.key ||= key;
        continue;
      }
      if (j.type === "heading") current.anchors.push(freeAnchor(j.text ?? "", seen));
      current.md += j.raw;
    }
  };
  return {
    advance(budget) {
      if (index < rest.length) markdownEngine();
      const start = performance.now();
      while (index < rest.length) {
        readChunk(rest[index++]!);
        if (performance.now() - start >= budget) break;
      }
      if (index < rest.length) return false;
      if (index === rest.length) {
        index++;
        for (const s of sections) {
          s.md = trimRules(s.md);
          s.search = foldText(s.md);
          if (definitions) s.md += "\n\n" + definitions;
        }
      }
      return true;
    },
    sections: () => sections,
  };
}

/** Guide sections, read in one go. */
export function splitGuide(text: string): HelpSection[] {
  const reader = readGuide(text);
  reader.advance(Infinity);
  return reader.sections();
}

/** Section targeted by a context key, else by an anchor (section heading or sub-heading). */
export function findSection(sections: readonly HelpSection[], target: string): HelpSection | undefined {
  if (!target) return undefined;
  const anchor = target.replace(/^#/, "");
  return (
    sections.find((s) => s.key === target) ??
    sections.find((s) => s.id === anchor) ??
    sections.find((s) => s.anchors.includes(anchor))
  );
}

/** Heading of the section placed in `body`: its heading, or the sub-heading with anchor `anchor`. */
export function targetHeading(body: Element, section: HelpSection, anchor: string): Element | null {
  const index = section.anchors.indexOf(anchor);
  if (index < 0) return body.querySelector(":scope > h2");
  return body.querySelectorAll(":scope > h3, :scope > h4, :scope > h5, :scope > h6")[index] ?? null;
}

const rendered = new Map<string, string>();

// Same `marked` as the chat, configured to sanitize all output; outside the message cache, which the guide would empty.
function renderSection(md: string): string {
  let html = rendered.get(md);
  if (html !== undefined) return html;
  markdownEngine();
  try {
    html = purifier()(marked.parser(marked.lexer(md)), wrapCodeBlocks);
  } catch {
    html = escapeHtml(md);
  }
  rendered.set(md, html);
  if (rendered.size > SECTIONS_KEPT) rendered.delete(rendered.keys().next().value as string);
  return html;
}

// Clip player: a play/pause button around a silent looping video, caption below; the address is set only as the screen approaches.
function clipPlayer(name: string, caption: string): HTMLElement {
  const figure = document.createElement("figure");
  figure.className = "aide-clip";
  figure.dataset["etat"] = "pause";
  const frame = document.createElement("button");
  frame.type = "button";
  frame.className = "aide-clip-cadre";
  frame.setAttribute("aria-label", t("settings:help.clip_play", { caption }));
  frame.setAttribute("aria-pressed", "false");
  const video = document.createElement("video");
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = "none";
  video.tabIndex = -1;
  video.dataset["src"] = ROUTE_CLIPS + name;
  const marker = document.createElement("span");
  marker.className = "aide-clip-repere";
  marker.setAttribute("aria-hidden", "true");
  marker.innerHTML = '<i class="ph ph-play"></i>';
  frame.append(video, marker);
  const text = document.createElement("figcaption");
  text.textContent = caption;
  figure.append(frame, text);
  return figure;
}

// A clip plays when its largest share is on screen: 60% of itself, or of the screen if it is taller than it.
function enoughVisible(e: IntersectionObserverEntry): boolean {
  if (!e.isIntersecting) return false;
  if (e.intersectionRatio >= VISIBLE_SHARE) return true;
  const viewport = e.rootBounds?.height ?? 0;
  return viewport > 0 && e.intersectionRect.height >= VISIBLE_SHARE * viewport;
}

// Replaces each paragraph made of a single link to a clip with its player (removed if the clip is missing or not playable by this browser); returns the stop of the observation.
function attachClips(body: HTMLElement, scroller: HTMLElement): () => void {
  const figures: HTMLElement[] = [];
  for (const a of Array.from(body.querySelectorAll<HTMLAnchorElement>("p > a[href$='.webm']"))) {
    const p = a.parentElement;
    const name = CLIP.exec(a.getAttribute("href") ?? "")?.[1];
    if (!p || !name || (p.textContent ?? "").trim() !== (a.textContent ?? "").trim()) continue;
    const figure = clipPlayer(name, (a.textContent ?? "").trim());
    p.replaceWith(figure);
    figures.push(figure);
  }
  if (!figures.length) return () => {};
  const video = (f: Element): HTMLVideoElement => f.querySelector("video")!;
  const loadClip = (f: HTMLElement): void => {
    const v = video(f);
    if (v.getAttribute("src") || !v.dataset["src"]) return;
    v.preload = "auto";
    v.src = v.dataset["src"];
  };
  // The address is set before playback: setting it afterwards would cancel the requested playback.
  const playClip = (f: HTMLElement): void => {
    loadClip(f);
    void video(f)
      .play()
      .catch((err: unknown) => {
        log.debug("[settings] help clip not played", err);
      });
  };
  for (const f of figures) {
    const v = video(f);
    const button = f.querySelector("button")!;
    // The state follows the video itself: a pause decided by the browser (hidden tab) shows too.
    const track = (): void => {
      f.dataset["etat"] = v.paused ? "pause" : "lecture";
      button.setAttribute("aria-pressed", v.paused ? "false" : "true");
    };
    v.addEventListener("play", track);
    v.addEventListener("pause", track);
    v.addEventListener("error", () => f.remove());
    button.addEventListener("click", () => {
      if (v.paused) {
        delete f.dataset["arret"];
        playClip(f);
      } else {
        f.dataset["arret"] = "1";
        v.pause();
      }
    });
  }
  const release = (): void => {
    for (const f of figures) {
      const v = video(f);
      v.pause();
      v.removeAttribute("src");
      v.load();
    }
  };
  if (typeof IntersectionObserver === "undefined") {
    for (const f of figures) loadClip(f);
    return release;
  }
  const near = new IntersectionObserver(
    (entries) => {
      for (const e of entries) if (e.isIntersecting) loadClip(e.target as HTMLElement);
    },
    { root: scroller, rootMargin: APPROACH_MARGIN },
  );
  const visible = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const f = e.target as HTMLElement;
        if (!enoughVisible(e)) video(f).pause();
        else if (!reducedMotion() && !f.dataset["arret"]) playClip(f);
      }
    },
    { root: scroller, threshold: [0, VISIBLE_SHARE] },
  );
  for (const f of figures) {
    near.observe(f);
    visible.observe(f);
  }
  return () => {
    near.disconnect();
    visible.disconnect();
    release();
  };
}

/** Runs `f` in the next task. */
export function nextTask(f: () => void): void {
  setTimeout(f, 0);
}

/** Runs `f` in a separate task, after the next paint of the page: heavy work does not delay what has just been displayed. */
export function afterPaint(f: () => void): void {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => setTimeout(f, 0));
  else setTimeout(f, 0);
}

export interface MountedSection {
  detach(): void;
}

/** Places a section in `body` (content of `scroller`): sanitized Markdown, coloured code, clips as players. */
export function mountSection(body: HTMLElement, scroller: HTMLElement, md: string): MountedSection {
  body.innerHTML = renderSection(md);
  enrichBlock(body);
  return { detach: attachClips(body, scroller) };
}

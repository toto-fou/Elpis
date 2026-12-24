// SPDX-License-Identifier: MIT
/** packages/bureau/src/detection.ts — annotation of a capture by a dedicated detector (OmniParser, Florence-2, GroundingDINO…) or a multimodal LLM; boxes in native pixels. */
import { statSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { estDict } from "@elpis/common";
import {
  arrondiEntierPy,
  arrondiPy,
  BLANC_PY,
  ErreurPython,
  exigerDict,
  floatPy,
  FlottantPy,
  intPy,
  iterPy,
  lire,
  lowerPy,
  maxPy,
  minPy,
  ouPy as ou,
  poserCle,
  prefixePy,
  pyJsonLoads,
  reprPy,
  rstripPy,
  stripPy,
  strPy,
  veritePy,
} from "@elpis/common/legacy";
import type { Dict } from "@elpis/common";
import { config, promptFolders, promptSource } from "@elpis/config";
import { journal } from "@elpis/http";

import { imagesBureau } from "./ports";
import {
  corpsJsonRequests,
  ErreurRequests,
  jsonReponse,
  multipartRequests,
  posterUndici,
  texteReponse,
  validerEntetes,
  validerUrl,
  verifierSchema,
} from "./requetes";
import type { FichierRequests, Poster, ReponsePost } from "./requetes";

const log = journal("detect");

const widthEnv = process.env["APP_DETECT_MAX_WIDTH"] ?? "1920";
/** Largest width sent to the detector (above it, the capture is reduced). */
export const DETECT_MAX_WIDTH = Math.max(320, veritePy(widthEnv) ? intPy(widthEnv) : 1920);

const OMNIPARSER: Dict = {
  items: ["parsed_content_list", "elements", "items", "data", "result"],
  box: ["bbox", "box", "bounding_box", "coordinates"],
  label: ["content", "label", "text", "type", "name"],
  score: ["score", "confidence", "prob", "probability"],
  arrays: { box: ["bboxes", "boxes"], label: ["labels", "contents"], score: ["scores", "logits"] },
  box_format: "xyxy",
  coords: "auto",
};
const FLORENCE: Dict = {
  items: ["detections", "items", "data"],
  box: ["bbox", "box"],
  label: ["label", "text", "content"],
  score: ["score", "confidence"],
  arrays: { box: ["bboxes", "boxes"], label: ["labels"], score: ["scores"] },
  box_format: "xyxy",
  coords: "pixel",
};
const GROUNDING_DINO: Dict = {
  items: ["detections", "predictions", "objects", "data"],
  box: ["box", "bbox", "xyxy"],
  label: ["label", "phrase", "text", "name"],
  score: ["score", "confidence", "logit"],
  arrays: { box: ["boxes", "bboxes"], label: ["labels", "phrases"], score: ["scores", "logits"] },
  box_format: "xyxy",
  coords: "auto",
};
const LOCATE_ANYTHING: Dict = {
  items: ["detections", "objects", "results", "boxes", "data"],
  box: ["bbox", "box", "rect", "xyxy"],
  label: ["label", "name", "class", "category", "text"],
  score: ["score", "confidence", "prob"],
  arrays: {
    box: ["boxes", "bboxes"],
    label: ["labels", "classes", "names"],
    score: ["scores", "confidences"],
  },
  box_format: "xyxy",
  coords: "auto",
};

/** Presets per format (console aliases included): keys where elements, boxes, labels and scores are looked up. */
export const PRESETS: Readonly<Record<string, Dict>> = {
  omniparser: OMNIPARSER,
  florence: FLORENCE,
  "grounding-dino": GROUNDING_DINO,
  "nvidia-locate-anything": LOCATE_ANYTHING,
  nvidia: LOCATE_ANYTHING,
  "locate-anything": LOCATE_ANYTHING,
  "florence-2": FLORENCE,
  groundingdino: GROUNDING_DINO,
};

/** Formats served by a multimodal LLM (`/v1/chat/completions`) rather than by a detector. */
export const LLM_FORMATS: ReadonlySet<string> = new Set(["llm-chat", "llm", "openai-chat", "vlm"]);

export const LLM_BASE_PROMPT =
  "You are a UI grounding engine. Detect every distinct INTERACTIVE element " +
  "visible in this screenshot — buttons, icons, text fields, checkboxes, menu " +
  "items, list rows, taskbar items, and the clock. Give each one its OWN box " +
  "and its real visible label; include small and unlabeled icons. Do NOT return " +
  "whole regions or containers (no single box for a desktop area, a window, or " +
  "the taskbar) — box the individual widgets inside them. Never invent a regular " +
  "grid and never repeat the same element. Return ONLY a JSON array (no prose, " +
  "no markdown fence) where each item is " +
  '{"label": "<short name>", "box": [x1, y1, x2, y2]} ' +
  "with INTEGER PIXEL coordinates relative to this exact image (origin at the " +
  "top-left, x to the right, y downward, x1<x2, y1<y2). Use each element's real " +
  "visible text as its label, in whatever language it appears on screen.";
export const LLM_EDGE_PROMPT =
  "You are a UI grounding engine. In this desktop screenshot, list ONLY the " +
  "individual items inside the bar along the BOTTOM edge of the screen: the " +
  "launcher/Start button, EVERY application icon (including small unlabeled " +
  "colored squares), each notification-area (system tray) icon, and the clock. " +
  "Do NOT return the bar itself. Return ONLY a JSON array of " +
  '{"label": "<short name>", "box": [x1, y1, x2, y2]} ' +
  "with INTEGER PIXEL coordinates relative to this exact image (origin at the " +
  "top-left).";
export const LLM_QUERY_PROMPT =
  "You are a UI grounding engine. Find and box every element that matches this " +
  "request: {query}. Box ONLY elements that are ACTUALLY VISIBLE in the image; " +
  "never invent a regular grid and never repeat the same element. Use each " +
  "element's real visible label. Return ONLY a JSON array (no prose, no markdown " +
  "fence) where each item is " +
  '{"label": "<short name>", "box": [x1, y1, x2, y2]} ' +
  "with INTEGER PIXEL coordinates relative to this exact image (origin at the " +
  "top-left, x1<x2, y1<y2).";
export const LLM_READ_PROMPT =
  "Read and transcribe ALL the visible text in this image, exactly as shown, " +
  "preserving the reading order and line breaks. Do not translate, summarize, or " +
  "add any comment. If there is no readable text, reply exactly: (no text).";

/** Prompts editable in the console (`apps/core/systems/VISION_*.md`) and their embedded fallback. */
export const PROMPT_FILES: Readonly<Record<string, string>> = {
  VISION_DETECT: LLM_BASE_PROMPT,
  VISION_DETECT_EDGE: LLM_EDGE_PROMPT,
  VISION_DETECT_QUERY: LLM_QUERY_PROMPT,
  VISION_READ: LLM_READ_PROMPT,
};

const promptCache = new Map<string, [number, string]>();

/** `apps/core/systems/<category>.md` reread when its date changes; empty, missing or unreadable: embedded fallback. */
export function promptText(category: string): string {
  const fallback = Object.hasOwn(PROMPT_FILES, category) ? (PROMPT_FILES[category] ?? "") : "";
  try {
    const folders = promptFolders(config);
    const filePath = promptSource(join(folders.shipped, `${category}.md`), folders);
    const mtime = statSync(filePath).mtimeMs;
    const known = promptCache.get(filePath);
    if (known !== undefined && known[0] === mtime) return known[1];
    const raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(filePath));
    const text = stripPy(raw.replace(/\r\n?/g, "\n"));
    if (!text) return fallback;
    promptCache.set(filePath, [mtime, text]);
    return text;
  } catch {
    return fallback;
  }
}

/** Annotated element, in pixels of the native capture. */
export type VisionElement = {
  label: string;
  box: number[];
  center: number[];
  confidence: number;
  source: "vision";
};

/** Result of a detection; `erreur` carries the diagnostic (Python's `last_error()`, local to this call). */
export type DetectionResult = { elements: VisionElement[]; erreur: string };

/** Native size (PNG, JPEG or WEBP read from the header); `[0, 0]` if unreadable. */
export function nativeSize(png: Uint8Array): [number, number] {
  const t = imagesBureau().dimensions(png);
  return t === null ? [0, 0] : [t[0], t[1]];
}

/** MIME from the magic bytes: JPEG if `\xff\xd8`, else PNG. */
export function sniffMime(data: Uint8Array): string {
  return data.length >= 2 && data[0] === 0xff && data[1] === 0xd8 ? "image/jpeg" : "image/png";
}

function dataUrl(bytes: Uint8Array): string {
  return `data:${sniffMime(bytes)};base64,${Buffer.from(bytes).toString("base64")}`;
}

/** Value of the first key present and not null. */
function firstValue(obj: unknown, names: readonly unknown[]): unknown {
  if (!estDict(obj)) return null;
  for (const n of names) {
    if (typeof n !== "string") continue;
    const v = lire(obj, n);
    if (v !== null && v !== undefined) return v;
  }
  return null;
}

/** List of elements (dicts) under one of the `keys`, descending the envelopes up to three levels. */
export function findListOfDicts(payload: unknown, keys: readonly unknown[], depth = 0): unknown[] | null {
  if (depth > 3 || payload === null || payload === undefined) return null;
  if (Array.isArray(payload)) return payload.length > 0 && estDict(payload[0]) ? payload : null;
  if (estDict(payload)) {
    for (const k of keys) {
      const v = typeof k === "string" ? lire(payload, k) : undefined;
      if (Array.isArray(v) && v.length > 0 && estDict(v[0])) return v;
    }
    for (const v of Object.values(payload)) {
      if (!estDict(v) && !Array.isArray(v)) continue;
      const found = findListOfDicts(v, keys, depth + 1);
      if (found !== null && found.length > 0) return found;
    }
  }
  return null;
}

/** Parallel array (Florence: `bboxes`, `labels`…) under one of the `keys`. */
export function findArray(payload: unknown, keys: readonly unknown[], depth = 0): unknown[] | null {
  if (depth > 3 || payload === null || payload === undefined || !estDict(payload)) return null;
  for (const k of keys) {
    const v = typeof k === "string" ? lire(payload, k) : undefined;
    if (Array.isArray(v)) return v;
  }
  for (const v of Object.values(payload)) {
    if (!estDict(v) && !Array.isArray(v)) continue;
    const found = findArray(v, keys, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

const BOX_KEY_SETS = [
  ["x1", "y1", "x2", "y2"],
  ["left", "top", "right", "bottom"],
  ["x", "y", "w", "h"],
  ["x", "y", "width", "height"],
] as const;

function isConversionError(e: unknown): boolean {
  return e instanceof ErreurPython && (e.type === "TypeError" || e.type === "ValueError");
}

/** Raw box → 4 floats (named dict or list); a dict with invalid values raises like `float()`. */
export function coerceBox(rawBox: unknown): number[] | null {
  if (estDict(rawBox)) {
    for (const keySet of BOX_KEY_SETS)
      if (keySet.every((k) => Object.hasOwn(rawBox, k))) return keySet.map((k) => floatPy(rawBox[k]));
    return null;
  }
  if (Array.isArray(rawBox) && rawBox.length >= 4) {
    try {
      return rawBox.slice(0, 4).map(floatPy);
    } catch (e) {
      if (isConversionError(e)) return null;
      throw e;
    }
  }
  return null;
}

/** `int(round(x))`: NaN and infinities raise like Python. */
function roundToInt(x: number): number {
  if (Number.isNaN(x)) throw new ErreurPython("ValueError", "cannot convert float NaN to integer");
  if (!Number.isFinite(x))
    throw new ErreurPython("OverflowError", "cannot convert float infinity to integer");
  return arrondiEntierPy(x);
}

/** Box (format, normalized or in sent pixels) → integer `[x1, y1, x2, y2]` in native pixels, clamped; `null` if degenerate. */
export function toXyxyNative(
  box: readonly number[],
  format: string,
  coords: string,
  sentW: number,
  sentH: number,
  nativeW: number,
  nativeH: number,
): number[] | null {
  const [a = 0, b = 0, c = 0, d = 0] = box;
  let [x1, y1, x2, y2] =
    format === "xywh"
      ? [a, b, a + c, b + d]
      : format === "cxcywh"
        ? [a - c / 2, b - d / 2, a + c / 2, b + d / 2]
        : [a, b, c, d];
  const norm =
    coords === "norm" ||
    (coords === "auto" && maxPy(Math.abs(x1), Math.abs(y1), Math.abs(x2), Math.abs(y2)) <= 1.5);
  if (norm) {
    if (nativeW <= 0 || nativeH <= 0) return null;
    [x1, x2] = [x1 * nativeW, x2 * nativeW];
    [y1, y2] = [y1 * nativeH, y2 * nativeH];
  } else if (sentW && nativeW && sentW !== nativeW) {
    const sx = nativeW / sentW;
    const sy = nativeH / (sentH || sentW);
    [x1, x2, y1, y2] = [x1 * sx, x2 * sx, y1 * sy, y2 * sy];
  }
  if (x2 < x1) [x1, x2] = [x2, x1];
  if (y2 < y1) [y1, y2] = [y2, y1];
  if (nativeW) [x1, x2] = [maxPy(0, minPy(nativeW, x1)), maxPy(0, minPy(nativeW, x2))];
  if (nativeH) [y1, y2] = [maxPy(0, minPy(nativeH, y1)), maxPy(0, minPy(nativeH, y2))];
  if (x2 - x1 < 1 || y2 - y1 < 1) return null;
  return [roundToInt(x1), roundToInt(y1), roundToInt(x2), roundToInt(y2)];
}

export function labelOf(item: unknown, keys: readonly unknown[]): string {
  let v = firstValue(item, keys);
  if (estDict(v)) v = ou(ou(lire(v, "text") ?? null, lire(v, "name") ?? null), lire(v, "label") ?? null);
  return v !== null && v !== undefined ? stripPy(strPy(v)) : "element";
}

export function scoreOf(item: unknown, keys: readonly unknown[]): number {
  try {
    return arrondiPy(floatPy(firstValue(item, keys)), 3);
  } catch (e) {
    if (isConversionError(e)) return 0;
    throw e;
  }
}

/** Base address, `…/v1` or full route → `…/v1/chat/completions`. */
export function chatCompletionsUrl(endpoint: string | null | undefined): string {
  const url = rstripPy(endpoint || "", "/");
  if (url.includes("/chat/completions")) return url;
  if (url.endsWith("/v1")) return url + "/chat/completions";
  return url + "/v1/chat/completions";
}

/** Removes the `<think>…</think>` blocks (like /<think>[\s\S]*?<\/think>/g) in linear time. */
function stripThink(text: string): string {
  let output = "";
  for (let i = 0; ;) {
    const start = text.indexOf("<think>", i);
    const end = start === -1 ? -1 : text.indexOf("</think>", start + 7);
    if (end === -1) return output + text.slice(i);
    output += text.slice(i, start);
    i = end + 8;
  }
}
const JSON_FENCE = /```(?:json)?/g;

/** JSON array of an LLM answer (`<think>` block, markdown fences and surrounding text tolerated). */
export function extractJsonArray(text: unknown): unknown[] | null {
  if (typeof text !== "string" || !stripPy(text)) return null;
  const t = stripThink(text).replace(JSON_FENCE, "");
  const start = t.indexOf("[");
  const end = t.lastIndexOf("]");
  if (start === -1 || end <= start) return null;
  let v: unknown;
  try {
    v = pyJsonLoads(t.slice(start, end + 1));
  } catch {
    return null;
  }
  return Array.isArray(v) ? v : null;
}

const B = BLANC_PY;
const NUMBER = "(\\p{Nd}+(?:\\.\\p{Nd}+)?)";
const PAIR = `\\(?${B}*${NUMBER}${B}*,${B}*${NUMBER}${B}*\\)?`;
const TAG_PATTERNS = [
  new RegExp(
    `(?:<\\|object_ref_start\\|>(?<label>[\\s\\S]*?)<\\|object_ref_end\\|>${B}*)?<\\|box_start\\|>${B}*${PAIR}${B}*,${B}*${PAIR}${B}*<\\|box_end\\|>`,
    "gu",
  ),
  new RegExp(
    `(?:<ref>(?<label>[\\s\\S]*?)<\\/ref>${B}*)?<box>${B}*${PAIR}${B}*,${B}*${PAIR}${B}*<\\/box>`,
    "gu",
  ),
];

/** Fallback: tagged boxes of VL models (`<box>(x1,y1),(x2,y2)</box>`, 0–1000) → fractions 0–1. */
export function extractTagItems(text: unknown): Dict[] {
  if (typeof text !== "string" || !text) return [];
  const items: Dict[] = [];
  for (const pattern of TAG_PATTERNS) {
    for (const m of text.matchAll(pattern)) {
      let box: number[];
      try {
        box = [m[2], m[3], m[4], m[5]].map((g) => floatPy(g) / 1000);
      } catch (e) {
        if (isConversionError(e)) continue;
        throw e;
      }
      items.push({ label: stripPy(m.groups?.["label"] ?? "") || "element", box: box });
    }
    if (items.length > 0) break;
  }
  return items;
}

export function iouXyxy(a: readonly number[], b: readonly number[]): number {
  const [a0 = 0, a1 = 0, a2 = 0, a3 = 0] = a;
  const [b0 = 0, b1 = 0, b2 = 0, b3 = 0] = b;
  const inter =
    Math.max(0, Math.min(a2, b2) - Math.max(a0, b0)) * Math.max(0, Math.min(a3, b3) - Math.max(a1, b1));
  if (inter <= 0) return 0;
  const union = (a2 - a0) * (a3 - a1) + (b2 - b0) * (b3 - b1) - inter;
  return union > 0 ? inter / union : 0;
}

/** Does `float(v)` succeed? */
export function isNum(v: unknown): boolean {
  try {
    floatPy(v);
    return true;
  } catch (e) {
    if (isConversionError(e)) return false;
    throw e;
  }
}

function element(label: string, xyxy: number[], confidence: number): VisionElement {
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = xyxy;
  return {
    label,
    box: xyxy,
    center: [Math.floor((x1 + x2) / 2), Math.floor((y1 + y2) / 2)],
    confidence: confidence,
    source: "vision",
  };
}

type Call = { poster: Poster; signal?: AbortSignal; error: string };

/** `requests.post`: validations in the order of requests (URL, headers, scheme), then transport. */
async function send(
  c: Call,
  url: string,
  body: { corps: Uint8Array; typeContenu: string },
  headers: Readonly<Record<string, string>>,
  timeoutSec: number,
): Promise<ReponsePost> {
  const cleanUrl = validerUrl(url);
  validerEntetes(headers);
  verifierSchema(cleanUrl);
  return c.poster({
    url: cleanUrl,
    corps: body.corps,
    typeContenu: body.typeContenu,
    entetes: headers,
    delai: timeoutSec,
    signal: c.signal,
  });
}

function json(v: unknown): { corps: Uint8Array; typeContenu: string } {
  return { corps: corpsJsonRequests(v), typeContenu: "application/json" };
}

/** Error message of an OpenAI-compatible server (`error.message` or `error`), else the start of the body. */
function errorDetail(r: ReponsePost): string {
  try {
    const j = jsonReponse(r);
    const err = lire(exigerDict(j), "error") ?? null;
    if (estDict(err)) {
      const m = lire(err, "message");
      if (typeof m !== "string")
        throw new ErreurPython("AttributeError", "'NoneType' object has no attribute 'strip'");
      return stripPy(m);
    }
    return stripPy(strPy(veritePy(err) ? err : ""));
  } catch {
    return prefixePy(stripPy(texteReponse(r)), 160);
  }
}

/** `payload["choices"][0]["message"]["content"]`; `null` where Python raises (KeyError, IndexError, TypeError). */
function chatContent(p: unknown): { content: unknown } | null {
  if (!estDict(p) || !Object.hasOwn(p, "choices")) return null;
  const choices = p["choices"];
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const c0 = choices[0];
  if (!estDict(c0) || !Object.hasOwn(c0, "message")) return null;
  const msg = c0["message"];
  if (!estDict(msg) || !Object.hasOwn(msg, "content")) return null;
  return { content: msg["content"] };
}

/** `" ".join(p.get("text", "") for p in content if isinstance(p, dict))`. */
function joinParts(parts: readonly unknown[]): string {
  const chunks: string[] = [];
  for (const p of parts) {
    if (!estDict(p)) continue;
    const t = Object.hasOwn(p, "text") ? p["text"] : "";
    if (typeof t !== "string")
      throw new ErreurPython(
        "TypeError",
        `sequence item ${chunks.length}: expected str instance, ${typeName(t)} found`,
      );
    chunks.push(t);
  }
  return chunks.join(" ");
}

function typeName(v: unknown): string {
  if (v === null || v === undefined) return "NoneType";
  if (typeof v === "boolean") return "bool";
  if (typeof v === "bigint") return "int";
  if (v instanceof FlottantPy) return "float";
  if (typeof v === "number") return Number.isInteger(v) ? "int" : "float";
  if (typeof v === "string") return "str";
  return Array.isArray(v) ? "list" : "dict";
}

type Dimensions = { sentW: number; sentH: number; nativeW: number; nativeH: number };

/** One chat/completions request → native elements; `null` = hard failure (diagnostic set), `[]` = no box. */
async function llmPass(
  c: Call,
  png: Uint8Array,
  instruction: string,
  o: { url: string; model: string; headers: Record<string, string>; timeout: number } & Dimensions,
): Promise<VisionElement[] | null> {
  const body: Dict = {
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: instruction },
          { type: "image_url", image_url: { url: dataUrl(png) } },
        ],
      },
    ],
    temperature: 0,
    max_tokens: 3000,
    stream: false,
  };
  if (o.model) body["model"] = o.model;
  let r: ReponsePost;
  try {
    r = await send(c, o.url, json(body), o.headers, o.timeout);
  } catch (e) {
    if (!(e instanceof ErreurRequests)) throw e;
    log.warn(`llm : request to ${o.url} failed: ${e.message}`);
    c.error = `endpoint LLM injoignable (${e.name})`;
    return null;
  }
  if (r.statut !== 200) {
    log.warn(`llm : ${o.url} returned ${r.statut}: ${prefixePy(texteReponse(r), 300)}`);
    const detail = errorDetail(r);
    c.error = `endpoint LLM → HTTP ${r.statut}` + (detail ? ` : ${prefixePy(detail, 200)}` : "");
    return null;
  }
  let parsed: { content: unknown } | null;
  try {
    parsed = chatContent(jsonReponse(r));
  } catch {
    parsed = null;
  }
  if (parsed === null) {
    log.warn(`llm : unexpected response shape from ${o.url}: ${prefixePy(texteReponse(r), 300)}`);
    c.error = "réponse LLM inattendue (pas un chat/completions ?)";
    return null;
  }
  const content = Array.isArray(parsed.content) ? joinParts(parsed.content) : parsed.content;
  const items = extractJsonArray(content);
  const balises = items !== null && items.length > 0 ? [] : extractTagItems(content);
  if ((items === null || items.length === 0) && balises.length === 0) {
    log.info(
      `llm : no boxes in this pass (model=${o.model || "?"}). Sample=${prefixePy(strPy(content), 200)}`,
    );
    return [];
  }
  const elements: VisionElement[] = [];
  for (const it of items ?? []) {
    if (!estDict(it)) continue;
    const rawBox = coerceBox(firstValue(it, ["box", "bbox", "bbox_2d", "box_2d", "coordinates"]));
    if (rawBox === null) continue;
    const xyxy = toXyxyNative(rawBox, "xyxy", "auto", o.sentW, o.sentH, o.nativeW, o.nativeH);
    if (xyxy === null) continue;
    elements.push(
      element(labelOf(it, ["label", "name", "text", "content"]), xyxy, scoreOf(it, ["confidence", "score"])),
    );
  }
  for (const it of balises) {
    const xyxy = toXyxyNative(it["box"] as number[], "xyxy", "norm", o.sentW, o.sentH, o.nativeW, o.nativeH);
    if (xyxy === null) continue;
    elements.push(element(it["label"] as string, xyxy, 0));
  }
  return elements;
}

/** Multimodal LLM: targeted query in one pass, else full-screen scan then system bar, merged by IoU. */
async function detectWithLlm(
  c: Call,
  png: Uint8Array,
  o: {
    endpoint: string;
    model: string;
    prompt: string;
    headers: Record<string, string>;
    timeout: number;
    passes: number;
  } & Dimensions,
): Promise<VisionElement[]> {
  const url = chatCompletionsUrl(o.endpoint);
  const common = {
    url,
    model: o.model,
    headers: o.headers,
    timeout: o.timeout,
    sentW: o.sentW,
    sentH: o.sentH,
    nativeW: o.nativeW,
    nativeH: o.nativeH,
  };
  const query = stripPy(o.prompt || "");
  let elements: VisionElement[];
  if (query) {
    const template = promptText("VISION_DETECT_QUERY");
    const instruction = template.includes("{query}")
      ? template.split("{query}").join(query)
      : template + `\nRequest: ${query}`;
    const first = await llmPass(c, png, instruction, common);
    if (first === null) return [];
    elements = first;
  } else {
    const first = await llmPass(c, png, promptText("VISION_DETECT"), common);
    if (first === null) return [];
    elements = first;
    if (o.passes >= 2) {
      const second = await llmPass(c, png, promptText("VISION_DETECT_EDGE"), common);
      for (const el of second ?? [])
        if (elements.every((k) => iouXyxy(el.box, k.box) < 0.5)) elements.push(el);
    }
  }
  if (elements.length > 0) {
    c.error = "";
    log.info(
      `llm : ${url} → ${elements.length} elements (native ${o.nativeW}x${o.nativeH}, ${Math.max(1, o.passes)} passe(s))`,
    );
  } else if (!c.error) {
    log.warn(`llm : 0 box exploitable depuis ${url}`);
    c.error = "le modèle n'a renvoyé aucune box exploitable (ni JSON, ni tags <box>)";
  }
  return elements;
}

export type DetectionOptions = {
  endpoint: string;
  fmt?: string | null;
  prompt?: string;
  model?: string;
  authHeader?: string;
  authToken?: string;
  responseMap?: unknown;
  timeout?: number;
  nativeW?: number;
  nativeH?: number;
  passes?: number;
  signal?: AbortSignal;
  poster?: Poster;
};

function valueOr(d: Dict, key: string, fallbackValue: unknown): unknown {
  return Object.hasOwn(d, key) ? d[key] : fallbackValue;
}

/** `list(x)`: list, text (characters) or keys of a dict; else TypeError. */
function pyList(v: unknown): unknown[] {
  const it = iterPy(v);
  if (it === null) throw new ErreurPython("TypeError", `'${typeName(v)}' object is not iterable`);
  return [...it];
}

/** Capture → annotated elements in native pixels; never a network exception (diagnostic in `erreur`). */
export async function detect(png: Uint8Array, o: DetectionOptions): Promise<DetectionResult> {
  const c: Call = { poster: o.poster ?? posterUndici, signal: o.signal, error: "" };
  if (!o.endpoint || png.length === 0) return { elements: [], erreur: "" };
  let nativeW = o.nativeW ?? 0;
  let nativeH = o.nativeH ?? 0;
  if (!nativeW || !nativeH) [nativeW, nativeH] = nativeSize(png);
  const { octets: sent, largeur: sentW } = await imagesBureau().reduireLargeur(
    png,
    DETECT_MAX_WIDTH,
    nativeW,
  );
  const sentH = nativeW && sentW ? Math.trunc(nativeH * (sentW / nativeW)) : nativeH;
  const headerName = o.authHeader ?? "Authorization";
  const headers: Record<string, string> =
    o.authToken && headerName ? Object.fromEntries([[headerName, o.authToken]]) : {};
  const timeout = o.timeout ?? 30;
  const fmt = o.fmt === undefined ? "omniparser" : o.fmt;
  const prompt = o.prompt ?? "";
  const dims = { sentW, sentH, nativeW, nativeH };
  if (LLM_FORMATS.has(lowerPy(stripPy(fmt ?? "")))) {
    const elements = await detectWithLlm(c, sent, {
      endpoint: o.endpoint,
      model: o.model ?? "",
      prompt,
      headers,
      timeout,
      passes: o.passes ?? 2,
      ...dims,
    });
    return { elements, erreur: c.error };
  }
  const preset = PRESETS[lowerPy(stripPy(fmt ?? ""))] ?? OMNIPARSER;
  const spec: Dict = { ...preset };
  if (veritePy(o.responseMap) && estDict(o.responseMap))
    for (const [k, v] of Object.entries(o.responseMap)) poserCle(spec, k, v);
  const mode = lowerPy(strPy(valueOr(spec, "request_mode", "json")));
  const imageField = strPy(valueOr(spec, "image_field", "image"));
  let r: ReponsePost;
  try {
    let body: { corps: Uint8Array; typeContenu: string };
    if (mode === "multipart") {
      const field = valueOr(spec, "file_field", "file");
      const file: FichierRequests = {
        champ: strPy(field),
        nom: "screenshot.png",
        type: "image/png",
        data: sent,
      };
      body = multipartRequests(prompt ? [["prompt", prompt]] : [], [file]);
    } else {
      const payload: Dict = {};
      poserCle(payload, imageField, dataUrl(sent));
      if (prompt) {
        poserCle(payload, "prompt", prompt);
        poserCle(payload, "text", prompt);
      }
      body = json(payload);
    }
    r = await send(c, o.endpoint, body, headers, timeout);
  } catch (e) {
    if (!(e instanceof ErreurRequests)) throw e;
    log.warn(`request to ${o.endpoint} failed: ${e.message}`);
    return { elements: [], erreur: `endpoint injoignable (${e.name})` };
  }
  if (r.statut !== 200) {
    log.warn(`endpoint ${o.endpoint} returned ${r.statut}: ${prefixePy(texteReponse(r), 300)}`);
    return {
      elements: [],
      erreur: `endpoint → HTTP ${r.statut} — un serveur llama.cpp se configure avec le format « LLM multimodal », pas un format détecteur dédié`,
    };
  }
  let payload: unknown;
  try {
    payload = jsonReponse(r);
  } catch {
    log.warn(`non-JSON response from ${o.endpoint}`);
    return { elements: [], erreur: "réponse non-JSON de l'endpoint" };
  }
  const format = lowerPy(strPy(valueOr(spec, "box_format", "xyxy")));
  const coords = lowerPy(strPy(valueOr(spec, "coords", "auto")));
  const elements: VisionElement[] = [];
  const items = findListOfDicts(payload, pyList(valueOr(spec, "items", [])));
  if (items !== null && items.length > 0) {
    for (const it of items) {
      const rawBox = coerceBox(firstValue(it, pyList(valueOr(spec, "box", []))));
      if (rawBox === null) continue;
      const xyxy = toXyxyNative(rawBox, format, coords, sentW, sentH, nativeW, nativeH);
      if (xyxy === null) continue;
      elements.push(
        element(
          labelOf(it, pyList(valueOr(spec, "label", []))),
          xyxy,
          scoreOf(it, pyList(valueOr(spec, "score", []))),
        ),
      );
    }
  } else {
    const arrays = exigerDict(ou(valueOr(spec, "arrays", {}), {}));
    const boxes = findArray(payload, pyList(valueOr(arrays, "box", []))) ?? [];
    const labels = findArray(payload, pyList(valueOr(arrays, "label", []))) ?? [];
    const scores = findArray(payload, pyList(valueOr(arrays, "score", []))) ?? [];
    boxes.forEach((raw, i) => {
      const box = coerceBox(raw);
      if (box === null) return;
      const xyxy = toXyxyNative(box, format, coords, sentW, sentH, nativeW, nativeH);
      if (xyxy === null) return;
      const labelValue = i < labels.length ? labels[i] : "element";
      const score = i < scores.length && isNum(scores[i]) ? arrondiPy(floatPy(scores[i]), 3) : 0;
      elements.push(
        element(
          labelValue !== null && labelValue !== undefined ? stripPy(strPy(labelValue)) : "element",
          xyxy,
          score,
        ),
      );
    });
  }
  if (elements.length === 0) {
    const keys = estDict(payload) ? reprPy(Object.keys(payload)) : typeName(payload);
    log.warn(`no boxes parsed from ${o.endpoint} (format=${strPy(fmt)}). Top-level=${keys}`);
    return {
      elements,
      erreur: `réponse 200 mais aucune box parsée (format=${strPy(fmt)}, clés=${keys}) — voir vision.response_map`,
    };
  }
  log.info(`${o.endpoint} → ${elements.length} elements (native ${nativeW}x${nativeH})`);
  return { elements, erreur: "" };
}

export type ReadOptions = {
  endpoint: string;
  model?: string;
  instruction?: string;
  authHeader?: string;
  authToken?: string;
  timeout?: number;
  signal?: AbortSignal;
  poster?: Poster;
};

/** OCR by multimodal LLM: visible text (`""` if "(no text)"), `null` on hard failure with the diagnostic. */
export async function readText(
  png: Uint8Array,
  o: ReadOptions,
): Promise<{ texte: string | null; erreur: string }> {
  const c: Call = { poster: o.poster ?? posterUndici, signal: o.signal, error: "" };
  if (!o.endpoint || png.length === 0) return { texte: null, erreur: "endpoint vision non configuré" };
  const url = chatCompletionsUrl(o.endpoint);
  const instruction = stripPy(o.instruction || "") || LLM_READ_PROMPT;
  const headerName = o.authHeader ?? "Authorization";
  const headers: Record<string, string> =
    o.authToken && headerName ? Object.fromEntries([[headerName, o.authToken]]) : {};
  const body: Dict = {
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: instruction },
          { type: "image_url", image_url: { url: dataUrl(png) } },
        ],
      },
    ],
    temperature: 0,
    max_tokens: 2000,
    stream: false,
  };
  if (o.model) body["model"] = o.model;
  let r: ReponsePost;
  try {
    r = await send(c, url, json(body), headers, o.timeout ?? 60);
  } catch (e) {
    if (!(e instanceof ErreurRequests)) throw e;
    log.warn(`lecture : request to ${url} failed: ${e.message}`);
    return { texte: null, erreur: `endpoint LLM injoignable (${e.name})` };
  }
  if (r.statut !== 200) {
    const detail = errorDetail(r);
    return {
      texte: null,
      erreur: `endpoint LLM → HTTP ${r.statut}` + (detail ? ` : ${prefixePy(detail, 200)}` : ""),
    };
  }
  let parsed: { content: unknown } | null;
  try {
    parsed = chatContent(jsonReponse(r));
  } catch {
    parsed = null;
  }
  if (parsed === null) return { texte: null, erreur: "réponse LLM inattendue (pas un chat/completions ?)" };
  const raw = Array.isArray(parsed.content) ? joinParts(parsed.content) : parsed.content;
  let text = stripPy(stripThink(strPy(raw)));
  if (text.startsWith("```")) text = stripPy(text.replace(/^```[a-zA-Z]*\n?|\n?```$/g, ""));
  return { texte: text === "(no text)" ? "" : text, erreur: "" };
}

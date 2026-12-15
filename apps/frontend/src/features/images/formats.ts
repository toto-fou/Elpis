// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/images/formats.ts — pure image helpers: message fields, ratios, sizes, /image command, progress and error labels. */

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

/** Engine status as read by the pure helpers (all fields optional: the status may be missing). */
export interface ImageStatus {
  ratios?: readonly string[];
  sides?: readonly number[];
  max_side?: number;
  default_side?: number;
  max_n?: number;
  enhance_enabled?: boolean;
  [key: string]: unknown;
}

export interface ImagePreferences {
  ratio: string;
  side: number;
  n: number;
  enhance: boolean;
}

export interface ImageRequest {
  size?: string;
  n?: number;
  ratio?: string;
  side?: number;
  seed?: number;
  enhance?: boolean;
  ref_image_id?: string;
  strength?: number;
  steps?: number;
  negative_prompt?: string;
  [key: string]: unknown;
}

export interface ImageProgress {
  state?: string;
  queue_position?: number | null;
  elapsed_s?: number;
  eta_s?: number | null;
  pct?: number | null;
  pct_real?: boolean;
  width?: number;
  height?: number;
  n?: number;
  preview?: string;
  [key: string]: unknown;
}

interface ReferenceImage {
  id?: string;
  seed?: number | string | null;
  mime?: string;
  [key: string]: unknown;
}

interface ImageCommand {
  prompt: string;
  ratio: string | null;
  n: number | null;
  error: string;
}

/** Image fields of a message: one list for persistence, rehydration and the session snapshot. */
export const IMAGE_MSG_KEYS: readonly string[] = Object.freeze([
  "image_request",
  "generated_images",
  "tool_images",
  "revised_prompt",
  "image_meta",
  "image_error",
]);

export const IMAGE_RATIOS_ALL: readonly string[] = Object.freeze([
  "1:1",
  "4:3",
  "3:4",
  "3:2",
  "2:3",
  "16:9",
  "9:16",
  "21:9",
  "9:21",
]);

/** The five composer ratios; orientation is toggled separately. */
export const IMAGE_BASE_RATIOS: readonly string[] = Object.freeze(["1:1", "4:3", "3:2", "16:9", "21:9"]);

/** Words accepted in `/image` for a ratio: French aliases users type (carré, paysage) and English. */
const ALIAS_RATIOS: Readonly<Record<string, string>> = Object.freeze({
  carré: "1:1",
  carre: "1:1",
  square: "1:1",
  portrait: "2:3",
  paysage: "3:2",
  landscape: "3:2",
});

const ERROR_KEYS = {
  unavailable: "images:errors.unavailable",
  forbidden: "images:errors.forbidden",
  invalid: "images:errors.invalid",
  timeout: "images:errors.timeout",
  busy: "images:errors.busy",
  refused: "images:errors.refused",
  engine: "images:errors.engine",
  cancelled: "images:errors.cancelled",
  too_large: "images:errors.too_large",
  enhance: "images:errors.enhance",
} as const satisfies Record<string, TextKey>;

type MessageImage = Record<string, unknown> & { role?: unknown };

/** Copies the non-empty image fields of `src` into `dst`. */
export function copyImageFields(src: unknown, dst?: Record<string, unknown>): Record<string, unknown> {
  const out = dst || {};
  if (!src || typeof src !== "object") return out;
  const read = src as Record<string, unknown>;
  for (const k of IMAGE_MSG_KEYS) {
    const v = read[k];
    if (v === undefined || v === null || v === "" || v === false) continue;
    if (Array.isArray(v) && !v.length) continue;
    out[k] = v;
  }
  return out;
}

/** Message produced (or being produced) by the image engine. */
export function isImageMessage(msg: unknown): boolean {
  if (!msg || typeof msg !== "object") return false;
  const m = msg as MessageImage & {
    _imageTurn?: unknown;
    generated_images?: unknown[];
    image_error?: unknown;
    tool_images?: unknown[];
  };
  return !!(
    m._imageTurn ||
    (m.generated_images && m.generated_images.length) ||
    (m.image_error && m.role === "assistant" && !(m.tool_images && m.tool_images.length))
  );
}

function parseRatioParts(ratio: unknown): [number, number] | null {
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(String(ratio || "").trim());
  if (!m || !+(m[1] ?? 0) || !+(m[2] ?? 0)) return null;
  return [+(m[1] ?? 0), +(m[2] ?? 0)];
}

export function ratioParts(ratio: unknown): [number, number] | null {
  return parseRatioParts(ratio);
}

export function imageRatioName(ratio: unknown): string {
  return ratio === "1:1" ? t("images:ratio.square") : String(ratio || "");
}

export function imageIsPortrait(ratio: unknown): boolean {
  const p = parseRatioParts(ratio);
  return !!(p && p[1] > p[0]);
}

export function imageFlipRatio(ratio: unknown): string {
  const p = parseRatioParts(ratio);
  return p ? `${p[1]}:${p[0]}` : "1:1";
}

/** Landscape form of a ratio (the one the button shows). */
export function imageBaseRatio(ratio: unknown): string {
  const p = parseRatioParts(ratio);
  if (!p) return "1:1";
  return p[0] >= p[1] ? `${p[0]}:${p[1]}` : `${p[1]}:${p[0]}`;
}

/** Dimensions of a ratio for a given longest side, in `stepPx` increments. */
export function imageSizeFor(ratio: unknown, side: unknown, stepPx?: unknown): { w: number; h: number } {
  const step = Number(stepPx) > 0 ? Number(stepPx) : 64;
  const longSide = Number(side) > 0 ? Number(side) : 1024;
  const p = parseRatioParts(ratio) || [1, 1];
  const roundTo = (v: number): number => Math.max(step, Math.round(v / step) * step);
  return p[0] >= p[1]
    ? { w: roundTo(longSide), h: roundTo((longSide * p[1]) / p[0]) }
    : { w: roundTo((longSide * p[0]) / p[1]), h: roundTo(longSide) };
}

export function parseSize(size: unknown): { w: number; h: number } | null {
  const m = /^(\d{2,5})x(\d{2,5})$/.exec(
    String(size || "")
      .trim()
      .toLowerCase(),
  );
  return m ? { w: +(m[1] ?? 0), h: +(m[2] ?? 0) } : null;
}

/** Fixed size (`fixed` policy) closest to a ratio and a side. */
export function imagePickFixed(
  sizes: readonly unknown[] | null | undefined,
  ratio: unknown,
  side: unknown,
): string {
  const list = (sizes || []).map(parseSize).filter((s): s is { w: number; h: number } => s !== null);
  const first = list[0];
  if (!first) return "";
  const p = parseRatioParts(ratio) || [1, 1];
  const target = Math.log(p[0] / p[1]);
  const longSide = Number(side) || 1024;
  let best = first;
  let score = Infinity;
  for (const s of list) {
    const d = Math.abs(Math.log(s.w / s.h) - target) * 10000 + Math.abs(Math.max(s.w, s.h) - longSide);
    if (d < score) {
      score = d;
      best = s;
    }
  }
  return `${best.w}x${best.h}`;
}

/** Box of an image in the thread: same size for the running tile and the final image. */
export function imageCellStyle(w: unknown, h: unknown, n: unknown): { width: string; aspectRatio: string } {
  const W = Number(w) > 0 ? Number(w) : 1;
  const H = Number(h) > 0 ? Number(h) : 1;
  const box = (Number(n) || 1) > 1 ? 208 : 360;
  const k = box / Math.max(W, H);
  return { width: `${Math.round(W * k)}px`, aspectRatio: `${W} / ${H}` };
}

/** Account preferences clamped to what the engine allows. */
export function normalizeImagePrefs(
  prefs: unknown,
  status: ImageStatus | null | undefined,
): ImagePreferences {
  const st = status || {};
  const p = (prefs && typeof prefs === "object" ? prefs : {}) as Partial<
    Record<keyof ImagePreferences, unknown>
  >;
  const ratios = st.ratios && st.ratios.length ? st.ratios : IMAGE_RATIOS_ALL;
  const ratio =
    typeof p.ratio === "string" && ratios.indexOf(p.ratio) >= 0
      ? p.ratio
      : ratios.indexOf("1:1") >= 0
        ? "1:1"
        : (ratios[0] ?? "1:1");
  const maxSide = Number(st.max_side) || 2048;
  const sides = st.sides && st.sides.length ? st.sides.filter((s) => s <= maxSide) : [];
  let side = Number(p.side) || Number(st.default_side) || 1024;
  if (sides.length && sides.indexOf(side) < 0) {
    const below = sides.filter((s) => s <= side);
    side = below.length ? Math.max(...below) : Math.min(...sides);
  }
  side = Math.min(side, maxSide);
  const maxN = Math.max(1, Number(st.max_n) || 1);
  const n = Math.max(1, Math.min(parseInt(String(p.n), 10) || 1, maxN));
  const enhance = !!p.enhance && st.enhance_enabled !== false;
  return { ratio, side, n, enhance };
}

/** `/image [ratio] [xN] description` → prompt, ratio, count and error if any. */
export function parseImageCommand(raw: unknown, status?: ImageStatus | null): ImageCommand {
  const st = status || {};
  const ratios = st.ratios && st.ratios.length ? st.ratios : IMAGE_RATIOS_ALL;
  const out: ImageCommand = { prompt: "", ratio: null, n: null, error: "" };
  let rest = String(raw || "").replace(/^\s+/, "");
  for (let k = 0; k < 2; k++) {
    let m = /^(\d{1,2}:\d{1,2}|carr[ée]|square|portrait|paysage|landscape)(?=\s|$)\s*/i.exec(rest);
    if (m && !out.ratio) {
      const raw = (m[1] ?? "").toLowerCase();
      const r = ALIAS_RATIOS[raw] || raw;
      if (ratios.indexOf(r) < 0) {
        out.error = t("images:command.format_unavailable", { format: m[1] ?? "" });
        return out;
      }
      out.ratio = r;
      rest = rest.slice(m[0].length);
      continue;
    }
    m = /^[x×](\d{1,2})(?=\s|$)\s*/i.exec(rest);
    if (m && out.n === null) {
      const cap = Math.max(1, Number(st.max_n) || 8);
      out.n = Math.max(1, Math.min(parseInt(m[1] ?? "", 10) || 1, cap));
      rest = rest.slice(m[0].length);
      continue;
    }
    break;
  }
  out.prompt = rest.trim();
  return out;
}

/** Common file name: `<prompt>-<seed>.<ext>`, the short id when there is no seed. */
export function imageFileName(ref: ReferenceImage | null | undefined, prompt: unknown): string {
  const r = ref || {};
  let base = String(prompt || "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  if (!base) base = "image";
  const label =
    r.seed !== undefined && r.seed !== null && r.seed !== ""
      ? String(r.seed)
      : String(r.id || "").slice(0, 8);
  const mime = String(r.mime || "image/png").toLowerCase();
  const ext =
    mime.indexOf("jpeg") >= 0 || mime.indexOf("jpg") >= 0
      ? "jpg"
      : mime.indexOf("webp") >= 0
        ? "webp"
        : "png";
  return `${base}${label ? `-${label}` : ""}.${ext}`;
}

/** "Variants": same request, seed drawn again by the engine. */
export function imageVariantRequest(req: ImageRequest | null | undefined): ImageRequest {
  const r: ImageRequest = Object.assign({}, req || {});
  delete r.seed;
  return r;
}

/** `"1024x576"` → `"16:9 · 1024×576"` (ratio name when one is offered). */
export function imageSizeLabel(size: unknown): string {
  const d = size && typeof size === "object" ? (size as { w: number; h: number }) : parseSize(size);
  if (!d) return "";
  let name = "";
  for (const r of IMAGE_RATIOS_ALL) {
    const p = parseRatioParts(r);
    if (!p) continue;
    const v = p[0] / p[1];
    if (Math.abs(d.w / d.h - v) < 0.05 * v) {
      name = imageRatioName(r);
      break;
    }
  }
  return `${name ? `${name} · ` : ""}${d.w}×${d.h}`;
}

/** Line under the user bubble: "16:9 · 1024×576 · ×2 · seed 42". */
export function imageRequestLabel(req: ImageRequest | null | undefined): string {
  if (!req) return "";
  const parts: string[] = [];
  const size = imageSizeLabel(req.size);
  if (size) parts.push(size);
  if (req.n !== undefined && req.n > 1) parts.push(`×${req.n}`);
  if (req.seed !== undefined && req.seed !== null) parts.push(t("images:grid.seed", { seed: req.seed }));
  if (req.ref_image_id || req.strength !== undefined) parts.push(t("images:request.edit"));
  if (req.enhance) parts.push(t("images:request.enhanced"));
  return parts.join(" · ");
}

export function imageFmtSec(s: unknown): string {
  const n = Math.max(0, Math.round(Number(s) || 0));
  if (n < 60) return t("chat:core.duration.seconds", { value: n });
  return t("chat:core.duration.minutes_seconds", {
    minutes: Math.floor(n / 60),
    seconds: String(n % 60).padStart(2, "0"),
  });
}

/** State of the tile without the elapsed time, `null` while it is only generating. */
function stateText(pr: ImageProgress): string | null {
  if (pr.state === "queued") {
    const q = Number(pr.queue_position) || 0;
    if (q <= 0) return t("images:progress.queued");
    return q === 1 ? t("images:progress.queued_first") : t("images:progress.queued_nth", { n: q });
  }
  if (pr.state === "waiting") return t("images:progress.waiting");
  if (pr.state === "enhancing") return t("images:progress.enhancing");
  if (pr.pct_real && typeof pr.pct === "number")
    return t("images:progress.generating_pct", { pct: Math.max(0, Math.min(100, Math.round(pr.pct))) });
  return null;
}

/** Tile state label without the duration (screen readers). */
export function imageStateText(p: ImageProgress | null | undefined): string {
  return stateText(p || {}) ?? t("images:progress.generating");
}

/** Visible tile label; only progress published by the engine (`pct_real`) shows a %. */
export function imageProgressText(p: ImageProgress | null | undefined, elapsed?: number | null): string {
  const pr = p || {};
  const shownElapsed = elapsed === undefined || elapsed === null ? pr.elapsed_s || 0 : elapsed;
  const state = stateText(pr);
  if (state !== null) return state;
  const eta = Number(pr.eta_s) || 0;
  return eta > 0
    ? t("images:progress.generating_eta", { elapsed: imageFmtSec(shownElapsed), eta: imageFmtSec(eta) })
    : t("images:progress.generating_elapsed", { elapsed: imageFmtSec(shownElapsed) });
}

export function imageErrorText(err: unknown): string {
  if (!err) return "";
  if (typeof err === "string") return err;
  if (typeof err !== "object") return t(ERROR_KEYS.engine);
  const e = err as { message?: unknown; code?: unknown };
  const code = String(e.code);
  return String(
    e.message ||
      t(Object.hasOwn(ERROR_KEYS, code) ? ERROR_KEYS[code as keyof typeof ERROR_KEYS] : ERROR_KEYS.engine),
  );
}

/** Tile shown as soon as the request is sent, in the requested format (before the first event). */
export function imageInitialProgress(req: ImageRequest | null | undefined): ImageProgress {
  const d = parseSize(req && req.size) || { w: 1024, h: 1024 };
  return {
    state: "queued",
    queue_position: null,
    elapsed_s: 0,
    eta_s: null,
    pct: null,
    pct_real: false,
    width: d.w,
    height: d.h,
    n: Math.max(1, Number(req && req.n) || 1),
  };
}

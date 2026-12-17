// SPDX-License-Identifier: MIT
/** apps/core/src/images/config.ts — the `image` section of config.json read at each call through its schema (bounds applied); the API key is in the vault (`images/cle.ts`), the legacy `api_key_enc` is only reported, then removed. */
import { readFileSync, statSync } from "node:fs";

import {
  estDict,
  hostname,
  isErrno,
  port,
  trimEndChars,
  urlsplit,
  decimalFromText,
  fixedText,
} from "@elpis/common";
import {
  cheminCopieConfigJson,
  config,
  configFile,
  sousVerrouConfigJson,
  writeConfigJson,
  writeTextAtomic,
} from "@elpis/config";
import type { ConfigFile } from "@elpis/config";
import type { Dict } from "@elpis/common";

import { readEngineFeatures } from "./engine-reply-schema";

export const PROVIDERS = ["sdcpp", "openai"] as const;

const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const BORNES = {
  timeout_sec: [10, 1800],
  max_concurrent: [1, 8],
  max_n: [1, 8],
  max_side: [256, 4096],
  default_side: [256, 4096],
  keep_per_user: [1, 1000],
  tool_max_calls: [1, 20],
} as const;

const SIZE_RE = /^([0-9]{2,4})x([0-9]{2,4})$/;
const SIZE_MIN = 64;
const SIZE_MAX = 4096;
const SIZE_STEP = 64;
export const RATIOS = ["1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16", "21:9", "9:21"] as const;
const ALIAS: Readonly<Record<string, string>> = { square: "1:1", portrait: "2:3", landscape: "3:2" };
const SIDES = [512, 768, 1024, 1280, 1536, 2048] as const;
const FIXED_SIZES_DEFAUT = ["1024x1024", "1536x1024", "1024x1536"];
/** `^dall-e-3` sous `re.I`. */
const DALLE3 = /^dall-e-3/iu;
const CA_MAX = 64 * 1024;

/** The `image` section as applied: schema values within their bounds. `api_key_enc` is the legacy encrypted key of config.json, never read as a key (only reported, then moved to the vault at startup). */
export type ConfigImage = {
  enabled: boolean;
  provider: string;
  url: string;
  model: string;
  api_key_enc: string;
  verify: boolean;
  ca_pem: string;
  timeout_sec: number;
  max_concurrent: number;
  max_n: number;
  max_side: number;
  default_side: number;
  size_policy: string;
  sizes: string[];
  edit_mode: string;
  keep_per_user: number;
  groups: number[];
  tool_max_calls: number;
  enhance_enabled: boolean;
};

/** What a call to an image engine needs: the configuration, and the key the console form typed (the vault key is looked up otherwise). */
export type EngineConfig = ConfigImage & { api_key?: string };

const within = ([low, high]: readonly [number, number], v: number): number =>
  Math.max(low, Math.min(high, v));

/** `"1024x768"` → `[1024, 768]`; `null` when the form is invalid or the value is not text. */
export function parseSize(size: unknown): [number, number] | null {
  const m = typeof size === "string" ? SIZE_RE.exec(size.trim().toLowerCase()) : null;
  if (!m) return null;
  const [w, h] = [Number(m[1]), Number(m[2])];
  if (!(SIZE_MIN <= w && w <= SIZE_MAX && SIZE_MIN <= h && h <= SIZE_MAX)) return null;
  return [w, h];
}

export function roundStep(v: number): number {
  return Math.max(SIZE_STEP, Number(fixedText(v / SIZE_STEP, 0)) * SIZE_STEP);
}

/** Two positive numbers around the first ":", else `(1, 1)`. */
function ratioSides(r: string): [number, number] {
  const colon = r.indexOf(":");
  if (colon < 0) return [1, 1];
  const [a, b] = [decimalFromText(r.slice(0, colon)), decimalFromText(r.slice(colon + 1))];
  return a === undefined || b === undefined || a <= 0 || b <= 0 ? [1, 1] : [a, b];
}

/** `("16:9", 1024)` → `[1024, 576]`; an unknown ratio is a square. */
export function sizeForRatio(ratio: string, longSide: number): [number, number] {
  const raw = ratio.trim();
  const r = Object.hasOwn(ALIAS, raw.toLowerCase()) ? (ALIAS[raw.toLowerCase()] ?? raw) : raw;
  const [a, b] = ratioSides(r);
  if (a >= b) return [roundStep(longSide), roundStep((longSide * b) / a)];
  return [roundStep((longSide * a) / b), roundStep(longSide)];
}

/** The first 20 sizes, each read as `WxH`, once. */
function sizeList(sizes: readonly string[]): string[] {
  const out: string[] = [];
  for (const v of sizes.slice(0, 20)) {
    const wh = parseSize(v);
    if (wh && !out.includes(`${wh[0]}x${wh[1]}`)) out.push(`${wh[0]}x${wh[1]}`);
  }
  return out;
}

/** The `image` section of config.json through its schema, bounds applied at each read; sd-server: free sizes, one slot. */
export function getImageConfig(file: ConfigFile = configFile()): ConfigImage {
  const s = file.image;
  const provider = s.provider;
  const policy = provider === "sdcpp" ? "free" : s.size_policy;
  const maxSide = within(BORNES.max_side, s.max_side);
  const ca = s.ca_pem.trim();
  const fixes = sizeList(s.sizes);
  return {
    enabled: s.enabled,
    provider,
    url: trimEndChars(s.url.trim(), "/"),
    model: s.model.trim(),
    api_key_enc: s.api_key_enc.trim(),
    verify: s.verify,
    ca_pem: ca.length <= CA_MAX ? ca : "",
    timeout_sec: within(BORNES.timeout_sec, s.timeout_sec),
    max_concurrent: provider === "openai" ? within(BORNES.max_concurrent, s.max_concurrent) : 1,
    max_n: within(BORNES.max_n, s.max_n),
    max_side: maxSide,
    default_side: Math.min(maxSide, within(BORNES.default_side, s.default_side)),
    size_policy: policy,
    sizes: fixes.length > 0 ? fixes : policy === "fixed" ? [...FIXED_SIZES_DEFAUT] : [],
    edit_mode: s.edit_mode,
    keep_per_user: within(BORNES.keep_per_user, s.keep_per_user),
    groups: [...s.groups],
    tool_max_calls: within(BORNES.tool_max_calls, s.tool_max_calls),
    enhance_enabled: s.enhance_enabled,
  };
}

/** `scheme://host:port` (explicit default port, lower case); `""` when it is not an http(s) address. */
export function engineOrigin(url: string): string {
  let scheme: string;
  let host: string;
  let p: number | null;
  try {
    const parts = urlsplit(url.trim());
    scheme = parts.scheme.toLowerCase();
    host = (hostname(parts) ?? "").toLowerCase();
    p = port(parts) || ({ http: 80, https: 443 } as Readonly<Record<string, number>>)[scheme] || null;
  } catch (e) {
    if (e instanceof RangeError) return "";
    throw e;
  }
  if ((scheme !== "http" && scheme !== "https") || !host || !p) return "";
  return `${scheme}://${host}:${p}`;
}

/** Engine enabled AND an address set; without a configuration given, the one on disk. */
export function imageReady(cfg?: Pick<ConfigImage, "enabled" | "url">): boolean {
  const c = cfg ?? getImageConfig();
  return c.enabled && c.url !== "";
}

/** What the configured engine understands, the interface offers only that: `edit` (from an instruction) when sd-server announces reference images or is set to them, or for an OpenAI service but dall-e-3 (no edit endpoint); `mask` when sd-server announces masks, or with `edit` for an OpenAI service. */
export function features(
  cfg: Pick<ConfigImage, "provider" | "edit_mode" | "model">,
  caps: Readonly<Dict> | null,
): {
  seed: boolean;
  negative: boolean;
  steps: boolean;
  strength: boolean;
  edit: boolean;
  mask: boolean;
} {
  const sd = cfg.provider === "sdcpp";
  const announced = readEngineFeatures(caps);
  const edit = sd ? announced.ref_images || cfg.edit_mode === "ref" : !DALLE3.test(cfg.model);
  return {
    seed: sd,
    negative: sd,
    steps: sd,
    strength: sd && cfg.edit_mode === "init",
    edit,
    mask: sd ? announced.mask_image : edit,
  };
}

/** Size of an edit of a `width × height` image: a fixed size of the closest ratio, or the image's size within the largest side and the engine's limits, each side rounded down to the step. */
export function sizeForSource(
  cfg: Pick<ConfigImage, "size_policy" | "sizes" | "max_side">,
  limits: Readonly<{ max_width: number; max_height: number }>,
  width: number,
  height: number,
): [number, number] {
  if (cfg.size_policy === "fixed") {
    const ratio = width / height;
    const fixed = cfg.sizes.map((s) => parseSize(s)).filter((wh) => wh !== null);
    const distance = ([w, h]: [number, number]): number => Math.abs(Math.log(w / h / ratio));
    const best = fixed.reduce<[number, number] | null>(
      (b, wh) => (b === null || distance(wh) < distance(b) ? wh : b),
      null,
    );
    if (best !== null) return best;
  }
  const maxW = Math.min(cfg.max_side, limits.max_width || cfg.max_side);
  const maxH = Math.min(cfg.max_side, limits.max_height || cfg.max_side);
  const scale = Math.min(1, maxW / width, maxH / height);
  const down = (v: number): number => Math.max(SIZE_STEP, Math.floor((v * scale) / SIZE_STEP) * SIZE_STEP);
  return [down(width), down(height)];
}

/** Images par demande : borne de l'administrateur, 1 pour dall-e-3. */
export function effectiveMaxN(cfg: Pick<ConfigImage, "provider" | "model" | "max_n">): number {
  return cfg.provider === "openai" && DALLE3.test(cfg.model) ? 1 : cfg.max_n;
}

export function sidesFor(cfg: ConfigImage): number[] {
  const cotes = SIDES.filter((s) => s <= cfg.max_side);
  return cotes.length > 0 ? cotes : [cfg.max_side];
}

/** What the browser may know, never the address nor the key; `caps`: what the engine announced, `null` when unknown. */
export function publicStatus(cfg: ConfigImage, caps: Readonly<Dict> | null): Dict {
  return {
    provider: cfg.provider,
    model: cfg.model,
    ratios: [...RATIOS],
    sides: sidesFor(cfg),
    default_side: cfg.default_side,
    max_side: cfg.max_side,
    step: SIZE_STEP,
    max_n: effectiveMaxN(cfg),
    size_policy: cfg.size_policy,
    sizes: cfg.size_policy === "fixed" ? [...cfg.sizes] : [],
    features: features(cfg, caps),
    enhance_enabled: cfg.enhance_enabled,
    keep_per_user: cfg.keep_per_user,
  };
}

/** Retire l'ancienne `image.api_key_enc` de config.json et de sa copie config.json.bak (console, assistant), sous le verrou de config.json, une fois la clé dans le coffre ; rend les fichiers réécrits. */
export async function retirerCleHeritee(): Promise<string[]> {
  return sousVerrouConfigJson(() =>
    [config.CONFIG_JSON_PATH, cheminCopieConfigJson()].filter((chemin) => retirerDe(chemin)),
  );
}

/** `image.api_key_enc` removed from a configuration file read from disk (atomic rewrite, mode kept); true if it held one; unreadable: left as is. */
function retirerDe(chemin: string): boolean {
  if (statSync(chemin, { throwIfNoEntry: false }) === undefined) return false;
  let d: unknown;
  try {
    d = JSON.parse(STRICT_UTF8.decode(readFileSync(chemin)) || "{}");
  } catch (e) {
    if (e instanceof SyntaxError || isErrno(e, "ERR_ENCODING_INVALID_ENCODED_DATA")) return false;
    throw e;
  }
  const section = estDict(d) ? d["image"] : null;
  if (!estDict(d) || !estDict(section) || !Object.hasOwn(section, "api_key_enc")) return false;
  delete section["api_key_enc"];
  if (chemin === config.CONFIG_JSON_PATH) writeConfigJson(d);
  else writeTextAtomic(chemin, JSON.stringify(d, null, 2) + "\n");
  return true;
}

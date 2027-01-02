// SPDX-License-Identifier: MIT
/** apps/core/src/images/acces.ts — who may generate (engine, right and switches of the account) and preferences brought within the engine's limits. */
import { readUserSettings } from "@elpis/auth";
import type { StoredSettings } from "@elpis/auth";
import { integerFromText } from "@elpis/common";
import type { Executeur } from "@elpis/db";
import { z } from "zod";

import { rightOf } from "../accounts/rights";
import { journal } from "../journal";
import { lenient } from "../llm/providers/schema-parts";
import { effectiveMaxN, getImageConfig, imageReady, RATIOS, sidesFor } from "./config";
import type { ConfigImage } from "./config";

const log = journal("image");

export const PREFS_DEFAULTS = { ratio: "1:1", side: 1024, n: 1, enhance: false } as const;

type PrefsImage = { ratio: string; side: number; n: number; enhance: boolean };

/** The engine is ready and the account may generate: what it can be offered. */
export async function readyFor(
  base: Executeur,
  uid: number,
  cfg: ConfigImage = getImageConfig(),
): Promise<boolean> {
  return imageReady(cfg) && (await rightOf(base, uid, "images"));
}

/** Settings of the account, or `null` when unreadable. */
export async function readSettings(base: Executeur, userId: number): Promise<StoredSettings | null> {
  try {
    return await readUserSettings(base, Math.trunc(userId), (m) => log.error(m));
  } catch (e) {
    log.warn({ err: e }, `settings of account ${userId} unreadable`);
    return null;
  }
}

/** The account's "Images" box (ticked by default); unreadable settings: no. */
export function enabledIn(settings: StoredSettings | null): boolean {
  return settings !== null && settings.image_enabled;
}

/** "By the model" box, under the "Images" box. */
export function toolEnabledIn(settings: StoredSettings | null): boolean {
  return settings !== null && settings.image_enabled && settings.image_tool_enabled;
}

const wholeNumber = z.union([
  z.number().refine(Number.isFinite).transform(Math.trunc),
  z.string().transform((text, ctx) => {
    const n = integerFromText(text);
    if (n !== undefined) return n;
    ctx.addIssue({ code: "custom", message: "expected a whole number", input: text });
    return z.NEVER;
  }),
]);

/** What an account stored (or sent) as image preferences: each field apart, an unreadable one is read as absent (traced). */
const prefsSchema = z.object({
  ratio: lenient(
    z.string().transform((t) => t.trim()),
    "[images] image preference ratio",
  ),
  side: lenient(wholeNumber, "[images] image preference side"),
  n: lenient(wholeNumber, "[images] image preference n"),
  enhance: lenient(z.boolean(), "[images] image preference enhance"),
});

/** Preferences of the account brought within the engine's limits: known format, nearest offered size, bounded number. */
export function cleanPrefs(raw: unknown, cfg?: ConfigImage | null): PrefsImage {
  const c = cfg ?? getImageConfig();
  const parsed = prefsSchema.safeParse(raw);
  const p = parsed.success ? parsed.data : undefined;
  const ratio =
    p?.ratio !== undefined && (RATIOS as readonly string[]).includes(p.ratio)
      ? p.ratio
      : PREFS_DEFAULTS.ratio;
  const cotes = sidesFor(c);
  const [smallest, largest] = [cotes[0] ?? c.max_side, cotes[cotes.length - 1] ?? c.max_side];
  const voulu = Math.max(smallest, Math.min(largest, p?.side ?? (c.default_side || PREFS_DEFAULTS.side)));
  let side = smallest;
  for (const s of cotes) if (Math.abs(s - voulu) < Math.abs(side - voulu)) side = s;
  const n = Math.max(1, Math.min(p?.n ?? 1, effectiveMaxN(c)));
  return { ratio, side, n, enhance: p?.enhance === true };
}

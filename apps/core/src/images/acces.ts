// SPDX-License-Identifier: MIT
/** apps/core/src/images/acces.ts — qui peut générer (instance, groupes autorisés, cases du compte) et préférences ramenées aux limites du moteur (shared_infra/image/access.py). */
import { getUserGroups, ligneUtilisateur, readUserSettings } from "@elpis/auth";
import type { StoredSettings } from "@elpis/auth";
import { integerFromText } from "@elpis/config";
import type { Executeur } from "@elpis/db";
import { z } from "zod";

import { journal } from "../journal";
import { lenient } from "../llm/providers/schema-parts";
import { effectiveMaxN, getImageConfig, imageReady, RATIOS, sidesFor } from "./config";
import type { ConfigImage } from "./config";

const log = journal("image");

export const PREFS_DEFAULTS = { ratio: "1:1", side: 1024, n: 1, enhance: false } as const;

export type PrefsImage = { ratio: string; side: number; n: number; enhance: boolean };

/** Le compte est-il dans un groupe autorisé (ou l'accès ouvert) ? Groupes illisibles : refus journalisé. */
export async function userAllowed(
  base: Executeur,
  userId: number,
  cfg?: ConfigImage | null,
): Promise<boolean> {
  const c = cfg ?? getImageConfig();
  const groupes = new Set(c.groups);
  if (groupes.size === 0) return true;
  let miens: Set<number>;
  try {
    const row = await ligneUtilisateur(base, Math.trunc(userId));
    if (row !== undefined && Number(row.is_admin) === 1) return true;
    miens = new Set((await getUserGroups(base, Math.trunc(userId))).map((g) => Number(g.id)));
  } catch (e) {
    log.warn({ err: e }, `groupes du compte ${userId} illisibles : accès refusé`);
    return false;
  }
  return [...miens].some((g) => groupes.has(g));
}

/** Moteur prêt ET compte autorisé : ce que le compte peut se voir proposer. */
export async function readyFor(base: Executeur, userId: number, cfg?: ConfigImage | null): Promise<boolean> {
  const c = cfg ?? getImageConfig();
  return imageReady(c) && (await userAllowed(base, userId, c));
}

/** Réglages du compte, ou `null` s'ils sont illisibles. */
export async function readSettings(base: Executeur, userId: number): Promise<StoredSettings | null> {
  try {
    return await readUserSettings(base, Math.trunc(userId), (m) => log.error(m));
  } catch (e) {
    log.warn({ err: e }, `réglages du compte ${userId} illisibles`);
    return null;
  }
}

/** Case « Images » du compte (cochée par défaut) ; réglages illisibles : non. */
export function enabledIn(settings: StoredSettings | null): boolean {
  return settings !== null && settings.image_enabled;
}

/** Case « Par le modèle », sous la case « Images ». */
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

/** Préférences du compte ramenées aux limites du moteur : format connu, taille proposée la plus proche, nombre borné. */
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

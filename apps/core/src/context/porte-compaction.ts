// SPDX-License-Identifier: MIT
/** apps/core/src/context/porte-compaction.ts — les deux seuils de la compaction (plafond technique, seuil du compte) et le cap par conversation. */
import type { StoredSettings } from "@elpis/auth";
import { estErreurPython, intPy } from "@elpis/common";
import { config } from "@elpis/config";

import { effectiveGenerationCap, LLAMA_GEN_CAP_FLOOR } from "../llm/constantes";

export const PCT_MIN = 30;
export const PCT_MAX = 100;
export const TOKENS_MIN = 2_048;
export const TOKENS_MAX = 4_000_000;
export const MAX_ROUNDS_UNLIMITED = -1;
export const MAX_ROUNDS_MAX = 200;
export const RUN_COMPACTION_UNBOUNDED = 1_000;

/** The account settings the compaction reads. */
type CompactionSettings = Pick<
  StoredSettings,
  | "compression_enabled"
  | "compression_threshold_pct"
  | "compression_threshold_tokens"
  | "compression_max_rounds"
>;

/** `int(value)` Python, ou `null` sur TypeError/ValueError (les autres erreurs remontent). */
function entierOuNul(v: unknown): number | null {
  try {
    return intPy(v);
  } catch (e) {
    if (estErreurPython(e, "TypeError", "ValueError")) return null;
    throw e;
  }
}

/** Threshold percentage of a number: 0 (auto) or within [PCT_MIN, PCT_MAX]; ≤ 0 gives 0. */
function pctOf(n: number): number {
  const pct = Math.trunc(n);
  return pct <= 0 ? 0 : Math.max(PCT_MIN, Math.min(PCT_MAX, pct));
}

/** Threshold in tokens of a number: 0 (auto) or within [TOKENS_MIN, TOKENS_MAX]. */
function tokensOf(n: number): number {
  const tok = Math.trunc(n);
  return tok <= 0 ? 0 : Math.max(TOKENS_MIN, Math.min(TOKENS_MAX, tok));
}

/** Compaction cap of a number: 0 (auto), negative gives `MAX_ROUNDS_UNLIMITED`, otherwise within [1, MAX_ROUNDS_MAX]. */
function roundsOf(n: number): number {
  const rounds = Math.trunc(n);
  if (rounds < 0) return MAX_ROUNDS_UNLIMITED;
  return rounds === 0 ? 0 : Math.min(MAX_ROUNDS_MAX, rounds);
}

/** Threshold percentage written by the account (request body): 0 (auto) or within [PCT_MIN, PCT_MAX]; unreadable or ≤ 0 gives 0. */
export function clampThresholdPct(value: unknown): number {
  return pctOf(entierOuNul(value) ?? 0);
}

/** Threshold in tokens written by the account (request body): 0 (auto) or within [TOKENS_MIN, TOKENS_MAX]. */
export function clampThresholdTokens(value: unknown): number {
  return tokensOf(entierOuNul(value) ?? 0);
}

/** Compaction cap written by the account (request body): 0 (auto), negative gives `MAX_ROUNDS_UNLIMITED`, otherwise within [1, MAX_ROUNDS_MAX]. */
export function clampMaxRounds(value: unknown): number {
  return roundsOf(entierOuNul(value) ?? 0);
}

/** Cap du compte dans la convention du compresseur (0 = illimité) ; `null` = rien de réglé (défaut d'instance). */
export function resolveMaxRounds(
  userSettings: Pick<CompactionSettings, "compression_max_rounds"> | null = null,
): number | null {
  const raw = roundsOf(userSettings?.compression_max_rounds ?? 0);
  if (raw === 0) return null;
  return raw < 0 ? 0 : raw;
}

/** Compactions autorisées dans UN run : le cap réglé par le compte compte dans le run, « illimité » vaut 1 000. */
export function runCompactionBudget(autoBudget: number | null, maxRounds: number | null = null): number {
  const base = Math.max(1, Math.trunc(autoBudget || 1));
  if (maxRounds === null) return base;
  if (Math.trunc(maxRounds) <= 0) return Math.max(base, RUN_COMPACTION_UNBOUNDED);
  return Math.max(base, Math.trunc(maxRounds));
}

export type ModeSeuil = "tokens" | "pct" | "auto";

/** Seuil tel que réglé ; les tokens priment sur le pourcentage ; 0/0 = auto. */
export class CompactionThreshold {
  readonly pct: number;
  readonly tokens: number;

  constructor(pct = 0, tokens = 0) {
    this.pct = pct;
    this.tokens = tokens;
    Object.freeze(this);
  }

  get mode(): ModeSeuil {
    if (this.tokens > 0) return "tokens";
    return this.pct > 0 ? "pct" : "auto";
  }

  get isSet(): boolean {
    return this.mode !== "auto";
  }

  /** Seuil en tokens pour cette fenêtre, avant bornage par le plafond technique ; 0 = auto. */
  targetTokens(ctxSize: number): number {
    if (this.tokens > 0) return this.tokens;
    if (this.pct > 0 && ctxSize > 0) return Math.trunc((ctxSize * this.pct) / 100);
    return 0;
  }
}

export const AUTO = new CompactionThreshold();

export function thresholdFrom(pct = 0, tokens = 0): CompactionThreshold {
  return new CompactionThreshold(pctOf(pct), tokensOf(tokens));
}

/** Choix du compte (pris en bloc), sinon défaut d'instance lu à chaud, sinon auto. */
export function resolveThreshold(
  userSettings: Pick<
    CompactionSettings,
    "compression_threshold_pct" | "compression_threshold_tokens"
  > | null = null,
): CompactionThreshold {
  const own = thresholdFrom(
    userSettings?.compression_threshold_pct,
    userSettings?.compression_threshold_tokens,
  );
  if (own.isSet) return own;
  return new CompactionThreshold(config.COMPACTION_THRESHOLD_PCT, config.COMPACTION_THRESHOLD_TOKENS);
}

/** Les deux seuils résolus pour une fenêtre ; `ctxSize <= 0` → tout à 0 (pas de compaction auto). */
export class CompactionGate {
  readonly ctxSize: number;
  readonly usableTokens: number;
  readonly triggerTokens: number;
  readonly threshold: CompactionThreshold;

  constructor(ctxSize = 0, usableTokens = 0, triggerTokens = 0, threshold: CompactionThreshold = AUTO) {
    this.ctxSize = ctxSize;
    this.usableTokens = usableTokens;
    this.triggerTokens = triggerTokens;
    this.threshold = threshold;
    Object.freeze(this);
  }

  /** Vrai si le compte a choisi un seuil strictement plus tôt que le plafond technique. */
  get isUserThreshold(): boolean {
    return this.triggerTokens > 0 && this.triggerTokens < this.usableTokens;
  }

  describe(): string {
    const m = this.threshold.mode;
    if (m === "tokens") return `${this.threshold.tokens} tk`;
    if (m === "pct") return `${this.threshold.pct} %`;
    return "auto";
  }
}

/** Marge sous le plafond : `llm.compaction.buffer_tokens`, 0 = auto `min(20k, 10 % du n_ctx)`. */
export function bufferTokens(ctxSize: number): number {
  const buf = config.COMPACTION_BUFFER_TOKENS;
  return buf > 0 ? buf : Math.min(20_000, Math.trunc(ctxSize * 0.1));
}

/** Plafond technique : n_ctx − cap de génération − marge ; 0 si la fenêtre est inconnue. */
export function usableWindow(ctxSize: number | null | undefined, thinkingMode = false): number {
  const ctx = Math.trunc(ctxSize || 0);
  if (ctx <= 0) return 0;
  return ctx - effectiveGenerationCap(thinkingMode, ctx) - bufferTokens(ctx);
}

/** Résout les deux seuils ; le plafond technique gagne toujours, plancher = plancher de génération. */
export function compactionGate(
  ctxSize: number | null | undefined,
  options: { thinkingMode?: boolean; threshold?: CompactionThreshold | null } = {},
): CompactionGate {
  const thr = options.threshold ?? AUTO;
  const ctx = Math.trunc(ctxSize || 0);
  const usable = usableWindow(ctx, options.thinkingMode ?? false);
  if (ctx <= 0 || usable <= 0) return new CompactionGate(Math.max(0, ctx), 0, 0, thr);
  const want = thr.targetTokens(ctx);
  let trigger = want <= 0 ? usable : Math.min(usable, want);
  trigger = Math.max(trigger, Math.min(usable, LLAMA_GEN_CAP_FLOOR));
  return new CompactionGate(ctx, usable, trigger, thr);
}

/** Compaction active pour ce compte : interrupteur d'instance ET réglage du compte (éteint par défaut). */
export function compactionActive(
  userSettings: Pick<CompactionSettings, "compression_enabled"> | null = null,
): boolean {
  return Boolean(config.COMPRESSION_ENABLED) && (userSettings?.compression_enabled ?? false);
}

/** Seuil à opposer à l'occupation, à n'importe quelle itération (passage obligé de la boucle). */
export function gateTokens(gate: CompactionGate): number {
  return gate.triggerTokens;
}

export interface ResumeFenetre {
  ctx_size: number;
  buffer_tokens: number;
  output_reserve: { chat: number; thinking: number };
  /** Point de compaction automatique par mode ; `null` si elle est coupée pour le compte. */
  compaction_at: { chat: number; thinking: number } | null;
}

/** Fenêtre vue par le panneau Génération : réserve de sortie, marge et point de compaction, avec et sans réflexion. */
export function resumeFenetre(
  ctxSize: number,
  threshold: CompactionThreshold,
  compactionOn: boolean,
): ResumeFenetre {
  const ctx = Math.max(0, Math.trunc(ctxSize || 0));
  const point = (thinkingMode: boolean): number =>
    compactionGate(ctx, { thinkingMode, threshold }).triggerTokens;
  return {
    ctx_size: ctx,
    buffer_tokens: ctx > 0 ? bufferTokens(ctx) : 0,
    output_reserve: {
      chat: ctx > 0 ? effectiveGenerationCap(false, ctx) : 0,
      thinking: ctx > 0 ? effectiveGenerationCap(true, ctx) : 0,
    },
    compaction_at: compactionOn && ctx > 0 ? { chat: point(false), thinking: point(true) } : null,
  };
}

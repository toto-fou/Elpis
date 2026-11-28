// SPDX-License-Identifier: MIT
/** apps/core/src/context/budget.ts — ratios et planchers de la fenêtre de contexte (`context_config.json › budgets`). */
import { effectiveGenerationCap } from "../llm/constantes";
import { CTX } from "./config-contexte";

export interface ValeursBudget {
  readonly outputReserveRatio: number;
  readonly outputReserveMin: number;
  readonly reserveCeilingRatio: number;
  readonly keepRecentMsgs: number;
  readonly emitCapMinTokens: number;
  readonly emitCapRatio: number;
  readonly emitCapMaxTokens: number;
  readonly sanitizeToolMaxTokens: number;
  readonly headSplit: number;
}

export const BUDGET_DEFAUTS: ValeursBudget = Object.freeze({
  outputReserveRatio: 0.18,
  outputReserveMin: 3072,
  reserveCeilingRatio: 0.75,
  keepRecentMsgs: 16,
  emitCapMinTokens: 2400,
  emitCapRatio: 0.06,
  emitCapMaxTokens: 25_000,
  sanitizeToolMaxTokens: 50_000,
  headSplit: 0.7,
});

/** Whole tokens of a computed size; a size that is not a finite number fails loudly instead of leaving the window unbounded. */
function wholeTokens(n: number): number {
  if (!Number.isFinite(n)) throw new RangeError("context budget: a token count is not a finite number");
  return Math.trunc(n);
}

/** `ContextBudget` Python : objet gelé, chargé une fois au démarrage. */
export class ContextBudget implements ValeursBudget {
  readonly outputReserveRatio: number;
  readonly outputReserveMin: number;
  readonly reserveCeilingRatio: number;
  readonly keepRecentMsgs: number;
  readonly emitCapMinTokens: number;
  readonly emitCapRatio: number;
  readonly emitCapMaxTokens: number;
  readonly sanitizeToolMaxTokens: number;
  readonly headSplit: number;

  constructor(valeurs: Partial<ValeursBudget> = {}) {
    const v = (cle: keyof ValeursBudget): number => valeurs[cle] ?? BUDGET_DEFAUTS[cle];
    this.outputReserveRatio = v("outputReserveRatio");
    this.outputReserveMin = v("outputReserveMin");
    this.reserveCeilingRatio = v("reserveCeilingRatio");
    this.keepRecentMsgs = v("keepRecentMsgs");
    this.emitCapMinTokens = v("emitCapMinTokens");
    this.emitCapRatio = v("emitCapRatio");
    this.emitCapMaxTokens = v("emitCapMaxTokens");
    this.sanitizeToolMaxTokens = v("sanitizeToolMaxTokens");
    this.headSplit = v("headSplit");
    Object.freeze(this);
  }

  /** The defaults, overridden by the values `budgets` of context_config.json sets. */
  static load(): ContextBudget {
    return new ContextBudget(CTX.view.budget);
  }

  /** Réserve de sortie : max(plancher, ratio·n_ctx, cap de génération), plafonnée à `reserveCeilingRatio`·n_ctx. */
  reserveTokens(ctxSize: number, genCapTokens: number | null | undefined): number {
    const reserve = Math.max(
      this.outputReserveMin,
      wholeTokens(ctxSize * this.outputReserveRatio),
      wholeTokens(genCapTokens || 0),
    );
    return Math.min(reserve, wholeTokens(ctxSize * this.reserveCeilingRatio));
  }

  /** Tokens disponibles pour les messages : n_ctx − réserve − surcoût fixe (peut être ≤ 0). */
  promptBudget(ctxSize: number, genCapTokens: number | null | undefined, fixedOverheadTokens = 0): number {
    return (
      ctxSize - this.reserveTokens(ctxSize, genCapTokens) - Math.max(0, wholeTokens(fixedOverheadTokens || 0))
    );
  }

  generationCap(thinkingMode: boolean, ctxSize: number | null | undefined): number {
    return effectiveGenerationCap(thinkingMode, ctxSize ?? null);
  }
}

export const BUDGET = ContextBudget.load();

// SPDX-License-Identifier: MIT
/** apps/core/src/loop/reprise.ts — reprises automatiques d'une génération coupée (raisonnement, rédaction) : demande en attente, restitution, décision. */
import { config } from "@elpis/config";
import type { Dict } from "@elpis/common";

import { currentTarget } from "../llm/cible";
import { continueFinalSupport } from "../llm/parametres";
import type { ReportedUsage } from "../llm/usage";
import { journal } from "../journal";
import { stripToolCallMarkup } from "./analyse-appels";
import { emit } from "./evenements";
import { shouldAutoResume, shouldAutoResumeContent } from "./reprise-raisonnement";
import type { RunContext } from "./run";
import type { LiveText } from "./texte-direct";

const log = journal("boucle.reprise");

/** Prose renvoyée pour une reprise token-exacte : la version affichable prolongée de la queue blanche du dernier segment. */
function resumePrefixJoin(clean: string, exact: string): string {
  const queue = exact ? exact.slice(exact.trimEnd().length) : "";
  return (clean || "") + queue;
}

/** `max_tokens` posé par l'utilisateur (panneau Génération, réglages du compte) : sa coupure est voulue, rien n'est relancé. */
function limiteUtilisateur(ctx: RunContext): boolean {
  const mt = ctx.c.samplingOverride?.["max_tokens"];
  return typeof mt === "number" && mt > 0;
}

/** Demande de reprise consommée par UN appel LLM (rien = appel normal). */
export interface ResumeRequest {
  readonly think: string | null;
  readonly nativeOk: boolean;
  readonly content: string | null;
}

export const AUCUNE_REPRISE: ResumeRequest = Object.freeze({ think: null, nativeOk: true, content: null });

interface PlanReprise {
  live: LiveText;
  finish: string;
  toolCalls: readonly unknown[];
  legacyCalls: readonly unknown[] | null;
  iterThinking: string;
  iterClean: string;
  rawContentExact: string;
  rawResponse: Dict;
  usage: ReportedUsage;
  gaugeCtxTotal: number;
  iteration: number;
}

/** Demande de reprise en attente et compteurs de la série en cours. */
export class ResumeState {
  thinkCount = 0;
  thinkTokens = 0;
  pendingThink: string | null = null;
  pendingNativeOk = true;
  contentCount = 0;
  pendingContent: string | null = null;

  /** Consomme la demande en attente pour l'appel qui part. */
  take(): ResumeRequest {
    const req = { think: this.pendingThink, nativeOk: this.pendingNativeOk, content: this.pendingContent };
    this.pendingThink = null;
    this.pendingNativeOk = true;
    this.pendingContent = null;
    return req;
  }

  /** Restitue une demande consommée par un appel qui sera relancé. */
  restore(req: ResumeRequest): void {
    this.pendingThink = req.think;
    this.pendingNativeOk = req.nativeOk;
    this.pendingContent = req.content;
  }

  resetChain(): void {
    this.thinkCount = 0;
    this.contentCount = 0;
    this.thinkTokens = 0;
  }

  /** Tour sans appel d'outil : `true` si une reprise est programmée pour le PROCHAIN appel. */
  async plan(ctx: RunContext, p: PlanReprise): Promise<boolean> {
    const parts = p.live.parts;
    const coupe = p.finish === "length";
    const sansAppel = !p.toolCalls.length && !(p.legacyCalls && p.legacyCalls.length);
    if (coupe && sansAppel && limiteUtilisateur(ctx)) {
      log.info(
        `[run_chat_multi_mcp] coupure à la limite max_tokens de l'utilisateur : pas de reprise automatique (iter ${p.iteration})`,
      );
      return false;
    }
    if (
      coupe &&
      sansAppel &&
      !stripToolCallMarkup(parts.join("")).trim() &&
      (p.iterThinking || "").trim() &&
      !ctx.cancelled()
    ) {
      const [ok, pourquoi] = shouldAutoResume({
        finish: "length",
        content: "",
        thinking: p.iterThinking,
        hadToolCalls: false,
        partial: p.rawResponse["partial"] === true,
        resumesDone: this.thinkCount,
        thinkTokensDone: this.thinkTokens + p.usage.completion,
        ctxSize: p.gaugeCtxTotal || null,
        windowTokens: p.usage.prompt + p.usage.completion,
      });
      if (ok) {
        this.thinkCount += 1;
        this.thinkTokens += p.usage.completion;
        this.pendingThink = p.iterThinking;
        this.pendingNativeOk = p.rawResponse["reasoning_channel_native"] === true;
        log.info(
          `[run_chat_multi_mcp] raisonnement coupé par le plafond → auto-reprise in-run (${pourquoi}, iter ${p.iteration}, ≈${this.thinkTokens} tk de thinking cumulés)`,
        );
        return true;
      }
      log.warn(
        `[run_chat_multi_mcp] coupure en plein raisonnement sans auto-reprise : ${pourquoi} (iter ${p.iteration})`,
      );
    }
    if (coupe && sansAppel && !ctx.cancelled()) {
      let crRaw = p.iterClean || parts.join("");
      const exactStrip = (p.rawContentExact || "").trim();
      if (p.iterClean && p.rawContentExact && exactStrip && p.iterClean.trimEnd().endsWith(exactStrip))
        crRaw = resumePrefixJoin(p.iterClean, p.rawContentExact);
      const crText = stripToolCallMarkup(crRaw).trim();
      if (crText) {
        let natifOk = false;
        try {
          natifOk = Boolean(
            currentTarget().profil.capacites.props &&
            continueFinalSupport(ctx.c.model || config.LLAMA_MODEL || null) !== false,
          );
        } catch (e) {
          log.debug(`content_resume_native_probe : ${String(e)}`);
        }
        const [ok, pourquoi] = shouldAutoResumeContent({
          finish: "length",
          content: crText,
          hadToolCalls: false,
          nativeOk: natifOk,
          resumesDone: this.contentCount,
          ctxSize: p.gaugeCtxTotal || null,
          windowTokens: p.usage.prompt + p.usage.completion,
        });
        if (ok) {
          this.contentCount += 1;
          this.pendingContent = crRaw;
          log.info(
            `[run_chat_multi_mcp] réponse coupée par le plafond → auto-reprise de la rédaction (${pourquoi}, iter ${p.iteration}, ${crText.length} chars déjà écrits)`,
          );
          await p.live.emitRest(crText, { replaceOnDivergence: true });
          await emit(ctx.c.onEvent, {
            type: "info",
            text: "Réponse tronquée — reprise automatique de la rédaction…",
          });
          return true;
        }
        log.warn(`[run_chat_multi_mcp] réponse coupée sans reprise : ${pourquoi} (iter ${p.iteration})`);
      }
    }
    return false;
  }
}

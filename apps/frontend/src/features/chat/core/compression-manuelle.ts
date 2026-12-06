// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/compression-manuelle.ts — compression manuelle (commande /compact, bouton près de la jauge) et état de compression du chat affiché (portés d'`app-chat.js`). */
import { nextTick, watch } from "vue";
import { z } from "zod";

import { comprSkipLabel } from "./formats.ts";
import type { CoeurChat } from "./liens.ts";
import type { Objet } from "./types.ts";
import { messageEchec } from "../../../platform/http/resultat";
import { journal } from "../../../platform/journal";

const schemaCorps = z.unknown();
const ECHEC_COMPRESSION =
  "Échec de la compression. Réessayez, ou demandez à votre administrateur si le problème persiste.";

interface IssueCompactage {
  ok?: boolean;
  after?: number;
  summary?: string;
  reason?: string;
}

const estObjet = (v: unknown): v is Objet => !!v && typeof v === "object" && !Array.isArray(v);

export function creerCompressionManuelle(c: CoeurChat) {
  const { r, ctx, e, f, l } = c;
  let minuterieNotice: ReturnType<typeof setTimeout> | null = null;

  async function refreshCompressionState(): Promise<void> {
    const id = r.currentChatId.value;
    if (!id) {
      e.compressionState.value = null;
      e.compressionCapped.value = null;
      return;
    }
    const res = await ctx.http.requete(
      "/api/chat/" + encodeURIComponent(id) + "/compression-state",
      {},
      { schema: schemaCorps },
    );
    if (String(r.currentChatId.value) !== String(id)) return;
    if (res.type === "ok") {
      const d = res.valeur;
      e.compressionState.value = estObjet(d) ? d : null;
      e.compressionCapped.value =
        estObjet(d) && d["reason"] === "max_reached"
          ? { round: Number(d["round"]) || 0, max: Number(d["max"]) || 0 }
          : null;
    } else {
      e.compressionState.value = null;
      e.compressionCapped.value = null;
    }
  }

  // Ligne de compaction scopée au chat qui la lance ; le succès devient une notice persistée dans le fil.
  async function manualCompress(): Promise<void> {
    const id = r.currentChatId.value;
    if (!id) {
      ctx.showToast("Rien à compacter pour l’instant", "info");
      return;
    }
    if (e.manualCompressBusy.value) return;
    e.manualCompressBusy.value = true;
    e.manualCompressChatId.value = id;
    const t0 = Date.now();
    if (minuterieNotice) {
      clearTimeout(minuterieNotice);
      minuterieNotice = null;
    }
    let estMs = 10000;
    try {
      estMs = l.estimateCompressionMs("self") || 10000;
    } catch (err) {
      journal.debug("[chat] compression estimate unavailable", err);
    }
    e.compactionNotice.value = { state: "running", chatId: id, pct: 0 };
    const debutPct = Date.now();
    // Progression pilotée par JS (sous mouvement réduit, les animations CSS sont coupées).
    const minuteriePct = setInterval(() => {
      const cn = e.compactionNotice.value;
      if (!cn || cn.state !== "running" || cn.chatId !== id) {
        clearInterval(minuteriePct);
        return;
      }
      const ecoule = Date.now() - debutPct;
      const pct =
        ecoule <= estMs
          ? Math.round((ecoule / estMs) * 70)
          : Math.min(88, 70 + Math.round(((ecoule - estMs) / estMs) * 18));
      e.compactionNotice.value = { ...cn, pct };
    }, 350);
    void nextTick(() => l.scrollToBottom());
    const conclure = (v: IssueCompactage): void => {
      clearInterval(minuteriePct);
      if (v.ok) {
        e.compactionNotice.value = null;
        if (r.currentChatId.value === id) {
          r.messages.value.push(
            Object.freeze({
              role: "notice",
              kind: "compaction",
              ts: Date.now() / 1000,
              tokens_after: v.after || 0,
              summary: v.summary || "",
              content: "",
            }),
          );
          void nextTick(() => l.scrollToBottom());
        }
      } else
        e.compactionNotice.value = {
          state: "skip",
          chatId: id,
          reason: v.reason || "Échec de la compression",
        };
    };
    try {
      const res = await ctx.http.requete(
        "/api/chat/" + encodeURIComponent(id) + "/compress",
        { method: "POST" },
        {
          json: { model: e.selectedModel.value || null, connector_id: e.selectedConnector.value || null },
          schema: schemaCorps,
        },
      );
      const brut: unknown = res.type === "ok" ? res.valeur : "erreur" in res ? res.erreur.brut : null;
      const d = estObjet(brut) ? brut : null;
      if (res.type === "ok" && d && d["compressed"]) {
        const st = estObjet(d["stats"]) ? d["stats"] : {};
        try {
          l.recordCompressionDuration(String(st["path"] || "self"), Date.now() - t0);
        } catch (err) {
          journal.debug("[chat] compression duration not recorded", err);
        }
        if (r.currentChatId.value === id) {
          // La dernière mesure décrit l'historique d'avant compression : la jauge repart masquée.
          f.lastCtxUsed = 0;
          e.ctxRealPct.value = 0;
          e.ctxUsage.value = null;
        }
        conclure({
          ok: true,
          after: Number(st["tokens_after"]) || 0,
          summary: String(st["summary_xml"] || ""),
        });
      } else if (res.type === "conflit") {
        const raison = String((d && (d["detail"] || d["reason"] || d["error"])) || "");
        conclure({
          reason: raison.includes("generation")
            ? "Génération en cours — réessayez après"
            : raison.includes("chat_modified")
              ? "Le chat a changé — réessayez"
              : "Compression déjà en cours",
        });
      } else if (d && d["reason"]) conclure({ reason: comprSkipLabel(d["reason"]) });
      else if (res.type === "perime" || res.type === "expiration")
        conclure({ reason: "Échec de la compression" });
      else conclure({ reason: messageEchec(res, ECHEC_COMPRESSION) ?? "Échec de la compression" });
    } catch (err) {
      journal.avertir("[chat] compression result not shown", err);
      conclure({ reason: "Échec de la compression" });
    } finally {
      e.manualCompressBusy.value = false;
      e.manualCompressChatId.value = null;
      if (e.compactionNotice.value && e.compactionNotice.value.state === "skip")
        minuterieNotice = setTimeout(() => {
          e.compactionNotice.value = null;
        }, 6000);
      if (r.currentChatId.value === id) void refreshCompressionState();
    }
  }

  // Changement de conversation : la voix suit le fil affiché (pas à la naissance de l'id du chat neuf).
  watch(r.currentChatId, (_nouveau, ancien) => {
    if (ancien)
      try {
        l.voix().cancelVoice();
      } catch (err) {
        journal.debug("[chat] voice cancel on chat switch", err);
      }
    e.compressionCapped.value = null;
    e.compressionState.value = null;
    f.lastCtxUsed = 0;
    e.ctxRealPct.value = 0;
    e.ctxUsage.value = null;
    void refreshCompressionState();
  });

  return { refreshCompressionState, manualCompress };
}

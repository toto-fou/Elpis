// SPDX-License-Identifier: MIT
/** apps/core/src/loop/travail.ts — messages de travail d'un run en forme canonique (ce que le moteur a vu, tête brute, paires appel/résultat complètes) : reprise d'un sous-agent. */
import { config } from "@elpis/config";
import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";

import { applyPruneMarks, isEphemeral, stripInternalKeys } from "../context/elagage";
import { prepareToolResultForModel } from "../context/tool-result-view";
import { callId, contentText, resultId, roleOf, toolCallsOf } from "../context/history-message";
import { isSummaryCarrier } from "../context/etat-compression";
import { sansAlerteDisque } from "./dispatch-outils";
import { SENTINELLE } from "./run";
import type { RunContext, RunRecord } from "./run";

function appelsDe(m: Dict): Dict[] {
  const appels = roleOf(m) === "assistant" ? toolCallsOf(m) : null;
  return Array.isArray(appels) ? appels.filter(estDict) : [];
}

/** Ids as text, the calls and results without one left out. */
function idsOf(ids: readonly (string | null)[]): Set<string> {
  return new Set(ids.filter((id) => id !== null));
}

/** Résultats du lot interrompu que la boucle n'a pas rendus au modèle : celui obtenu, sinon la sentinelle « exécution NON confirmée » (l'appel a pu agir, la reprise ne le rejoue pas). */
function resultatsDuLotInterrompu(ctx: RunContext, rec: RunRecord, messages: readonly Dict[]): Dict[] {
  let dernier = -1;
  messages.forEach((m, i) => {
    if (appelsDe(m).length) dernier = i;
  });
  if (dernier < 0 || !messages.slice(dernier + 1).every((m) => m["role"] === "tool")) return [];
  const demandes = idsOf(appelsDe(messages[dernier]!).map(callId));
  const presents = idsOf(messages.slice(dernier + 1).map(resultId));
  const sortie: Dict[] = [];
  rec.batchPrepared.forEach((p, i) => {
    const id = p.call_id;
    if (!demandes.has(id) || presents.has(id)) return;
    const brut = rec.batchPartial.get(i);
    if (brut === undefined) {
      sortie.push({ role: "tool", tool_call_id: p.call_id, content: SENTINELLE });
      return;
    }
    const vu = ctx.c.subagent ? sansAlerteDisque(brut) : brut;
    const model = ctx.c.model || config.LLAMA_MODEL || null;
    sortie.push({
      role: "tool",
      tool_call_id: p.call_id,
      content: prepareToolResultForModel(p.tool_name, vu, rec.ctxSize, model),
    });
  });
  return sortie;
}

/** Appels d'un lot jamais ouvert retirés (jamais un appel sans sa réponse), assistant vidé de ses appels gardé s'il porte du texte, résultats orphelins retirés. */
function appelsRepondus(messages: readonly Dict[]): Dict[] {
  const repondus = idsOf(messages.filter((m) => roleOf(m) === "tool").map(resultId));
  const gardes = new Set<string>();
  const sortie: Dict[] = [];
  for (const m of messages) {
    const appels = appelsDe(m);
    if (!appels.length) {
      sortie.push(m);
      continue;
    }
    const vivants = appels.filter((c) => repondus.has(callId(c) ?? ""));
    for (const c of vivants) gardes.add(callId(c) ?? "");
    if (vivants.length === appels.length) sortie.push(m);
    else if (vivants.length) sortie.push({ ...m, tool_calls: vivants });
    else if (contentText(m["content"]).trim()) {
      const reste: Dict = { ...m };
      delete reste["tool_calls"];
      sortie.push(reste);
    }
  }
  return sortie.filter((m) => roleOf(m) !== "tool" || gardes.has(resultId(m) ?? ""));
}

/** Messages système de tête de l'entrée de la boucle, sans les porteurs de résumé : ce que l'assemblage refusionne. */
function teteBrute(entree: readonly unknown[]): Dict[] {
  const sortie: Dict[] = [];
  for (const m of entree) {
    if (!estDict(m) || roleOf(m) !== "system") break;
    if (!isSummaryCarrier(m)) sortie.push(m);
  }
  return sortie;
}

/** Messages sans la tête assemblée (système de tête hors porteurs de résumé). */
function sansTeteAssemblee(messages: readonly Dict[]): Dict[] {
  let fin = 0;
  while (fin < messages.length && messages[fin]!["role"] === "system") fin++;
  return messages.filter((m, i) => i >= fin || isSummaryCarrier(m));
}

/** Current working messages in a form that can be replayed: `[raw head of the input, what the engine saw after the assembled head]` (status lines and merged suffix included, pruning marks applied, no `_…` key but `_ephemeral` (a status line does not become a turn) and `_anthropic_thinking` (signed thinking to send back)), a copy independent of the loop. */
export function travailCanonique(ctx: RunContext, rec: RunRecord, entree: readonly unknown[]): Dict[] {
  const brut = rec.travail.filter(estDict);
  const complet = [...brut, ...resultatsDuLotInterrompu(ctx, rec, brut)];
  const vue = applyPruneMarks(complet, rec.runPruneKeys) as Dict[];
  const retenus = appelsRepondus(vue);
  const propres = (stripInternalKeys(retenus) as Dict[]).map((m, i) => {
    const thinking = retenus[i]!["_anthropic_thinking"];
    if (thinking) m = { ...m, _anthropic_thinking: thinking };
    return isEphemeral(retenus[i]) ? { ...m, _ephemeral: true } : m;
  });
  return structuredClone([...teteBrute(entree), ...sansTeteAssemblee(propres)]);
}

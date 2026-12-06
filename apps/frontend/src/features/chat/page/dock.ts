// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/dock.ts — dock d'activité du composeur : agents et commandes du tour en cours (et ce qui tourne encore d'un tour précédent), leur état, leur ordre, leur méta et le résumé de l'onglet. */
import type { ResumeJob } from "@elpis/contracts";

import type { MessageChat } from "../core/types";
import { dureeJob, issueJob, jobActif } from "../jobs/format";
import type { IssueJob } from "../jobs/format";
import { jobDeLEtape } from "../message/taches-fond";
import { avecJobFond, bilanCourtAgent, etapeCouranteAgent, jetonsAgent } from "../tools/agents";
import { signeEtatRun, statutReserve } from "../tools/bilan-tache";
import { fmtDuree } from "../tools/format";
import type { ExecutionSousAgent } from "../tools/types";

export type EtatDock = "cours" | "attente" | "fini" | "partiel" | "erreur" | "arrete";

interface BaseDock {
  cle: string;
  etat: EtatDock;
  nom: string;
  /** Libellé de l'agent, ou commande quand elle diffère du nom. */
  libelle: string;
  /** Seconde ligne : étape en cours, dernière ligne de sortie, bilan ou cause. */
  ligne: string;
  /** Un détail existe : fenêtre de l'agent (démarré ou avec un déroulé), journal de la commande (éditeur actif). */
  oeil: boolean;
}

export type EntreeDock =
  | (BaseDock & { genre: "agent"; idx: number; ri: number; run: ExecutionSousAgent })
  | (BaseDock & { genre: "commande"; job: ResumeJob });

export const estActive = (e: { etat: EtatDock }): boolean => e.etat === "cours" || e.etat === "attente";

const ETATS_RUN = { ok: "fini", echec: "erreur", incomplet: "partiel", arret: "arrete" } as const;
const ETATS_JOB: Readonly<Record<IssueJob, EtatDock>> = {
  actif: "cours",
  reussi: "fini",
  echec: "erreur",
  perdu: "erreur",
  arrete: "arrete",
};

function agent(idx: number, ri: number, run: ExecutionSousAgent): EntreeDock {
  const etat: EtatDock =
    run.state === "running"
      ? run.id
        ? "cours"
        : "attente"
      : ETATS_RUN[signeEtatRun(run.state, statutReserve(run))];
  const reste = etat === "partiel" ? run.harness?.remaining_work : "";
  const ligne =
    run.cancelRequested && estActive({ etat })
      ? "Arrêt demandé"
      : etat === "cours"
        ? (etapeCouranteAgent(run) || "Démarre") + (run.background ? " · en fond" : "")
        : etat === "attente"
          ? "Attend une place"
          : reste
            ? "Reste : " + reste
            : bilanCourtAgent(run);
  const oeil = etat === "cours" || !!run.transcript?.length;
  return {
    genre: "agent",
    cle: `a:${idx}:${ri}`,
    etat,
    nom: run.agent || "agent",
    libelle: run.label || "",
    ligne,
    oeil,
    idx,
    ri,
    run,
  };
}

function commande(j: ResumeJob, editeur: boolean): EntreeDock {
  const nom = j.label || j.command;
  return {
    genre: "commande",
    cle: "j:" + j.id,
    etat: ETATS_JOB[issueJob(j)],
    nom,
    libelle: j.command !== nom ? j.command : "",
    ligne: j.last_line,
    oeil: editeur,
    job: j,
  };
}

const RANG: Readonly<Record<EtatDock, number>> = {
  cours: 0,
  attente: 1,
  fini: 2,
  partiel: 2,
  erreur: 2,
  arrete: 2,
};

/** Entrées du dock (agent à son appel `task`, commande à son lancement ; un agent en fond n'est pas une commande), depuis le dernier message de l'utilisateur (un réveil n'en est pas un), plus ce qui tourne encore avant : en cours, puis en attente, dans l'ordre de lancement, puis les finies, la plus récente en premier. */
export function entreesDock(
  messages: readonly unknown[],
  jobs: readonly ResumeJob[],
  editeur: boolean,
): EntreeDock[] {
  const liste = messages as readonly MessageChat[];
  const debut = liste.findLastIndex((m) => m.role === "user" && m.origin !== "job_wake") + 1;
  const lances: EntreeDock[] = [];
  const vus = new Set<string>();
  liste.forEach((m, idx) => {
    if (m.role !== "assistant") return;
    const tour = idx >= debut;
    const runs: readonly ExecutionSousAgent[] = m.taskRuns ?? [];
    const parAppel = new Map(runs.map((r, ri) => [r.callId, ri]));
    const places = new Set<number>();
    // Un tour précédent ne garde que ses agents en fond qui tournent encore.
    const poserAgent = (ri: number): void => {
      const brut = runs[ri];
      if (!brut || places.has(ri)) return;
      places.add(ri);
      const run = avecJobFond(brut, jobs);
      if (tour || (run.background && run.state === "running")) lances.push(agent(idx, ri, run));
    };
    for (const s of m.toolSteps ?? []) {
      const ri = s.callId ? parAppel.get(s.callId) : undefined;
      if (ri !== undefined) poserAgent(ri);
      const j = jobDeLEtape(s, jobs);
      if (j && j.kind !== "agent" && !vus.has(j.id) && (tour || jobActif(j))) {
        vus.add(j.id);
        lances.push(commande(j, editeur));
      }
    }
    runs.forEach((_, ri) => poserAgent(ri));
  });
  for (const j of jobs)
    if (j.kind !== "agent" && jobActif(j) && !vus.has(j.id)) lances.push(commande(j, editeur));
  const actives = lances.filter(estActive).sort((a, b) => RANG[a.etat] - RANG[b.etat]);
  return [...actives, ...lances.filter((e) => !estActive(e)).reverse()];
}

/** Méta à droite de la ligne : jetons et étape d'un agent en cours, durée et jetons d'un agent fini ; durée d'une commande (code de sortie si elle a échoué). */
export function metaDock(e: EntreeDock, maintenantS: number): string {
  if (e.genre === "agent") {
    if (e.etat === "attente") return "";
    const r = e.run;
    const jetons = jetonsAgent(r).conso;
    const p = r.progress;
    const parts =
      e.etat === "cours"
        ? [jetons, p?.step ? `${p.step}${p.max_steps ? "/" + p.max_steps : ""}` : ""]
        : [r.duration_ms ? fmtDuree(r.duration_ms) : "", jetons];
    return parts.filter(Boolean).join(" · ");
  }
  const j = e.job;
  const code = e.etat === "erreur" ? j.signal || (j.exit_code == null ? "" : "code " + j.exit_code) : "";
  return [code, dureeJob(j, maintenantS)].filter(Boolean).join(" · ");
}

const pluriel = (n: number, mot: string): string => `${n} ${mot}${n > 1 ? "s" : ""}`;

/** Onglet replié : libellé court (« 5 en cours », « 2 en attente », « Terminé · 1 erreur ») et phrase entière (« 2 agents · 3 commandes en cours »). */
export function resumeDock(entrees: readonly EntreeDock[]): { court: string; phrase: string } {
  const cours = entrees.filter((e) => e.etat === "cours");
  const attente = entrees.filter((e) => e.etat === "attente").length;
  const erreurs = entrees.filter((e) => e.etat === "erreur").length;
  if (cours.length) {
    const agents = cours.filter((e) => e.genre === "agent").length;
    const commandes = cours.length - agents;
    const qui = [agents ? pluriel(agents, "agent") : "", commandes ? pluriel(commandes, "commande") : ""];
    return { court: `${cours.length} en cours`, phrase: qui.filter(Boolean).join(" · ") + " en cours" };
  }
  const court = attente
    ? `${attente} en attente`
    : erreurs
      ? `Terminé · ${pluriel(erreurs, "erreur")}`
      : "Terminé";
  return { court, phrase: court };
}

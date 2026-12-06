// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/jobs/format.ts — tâches de fond en français : issue (code de sortie, issue d'un sous-agent en fond), durée, déclencheurs. */
import type { ResumeJob } from "@elpis/contracts";

export const jobActif = (j: Pick<ResumeJob, "state">): boolean =>
  j.state === "starting" || j.state === "running";

export type IssueJob = "actif" | "reussi" | "echec" | "arrete" | "perdu";

type IssueLue = Pick<ResumeJob, "state" | "exit_code" | "signal" | "kind" | "agent">;

/** Issue d'un job : une sortie en code ≠ 0 ou par signal est un échec, pas une fin normale ; un sous-agent réussit s'il a fini son travail (`done`). */
export function issueJob(j: IssueLue): IssueJob {
  if (jobActif(j)) return "actif";
  if (j.state === "exited" && j.kind === "agent")
    return j.agent?.state === "completed" && (j.agent.status ?? "done") === "done" ? "reussi" : "echec";
  if (j.state === "exited") return j.exit_code === 0 && !j.signal ? "reussi" : "echec";
  if (j.state === "killed") return "arrete";
  return j.state === "lost" ? "perdu" : "echec";
}

/** « 10 min 03 s », « 42 s », « 1 h 02 min » ; vide si la durée est inconnue. */
export function dureeFr(secondes: number | null | undefined): string {
  if (secondes == null || !Number.isFinite(secondes) || secondes < 0) return "";
  const s = Math.floor(secondes);
  if (s < 60) return `${s} s`;
  const pad = (n: number): string => String(n).padStart(2, "0");
  if (s < 3600) return `${Math.floor(s / 60)} min ${pad(s % 60)} s`;
  return `${Math.floor(s / 3600)} h ${pad(Math.floor((s % 3600) / 60))} min`;
}

/** Durée d'un job : écoulée depuis le départ s'il tourne, sinon totale. */
export function dureeJob(j: ResumeJob, maintenantS: number): string {
  if (j.started_at == null) return "";
  return dureeFr((j.ended_at ?? maintenantS) - j.started_at);
}

/** Déclencheur armé en français : « exit » devient « fin du programme ». */
export function libelleArme(entree: string): string {
  const [type = "", ...reste] = entree.split(":");
  const arg = reste.join(":");
  switch (type) {
    case "exit":
      return "fin du programme";
    case "match":
      return `texte « ${arg} »`;
    case "regex":
      return `motif /${arg}/`;
    case "port":
      return `port ${arg}`;
    case "file":
      return `fichier ${arg}`;
    case "idle":
      return `silence ${arg} s`;
    case "timeout":
      return `après ${arg} s`;
    default:
      return entree;
  }
}

// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/jobs/jobs.ts — état des tâches de fond du chat : listes, file de réveil et réveils prévus (suivis en direct), SSE `chat_job` / `chat_wake`, arrêt, interrupteur, ping de saisie. */
import type { ReponseArretJobs, ReponseJobs, ResumeJob, ResumeReveil } from "@elpis/contracts";
import { ref, watch } from "vue";
import type { Ref } from "vue";

import type { ChatJobData, ChatWakeData } from "../../auth/sse-systeme";
import { maintenantServeurS } from "../../../platform/horloge";
import type { ClientHttp } from "../../../platform/http/client";
import { messageEchec } from "../../../platform/http/resultat";
import type { ApiResult } from "../../../platform/http/resultat";

import { arreterJobs, chargerJobs, reglerReveil, signalerSaisie } from "./client";
import type { CorpsArret } from "./client";
import { jobActif } from "./format";

export type PorteeJobs = "chat" | "all";

interface RefsJobs {
  readonly currentChatId: Ref<unknown>;
  readonly inputMessage: Ref<string>;
  readonly isStreaming: Ref<boolean>;
  /** Questionnaire ouvert ou avec des réponses : compte comme une saisie en cours. */
  readonly questionnaireActif?: Ref<boolean>;
}

export interface CtxJobs {
  http: ClientHttp;
  showToast(message: string, type?: string): void;
  openConfirm(titre: string, texte?: string, danger?: boolean, libelle?: string): Promise<boolean>;
  openInEditor?: (chemin: string) => unknown;
  loadChat(id: string, opts?: { force?: boolean; noAttach?: boolean }): Promise<unknown>;
  reattachOrFollow(id: string, reveil?: ResumeReveil): Promise<void>;
}

interface ResultatJobs {
  ok: boolean;
  msg: string;
  info?: boolean;
}

/** Ce que les commandes `/jobs` lisent du module. */
export interface JobsSlash {
  lister(portee: PorteeJobs): Promise<ResultatJobs>;
  arreter(cible: string): Promise<ResultatJobs>;
  ids(): ValeurId[];
  actualiser(): void;
}

interface ValeurId {
  value: string;
  label: string;
}

const PING_MS = 10_000;
const MESSAGE_ARRET = "Arrêt impossible.";
const STOP_UNCONFIRMED = "Arrêt non confirmé : vérifiez la liste ou demandez à votre administrateur.";
const RE_ID = /^j-[0-9a-f]{8}$/;

const idServeur = (id: unknown): string | null => {
  const s = typeof id === "string" ? id : "";
  return s && !s.startsWith("__") ? s : null;
};

const pluriel = (n: number, un: string, plusieurs: string): string => `${n} ${n > 1 ? plusieurs : un}`;

/** Remplace ou ajoute un job (le plus récent d'abord), dans une liste fraîche. */
function fusionner(liste: readonly ResumeJob[], job: ResumeJob): ResumeJob[] {
  const reste = liste.filter((j) => j.id !== job.id);
  return [job, ...reste].sort((a, b) => b.created_at - a.created_at);
}

export function creerJobs(refs: RefsJobs, ctx: CtxJobs) {
  const { currentChatId, inputMessage, isStreaming, questionnaireActif } = refs;
  const jobsChat = ref<ResumeJob[]>([]);
  const jobsTous = ref<ResumeJob[]>([]);
  const ouvert = ref(false);
  const fileReveil = ref<ReponseJobs["wake_queue"]>([]);
  const reveilEnCours = ref<ReponseJobs["wake_running"]>([]);
  // Tâches de la conversation affichée dont le réveil est en route : fin vue en direct avec des événements à remettre, réveil en file ou en cours.
  const reveilsPrevus = ref<string[]>([]);
  const reveilDesactive = ref(false);
  const limites = ref({ chat: 3, compte: 5 });
  let relirePour: string | null = null;
  let generation = 0;

  const chatCourant = (): string | null => idServeur(currentChatId.value);

  function appliquer(rep: ReponseJobs, tous: boolean): void {
    if (tous) jobsTous.value = rep.jobs;
    else {
      jobsChat.value = rep.jobs;
      if (rep.wake_disabled !== undefined) reveilDesactive.value = rep.wake_disabled;
    }
    fileReveil.value = rep.wake_queue;
    reveilEnCours.value = rep.wake_running;
    limites.value = { chat: rep.max_per_chat, compte: rep.max_per_user };
  }

  /** Relit la liste de la conversation. */
  async function recharger(): Promise<void> {
    const mien = ++generation;
    const id = chatCourant();
    if (!id) {
      jobsChat.value = [];
      reveilDesactive.value = false;
    } else {
      const rep = await chargerJobs(ctx.http, id);
      if (mien === generation && rep && id === chatCourant()) appliquer(rep, false);
    }
  }

  async function chargerTous(): Promise<void> {
    const rep = await chargerJobs(ctx.http, null);
    if (rep) appliquer(rep, true);
  }

  function prevoir(ids: readonly string[], oui: boolean): void {
    const reste = reveilsPrevus.value.filter((id) => !ids.includes(id));
    if (oui) reveilsPrevus.value = [...reste, ...ids];
    else if (reste.length !== reveilsPrevus.value.length) reveilsPrevus.value = reste;
  }

  function surChatJob(d: ChatJobData): void {
    jobsTous.value = fusionner(jobsTous.value, d.job);
    if (d.chat_id === chatCourant()) {
      jobsChat.value = fusionner(jobsChat.value, d.job);
      // Fin réveillante (un arrêt par l'utilisateur ne réveille jamais) : le core décide du réveil après sa fenêtre de calme.
      const j = d.job;
      if (j.pending_events === 0) prevoir([j.id], false);
      else if (!jobActif(j) && j.wake && j.state !== "killed") prevoir([j.id], true);
    }
  }

  /** File de réveil du compte et réveils en cours tenus à jour par `chat_wake`, sans relire la liste. */
  function suivreFile(d: ChatWakeData): void {
    const autres = <T extends { chat_id: string }>(l: readonly T[]): T[] =>
      l.filter((x) => x.chat_id !== d.chat_id);
    const t = maintenantServeurS();
    const base = { chat_id: d.chat_id, chat_title: d.chat_title };
    fileReveil.value =
      d.status === "queued"
        ? [...autres(fileReveil.value), { ...base, since: t, events: d.wake.events.length }]
        : autres(fileReveil.value);
    reveilEnCours.value =
      d.status === "started" && d.run_id
        ? [...autres(reveilEnCours.value), { ...base, run_id: d.run_id, started_at: t }]
        : autres(reveilEnCours.value);
  }

  function surChatWake(d: ChatWakeData): void {
    const courant = d.chat_id === chatCourant();
    suivreFile(d);
    if (courant)
      prevoir(
        d.wake.events.map((e) => e.job_id),
        d.status === "queued" || d.status === "started",
      );
    if (d.status === "started" && courant) {
      void ctx.reattachOrFollow(d.chat_id, d.wake);
    } else if (d.status === "done" && courant) {
      if (isStreaming.value) relirePour = d.chat_id;
      else void ctx.loadChat(d.chat_id, { force: true, noAttach: true });
    }
    if (ouvert.value) void recharger();
  }

  watch(isStreaming, (v) => {
    if (v || !relirePour) return;
    const id = relirePour;
    relirePour = null;
    if (id === chatCourant()) void ctx.loadChat(id, { force: true, noAttach: true });
  });

  watch(currentChatId, () => {
    jobsChat.value = [];
    reveilsPrevus.value = [];
    reveilDesactive.value = false;
    void recharger();
  });

  function basculer(v?: boolean): void {
    ouvert.value = v ?? !ouvert.value;
    if (ouvert.value) void recharger();
  }

  // `/jobs` ouvre le dock de la conversation ; `/jobs all` ne fait que compter sur le compte.
  async function listerParCommande(p: PorteeJobs): Promise<ResultatJobs> {
    if (p === "chat" && !chatCourant())
      return {
        ok: true,
        info: true,
        msg: "Aucune tâche de fond : la conversation n'est pas encore enregistrée.",
      };
    if (p === "all") {
      await chargerTous();
      const n = jobsTous.value.filter(jobActif).length;
      const q = fileReveil.value.length;
      return {
        ok: true,
        info: true,
        msg: `${pluriel(n, "tâche active", "tâches actives")} sur le compte, ${pluriel(q, "réveil en attente", "réveils en attente")}.`,
      };
    }
    ouvert.value = true;
    await recharger();
    const n = jobsChat.value.filter(jobActif).length;
    return {
      ok: true,
      info: true,
      msg: `${pluriel(n, "tâche de fond active", "tâches de fond actives")} dans cette conversation.`,
    };
  }

  /** Demande l'arrêt puis relit les listes ; nul si la route a échoué. */
  async function lancerArret(corps: CorpsArret): Promise<ApiResult<ReponseArretJobs>> {
    const rep = await arreterJobs(ctx.http, corps);
    if (rep.type === "ok") void recharger();
    return rep;
  }

  function annoncerArret(r: ApiResult<ReponseArretJobs>): void {
    if (r.type !== "ok") {
      const message = messageEchec(r, MESSAGE_ARRET, { unconfirmed: STOP_UNCONFIRMED });
      if (message !== null) ctx.showToast(message, "error");
      return;
    }
    const rep = r.valeur;
    if (rep.not_found.length) ctx.showToast(`Tâche introuvable : ${rep.not_found.join(", ")}`, "error");
    else ctx.showToast(pluriel(rep.stopped.length, "tâche arrêtée", "tâches arrêtées"), "success");
  }

  async function arreterUn(id: string): Promise<void> {
    annoncerArret(await lancerArret({ ids: [id] }));
  }

  /** Après une seule confirmation : les tâches de fond de la conversation, et les agents du tour que le dock arrête avec elles. */
  async function toutArreter(agents = 0, arreterAgents?: () => void): Promise<void> {
    const id = chatCourant();
    const n = id ? jobsChat.value.filter(jobActif).length : 0;
    if (!n && !agents) return;
    const texte = agents
      ? `À arrêter : ${pluriel(agents, "agent", "agents")}${n ? " et " + pluriel(n, "tâche de fond", "tâches de fond") : ""}.`
      : `${pluriel(n, "tâche de fond sera arrêtée", "tâches de fond seront arrêtées")}.`;
    if (!(await ctx.openConfirm("Tout arrêter ?", texte, true, "Arrêter"))) return;
    arreterAgents?.();
    if (n && id) annoncerArret(await lancerArret({ chat_id: id }));
  }

  /** Commandes `/jobs stop` : le résultat est rendu par la commande, sans toast propre. */
  async function arreterParCommande(cible: "all" | string): Promise<ResultatJobs> {
    const id = chatCourant();
    if (cible === "all" && !id)
      return { ok: true, info: true, msg: "Aucune tâche de fond dans une conversation non enregistrée." };
    const r = await lancerArret(cible === "all" ? { chat_id: id as string } : { ids: [cible] });
    if (r.type !== "ok")
      return {
        ok: false,
        msg: messageEchec(r, MESSAGE_ARRET, { unconfirmed: STOP_UNCONFIRMED }) ?? MESSAGE_ARRET,
      };
    const rep = r.valeur;
    if (rep.not_found.length) return { ok: false, msg: `Tâche introuvable : ${rep.not_found.join(", ")}` };
    return { ok: true, msg: pluriel(rep.stopped.length, "tâche arrêtée", "tâches arrêtées") + "." };
  }

  async function basculerReveil(): Promise<void> {
    const id = chatCourant();
    if (!id) return;
    const voulu = !reveilDesactive.value;
    const r = await reglerReveil(ctx.http, id, voulu);
    if (r.type === "ok") reveilDesactive.value = r.valeur;
    else {
      const message = messageEchec(
        r,
        "Réglage du réveil impossible. Réessayez, ou demandez à votre administrateur si le problème persiste.",
      );
      if (message !== null) ctx.showToast(message, "error");
    }
  }

  function ouvrirJournal(job: ResumeJob): void {
    const chemin = job.log.startsWith("/") ? job.log : "/work/" + job.log.replace(/^\.?\//, "");
    ctx.openInEditor?.(chemin);
  }

  /** Jobs actifs d'une conversation (confirmation de suppression) ; la liste du compte sert aux suppressions groupées. */
  async function compterActifs(chatIds: readonly string[]): Promise<number> {
    const ids = new Set(chatIds);
    const rep = await chargerJobs(ctx.http, null);
    return rep ? rep.jobs.filter((j) => jobActif(j) && ids.has(j.chat_id)).length : 0;
  }

  let derniereActualisation = 0;
  /** Relecture déclenchée par la frappe : au plus une toutes les 3 s. */
  function actualiserLimite(): void {
    const t = Date.now();
    if (t - derniereActualisation < 3000) return;
    derniereActualisation = t;
    void Promise.all([recharger(), chargerTous()]);
  }

  /** Ids actifs proposés par la cascade de `/jobs stop`. */
  function idsActifs(): ValeurId[] {
    const src = jobsTous.value.length ? jobsTous.value : jobsChat.value;
    return src.filter(jobActif).map((j) => ({ value: j.id, label: j.label || j.command }));
  }

  // Saisie en cours : le core diffère les réveils tant que le brouillon n'est pas vide.
  let minuterieSaisie: ReturnType<typeof setInterval> | null = null;
  function pingSaisie(): void {
    const id = chatCourant();
    if (id) void signalerSaisie(ctx.http, id);
  }
  function arreterPing(): void {
    if (minuterieSaisie) clearInterval(minuterieSaisie);
    minuterieSaisie = null;
  }
  const saisieEnCours = (): boolean => !!inputMessage.value.trim() || !!questionnaireActif?.value;
  watch([inputMessage, currentChatId, () => !!questionnaireActif?.value], () => {
    if (!saisieEnCours()) {
      arreterPing();
      return;
    }
    if (minuterieSaisie) return;
    pingSaisie();
    minuterieSaisie = setInterval(() => {
      if (!saisieEnCours()) arreterPing();
      else pingSaisie();
    }, PING_MS);
  });

  function reinitialiser(): void {
    arreterPing();
    jobsChat.value = [];
    jobsTous.value = [];
    fileReveil.value = [];
    reveilEnCours.value = [];
    reveilsPrevus.value = [];
    ouvert.value = false;
  }

  return {
    jobsChat,
    jobsOuvert: ouvert,
    jobsFileReveil: fileReveil,
    jobsReveilEnCours: reveilEnCours,
    jobsReveilsPrevus: reveilsPrevus,
    jobsReveilDesactive: reveilDesactive,
    jobsLimites: limites,
    jobsRecharger: recharger,
    jobsSurChatJob: surChatJob,
    jobsSurChatWake: surChatWake,
    jobsBasculer: basculer,
    jobsArreter: arreterUn,
    jobsToutArreter: toutArreter,
    jobsSlash: {
      lister: listerParCommande,
      arreter: arreterParCommande,
      ids: idsActifs,
      actualiser: actualiserLimite,
    } satisfies JobsSlash,
    jobsBasculerReveil: basculerReveil,
    jobsOuvrirJournal: ouvrirJournal,
    jobsCompterActifs: compterActifs,
    jobsIdsActifs: idsActifs,
    jobsReinitialiser: reinitialiser,
    jobsEstId: (s: string): boolean => RE_ID.test(s),
  };
}

// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/history/historique.ts — conversations enregistrées : liste, nouveau chat, chargement (jetons de chargement et de session, lecture gardée affichée d'abord), archivage et renommage optimistes, suppression annulable, actions groupées. */
import { schemaErreurTour, schemaMetaOutils, schemaResumeReveil } from "@elpis/contracts";
import type { MetaOutils } from "@elpis/contracts";
import type { Ref } from "vue";
import { z } from "zod";

import { copyImageFields } from "../../images/formats.ts";
import { lireBilanTache } from "../tools/bilan-tache.ts";
import { parseToolHistorySegments } from "../tools/segments.ts";
import { sourcesRagValides } from "../../rag/sources.ts";
import {
  chatEnOuverture,
  conversationGardee,
  garderConversation,
  oublierConversation,
  oublierPrecharge,
  reprendrePrecharge,
  urlChat,
} from "./ouverture";
import type { VueFabrique } from "./recherche";
import type { ClientHttp } from "../../../platform/http/client";
import { messageEchec } from "../../../platform/http/resultat";
import type { ApiResult, OptionsMessage } from "../../../platform/http/resultat";
import { journal } from "../../../platform/journal";
import { capturerSession } from "../../auth/garde-session";

export interface ResumeChat {
  id: string;
  title: string;
  [cle: string]: unknown;
}

export type Message = Record<string, unknown>;

export interface RefsHistorique {
  messages: Ref<readonly Message[]>;
  currentChatId: Ref<string | null>;
  currentChatTitle: Ref<string>;
  currentView: Ref<string>;
  isStreaming: Ref<boolean>;
  isUserScrolling: Ref<boolean>;
  chats: Ref<ResumeChat[]>;
  inputRef: Ref<HTMLTextAreaElement | null>;
  attachedFiles?: Ref<unknown[]>;
  user?: Ref<unknown>;
}

interface OptionsToast {
  duration?: number;
  actionLabel?: string;
  onAction?: () => void;
  onExpire?: () => void | Promise<void>;
}

interface CtxHistorique {
  http: ClientHttp;
  showToast(message: string, type?: string, options?: OptionsToast): void;
  openConfirm(
    titre: string,
    texte?: string,
    danger?: boolean,
    libelle?: string,
    annuler?: string,
    suite?: Promise<string>,
  ): Promise<boolean>;
  openPrompt(titre: string, valeur?: string): Promise<string | null>;
  showSidebar: Ref<boolean>;
  clearSavedSession?: () => void;
  announce?: (message: string) => void;
}

interface StatutGeneration {
  generation_running?: boolean;
  resumable?: boolean;
  run_id?: string;
}

type Rappel = (...args: never[]) => unknown;

export interface DepsHistorique {
  detachFromStream(): void;
  stopRunForChat?: ((id: string) => unknown) | null;
  attachRun?: (id: string, statut: StatutGeneration) => unknown;
  followRun?: (id: string, opts: { silent: boolean }) => unknown;
  _parseFileBlocks(contenu: unknown): { files?: unknown; displayContent?: unknown };
  scrollToBottom(force?: boolean): void;
  settleScrollBottom?: () => void;
  _revokeAllWebShotBlobs(): void;
  _vsReset(): void;
  _vsInitTail(n: number): void;
  clearChartInstances?: Rappel;
  resetDiffCardState?: Rappel;
  resetMessageSearch?: Rappel;
  cancelEditMessage?: Rappel;
  setTodoList?: (taches: readonly unknown[]) => void;
  applyChatTools?: (outils: unknown) => void;
  defaultToolKeys?: () => unknown;
  resetSlash?: Rappel;
  applyChatPlanMode?: (actif: unknown) => void;
  applyChatRag?: (rag: unknown) => void;
  /** Secrets attachés de la conversation chargée (`secrets` : ids), ou aucun pour un chat neuf. */
  applyChatSecrets?: (ids: unknown, chatId: string) => void;
  applyChatCtxUsage?: (usage: unknown, id: string) => void;
  clearPinnedSkills?: Rappel;
  resetAskUser?: Rappel;
  closeTaskModal?: Rappel;
  resetImageCompose?: Rappel;
  compterJobsActifs?: (chatIds: readonly string[]) => Promise<number>;
  [cle: string]: unknown;
}

interface GlobalsHistorique {
  __ADMIN_ONLY_MODE__?: boolean;
}

interface HistoriqueChat {
  loadChatsList(): Promise<void>;
  startNewChat(): Promise<void>;
  loadChat(id: string, opts?: { force?: boolean; noAttach?: boolean }): Promise<void>;
  archiveChat(id: string): Promise<void>;
  renameChat(id: string, ancien: string): Promise<void>;
  _doRenameChat(id: string, titre: string): Promise<boolean>;
  deleteChat(id: string): Promise<void>;
  chatSelectMode: Ref<boolean>;
  chatSelected: Ref<string[]>;
  toggleChatSelectMode(): void;
  toggleChatSelect(id: string): void;
  bulkArchiveChats(): Promise<void>;
  bulkDeleteChats(): Promise<void>;
}

// `globalThis` plutôt que `window` : le module se charge aussi dans Node (harnais des scripts historiques).
const globaux = (): GlobalsHistorique & Partial<Pick<Window, "innerWidth" | "addEventListener">> =>
  globalThis as unknown as GlobalsHistorique;
/** Attente au-delà de laquelle la suppression se confirme sans le nombre de tâches de fond (elle les arrête de toute façon). */
export const DELAI_TACHES_MS = 3000;
// Une seule écoute du déchargement par page, quel que soit le nombre d'historiques créés.
let dechargementEcoute = false;
const etroit = (): boolean => (globaux().innerWidth ?? 1024) < 1024;

function appeler(f: Rappel | null | undefined): void {
  if (typeof f !== "function") return;
  try {
    (f as () => unknown)();
  } catch (err) {
    journal.debug("[chat] sub-module reset failed", err);
  }
}

function enregistrement(x: unknown): x is Message {
  return !!x && typeof x === "object";
}

/** Contenu multimodal persisté → texte et images, comme à l'envoi. */
function contenuEtImages(m: Message): { contenu: unknown; images: unknown[] | null } {
  let images = Array.isArray(m.images) && m.images.length ? (m.images as unknown[]) : null;
  const brut = m.content;
  if (!Array.isArray(brut)) return { contenu: brut, images };
  if (!images) {
    const extraites = brut
      .filter(
        (p): p is { image_url: { url: string } } =>
          enregistrement(p) && p.type === "image_url" && enregistrement(p.image_url) && !!p.image_url.url,
      )
      .map((p) => ({ dataUrl: p.image_url.url }));
    if (extraites.length) images = extraites;
  }
  const texte: unknown = brut.find((p) => enregistrement(p) && p.type === "text");
  const contenu = enregistrement(texte) && typeof texte.text === "string" ? texte.text : "";
  return { contenu, images };
}

/** Pseudo-étapes « compression du contexte » d'un tour, replacées après les appels du round où elles ont eu lieu. */
function placerCompactions(msg: Message, compactions: readonly unknown[]): void {
  const etapes = [...((msg.toolSteps as Message[] | undefined) ?? [])];
  const segs = Array.isArray(msg.segTexts) && msg.segTexts.length ? msg.segTexts : [""];
  for (const c of compactions) {
    if (!enregistrement(c)) continue;
    const r = Number(c.round) || 0;
    const pos = etapes.findIndex(
      (s) => s._kind !== "compression" && typeof s.round === "number" && s.round >= r,
    );
    const ou = pos < 0 ? etapes.length : pos;
    const prec = etapes[ou - 1];
    const avant = Number(c.tokens_before) || 0;
    etapes.splice(ou, 0, {
      _kind: "compression",
      name: "context_compress",
      status: "done",
      seg: prec ? (prec.seg as number) || 0 : 0,
      path: c.path || "",
      reason: c.reason || "",
      threshold: c.threshold || 0,
      ctx_size: c.ctx_size || 0,
      args: null,
      result: null,
      stats: { ...c, ratio: avant ? (Number(c.tokens_after) || 0) / avant : 0 },
    });
  }
  msg.toolSteps = etapes;
  if (!(Array.isArray(msg.segTexts) && msg.segTexts.length)) msg.segTexts = segs;
}

/** Captures du navigateur restituées depuis `tool_meta` : l'image est relue sur le serveur (elle peut avoir expiré). */
export function capturesRestituees(etapes: readonly Message[], meta: MetaOutils): Message[] {
  const out: Message[] = [];
  etapes.forEach((st, i) => {
    const m = typeof st.callId === "string" ? meta.steps[st.callId] : undefined;
    if (!m?.shot) return;
    out.push({
      blobUrl: null,
      serverUrl: m.shot,
      tool: st.name,
      stepIdx: i,
      step: m.shot_step ?? out.length + 1,
      pending: false,
    });
  });
  return out;
}

/** Messages persistés → messages affichés, gelés (Vue ne les rend pas réactifs ; `_patch` remplace l'objet à son index). */
export function construireMessages(
  bruts: readonly Message[],
  parseFileBlocks: DepsHistorique["_parseFileBlocks"],
): Message[] {
  let historiquePrecedent: unknown = null;
  return bruts.map((m) => {
    const { contenu, images } = contenuEtImages(m);
    const fichiers = m.role === "user" ? parseFileBlocks(contenu) : {};
    const msg: Message = {
      role: m.role,
      content: contenu,
      metrics: m.metrics,
      isError: m.isError,
      thinking: m.role === "assistant" && typeof m.thinking === "string" ? m.thinking : "",
      thinkingOpen: false,
      files: fichiers.files,
      displayContent: fichiers.displayContent,
    };
    if (images && images.length) msg.images = images;
    if (m.role === "user" && m.origin === "job_wake") {
      msg.origin = "job_wake";
      const wake = schemaResumeReveil.safeParse(m.wake);
      if (wake.success) msg.wake = wake.data;
    }
    if (m.role === "notice") {
      msg.kind = m.kind || "compaction";
      msg.ts = m.ts || null;
      msg.tokens_after = m.tokens_after || null;
      msg.summary = m.summary || "";
    }
    if (m.tool_history) msg.tool_history = m.tool_history;
    if (m.tool_history_delta) msg.tool_history_delta = true;
    const lue = m.role === "assistant" && m.tool_meta ? schemaMetaOutils.safeParse(m.tool_meta) : null;
    const meta = lue?.success ? lue.data : null;
    if (meta) {
      msg.tool_meta = meta;
      msg.thinking = meta.tail?.think ?? "";
      if (typeof meta.tail?.think_ms === "number") msg._thinkingMs = meta.tail.think_ms;
    }
    if (m.role === "assistant" && Array.isArray(m.tool_history) && m.tool_history.length) {
      const segs = parseToolHistorySegments(m.tool_history, {
        prevHistory: historiquePrecedent,
        delta: !!m.tool_history_delta,
        finalContent: (typeof contenu === "string" ? contenu : "") || "",
        meta,
      });
      if (segs && segs.toolSteps.length) {
        msg.toolSteps = segs.toolSteps;
        msg.segTexts = segs.segTexts;
        const captures = meta ? capturesRestituees(segs.toolSteps as unknown as Message[], meta) : [];
        if (captures.length) {
          msg.webScreenshots = captures;
          msg.webScreenshotIdx = null;
          msg.webScreenshotExpanded = false;
        }
      }
      historiquePrecedent = m.tool_history;
    }
    if (m.isTruncated) msg.isTruncated = m.isTruncated;
    if (m.toolLoopTruncated) msg.toolLoopTruncated = m.toolLoopTruncated;
    if (m.toolLoopStats) msg.toolLoopStats = m.toolLoopStats;
    if (m.thinkingTruncated && m.resume_thinking) {
      msg.thinking = msg.thinking || m.resume_thinking;
      msg.resume_thinking = m.resume_thinking;
      msg.thinkingTruncated = true;
    }
    if (Array.isArray(m.task_runs) && m.task_runs.length) {
      msg.taskRuns = m.task_runs.filter(enregistrement).map((r) => {
        const { harness, ...reste } = r;
        const bilan = lireBilanTache(harness);
        // `tokens` : contexte occupé seul ; la consommation (input/output/cache/think_tokens) reste telle qu'enregistrée.
        return {
          ...reste,
          ...(bilan ? { harness: bilan } : {}),
          ...(Number(r.context_tokens) > 0 ? { tokens: Number(r.context_tokens) } : {}),
        };
      });
    }
    if (m.errorMessage) msg.errorMessage = m.errorMessage;
    const erreur = m.role === "assistant" && m.error ? schemaErreurTour.safeParse(m.error) : null;
    if (erreur?.success) {
      msg.isError = true;
      msg.errorMessage = erreur.data.text;
      msg.errorDetail = erreur.data.detail;
      msg.errorKind = erreur.data.kind;
    }
    if (Array.isArray(m.files_changed) && m.files_changed.length) msg.files_changed = m.files_changed;
    if (Array.isArray(m.run_ids) && m.run_ids.length) msg.run_ids = m.run_ids;
    if (m.role === "assistant") {
      const sources = sourcesRagValides(m.rag_sources);
      if (sources.length) msg.rag_sources = sources;
    }
    if (m.role === "assistant" && Array.isArray(m.compactions) && m.compactions.length) {
      msg.compactions = m.compactions;
      placerCompactions(msg, m.compactions);
    }
    if (m.pruned) msg.pruned = m.pruned;
    copyImageFields(m, msg);
    return Object.freeze(msg);
  });
}

/** Corps JSON tolérant : un objet ou rien (la liste et les actions groupées lisent champ par champ). */
const schemaCorps = z.unknown();

function objetOuVide(corps: unknown): Record<string, unknown> {
  return enregistrement(corps) ? corps : {};
}

const PERSISTE = "Réessayez, ou demandez à votre administrateur si le problème persiste.";
/** End of the text of a mutation whose outcome is unknown (server failure, unreadable answer). */
const CHECK_LIST = " : vérifiez la liste ou demandez à votre administrateur.";

/** Toast d'échec d'un écran de l'historique : rien quand la session a pris fin ou que la réponse est périmée. */
function signaler(
  showToast: CtxHistorique["showToast"],
  r: ApiResult<unknown>,
  repli: string,
  opts: OptionsMessage = {},
): void {
  const message = messageEchec(r, repli, opts);
  if (message !== null) showToast(message, "error");
}

function objetJson(texte: string): Record<string, unknown> {
  const corps: unknown = JSON.parse(texte);
  return enregistrement(corps) ? corps : {};
}

/** Même contrat que l'ancien `setupChatHistory(vue, refs, ctx, deps)` de chat/_history.js. */
export function creerHistoriqueChat(
  vue: VueFabrique,
  refs: RefsHistorique,
  ctx: CtxHistorique,
  deps: DepsHistorique,
): HistoriqueChat {
  const { ref, nextTick } = vue;
  const {
    messages,
    currentChatId,
    currentChatTitle,
    currentView,
    isStreaming,
    isUserScrolling,
    chats,
    inputRef,
  } = refs;
  const user = refs.user ?? { value: null };
  const { http, showToast, openConfirm, openPrompt, showSidebar } = ctx;

  // Pièces jointes, édition, menus et questionnaire ne suivent pas vers une autre conversation ; la relecture de la même garde le questionnaire (réponses en cours).
  function remettreComposeur(memeChat: boolean): void {
    if (!memeChat && refs.attachedFiles) refs.attachedFiles.value = [];
    appeler(deps.cancelEditMessage);
    appeler(deps.resetSlash);
    appeler(deps.clearPinnedSkills);
    if (!memeChat) appeler(deps.resetAskUser);
    appeler(deps.closeTaskModal);
    if (!memeChat) appeler(deps.resetImageCompose);
  }

  function viderRendu(): void {
    deps._revokeAllWebShotBlobs();
    deps._vsReset();
    appeler(deps.clearChartInstances);
    appeler(deps.resetDiffCardState);
    appeler(deps.resetMessageSearch);
  }

  // Un seul avis tant que la liste n'a pas pu être relue (le sondage des runs la rappelle souvent).
  let listeSignalee = false;
  function signalerListeIllisible(r: ApiResult<unknown>): void {
    if (listeSignalee) return;
    const message = messageEchec(r, `La liste des conversations n'a pas pu être mise à jour. ${PERSISTE}`);
    if (message === null) return;
    listeSignalee = true;
    showToast(message, "error");
  }

  async function loadChatsList(): Promise<void> {
    if (globaux().__ADMIN_ONLY_MODE__) return;
    const r = await http.requete("/api/saved/chats?archived=0", {}, { schema: schemaCorps });
    if (r.type !== "ok") {
      if (r.type !== "perime" && r.type !== "annulation") signalerListeIllisible(r);
      return;
    }
    listeSignalee = false;
    const items = objetOuVide(r.valeur).items;
    chats.value = Array.isArray(items) ? (items as ResumeChat[]) : [];
    if (currentChatId.value) {
      const cur = chats.value.find((c) => c.id === currentChatId.value);
      if (cur) currentChatTitle.value = cur.title;
    }
  }

  // Jeton de chargement : seul le dernier chargement demandé (ou un « Nouveau chat ») écrit.
  let sequence = 0;
  // Fil posé par la dernière lecture : s'il a changé depuis (envoi, édition, flux), sa lecture gardée n'est plus juste.
  let affiche: { id: string; n: number; dernier: Message | undefined } | null = null;
  // Conversation affichée depuis sa lecture gardée et jeton de sa relecture au serveur, tant qu'elle n'a pas abouti.
  let aRelire: { id: string; seq: number } | null = null;
  vue.watch(
    () => user.value,
    (u) => {
      if (!u) oublierConversation();
    },
  );

  function quitterFil(): void {
    const a = affiche;
    const liste = messages.value;
    if (a && (isStreaming.value || liste.length !== a.n || liste[a.n - 1] !== a.dernier))
      oublierConversation(a.id);
  }

  async function startNewChat(): Promise<void> {
    currentView.value = "chat";
    sequence++;
    chatEnOuverture.value = null;
    oublierPrecharge();
    quitterFil();
    affiche = null;
    aRelire = null;
    deps.detachFromStream();
    viderRendu();
    remettreComposeur(false);
    messages.value = [];
    currentChatId.value = null;
    currentChatTitle.value = "";
    deps.setTodoList?.([]);
    deps.applyChatTools?.(typeof deps.defaultToolKeys === "function" ? deps.defaultToolKeys() : []);
    deps.applyChatPlanMode?.(false);
    deps.applyChatRag?.(null);
    deps.applyChatSecrets?.(null, "");
    isUserScrolling.value = false;
    try {
      ctx.clearSavedSession?.();
    } catch (err) {
      journal.debug("[chat] saved session not cleared", err);
    }
    if (etroit()) showSidebar.value = false;
    void nextTick(() => inputRef.value?.focus());
  }

  function sonderRun(id: string, seq: number, opts: { noAttach?: boolean } | undefined): void {
    void http
      .requete("/api/chat/" + encodeURIComponent(id) + "/generation-status", {}, { schema: schemaCorps })
      .then((r) => {
        const d = r.type === "ok" ? r.valeur : null;
        if (seq !== sequence || !enregistrement(d)) return;
        const statut = d as StatutGeneration;
        if (!statut.generation_running || currentChatId.value !== id || isStreaming.value) return;
        try {
          if (statut.resumable && statut.run_id && !opts?.noAttach && typeof deps.attachRun === "function")
            deps.attachRun(id, statut);
          else if (deps.followRun) deps.followRun(id, { silent: true });
        } catch (err) {
          journal.avertir("[chat] run follow failed", err);
        }
      });
  }

  /** Pose une conversation lue (réponse du serveur ou lecture gardée) ; `remplacer` remet d'abord le rendu à zéro. */
  function appliquer(id: string, d: Record<string, unknown>, remplacer: boolean): void {
    aRelire = null;
    if (remplacer) {
      deps.detachFromStream();
      viderRendu();
    }
    currentChatId.value = d.id as string;
    currentChatTitle.value = d.title as string;
    if (deps.setTodoList) {
      const taches = Array.isArray(d.todos) ? d.todos : [];
      const ouvertes = taches.some(
        (t) => enregistrement(t) && t.status !== "completed" && t.status !== "cancelled",
      );
      deps.setTodoList(ouvertes ? taches : []);
    }
    deps.applyChatTools?.(d.tools);
    deps.applyChatPlanMode?.(d.plan_mode);
    deps.applyChatRag?.(d.rag);
    deps.applyChatSecrets?.(d.secrets, d.id as string);
    const bruts = (Array.isArray(d.messages) ? d.messages : []).filter(
      (m): m is Message => enregistrement(m) && m.role !== "system",
    );
    const construits = construireMessages(bruts, deps._parseFileBlocks);
    // Fenêtre posée avant l'affectation : le premier calcul des lignes visibles est déjà le bon.
    deps._vsInitTail(construits.length);
    messages.value = construits;
    affiche = { id, n: construits.length, dernier: construits[construits.length - 1] };
    deps.applyChatCtxUsage?.(d.ctx_usage, d.id as string);
    if (etroit()) showSidebar.value = false;
    isUserScrolling.value = false;
    void nextTick(() => {
      deps.scrollToBottom(true);
      deps.settleScrollBottom?.();
    });
  }

  // Date de dernière modification que la liste connaît, ou null.
  function majListe(id: string): number | null {
    const maj = Number(chats.value.find((c) => String(c.id) === id)?.updated_at);
    return Number.isFinite(maj) ? maj : null;
  }

  async function loadChat(id: string, opts?: { force?: boolean; noAttach?: boolean }): Promise<void> {
    currentView.value = "chat";
    if (currentChatId.value === id && !opts?.force) {
      // Retour sur un aperçu dont la relecture a été dépassée (ouverture d'une autre) : il est relu.
      if (aRelire?.id === id && aRelire.seq !== sequence) return loadChat(id, { ...opts, force: true });
      if (chatEnOuverture.value !== null) {
        sequence++;
        chatEnOuverture.value = null;
      }
      return;
    }
    const seq = ++sequence;
    const generation = http.session.generation;
    const sessionVivante = capturerSession(http.session);
    const perime = (): boolean => seq !== sequence || !sessionVivante();
    const memeChat = currentChatId.value === id;
    if (!memeChat) quitterFil();
    // Lecture gardée : le fil s'affiche aussitôt, la réponse du serveur ne le remplace que s'il a changé.
    const apercu = memeChat ? null : conversationGardee(id, generation, majListe(id));
    chatEnOuverture.value = memeChat || apercu !== null ? null : id;
    deps.detachFromStream();
    if (memeChat) viderRendu();
    remettreComposeur(memeChat);
    try {
      if (apercu !== null) {
        appliquer(id, objetJson(apercu), true);
        aRelire = { id, seq };
      }
      const r = await (reprendrePrecharge(id, generation) ?? http.texte(urlChat(id)));
      if (perime()) return;
      if (r.type === "ok") {
        const texte = r.valeur;
        if (texte !== apercu) {
          // Un envoi parti depuis l'aperçu garde son fil : la conversation sera relue au prochain retour.
          if (apercu !== null && isStreaming.value) {
            oublierConversation(id);
            return;
          }
          const d = objetJson(texte);
          appliquer(id, d, !memeChat);
          garderConversation(id, generation, texte, Number(d.updated_at));
        }
        sonderRun(id, seq, opts);
      } else if (r.type === "requete" && r.statut === 404) {
        oublierConversation(id);
        showToast("Cette conversation n’existe plus.", "error");
        if (apercu !== null) void startNewChat();
        void loadChatsList();
      } else {
        signaler(showToast, r, `Conversation impossible à charger. ${PERSISTE}`, {
          reseau: "Conversation impossible à charger : serveur injoignable — réessayez.",
        });
      }
    } catch {
      if (perime()) return;
      showToast(
        "Conversation illisible — son contenu est corrompu ou " + "la réponse du serveur est incomplète.",
        "error",
      );
    } finally {
      if (seq === sequence) chatEnOuverture.value = null;
      if (aRelire?.seq === seq && !perime()) aRelire = null;
    }
  }

  /** Unarchives after « Annuler »: the row comes back, or the list is reloaded on a refusal; nothing under another session than the archiving one. */
  async function desarchiver(
    ids: readonly string[],
    remettre: () => void,
    sessionAlive: () => boolean,
  ): Promise<void> {
    if (!sessionAlive()) return;
    const reponses = await Promise.all(
      ids.map((i) => http.requete("/api/saved/chats/" + i + "/unarchive", { method: "POST" })),
    );
    if (!sessionAlive()) return;
    if (reponses.every((r) => r.type === "ok")) {
      remettre();
      showToast(ids.length > 1 ? "Conversations restaurées" : "Conversation restaurée");
    } else {
      void loadChatsList();
      const echec = reponses.find((r) => r.type !== "ok");
      signaler(showToast, echec ?? { type: "reseau", raison: "" }, "Restauration impossible", {
        unconfirmed: "Restauration non confirmée" + CHECK_LIST,
      });
    }
  }

  // Réversible et optimiste : la ligne part tout de suite, « Annuler » le défait, un refus du serveur la remet.
  async function archiveChat(id: string): Promise<void> {
    if (!id) return;
    const sessionAlive = capturerSession(http.session);
    const idStr = String(id);
    const idx = chats.value.findIndex((c) => String(c.id) === idStr);
    const retire = idx >= 0 ? (chats.value[idx] as ResumeChat) : null;
    const remettre = (): void => {
      if (retire && !chats.value.some((c) => String(c.id) === idStr))
        chats.value.splice(Math.min(idx, chats.value.length), 0, retire);
    };
    const etaitCourant = String(currentChatId.value) === idStr;
    const envoi = http.requete("/api/saved/chats/" + id + "/archive", { method: "POST" });
    if (idx >= 0) chats.value.splice(idx, 1);
    if (etaitCourant) void startNewChat();
    showToast(retire?.title ? `« ${retire.title} » archivée` : "Conversation archivée", "success", {
      duration: 6000,
      actionLabel: "Annuler",
      onAction: () =>
        void envoi.then((r) => (r.type === "ok" ? desarchiver([idStr], remettre, sessionAlive) : undefined)),
    });
    const resultat = await envoi;
    if (resultat.type === "ok" || !sessionAlive()) return;
    remettre();
    // Rouverte seulement si l'on est encore sur le chat vierge ouvert par l'archivage.
    const vierge =
      currentChatId.value === null && !messages.value.length && !refs.attachedFiles?.value.length;
    if (etaitCourant && vierge && !isStreaming.value) void loadChat(idStr);
    signaler(showToast, resultat, "Archivage impossible", {
      unconfirmed: "Archivage non confirmé" + CHECK_LIST,
    });
  }

  // Optimiste : le titre change tout de suite et revient si le serveur refuse (sauf s'il a changé entre-temps).
  async function _doRenameChat(id: string, nouveau: string): Promise<boolean> {
    const title = (nouveau || "").trim();
    if (!title) return false;
    const chat = chats.value.find((c) => String(c.id) === String(id));
    const avant = chat?.title;
    const courant = String(currentChatId.value) === String(id);
    const avantCourant = currentChatTitle.value;
    oublierConversation(String(id));
    if (chat) chat.title = title;
    if (courant) currentChatTitle.value = title;
    const r = await http.requete("/api/saved/chats/" + id, { method: "PATCH" }, { json: { title } });
    if (r.type === "ok") return true;
    if (chat && avant !== undefined && chat.title === title) chat.title = avant;
    if (courant && currentChatTitle.value === title) currentChatTitle.value = avantCourant;
    signaler(showToast, r, "Renommage impossible", { unconfirmed: "Renommage non confirmé" + CHECK_LIST });
    return false;
  }

  async function renameChat(id: string, ancien: string): Promise<void> {
    const title = await openPrompt("Renommer la conversation", ancien);
    if (!title || !title.trim()) return;
    await _doRenameChat(id, title);
  }

  // Suppressions en attente du toast d'annulation : envoyées au déchargement de la page (keepalive).
  const suppressionsEnAttente = new Set<string>();
  const g = globaux();
  if (!dechargementEcoute && typeof g.addEventListener === "function") {
    dechargementEcoute = true;
    g.addEventListener("beforeunload", () => {
      for (const pid of suppressionsEnAttente) {
        void http.requete("/api/saved/chats/" + pid, { method: "DELETE", keepalive: true });
      }
      suppressionsEnAttente.clear();
    });
  }

  // « N tâches de fond seront arrêtées » : note de la confirmation, lue après son ouverture, attendue 3 s au plus.
  async function avertissementJobs(ids: readonly string[]): Promise<string> {
    let minuteur: ReturnType<typeof setTimeout> | undefined;
    const delai = new Promise<number>((r) => (minuteur = setTimeout(() => r(0), DELAI_TACHES_MS)));
    const compte = Promise.resolve(deps.compterJobsActifs?.(ids) ?? 0).catch((err: unknown) => {
      journal.avertir("[chat] active jobs count failed", err);
      return 0;
    });
    const n = await Promise.race([compte, delai]);
    clearTimeout(minuteur);
    return n > 0 ? `${n} ${n > 1 ? "tâches de fond seront arrêtées" : "tâche de fond sera arrêtée"}.` : "";
  }

  async function deleteChat(id: string): Promise<void> {
    if (!id) return;
    // Irréversible une fois le toast passé : la confirmation reste.
    if (
      !(await openConfirm(
        "Supprimer la conversation ?",
        "Vous pourrez l’annuler quelques secondes.",
        true,
        "Supprimer",
        undefined,
        avertissementJobs([String(id)]),
      ))
    )
      return;
    const idStr = String(id);
    if (typeof deps.stopRunForChat === "function") {
      try {
        deps.stopRunForChat(idStr);
      } catch (err) {
        journal.debug("[chat] run stop failed", err);
      }
    }
    const idx = chats.value.findIndex((c) => String(c.id) === idStr);
    if (idx < 0) return;
    const retire = chats.value[idx] as ResumeChat;
    oublierConversation(idStr);
    chats.value.splice(idx, 1);
    if (String(currentChatId.value) === idStr) void startNewChat();
    let annule = false;
    const sessionAlive = capturerSession(http.session);
    // Restauration par identité : la liste a pu changer pendant les 5 s du toast.
    const restaurer = (): void => {
      if (chats.value.some((c) => String(c.id) === idStr)) return;
      chats.value.splice(Math.min(idx, chats.value.length), 0, retire);
    };
    suppressionsEnAttente.add(idStr);
    showToast("Conversation supprimée", "success", {
      duration: 5000,
      actionLabel: "Annuler",
      onAction: () => {
        annule = true;
        suppressionsEnAttente.delete(idStr);
        if (!sessionAlive()) return;
        restaurer();
        showToast("Suppression annulée");
      },
      onExpire: async () => {
        if (annule) return;
        if (!sessionAlive()) {
          suppressionsEnAttente.delete(idStr);
          return;
        }
        const r = await http.requete("/api/saved/chats/" + id, { method: "DELETE" });
        if (r.type !== "ok" && sessionAlive()) {
          restaurer();
          signaler(showToast, r, "Échec de la suppression", {
            unconfirmed: "Suppression non confirmée" + CHECK_LIST,
          });
        }
        suppressionsEnAttente.delete(idStr);
      },
    });
  }

  const chatSelectMode = ref(false);
  const chatSelected = ref<string[]>([]);

  function toggleChatSelectMode(): void {
    chatSelectMode.value = !chatSelectMode.value;
    chatSelected.value = [];
  }

  function toggleChatSelect(id: string): void {
    const i = chatSelected.value.indexOf(id);
    if (i >= 0) chatSelected.value.splice(i, 1);
    else chatSelected.value.push(id);
  }

  function finirGroupe(message: string, type = "success", annuler?: () => void): void {
    if (message)
      showToast(message, type, annuler ? { duration: 6000, actionLabel: "Annuler", onAction: annuler } : {});
    ctx.announce?.(message || "");
    chatSelected.value = [];
    chatSelectMode.value = false;
  }

  // Action groupée : retrait optimiste, requête batch, liste relue du serveur en cas d'échec.
  async function groupe(
    ids: string[],
    route: string,
    cle: string,
    reussite: (n: number) => string,
    echec: string,
    unconfirmed: string,
    annuler?: () => void,
  ): Promise<void> {
    const ensemble = new Set(ids.map(String));
    for (const id of ensemble) oublierConversation(id);
    chats.value = chats.value.filter((c) => !ensemble.has(String(c.id)));
    if (ensemble.has(String(currentChatId.value))) void startNewChat();
    const r = await http.requete(route, { method: "POST" }, { json: { ids }, schema: schemaCorps });
    if (r.type === "ok") {
      const n = objetOuVide(r.valeur)[cle];
      finirGroupe(reussite(n != null ? Number(n) : ids.length), "success", annuler);
    } else {
      void loadChatsList();
      finirGroupe(messageEchec(r, echec, { unconfirmed }) ?? "", "error");
    }
  }

  async function bulkArchiveChats(): Promise<void> {
    const ids = chatSelected.value.slice();
    if (!ids.length) return;
    const sessionAlive = capturerSession(http.session);
    const avant = chats.value.slice();
    await groupe(
      ids,
      "/api/saved/chats/archive-batch",
      "archived",
      (n) => `${n} conversation(s) archivée(s)`,
      "Échec de l'archivage",
      "Archivage non confirmé" + CHECK_LIST,
      () =>
        void desarchiver(
          ids,
          () => {
            const presents = new Set(chats.value.map((c) => String(c.id)));
            chats.value = [
              ...chats.value,
              ...avant.filter((c) => ids.includes(String(c.id)) && !presents.has(String(c.id))),
            ];
          },
          sessionAlive,
        ),
    );
  }

  async function bulkDeleteChats(): Promise<void> {
    const ids = chatSelected.value.slice();
    if (!ids.length) return;
    if (
      !(await openConfirm(
        `Supprimer ${ids.length} conversation(s) ?`,
        "Cette action est irréversible.",
        true,
        "Supprimer",
        undefined,
        avertissementJobs(ids),
      ))
    )
      return;
    await groupe(
      ids,
      "/api/saved/chats/delete-batch",
      "deleted",
      (n) => `${n} conversation(s) supprimée(s)`,
      "Échec de la suppression",
      "Suppression non confirmée" + CHECK_LIST,
    );
  }

  return {
    loadChatsList,
    startNewChat,
    loadChat,
    archiveChat,
    renameChat,
    _doRenameChat,
    deleteChat,
    chatSelectMode,
    chatSelected,
    toggleChatSelectMode,
    toggleChatSelect,
    bulkArchiveChats,
    bulkDeleteChats,
  };
}

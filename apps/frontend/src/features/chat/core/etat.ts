// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/etat.ts — état du cœur du chat : refs lues par les gabarits (conversation, tour, outils, modèles, panneaux) et état interne du flux (tampons, minuteries, jetons de génération). */
import { computed, ref, shallowRef, watch } from "vue";

import type { EtatAssistant } from "./assistants.ts";
import type { MetaMoteur, SanteLlm } from "../models/modeles.ts";
import type { Objet, ResumeConversation } from "./types.ts";
import type { TacheSession } from "../tools/types.ts";

interface FileAttente {
  kind: string;
  model: string;
  loaded: unknown;
  position: number;
  active: number;
  est_ms: number;
  pct: number | null;
  stage: string;
  stages: unknown[];
  started_at: number;
}

interface StatutCompressionFlux {
  path: string;
  external: boolean;
  model: string;
  turns: number;
  tokens: number;
  ctx_size: number;
  pct: number;
  est_ms: number;
  started_at: number;
  msg_idx: number;
}

interface NoticeCompactage {
  state: string;
  chatId: string;
  pct?: number;
  reason?: string;
}

export interface Occupation {
  used: number;
  total: number;
  pct: number;
  persisted?: boolean;
}

interface LigneDirect {
  model: string;
  sec: number;
  secLabel: string;
  tokPerSec: number | null;
  ctxLabel: string;
  pct: number;
  part: number;
}

export interface QuestionAsk {
  q: string;
  options: string[];
  multi: boolean;
  _sel: string[];
  _free: string;
}

interface PanneauAsk {
  items: QuestionAsk[];
  idx: number;
  /** Faux après « Répondre librement » : le composeur est normal et la puce propose de reprendre. */
  ouvert: boolean;
  /** Texte du composeur mis de côté pendant que le questionnaire est ouvert. */
  brouillon: string;
}

export interface CategorieMcp {
  name: string;
  label?: string;
  color?: string;
  default_on?: boolean;
  tools?: { name: string; [cle: string]: unknown }[];
  [cle: string]: unknown;
}

export interface ServeurManifeste {
  name: string;
  default_on?: boolean;
  [cle: string]: unknown;
}

interface ModaleTache {
  idx: number;
  ri: number;
  cid: string | null;
  snap: unknown;
}

/** Refs du cœur du chat, exposées telles quelles à la racine. */
export function creerEtatChat() {
  const composeColRef = ref<HTMLElement | null>(null);
  const composerHeight = ref(0);
  let observateur: ResizeObserver | null = null;
  // Hauteur réelle de la colonne du composeur, lue par l'observateur après la mise en page (sa première notification suit le montage) : la fin du fil et le bouton « bas » s'y calent.
  watch(composeColRef, (el) => {
    if (observateur) {
      observateur.disconnect();
      observateur = null;
    }
    if (!el || typeof ResizeObserver === "undefined") {
      composerHeight.value = el?.offsetHeight || 0;
      return;
    }
    observateur = new ResizeObserver(() => {
      composerHeight.value = el.offsetHeight || 0;
    });
    observateur.observe(el);
  });
  const ctxRealPct = ref(0);
  return {
    chats: ref<ResumeConversation[]>([]),
    currentChatTitle: ref(""),
    titleFlash: ref(false),
    chatContainer: ref<HTMLElement | null>(null),
    isThinking: ref(false),
    statusText: ref(""),
    queueStatus: ref<FileAttente | null>(null),
    todoList: ref<TacheSession[]>([]),
    todoPanelOpen: ref(false),
    composeColRef,
    composerHeight,
    chatBottomPad: computed(() => Math.max(128, (composerHeight.value || 0) + 40)),
    scrollBtnBottom: computed(() => Math.max(144, (composerHeight.value || 0) + 36)),
    compressionStatus: ref<StatutCompressionFlux | null>(null),
    compressionProgress: ref(0),
    compressionCapped: ref<{ round: number; max: number } | null>(null),
    compressionState: ref<Objet | null>(null),
    manualCompressBusy: ref(false),
    compactionNotice: ref<NoticeCompactage | null>(null),
    manualCompressChatId: ref<string | null>(null),
    abortController: shallowRef<AbortController | null>(null),
    pendingWrite: ref<{ path: string } | null>(null),
    ctxRealPct,
    conversationTooLong: computed(() => ctxRealPct.value >= 90),
    ctxUsage: ref<Occupation | null>(null),
    showChatMenu: ref(false),
    attachedFiles: ref<{ name: string; content?: string; isImage?: boolean; mimeType?: string }[]>([]),
    localTools: ref<Record<string, boolean>>({}),
    mcpUserCategories: ref<CategorieMcp[]>([]),
    showMcpPanel: ref(false),
    manifestServers: ref<ServeurManifeste[]>([]),
    manifestTools: ref<Record<string, boolean>>({}),
    excludedTools: ref<Record<string, boolean>>({}),
    openToolCats: ref<Record<string, boolean>>({}),
    planMode: ref(false),
    showComposerPlus: ref(false),
    composerPlusRef: ref<HTMLElement | null>(null),
    availableModels: ref<string[]>([]),
    activeModelIds: ref<string[]>([]),
    selectedModel: ref(""),
    selectedConnector: ref<string | number | null>(""),
    selectedEngineMeta: ref<MetaMoteur | Record<string, unknown> | null>({
      key: "builtin",
      llamacpp: true,
      label: "",
      loaded: [],
      n_ctx: 0,
    }),
    llmHealth: ref<SanteLlm | null>(null),
    liveGen: ref<LigneDirect | null>(null),
    isLoadingModel: ref<string | boolean>(false),
    showModelManager: ref(false),
    showModelProps: ref(false),
    modelPropsData: ref<unknown>(null),
    modelPropsLoading: ref(false),
    taskModal: ref<ModaleTache | null>(null),
    taskModalStep: ref<number | null>(null),
    activeRunIds: ref<string[]>([]),
    followedRunChatId: ref<string | null>(null),
    askUserPanel: ref<PanneauAsk | null>(null),
    toolInfo: ref<Objet | null>(null),
    assistantForm: ref<EtatAssistant>({ open: false, id: "", valeurs: {} }),
    editingChatTitle: ref(false),
    chatTitleDraft: ref(""),
  };
}

export type EtatChat = ReturnType<typeof creerEtatChat>;

interface CompteurDirect {
  base: number;
  /** Jetons générés hors de la dernière occupation réelle (`base`) : réflexion et réponse encore dans le cache du moteur. */
  enCours: number;
  /** Jetons de la requête en cours rapportés par le moteur (`decode_progress`), que la prochaine mesure couvrira. */
  appel: number;
  /** Itération de la requête dont `appel` compte la sortie. */
  iter: number | null;
  /** Jetons/s de la requête en cours rapportés par le moteur ; `null` tant qu'il n'en a rapporté aucun. */
  debit: number | null;
  total: number;
}

/** Run lu en ce moment (envoi ou rattachement). */
export interface RunLu {
  gen: number;
  chatId: string | null;
  posted: boolean;
  detached: boolean;
  attached?: boolean;
  stopped?: boolean;
  /** Chat créé par ce tour, titre du modèle pas encore reçu par le flux. */
  titreAttendu?: boolean;
}

/** État interne du flux (hors réactivité) : tampons, minuteries, garde de génération. */
export interface EtatFlux {
  streamBuf: string;
  thinkBuf: string;
  preContentBuf: string;
  toolsExecutedThisTurn: boolean;
  streamToolPhase: boolean;
  ctxLive: CompteurDirect | null;
  lastCtxUsed: number;
  genStartMs: number;
  /** Heure du client (ms) de l'événement rejoué en cours d'application ; `null` en direct. */
  instantRejoue: number | null;
  /** Arrivée du premier morceau du tampon de réflexion : début d'une réflexion qui s'ouvre. */
  reflexionRecueA: number | null;
  genTicker: ReturnType<typeof setInterval> | null;
  streamingForChatId: string | null;
  currentRun: RunLu | null;
  replaying: boolean;
  activeGen: number;
  pendingReattach: string | null;
  pendingAskUser: QuestionAsk[] | null;
  composeRestoreDraft: string | null;
  /** Posé par le questionnaire : le prochain envoi part en message de chat, même en mode Images. */
  envoiQuestionnaire: boolean;
  todoTouchedThisTurn: boolean;
  shellPend: Map<string, { chunk: string; seq: number }>;
}

export function creerEtatFlux(): EtatFlux {
  return {
    streamBuf: "",
    thinkBuf: "",
    preContentBuf: "",
    toolsExecutedThisTurn: false,
    streamToolPhase: false,
    ctxLive: null,
    lastCtxUsed: 0,
    genStartMs: 0,
    instantRejoue: null,
    reflexionRecueA: null,
    genTicker: null,
    streamingForChatId: null,
    currentRun: null,
    replaying: false,
    activeGen: 0,
    pendingReattach: null,
    pendingAskUser: null,
    composeRestoreDraft: null,
    envoiQuestionnaire: false,
    todoTouchedThisTurn: false,
    shellPend: new Map(),
  };
}

/** Instant d'un événement du flux : son heure d'émission pendant le rejeu, sinon maintenant. */
export function instantFlux(f: EtatFlux): number {
  return f.instantRejoue ?? Date.now();
}

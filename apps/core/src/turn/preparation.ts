// SPDX-License-Identifier: MIT
/** apps/core/src/turn/preparation.ts — préparation d'un tour : payload client → plan (cible, serveurs MCP résolus côté serveur, interrupteurs du compte, historique, titre, secrets attachés avant le flux), ressources et base de l'enregistrement optimiste (chatbot_app/turn/preparation.py). */
import { getUsernameById, ligneUtilisateur, readUserSettings } from "@elpis/auth";
import type { StoredSettings } from "@elpis/auth";
import { bestEffort, bestEffortDetached, estDict, HttpError, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config } from "@elpis/config";
import type { Base } from "@elpis/db";
import {
  BUILTIN_SENTINEL,
  builtinClientCfg,
  clientBuiltinRef,
  resolveConfig,
  resolveExternalCfg,
  resolveForAgents,
  resolvePersonal,
  sharedId,
} from "@elpis/mcp";
import type { CacheSecretsMcp, McpConfig } from "@elpis/mcp";

import { tokenHex } from "../loop/ports";
import { getChat, getChatPlanMode, setTitleIfDefault, upsertChat } from "../chat/stockage";
import type { StoredChat } from "../chat/stockage";
import type { MemorySnapshot } from "../chat/rows-schema";
import { applyPersistedState, extractCompressionState } from "../context/etat-compression";
import { mergeUserSuffix } from "../context/elagage";
import { compactionActive, resolveMaxRounds, resolveThreshold } from "../context/porte-compaction";
import type { CompactionThreshold } from "../context/porte-compaction";
import { journal } from "../journal";
import { readyFor, toolEnabledIn } from "../images/acces";
import { canUseEngine } from "../llm/acces-moteurs";
import { CURRENT_LOADED_MODELS, refreshModelCache } from "../llm/cache-modeles";
import { EngineUnavailable, resolveLlmTarget } from "../llm/cible";
import type { LlmTarget } from "../llm/cible";
import { BUILTIN_KEY, connectorKey } from "../llm/moteurs";
import { continueFinalSupport } from "../llm/parametres";
import { diffusion, ErreurPortAbsent } from "../llm/ports";
import { buildDefaultManager } from "../memory/gestionnaire";
import { projectScope } from "../memory/portee";
import { recallFor } from "../memory/recall";
import type { MemoryManager } from "../memory/gestionnaire";
import { hasActiveAgents } from "../tools/builtin/task/roster";
import { VIEW_IMAGE } from "../tools/builtin/view-image";
import { assembleSystemMessages } from "../prompts/system";
import { annonceSecretsDuTour, annonceVisibleSecrets, derniereAnnonceSecrets } from "../secrets/annonce";
import { idsDemandes, remplacerSecretsAttaches, secretsAttaches } from "../secrets/attache";
import {
  expandHistoryForLlm,
  graftStoppedTurnState,
  joindreALaReprise,
  lastUserText,
  msgText,
  normalizeClientMessages,
} from "./historique";
import { preparerAnnonceEnfants } from "./enfants-interrompus";
import { folderMissing } from "../projects/folder";
import { getProject, projectBlock } from "../projects/store";
import { memoireDuTour } from "./memoire-figee";
import { retirerFichiersJoints } from "./fichiers-joints";
import type { Persister } from "./persistance";
import { jobsTour } from "./ports-jobs";
import type { OrigineReveil } from "./ports-jobs";
import type { TurnBody } from "./turn-body-schema";

const log = journal("uvicorn.error");

/** Ce que la préparation a décidé pour le tour (gel superficiel : les listes sont celles du payload ou de la base). */
export interface TurnPlan {
  readonly userId: number;
  readonly chatId: string;
  readonly username: string;
  readonly userSettings: StoredSettings;
  readonly isContinue: boolean;
  readonly resumable: boolean;
  readonly runId: string;
  readonly execId: string;
  readonly target: LlmTarget;
  readonly selectedModel: string | null;
  readonly thinkingMode: boolean;
  readonly samplingOverride: Dict | null;
  readonly activeMcpServers: McpConfig[];
  /** Secrets MCP déchiffrés pendant ce tour (serveurs actifs, sous-agents), oubliés avec lui. */
  readonly secretsMcp: CacheSecretsMcp;
  readonly mcpOn: boolean;
  readonly agentsOn: boolean;
  readonly memoryOn: boolean;
  readonly liveShellOn: boolean;
  /** « Captures d'étape du navigateur » du compte (absent : éteint) : une capture après chaque action pw_*. */
  readonly webCapturesOn: boolean;
  readonly denyTools: ReadonlySet<string> | null;
  readonly planMode: boolean;
  readonly uiToolCats: string[];
  readonly uiExtIds: string[];
  readonly uiExcl: string[];
  readonly compressionOn: boolean;
  readonly compactionThreshold: CompactionThreshold;
  readonly compactionMaxRounds: number | null;
  readonly prunedKeys: unknown[];
  readonly messages: Dict[];
  readonly msgs: Dict[];
  readonly msgsForLlm: Dict[];
  readonly lastUserText: string;
  readonly existingChat: StoredChat | null;
  readonly chatReadFailed: boolean;
  readonly title: string;
  readonly titleWasGenerated: boolean;
  readonly titleContent: string | null;
  readonly imageToolOn: boolean;
  readonly routineToolOn: boolean;
  /** `agent_save`: tools on, outside plan mode, sub-agents allowed by the administrator (refused when called in a wake-up turn). */
  readonly agentToolOn: boolean;
  readonly questionToolOn: boolean;
  /** Tour de réveil ouvert par le serveur (`job_wake`), absent pour un message de l'utilisateur. */
  readonly origin?: "user" | "job_wake";
  readonly wake?: Readonly<Record<string, unknown>> | null;
  /** Profondeur de la chaîne de réveils : 0 pour un message de l'utilisateur. */
  readonly depth?: number;
  /** Événements de jobs joints à la question (suffixe persisté, rejoué octet pour octet). */
  readonly jobSuffix?: string | null;
  /** Runs interrompus annoncés par ce tour (suffixe, ou consigne de « Continuer ») : marqués une fois le tour enregistré. */
  readonly runsAnnonces?: readonly string[];
  /** Bloc `<secrets>` (secrets attachés à la conversation), devant les événements de jobs (même suffixe persisté). */
  readonly secretsSuffix?: string | null;
  /** `<memory_update>` after the jobs events (same stored suffix). */
  readonly memorySuffix?: string | null;
  /** `<date_update>` when the day is no longer the one of the system head (same stored suffix). */
  readonly dateSuffix?: string | null;
  /** Date of the system head, recorded with the first turn. */
  readonly headDate?: string;
  /** Frozen memory recorded with the turn: absent kept, `null` removed. */
  readonly memorySnapshot?: MemorySnapshot | null;
  /** Instantané sans secret ni adresse, porté par le registre des tours pendant le tour. */
  readonly instantane?: Readonly<Dict>;
}

/** Chat writer and memory (closed by the worker). */
export interface TurnResources {
  readonly persistChat: Persister;
  readonly memManager: MemoryManager | null;
}

/** Base de l'enregistrement optimiste et état de compression précédent ; recalée après une passation et par le tour. */
export interface PersistBaseline {
  updatedAt: number | null;
  messages: unknown;
  title: string;
  comprPrevState: Dict | null;
}

export interface DependancesTour {
  readonly base: Base;
}

/** Entrées de confiance (adresses internes permises) : administrateur PLEIN seulement, refus si le compte est illisible. */
async function confianceDe(base: Base, uid: number): Promise<boolean> {
  try {
    const moi = await ligneUtilisateur(base, uid);
    return moi !== undefined && moi !== null && Number(moi.is_admin) === 1;
  } catch (e) {
    log.warn(`[chat.confiance] compte illisible (${String(e)}) — entrées sans confiance`);
    return false;
  }
}

/** Serveurs MCP qu'un agent personnalisé peut référencer par id (même règle que les routines), secrets lus au coffre si leur politique les permet aux sous-agents (`cache` : celui du tour). */
export async function agentMcpConfigs(
  base: Base,
  settings: Pick<StoredSettings, "mcp_servers" | "shared_mcp_visible">,
  uid: number | null,
  cache?: CacheSecretsMcp,
): Promise<McpConfig[]> {
  return resolveForAgents(base, settings, {
    confiance: uid !== null ? await confianceDe(base, uid) : false,
    proprietaire: uid,
    contexte: { sousAgent: true, ...(cache ? { cache } : {}) },
  });
}

function diffuserLog(message: string, level: string): void {
  try {
    diffusion().diffuser({ type: "log", message, level });
  } catch (e) {
    if (!(e instanceof ErreurPortAbsent)) throw e;
  }
}

const EN_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
/** The id of a requested server: non-empty text or a finite number other than 0; `null` for anything else. */
function serverId(srv: Dict): string | number | null {
  const id = srv["id"];
  if (typeof id === "string") return id === "" ? null : id;
  return typeof id === "number" && Number.isFinite(id) && id !== 0 ? id : null;
}

/** The manifest name of a requested server, non-empty text, or `null`. */
function manifestName(srv: Dict): string | null {
  const m = srv["manifest"];
  return typeof m === "string" && m !== "" ? m : null;
}

/** Serveurs MCP actifs résolus CÔTÉ SERVEUR (jamais repris du client), secrets lus au coffre à chaque tour (une fois par tour : `cache`), catégories demandées gardées. */
async function resoudreServeurs(
  base: Base,
  uid: number,
  settings: StoredSettings,
  actifs: readonly unknown[],
  cache: CacheSecretsMcp,
): Promise<McpConfig[]> {
  const enConfiance = await confianceDe(base, uid);
  const visibles = new Set(
    (Array.isArray(settings.shared_mcp_visible) ? settings.shared_mcp_visible : []).filter(
      (v): v is string => typeof v === "string",
    ),
  );
  const resolus: McpConfig[] = [];
  for (const srv of actifs) {
    if (!estDict(srv)) continue;
    const cats = srv["filter_categories"];
    const avecCats = (cfg: McpConfig): McpConfig => {
      if (cats !== null && cats !== undefined) cfg.filter_categories = cats;
      return cfg;
    };
    const id = serverId(srv);
    if (id === null) {
      const ref = clientBuiltinRef(srv);
      const manifeste = manifestName(srv);
      if (ref !== null) resolus.push(ref);
      else if (manifeste !== null) {
        const cfg = resolveExternalCfg(manifeste);
        if (cfg) resolus.push(avecCats(cfg));
      }
      continue;
    }
    const rid = sharedId(id);
    let cfg: McpConfig | null;
    if (rid !== null) {
      if (!visibles.has(String(id))) continue;
      cfg = await resolveConfig(base, rid, { cache });
    } else
      cfg = await resolvePersonal(base, uid, settings, id, {
        confiance: enConfiance,
        contexte: { cache },
      });
    if (cfg) resolus.push(avecCats(cfg));
  }
  return resolus;
}

/** Références des serveurs MCP demandés, sans adresse ni secret : id, manifeste ou outils locaux, et catégories. */
function refsServeurs(actifs: readonly unknown[]): Dict[] {
  const refs: Dict[] = [];
  for (const srv of actifs) {
    if (!estDict(srv)) continue;
    const ref: Dict = {};
    const id = serverId(srv);
    if (srv["command"] === "DEFAULT_LOCAL_PYTHON") {
      ref["command"] = "DEFAULT_LOCAL_PYTHON";
      if (typeof srv["name"] === "string") ref["name"] = srv["name"];
    } else if (id !== null) ref["id"] = id;
    else if (typeof srv["manifest"] === "string") ref["manifest"] = srv["manifest"];
    else continue;
    if (Array.isArray(srv["filter_categories"])) ref["filter_categories"] = srv["filter_categories"];
    refs.push(ref);
  }
  return refs;
}

/** Suffixe de la question du tour : bloc `<secrets>`, puis événements de jobs, comme il sera enregistré et rejoué. */
export function suffixeDeQuestion(...blocs: (string | null | undefined)[]): string {
  return blocs.filter((s): s is string => typeof s === "string" && s !== "").join("\n\n");
}

/** The last date announced after a question the model still reads. */
function lastDateNote(messages: readonly Dict[]): string | undefined {
  return messages
    .filter((m) => m["role"] === "user")
    .flatMap((m) => msgText(m["content"]).match(/<date_update>[^<\n]*<\/date_update>/gu) ?? [])
    .at(-1);
}

/** Secrets du tour : l'ensemble envoyé par le composeur (`secrets`) remplace celui de la conversation AVANT le flux (outils et sous-agents du tour le lisent ; chat neuf créé vierge), puis le bloc `<secrets>` s'il change ou si la compaction l'a résumé ; une panne n'empêche pas le tour. */
async function secretsDuTour(
  base: Base,
  data: TurnBody,
  o: {
    uid: number;
    username: string;
    chatId: string;
    existe: boolean;
    annoncer: boolean;
    messages: Dict[];
    suffixes: unknown;
    msgsForLlm: Dict[];
  },
): Promise<string | null> {
  try {
    const demandes = idsDemandes(data.secrets);
    const acteur = { userId: o.uid, username: o.username, ip: null };
    const remplaces =
      demandes === null
        ? null
        : await remplacerSecretsAttaches(base, o.uid, o.chatId, demandes, acteur, {
            strict: false,
            creer: true,
          });
    if (!o.annoncer || (!o.existe && remplaces === null)) return null;
    const attaches = remplaces ?? (await secretsAttaches(base, o.uid, o.chatId)) ?? [];
    const rang = o.messages.filter((m) => m["role"] === "user").length - 1;
    const derniere = derniereAnnonceSecrets(o.messages, o.suffixes, rang);
    return annonceSecretsDuTour(
      attaches,
      derniere !== null && !annonceVisibleSecrets(o.msgsForLlm, derniere) ? null : derniere,
    );
  } catch (e) {
    log.warn(
      `[secrets] secrets attachés non appliqués à ce tour : ${e instanceof Error ? e.name : String(e)}`,
    );
    return null;
  }
}

/** Événements de jobs joints à la dernière question vue par le modèle (même fusion que le rappel des tâches). */
function joindreALaQuestion(msgs: Dict[], texte: string): void {
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i]!["role"] !== "user") continue;
    msgs[i] = { ...msgs[i]!, content: mergeUserSuffix(msgs[i]!["content"], texte) };
    return;
  }
}

/** Prépare le tour ; lève HttpError (400, 409) avant que rien ne parte au client. */
export async function prepareTurn(
  dep: DependancesTour,
  data: TurnBody,
  uid: number,
  chatIdDemande: string,
  reveil: OrigineReveil | null = null,
): Promise<[TurnPlan, TurnResources, PersistBaseline]> {
  const base = dep.base;
  const brut = data.messages;
  const actifs = data.active_mcp_servers;
  let uiToolCats: string[] = [];
  let uiExtIds: string[] = [];
  for (const srv of actifs) {
    if (!estDict(srv)) continue;
    const cats = srv["filter_categories"];
    const id = serverId(srv);
    const manifeste = manifestName(srv);
    if (srv["command"] === "DEFAULT_LOCAL_PYTHON" && Array.isArray(cats)) {
      if (!uiToolCats.length) uiToolCats = cats.filter((c): c is string => typeof c === "string");
    } else if (id !== null) uiExtIds.push(`ext:${id}`);
    else if (manifeste !== null) uiExtIds.push(`mf:${manifeste}`);
  }
  let uiExcl = data.excluded_tools
    .filter((t): t is string => typeof t === "string" && t.trim() !== "")
    .map((t) => safeSlice(t.trim(), 0, 64))
    .slice(0, 96);
  const exclusDemandes = [...uiExcl];
  const selectedModel = data.model;
  const thinkingMode = data.thinking_mode;
  const cidInt = data.connector_id;
  let target: LlmTarget;
  try {
    target = await resolveLlmTarget(uid, cidInt, selectedModel, { strict: true });
  } catch (e) {
    if (e instanceof EngineUnavailable)
      throw new HttpError(409, { code: "engine_unavailable", reason: e.reason, message: e.message });
    throw e;
  }
  let autorise: boolean;
  try {
    autorise = await canUseEngine(base, uid, cidInt ? connectorKey(cidInt) : BUILTIN_KEY);
  } catch (e) {
    log.warn(`[chat.engine_access] contrôle d'accès au moteur impossible (${String(e)}) — refus`);
    throw new HttpError(503, {
      code: "engine_unavailable",
      reason: "access_check_failed",
      message: "Contrôle d'accès au serveur indisponible, réessayez.",
    });
  }
  if (!autorise)
    throw new HttpError(409, {
      code: "engine_unavailable",
      reason: "forbidden",
      message: "Ce serveur ne vous est pas ouvert.",
    });
  const persistChat: Persister = (u, c, title, messages, ts, expected) =>
    upsertChat(base, u, c, title, messages, ts, expected);
  const samplingOverride = data.sampling_override;
  if (
    target.isDefault &&
    target.profil.capacites.chargement &&
    selectedModel &&
    !CURRENT_LOADED_MODELS.has(selectedModel)
  ) {
    CURRENT_LOADED_MODELS.add(selectedModel);
    bestEffortDetached("[turn] model cache refresh", () => refreshModelCache());
    diffuserLog(`[LLM] Modèle auto-chargé par requête chat: ${selectedModel}`, "INFO");
  }
  const settings = await readUserSettings(base, uid);
  const username = (await getUsernameById(base, uid)) || `user_${uid}`;
  const secretsMcp: CacheSecretsMcp = new Map();
  let activeMcpServers: McpConfig[] = actifs.length
    ? await resoudreServeurs(base, uid, settings, actifs, secretsMcp)
    : [];
  const memoryOn = Boolean(config.MEMORY_ENABLED) && settings.memory_enabled;
  let agentsOn = Boolean(config.AGENTS_ENABLED) && settings.agents_enabled;
  if (agentsOn) {
    const agents = settings.custom_agents;
    agentsOn = hasActiveAgents(Array.isArray(agents) ? agents : []);
  }
  const liveShellOn = settings.live_shell_enabled;
  const webCapturesOn = settings.web_step_screenshots;
  const compressionOn = compactionActive(settings);
  const compactionThreshold = resolveThreshold(settings);
  const compactionMaxRounds = resolveMaxRounds(settings);
  const mcpOn = settings.enable_mcp;
  if (!mcpOn) {
    activeMcpServers = [];
    uiToolCats = [];
    uiExtIds = [];
    uiExcl = [];
    agentsOn = false;
  }
  // Without MCP, the native families stay (memory, skills) but nothing runs in the sandbox.
  let denyTools: Set<string> | null = mcpOn ? null : new Set(["todowrite", "skill_run_script", VIEW_IMAGE]);
  if (uiExcl.length) denyTools = new Set([...(denyTools ?? []), ...uiExcl]);

  const chatId = chatIdDemande || tokenHex(12);
  let existingChat: StoredChat | null = null;
  let chatReadFailed = false;
  try {
    existingChat = await getChat(base, uid, chatId);
  } catch (e) {
    log.warn(`[chat.get_chat] lecture de la conversation impossible (${String(e)})`);
    chatReadFailed = true;
  }
  if (chatReadFailed) {
    await new Promise((ok) => setTimeout(ok, 300));
    try {
      existingChat = await getChat(base, uid, chatId);
      chatReadFailed = false;
    } catch (e) {
      existingChat = null;
      log.warn(
        `[chats] lecture du chat ${Array.from(chatId).slice(0, 12).join("")} échouée — état de compression et garde optimiste indisponibles pour ce tour : ${String(e)}`,
      );
    }
  }
  const planMode = chatReadFailed
    ? await getChatPlanMode(base, uid, chatId)
    : (existingChat?.plan_mode ?? false);
  if (planMode)
    denyTools = new Set([
      ...(denyTools ?? []),
      "task",
      "generate_image",
      "edit_image",
      "routine_save",
      "agent_save",
    ]);
  let imageToolOn = false;
  if (mcpOn && !planMode && toolEnabledIn(settings)) {
    try {
      imageToolOn = await readyFor(base, uid);
    } catch (e) {
      log.debug(`[chat.image_tool_gate] ${String(e)}`);
    }
  }
  const routineToolOn = mcpOn && !planMode && settings.routine_tool_enabled;
  // The built-in server is always there: its hidden families (skills, tasks, memory) pass any filter.
  if (!activeMcpServers.some((s) => s.command === BUILTIN_SENTINEL))
    activeMcpServers = [...activeMcpServers, builtinClientCfg([])];
  const baseSys = (config.SYSTEM_PROMPT_DEFAULT || "").trim();
  const userSys = settings.system_prompt.trim();
  const customSys = baseSys && userSys ? `${baseSys}\n\n---\n\n${userSys}` : baseSys || userSys;

  const [messages, msgs] = normalizeClientMessages(brut);
  if (!messages.length) throw new HttpError(400, "messages: aucun message valide dans le payload");
  if (existingChat && !chatReadFailed) {
    try {
      graftStoppedTurnState(messages, msgs, existingChat.messages);
    } catch (e) {
      log.debug(`[chat.graft_stopped_tool_history] ${String(e)}`);
    }
  }
  if (messages.every((m) => m["role"] === "notice"))
    throw new HttpError(400, "messages: aucun message valide dans le payload");
  const isContinue = data.is_continue;
  const derniereQuestion = lastUserText(messages);
  const resumable = data.resumable;
  const runId = tokenHex(8);
  const execId = `chat-${runId}`;
  const epingles = data.pinned_skills.filter((s): s is string => typeof s === "string" && s !== "");

  const project = existingChat?.project_id ? await getProject(base, uid, existingChat.project_id) : null;
  let memoireLue: string | null = null;
  let memoireIllisible = false;
  let memManager: MemoryManager | null = null;
  try {
    // Chat unread: its project is unknown, so is the memory it may show.
    if (memoryOn && !chatReadFailed) {
      memManager = buildDefaultManager(username, project ? projectScope(project.id) : "user", {
        app: "chat",
        sessionId: chatId,
      });
      await memManager.initialize(chatId);
      memoireLue = await memManager.systemPromptBlock();
    }
  } catch (e) {
    log.warn(`[chat.memory] mémoire indisponible (${String(e)})`);
    memManager = null;
    memoireIllisible = true;
  }
  if (project) {
    const missing = project.folder !== "" && (await folderMissing(uid, username, project.folder));
    memoireLue = [projectBlock(project, memManager !== null, missing), memoireLue]
      .filter(Boolean)
      .join("\n\n");
  }
  let comprPrevState: Dict | null = null;
  try {
    if (existingChat)
      comprPrevState = extractCompressionState(
        Array.isArray(existingChat.messages) ? existingChat.messages : [],
      ) as Dict | null;
  } catch (e) {
    log.warn(`[chats] lecture de l'état de compression échouée (non-fatal) : ${String(e)}`);
  }
  const figee = existingChat?.memory_snapshot ?? null;
  const manche = comprPrevState?.["round"];
  const memoire = memoireIllisible
    ? { bloc: figee?.text ?? memoireLue ?? "", annonce: null }
    : memoireDuTour(memoireLue, figee, {
        round: typeof manche === "number" ? manche : 0,
        garder: !chatReadFailed,
        annoncer: !isContinue && reveil === null,
        rank: messages.filter((m) => m["role"] === "user").length - 1,
        project: project?.id,
      });
  const n = new Date();
  const today = `${EN_MONTHS[n.getMonth()]} ${n.getDate()}, ${n.getFullYear()}`;
  const headDate = existingChat?.head_date ?? today;
  let modelLabel = (target.model || selectedModel || "").trim();
  if (!modelLabel && target.isDefault) {
    const m = (config.LLAMA_MODEL || "").trim();
    modelLabel = m === "local-model" ? "" : m;
  }
  let msgsForLlm: Dict[] = (
    await assembleSystemMessages({
      customSys,
      userId: uid,
      pinnedSkills: epingles,
      memoryBlock: memoire.bloc,
      today: headDate,
      planMode,
      modelLabel,
    })
  ).map((m) => ({ ...m }));
  const prunedKeys = existingChat?.ctx_pruned_keys ?? [];
  let resumeNative = false;
  if (isContinue && target.profil.capacites.props) {
    try {
      resumeNative = continueFinalSupport(selectedModel || target.model) === true;
    } catch (e) {
      log.debug(`[chat.resume_native_probe] ${String(e)}`);
    }
  }
  msgsForLlm.push(
    ...expandHistoryForLlm(messages, {
      isContinue,
      prunedKeys,
      resumeNative,
      userSuffixes: existingChat?.llm_user_suffixes,
    }),
  );
  try {
    if (comprPrevState) {
      const [m, etat] = applyPersistedState(msgsForLlm, comprPrevState);
      msgsForLlm = m as Dict[];
      comprPrevState = etat ?? null;
    }
  } catch (e) {
    log.warn(`[chats] apply état de compression échoué (non-fatal) : ${String(e)}`);
    comprPrevState = null;
  }

  // After the compaction: a note is recalled again once the model no longer reads it.
  const recalled =
    project && memManager && !isContinue && reveil === null
      ? await bestEffort("[chat.memory] recall", () =>
          recallFor(base, {
            uid,
            username,
            projectId: project.id,
            chatId,
            text: retirerFichiersJoints(derniereQuestion),
            seen: [memoire.annonce, ...msgsForLlm.map((m) => msgText(m["content"]))].join("\n"),
          }),
        )
      : null;
  const memorySuffix = suffixeDeQuestion(memoire.annonce, recalled) || null;

  const secretsSuffix =
    reveil !== null || chatReadFailed
      ? null
      : await secretsDuTour(base, data, {
          uid,
          username,
          chatId,
          existe: existingChat !== null,
          annoncer: !isContinue,
          messages,
          suffixes: existingChat?.llm_user_suffixes,
          msgsForLlm,
        });

  let title = "Nouveau chat";
  const existingTitle = (existingChat?.title ?? "").trim();
  let titleContent: string | null = null;
  let titleWasGenerated = false;
  if (existingTitle && existingTitle !== "Nouveau chat") title = existingTitle;
  else {
    const premiere = msgs.find((x) => x["role"] === "user");
    if (premiere) {
      titleContent = retirerFichiersJoints(msgText(premiere["content"])).trim();
      const nouveau = safeSlice(titleContent || "Nouveau chat", 0, 28);
      if (nouveau !== title) titleWasGenerated = true;
      title = nouveau;
    }
  }
  if (resumable && titleWasGenerated && existingChat) {
    try {
      await setTitleIfDefault(base, uid, chatId, title);
    } catch (e) {
      log.debug(`[chat.early_title] ${String(e)}`);
    }
  }
  let jobSuffix: string | null = null;
  let runsAnnonces: string[] = [];
  if (reveil === null) jobsTour()?.tourUtilisateur(uid, chatId);
  if (!isContinue && reveil === null) {
    try {
      jobSuffix = (await jobsTour()?.prendrePourMessage(uid, chatId, runId)) ?? null;
    } catch (e) {
      log.warn(`[jobs] événements non joints au message : ${String(e)}`);
    }
    try {
      const perdus = preparerAnnonceEnfants(uid, chatId, username, runId);
      if (perdus !== null) {
        jobSuffix = [perdus.texte, jobSuffix].filter((s): s is string => Boolean(s)).join("\n\n");
        runsAnnonces = perdus.runs;
      }
    } catch (e) {
      log.debug(`[chat.enfants_interrompus] ${String(e)}`);
    }
  }
  if (isContinue && reveil === null)
    try {
      const perdus = preparerAnnonceEnfants(uid, chatId, username, runId);
      if (perdus !== null && joindreALaReprise(msgsForLlm, perdus.texte)) runsAnnonces = perdus.runs;
    } catch (e) {
      log.debug(`[chat.enfants_interrompus] ${String(e)}`);
    }
  const dateNote = `<date_update>Today's date is now ${today}.</date_update>`;
  const dateSuffix =
    today === headDate || isContinue || lastDateNote(msgsForLlm) === dateNote ? null : dateNote;
  const suffixe = suffixeDeQuestion(secretsSuffix, jobSuffix, memorySuffix, dateSuffix);
  if (suffixe) joindreALaQuestion(msgsForLlm, suffixe);
  const plan: TurnPlan = {
    userId: uid,
    chatId,
    username,
    userSettings: settings,
    isContinue,
    resumable,
    runId,
    execId,
    target,
    selectedModel,
    thinkingMode,
    samplingOverride,
    activeMcpServers,
    secretsMcp,
    mcpOn,
    agentsOn,
    memoryOn,
    liveShellOn,
    webCapturesOn,
    denyTools,
    planMode,
    uiToolCats,
    uiExtIds,
    uiExcl,
    compressionOn,
    compactionThreshold,
    compactionMaxRounds,
    prunedKeys,
    messages,
    msgs,
    msgsForLlm,
    lastUserText: derniereQuestion,
    existingChat,
    chatReadFailed,
    title,
    titleWasGenerated,
    titleContent,
    imageToolOn,
    routineToolOn,
    agentToolOn: mcpOn && !planMode && Boolean(config.AGENTS_ENABLED),
    questionToolOn: mcpOn,
    origin: reveil === null ? "user" : "job_wake",
    wake: reveil?.wake ?? null,
    depth: reveil?.depth ?? 0,
    jobSuffix,
    runsAnnonces,
    secretsSuffix,
    memorySuffix,
    dateSuffix,
    headDate,
    ...("aEnregistrer" in memoire ? { memorySnapshot: memoire.aEnregistrer } : {}),
    instantane: {
      run_id: runId,
      model: selectedModel,
      connector_id: cidInt,
      thinking_mode: thinkingMode,
      active_mcp_servers: refsServeurs(data.active_mcp_servers),
      excluded_tools: exclusDemandes,
      sampling_override: samplingOverride,
      plan_mode: planMode,
      depth: reveil?.depth ?? 0,
    },
  };
  const ex = existingChat;
  return [
    plan,
    { persistChat, memManager },
    {
      updatedAt: ex ? ex.updated_at : null,
      messages: ex ? ex.messages : null,
      title: ex ? ex.title : "",
      comprPrevState,
    },
  ];
}

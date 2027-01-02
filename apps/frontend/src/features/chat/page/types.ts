// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/types.ts — domains of the chat page (header, thread, composer, models), read and changed by its components. */
import type { ApprovalAnswer, ApprovalChatMode, FoundChat, Secret } from "@elpis/contracts";

import type { MoveTarget } from "../../projects/projects";
import type { SurfaceChat } from "../core/chat";
import type { JumpOptions } from "../list/virtual-scroll";
import type { Prompt, Skill } from "../composer/catalogue";
import type { Attachment } from "../composer/composer";
import type { SlashView } from "../composer/slash";
import type { SlashCommand, SlashRow } from "../composer/slash-commands";
import type { Template } from "../composer/templates";
import type { Approval } from "../core/state";
import type { CacheConversation } from "../core/formats";
import type { Occupancy } from "../core/state";
import type { ParametersData, SamplingOverride } from "../../settings/sampling";
import type { SubAgentRun } from "../tools/types";

interface PageSettings {
  enable_editor?: boolean;
  chat_width?: number;
}

interface WelcomeConfig {
  type?: string;
  image_b64?: string;
  icon?: string;
  width?: number;
  height?: number;
}

/** Header: editable title, plan mode, generation settings, conversation menu. */
export interface HeaderDomain {
  showSidebar: boolean;
  editingChatTitle: boolean;
  chatTitleDraft: string;
  readonly currentChatId: string | null;
  readonly currentChatTitle: string;
  readonly titleFlash: boolean;
  readonly planMode: boolean;
  readonly settings: PageSettings;
  readonly selectedModel: string;
  readonly selectedConnector: string | null;
  readonly activeModelIds: readonly string[];
  readonly showSamplingPanel: boolean;
  readonly features: { agents?: boolean };
  showChatMenu: boolean;
  showExportFormatMenu: boolean;
  messageSearchActive: boolean;
  messageSearch: string;
  showInfoModal: boolean;
  commitChatTitleEdit(): unknown;
  cancelChatTitleEdit(): unknown;
  startChatTitleEdit(): unknown;
  togglePanel(name: string): void;
  exportChatAs(format: string): unknown;
  moveChat(id: string, target: MoveTarget): unknown;
  openHelp(): void;
  loadChat(id: string): unknown;
  renameChat(id: string, title: string): unknown;
  archiveChat(id: string): unknown;
  isArchived(id: string): boolean;
  restoreChat(id: string): unknown;
  deleteChat(id: string): unknown;
}

/** Thread: scroll container, welcome, search in the conversation, "bottom" button, file drop. */
export interface ChatDomain {
  readonly chatDragOver: boolean;
  readonly messages: readonly unknown[];
  readonly showEditor: boolean;
  readonly settings: PageSettings;
  readonly mascotVisible: boolean;
  readonly mascotPending: boolean;
  readonly welcomeConfig: WelcomeConfig | null;
  readonly user: { username?: string };
  /** Conversation being opened: the thread on screen is the one being left, inert. */
  readonly openingChat: string | null;
  messageSearchActive: boolean;
  messageSearch: string;
  readonly messageSearchQ: string;
  readonly messageSearchCount: number;
  readonly chatBottomPad: number;
  readonly chatAwayFromBottom: boolean;
  isUserScrolling: boolean;
  readonly scrollBtnBottom: number;
  scrollToBottom(force?: boolean): void;
  /** Reliable jump to a message, even outside the rendered window of long conversations. */
  scrollToMessage(idx: number, options?: JumpOptions): void;
}

interface CompressionState {
  round: number;
  max: number;
  reason?: string;
}

interface QuestionAssistant {
  q: string;
  options?: readonly string[];
  multi?: boolean;
  _free: string;
}

export interface Questionnaire {
  idx: number;
  open: boolean;
  draft: string;
  items: readonly QuestionAssistant[];
}

interface SharedPrompt {
  id: string | number;
  title: string;
  content: string;
  from_username?: string;
}

/** Composer outside the input: "/" and "+" menus, shares, queue, questionnaire, banners, send. */
export interface ComposerDomain {
  readonly settings: PageSettings;
  readonly liveGen: unknown;
  readonly compressionState: CompressionState | null;
  /** Open "/" menu, `null` when it is closed. */
  readonly slashView: SlashView | null;
  /** Command of the "/" menu, whose list the "+" opens too. */
  slashCommand(name: string): SlashCommand | undefined;
  slashSelect(row: SlashRow): void;
  /** `tick`: a click, which runs a guessed command at once and leaves a list of boxes open. */
  slashChoose(row: SlashRow, tick?: "click"): unknown;
  /** Opens the "/" menu at the caret. */
  slashOpen(): void;
  readonly isStreaming: boolean;
  stopGeneration(): void;
  readonly conversationTooLong: boolean;
  readonly ctxRealPct: number;
  startNewChat(): unknown;
  readonly askUserPanel: Questionnaire | null;
  readonly askUserCurrent: QuestionAssistant | null;
  dismissAskUser(): void;
  toggleAskOption(opt: string): void;
  isAskOptionOn(opt: string): boolean;
  askUserNext(): unknown;
  askUserPrev(): void;
  askUserKeydown(e: KeyboardEvent): boolean;
  readonly askUserAnswered: number;
  reopenAskUser(): void;
  /** Call waiting for the user's approval, shown above the composer. */
  readonly pendingApproval: Approval | null;
  /** The input takes what to do instead of the call. */
  readonly takesInstruction: boolean;
  readonly hasInstruction: boolean;
  answerApproval(answer: ApprovalAnswer): unknown;
  approvalKeydown(e: KeyboardEvent): boolean;
  readonly pinnedSkills: readonly Skill[];
  toggleSkill(skill: Skill): void;
  removePinnedSkill(name: string): void;
  showComposerPlus: boolean;
  showSharedPrompts: boolean;
  sharedSelectMode: boolean;
  sharedSelected: (string | number)[];
  readonly inboxCount: number;
  /** `secret:<name>` chips for the secrets attached to the conversation; the cross detaches them. */
  readonly secretsAttaches: readonly Secret[];
  detachSecret(id: number): unknown;
  /** Secrets sub-menu of the "+": attached and attachable, `null` before the account's first read. */
  readonly secretsMenu: readonly Secret[] | null;
  openSecretsMenu(): unknown;
  toggleSecret(s: Secret): unknown;
  readonly sharedPromptsList: readonly SharedPrompt[];
  refreshInboxCount(): unknown;
  triggerFileUpload(): void;
  loadSharedPrompts(): unknown;
  deleteSelectedSharedPrompts(): unknown;
  clearAllSharedPrompts(): unknown;
  toggleSharedSelect(id: string | number): void;
  useSharedPrompt(content: string): void;
  deleteSharedPrompt(id: string | number, e: MouseEvent, title: string): unknown;
  readonly inputMessage: string;
  readonly attachedFiles: readonly Attachment[];
  readonly isStoring: boolean;
  readonly noEngineAllowed: boolean;
  sendMessage(): unknown;
  readonly currentChatId: string | null;
  readonly planMode: boolean;
  setPlanMode(on: boolean): unknown;
  readonly approvalsOn: boolean;
  readonly chatApprovalMode: ApprovalChatMode;
  readonly chatApprovalModeDefault: ApprovalChatMode;
  setApprovalMode(mode: ApprovalChatMode): Promise<boolean>;
  manualCompress(): unknown;
  /** Catalogue of the "+" and "/" menus: `null` until the list has been read. */
  readonly catalogueSkills: readonly Skill[] | null;
  readonly cataloguePrompts: readonly Prompt[] | null;
  readonly templatesAll: readonly Template[] | null;
  preloadCatalogue(reload?: boolean): void;
  openTemplate(template: Template): unknown;
  /** Opens the template form of Settings. */
  newTemplate(): void;
}

interface VisibleLoad {
  en_cours: number | null;
  en_attente: number | null;
  debit_tps: number | null;
  cache_prefixe_pct: number | null;
  ttft_s?: number | null;
  prefill_tps?: number | null;
}

interface EngineHealth {
  status?: string;
  server_reachable?: boolean;
  kv_cache?: { used: number; total: number; pct: number } | null;
  props?: { n_ctx?: number; model?: unknown } | null;
  load?: VisibleLoad | null;
  /** The KV gauge capacity is one request's window (llama.cpp); false for a shared pool (vLLM, SGLang). */
  kvIsWindow?: boolean;
}

/** Declared engine profile, as described by the server. */
interface VisibleEngine {
  type: string;
  label: string;
  loading: boolean;
  file: boolean;
  context: boolean;
}

export interface LlmConnector {
  id: string;
  label?: string;
  provider_type?: string;
  base_url?: string;
  scope?: string;
}

interface ConnectorState {
  ok?: boolean;
  error?: string;
  router?: boolean;
  canManage?: boolean;
  statuses?: Readonly<Record<string, string>>;
  providerType?: string;
  engine?: VisibleEngine | null;
  kv?: { used: number; total: number; pct: number } | null;
  nCtx?: number;
  load?: VisibleLoad | null;
}

export interface LiveStats {
  secLabel: string;
  tokPerSec: number | null;
  ctxLabel?: string;
  pct: number;
  /** Precise share of the window in use (0 to 1), for the gauge. */
  part?: number;
}

/** Models: picker (built-in and connectors), loading, reasoning effort, turn statistics. */
export interface ModelsDomain {
  showModelManager: boolean;
  readonly selectedModel: string;
  readonly selectedModelLabel: string;
  readonly selectedConnector: string | number | null;
  readonly selectedEngineMeta: { label?: string; n_ctx?: number; llamacpp?: boolean } | null;
  readonly builtinAllowed: boolean;
  /** The account may choose its model: the lists of models are shown. */
  readonly modelChoice: boolean;
  readonly noEngineAllowed: boolean;
  readonly canManageModels: boolean;
  readonly builtinEngine: VisibleEngine | null;
  /** Load and unload buttons of the built-in engine: right to manage AND an engine that loads on demand. */
  readonly builtinLoading: boolean;
  readonly llmHealth: EngineHealth | null;
  readonly availableModels: readonly string[];
  readonly modelsLoading: boolean;
  readonly modelsError: string;
  readonly isLoadingModel: string;
  readonly pickerConnectors: readonly LlmConnector[];
  readonly pickerConnState: Readonly<Record<string, ConnectorState | undefined>>;
  readonly pickerConnModels: Readonly<Record<string, readonly string[] | undefined>>;
  readonly pickerConnFree: Readonly<Record<string, Readonly<Record<string, boolean>> | undefined>>;
  readonly pickerConnLoading: Readonly<Record<string, boolean | undefined>>;
  /** Built-in models the server declares able to read images. */
  readonly visionModels: readonly string[];
  readonly effectiveParamsData: ParametersData | null;
  toggleModelMenu(): void;
  pickLocalModel(m: string): unknown;
  pickConnectorModel(conn: LlmConnector, m: string): unknown;
  isModelFailed(m: string): boolean;
  isModelLoaded(m: string): boolean;
  isConnModelLoaded(connId: string, m: string): boolean;
  fetchModelProps(m: string, key?: string): unknown;
  toggleLlmModel(m: string): unknown;
  toggleConnModel(conn: LlmConnector, m: string): unknown;
  retryConnModels(connId: string): unknown;
  loadAvailableModels(): unknown;
  kvTextClass(pct: number): string;
  kvBarClass(pct: number): string;
  readonly modelLoadingId: string;
  readonly modelLoadPct: number | null;
  readonly modelLoadStage: string;
  readonly reasoningEffortValues: readonly string[];
  readonly samplingOverride: Partial<SamplingOverride>;
  pickReasoningEffort(v: string | null): void;
  readonly liveGen: LiveStats | null;
  readonly ctxUsage: Occupancy | null;
  /** Cache taken over (tokens read, total input, share) on the open conversation; null without a measure. */
  readonly cacheConversation: CacheConversation | null;
  fmtCtxUsage(u: Occupancy): string;
}

export interface ChatListItem {
  id: string;
  title: string;
  _renamed?: boolean;
  project_id?: unknown;
  archived?: unknown;
  /** Text around the place a search found, when it is not the title. */
  excerpt?: FoundChat["excerpt"];
}

interface NotificationApp {
  id: string;
  kind: string;
  title: string;
  body?: string;
  created_at: string;
  read_at?: string | null;
}

/** Sidebar: brand, pages menu, chat search and history, notifications, account. */
export type BarDomain = Pick<
  SurfaceChat,
  | "activeRunIds"
  | "bulkArchiveChats"
  | "bulkDeleteChats"
  | "chatSearch"
  | "chatSearchRef"
  | "chatSelectMode"
  | "chatSelected"
  | "closeChatSearch"
  | "isSearchingChats"
  | "loadChat"
  | "openChatSearch"
  | "openFound"
  | "renameChat"
  | "searchOpen"
  | "showMcpPanel"
  | "startNewChat"
  | "toggleChatSelect"
  | "toggleChatSelectMode"
  | "togglePanel"
> & {
  showSidebar: boolean;
  currentView: string;
  readonly currentChatId: string | null;
  readonly editorFullscreen: boolean;
  readonly showEditor: boolean;
  readonly features: { agents?: boolean };
  readonly settings: {
    enable_mcp?: boolean;
    enable_editor?: boolean;
  };
  readonly currentSkin: { mascot?: string };
  readonly brandName: string;
  readonly appLogo: string;
  readonly user: { avatar?: string; username: string; is_admin?: boolean; role?: string };
  /** Conversations of the sidebar, newest first. */
  readonly chatHistory: readonly ChatListItem[];
  /** Conversation being opened (row marked before the reply), or `null`. */
  readonly openingChat: string | null;
  /** Starts reading a conversation on its row press, before the click that opens it. */
  preloadChat(id: string): void;
  readonly notifications: readonly NotificationApp[];
  readonly notifUnread: number;
  readonly showNotifPanel: boolean;
  readonly notifLoading: boolean;
  readonly notifError: boolean;
  readonly notifHasMore: boolean;
  readonly notifNowTick: number;
  notifTimeAgo(ts: string, tick: number): string;
  notifIcon(kind: string): string;
  notifTitle(n: NotificationApp): string;
  notifBody(n: NotificationApp): string;
  isNotifNew(n: NotificationApp): boolean;
  openNotifItem(n: NotificationApp): unknown;
  toggleNotifReadState(n: NotificationApp): unknown;
  deleteNotif(id: string): unknown;
  markAllNotifsRead(): unknown;
  clearNotifs(): unknown;
  loadNotifications(): unknown;
  loadMoreNotifs(): unknown;
  toggleNotifPanel(): unknown;
  /** Menu of a conversation, whose row stays marked while it is open. */
  readonly contextMenu: { readonly isOpen: boolean; readonly item: { readonly id?: unknown } | null };
  openContextMenu(e: Event, type: string, item: ChatListItem): unknown;
  toggleEditor(): unknown;
  openRoutinesPage(): unknown;
  /** Image generation available: the "Studio" entry shows the account's images. */
  readonly imageAvailable: boolean;
  openStudio(): unknown;
  openAgentsPage(): unknown;
  openSettings(): unknown;
  goToAdmin(tab?: unknown): unknown;
  logout(): unknown;
  /** Account menu: help and information. */
  openHelp(): void;
  showInfoModal: boolean;
};

/** Chat column: file drop, composer (input, mentions, mic, plan mode, tasks), mascot perch. */
export type PageDomain = Pick<
  SurfaceChat,
  | "approvalGrants"
  | "approvalsOn"
  | "chatApprovalMode"
  | "attachedFiles"
  | "chatContainer"
  | "composeColRef"
  | "composerPlaceholder"
  | "composerPlusRef"
  | "editMessageText"
  | "handleChatDragEnter"
  | "handleChatDragLeave"
  | "handleChatDragOver"
  | "handleChatDrop"
  | "handleFileUpload"
  | "handleInputInput"
  | "handleInputKeydown"
  | "jobsChat"
  | "jobsOpen"
  | "jobsWakeQueue"
  | "jobsWakeInProgress"
  | "jobsWakesPlanned"
  | "jobsWakeDisabled"
  | "jobsLimits"
  | "jobsToggle"
  | "jobsStop"
  | "jobsStopAll"
  | "jobsToggleWake"
  | "jobsOpenLog"
  | "isMentionLoading"
  | "mentionFiles"
  | "mentionHasMore"
  | "mentionIndex"
  | "mentionQuery"
  | "mentionRecentCount"
  | "onMentionScroll"
  | "planMode"
  | "removeAttachedFile"
  | "revokeChatApproval"
  | "openAttachedFile"
  | "selectMention"
  | "setApprovalMode"
  | "setPlanMode"
  | "showApprovalMenu"
  | "showMentionDropdown"
  | "todoList"
  | "todoPanelOpen"
  | "toggleDictation"
  | "voiceBusy"
  | "voiceCanDictate"
  | "voiceState"
> & {
  readonly currentChatId: string | null;
  readonly messages: readonly unknown[];
  readonly isStreaming: boolean;
  inputMessage: string;
  inputRef: unknown;
  fileInput: unknown;
  homeHost: unknown;
  imgZoom: string | null;
  readonly showEditor: boolean;
  readonly settings: { enable_editor?: boolean; chat_width?: number };
  readonly isPerched: boolean;
  readonly perchX: string;
  readonly perchDuration: string;
  readonly perchAnim: string;
  readonly perchAsleep: boolean;
  readonly mascotId: string;
  openSettingsTab(tab: string): unknown;
  showToast(
    message: string,
    type?: string,
    opts?: { duration?: number; actionLabel?: string; onAction?: () => void },
  ): unknown;
  /** Opens a sub-agent's detail (message entry and execution rank). */
  openTaskModal(entry: { idx?: number; msg: unknown }, rank: number): void;
  cancelTaskRun(run: SubAgentRun): unknown;
};

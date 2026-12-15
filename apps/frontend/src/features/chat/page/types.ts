// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/types.ts — domains of the chat page (header, thread, composer, models, images), read and changed by its components. */
import type { Secret } from "@elpis/contracts";

import type { SurfaceChat } from "../core/chat";
import type { Attachment } from "../composer/composer";
import type { CacheConversation } from "../core/formats";
import type { ParametersData, SamplingOverride } from "../../settings/sampling";
import type { SubAgentRun } from "../tools/types";

interface PageSettings {
  enable_model_selector?: boolean;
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
  openHelp(): void;
  loadChat(id: string): unknown;
  renameChat(id: string, title: string): unknown;
  archiveChat(id: string): unknown;
  deleteChat(id: string): unknown;
}

/** Thread: scroll container, welcome, search in the conversation, "bottom" button, file drop. */
export interface ChatDomain {
  readonly chatDragOver: boolean;
  readonly messages: readonly unknown[];
  readonly showEditor: boolean;
  readonly settings: PageSettings;
  readonly mascotVisible: boolean;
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
  scrollToMessage(idx: number): void;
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

interface SlashEntry {
  name?: string;
  label?: string;
  desc?: string;
  icon?: string;
  args?: readonly { label: string }[];
  value?: string;
  title?: string;
  shared?: boolean;
  domain?: string;
  description?: string;
  iconClass?: string;
  index?: string;
}

interface PinnedSkill {
  name: string;
  description?: string;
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
  readonly showSlash: boolean;
  readonly slashLevel: string;
  readonly slashList: readonly SlashEntry[];
  readonly slashIdx: number;
  readonly slashRaw: { name?: string } | null;
  readonly slashHeaderIcon: string;
  readonly slashHeaderLabel: string;
  readonly slashHeaderCmd: string;
  selectSlash(item: SlashEntry): unknown;
  slashSetIdx(i: number): void;
  slashRowKey(item: SlashEntry, i: number): string;
  slashRowTitle(item: SlashEntry): string;
  slashCmdOk(item: SlashEntry): boolean;
  promptPreview(item: SlashEntry): string;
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
  pinnedSkills: readonly PinnedSkill[];
  removePinnedSkill(name: string): void;
  showComposerPlus: boolean;
  showSharedPrompts: boolean;
  sharedSelectMode: boolean;
  sharedSelected: (string | number)[];
  readonly inboxCount: number;
  readonly imageAvailable: boolean;
  readonly imageMode: boolean;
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
  toggleImageMode(): void;
  loadSharedPrompts(): unknown;
  deleteSelectedSharedPrompts(): unknown;
  clearAllSharedPrompts(): unknown;
  toggleSharedSelect(id: string | number): void;
  useSharedPrompt(content: string): void;
  deleteSharedPrompt(id: string | number, e: MouseEvent, title: string): unknown;
  readonly inputMessage: string;
  readonly attachedFiles: readonly Attachment[];
  readonly noEngineAllowed: boolean;
  sendMessage(): unknown;
  readonly currentChatId: string | null;
  readonly planMode: boolean;
  setPlanMode(on: boolean): unknown;
  manualCompress(): unknown;
  /** Catalogue of the "+", shared with the "/" menu: `null` until the list has been read. */
  readonly catalogueSkills: readonly SkillCatalog[] | null;
  readonly cataloguePrompts: readonly PromptCatalog[] | null;
  readonly templatesAll: readonly TemplateCatalog[] | null;
  preloadCatalogue(reload?: boolean): void;
  openTemplate(template: TemplateCatalog): unknown;
}

export interface SkillCatalog {
  name: string;
  description?: string;
  domain?: string;
}

export interface PromptCatalog {
  id: string | number;
  title: string;
  content: string;
  /** Received as a share: the "+" lists only the account's own prompts. */
  shared?: boolean;
}

export interface TemplateCatalog {
  name: string;
  title?: string;
  content: string;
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

export interface ContextUsage {
  used: number;
  total: number;
  pct: number;
  persisted?: boolean;
}

/** Models: picker (built-in and connectors), loading, reasoning effort, turn statistics. */
export interface ModelsDomain {
  readonly imageMode: boolean;
  showModelManager: boolean;
  readonly selectedModel: string;
  readonly selectedModelLabel: string;
  readonly selectedConnector: string | null;
  readonly selectedEngineMeta: { label?: string; n_ctx?: number } | null;
  readonly builtinAllowed: boolean;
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
  onModelMenuKeydown(e: KeyboardEvent): void;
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
  readonly showReasoningEffortMenu: boolean;
  toggleReasoningEffortMenu(): void;
  pickReasoningEffort(v: string | null): void;
  readonly liveGen: LiveStats | null;
  readonly ctxUsage: ContextUsage | null;
  /** Cache taken over (tokens read, total input, share) on the open conversation; null without a measure. */
  readonly cacheConversation: CacheConversation | null;
  fmtCtxUsage(u: ContextUsage): string;
}

interface ImageOptions {
  ratio: string;
  side: number;
  n: number;
  enhance: boolean;
  fixed: string;
  custom: boolean;
  cw: number;
  ch: number;
  seed: string | number;
  negative_prompt: string;
  steps: string | number;
  strength: number;
}

interface ImageToEdit {
  url: string;
  thumb_url?: string;
}

/** Composer Images mode: request options, image to edit, gallery. */
export interface ImageDomain {
  readonly imageMode: boolean;
  readonly imageEditRef: ImageToEdit | null;
  readonly imageOpts: ImageOptions;
  readonly imagePop: string;
  readonly imageStatus: { enhance_enabled?: boolean; max_side?: number; step?: number } | null;
  readonly imageFeatures: { seed?: boolean; steps?: boolean; negative?: boolean; strength?: boolean };
  readonly imageFixedSizes: readonly string[];
  readonly imageSides: readonly number[];
  readonly imageBaseRatios: readonly string[];
  readonly imageMaxN: number;
  readonly imageSeedSet: boolean;
  readonly attachedFiles: readonly Attachment[];
  clearImageEditRef(): void;
  closeImageMode(): void;
  setImageFixed(v: string): void;
  toggleImagePop(name: string): void;
  imageSize(): { w: number; h: number };
  ratioBox(r: string): Record<string, string>;
  imageFormatLabel(): string;
  imageBaseRatio(r: string): string;
  imageIsPortrait(r: string): boolean;
  imageFlipRatio(r: string): string;
  setImageRatio(r: string): void;
  flipImageRatio(): void;
  setImageSide(v: string): void;
  setImageN(v: string): void;
  imageSizeLabel(sz: string): string;
  toggleImageEnhance(): void;
  clearImageSeed(): void;
  openImageGallery(filter: string): void;
  setImageCustom(v: boolean): void;
}

export interface ChatListItem {
  id: string;
  title: string;
  _renamed?: boolean;
}

interface ChatGroup {
  key: string;
  label: string;
  items: readonly ChatListItem[];
}

interface NotificationApp {
  id: string;
  kind: string;
  title: string;
  body?: string;
  created_at: string;
  read_at?: string | null;
}

interface NotifGroup {
  label: string;
  items: readonly NotificationApp[];
}

/** Sidebar: brand, pages menu, chat search and history, notifications, account. */
export type BarDomain = Pick<
  SurfaceChat,
  | "activeRunIds"
  | "bulkArchiveChats"
  | "bulkDeleteChats"
  | "chatSearch"
  | "chatSearchRef"
  | "chatSearchResults"
  | "chatSelectMode"
  | "chatSelected"
  | "closeChatSearch"
  | "isSearchingChats"
  | "loadChat"
  | "openChatSearch"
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
  readonly groupedHistory: readonly ChatGroup[];
  /** Conversation being opened (row marked before the reply), or `null`. */
  readonly openingChat: string | null;
  /** Starts reading a conversation on its row press, before the click that opens it. */
  preloadChat(id: string): void;
  readonly notifications: readonly NotificationApp[];
  readonly groupedNotifications: readonly NotifGroup[];
  readonly notifUnread: number;
  readonly showNotifPanel: boolean;
  readonly notifLoading: boolean;
  readonly notifError: boolean;
  readonly notifHasMore: boolean;
  readonly notifNowTick: number;
  notifTimeAgo(ts: string, tick: number): string;
  notifIcon(kind: string): string;
  notifColor(kind: string): string;
  isNotifNew(n: NotificationApp): boolean;
  openNotifItem(n: NotificationApp): unknown;
  toggleNotifReadState(n: NotificationApp): unknown;
  deleteNotif(id: string): unknown;
  markAllNotifsRead(): unknown;
  clearNotifs(): unknown;
  loadNotifications(): unknown;
  loadMoreNotifs(): unknown;
  toggleNotifPanel(): unknown;
  openContextMenu(e: Event, type: string, item: ChatListItem): unknown;
  toggleEditor(): unknown;
  openRoutinesPage(): unknown;
  /** "More" submenu of the open panel (Library, Studio, Agents). */
  pagesMenuOpen: boolean;
  /** Image generation available: the "Library" entry opens the gallery. */
  readonly imageAvailable: boolean;
  openImageGallery(filter: string): unknown;
  openAgentsPage(): unknown;
  openStudio(): unknown;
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
  | "imageMode"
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
  | "selectMention"
  | "setPlanMode"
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
  showToast(
    message: string,
    type?: string,
    opts?: { duration?: number; actionLabel?: string; onAction?: () => void },
  ): unknown;
  /** Opens a sub-agent's detail (message entry and execution rank). */
  openTaskModal(entry: { idx?: number; msg: unknown }, rank: number): void;
  cancelTaskRun(run: SubAgentRun): unknown;
};

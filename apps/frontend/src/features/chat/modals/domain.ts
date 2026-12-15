// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/modals/domain.ts — injected domain of the chat windows and the common windows (transfer, run details): chat surface plus the keys of the legacy root (app.js, console) their templates read. */
import { inject, onMounted, provide } from "vue";
import type { InjectionKey } from "vue";

import { log } from "../../../platform/log";
import type { SurfaceChat } from "../core/chat";
import type { ChatMessageData } from "../core/types";

export interface TransferModalState {
  active: boolean;
  title: string;
  filename?: string;
  mode?: string;
  error?: string;
  done?: boolean;
  waiting?: boolean;
  waitLabel?: string;
  elapsed: number;
  indeterminate?: boolean;
  percent: number;
  loaded: number;
  total?: number;
}

/** Legacy root keys read by the common windows (chat and console). */
interface CommonRoot {
  readonly transferModal: TransferModalState;
  closeTransferModal(): void;
  fmtBytes(n: number): string;
  fmtElapsed(sec: number): string;
}

type CommonModalsDomain = CommonRoot &
  Pick<
    SurfaceChat,
    | "runDetails"
    | "closeRunDetails"
    | "showRunDetails"
    | "toggleRunEvent"
    | "runDuration"
    | "runEventLabel"
    | "runEventMeta"
    | "runEventState"
    | "runClock"
    | "runExportHref"
    | "exportRun"
    | "runInput"
    | "runOutput"
    | "runTokensTitle"
  >;

interface InfoApplication {
  name: string;
  version: string;
  teamName: string;
  engine: string;
  description: string;
  iconType: string;
  logoBb64?: string;
  logoUrl?: string;
}

interface SiteAx {
  site: string;
  elements?: number;
  paths?: number;
  transitions?: number;
  has_credentials?: boolean;
  cred_username?: string;
}

/** Legacy root keys (app.js, app-settings.js, app-admin.js) read by the small chat windows. */
interface MiscRoot {
  showInfoModal: boolean;
  readonly appInfo: InfoApplication;
  readonly appLogo: string;
  showHelpModal: boolean;
  readonly isLoadingReadme: boolean;
  readonly readmeContent: string;
  readonly helpSection: string;
  imgZoom: string | null;
  showAxModal: boolean;
  readonly axSites: readonly SiteAx[];
  readonly axExpanded: Readonly<Record<string, boolean>>;
  readonly axTrees: Readonly<Record<string, string>>;
  readonly axTreeLoading: Readonly<Record<string, boolean>>;
  readonly axLoading: boolean;
  loadAxSites(): unknown;
  toggleAxSite(site: string): unknown;
  goToAdmin(tab?: string): unknown;
  readonly user: { readonly role?: string } | null;
  readonly currentChatId: string | null;
}

export type ChatModalsDomain = CommonModalsDomain &
  MiscRoot &
  Pick<
    SurfaceChat,
    | "templateFill"
    | "cancelTemplateFill"
    | "submitTemplateFill"
    | "templateFillKeydown"
    | "fmtPropVal"
    | "taskModalStep"
    | "closeTaskModal"
    | "taskModalRun"
    | "fmtTokens"
    | "fmtToolMs"
    | "toolInfo"
    | "closeToolInfo"
    | "assistantForm"
    | "launchAssistantForm"
    | "renderMarkdown"
    | "handleMarkdownClick"
    | "imageViewer"
    | "imageViewerCurrent"
    | "imageViewerInfo"
    | "imageViewerPrompt"
    | "imageViewerNamePrompt"
    | "imageViewerStep"
    | "imageViewerKeydown"
    | "closeImageViewer"
    | "imageCanEdit"
    | "editGeneratedImage"
    | "downloadImage"
    | "copyImageText"
    | "openImageChat"
    | "removeImage"
    | "imageGallery"
    | "closeImageGallery"
    | "imageGalleryKeydown"
    | "setGalleryFilter"
    | "onGalleryScroll"
    | "imageCellState"
    | "openGalleryItem"
    | "markImageExpired"
  > & {
    showModelProps: boolean;
    readonly modelPropsLoading: boolean;
    readonly modelPropsData: unknown;
    readonly taskModal: { idx: number; ri: number; cid: string | null; snap: unknown } | null;
    readonly messages: readonly ChatMessageData[];
  };

export const MODALS_DOMAIN_KEY: InjectionKey<ChatModalsDomain> = Symbol("elpis:chat:modales");

const COMMON_KEYS: Readonly<Record<keyof CommonModalsDomain, true>> = {
  transferModal: true,
  closeTransferModal: true,
  fmtBytes: true,
  fmtElapsed: true,
  runDetails: true,
  closeRunDetails: true,
  showRunDetails: true,
  toggleRunEvent: true,
  runDuration: true,
  runEventLabel: true,
  runEventMeta: true,
  runEventState: true,
  runClock: true,
  runExportHref: true,
  exportRun: true,
  runInput: true,
  runOutput: true,
  runTokensTitle: true,
};

const CHAT_KEYS: Readonly<Record<Exclude<keyof ChatModalsDomain, keyof CommonModalsDomain>, true>> = {
  templateFill: true,
  cancelTemplateFill: true,
  submitTemplateFill: true,
  templateFillKeydown: true,
  fmtPropVal: true,
  taskModalStep: true,
  closeTaskModal: true,
  taskModalRun: true,
  fmtTokens: true,
  fmtToolMs: true,
  toolInfo: true,
  closeToolInfo: true,
  assistantForm: true,
  launchAssistantForm: true,
  renderMarkdown: true,
  handleMarkdownClick: true,
  imageViewer: true,
  imageViewerCurrent: true,
  imageViewerInfo: true,
  imageViewerPrompt: true,
  imageViewerNamePrompt: true,
  imageViewerStep: true,
  imageViewerKeydown: true,
  closeImageViewer: true,
  imageCanEdit: true,
  editGeneratedImage: true,
  downloadImage: true,
  copyImageText: true,
  openImageChat: true,
  removeImage: true,
  imageGallery: true,
  closeImageGallery: true,
  imageGalleryKeydown: true,
  setGalleryFilter: true,
  onGalleryScroll: true,
  imageCellState: true,
  openGalleryItem: true,
  markImageExpired: true,
  showInfoModal: true,
  appInfo: true,
  appLogo: true,
  showHelpModal: true,
  isLoadingReadme: true,
  readmeContent: true,
  helpSection: true,
  imgZoom: true,
  showAxModal: true,
  axSites: true,
  axExpanded: true,
  axTrees: true,
  axTreeLoading: true,
  axLoading: true,
  loadAxSites: true,
  toggleAxSite: true,
  goToAdmin: true,
  user: true,
  currentChatId: true,
  showModelProps: true,
  modelPropsLoading: true,
  modelPropsData: true,
  taskModal: true,
  messages: true,
};

/** Reads the domain provided by the root; its absence is a mount error. */
export function useModalsDomain(): ChatModalsDomain {
  const value = inject(MODALS_DOMAIN_KEY, null);
  if (value === null) throw new Error("chat modals domain not provided");
  return value;
}

/** Expected keys missing from the root (`console`: common windows only). */
export function missingModalKeys(root: object, consoleOnly: boolean): string[] {
  const keys = Object.keys(COMMON_KEYS).concat(consoleOnly ? [] : Object.keys(CHAT_KEYS));
  return keys.filter((k) => !(k in root));
}

/** Provides the domain from the legacy root; to call in its `setup`. */
export function provideModalsDomain(root: object, consoleOnly = false): void {
  provide(MODALS_DOMAIN_KEY, root as ChatModalsDomain);
  onMounted(() => {
    const missing = missingModalKeys(root, consoleOnly);
    if (missing.length) log.warn(`[chat] domain "modals": missing from the root: ${missing.join(", ")}`);
  });
}

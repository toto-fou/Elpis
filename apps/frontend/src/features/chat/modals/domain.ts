// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/modals/domain.ts — injected domain of the chat windows and the common windows (run details, help): chat surface plus the keys of the legacy root (app.js, console) their templates read. */
import type { InjectionKey, ShallowUnwrapRef } from "vue";

import { useDomain } from "../../../utils/domain";
import type { SurfaceChat } from "../core/chat";
import type { ChatMessageData } from "../core/types";
import type { AxWindow } from "./ax-memory";

/** Help window of the chat and of the console. */
interface HelpRoot {
  showHelpModal: boolean;
  readonly isLoadingReadme: boolean;
  readonly readmeContent: string;
  readonly helpSection: string;
}

export type CommonModalsDomain = Pick<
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
> &
  HelpRoot;

interface InfoApplication {
  name: string;
  version: string;
  teamName: string;
  engine: string;
  description: string;
  logoUrl?: string;
}

/** Legacy root keys (app.js, app-settings.js, app-admin.js) read by the small chat windows. */
interface MiscRoot {
  showInfoModal: boolean;
  readonly appInfo: InfoApplication;
  readonly appLogo: string;
  imgZoom: string | null;
  goToAdmin(tab?: string): unknown;
  readonly user: { readonly role?: string } | null;
}

export type ChatModalsDomain = CommonModalsDomain &
  MiscRoot &
  ShallowUnwrapRef<Omit<AxWindow, "openAxModal">> &
  Pick<
    SurfaceChat,
    | "templateFill"
    | "cancelTemplateFill"
    | "submitTemplateFill"
    | "templateFillKeydown"
    | "filledTemplate"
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
    | "imageViewer"
    | "imageViewerCurrent"
    | "imageViewerInfo"
    | "imageViewerPrompt"
    | "imageViewerNamePrompt"
    | "imageViewerStep"
    | "imageViewerKeydown"
    | "closeImageViewer"
    | "imageCanEdit"
    | "openImageInStudio"
    | "downloadImage"
    | "copyImageText"
    | "removeImage"
  > & {
    showModelProps: boolean;
    readonly modelPropsLoading: boolean;
    readonly modelPropsData: unknown;
    readonly taskModal: { idx: number; ri: number; cid: string | null; snap: unknown } | null;
    readonly messages: readonly ChatMessageData[];
  };

export const MODALS_DOMAIN_KEY: InjectionKey<ChatModalsDomain> = Symbol("elpis:chat:modales");
/** The same key for the windows the console opens too: they only see what both roots have. */
export const COMMON_MODALS_KEY: InjectionKey<CommonModalsDomain> = MODALS_DOMAIN_KEY;

export const useModalsDomain = (): ChatModalsDomain => useDomain(MODALS_DOMAIN_KEY);

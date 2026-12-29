// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/domain.ts — Studio domain injected into its SFC components: the module surface and the root keys its templates read. */
import type { InjectionKey, ShallowUnwrapRef } from "vue";

import { useDomain } from "../../utils/domain";
import type { StudioSurface } from "./studio";

/** Root keys (navigation, chat list, full-screen image, shared menu) read by the Studio templates. */
interface StudioRoot {
  currentView: string;
  readonly currentChatId: string | null;
  readonly currentChatTitle: string;
  readonly chats: readonly { readonly id: string; readonly title: string }[];
  imgZoom: string | null;
  readonly contextMenu: {
    readonly isOpen: boolean;
    readonly type: string;
    readonly item: { readonly id?: string } | null;
  };
  openContextMenu(event: MouseEvent, type: string, item: { id: string }): void;
  handleContextAction(action: string): void;
}

export type StudioDomain = ShallowUnwrapRef<StudioSurface> & StudioRoot;

export const STUDIO_KEY: InjectionKey<StudioDomain> = Symbol("elpis:studio");

export const useStudioDomain = (): StudioDomain => useDomain(STUDIO_KEY);

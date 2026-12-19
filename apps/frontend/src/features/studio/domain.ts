// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/domain.ts — Studio domain injected into its SFC components: the module surface and the root keys its templates read. */
import { inject, onMounted, provide } from "vue";
import type { InjectionKey, ShallowUnwrapRef } from "vue";

import { log } from "../../platform/log";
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

/** Root keys, complete at compile time; `studio` stands for the module surface. */
const ROOT_KEYS: Readonly<Record<keyof StudioRoot | "openStudio", true>> = {
  currentView: true,
  currentChatId: true,
  currentChatTitle: true,
  chats: true,
  imgZoom: true,
  contextMenu: true,
  openContextMenu: true,
  handleContextAction: true,
  openStudio: true,
};

export function useStudioDomain(): StudioDomain {
  const value = inject(STUDIO_KEY, null);
  if (value === null) throw new Error("studio domain not provided");
  return value;
}

/** Provides the domain from the root; call it in its `setup`. */
export function provideStudioDomain(root: object): void {
  provide(STUDIO_KEY, root as StudioDomain);
  onMounted(() => {
    const missing = Object.keys(ROOT_KEYS).filter((k) => !(k in root));
    if (missing.length) log.warn(`[studio] domain: missing from the root: ${missing.join(", ")}`);
  });
}

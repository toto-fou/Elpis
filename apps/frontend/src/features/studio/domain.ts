// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/domain.ts — Studio domain injected into the SFC page: the menu, mini-chat and automation surfaces, and the root key the template reads. */
import { inject, onMounted, provide } from "vue";
import type { InjectionKey, ShallowUnwrapRef } from "vue";

import { log } from "../../platform/log";
import type { StudioAutomationSurface } from "./automation";
import type { StudioChatSurface } from "./mini-chat";
import type { StudioMenuSurface } from "./menu";

export interface StudioRoot {
  currentView: string;
}

export type StudioDomain = ShallowUnwrapRef<StudioMenuSurface> &
  ShallowUnwrapRef<StudioChatSurface> &
  ShallowUnwrapRef<StudioAutomationSurface> &
  StudioRoot;

export const STUDIO_KEY: InjectionKey<StudioDomain> = Symbol("elpis:studio");

const ROOT_KEYS: readonly string[] = ["currentView", "studioFrame", "studioTab", "autoCode"];

export function useStudioDomain(): StudioDomain {
  const value = inject(STUDIO_KEY, null);
  if (value === null) throw new Error("Studio domain not provided");
  return value;
}

export function provideStudioDomain(root: object): void {
  provide(STUDIO_KEY, root as StudioDomain);
  onMounted(() => {
    const missing = ROOT_KEYS.filter((k) => !(k in root));
    if (missing.length) log.warn(`[studio] domain: missing from the root: ${missing.join(", ")}`);
  });
}

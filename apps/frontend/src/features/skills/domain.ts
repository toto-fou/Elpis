// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/skills/domain.ts — skills domain injected into the SFC tab: the module surface and the legacy root keys the template reads. */
import { inject, onMounted, provide } from "vue";
import type { InjectionKey, ShallowUnwrapRef } from "vue";

import { log } from "../../platform/log";
import type { SkillsSurface } from "./skills";

interface SkillsRoot {
  settingsTab: string;
  renderMarkdown(source: string): string;
  handleMarkdownClick(ev: MouseEvent): unknown;
  openAssistant(id: string, pre?: Record<string, string>): unknown;
}

export type SkillsDomain = ShallowUnwrapRef<SkillsSurface> & SkillsRoot;

export const SKILLS_KEY: InjectionKey<SkillsDomain> = Symbol("elpis:skills");

const ROOT_KEYS: Readonly<Record<keyof SkillsRoot | "skillsByScope", true>> = {
  settingsTab: true,
  renderMarkdown: true,
  handleMarkdownClick: true,
  openAssistant: true,
  skillsByScope: true,
};

export function useSkillsDomain(): SkillsDomain {
  const value = inject(SKILLS_KEY, null);
  if (value === null) throw new Error("skills domain not provided");
  return value;
}

export function provideSkillsDomain(root: object): void {
  provide(SKILLS_KEY, root as SkillsDomain);
  onMounted(() => {
    const missing = Object.keys(ROOT_KEYS).filter((k) => !(k in root));
    if (missing.length) log.warn(`[skills] domain: missing from the root: ${missing.join(", ")}`);
  });
}

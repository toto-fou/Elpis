// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/skills/domain.ts — skills domain injected into the SFC tab: the module surface and the legacy root keys the template reads. */
import type { InjectionKey, ShallowUnwrapRef } from "vue";

import { useDomain } from "../../utils/domain";
import type { SkillsSurface } from "./skills";

interface SkillsRoot {
  settingsTab: string;
  renderMarkdown(source: string): string;
  handleMarkdownClick(ev: MouseEvent): unknown;
  openAssistant(id: string, pre?: Record<string, string>): unknown;
}

export type SkillsDomain = ShallowUnwrapRef<SkillsSurface> & SkillsRoot;

export const SKILLS_KEY: InjectionKey<SkillsDomain> = Symbol("elpis:skills");

export const useSkillsDomain = (): SkillsDomain => useDomain(SKILLS_KEY);

// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/routines/domain.ts — routines domain injected into their SFC components: the module surface and the root keys the templates read. */
import type { InjectionKey, ShallowUnwrapRef } from "vue";

import { useDomain } from "../../utils/domain";
import type { McpCategory, RoutinesSurface } from "./routines";

interface PersonalAgent {
  name: string;
  description?: string;
  [key: string]: unknown;
}

interface ConnectorChoice {
  id: number | string;
  label?: string;
  name?: string;
  [key: string]: unknown;
}

interface PinnedServer {
  id: number | string;
  name?: string;
  type?: string;
  shared?: boolean;
  [key: string]: unknown;
}

/** Root keys (chat, settings) read by the routines templates. */
interface RoutinesRoot {
  currentView: string;
  mcpUserCategories: McpCategory[];
  pinnedServers: PinnedServer[];
  pickerConnectors: ConnectorChoice[];
  builtinAllowed: boolean;
  modelChoice: boolean;
  features: { agents?: boolean; [key: string]: unknown } | null;
  settings: { custom_agents?: PersonalAgent[]; [key: string]: unknown };
  renderMarkdown(source: string): string;
  openAssistant(id: string, pre?: Record<string, string>): void;
}

export type RoutinesDomain = ShallowUnwrapRef<Omit<RoutinesSurface, `_${string}`>> & RoutinesRoot;

export const ROUTINES_KEY: InjectionKey<RoutinesDomain> = Symbol("elpis:routines");

export const useRoutinesDomain = (): RoutinesDomain => useDomain(ROUTINES_KEY);

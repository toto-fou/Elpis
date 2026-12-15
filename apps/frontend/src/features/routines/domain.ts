// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/routines/domain.ts — routines domain injected into their SFC components: the module surface and the legacy root keys (app.js) the templates read. */
import { inject, onMounted, provide } from "vue";
import type { InjectionKey, ShallowUnwrapRef } from "vue";

import { log } from "../../platform/log";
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
  builtinAllowed: Record<string, boolean>;
  features: { agents?: boolean; [key: string]: unknown } | null;
  settings: { custom_agents?: PersonalAgent[]; [key: string]: unknown };
  renderMarkdown(source: string): string;
  openAssistant(id: string, pre?: Record<string, string>): void;
}

export type RoutinesDomain = ShallowUnwrapRef<Omit<RoutinesSurface, `_${string}`>> & RoutinesRoot;

export const ROUTINES_KEY: InjectionKey<RoutinesDomain> = Symbol("elpis:routines");

/** Root keys, complete at compile time; `routines` stands for the module surface. */
const ROOT_KEYS: Readonly<Record<keyof RoutinesRoot | "routines", true>> = {
  currentView: true,
  mcpUserCategories: true,
  pinnedServers: true,
  pickerConnectors: true,
  builtinAllowed: true,
  features: true,
  settings: true,
  renderMarkdown: true,
  openAssistant: true,
  routines: true,
};

export function useRoutinesDomain(): RoutinesDomain {
  const value = inject(ROUTINES_KEY, null);
  if (value === null) throw new Error("routines domain not provided");
  return value;
}

function missingRootKeys(root: object): string[] {
  return Object.keys(ROOT_KEYS).filter((k) => !(k in root));
}

/** Provides the domain from the legacy root; call it in its `setup`. */
export function provideRoutinesDomain(root: object): void {
  provide(ROUTINES_KEY, root as RoutinesDomain);
  onMounted(() => {
    const missing = missingRootKeys(root);
    if (missing.length) log.warn(`[routines] domain: missing from the root: ${missing.join(", ")}`);
  });
}

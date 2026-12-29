// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/domain.ts — settings domain injected into its SFC components: surfaces of the carried families plus the root keys that their templates read. */
import type { InjectionKey, ShallowUnwrapRef } from "vue";

import { useDomain } from "../../utils/domain";
import type { SamplingSurface } from "./sampling";
import type { SettingsSurface } from "./settings";
import type { ChatConfig, AppSettings, SettingsUser } from "./types";

interface ToolCategory {
  name: string;
  title?: string;
  description?: string;
  read_only?: boolean;
}
export interface RootToolCategory {
  name: string;
  label: string;
  icon: string;
  color: string;
  hidden?: boolean;
  default_on?: boolean;
  tools?: ToolCategory[];
  [key: string]: unknown;
}
interface ManifestServer {
  name: string;
  description?: string;
  type?: string;
  default_on?: boolean;
}
interface ImageState {
  tool_enabled?: boolean;
  enhance_enabled?: boolean;
  keep_per_user?: number;
  stored?: number;
  [key: string]: unknown;
}
interface HomeConfig {
  type?: string;
  image_b64?: string;
  icon?: string;
  [key: string]: unknown;
}
interface ServerFeatures {
  agents?: boolean;
  voice_stt?: boolean;
  voice_tts?: boolean;
  [key: string]: unknown;
}

/** Root keys (chat, images, mascot) read by the settings templates. */
interface RootSettings {
  settings: AppSettings;
  skillEditMode: string;
  config: ChatConfig;
  user: SettingsUser;
  features: ServerFeatures;
  fmtPropVal(value: unknown): string;
  selectedConnector: string;
  showMcpPanel: boolean;
  localTools: Record<string, boolean>;
  openToolCats: Record<string, boolean>;
  mcpUserCategories: RootToolCategory[];
  manifestServers: ManifestServer[];
  manifestTools: Record<string, boolean>;
  toggleToolCatOpen(name: string): void;
  openToolInfo(tool: ToolCategory, cat: RootToolCategory): void;
  activeTools(cat: RootToolCategory): string[];
  setActiveTools(cat: RootToolCategory, names: string[]): void;
  loadMcpUserCategories(): unknown;
  /** Agents page: current view, opening on the grid and return to chat. */
  currentView: string;
  openAgentsPage(): unknown;
  closeAgentsPage(): unknown;
  openSkillsTab(): unknown;
  openAssistant(id: string, pre?: Record<string, string>): void;
  openAxModal(): unknown;
  notifyOSSupported: boolean;
  notifyOSSecure: boolean;
  notifyOSEnabled: boolean;
  toggleNotifyOS(): unknown;
  welcomeConfig: HomeConfig | null;
  appLogo: string;
  mascotId: string;
  mascotsOffered: boolean;
  homeChoices: { id: string; label: string }[];
  chooseHome(id: string): void;
  motionReduced: boolean;
  imageStatus: ImageState | null;
  imageMaxN: number;
  imageIsPortrait(ratio: string): boolean;
  imageFlipRatio(ratio: string): string;
  imageBaseRatio(ratio: string): string;
  imageBaseRatios: readonly string[];
  imageSides: readonly number[];
  imageFixedSizes: readonly string[];
  setPrefRatio(ratio: string): void;
  flipPrefRatio(): void;
  ratioBox(ratio: string): Record<string, string>;
  openStudio(): unknown;
}

/** Surface the templates see: refs unwrapped, internal functions (`_…`) removed. */
type Surface<T> = ShallowUnwrapRef<Omit<T, `_${string}`>>;

export type SettingsDomain = Surface<SamplingSurface> & Surface<SettingsSurface> & RootSettings;

export const SETTINGS_DOMAIN_KEY: InjectionKey<SettingsDomain> = Symbol("elpis:reglages");

export const useSettingsDomain = (): SettingsDomain => useDomain(SETTINGS_DOMAIN_KEY);

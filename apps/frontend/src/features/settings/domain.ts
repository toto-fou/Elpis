// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/domain.ts — settings domain injected into its SFC components: surfaces of the carried families plus the keys of the historical root (app.js) that their templates read. */
import { inject, onMounted, provide } from "vue";
import type { InjectionKey, ShallowUnwrapRef } from "vue";

import { log } from "../../platform/log";
import type { SamplingSurface } from "./sampling";
import type { SettingsSurface } from "./settings";
import type { ChatConfig, AppSettings, SettingsUser } from "./types";

interface ToolCategory {
  name: string;
  title?: string;
  description?: string;
  read_only?: boolean;
}
interface RootToolCategory {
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
interface DesktopTarget {
  name: string;
  os: string;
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

/** Root keys (app.js, chat, images, studio, mascot) read by the settings templates. */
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
  catToolsCount(cat: RootToolCategory): number;
  mcpCategoryBgClass(cat: RootToolCategory): string;
  mcpCategoryToggleClass(cat: RootToolCategory): string;
  toggleToolCatOpen(name: string): void;
  openToolInfo(tool: ToolCategory, cat: RootToolCategory): void;
  isToolOn(name: string): boolean;
  toggleTool(name: string): void;
  resetCatTools(cat: RootToolCategory): void;
  loadMcpUserCategories(): unknown;
  /** Agents page: current view, opening on the grid and return to chat. */
  currentView: string;
  openAgentsPage(): unknown;
  closeAgentsPage(): unknown;
  openSkillsTab(): unknown;
  openAssistant(id: string, pre?: Record<string, string>): void;
  openAxModal(): unknown;
  studioTargets: DesktopTarget[];
  desktopActiveTarget: string;
  setDesktopActiveTarget(name: string): void;
  ensureDesktopTargets(): unknown;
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
  openImageGallery(mode?: string): unknown;
}

/** Surface the templates see: refs unwrapped, internal functions (`_…`) removed. */
type Surface<T> = ShallowUnwrapRef<Omit<T, `_${string}`>>;

export type SettingsDomain = Surface<SamplingSurface> & Surface<SettingsSurface> & RootSettings;

export const SETTINGS_DOMAIN_KEY: InjectionKey<SettingsDomain> = Symbol("elpis:reglages");

/** Root keys, complete at compile time; `showSamplingPanel` stands for the sampling surface. */
const KEYS: Readonly<Record<keyof RootSettings | "showSamplingPanel", true>> = {
  settings: true,
  skillEditMode: true,
  config: true,
  user: true,
  features: true,
  fmtPropVal: true,
  selectedConnector: true,
  showMcpPanel: true,
  localTools: true,
  openToolCats: true,
  mcpUserCategories: true,
  manifestServers: true,
  manifestTools: true,
  catToolsCount: true,
  mcpCategoryBgClass: true,
  mcpCategoryToggleClass: true,
  toggleToolCatOpen: true,
  openToolInfo: true,
  isToolOn: true,
  toggleTool: true,
  resetCatTools: true,
  loadMcpUserCategories: true,
  currentView: true,
  openAgentsPage: true,
  closeAgentsPage: true,
  openSkillsTab: true,
  openAssistant: true,
  openAxModal: true,
  studioTargets: true,
  desktopActiveTarget: true,
  setDesktopActiveTarget: true,
  ensureDesktopTargets: true,
  notifyOSSupported: true,
  notifyOSSecure: true,
  notifyOSEnabled: true,
  toggleNotifyOS: true,
  welcomeConfig: true,
  appLogo: true,
  mascotId: true,
  mascotsOffered: true,
  homeChoices: true,
  chooseHome: true,
  motionReduced: true,
  imageStatus: true,
  imageMaxN: true,
  imageIsPortrait: true,
  imageFlipRatio: true,
  imageBaseRatio: true,
  imageBaseRatios: true,
  imageSides: true,
  imageFixedSizes: true,
  setPrefRatio: true,
  flipPrefRatio: true,
  ratioBox: true,
  openImageGallery: true,
  showSamplingPanel: true,
};

/** Reads the domain provided by an ancestor; its absence is a mount error. */
export function useSettingsDomain(): SettingsDomain {
  const value = inject(SETTINGS_DOMAIN_KEY, null);
  if (value === null) throw new Error("settings domain not provided");
  return value;
}

function missingRootKeys(root: object): string[] {
  return Object.keys(KEYS).filter((k) => !(k in root));
}

/** Provides the domain from the historical root; call it in its `setup`. */
export function provideSettingsDomain(root: object): void {
  provide(SETTINGS_DOMAIN_KEY, root as SettingsDomain);
  onMounted(() => {
    const missing = missingRootKeys(root);
    if (missing.length) log.warn(`[settings] domain: missing from the root: ${missing.join(", ")}`);
  });
}

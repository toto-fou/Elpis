// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/types.ts — types communs des réglages du compte : document `settings`, serveurs MCP, agents, contexte hôte et liens entre familles. */
import type { BetaChoices, BetaState, ModeReflexionAgent, UserSettings } from "@elpis/contracts";
import type * as Vue from "vue";
import type { Ref } from "vue";

import type { ClientHttp } from "../../platform/http/client";

export type VueReglages = Pick<typeof Vue, "computed" | "nextTick" | "ref" | "watch">;

export interface PaireMcp {
  name: string;
  value: string;
  has_value: boolean;
}

export interface ServeurMcp {
  id: string;
  name: string;
  type: string;
  url: string;
  command: string;
  visible: boolean;
  auth_mode?: string;
  auth_user?: string;
  auth_secret?: string;
  has_auth?: boolean;
  headers?: PaireMcp[];
  env?: PaireMcp[];
  /** Secret du coffre illisible, retiré ou non repris : à ressaisir. */
  secret_error?: string;
  [cle: string]: unknown;
}

export interface AgentPerso {
  name: string;
  description?: string;
  prompt?: string;
  tool_categories?: string[];
  mcp_server_ids?: string[];
  max_iters?: number;
  enabled?: boolean;
  read_only?: boolean;
  thinking?: ModeReflexionAgent;
  /** L'agent peut utiliser la session web du compte (posé seulement à vrai). */
  user_browser_session?: true;
  [cle: string]: unknown;
}

interface PreferencesImage {
  ratio: string;
  side: number;
  n: number;
  enhance: boolean;
  [cle: string]: unknown;
}

/** Account settings fields that the page narrows beyond the contract (the contract keeps them loose: dictionaries or unknown). */
interface NarrowedFields {
  image_prefs?: PreferencesImage;
  custom_agents?: AgentPerso[];
  shared_mcp_visible?: string[];
  mcp_servers?: ServeurMcp[];
  chat_width?: number;
}

/** The `/api/settings` document as the page holds it: contract types, server-computed values, unknown keys kept. */
export type ReglagesApp = Omit<UserSettings, keyof NarrowedFields> &
  NarrowedFields & {
    assistant_name?: string;
    sandbox_path_display?: string;
    enable_model_selector?: boolean;
    beta?: BetaState;
    beta_features?: BetaChoices;
    [cle: string]: unknown;
  };

export interface ConfigChat {
  active_mcp_ids: string[];
  [cle: string]: unknown;
}

export interface UtilisateurReglages {
  username: string;
  role?: string;
  avatar?: string;
  [cle: string]: unknown;
}

/** Refs de la racine lues par les réglages. */
export interface RefsReglages {
  user: Ref<UtilisateurReglages | null>;
  settings: Ref<ReglagesApp>;
  config: Ref<ConfigChat>;
  inputMessage: Ref<string>;
  inputRef: Ref<HTMLTextAreaElement | null>;
  feuilleEditeur?: Ref<string>;
}

/** Services de l'hôte (racine) que les réglages appellent. */
export interface CtxReglages {
  showToast(
    message: string,
    type?: string,
    options?: {
      duration?: number;
      actionLabel?: string;
      onAction?: () => void;
      onExpire?: () => void;
      cle?: string;
    },
  ): void;
  /** Client REST typé de l'application. */
  http: ClientHttp;
  /** Clé de la section du guide qui correspond à l'écran en cours (fenêtre d'aide). */
  contexteAide?(): string;
  openConfirm(
    titre: string,
    texte: string,
    danger?: boolean,
    libelle?: string,
    annuler?: string,
  ): Promise<boolean>;
  openPrompt(titre: string, valeur: string, indice?: string): Promise<string | null | undefined>;
  nextTick?: () => Promise<void>;
  loadAvailableModels?(): Promise<unknown>;
  loadMcpUserCategories?(): unknown;
  openAgentsPage?(): unknown;
  openSkillsTab?(): unknown;
  loadSandboxFiles?(): unknown;
  checkExternalModsSoon?(delai: number): unknown;
  loadChatsList?(): unknown;
  autoResize?(): unknown;
  openTemplate?(template: unknown): unknown;
  stopSpeaking?(): unknown;
}

/** Résultat d'une persistance ciblée : succès ou non, avec rejouer en cas d'échec. */
export interface OptionsPersistance {
  rollback?: () => void;
  okMsg?: string;
  silencieux?: boolean;
}

export const clonerValeur = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

declare global {
  interface Window {
    __ADMIN_ONLY_MODE__?: unknown;
  }
}

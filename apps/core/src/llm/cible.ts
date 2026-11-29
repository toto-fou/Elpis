// SPDX-License-Identifier: MIT
/** apps/core/src/llm/cible.ts — cible d'inférence de la requête (`LlmTarget`) portée par AsyncLocalStorage, et sa résolution par connecteur. */
import { AsyncLocalStorage } from "node:async_hooks";

import { bestEffort, warnThrottled } from "@elpis/common";
import { config } from "@elpis/config";

import { parseId } from "./identifiers";
import { connecteurs } from "./ports";
import type { ConnecteurSecret, PortConnecteurs } from "./ports";
import { profilDuType } from "./profils";
import type { ProfilMoteur } from "./profils";

export interface ChampsCible {
  wire?: string;
  providerType?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  connectorId?: number | null;
  isDefault?: boolean;
}

/** Connecteur visé par la requête ; `baseUrl` vide et `isDefault` = moteur intégré (`LLAMA_URL`). */
export class LlmTarget {
  wire: string;
  providerType: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  connectorId: number | null;
  isDefault: boolean;

  constructor(champs: ChampsCible = {}) {
    this.wire = champs.wire ?? "openai";
    this.providerType = champs.providerType ?? "llamacpp";
    this.baseUrl = champs.baseUrl ?? "";
    this.apiKey = champs.apiKey ?? "";
    this.model = champs.model ?? "";
    this.connectorId = champs.connectorId ?? null;
    this.isDefault = champs.isDefault ?? true;
  }

  /** Profil du type déclaré (moteur intégré : `llama.engine` ; connecteur : son `provider_type`). */
  get profil(): ProfilMoteur {
    return profilDuType(this.providerType);
  }

  get isLocalLlamacpp(): boolean {
    return this.isDefault && this.isLlamacpp;
  }

  get isLlamacpp(): boolean {
    return this.profil.type === "llamacpp";
  }
}

/** Moteur local intégré, du type configuré (`llama.engine`), relu à chaque appel. */
export function defaultTarget(): LlmTarget {
  return new LlmTarget({
    wire: "openai",
    providerType: config.LLAMA_PROVIDER_TYPE || "llamacpp",
    baseUrl: "",
    apiKey: "",
    model: "",
    connectorId: null,
    isDefault: true,
  });
}

const cibleCourante = new AsyncLocalStorage<LlmTarget | null>();

/** Cible posée par le contexte async courant, `null` hors de toute portée (le `_current.get()` de Python). */
export function cibleDuContexte(): LlmTarget | null {
  return cibleCourante.getStore() ?? null;
}

export function currentTarget(): LlmTarget {
  return cibleDuContexte() ?? defaultTarget();
}

/** Exécute `fn` avec `target` pour cible, propagée à travers `await`, `Promise.all` et minuteries ; `null` = moteur par défaut. */
export function useLlmTarget<T>(target: LlmTarget | null, fn: () => T): T {
  return cibleCourante.run(target, fn);
}

export type RaisonIndisponible = "missing" | "disabled" | "key" | "forbidden" | "provider";

/** Serveur demandé inutilisable : supprimé, désactivé, clé illisible, ou refusé par la politique d'accès. */
export class EngineUnavailable extends Error {
  override name = "EngineUnavailable";
  readonly reason: RaisonIndisponible;

  constructor(reason: RaisonIndisponible, message: string, options?: ErrorOptions) {
    super(message, options);
    this.reason = reason;
  }
}

const MESSAGES: Readonly<Record<Exclude<RaisonIndisponible, "forbidden">, string>> = {
  missing: "Le serveur sélectionné n'existe plus.",
  disabled: "Le serveur sélectionné est désactivé.",
  key: "Le serveur sélectionné est illisible (clé).",
  provider: "Ce fournisseur n'est plus autorisé sur cette instance.",
};

/** The allow-list of provider types rechecked at each resolution for the owner account; an unreadable lookup denies. */
async function providerAllowed(userId: number, providerType: string): Promise<boolean> {
  if (providerType === "") return true;
  try {
    return (await connecteurs().allowedProviderTypes(userId)).includes(providerType);
  } catch (e) {
    warnThrottled("[llm] allowed provider types lookup failed, denying", e);
    return false;
  }
}

/** `enabled` absent is active; `null`, `false` and `0` are disabled. */
function actif(ligne: ConnecteurSecret): boolean {
  const enabled = ligne.enabled;
  if (enabled === undefined) return true;
  return enabled === true || (typeof enabled === "number" && enabled !== 0);
}

/** Target of `(userId, connectorId, model)`: the built-in server without a connector, else the connector this account sees, its key read from the vault at each resolution (carried by the target for the turn); `strict` throws instead of falling back. */
export async function resolveLlmTarget(
  userId: unknown,
  connectorId: unknown,
  model: string | null = null,
  options: { strict?: boolean; touch?: boolean } = {},
): Promise<LlmTarget> {
  const parDefaut = (): LlmTarget => {
    const t = defaultTarget();
    if (model) t.model = model;
    return t;
  };
  if (connectorId === null || connectorId === undefined || connectorId === 0 || connectorId === "")
    return parDefaut();
  let ligne: ConnecteurSecret | null;
  let raison: Exclude<RaisonIndisponible, "forbidden"> = "missing";
  let port: PortConnecteurs | null = null;
  let uid: number | null = null;
  let cid: number | null = null;
  try {
    port = connecteurs();
    uid = parseId(userId);
    cid = parseId(connectorId);
    if (uid !== null && cid === null) raison = "key";
    ligne = uid !== null && cid !== null ? await port.getSecretForUser(uid, cid) : null;
  } catch (e) {
    warnThrottled("[llm] connector lookup failed", e);
    ligne = null;
    raison = "key";
  }
  if (ligne !== null && !actif(ligne)) raison = "disabled";
  if (ligne !== null && actif(ligne) && ligne.scope === "user" && uid !== null) {
    if (!(await providerAllowed(uid, ligne.provider_type || ""))) {
      ligne = null;
      raison = "provider";
    }
  }
  if (ligne !== null && actif(ligne) && ligne.key_error) {
    ligne = null;
    raison = "key";
  }
  if (ligne === null || !actif(ligne) || port === null || cid === null) {
    if (options.strict) throw new EngineUnavailable(raison, MESSAGES[raison]);
    return parDefaut();
  }
  const choisi = (model || ligne.default_model || "").trim();
  const connecteursActifs = port;
  const linkedConnectorId = cid;
  const toucher = async (): Promise<void> => connecteursActifs.bumpLastUsed(linkedConnectorId);
  if (options.touch ?? true) await bestEffort("[llm] connector last-used update failed", toucher);
  return new LlmTarget({
    wire: ligne.wire || "openai",
    providerType: ligne.provider_type || "generic",
    baseUrl: (ligne.base_url || "").trim(),
    apiKey: ligne.api_key || "",
    model: choisi,
    connectorId: linkedConnectorId,
    isDefault: false,
  });
}

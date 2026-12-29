// SPDX-License-Identifier: MIT
/** apps/core/src/llm/ports.ts — engine dependencies not yet ported (connectors, runs, access, broadcast, images): interfaces and setup. */

/** Ligne `_with_key` d'un connecteur (clé déchiffrée du coffre) : jamais sérialisée vers HTTP ; `key_error` : clé inutilisable. */
export interface ConnecteurSecret {
  enabled?: boolean | number | null;
  scope?: string | null;
  provider_type?: string | null;
  wire?: string | null;
  base_url?: string | null;
  api_key?: string | null;
  key_error?: string | null;
  default_model?: string | null;
}

/** Public view `_public` of a connector (no key), with its window (migration 0019). */
export interface ConnecteurPublic {
  context_window?: number | null;
}

/** `shared_infra/llm/connectors.py` tel que le moteur l'appelle. */
export interface PortConnecteurs {
  getSecretForUser(userId: number, connectorId: number): Promise<ConnecteurSecret | null>;
  bumpLastUsed(connectorId: number): Promise<void>;
  getMeta(connectorId: number): Promise<ConnecteurPublic | null>;
  /** Types cloud permis aux connecteurs personnels de ce compte (tous pour un administrateur). */
  allowedProviderTypes(userId: number): readonly string[] | Promise<readonly string[]>;
}

/** Port called before being set: callers treat it as an import failure. */
export class ErreurPortAbsent extends Error {
  override name = "ErreurPortAbsent";
}

let portConnecteurs: PortConnecteurs | null = null;

export function installerConnecteurs(impl: PortConnecteurs | null): void {
  portConnecteurs = impl;
}

export function connecteurs(): PortConnecteurs {
  if (portConnecteurs === null) throw new ErreurPortAbsent("LLM connectors not installed");
  return portConnecteurs;
}

// ── Fournisseurs, santé et tokens (B1-16) ───────────────────────────────────

/** `current_run().add_llm_call(timings)` de l'observabilité : l'exécution courante compte un appel abouti. */
interface PortExecutions {
  ajouterAppelLlm(timings: unknown): void;
}

/** `engine_access.can_use_engine(uid, clé)` : visibilité d'un moteur pour un compte. */
export interface PortAccesMoteurs {
  peutUtiliserMoteur(uid: number, cle: string): boolean;
}

/** `system_events.broadcast` : diffusion aux navigateurs abonnés (état des modèles). */
interface PortDiffusion {
  diffuser(message: Record<string, unknown>): void;
}

/** Downscale of a PNG capture to JPEG (`images/traitement.ts`). */
export interface PortImages {
  reduireCapture(png: Uint8Array, largeurMax: number, qualite: number): Promise<Uint8Array | null>;
}

let portExecutions: PortExecutions | null = null;
let portAccesMoteurs: PortAccesMoteurs | null = null;
let portDiffusion: PortDiffusion | null = null;
let portImages: PortImages | null = null;

export function installerExecutions(impl: PortExecutions | null): void {
  portExecutions = impl;
}

export function executions(): PortExecutions {
  if (portExecutions === null) throw new ErreurPortAbsent("run tracking not installed");
  return portExecutions;
}

export function installerAccesMoteurs(impl: PortAccesMoteurs | null): void {
  portAccesMoteurs = impl;
}

export function accesMoteurs(): PortAccesMoteurs {
  if (portAccesMoteurs === null) throw new ErreurPortAbsent("engine access not installed");
  return portAccesMoteurs;
}

export function installerDiffusion(impl: PortDiffusion | null): void {
  portDiffusion = impl;
}

/** Broadcasts to the subscribed browsers; nothing while the event bus is not connected. */
export function broadcast(message: Record<string, unknown>): void {
  portDiffusion?.diffuser(message);
}

export function installerImages(impl: PortImages | null): void {
  portImages = impl;
}

export function images(): PortImages {
  if (portImages === null) throw new ErreurPortAbsent("image processing not installed");
  return portImages;
}

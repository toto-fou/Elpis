// SPDX-License-Identifier: MIT
/** apps/core/src/voice/ports.ts — port du client du moteur vocal utilisé par la console (sondes STT/TTS, modèles et voix chargés), branché par le lot des relais LAN (B1-27). */
import type { Dict } from "@elpis/common";

import type { ModelList, SectionVoix } from "./client";
import type { SttConfig, TtsConfig } from "./config";

/** `shared_infra/voice/client.py` : `sonde_stt`, `sonde_tts`, `liste_modeles` ; un échec du moteur lève `VoiceError`. */
export interface ClientVoix {
  sondeStt(cfg: SttConfig): Promise<Dict>;
  sondeTts(cfg: TtsConfig): Promise<Dict>;
  listeModeles(section: "stt" | "tts", cfg: SectionVoix): Promise<ModelList>;
}

/** Client absent (B1-27 not wired yet): the console renders it like any unexpected error. */
class ClientVoixAbsent extends Error {
  override name = "ClientVoixAbsent";
  constructor() {
    super("client du moteur vocal non branché");
  }
}

let installe: ClientVoix | null = null;

/** Pose (ou retire, `null`) le client du process. */
export function installerClientVoix(client: ClientVoix | null): void {
  installe = client;
}

export function clientVoix(): ClientVoix {
  if (installe === null) throw new ClientVoixAbsent();
  return installe;
}

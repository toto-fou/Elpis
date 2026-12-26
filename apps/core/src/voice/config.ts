// SPDX-License-Identifier: MIT
/** apps/core/src/voice/config.ts — the `voice` section of config.json read at each call through its schema (bounds applied), and the flags for the front. */
import { trimEndChars, fixedText } from "@elpis/common";
import { configFile } from "@elpis/config";
import type { ConfigFile } from "@elpis/config";

import { currentLanguage } from "../language";

const BORNES = {
  logprob_min: [-5.0, 0.0],
  timeout_sec: [5, 300],
  max_upload_mb: [1, 50],
  max_utterance_sec: [3, 120],
  max_concurrent: [1, 8],
  speed: [0.5, 2.0],
  max_chars: [200, 4000],
} as const;

/** Dictation: the speech-to-text service and its limits. */
export type SttConfig = {
  endpoint_url: string;
  format: string;
  model: string;
  language: string;
  prompt: string;
  token: string;
  logprob_min: number;
  timeout_sec: number;
  max_upload_mb: number;
  max_utterance_sec: number;
  max_concurrent: number;
  verify: boolean;
};

/** Language to recognise: the one the administrator fixed, else that of the person who dictates. */
export function spokenLanguage(stt: Pick<SttConfig, "language">): string {
  return stt.language || new Intl.Locale(currentLanguage()).language;
}

/** Read aloud: the text-to-speech service and its limits. */
export type TtsConfig = {
  endpoint_url: string;
  format: string;
  model: string;
  token: string;
  voice: string;
  speed: number;
  timeout_sec: number;
  max_chars: number;
  max_concurrent: number;
  verify: boolean;
};

export type ConfigVoix = { enabled: boolean; stt: SttConfig; tts: TtsConfig };

const within = ([low, high]: readonly [number, number], v: number): number =>
  Math.max(low, Math.min(high, v));

/** The `voice` section as applied: schema values within their bounds (a fractional integer key keeps its integer part, decimals are rounded to 3 places). */
export function configVoix(file: ConfigFile = configFile()): ConfigVoix {
  const v = file.voice;
  const { stt, tts } = v;
  return {
    enabled: v.enabled,
    stt: {
      endpoint_url: trimEndChars(stt.endpoint_url.trim(), "/"),
      format: stt.format,
      model: stt.model.trim(),
      language: stt.language.trim(),
      prompt: Array.from(stt.prompt).slice(0, 2000).join(""),
      token: stt.token.trim(),
      logprob_min: Number(fixedText(within(BORNES.logprob_min, stt.logprob_min), 3)),
      timeout_sec: within(BORNES.timeout_sec, stt.timeout_sec),
      max_upload_mb: within(BORNES.max_upload_mb, stt.max_upload_mb),
      max_utterance_sec: within(BORNES.max_utterance_sec, stt.max_utterance_sec),
      max_concurrent: within(BORNES.max_concurrent, stt.max_concurrent),
      verify: stt.verify,
    },
    tts: {
      endpoint_url: trimEndChars(tts.endpoint_url.trim(), "/"),
      format: tts.format,
      model: tts.model.trim(),
      token: tts.token.trim(),
      voice: tts.voice.trim(),
      speed: Number(fixedText(within(BORNES.speed, tts.speed), 3)),
      timeout_sec: within(BORNES.timeout_sec, tts.timeout_sec),
      max_chars: within(BORNES.max_chars, tts.max_chars),
      max_concurrent: within(BORNES.max_concurrent, tts.max_concurrent),
      verify: tts.verify,
    },
  };
}

/** `(reconnaissance, synthèse)` : une adresse vide vaut « éteint ». */
export function drapeauxVoix(cfg: ConfigVoix = configVoix()): [boolean, boolean] {
  if (!cfg.enabled) return [false, false];
  return [cfg.stt.endpoint_url !== "", cfg.tts.endpoint_url !== ""];
}

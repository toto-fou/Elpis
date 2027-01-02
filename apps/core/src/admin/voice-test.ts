// SPDX-License-Identifier: MIT
/** apps/core/src/admin/voice-test.ts — console: tries both voice services with what the form says, the saved settings for the rest, and lists the models or voices of one. */
import { errorMessage, estDict, trimEndChars } from "@elpis/common";
import type { Dict } from "@elpis/common";

import { MASQUE_SECRET } from "./config";
import type { Journal } from "../journal";
import { t } from "../language";
import type { SectionVoix } from "../voice/client";
import { configVoix } from "../voice/config";
import type { ConfigVoix, SttConfig, TtsConfig } from "../voice/config";
import { VoiceError } from "../voice/erreurs";
import { readVoiceSection } from "./voice-form-schema";
import type { VoiceFormInput } from "./voice-form-schema";
import { clientVoix } from "../voice/ports";

type Section = "stt" | "tts";

/** The masked token of the form stands for the saved one, for the same address only. */
function withoutMask(saved: SectionVoix, form: Dict): Dict {
  if (form["token"] !== MASQUE_SECRET && form["token"] !== undefined) return form;
  const sent = trimEndChars(typeof form["endpoint_url"] === "string" ? form["endpoint_url"] : "", "/");
  return { ...form, token: !sent || sent === saved.endpoint_url ? saved.token : "" };
}

/** The fields both sections share: address without a final `/`, format in lower case, timeout capped at 30 s for a test. */
function sharedFields<T extends SectionVoix>(saved: T, form: VoiceFormInput): T {
  return {
    ...saved,
    endpoint_url: trimEndChars((form.endpoint_url ?? saved.endpoint_url).trim(), "/"),
    format: (form.format ?? saved.format).toLowerCase(),
    model: form.model ?? saved.model,
    token: form.token ?? saved.token,
    verify: form.verify ?? saved.verify,
    timeout_sec: Math.min(form.timeout_sec ?? saved.timeout_sec, 30),
  };
}

/** The saved settings of a service with what the form replaces in them. */
export function voiceSection(saved: ConfigVoix, data: Dict, section: "stt"): SttConfig;
export function voiceSection(saved: ConfigVoix, data: Dict, section: "tts"): TtsConfig;
export function voiceSection(saved: ConfigVoix, data: Dict, section: Section): SectionVoix;
export function voiceSection(saved: ConfigVoix, data: Dict, section: Section): SectionVoix {
  const typed = data[section];
  const form = estDict(typed) ? readVoiceSection(section, withoutMask(saved[section], typed)) : {};
  if (section === "stt")
    return {
      ...sharedFields(saved.stt, form),
      language: form.language ?? saved.stt.language,
      prompt: form.prompt ?? saved.stt.prompt,
    };
  return { ...sharedFields(saved.tts, form), voice: form.voice ?? saved.tts.voice };
}

/** Tries a service, its address and its model given; a failure becomes `{ok: false}`. */
async function trySection(saved: ConfigVoix, data: Dict, section: Section, journal: Journal): Promise<Dict> {
  const service = voiceSection(saved, data, section);
  if (service.endpoint_url === "") return { ok: false, error: t("server:engine_test.no_address") };
  if (section === "tts" && service.format === "openai" && service.model === "")
    return { ok: false, error: t("server:voice_test.speech_model") };
  try {
    const client = clientVoix();
    return {
      ok: true,
      ...("voice" in service ? await client.sondeTts(service) : await client.sondeStt(service)),
    };
  } catch (e) {
    if (e instanceof VoiceError) return { ok: false, error: e.message, detail: e.detail || null };
    journal.error({ err: e }, `[admin/voice/test] ${section}: unexpected error`);
    return { ok: false, error: t("server:engine_test.internal_error", { message: errorMessage(e) }) };
  }
}

/** Both services tried at once; `warnings`: what still keeps the voice from working. */
export async function testVoice(data: Dict, https: boolean, journal: Journal): Promise<Dict> {
  const saved = configVoix();
  const [stt, tts] = await Promise.all([
    trySection(saved, data, "stt", journal),
    trySection(saved, data, "tts", journal),
  ]);
  return {
    ok: stt["ok"] === true && tts["ok"] === true,
    stt,
    tts,
    warnings: https ? [] : [t("server:voice_test.https")],
  };
}

/** Models or voices a service has loaded. */
export async function voiceModels(data: Dict, journal: Journal): Promise<Dict> {
  const failed = (error: string): Dict => ({ ok: false, models: [], current: null, source: "", error });
  const asked = data["section"];
  const section = typeof asked === "string" ? asked.trim().toLowerCase() : "";
  if (section !== "stt" && section !== "tts") return failed('Unknown section: "stt" or "tts".');
  const service = voiceSection(configVoix(), { [section]: data }, section);
  if (service.endpoint_url === "") return failed(t("server:engine_test.no_address"));
  try {
    return { ok: true, ...(await clientVoix().listeModeles(section, service)) };
  } catch (e) {
    if (e instanceof VoiceError) return failed(e.message);
    journal.error({ err: e }, `[admin/voice/models] ${section}: unexpected error`);
    return failed(t("server:engine_test.internal_error", { message: errorMessage(e) }));
  }
}

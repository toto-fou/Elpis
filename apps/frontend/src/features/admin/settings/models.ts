// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/settings/models.ts — settings of the Models pages: engines, compaction, voice, images, video. */
import type { Field, Read, Setting } from "./setting";
import { AT_MOST, AT_ONCE, MINUTES, PERCENT, PIXELS, SECONDS, TOKENS } from "./setting";
import { rightOfAll } from "./users";

const PEM = "-----BEGIN CERTIFICATE-----";
export const IMAGE_KEY = "config:image.api_key_enc";
const equals =
  (field: Field, value: string) =>
  (read: Read): boolean =>
    read(field) === value;
const secure =
  (field: Field) =>
  (read: Read): boolean =>
    String(read(field) ?? "").startsWith("https");

/** A shared engine, whichever its id is, and the one being added, a single change whatever it holds. */
export const sharedEngines: readonly Setting[] = [
  { field: "engines:new", label: "admin:engines.new", kind: "own" },
  { field: "engines:*.base_url", label: "admin:settings.address", kind: "own" },
  { field: "engines:*.label", label: "admin:engines.name", kind: "own" },
  { field: "engines:*.api_key", label: "admin:settings.key", kind: "own" },
  { field: "engines:*.default_model", label: "admin:settings.model", kind: "own" },
  { field: "engines:*.provider_type", label: "admin:settings.engines.type", kind: "own" },
  { field: "engines:*.context_window", label: "admin:engines.context_label", kind: "own" },
  { field: "engines:*.models_json", label: "admin:engines.models", kind: "own" },
];

export const engines: readonly Setting[] = [
  { field: "config:llama.url", label: "admin:settings.address", kind: "own" },
  { field: "config:llama.engine", label: "admin:settings.engines.type", kind: "own" },
  { field: "config:llama.model", label: "admin:settings.model", kind: "own" },
  { field: "config:llama.api_key", label: "admin:settings.key", kind: "own" },
  {
    field: "config:llm.max_requests_per_user",
    label: "admin:settings.engines.per_account",
    hint: "admin:settings.engines.per_account_help",
    advanced: true,
    kind: "number",
    min: 1,
    max: 10_000,
    unit: AT_ONCE,
    zero: "admin:settings.unlimited",
  },
  {
    field: "config:llama.retries",
    label: "admin:settings.engines.retries",
    hint: "admin:settings.engines.retries_help",
    advanced: true,
    kind: "number",
    min: 0,
    max: 20,
  },
  {
    field: "config:llama.retry_backoff_sec",
    label: "admin:settings.engines.backoff",
    hint: "admin:settings.engines.backoff_help",
    advanced: true,
    kind: "number",
    min: 0,
    max: 60,
    step: 0.1,
    unit: SECONDS,
  },
  {
    field: "config:llama.timeout_sec",
    label: "admin:settings.engines.timeout",
    hint: "admin:settings.engines.timeout_help",
    advanced: true,
    kind: "number",
    min: 1,
    max: 3600,
    unit: MINUTES,
  },
];

export const compression: readonly Setting[] = [
  { field: "compression:enabled", label: "admin:nav.pages.compression.label", kind: "switch" },
  {
    field: "compression:threshold_pct",
    label: "admin:settings.compression.threshold",
    hint: "admin:settings.compression.threshold_help",
    kind: "number",
    min: 30,
    max: 100,
    unit: PERCENT,
    zero: "admin:settings.compression.full",
    usual: [60, 70, 80, 90, 0],
  },
  {
    field: "compression:max_per_chat",
    label: "admin:settings.per_chat",
    hint: "admin:settings.zero_unlimited",
    advanced: true,
    kind: "number",
    min: 1,
    max: 64,
    unit: AT_MOST,
    zero: "admin:settings.unlimited",
  },
  {
    field: "compression:threshold_tokens",
    label: "admin:settings.compression.tokens",
    hint: "admin:settings.compression.tokens_help",
    advanced: true,
    kind: "number",
    min: 2048,
    max: 4_000_000,
    step: 1000,
    unit: TOKENS,
    zero: "admin:settings.compression.unused",
  },
  {
    field: "compression:endpoint_url",
    label: "admin:settings.compression.engine",
    hint: "admin:settings.compression.engine_help",
    advanced: true,
    kind: "address",
    placeholder: "admin:settings.compression.main_engine",
  },
  {
    field: "compression:endpoint_model",
    label: "admin:settings.compression.model",
    advanced: true,
    when: (read) => !!read("compression:endpoint_url"),
    kind: "model",
  },
  {
    field: "compression:endpoint_timeout_sec",
    label: "admin:settings.timeout",
    hint: "admin:settings.compression.timeout_help",
    advanced: true,
    when: (read) => !!read("compression:endpoint_url"),
    kind: "number",
    min: 10,
    max: 600,
    unit: MINUTES,
  },
];

export const voice: readonly Setting[] = [
  { field: "config:voice.enabled", label: "admin:nav.pages.voice.label", kind: "switch" },
  {
    field: "config:voice.stt.endpoint_url",
    label: "admin:settings.voice.dictation",
    hint: "admin:settings.voice.dictation_help",
    kind: "address",
    placeholder: "admin:settings.voice.dictation_example",
  },
  {
    field: "config:voice.tts.endpoint_url",
    label: "admin:settings.voice.reading",
    hint: "admin:settings.voice.reading_help",
    kind: "address",
    placeholder: "admin:settings.voice.reading_example",
  },
  {
    field: "config:voice.stt.prompt",
    label: "admin:settings.voice.vocabulary",
    hint: "admin:settings.voice.vocabulary_help",
    advanced: true,
    kind: "area",
    prose: true,
    placeholder: "admin:settings.voice.vocabulary_example",
  },
  {
    field: "config:voice.stt.language",
    label: "admin:settings.voice.language",
    hint: "admin:settings.voice.language_help",
    advanced: true,
    kind: "text",
    placeholder: "admin:settings.voice.language_default",
  },
  { field: "config:voice.tts.voice", label: "admin:settings.voice.voice", advanced: true, kind: "model" },
  {
    field: "config:voice.tts.speed",
    label: "admin:settings.voice.speed",
    advanced: true,
    kind: "number",
    min: 0.5,
    max: 2,
    step: 0.1,
    unit: { text: "admin:units.times" },
  },
  {
    field: "config:voice.stt.model",
    label: "admin:settings.voice.dictation_model",
    advanced: true,
    when: (read) => !!read("config:voice.stt.endpoint_url"),
    kind: "model",
  },
  {
    field: "config:voice.tts.model",
    label: "admin:settings.voice.reading_model",
    advanced: true,
    when: equals("config:voice.tts.format", "openai"),
    kind: "model",
  },
  {
    field: "config:voice.stt.format",
    label: "admin:settings.voice.dictation_format",
    advanced: true,
    kind: "choice",
    options: [
      { value: "whisper.cpp" },
      { value: "openai", label: "admin:settings.openai" },
      { value: "llama-audio", name: "llama.cpp" },
    ],
  },
  {
    field: "config:voice.tts.format",
    label: "admin:settings.voice.reading_format",
    advanced: true,
    kind: "choice",
    options: [
      { value: "elpis-tts", name: "Elpis TTS" },
      { value: "piper-http", name: "Piper" },
      { value: "openai", label: "admin:settings.openai" },
    ],
  },
  {
    field: "config:voice.stt.token",
    label: "admin:settings.voice.dictation_key",
    advanced: true,
    kind: "secret",
  },
  {
    field: "config:voice.tts.token",
    label: "admin:settings.voice.reading_key",
    advanced: true,
    kind: "secret",
  },
  {
    field: "config:voice.stt.verify",
    label: "admin:settings.voice.dictation_certificate",
    advanced: true,
    when: secure("config:voice.stt.endpoint_url"),
    kind: "switch",
  },
  {
    field: "config:voice.tts.verify",
    label: "admin:settings.voice.reading_certificate",
    advanced: true,
    when: secure("config:voice.tts.endpoint_url"),
    kind: "switch",
  },
];

const openaiImages = equals("config:image.provider", "openai");
export const images: readonly Setting[] = [
  { field: "config:image.enabled", label: "admin:nav.pages.images.label", kind: "switch" },
  {
    field: "config:image.url",
    label: "admin:settings.address",
    kind: "address",
    placeholder: "admin:settings.images.address_example",
  },
  { field: IMAGE_KEY, label: "admin:settings.key", kind: "secret" },
  rightOfAll("images"),
  {
    field: "config:image.provider",
    label: "admin:settings.engine",
    advanced: true,
    kind: "choice",
    options: [
      { value: "sdcpp", name: "sd.cpp" },
      { value: "openai", label: "admin:settings.openai" },
    ],
  },
  { field: "config:image.model", label: "admin:settings.model", advanced: true, kind: "model" },
  {
    field: "config:image.timeout_sec",
    label: "admin:settings.timeout",
    hint: "admin:settings.images.timeout_help",
    advanced: true,
    kind: "number",
    min: 10,
    max: 1800,
    unit: MINUTES,
  },
  {
    field: "config:image.max_concurrent",
    label: "admin:settings.images.at_once",
    hint: "admin:settings.images.at_once_help",
    advanced: true,
    when: openaiImages,
    kind: "number",
    min: 1,
    max: 8,
    unit: { text: "admin:units.image" },
  },
  {
    field: "config:image.keep_per_user",
    label: "admin:settings.images.keep",
    hint: "admin:settings.images.keep_help",
    advanced: true,
    kind: "number",
    min: 1,
    max: 1000,
    unit: { text: "admin:units.image" },
  },
  {
    field: "config:image.max_n",
    label: "admin:settings.images.per_request",
    advanced: true,
    kind: "number",
    min: 1,
    max: 8,
    unit: { text: "admin:units.image" },
  },
  {
    field: "config:image.tool_max_calls",
    label: "admin:settings.images.per_turn",
    hint: "admin:settings.images.per_turn_help",
    advanced: true,
    kind: "number",
    min: 1,
    max: 20,
    unit: { text: "admin:units.call" },
  },
  {
    field: "config:image.default_side",
    label: "admin:settings.images.default_side",
    advanced: true,
    kind: "choice",
    options: (read) => {
      const [most, current] = [
        Number(read("config:image.max_side")) || 2048,
        Number(read("config:image.default_side")),
      ];
      const sides = [512, 768, 1024, 1280, 1536, 2048, 3072, 4096].filter((side) => side <= most);
      return [...new Set([...sides, ...(current ? [current] : [])])]
        .sort((a, b) => a - b)
        .map((value) => ({ value, name: `${value} px` }));
    },
  },
  {
    field: "config:image.max_side",
    label: "admin:settings.max_side",
    advanced: true,
    kind: "number",
    min: 256,
    max: 4096,
    step: 64,
    unit: PIXELS,
  },
  {
    field: "config:image.size_policy",
    label: "admin:settings.images.sizes",
    hint: "admin:settings.images.sizes_help",
    advanced: true,
    when: openaiImages,
    kind: "choice",
    options: [
      { value: "free", label: "admin:settings.images.sizes_free" },
      { value: "fixed", label: "admin:settings.images.sizes_fixed" },
    ],
  },
  {
    field: "config:image.sizes",
    label: "admin:settings.images.size_list",
    advanced: true,
    when: (read) => openaiImages(read) && read("config:image.size_policy") === "fixed",
    kind: "text",
    list: "commas",
    accepts: /^\d{2,5}x\d{2,5}$/u,
    example: "1024x1024, 1536x1024",
  },
  {
    field: "config:image.edit_mode",
    label: "admin:settings.images.edit",
    hint: "admin:settings.images.edit_help",
    advanced: true,
    when: equals("config:image.provider", "sdcpp"),
    kind: "choice",
    options: [
      { value: "init", label: "admin:settings.images.edit_start" },
      { value: "ref", label: "admin:settings.images.edit_reference" },
    ],
  },
  {
    field: "config:image.enhance_enabled",
    label: "admin:settings.images.enhance",
    hint: "admin:settings.images.enhance_help",
    advanced: true,
    kind: "switch",
  },
  {
    field: "config:image.verify",
    label: "admin:settings.certificate",
    advanced: true,
    when: secure("config:image.url"),
    kind: "switch",
  },
  {
    field: "config:image.ca_pem",
    label: "admin:settings.authority",
    hint: "admin:settings.authority_help",
    advanced: true,
    when: (read) => secure("config:image.url")(read) && read("config:image.verify") === true,
    kind: "area",
    example: PEM,
  },
];

export const video: readonly Setting[] = [
  { field: "config:video.enabled", label: "admin:nav.pages.video.label", kind: "switch" },
  {
    field: "config:video.url",
    label: "admin:settings.address",
    hint: "admin:settings.video.address_help",
    kind: "address",
    placeholder: "admin:settings.video.address_example",
  },
  rightOfAll("images"),
  {
    field: "config:video.max_seconds",
    label: "admin:settings.max_duration",
    advanced: true,
    kind: "number",
    min: 1,
    max: 30,
    unit: SECONDS,
  },
  {
    field: "config:video.max_side",
    label: "admin:settings.max_side",
    advanced: true,
    kind: "number",
    min: 256,
    max: 4096,
    step: 64,
    unit: PIXELS,
  },
  {
    field: "config:video.timeout_sec",
    label: "admin:settings.timeout",
    hint: "admin:settings.images.timeout_help",
    advanced: true,
    kind: "number",
    min: 60,
    max: 14_400,
    unit: MINUTES,
  },
  {
    field: "config:video.verify",
    label: "admin:settings.certificate",
    advanced: true,
    when: secure("config:video.url"),
    kind: "switch",
  },
  {
    field: "config:video.ca_pem",
    label: "admin:settings.authority",
    hint: "admin:settings.authority_help",
    advanced: true,
    when: (read) => secure("config:video.url")(read) && read("config:video.verify") === true,
    kind: "area",
    example: PEM,
  },
];

// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/probes.ts — services tried from the console (voice, images, video): what was found at an address, the names a service announces, the keys the console never shows. */
import type { Ref } from "vue";

import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import { asArray, asObject, asString, asStringArray } from "../../utils/json-read";
import { declareDraft } from "./drafts";
import type { Engines } from "./engines";
import { failureText, objectSchema } from "./failure";
import { pageReader } from "./load-tracking";
import { SETTINGS } from "./settings";
import type { Field } from "./settings";
import { IMAGE_KEY } from "./settings/models";
import type { Settings } from "./settings/values";
import { KEPT_KEY, probed } from "./state";
import type { BaseAdmin, Names, Probe, Secret } from "./state";

const STT: Field = "config:voice.stt.endpoint_url";
const TTS: Field = "config:voice.tts.endpoint_url";
const NO_NAMES: Names = { busy: false, models: [], error: "" };
const IMAGE_EXAMPLE = "gpt-image-1";
const TYPING_PAUSE_MS = 700;

type Reply = Record<string, unknown>;
const found = (parts: readonly string[], notes: readonly string[]): Probe =>
  probed("ok", parts.filter(Boolean).join(" · ") || t("admin:probes.answers"), notes);
const latency = (reply: Reply): string =>
  reply["latency_ms"] === undefined
    ? ""
    : formatNumber(Number(reply["latency_ms"]), { style: "unit", unit: "millisecond" });

export function createProbes(
  b: BaseAdmin,
  { readField, writeField, savedValue, probes, probing }: Settings,
  { engineTest, engineNames }: Engines,
) {
  const { vue, ctx, e, links, http } = b;
  const { ref, watch } = vue;

  /** The value of a form field as the test routes read it. */
  const section = (path: string): Reply => asObject(readField(`config:${path}`));

  // ── Voice ────────────────────────────────────────────────────────────────
  /** Tries both services: they answer together. */
  async function testVoice(): Promise<void> {
    const tried = [STT, TTS]
      .filter((field) => readField(field))
      .map((field) => ({ field, tell: probing(field) }));
    for (const { tell } of tried) tell(probed("busy"));
    const r = await http.post("/api/admin/voice/test", section("voice"), objectSchema);
    const refusal = r.type === "ok" ? null : failureText(r);
    for (const { field, tell } of tried) {
      if (r.type !== "ok") {
        tell(refusal === null ? undefined : probed("down", refusal));
        continue;
      }
      const part = asObject(r.value[field === STT ? "stt" : "tts"]);
      const voices = asArray(part["voices"]).length;
      tell(
        part["ok"] === true
          ? found(
              [
                asString(part["model"]) || asString(part["format"]),
                voices ? t("admin:probes.voices", { count: voices }) : "",
                latency(part),
              ],
              asStringArray(r.value["warnings"]),
            )
          : probed(
              "down",
              [asString(part["error"]) || t("admin:data.unknown_error"), asString(part["detail"])]
                .filter(Boolean)
                .join(" · "),
            ),
      );
    }
  }

  const names: Ref<Readonly<Record<"stt" | "tts" | "image", Names>>> = ref({
    stt: NO_NAMES,
    tts: NO_NAMES,
    image: NO_NAMES,
  });
  const readings = { stt: 0, tts: 0, image: 0 };
  /** Reads the names of a service; a slower, older answer is dropped. */
  async function readNames(
    of: keyof typeof readings,
    address: unknown,
    url: string,
    body: Reply,
  ): Promise<Reply | null> {
    const turn = ++readings[of];
    const put = (next: Names): void => {
      names.value = { ...names.value, [of]: next };
    };
    if (!asString(address).trim()) {
      put(NO_NAMES);
      return null;
    }
    put({ ...names.value[of], busy: true, error: "" });
    const r = await http.post(url, body, objectSchema);
    if (turn !== readings[of]) return null;
    if (r.type !== "ok" || r.value["ok"] !== true) {
      const error = r.type === "ok" ? asString(r.value["error"]) : failureText(r);
      put(error === null ? NO_NAMES : { ...NO_NAMES, error: error || t("admin:probes.no_list") });
      return null;
    }
    const models = asArray(r.value["models"]).map((m) =>
      typeof m === "string"
        ? { id: m }
        : { id: asString(asObject(m)["id"]), label: asString(asObject(m)["label"]) },
    );
    put({ ...NO_NAMES, models });
    return r.value;
  }

  async function loadVoiceNames(side: "stt" | "tts"): Promise<void> {
    const form = section(`voice.${side}`);
    const reply = await readNames(side, form["endpoint_url"], "/api/admin/voice/models", {
      ...form,
      section: side,
    });
    const loaded = asString(reply?.["current"]);
    if (!loaded || (side === "stt" && form["format"] === "whisper.cpp")) return;
    // An empty name, or one the service does not know, takes what it has loaded: this is no change of the administrator.
    const field: Field =
      side === "stt" || form["format"] === "openai" ? `config:voice.${side}.model` : "config:voice.tts.voice";
    if (names.value[side].models.some((m) => m.id === readField(field))) return;
    const clean = e.adminPristine.value.config === links.storeSnapshot("config");
    writeField(field, loaded);
    if (clean) links.markAdminStoreClean("config");
  }

  // ── Images and video ─────────────────────────────────────────────────────
  const imageKey: Ref<Secret> = ref({ saved: false, draft: null });
  const imageBody = (): Reply => ({
    ...section("image"),
    ...(imageKey.value.draft ? { api_key: imageKey.value.draft } : {}),
  });
  const keepKey = (reply: Reply, draft: string | null): void => {
    imageKey.value = { saved: reply["has_key"] === true, stale: reply["stale"] === true, draft };
  };
  const loadImageKey = pageReader(http, "loadImageKey", "/api/admin/image/key", objectSchema, (reply) =>
    keepKey(reply, imageKey.value.draft),
  );
  /** Saves the key typed, or erases the one kept. */
  async function saveImageKey(): Promise<boolean> {
    const body = {
      api_key: (imageKey.value.draft ?? "").trim(),
      url: asString(readField("config:image.url")).trim(),
    };
    const r = await http.put("/api/admin/image/key", body, objectSchema);
    if (r.type === "ok") {
      keepKey(r.value, null);
      return true;
    }
    const error = failureText(r, t("admin:probes.key_not_saved"));
    if (error) ctx.showToast(error, "error");
    return false;
  }
  declareDraft({
    id: IMAGE_KEY,
    page: "images",
    get label() {
      return t("admin:probes.key_draft");
    },
    inProgress: () => imageKey.value.draft !== null,
    save: saveImageKey,
    discard: () => writeSecret(IMAGE_KEY, null),
  });
  const loadImageNames = (): Promise<unknown> =>
    readNames("image", readField("config:image.url"), "/api/admin/image/models", imageBody());

  /** Tries an engine at the address of the form; the line says its model and how fast it answered. */
  async function tryEngine(field: Field, url: string, body: Reply): Promise<Reply | null> {
    const tell = probing(field);
    tell(probed("busy"));
    const r = await http.post(url, body, objectSchema);
    const error = r.type === "ok" ? asString(r.value["error"]) : failureText(r);
    if (r.type !== "ok" || r.value["ok"] !== true) {
      tell(error === null ? undefined : probed("down", error || t("admin:probes.no_answer")));
      return null;
    }
    const model = asString(r.value["model"]) || t("admin:probes.unnamed_model");
    tell(found([model, latency(r.value)], asStringArray(r.value["warnings"])));
    return r.value;
  }
  const testVideo = (): Promise<unknown> =>
    tryEngine("config:video.url", "/api/admin/video/test", section("video"));
  /** Tries the picture engine, then lowers the limits it does not reach: a change to save, shown in the bar. */
  async function testImages(): Promise<void> {
    const reply = await tryEngine("config:image.url", "/api/admin/image/test", imageBody());
    if (!reply) return;
    const limits = asObject(reply["limits"]);
    const width = Number(limits["max_width"]) || 0;
    const side = Math.floor(Math.min(width, Number(limits["max_height"]) || width) / 64) * 64;
    const lower = (field: Field, most: number): boolean => {
      if (!most || Number(readField(field)) <= most) return false;
      writeField(field, most);
      return true;
    };
    const lowered = [
      lower("config:image.max_side", side),
      lower("config:image.max_n", Number(limits["max_batch_count"]) || 0),
      lower("config:image.default_side", Number(readField("config:image.max_side"))),
    ].some(Boolean);
    const probe = probes.value["config:image.url"];
    if (lowered && probe)
      probing("config:image.url")({ ...probe, notes: [...probe.notes, t("admin:probes.lowered")] });
  }

  // ── What the settings read ───────────────────────────────────────────────
  const TESTS: Readonly<Partial<Record<Field, () => Promise<unknown>>>> = {
    [STT]: testVoice,
    [TTS]: testVoice,
    "config:image.url": testImages,
    "config:video.url": testVideo,
  };
  const testOf = (field: Field): (() => Promise<unknown>) | undefined => TESTS[field] ?? engineTest(field);
  /** Tests of a page whose address is given, each once. */
  const testsOf = (page: string): (() => Promise<unknown>)[] => [
    ...new Set(
      (SETTINGS[page] ?? []).flatMap(({ field }) => (readField(field) ? (testOf(field) ?? []) : [])),
    ),
  ];

  /** How the name of a model or of a voice is chosen: read from the service, or typed. */
  function namesFor(field: Field) {
    const engine = engineNames(field);
    if (engine) return engine;
    if (field === "config:image.model")
      return {
        source: names.value.image,
        /** The service loads its model by itself. */
        fixed: readField("config:image.provider") === "sdcpp",
        typed: false,
        placeholder: IMAGE_EXAMPLE,
        reread: loadImageNames,
      };
    const side = field.startsWith("config:voice.stt") ? "stt" : "tts";
    const format = readField(`config:voice.${side}.format`);
    const voice = field === "config:voice.tts.voice";
    return {
      source: names.value[side],
      fixed: format === "whisper.cpp",
      typed: voice && format === "openai",
      placeholder:
        side === "stt"
          ? "whisper-1"
          : !voice
            ? "tts-1"
            : format === "openai"
              ? "alloy"
              : "fr_FR-siwis-medium",
      reread: () => loadVoiceNames(side),
    };
  }

  function secretOf(field: Field): Secret {
    if (field === IMAGE_KEY) return imageKey.value;
    const value = asString(readField(field));
    const saved = savedValue(field) === KEPT_KEY;
    // Kept, at another rank of its list than when it was saved.
    const kept = value === KEPT_KEY;
    const draft = kept || (!saved && !value) ? null : value;
    return { saved: saved || kept, draft, lasting: !field.startsWith("config:") };
  }
  function writeSecret(field: Field, draft: string | null): void {
    if (field === IMAGE_KEY) imageKey.value = { ...imageKey.value, draft };
    else writeField(field, draft ?? asString(savedValue(field)));
  }

  /** Reads the names again once the way to a service has changed and the typing has stopped. */
  function rereadOnChange(paths: readonly string[], read: () => Promise<unknown>): void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    watch(
      () => (e.configForm.value ? paths.map((p) => readField(`config:${p}`)).join("|") : ""),
      (next, previous) => {
        if (!previous || next === previous) return;
        clearTimeout(timer);
        timer = setTimeout(() => void read(), TYPING_PAUSE_MS);
      },
    );
  }
  for (const side of ["stt", "tts"] as const)
    rereadOnChange(
      ["endpoint_url", "format", "token", "verify"].map((key) => `voice.${side}.${key}`),
      () => loadVoiceNames(side),
    );
  rereadOnChange(["image.url", "image.provider", "image.verify", "image.ca_pem"], loadImageNames);

  /** Names of a page's services, once the settings are read. */
  async function loadServiceNames(page: "voice" | "images"): Promise<void> {
    await links.loadAdminConfig();
    await (page === "images"
      ? loadImageNames()
      : Promise.all([loadVoiceNames("stt"), loadVoiceNames("tts")]));
  }

  return {
    testOf,
    testsOf,
    namesFor,
    secretOf,
    writeSecret,
    loadImageKey,
    loadServiceNames,
  };
}

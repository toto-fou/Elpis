// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/data.ts — console › Data and services: database (test, dry run, switchover, return to SQLite), voice engine (test, loaded models) and image engine (test, models, sealed key, groups, sizes). */
import { schemaReponseBase } from "@elpis/contracts";
import type { DatabaseStep, ReponseBase } from "@elpis/contracts";
import type { Ref } from "vue";

import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import { asObjectArray, asObject, asString } from "../../utils/json-read";
import { captureSession } from "../auth/session-guard";
import { declareDraft } from "./drafts";
import { objectSchema, reportReadFailure, failureText } from "./failure";
import type { BaseAdmin } from "./state";

type TreeNode = Record<string, unknown>;

interface BaseForm {
  backend: string;
  host: string;
  port: number | string;
  name: string;
  user: string;
  tls: string;
  password: string;
}
interface DetailTestBase {
  version?: string;
  tables?: number | string;
  partial?: boolean;
  empty?: boolean;
  query_ms?: number;
  unaccent?: boolean;
  [key: string]: unknown;
}
interface DetailSimulation {
  tables: Record<string, { source?: number; [key: string]: unknown }>;
  ignored?: Record<string, unknown>;
  [key: string]: unknown;
}
/** Outcome of a test started from the page: idle, running, succeeded with detail or failed with a message. */
type TrialState<T> =
  { state: "idle" | "busy"; detail: null } | { state: "ok"; detail: T } | { state: "err"; detail: string };
interface BaseTaskState {
  state: string;
  step?: DatabaseStep;
  /** Number of answers waited for, or table being copied. */
  subject?: string | null;
  progress?: number[];
  error?: string;
  [key: string]: unknown;
}

/** The step of a database switch, in the interface's language. */
export function databaseStepText(job: Pick<BaseTaskState, "step" | "subject">): string {
  switch (job.step) {
    case "waiting":
      return job.subject === null || job.subject === undefined
        ? t("admin:data.migrate.step.waiting_unknown")
        : t("admin:data.migrate.step.waiting", { count: Number(job.subject) });
    case "transfer":
      return t("admin:data.migrate.step.transfer");
    case "copy":
      return t("admin:data.migrate.step.copy", { table: job.subject ?? "" });
    case "reloading":
      return t("admin:data.migrate.step.reloading");
    default:
      return t("admin:data.migrate.preparing");
  }
}
interface VoiceTrialState {
  state: string;
  parts: { id: string; ok: boolean; title: string; detail: string }[];
  voices: unknown[];
  allOk: boolean;
  error: string | null;
  warnings?: string[];
}
interface VoiceModels {
  state: string;
  models: { id: string; [key: string]: unknown }[];
  current: unknown;
  detail: string;
  error: string;
}
interface ImageResult {
  ok?: boolean;
  error?: string;
  model?: string;
  latency_ms?: number;
  limits?: Record<string, unknown>;
  warnings?: string[];
  [key: string]: unknown;
}
interface ImageTrialState {
  state: string;
  res: ImageResult | null;
  error: string | null;
  adjusted: boolean;
}
interface ImageModels {
  state: string;
  models: { id: string; label: string; [key: string]: unknown }[];
  error: string;
}
interface ImageKeyState {
  has: boolean;
  stale: boolean;
  draft: string;
  state: string;
  error: string;
}

const voiceModelsEmpty = (): VoiceModels => ({
  state: "idle",
  models: [],
  current: null,
  detail: "",
  error: "",
});

export function createData(b: BaseAdmin) {
  const { vue, ctx, e, links, http } = b;
  const { computed, ref, watch } = vue;
  const { showToast, openConfirm } = ctx;
  const confirmInput = (title: string, confirmText: string, word: string, label: string): Promise<boolean> =>
    ctx.openTypedConfirm
      ? ctx.openTypedConfirm(title, confirmText, word, label)
      : openConfirm(title, confirmText, true, label);

  // ── Database ──────────────────────────────────────────────────────
  const dbState: Ref<ReponseBase | null> = ref(null);
  const dbForm: Ref<BaseForm> = ref({
    backend: "postgres",
    host: "127.0.0.1",
    port: 5432,
    name: "elpis",
    user: "elpis",
    tls: "off",
    password: "",
  });
  const dbTest: Ref<TrialState<DetailTestBase>> = ref({ state: "idle", detail: null });
  const dbSim: Ref<TrialState<DetailSimulation>> = ref({ state: "idle", detail: null });
  const dbJob: Ref<BaseTaskState> = ref({ state: "idle" });
  const dbBusy = ref(false);
  let jobTimer: ReturnType<typeof setTimeout> | null = null;

  function baseBody(): TreeNode {
    const f = dbForm.value;
    return {
      backend: f.backend,
      host: (f.host || "").trim(),
      port: Number(f.port) || null,
      name: (f.name || "").trim(),
      user: (f.user || "").trim(),
      tls: f.tls,
      password: f.password || "",
    };
  }
  /** POST to a database route: its answer, a failure with its text, or `null` when the session guard has said it all. */
  async function posterBase(path: string, body?: TreeNode): Promise<TreeNode | null> {
    const r = await http.request(
      "/api/admin/database" + path,
      { method: "POST" },
      { json: body ?? {}, schema: objectSchema },
    );
    if (r.type === "ok") return r.value;
    const error = failureText(r);
    return error === null ? null : { ok: false, error };
  }
  async function loadDatabase(): Promise<void> {
    const r = await http.request("/api/admin/database", {}, { schema: schemaReponseBase });
    if (r.type !== "ok") return;
    const read = { data: r.value };
    dbState.value = read.data;
    const s = read.data.saved;
    Object.assign(dbForm.value, {
      host: s.host || dbForm.value.host,
      name: s.name || dbForm.value.name,
      user: s.user || dbForm.value.user,
      tls: s.tls || "off",
      password: "",
    });
    dbForm.value.port = s.port || 5432;
    dbJob.value = read.data.job as BaseTaskState;
    if (dbJob.value["state"] === "running") pollTask();
  }
  const trialOutcome = <T>(d: TreeNode): TrialState<T> =>
    d["ok"]
      ? { state: "ok", detail: d as T }
      : { state: "err", detail: asString(d["error"]) || t("admin:data.unknown_error") };
  async function testDatabase(): Promise<void> {
    dbTest.value = { state: "busy", detail: null };
    const d = await posterBase("/test", baseBody());
    dbTest.value = d ? trialOutcome<DetailTestBase>(d) : { state: "idle", detail: null };
  }
  async function saveDatabase(): Promise<void> {
    dbBusy.value = true;
    try {
      const d = await posterBase("/save", baseBody());
      if (!d) return;
      if (d["ok"]) {
        showToast(t("admin:data.toast.settings_saved"), "success");
        dbForm.value.password = "";
        await loadDatabase();
      } else showToast(asString(d["error"]) || t("admin:data.toast.failed"), "error");
    } finally {
      dbBusy.value = false;
    }
  }
  async function simulateDatabase(): Promise<void> {
    dbSim.value = { state: "busy", detail: null };
    const d = await posterBase("/simulate", baseBody());
    dbSim.value = d ? trialOutcome<DetailSimulation>(d) : { state: "idle", detail: null };
  }
  /** Polls the job every 1.5 s while it runs, for as long as the session that started the poll lasts. */
  function pollTask(sessionAlive = captureSession(http.session)): void {
    if (jobTimer) clearTimeout(jobTimer);
    jobTimer = setTimeout(() => {
      void (async () => {
        if (!sessionAlive()) return;
        const r = await http.request("/api/admin/database/job", {}, { schema: objectSchema });
        if (r.type === "ok") dbJob.value = r.value as BaseTaskState;
        if (sessionAlive() && dbJob.value["state"] === "running") pollTask(sessionAlive);
      })();
    }, 1500);
  }
  async function migrateDatabase(): Promise<void> {
    const ok = await confirmInput(
      t("admin:data.migrate.confirm_title"),
      t("admin:data.migrate.confirm_text"),
      t("admin:data.migrate.confirm_word"),
      t("admin:data.migrate.confirm_action"),
    );
    if (!ok) return;
    const d = await posterBase("/migrate", baseBody());
    if (!d) return;
    if (!d["ok"]) {
      showToast(asString(d["error"]) || t("admin:data.toast.failed"), "error");
      return;
    }
    dbJob.value = { state: "running", step: "preparing" };
    pollTask();
  }
  async function revertDatabaseToSqlite(): Promise<void> {
    const ok = await openConfirm(
      t("admin:data.revert.title"),
      t("admin:data.revert.text"),
      true,
      t("admin:data.revert.confirm"),
    );
    if (!ok) return;
    const d = await posterBase("/sqlite", {});
    if (!d) return;
    if (!d["ok"]) {
      showToast(asString(d["error"]) || t("admin:data.toast.failed"), "error");
      return;
    }
    dbJob.value = { state: "running", step: "preparing" };
    pollTask();
  }

  // ── Moteur vocal ─────────────────────────────────────────────────────────
  const voiceTest: Ref<VoiceTrialState> = ref({
    state: "idle",
    parts: [],
    voices: [],
    allOk: false,
    error: null,
  });

  async function testVoiceConnection(): Promise<void> {
    const cfg = e.configForm.value?.voice;
    const stt = cfg?.stt;
    const tts = cfg?.tts;
    voiceTest.value = { state: "busy", parts: [], voices: voiceTest.value.voices, allOk: false, error: null };
    const r = await http.request(
      "/api/admin/voice/test",
      { method: "POST" },
      {
        json: {
          enabled: !!cfg?.enabled,
          stt: {
            endpoint_url: stt?.endpoint_url || "",
            format: stt?.format || "whisper.cpp",
            model: stt?.model || "",
            language: stt?.language || "",
            prompt: stt?.prompt || "",
            token: stt?.token || "",
            verify: stt?.verify !== false,
          },
          tts: {
            endpoint_url: tts?.endpoint_url || "",
            format: tts?.format || "elpis-tts",
            model: tts?.model || "",
            voice: tts?.voice || "",
            token: tts?.token || "",
            verify: tts?.verify !== false,
          },
        },
        schema: objectSchema,
      },
    );
    if (r.type !== "ok") {
      const error = failureText(r);
      voiceTest.value = {
        state: error === null ? "idle" : "err",
        parts: [],
        voices: [],
        allOk: false,
        error,
      };
      return;
    }
    const data = r.value;
    const sttR = asObject(data["stt"]);
    const ttsR = asObject(data["tts"]);
    const voice = Array.isArray(ttsR["voices"]) ? ttsR["voices"] : [];
    const detailErr = (x: TreeNode): string =>
      (asString(x["error"]) || t("admin:data.unknown_error")) +
      (x["detail"] ? " — " + asString(x["detail"]) : "");
    voiceTest.value = {
      state: "done",
      allOk: !!data["ok"],
      error: null,
      warnings: (Array.isArray(data["warnings"]) ? data["warnings"] : []).filter(
        (w): w is string => typeof w === "string",
      ),
      voices: voice,
      parts: [
        {
          id: "stt",
          ok: !!sttR["ok"],
          title: t("admin:data.voice.recognition"),
          detail: sttR["ok"]
            ? t("admin:data.voice.reachable", { format: asString(sttR["format"]) || "—" })
            : detailErr(sttR),
        },
        {
          id: "tts",
          ok: !!ttsR["ok"],
          title: t("admin:data.voice.synthesis"),
          detail: ttsR["ok"]
            ? t("admin:data.voice.bytes", {
                count: Number(ttsR["bytes"]) || 0,
                n: formatNumber(Number(ttsR["bytes"]) || 0),
              }) +
              (voice.length
                ? t("admin:data.voice.voices", { count: voice.length, n: formatNumber(voice.length) })
                : ".")
            : detailErr(ttsR),
        },
      ],
    };
  }

  const voiceModels: Ref<Record<"stt" | "tts", VoiceModels>> = ref({
    stt: voiceModelsEmpty(),
    tts: voiceModelsEmpty(),
  });
  const voiceSequence = { stt: 0, tts: 0 };
  const voiceTimers: Record<"stt" | "tts", ReturnType<typeof setTimeout> | null> = {
    stt: null,
    tts: null,
  };
  const voiceField = (section: "stt" | "tts", format: string): "model" | "voice" | null =>
    section === "stt" ? (format === "whisper.cpp" ? null : "model") : format === "openai" ? "model" : "voice";

  /** Models and voices loaded by the servers: the administrator picks from a list. */
  async function loadVoiceModels(section: "stt" | "tts"): Promise<void> {
    const sect = e.configForm.value?.voice?.[section];
    if (!sect) return;
    const seq = ++voiceSequence[section];
    if (!(sect.endpoint_url || "").trim()) {
      voiceModels.value[section] = voiceModelsEmpty();
      return;
    }
    voiceModels.value[section] = { ...voiceModelsEmpty(), state: "busy" };
    const r = await http.request(
      "/api/admin/voice/models",
      { method: "POST" },
      {
        json: {
          section,
          endpoint_url: sect.endpoint_url || "",
          format: sect.format || "",
          token: sect.token || "",
          verify: sect.verify !== false,
        },
        schema: objectSchema,
      },
    );
    const res: TreeNode | null = r.type === "ok" ? r.value : null;
    if (seq !== voiceSequence[section]) return;
    if (!res || !res["ok"]) {
      voiceModels.value[section] = {
        ...voiceModelsEmpty(),
        state: "err",
        error: asString(res?.["error"]) || t("admin:data.voice.server_unreachable"),
        detail: asString(res?.["detail"]),
      };
      return;
    }
    const models = asObjectArray(res["models"]) as VoiceModels["models"];
    voiceModels.value[section] = {
      state: "ok",
      models,
      current: res["current"],
      detail: asString(res["detail"]),
      error: "",
    };
    // Prefill: an empty field (or one unknown to the server) takes what the server loaded, without dirtying the page.
    const field = voiceField(section, sect.format);
    const current = res["current"];
    if (!field || current === null || current === undefined || current === "") return;
    const ids = models.map((m) => m.id);
    const values: Record<string, string> = sect as unknown as Record<string, string>;
    const currentValue = values[field];
    if (!currentValue || !ids.includes(currentValue)) {
      const own = e.adminPristine.value.config === links.storeSnapshot("config");
      values[field] = String(current);
      if (own) links.markAdminStoreClean("config");
    }
  }
  // Address, format or token changed: the list is read again after a typing pause.
  for (const sec of ["stt", "tts"] as const) {
    watch(
      () => {
        const v = e.configForm.value?.voice?.[sec];
        return v ? [v.endpoint_url, v.format, v.token, v.verify].join("|") : "";
      },
      (next, previous) => {
        if (!previous || next === previous) return;
        const t = voiceTimers[sec];
        if (t) clearTimeout(t);
        voiceTimers[sec] = setTimeout(() => void loadVoiceModels(sec), 700);
      },
    );
  }

  // ── Moteur d'images ──────────────────────────────────────────────────────
  const imageTest: Ref<ImageTrialState> = ref({ state: "idle", res: null, error: null, adjusted: false });
  const imageModels: Ref<ImageModels> = ref({ state: "idle", models: [], error: "" });
  const imageKey: Ref<ImageKeyState> = ref({ has: false, stale: false, draft: "", state: "idle", error: "" });
  let sequenceImages = 0;
  let imagesTimer: ReturnType<typeof setTimeout> | null = null;
  const formImage = ():
    | NonNullable<typeof e.configForm.value>["image"]
    | Partial<NonNullable<typeof e.configForm.value>["image"]> => e.configForm.value?.image ?? {};

  function imageBody(): TreeNode {
    const c = formImage();
    const body: TreeNode = {
      provider: c.provider || "sdcpp",
      url: c.url || "",
      model: c.model || "",
      verify: c.verify !== false,
      ca_pem: c.ca_pem || "",
    };
    if (imageKey.value.draft) body["api_key"] = imageKey.value.draft;
    return body;
  }
  async function loadImageAdmin(): Promise<void> {
    const r = await http.request("/api/admin/image/key", {}, { schema: objectSchema });
    if (r.type === "ok")
      imageKey.value = { ...imageKey.value, has: !!r.value["has_key"], stale: !!r.value["stale"] };
    else reportReadFailure(ctx, r, t("admin:data.image.key_unavailable"));
  }
  /** Test status line: "✓ Qwen-Image · 42 ms · max 2048 · 8/batch". */
  function imageTestLine(res: ImageResult | null): string {
    if (!res) return "";
    if (!res["ok"]) return "✗ " + (asString(res["error"]) || t("admin:data.image.engine_unreachable"));
    const lim = asObject(res["limits"]);
    const parts = [asString(res["model"]) || t("admin:data.image.model_not_announced")];
    if (res["latency_ms"] !== undefined)
      parts.push(String(res["latency_ms"]) + " " + t("admin:common.units.millisecond"));
    const mx = Math.min(
      Number(lim["max_width"]) || 0,
      Number(lim["max_height"]) || Number(lim["max_width"]) || 0,
    );
    if (mx) parts.push(t("admin:data.image.max", { size: mx }));
    if (Number(lim["max_batch_count"]))
      parts.push(t("admin:data.image.per_batch", { count: lim["max_batch_count"] }));
    return "✓ " + parts.join(" · ");
  }
  async function testImageEngine(): Promise<void> {
    imageTest.value = { state: "busy", res: null, error: null, adjusted: false };
    const r = await http.request(
      "/api/admin/image/test",
      { method: "POST" },
      { json: imageBody(), schema: objectSchema },
    );
    if (r.type !== "ok") {
      const error = failureText(r);
      imageTest.value = { state: error === null ? "idle" : "err", res: null, error, adjusted: false };
      return;
    }
    const res = r.value;
    if (res["stale"] !== undefined) imageKey.value = { ...imageKey.value, stale: !!res["stale"] };
    // Limits announced by the engine: the form adjusts to them (a change to save, visible in the bar).
    let adjusted = false;
    const form = e.configForm.value?.image;
    const lim = res["ok"] ? asObject(res["limits"]) : {};
    const mx = Math.min(
      Number(lim["max_width"]) || 0,
      Number(lim["max_height"]) || Number(lim["max_width"]) || 0,
    );
    if (form) {
      if (mx && Number(form.max_side) > mx) {
        form.max_side = Math.floor(mx / 64) * 64;
        adjusted = true;
      }
      if (Number(lim["max_batch_count"]) && Number(form.max_n) > Number(lim["max_batch_count"])) {
        form.max_n = Number(lim["max_batch_count"]);
        adjusted = true;
      }
      if (Number(form.default_side) > Number(form.max_side)) {
        form.default_side = form.max_side;
        adjusted = true;
      }
    }
    imageTest.value = { state: "done", res: res as ImageResult, error: null, adjusted };
  }
  const videoTest = ref({ busy: false, ok: false, line: "" });
  /** Tries the video engine of the form; the line says its model and how fast it answered, or what is wrong. */
  async function testVideoEngine(): Promise<void> {
    const c = e.configForm.value?.video;
    if (!c) return;
    videoTest.value = { busy: true, ok: false, line: "" };
    const r = await http.request(
      "/api/admin/video/test",
      { method: "POST" },
      { json: { url: c.url, verify: c.verify, ca_pem: c.ca_pem }, schema: objectSchema },
    );
    const ok = r.type === "ok" && r.value["ok"] === true;
    const error = r.type === "ok" ? asString(r.value["error"]) : failureText(r);
    const line = ok
      ? `✓ ${asString(r.value["model"]) || t("admin:data.image.model_not_announced")} · ${String(r.value["latency_ms"])} ${t("admin:common.units.millisecond")}`
      : error && `✗ ${error}`;
    videoTest.value = { busy: false, ok, line: line ?? "" };
  }
  async function loadImageModels(): Promise<void> {
    const c = formImage();
    const seq = ++sequenceImages;
    if (!c.url) {
      imageModels.value = { state: "idle", models: [], error: "" };
      return;
    }
    imageModels.value = { state: "busy", models: imageModels.value.models, error: "" };
    const r = await http.request(
      "/api/admin/image/models",
      { method: "POST" },
      { json: imageBody(), schema: objectSchema },
    );
    if (seq !== sequenceImages) return;
    if (r.type !== "ok") {
      const error = failureText(r, t("admin:data.image.list_unavailable"));
      imageModels.value =
        error === null ? { state: "idle", models: [], error: "" } : { state: "err", models: [], error };
      return;
    }
    const res: TreeNode = r.value;
    if (!res["ok"]) {
      imageModels.value = {
        state: "err",
        models: [],
        error: asString(res["error"]) || t("admin:data.image.list_unavailable_inline"),
      };
      return;
    }
    // Read only: nothing is copied into the form (that would be an unrequested change).
    const models = (Array.isArray(res["models"]) ? res["models"] : []).map((m) =>
      typeof m === "string" ? { id: m, label: m } : asObject(m),
    );
    imageModels.value = { state: "ok", models: models as ImageModels["models"], error: "" };
  }
  watch(
    () => {
      const c = e.configForm.value?.image;
      return c ? [c.url, c.provider, c.verify, c.ca_pem].join("|") : "";
    },
    (next, previous) => {
      if (!previous || next === previous) return;
      if (imagesTimer) clearTimeout(imagesTimer);
      imagesTimer = setTimeout(() => void loadImageModels(), 700);
    },
  );

  async function saveImageKey(clear?: unknown): Promise<void> {
    const key = clear ? "" : String(imageKey.value.draft || "").trim();
    if (!clear && !key) return;
    imageKey.value = { ...imageKey.value, state: "busy", error: "" };
    const r = await http.request(
      "/api/admin/image/key",
      { method: "PUT" },
      { json: { api_key: key, url: String(formImage().url || "").trim() }, schema: objectSchema },
    );
    if (r.type !== "ok") {
      const error = failureText(r, t("admin:data.image.save_failed"));
      imageKey.value = { ...imageKey.value, state: error === null ? "idle" : "err", error: error ?? "" };
      return;
    }
    const d = r.value;
    imageKey.value = { has: !!d["has_key"], stale: !!d["stale"], draft: "", state: "idle", error: "" };
    const message = d["has_key"] ? t("admin:data.image.key_saved") : t("admin:data.image.key_cleared");
    showToast(message, "success");
  }
  declareDraft({
    id: "cle-images",
    page: "images",
    get label() {
      return t("admin:data.image.key_draft");
    },
    inProgress: () => !!imageKey.value.draft,
    save: async () => {
      await saveImageKey();
      return imageKey.value.state !== "err";
    },
    discard: () => {
      imageKey.value = { ...imageKey.value, draft: "", error: "", state: "idle" };
    },
  });
  /** A new array on every gesture (the save bar compares the values); empty list = all accounts. */
  function setImageGroups(ids: unknown): void {
    const form = e.configForm.value?.image;
    if (!form) return;
    form.groups = Array.from(new Set((Array.isArray(ids) ? ids : []).map(Number))).sort((a, c) => a - c);
  }
  function toggleImageGroup(id: unknown): void {
    const cur = (formImage().groups || []).map(Number);
    const n = Number(id);
    setImageGroups(cur.includes(n) ? cur.filter((x) => x !== n) : cur.concat([n]));
  }
  /** Id of a deleted group still listed: shown, it gives access to nobody (never emptied silently). */
  const imageGroupsMissing = computed(() => {
    const ids = (formImage().groups || []).map(Number);
    const known = new Set((e.groupsList.value || []).map((g) => Number(g.id)));
    return (e.groupsList.value || []).length ? ids.filter((id) => !known.has(id)) : [];
  });
  function setImageSizesText(sizesText: unknown): void {
    const form = e.configForm.value?.image;
    if (!form) return;
    form.sizes = String(sizesText || "")
      .split(/[\s,;]+/)
      .map((t) => t.trim().toLowerCase())
      .filter((t) => /^\d{2,5}x\d{2,5}$/.test(t));
  }
  const imageSideChoices = computed(() => {
    const mx = Number(formImage().max_side) || 2048;
    const list = [512, 768, 1024, 1280, 1536, 2048, 3072, 4096].filter((v) => v <= mx);
    const cur = Number(formImage().default_side);
    if (cur && !list.includes(cur)) list.push(cur);
    return list.sort((a, c) => a - c);
  });

  return {
    dbState,
    dbForm,
    dbTest,
    dbSim,
    dbJob,
    dbBusy,
    loadDatabase,
    testDatabase,
    saveDatabase,
    simulateDatabase,
    migrateDatabase,
    revertDatabaseToSqlite,
    voiceTest,
    testVoiceConnection,
    voiceModels,
    loadVoiceModels,
    imageTest,
    imageModels,
    imageKey,
    loadImageAdmin,
    testImageEngine,
    imageTestLine,
    videoTest,
    testVideoEngine,
    loadImageModels,
    saveImageKey,
    setImageGroups,
    toggleImageGroup,
    imageGroupsMissing,
    setImageSizesText,
    imageSideChoices,
  };
}

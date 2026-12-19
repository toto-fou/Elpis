// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/config.ts — instance configuration (config.json) in the console: load with defaults, field-by-field save (PATCH) and conflict resume, logos, desktop machines, install commands, home screen mascots. */
import { BETA_FEATURE_IDS, schemaConflitConfig, schemaReponseFichierConfig } from "@elpis/contracts";
import { DEFAULT_INSTANCE_LANGUAGE } from "@elpis/i18n";
import { shallowRef } from "vue";
import type { Ref } from "vue";

import { isObject, asObjectArray, asObject, asString } from "../../utils/json-read";
import { objectSchema, reportFailure } from "./failure";
import type { BaseAdmin } from "./state";
import { diffLeaves, readPath, writePath } from "./state";
import { log } from "../../platform/log";
import { PRODUCT_VERSION } from "../../platform/version";
import { followHostPort } from "../../utils/llama-url";
import type { ConfigAdmin } from "./types";
import { loadFailed, loadSucceeded } from "./load-tracking";
import { trimEndChars } from "@elpis/common/text-slicing";
import { t } from "../../platform/i18n";

type Tree = Record<string, unknown>;

interface AdminMascot {
  id: string;
  label: string;
  preview?: boolean;
}

interface PreviewScene {
  destroy(): void;
}
interface HomeModule {
  showHome(
    host: HTMLElement,
    options: {
      base: string;
      character: string;
      typeface: string;
      scenario: string;
      intro: boolean;
      motion: string;
      wordScale: number;
      characterScale: number;
    },
  ): PreviewScene;
}

const BASE_MASCOT = "/static/assets/mascotte/";
const ALL_MASCOTS = ["boite_or", "flamme", "flamme_bleue", "fantome", "elpis"];
// Beyond that, opening a settings page re-reads config.json (changed elsewhere).
const CONFIG_FRESH_MS = 30_000;

/** Object section `parent[key]`, created if needed. */
function section(parent: Tree, key: string): Tree {
  const v = parent[key];
  if (isObject(v)) return v;
  const fresh: Tree = {};
  parent[key] = fresh;
  return fresh;
}
/** Fills the missing (`undefined`) keys of a section. */
function fillMissing(target: Tree, defaults: Tree): void {
  for (const [k, v] of Object.entries(defaults))
    if (target[k] === undefined) target[k] = Array.isArray(v) ? [...v] : v;
}
/** Fills the empty (falsy) values of a section. */
function fillEmpty(target: Tree, defaults: Tree): void {
  for (const [k, v] of Object.entries(defaults)) if (!target[k]) target[k] = v;
}

/** Defaults mirroring the server's: a divergent default would be written on the first "Save". */
function completeConfig(raw: Tree): ConfigAdmin {
  const c = raw;
  const w = c["welcome"];
  if (!isObject(w)) {
    c["welcome"] = { type: "icon", icon: "ph-sparkle", width: 96, height: 96, image_b64: "" };
  } else {
    if (!w["width"]) w["width"] = 96;
    if (!w["height"]) w["height"] = 96;
    for (const k of ["gap_text", "gap_bottom", "bg_color", "icon_bg", "text_color"]) delete w[k];
    if (typeof w["icon"] === "string" && w["icon"].includes(" "))
      w["icon"] = w["icon"].split(" ")[0] || "ph-sparkle";
  }
  const welcome = section(c, "welcome");
  const sc = asObject(welcome["scene"]);
  const active = (Array.isArray(sc["mascottes_actives"]) ? sc["mascottes_actives"] : []).filter(
    (m): m is string => typeof m === "string" && ALL_MASCOTS.includes(m),
  );
  welcome["scene"] = {
    mascottes_on: sc["mascottes_on"] !== false,
    motif: asString(sc["motif"]) || "or",
    word_scale: Number(sc["word_scale"]) || 1,
    mascot_scale: Number(sc["mascot_scale"]) || 0.78,
    mascottes_actives: active.length ? active : ALL_MASCOTS,
    mascotte_defaut: asString(sc["mascotte_defaut"]) || "boite_or",
  };

  const maintenance = section(c, "maintenance");
  const maintenanceDefaults: Tree = {
    hour: 6,
    metrics_retention_days: 90,
    usage_events_retention_days: 180,
    session_messages_retention_days: 180,
    tool_metrics_retention_days: 90,
    routine_runs_retention_days: 180,
  };
  for (const [k, v] of Object.entries(maintenanceDefaults))
    if (maintenance[k] === undefined || maintenance[k] === null) maintenance[k] = v;

  const security = section(c, "security");
  if (!security["password_policy"]) {
    security["password_policy"] = {
      min_length: 0,
      require_uppercase: false,
      require_lowercase: false,
      require_numbers: false,
      require_special: false,
    };
  }

  if (!c["login_page"]) {
    c["login_page"] = {
      title: t("admin:general.login.heading_placeholder"),
      subtitle: "",
      icon_type: "phosphor",
      icon: "ph-robot",
      icon_color: "#ffffff",
      icon_bg: "#2563eb",
      logo_b64: "",
      bg_color: "#ffffff",
      card_color: "#ffffff",
      text_color: "#0f172a",
      btn_color: "#0f172a",
    };
  } else {
    fillEmpty(section(c, "login_page"), {
      icon: "ph-robot",
      icon_color: "#ffffff",
      icon_bg: "#2563eb",
      bg_color: "#ffffff",
      card_color: "#ffffff",
      text_color: "#0f172a",
      btn_color: "#0f172a",
    });
  }

  if (!c["app_info"]) {
    c["app_info"] = {
      name: "Elpis",
      version: PRODUCT_VERSION,
      team_name: "",
      engine: "llama.cpp",
      description: "",
      icon_type: "phosphor",
      icon: "ph-robot",
      icon_color: "#ffffff",
      icon_bg: "#0f172a",
      logo_b64: "",
      use_welcome_image: false,
    };
  } else {
    const ai = section(c, "app_info");
    fillEmpty(ai, { icon: "ph-robot", icon_color: "#ffffff", icon_bg: "#0f172a", engine: "llama.cpp" });
    if (ai["description"] === undefined) ai["description"] = "";
  }

  if (c["llama"]) {
    fillMissing(section(c, "llama"), {
      engine: "llamacpp",
      url: "",
      model: "local-model",
      retries: 1,
      retry_backoff_sec: 0.6,
      n_ctx: 4096,
    });
  }
  fillMissing(section(c, "llm"), { max_requests_per_user: 0 });

  const mcp = section(c, "mcp");
  fillMissing(mcp, { servers_dir: "../mcp_custom_servers", tools_cache_ttl_sec: 0 });
  fillMissing(section(mcp, "tokens"), {
    tools_enabled: true,
    tools_families: "fs,shell,git,desktop,browser,skill_run",
    max_days: 90,
    max_per_user: 20,
  });
  fillMissing(section(mcp, "oauth"), {
    enabled: true,
    dcr_enabled: true,
    access_ttl_s: 3600,
    refresh_days: 30,
  });

  if (c["app"])
    fillMissing(section(c, "app"), { upload_dir: "user_db/uploads", sandbox_dir: "../user_sandboxes" });

  fillMissing(section(c, "features"), {
    office_preview: true,
    ...Object.fromEntries(BETA_FEATURE_IDS.map((f) => [f, true])),
  });
  fillMissing(section(c, "skins"), { user_custom: true, user_max: 10 });
  fillMissing(section(c, "i18n"), { default_language: DEFAULT_INSTANCE_LANGUAGE, preview: false });

  const session = security["session"];
  if (!session) {
    security["session"] = {
      max_age_sec: 86400,
      idle_timeout_sec: 0,
      cookie_name: "mcpwebui_session",
      same_site: "lax",
      https_only: false,
      global_min_ts: 0,
    };
  } else {
    fillMissing(section(security, "session"), {
      max_age_sec: 86400,
      idle_timeout_sec: 0,
      cookie_name: "mcpwebui_session",
      same_site: "lax",
      https_only: false,
      global_min_ts: 0,
    });
  }

  if (!c["vision"])
    c["vision"] = { endpoint_url: "", format: "omniparser", prompt: "", model: "", passes: 2 };
  else
    fillMissing(section(c, "vision"), {
      endpoint_url: "",
      format: "omniparser",
      prompt: "",
      model: "",
      passes: 2,
    });

  const voice = section(c, "voice");
  if (voice["enabled"] === undefined) voice["enabled"] = false;
  const voiceDefaults: Record<"stt" | "tts", Tree> = {
    stt: {
      endpoint_url: "",
      format: "whisper.cpp",
      model: "",
      language: "fr",
      prompt: "",
      token: "",
      logprob_min: -1.0,
      timeout_sec: 30,
      max_upload_mb: 10,
      max_utterance_sec: 30,
      max_concurrent: 1,
      verify: true,
    },
    tts: {
      endpoint_url: "",
      format: "elpis-tts",
      token: "",
      model: "",
      voice: "fr_FR-siwis-medium",
      speed: 1.0,
      timeout_sec: 30,
      max_chars: 4000,
      max_concurrent: 2,
      verify: true,
    },
  };
  for (const sect of ["stt", "tts"] as const) fillMissing(section(voice, sect), voiceDefaults[sect]);

  const image = section(c, "image");
  fillMissing(image, {
    enabled: false,
    provider: "sdcpp",
    url: "",
    model: "",
    verify: true,
    ca_pem: "",
    timeout_sec: 180,
    max_concurrent: 1,
    max_n: 4,
    max_side: 2048,
    default_side: 1024,
    size_policy: "free",
    sizes: [],
    edit_mode: "init",
    keep_per_user: 50,
    groups: [],
    tool_max_calls: 4,
    enhance_enabled: true,
  });

  fillMissing(section(c, "video"), {
    enabled: false,
    url: "",
    verify: true,
    ca_pem: "",
    timeout_sec: 3600,
    max_side: 1280,
    max_seconds: 5,
  });

  const desktop = section(c, "desktop");
  // One machine written alone is a list of one, as the server reads it.
  const targets = desktop["targets"];
  if (!Array.isArray(targets)) desktop["targets"] = isObject(targets) ? [targets] : [];
  fillMissing(desktop, { screenshot_format: "png", screenshot_quality: 85 });
  return c as ConfigAdmin;
}

export function createConfig(b: BaseAdmin) {
  const { vue, ctx, e, links, http } = b;
  const { computed, ref, watch } = vue;
  const { showToast } = ctx;
  const configForm = e.configForm;

  // Local engine: the full URL follows the host and port when it pointed exactly at the old host:port.
  watch(
    () => {
      const l = configForm.value?.llama;
      return l ? [l.ip, l.port] : null;
    },
    (next, prev) => {
      const l = configForm.value?.llama;
      if (!l || !next || !prev) return;
      const url = followHostPort(l.url, prev[0], prev[1], next[0], next[1]);
      if (url !== l.url) l.url = url;
    },
  );

  let reading: Promise<void> | null = null;
  let loadedAt = 0;
  let lastContent: string | null = null;
  /** The disk changed under the form: the next entry re-reads and replaces, even for a file back to identical. */
  const needsReread = (): void => {
    loadedAt = 0;
    lastContent = null;
  };
  const formChanged = (): boolean =>
    !!configForm.value &&
    e.adminPristine.value.config !== null &&
    JSON.stringify(configForm.value) !== e.adminPristine.value.config;

  /** Re-reads config.json if not loaded, older than 30 s or just saved; never over an edit in progress. */
  function loadAdminConfig(type: string): Promise<void> {
    if (type !== "main") return Promise.resolve();
    if (reading) return reading;
    const fresh = e.adminPristine.value.config !== null && Date.now() - loadedAt < CONFIG_FRESH_MS;
    if (fresh || formChanged()) return Promise.resolve();
    reading = readConfig().finally(() => {
      reading = null;
    });
    return reading;
  }

  /** Replaces the form only if the file changed (or it must restart from disk) and nothing was typed meanwhile. */
  async function readConfig(): Promise<void> {
    try {
      const r = await http.request(
        "/api/admin/config-file?type=main",
        {},
        { schema: schemaReponseFichierConfig },
      );
      if (r.type !== "ok") {
        loadFailed(
          "loadAdminConfig",
          r.type === "network" ? t("admin:fields.network_error") : t("admin:general.config.unavailable"),
          () => loadAdminConfig("main"),
        );
        return;
      }
      const d = r.value;
      loadSucceeded("loadAdminConfig");
      loadedAt = Date.now();
      if (formChanged()) {
        loadedAt = 0;
        return;
      }
      if (d.content === lastContent && e.adminPristine.value.config !== null) return;
      lastContent = d.content;
      let parsed: Record<string, unknown>;
      try {
        parsed = asObject(JSON.parse(d.content));
      } catch (err) {
        log.warn("[admin-config] config file unparsable, form kept unavailable", err);
        configForm.value = null;
        e.adminPristine.value.config = null;
        lastContent = null;
        loadedAt = 0;
        loadFailed("loadAdminConfig", t("admin:general.config.unreadable"), () => loadAdminConfig("main"));
        return;
      }
      // Copy of what is on disk, before any default is filled: this is the PATCH "from" value.
      e.configRaw = parsed;
      // Separate copy: editing the form must never change the "from" values.
      configForm.value = completeConfig(structuredClone(parsed));
      // "Clean" reference after filling defaults: any later divergence is a change.
      links.markAdminStoreClean("config");
    } catch {
      loadFailed("loadAdminConfig", t("admin:fields.network_error"), () => loadAdminConfig("main"));
    }
  }

  /** Probes of a page's services (voice, images), once config.json is available. */
  async function loadServiceModels(page: "voice" | "images"): Promise<void> {
    await loadAdminConfig("main");
    if (page === "images") return links.loadImageModels();
    await Promise.all([links.loadVoiceModels("stt"), links.loadVoiceModels("tts")]);
  }

  const patchRaw = (path: string, value: unknown): void => writePath(e.configRaw, path, value);

  /** Field-by-field write: only changed fields are sent, each with its original value; 409 offers resume or overwrite. */
  async function saveConfigStore(force?: boolean): Promise<boolean> {
    if (e.isSavingAdminConfig.value) return false;
    if (!configForm.value || e.adminPristine.value.config == null) return false;
    const diff = diffLeaves(JSON.parse(e.adminPristine.value.config), configForm.value);
    if (!diff.length) return true;
    const changes = diff.map((d) => {
      const c: Record<string, unknown> = { path: d.path };
      if (d.removed) c["delete"] = true;
      else c["to"] = d.after;
      const r = readPath(e.configRaw, d.path);
      if (r.found) c["from"] = r.value;
      else c["from_absent"] = true;
      return c;
    });
    e.isSavingAdminConfig.value = true;
    let r;
    try {
      r = await http.request(
        "/api/admin/config",
        { method: "PATCH" },
        { json: force === true ? { changes: changes, force: true } : { changes: changes } },
      );
    } finally {
      e.isSavingAdminConfig.value = false;
    }
    if (r.type === "ok") {
      for (const c of changes) patchRaw(String(c["path"]), c["delete"] ? undefined : c["to"]);
      needsReread();
      void ctx.loadPublicConfig();
      void links.loadRestartStatus();
      if (changes.some((c) => String(c["path"]).startsWith("llama."))) void links.loadEngineReport();
      return true;
    }
    const conflict = r.type === "conflict" ? schemaConflitConfig.safeParse(r.error.raw) : null;
    if (conflict?.success && conflict.data.conflicts.length) {
      const names = conflict.data.conflicts
        .map((c) => links.adminChangeLabel({ store: "config", path: c.path }))
        .join(", ");
      const choice = await ctx.openChoice(
        t("admin:general.config.conflict_title"),
        t("admin:general.config.conflict_body", { names }),
        [
          { id: "force", label: t("admin:general.config.overwrite"), tone: "danger" },
          { id: "reload", label: t("admin:general.config.take_server"), tone: "primary" },
        ],
        t("common:actions.cancel"),
      );
      if (choice === "force") return saveConfigStore(true);
      if (choice === "reload") {
        // Adopts the server value for conflicting fields; the recomputed diff now only sends the others.
        const clean: unknown = JSON.parse(e.adminPristine.value.config);
        for (const c of conflict.data.conflicts) {
          const v = c.absent ? undefined : c.current;
          writePath(configForm.value, c.path, v);
          writePath(clean, c.path, v);
          patchRaw(c.path, v);
        }
        e.adminPristine.value.config = JSON.stringify(clean);
        needsReread();
        // The page watchers (URL following the host) run before the diff.
        await ctx.nextTick();
        return saveConfigStore();
      }
      return false;
    }
    reportFailure(ctx, r, t("admin:general.config.save_refused"), {
      detail: true,
      ambigu: t("admin:general.config.save_unconfirmed"),
    });
    return false;
  }

  // ── Logos and home image ─────────────────────────────────────────────
  const chosenFile = (event: Event): File | null =>
    (event.target instanceof HTMLInputElement ? event.target.files?.[0] : undefined) ?? null;
  function readAsData(file: File, next: (data: string) => void): void {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") next(reader.result);
    };
    reader.readAsDataURL(file);
  }
  function handleLoginLogoUpload(event: Event): void {
    const f = chosenFile(event);
    if (!f) return;
    readAsData(f, (data) => {
      const loginPage = configForm.value?.login_page;
      if (!loginPage) return;
      loginPage.logo_b64 = data;
      loginPage.icon_type = "image";
    });
  }
  const logoToCrop: Ref<File | null> = shallowRef(null);
  /** The chosen logo goes first through the crop window; the field is cleared so the same file can be picked again. */
  function handleAppInfoLogoUpload(event: Event): void {
    const f = chosenFile(event);
    if (event.target instanceof HTMLInputElement) event.target.value = "";
    if (f) logoToCrop.value = f;
  }
  /** Cropped logo (square, resized by the browser) set in the form, saved with it. */
  function applyCroppedLogo(f: File): void {
    logoToCrop.value = null;
    readAsData(f, (data) => {
      const ai = configForm.value?.app_info;
      if (!ai) return;
      ai.logo_b64 = data;
      ai.use_welcome_image = false;
    });
  }
  function cancelLogoCrop(): void {
    logoToCrop.value = null;
  }
  function logoCropError(message: string): void {
    logoToCrop.value = null;
    showToast(message, "error");
  }
  function handleAdminWelcomeUpload(event: Event): void {
    const f = chosenFile(event);
    if (!f) return;
    if (f.size > 1024 * 1024) showToast(t("admin:general.config.image_heavy"), "warning");
    readAsData(f, (data) => {
      const form = configForm.value;
      if (!form) return;
      if (!form.welcome) {
        form.welcome = {
          type: "image",
          icon: "ph-sparkle text-blue-500",
          width: 96,
          height: 96,
          image_b64: "",
        } as ConfigAdmin["welcome"];
      }
      form.welcome.image_b64 = data;
      form.welcome.type = "image";
    });
  }

  // ── Controllable machines ──────────────────────────────────────────────────
  function addDesktopTarget(): void {
    const form = configForm.value;
    if (!form) return;
    if (!form.desktop) form.desktop = { targets: [], screenshot_format: "png", screenshot_quality: 85 };
    if (!Array.isArray(form.desktop.targets)) form.desktop.targets = [];
    form.desktop.targets.push({
      name: "",
      os: "win",
      agent_url: "",
      agent_token: "",
      default: false,
      access: "all",
      allowed_users: [],
    });
  }
  function removeDesktopTarget(i: number): void {
    const targets = configForm.value?.desktop?.targets;
    if (Array.isArray(targets)) targets.splice(i, 1);
  }
  function setDefaultTarget(i: number): void {
    configForm.value?.desktop?.targets?.forEach((target, j) => {
      target.default = j === i;
    });
  }

  // ── Desktop agent installation ────────────────────────────────────
  // The /api/desktop/* routes only live on the main process: in split mode the main process public URL is preferred.
  const baseInstallation = computed(() => {
    const main = ctx.mainAppUrl?.value;
    return typeof main === "string" && main ? trimEndChars(main, "/") : window.location.origin;
  });
  const seedBase = computed(() => {
    const base = baseInstallation.value;
    try {
      return base.startsWith("https:") ? "http://" + new URL(base).hostname : base;
    } catch (err) {
      if (!(err instanceof TypeError)) throw err;
      return base;
    }
  });
  const installShCmd = computed(() => "curl -fsSL " + seedBase.value + "/agent | bash");
  const installPs1Cmd = computed(() => "iex(irm " + seedBase.value + "/agent.ps1)");
  /** Public endpoint, possibly cross-origin: navigation goes where a fetch would be blocked by CORS. */
  function downloadAgentBundle(): void {
    window.open(baseInstallation.value + "/api/desktop/agent-bundle", "_blank");
  }
  function copyInstallCmd(cmd: string): void {
    try {
      void navigator.clipboard.writeText(cmd);
      showToast(t("admin:general.config.command_copied"));
    } catch {
      showToast(t("admin:general.config.copy_failed"), "error");
    }
  }

  // ── Home screen mascots ───────────────────────────────────────
  const MASCOTTES_ADMIN: Ref<AdminMascot[]> = ref([
    { id: "boite_or", label: t("admin:general.mascots.vault") },
    { id: "flamme", label: t("admin:general.mascots.flame") },
    { id: "flamme_bleue", label: t("admin:general.mascots.blue_flame"), preview: false },
    { id: "fantome", label: t("admin:general.mascots.ghost") },
    { id: "elpis", label: t("admin:general.mascots.elpis") },
  ]);
  void (async () => {
    const r = await http.request(BASE_MASCOT + "mascottes.json", {}, { schema: objectSchema });
    const l = r.type === "ok" ? asObjectArray(r.value["mascottes"]).filter((m) => m["id"]) : [];
    if (l.length) MASCOTTES_ADMIN.value = l as unknown as AdminMascot[];
  })();

  const activeMascot = (id: string): boolean =>
    !!configForm.value?.welcome?.scene?.mascottes_actives?.includes(id);
  /** Unticking the last one is refused; unticking the default moves it (a disabled default would be a misleading setting). */
  function toggleMascot(id: string): void {
    const sc = configForm.value?.welcome.scene;
    if (!sc) return;
    const active = new Set(sc.mascottes_actives || []);
    if (active.has(id)) {
      if (active.size <= 1) {
        showToast(t("admin:general.config.keep_one_mascot"), "warning");
        return;
      }
      active.delete(id);
    } else {
      active.add(id);
    }
    sc.mascottes_actives = MASCOTTES_ADMIN.value.map((m) => m.id).filter((x) => active.has(x));
    if (!active.has(sc.mascotte_defaut)) sc.mascotte_defaut = sc.mascottes_actives[0] ?? sc.mascotte_defaut;
  }
  const MASCOT_PREVIEWS = computed(() => MASCOTTES_ADMIN.value.filter((m) => m.preview !== false));
  const homePreview: Ref<HTMLElement | null> = ref(null);
  const customPreview = ref("boite_or");
  let scene: PreviewScene | null = null;
  let mounting = 0;

  /** Live preview of the animated word, mounted on demand: the console does not download the home engine before this tab. */
  async function mountHomePreview(): Promise<void> {
    const host = homePreview.value;
    const sc = configForm.value?.welcome?.scene;
    if (!host || !sc) return;
    const token = ++mounting;
    let mod: HomeModule;
    try {
      mod = await import("../mascot/home");
    } catch (err) {
      log.error("[admin] home module unreadable:", err);
      return;
    }
    if (token !== mounting) return;
    scene?.destroy();
    scene = mod.showHome(host, {
      base: BASE_MASCOT,
      character: customPreview.value,
      typeface: sc.motif || "or",
      scenario: "vol",
      intro: false,
      motion: "always",
      wordScale: Number(sc.word_scale) || 1,
      characterScale: Number(sc.mascot_scale) || 0.78,
    });
  }
  watch(homePreview, (h) => {
    if (h) void mountHomePreview();
    else {
      scene?.destroy();
      scene = null;
    }
  });
  watch(
    () => {
      const sc = configForm.value?.welcome?.scene;
      return sc ? `${sc.motif}|${sc.word_scale}|${sc.mascot_scale}|${customPreview.value}` : "";
    },
    () => {
      if (homePreview.value) void mountHomePreview();
    },
  );

  return {
    configForm,
    isSavingAdminConfig: e.isSavingAdminConfig,
    loadAdminConfig,
    loadServiceModels,
    saveConfigStore,
    handleLoginLogoUpload,
    handleAppInfoLogoUpload,
    logoToCrop,
    applyCroppedLogo,
    cancelLogoCrop,
    logoCropError,
    handleAdminWelcomeUpload,
    addDesktopTarget,
    removeDesktopTarget,
    setDefaultTarget,
    downloadAgentBundle,
    installShCmd,
    installPs1Cmd,
    copyInstallCmd,
    homePreview,
    customPreview,
    MASCOT_PREVIEWS,
    MASCOTTES_ADMIN,
    activeMascot,
    toggleMascot,
  };
}

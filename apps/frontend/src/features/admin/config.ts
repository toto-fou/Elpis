// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/config.ts — instance configuration (config.json) in the console: load with defaults, field-by-field save (PATCH) and conflict resume, desktop machines, install commands, home screen mascots. */
import {
  BETA_FEATURE_IDS,
  covers,
  EVERY,
  schemaConflitConfig,
  schemaReponseFichierConfig,
} from "@elpis/contracts";
import type { BetaFeature } from "@elpis/contracts";
import { DEFAULT_INSTANCE_LANGUAGE } from "@elpis/i18n";
import type { Ref } from "vue";

import { isObject, asObjectArray, asObject, asString } from "../../utils/json-read";
import { chosenLoginColors, LOGIN_DEFAULTS } from "../common/login-colors";
import { downloadBlob } from "../../utils/download";
import { SHIPPED_MASCOTS } from "../../utils/look-names";
import { objectSchema, reportReadFailure, saveRefusal } from "./failure";
import { settingName } from "./settings";
import type { BaseAdmin, Saved } from "./state";
import { diffLeaves, readPath, writePath } from "./state";
import { log } from "../../platform/log";
import { PRODUCT_VERSION } from "../../platform/version";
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

const URL_FILE = "/api/admin/config-file?type=main";
const BASE_MASCOT = "/static/assets/mascotte/";
const ALL_MASCOTS = SHIPPED_MASCOTS.map((m) => m.id);
// Beyond that, opening a settings page re-reads config.json (changed elsewhere).
const CONFIG_FRESH_MS = 30_000;

interface DesktopTargetConfig {
  name: string;
  os: string;
  agent_url: string;
  agent_token?: string;
  default: boolean;
  access: string;
  allowed_users: string[];
  [key: string]: unknown;
}

/** The server's defaults, shown for each key config.json does not give: a divergent one would be written on the first "Save". The form takes its type from them. */
export const FORM_DEFAULTS = {
  welcome: { type: "icon", icon: "ph-sparkle", width: 96, height: 96, image_b64: "" },
  maintenance: {
    hour: 6,
    metrics_retention_days: 90,
    usage_events_retention_days: 180,
    session_messages_retention_days: 180,
    tool_metrics_retention_days: 90,
    routine_runs_retention_days: 180,
  },
  security: {
    password_policy: {
      min_length: 0,
      require_uppercase: false,
      require_lowercase: false,
      require_numbers: false,
      require_special: false,
    },
    session: {
      max_age_sec: 86400,
      idle_timeout_sec: 0,
      cookie_name: "mcpwebui_session",
      same_site: "lax",
      https_only: false,
      global_min_ts: 0,
    },
  },
  login_page: LOGIN_DEFAULTS,
  app_info: {
    name: "Elpis",
    version: PRODUCT_VERSION,
    team_name: "",
    engine: "llama.cpp",
    description: "",
    logo_b64: "",
    use_welcome_image: false,
  },
  llm: { max_requests_per_user: 0 },
  app: { max_recent_chats: 100 },
  mcp: {
    tools_cache_ttl_sec: 360,
    servers_off: [] as string[],
    tokens: {
      tools_enabled: true,
      tools_families: "fs,shell,git,desktop,browser,skill_run",
      max_days: 90,
      max_per_user: 20,
    },
    oauth: { enabled: true, dcr_enabled: true, access_ttl_s: 3600, refresh_days: 30 },
  },
  features: Object.fromEntries(BETA_FEATURE_IDS.map((f) => [f, true])) as Record<BetaFeature, boolean>,
  skins: { user_custom: true, user_max: 10 },
  /** Interface language of the instance and whether languages in progress are offered. */
  i18n: { default_language: DEFAULT_INSTANCE_LANGUAGE, preview: false },
  vision: { endpoint_url: "", format: "omniparser", prompt: "", model: "", passes: 2 },
  voice: {
    enabled: false,
    stt: {
      endpoint_url: "",
      format: "whisper.cpp",
      model: "",
      language: "",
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
  },
  image: {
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
    sizes: [] as string[],
    edit_mode: "init",
    keep_per_user: 50,
    tool_max_calls: 4,
    enhance_enabled: true,
  },
  video: {
    enabled: false,
    url: "",
    verify: true,
    ca_pem: "",
    timeout_sec: 3600,
    max_side: 1280,
    max_seconds: 5,
  },
  desktop: { targets: [] as DesktopTargetConfig[], screenshot_format: "png", screenshot_quality: 85 },
};
/** The local engine, completed only when config.json has one. */
export const ENGINE_DEFAULTS = {
  engine: "llamacpp",
  url: "",
  model: "local-model",
  retries: 3,
  retry_backoff_sec: 0.6,
  timeout_sec: 600,
  n_ctx: 4096,
};
/** Sections shown as config.json writes them, even incomplete, and their keys that are never left empty. */
const TAKEN_AS_IS: Partial<Record<string, readonly string[]>> = {
  welcome: ["width", "height"],
  password_policy: [],
  login_page: [],
  app_info: ["engine"],
};

export type ConfigAdmin = typeof FORM_DEFAULTS & {
  welcome: { scene: ReturnType<typeof welcomeScene> };
  security: { https?: { enabled?: boolean } };
  /** `api_key`: `********` when a key is saved (never the value), empty otherwise. */
  llama?: typeof ENGINE_DEFAULTS & { ip: string; port: number; api_key?: string };
};

/** Object section `parent[key]`, created if needed. */
const section = (parent: Tree, key: string): Tree =>
  isObject(parent[key]) ? parent[key] : (parent[key] = {} as Tree);

/** Fills the missing (`undefined`) keys, section by section. */
function fillMissing(target: Tree, defaults: Tree): void {
  for (const [k, v] of Object.entries(defaults)) {
    const neverEmpty = target[k] ? TAKEN_AS_IS[k] : undefined;
    if (neverEmpty) for (const key of neverEmpty) section(target, k)[key] ||= asObject(v)[key];
    else if (isObject(v)) fillMissing(section(target, k), v);
    else if (target[k] === undefined) target[k] = structuredClone(v);
  }
}

export function welcomeScene(sc: Tree) {
  const active = (Array.isArray(sc["mascottes_actives"]) ? sc["mascottes_actives"] : []).filter(
    (m): m is string => typeof m === "string" && ALL_MASCOTS.includes(m),
  );
  const offered = active.length ? active : ALL_MASCOTS;
  const first = asString(sc["mascotte_defaut"]);
  return {
    mascottes_on: sc["mascottes_on"] !== false,
    motif: asString(sc["motif"]) || "or",
    word_scale: Number(sc["word_scale"]) || 1,
    mascot_scale: Number(sc["mascot_scale"]) || 0.78,
    mascottes_actives: offered,
    // The one offered first is among those offered.
    mascotte_defaut: offered.includes(first) ? first : (offered[0] ?? "olivia"),
  };
}

/** config.json as the form edits it. */
function completeConfig(c: Tree): ConfigAdmin {
  if (!isObject(c["welcome"])) c["welcome"] = undefined;
  fillMissing(c, FORM_DEFAULTS);
  if (c["llama"]) fillMissing(section(c, "llama"), ENGINE_DEFAULTS);
  const form = c as ConfigAdmin;
  const { llama } = form;
  // Host and port only serve without an address: the console edits the address alone.
  if (llama?.ip) llama.url ||= `http://${llama.ip}:${llama.port}`;
  const { welcome, app_info, desktop } = form;
  if (typeof welcome.icon === "string" && welcome.icon.includes(" "))
    welcome.icon = welcome.icon.split(" ")[0] || "ph-sparkle";
  welcome.scene = welcomeScene(asObject(welcome.scene));
  const maintenance = section(c, "maintenance");
  for (const [k, v] of Object.entries(FORM_DEFAULTS.maintenance)) maintenance[k] ??= v;
  Object.assign(form.login_page, chosenLoginColors(form.login_page));
  if (app_info.description === undefined) app_info.description = "";
  // One machine written alone is a list of one, as the server reads it.
  if (!Array.isArray(desktop.targets)) desktop.targets = isObject(desktop.targets) ? [desktop.targets] : [];
  return form;
}

export function createConfig(b: BaseAdmin) {
  const { vue, ctx, e, links, http } = b;
  const { computed, ref, watch } = vue;
  const configForm = e.configForm;

  let reading: Promise<void> | null = null;
  let loadedAt = 0;
  let lastContent: string | null = null;
  /** Saves gone through, which make an answer asked before them too old. */
  let writes = 0;
  /** The disk changed under the form: the next entry re-reads and replaces, even for a file back to identical. */
  const rereadConfig = (): void => {
    writes += 1;
    loadedAt = 0;
    lastContent = null;
  };
  const formChanged = (): boolean =>
    !!configForm.value &&
    e.adminPristine.value.config !== null &&
    JSON.stringify(configForm.value) !== e.adminPristine.value.config;

  /** Re-reads config.json if not loaded, older than 30 s or just saved; never over an edit in progress. */
  function loadAdminConfig(): Promise<void> {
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
      const before = writes;
      const r = await http.get(URL_FILE, schemaReponseFichierConfig);
      // Asked before a save: it may tell what was there before it.
      if (before !== writes) return;
      if (r.type !== "ok") {
        loadFailed(
          "loadAdminConfig",
          r.type === "network" ? t("admin:fields.network_error") : t("admin:general.config.unavailable"),
          () => loadAdminConfig(),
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
        loadFailed("loadAdminConfig", t("admin:general.config.unreadable"), () => loadAdminConfig());
        return;
      }
      // Copy of what is on disk, before any default is filled: this is the PATCH "from" value.
      e.configRaw = parsed;
      // Separate copy: editing the form must never change the "from" values.
      configForm.value = completeConfig(structuredClone(parsed));
      // "Clean" reference after filling defaults: any later divergence is a change.
      links.markAdminStoreClean("config");
    } catch {
      loadFailed("loadAdminConfig", t("admin:fields.network_error"), () => loadAdminConfig());
    }
  }

  /** The file as the server shows it, its secrets masked. */
  async function downloadConfig(): Promise<void> {
    const r = await http.get(URL_FILE, schemaReponseFichierConfig);
    if (r.type === "ok")
      downloadBlob(new Blob([r.value.content], { type: "application/json" }), "config.json");
    else reportReadFailure(ctx, r, t("admin:general.config.unavailable"));
  }

  const patchRaw = (path: string, value: unknown): void => writePath(e.configRaw, path, value);

  /** Field-by-field write: only changed fields are sent, each with its original value; 409 offers resume or overwrite. */
  async function saveConfigStore(force = false): Promise<Saved> {
    const saved = e.adminPristine.value.config;
    if (!configForm.value || saved === null) return { refusal: t("admin:general.config.unreadable") };
    const held = JSON.stringify(configForm.value);
    const changes = diffLeaves(JSON.parse(saved), configForm.value).map(({ path, after, removed }) => {
      const kept = readPath(e.configRaw, path);
      return {
        path,
        ...(removed ? { delete: true } : { to: after }),
        ...(kept.found ? { from: kept.value } : { from_absent: true }),
      };
    });
    if (!changes.length) return { held };
    const r = await http.patch("/api/admin/config", force ? { changes, force } : { changes });
    if (r.type === "ok") {
      for (const c of changes) patchRaw(c.path, "to" in c ? c.to : undefined);
      rereadConfig();
      void ctx.loadPublicConfig();
      void links.loadRestartStatus();
      return { held };
    }
    const conflict = r.type === "conflict" ? schemaConflitConfig.safeParse(r.error.raw) : null;
    if (!conflict?.success || !conflict.data.conflicts.length) return { refusal: saveRefusal(r) };
    const names = conflict.data.conflicts.map((c) => settingName("config", c.path)).join(", ");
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
    if (choice !== "reload") return { refusal: null };
    // The server's value for the fields in conflict; what remains to send no longer holds them.
    const clean: unknown = JSON.parse(saved);
    const defaults = completeConfig({});
    for (const c of conflict.data.conflicts) {
      const shown = c.absent ? readPath(defaults, c.path).value : c.current;
      writePath(configForm.value, c.path, shown);
      writePath(clean, c.path, shown);
      patchRaw(c.path, c.absent ? undefined : c.current);
    }
    e.adminPristine.value.config = JSON.stringify(clean);
    rereadConfig();
    return saveConfigStore();
  }

  // ── Controllable machines ──────────────────────────────────────────────────
  const targets = (): DesktopTargetConfig[] => configForm.value?.desktop.targets ?? [];
  function addDesktopTarget(): void {
    targets().push({
      name: "",
      os: "win",
      agent_url: "",
      agent_token: "",
      default: !targets().length,
      // Theirs too when everyone drives all the machines, those added later included.
      access: covers(e.rights.value.everyone.machines, EVERY) ? "all" : "list",
      allowed_users: [],
    });
  }
  function removeDesktopTarget(i: number): void {
    const [removed] = targets().splice(i, 1);
    const next = targets()[0];
    if (removed?.default && next) next.default = true;
  }
  function setDefaultTarget(i: number): void {
    targets().forEach((target, j) => {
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

  // ── Home screen mascots ───────────────────────────────────────
  const ADMIN_MASCOTS: Ref<AdminMascot[]> = ref([...SHIPPED_MASCOTS]);
  void (async () => {
    const r = await http.get(BASE_MASCOT + "mascottes.json", objectSchema);
    const l = r.type === "ok" ? asObjectArray(r.value["mascottes"]).filter((m) => m["id"]) : [];
    if (l.length)
      ADMIN_MASCOTS.value = l.map((m) => ({
        id: asString(m["id"]),
        label: asString(m["label"]),
        preview: m["apercu"] !== false,
      }));
  })();

  // Still true while they are being chosen.
  watch(
    () => configForm.value?.welcome.scene.mascottes_actives,
    (offered) => {
      const scene = configForm.value?.welcome.scene;
      if (scene && offered?.[0] && !offered.includes(scene.mascotte_defaut))
        scene.mascotte_defaut = offered[0];
    },
  );
  const MASCOT_PREVIEWS = computed(() => ADMIN_MASCOTS.value.filter((m) => m.preview !== false));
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
    loadAdminConfig,
    downloadConfig,
    saveConfigStore,
    rereadConfig,
    addDesktopTarget,
    removeDesktopTarget,
    setDefaultTarget,
    downloadAgentBundle,
    installShCmd,
    installPs1Cmd,
    homePreview,
    customPreview,
    MASCOT_PREVIEWS,
    ADMIN_MASCOTS,
  };
}

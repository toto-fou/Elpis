// SPDX-License-Identifier: MIT
/** apps/core/src/settings/document.ts — settings document of an account: augmented read (defaults, mascots, skin, sandbox, images, MCP without secrets) and filtered write (accounts/routes_settings.py). */
import {
  getUserSettings,
  getUsernameById,
  ligneUtilisateur,
  mergeUserSettings,
  parseStoredSettings,
  readUserSettingsDocument,
} from "@elpis/auth";
import { estDict, HttpError, realpathLenient, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { PREFIXE_PERSO } from "@elpis/contracts";
import type { UserSettings } from "@elpis/contracts";
import { config, configFile, safeSandboxName } from "@elpis/config";
import type { Base } from "@elpis/db";
import {
  appliquerSecretsPerso,
  drapeauSecret,
  entryKey,
  ID_PREFIX,
  invaliderMcp,
  mergePersonalMcp,
  personalPublic,
  personalToConfig,
  prechaufferGardeUrl,
  objectKey,
  readStoredServer,
  readStoredServers,
  receivedEntryProblem,
  repriseHeritee,
  secretsPerso,
  sharedId,
  splitStoredServers,
  storedItems,
  unreadablePlaceholder,
  UrlNotAllowed,
  StdioRefused,
} from "@elpis/mcp";
import type { ActeurMcp, McpConfig, EtatSecrets, FusionPerso, StoredServer } from "@elpis/mcp";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import { resolveSkinCompte } from "../appearance/comptes-perso";
import {
  aliasDe,
  defaultSkin,
  mascotIds,
  mascotsCatalogue,
  paletteAdmise,
  paletteDuCompte,
  skinEnforced,
} from "../appearance/skins";
import { clampMaxRounds, clampThresholdPct, clampThresholdTokens } from "../context/porte-compaction";
import { cleanPrefs, enabledIn, readyFor } from "../images/acces";
import { getImageConfig } from "../images/config";
import type { Journal } from "../journal";
import type { ModeApp } from "../mode";
import { sanitizeStoredOverride } from "../llm/parametres";
import { CustomAgentsError, validateCustomAgents } from "../tools/builtin/task/roster";
import { refusMcpEnHttp } from "../secrets/mcp";
import { betaState } from "../accounts/beta";

/** The only keys the admin process accepts to write ("Account and appearance" menu of the console). */
export const ADMIN_PORT_SETTINGS: ReadonlySet<string> = new Set([
  "skin",
  "dark_mode",
  "dark_mode_auto",
  "ui_lang",
]);

const MUTABLES_MCP = new Set([
  "visible",
  "auth_enc",
  "key_scheme",
  "has_auth",
  "auth_secret",
  "authorization",
  "basic_auth",
  "headers",
  "headers_enc",
  "env",
  "env_enc",
  "extra_scheme",
  "secret_id",
  "secret_error",
]);
const REFUS_MODIFICATION = "Only administrators can change an MCP server.";
/** Former keys of the assistant's appearance (Phosphor icon, uploaded image): no longer written or read. */
const AVATAR_ASSISTANT = ["assistant_icon", "assistant_avatar"] as const;

/** Document defaults, in the order of `api_get_settings`; the skin is the instance default of the moment. */
function defauts(mascotte: string): [string, unknown][] {
  const d = parseStoredSettings({}).settings;
  return [
    ["mcp_servers", d.mcp_servers],
    ["shared_mcp_visible", d.shared_mcp_visible],
    ["active_mcp_url", ""],
    ["system_prompt", d.system_prompt],
    ["assistant_name", "Elpis"],
    ["editor_dark_mode", true],
    ["dark_mode", false],
    ["dark_mode_auto", false],
    ["skin", defaultSkin()],
    ["welcome_mascot", mascotte],
    ["welcome_mascot_anime", true],
    ["auto_open_editor_on_write", true],
    ["editor_font_size", 14],
    ["editor_font_family", "JetBrains Mono"],
    ["editor_tab_size", 4],
    ["editor_insert_spaces", true],
    ["editor_word_wrap", "off"],
    ["editor_minimap", false],
    ["editor_line_numbers", true],
    ["editor_edit_highlight", true],
    ["editor_auto_save", "off"],
    ["editor_persist_tabs", true],
    ["editor_follow_active", false],
    ["memory_enabled", d.memory_enabled],
    ["hide_thinking", false],
    ["agents_enabled", d.agents_enabled],
    ["custom_agents", d.custom_agents],
    ["live_shell_enabled", d.live_shell_enabled],
    ["compression_enabled", d.compression_enabled],
    ["compression_threshold_pct", d.compression_threshold_pct],
    ["compression_threshold_tokens", d.compression_threshold_tokens],
    ["compression_max_rounds", d.compression_max_rounds],
    ["enable_mcp", d.enable_mcp],
    ["voice_input_enabled", d.voice_input_enabled],
    ["voice_reply_enabled", d.voice_reply_enabled],
    ["voice_reply_tools_enabled", false],
    ["image_enabled", d.image_enabled],
    ["image_tool_enabled", d.image_tool_enabled],
  ];
}

/** `_reglage_mascottes`: (on, active mascots, default) set by the administrator in `welcome.scene` of config.json; an empty list means all of them; `mascottes_on` false switches everything off. */
export function reglageMascottes(): [boolean, string[], string] {
  const scene = configFile().welcome.scene;
  if (!scene.mascottes_on) return [false, [], ""];
  const toutes = mascotIds();
  let actives = scene.mascottes_actives.filter((m) => toutes.includes(m));
  if (actives.length === 0) actives = [...toutes];
  const d = scene.mascotte_defaut;
  const defaut = d !== null && actives.includes(d) ? d : d === "" ? "" : (actives[0] as string);
  return [true, actives, defaut];
}

/** Assistant name: that of the application, set in the console (`app_info.name`); empty or absent: Elpis. */
function nomAssistant(): string {
  return configFile().app_info.name.trim() || "Elpis";
}

/** `str(SANDBOX_DIR / name).resolve()` of the account's real folder (`safe_sandbox_name`); "Error path" if resolution fails. */
function cheminSandbox(username: string): string {
  try {
    return realpathLenient(path.posix.join(config.SANDBOX_DIR, safeSandboxName(username)));
  } catch (e) {
    warnThrottled("[accounts] sandbox path not resolvable", e);
    return "Error path";
  }
}

function selecteurDeModele(): boolean {
  return configFile().app.enable_model_selector;
}

/** `GET /api/settings`: saved settings completed with defaults and server-computed values. */
export async function lireReglages(base: Base, uid: number, journal: Journal, mode: ModeApp): Promise<Dict> {
  const { document: saved, settings } = await readUserSettingsDocument(base, uid, (m) => journal.error(m));
  // Deliberate: the assistant avatar is the application logo; older choices are ignored.
  for (const k of AVATAR_ASSISTANT) delete saved[k];
  const liste = defauts("olivia");
  const [allumees, actives, defautAdmin] = reglageMascottes();
  for (const [k, v] of liste)
    if (!Object.hasOwn(saved, k)) saved[k] = k === "welcome_mascot" ? defautAdmin : v;
  // Deliberate: the assistant name is set in the console; an older account choice is ignored.
  saved["assistant_name"] = nomAssistant();
  const mascotte = saved["welcome_mascot"];
  if (typeof mascotte !== "string" || (mascotte !== "" && !actives.includes(mascotte)))
    saved["welcome_mascot"] = defautAdmin;
  saved["mascottes_actives"] = actives;
  saved["mascottes_catalogue"] = mascotsCatalogue();
  // Under an enforced skin, every account reads as one that chose nothing.
  const enforced = skinEnforced();
  const skinStocke = enforced ? null : (saved["skin"] ?? null);
  const skin = resolveSkinCompte(uid, skinStocke, mode);
  saved["skin"] = skin;
  saved["skin_palette"] = paletteDuCompte(
    skin,
    enforced ? null : (saved["skin_palette"] ?? null),
    skinStocke,
  );
  saved["mascottes_on"] = allumees;
  saved["sandbox_path_display"] = cheminSandbox((await getUsernameById(base, uid)) || "guest");
  saved["enable_model_selector"] = selecteurDeModele();
  saved["beta"] = betaState(saved["beta_features"], uid);
  const cfg = getImageConfig();
  const pret = await readyFor(base, uid, cfg);
  saved["image_ready"] = pret;
  saved["image_available"] = pret && enabledIn(settings);
  saved["image_prefs"] = cleanPrefs(saved["image_prefs"] ?? null, cfg);
  const serveurs = saved["mcp_servers"];
  if (serveurs !== undefined && serveurs !== null) {
    const vues: Dict[] = [];
    let ordinal = 0;
    for (const item of storedItems(serveurs))
      vues.push(
        "entry" in item
          ? personalPublic(item.entry, await secretsPerso(base, uid, item.entry))
          : unreadablePlaceholder(item.unreadable, ordinal++),
      );
    saved["mcp_servers"] = vues;
  }
  return saved;
}

/** Saved secret that cannot be used (unreadable, removed from the vault, left outside it): its owner can enter it again, even without the right to edit the server. */
function aRessaisir(ancien: StoredServer, etat: EtatSecrets | undefined): boolean {
  return (etat?.erreur ?? null) !== null || drapeauSecret(ancien.raw) !== null;
}

/** A field counts as given unless absent, `null` or empty text. */
const given = (v: unknown): boolean => v !== undefined && v !== null && v !== "";

/** NEW secret in the entry: `auth_secret`, or a header or variable value. */
function porteUneValeur(s: Dict): boolean {
  if (given(s["auth_secret"])) return true;
  for (const k of ["headers", "env"]) {
    const pairs = s[k];
    if (Array.isArray(pairs) && pairs.some((p) => estDict(p) && given(p["value"]))) return true;
  }
  return false;
}

/** Entries of the merge by identifier (non-empty text or a non-zero number); an entry without one is left out. */
function parIdentifiant(liste: readonly Dict[]): Map<string, Dict> {
  const out = new Map<string, Dict>();
  for (const s of liste) {
    const id = s["id"];
    if (typeof id === "string" && id !== "") out.set(`s:${id}`, s);
    else if (typeof id === "number" && id !== 0) out.set(`n:${id}`, s);
  }
  return out;
}

/** Stored entries normalised to the shape the merge gives their returned view (type, auth mode and user, implicit mode of a legacy `authorization` or `basic_auth`, legacy keys dropped): a non-admin comparison is between normalised shapes, never against a pre-field entry. */
async function anciennesNormalisees(
  anciens: readonly StoredServer[],
  secrets: ReadonlyMap<string, EtatSecrets>,
): Promise<Dict[]> {
  const sansPaires = anciens.map((e) => {
    const sans = Object.fromEntries(Object.entries(e.raw).filter(([k]) => k !== "headers" && k !== "env"));
    const mode = repriseHeritee(e.raw)?.mode;
    return mode ? { ...sans, ...mode } : sans;
  });
  try {
    return (await mergePersonalMcp(anciens, sansPaires, { confiance: true, secrets })).map((f) => f.entree);
  } catch (e) {
    warnThrottled("[accounts] saved MCP entries not normalized", e);
    return anciens.map((x) => ({ ...x.raw }));
  }
}

/** Secrets of the saved entries, read from the vault, by id. */
async function secretsDesEntrees(
  base: Base,
  uid: number,
  liste: readonly StoredServer[],
): Promise<Map<string, EtatSecrets>> {
  const out = new Map<string, EtatSecrets>();
  for (const e of liste) {
    const key = entryKey(e);
    if (key !== null) out.set(key, await secretsPerso(base, uid, e));
  }
  return out;
}

/** Trusted configurations (secrets included) for the targeted pool invalidation; an entry that does not read gives `{}`. */
async function configsPerso(
  liste: readonly (StoredServer | null)[],
  valeur: (e: StoredServer, i: number) => EtatSecrets["valeur"] | null,
): Promise<McpConfig[]> {
  const out: McpConfig[] = [];
  for (const [i, e] of liste.entries())
    out.push(e === null ? {} : await personalToConfig(e, { confiance: true, secrets: valeur(e, i) }));
  return out;
}

/** `mcp_servers` block ready to write: merge done, rights checked; secrets remain to be written to the vault. */
interface PlanMcp {
  anciens: StoredServer[];
  /** Stored entries that do not read (as stored): kept by a received placeholder, otherwise removed like any server. */
  unreadable: Dict[];
  fusion: FusionPerso[];
  secrets: Map<string, EtatSecrets>;
}

/** `mcp_servers` block of the PUT, within its transaction: shared ids renamed, duplicate ids refused (400), non-admin rights (re-entering an unusable secret allowed), "empty = unchanged" merge on secrets read from the vault; writing left to `appliquerMcp`. */
async function serveursMcp(
  base: Base,
  uid: number,
  recus: Dict[],
  current: Dict,
  journal: Journal,
): Promise<PlanMcp> {
  recus.forEach((s, i) => {
    const id = s["id"];
    if (s["unreadable"] !== true && typeof id === "string" && id.startsWith(ID_PREFIX)) {
      s["id"] = `server_local_${i}_${id.replaceAll(":", "_")}`;
      journal.warn(`[settings] personal MCP server id in the shared space, renamed to ${s["id"]}`);
    }
  });
  const { entries: anciens, unreadable } = splitStoredServers(current["mcp_servers"]);
  const storedKeys = new Set(anciens.map((e) => entryKey(e)));
  const unreadableKeys = new Set<string>();
  for (const u of unreadable) {
    const key = objectKey(u);
    if (key !== null && (storedKeys.has(key) || unreadableKeys.has(key)))
      throw new HttpError(
        409,
        "Two saved MCP servers share the same id and one of them is unreadable: delete the unreadable " +
          "entry before saving.",
      );
    if (key !== null) unreadableKeys.add(key);
  }
  for (const s of recus) {
    const problem = receivedEntryProblem(s);
    if (problem !== null)
      throw new HttpError(400, `MCP server refused: the ${problem} field has an invalid shape.`);
  }
  const vus = new Set<string>();
  for (const s of recus) {
    const id = objectKey(s);
    if (id === null) continue;
    if (vus.has(id)) throw new HttpError(400, `Duplicate MCP server id: "${id.slice(0, 80)}".`);
    vus.add(id);
  }
  const moi = await ligneUtilisateur(base, uid);
  const admin = moi !== undefined && moi !== null && Number(moi.is_admin) === 1;
  const secrets = await secretsDesEntrees(base, uid, anciens);
  if (!admin) {
    const parId = new Map<string, StoredServer>();
    for (const e of anciens) {
      const key = entryKey(e);
      if (key !== null) parId.set(key, e);
    }
    for (const s of recus) {
      const id = objectKey(s);
      const ancien = id === null ? undefined : parId.get(id);
      if (ancien !== undefined && id !== null && porteUneValeur(s) && !aRessaisir(ancien, secrets.get(id)))
        throw new HttpError(403, REFUS_MODIFICATION);
    }
  }
  let fusion: FusionPerso[];
  try {
    fusion = await mergePersonalMcp(anciens, recus, { confiance: admin, secrets, unreadable });
  } catch (e) {
    if (e instanceof StdioRefused) throw new HttpError(400, e.message);
    if (e instanceof UrlNotAllowed) throw new HttpError(403, e.message);
    throw e;
  }
  if (!admin) {
    const avant = parIdentifiant(await anciennesNormalisees(anciens, secrets));
    const apres = parIdentifiant(fusion.map((f) => f.entree));
    for (const sid of avant.keys())
      if (!apres.has(sid)) throw new HttpError(403, "Only administrators can delete an MCP server.");
    if (fusion.filter((f) => f.asStored === true).length < unreadable.length)
      throw new HttpError(403, "Only administrators can delete an MCP server.");
    for (const [sid, ancien] of avant) {
      const nouveau = apres.get(sid);
      if (nouveau === undefined) continue;
      const field = (d: Dict, k: string): unknown => (Object.hasOwn(d, k) ? d[k] : null);
      for (const k of new Set([...Object.keys(ancien), ...Object.keys(nouveau)]))
        if (!MUTABLES_MCP.has(k) && !isDeepStrictEqual(field(ancien, k), field(nouveau, k)))
          throw new HttpError(403, REFUS_MODIFICATION);
    }
  }
  return { anciens, unreadable, fusion, secrets };
}

/** Secrets written to the vault (within the PUT transaction) and list to save; returns the targeted pool invalidation, to run once the write is committed. */
async function appliquerMcp(
  base: Base,
  uid: number,
  plan: PlanMcp,
  data: UserSettings,
  acteur: ActeurMcp,
): Promise<() => Promise<void>> {
  const valeurAvant = (e: StoredServer): EtatSecrets["valeur"] | null => {
    const key = entryKey(e);
    return (key === null ? undefined : plan.secrets.get(key))?.valeur ?? null;
  };
  const avant = await configsPerso(plan.anciens, valeurAvant);
  let nouvelle: Dict[];
  try {
    nouvelle = await appliquerSecretsPerso(base, uid, plan.anciens, plan.unreadable, plan.fusion, acteur);
  } catch (e) {
    throw refusMcpEnHttp(e) ?? e;
  }
  data.mcp_servers = nouvelle;
  const written = plan.fusion.flatMap((f, i) =>
    f.asStored === true ? [] : [{ f, entry: readStoredServer(nouvelle[i] ?? {}) }],
  );
  const apres = await configsPerso(
    written.map((w) => w.entry),
    (e, i) => written[i]?.f.valeur ?? valeurAvant(e),
  );
  if (isDeepStrictEqual(avant, apres)) return () => Promise.resolve();
  return () => invaliderMcp({ type: "reglages", avant, apres });
}

/** `PUT /api/settings` on the body its contract schema parsed: values brought within bounds, then an atomic merge (MCP secrets go to the vault in the same transaction). */
export async function ecrireReglages(
  base: Base,
  uid: number,
  body: Readonly<UserSettings>,
  mode: ModeApp,
  journal: Journal,
  acteur: ActeurMcp = { userId: uid, username: null },
): Promise<void> {
  const data: UserSettings = { ...body };
  if (mode === "admin") {
    const extra = Object.keys(data)
      .filter((k) => !ADMIN_PORT_SETTINGS.has(k))
      .sort();
    if (extra.length > 0)
      throw new HttpError(403, `Preference that the console cannot change: ${extra.join(", ")}`);
    if (data.skin?.startsWith(PREFIXE_PERSO))
      throw new HttpError(403, "Personal skin unavailable in the console.");
  }
  const current = await getUserSettings(base, uid, (m) => journal.error(m));
  if (data.image_prefs !== undefined) data.image_prefs = { ...cleanPrefs(data.image_prefs) };
  if (data.compression_threshold_pct !== undefined || data.compression_threshold_tokens !== undefined) {
    if (data.compression_threshold_pct !== undefined)
      data.compression_threshold_pct = clampThresholdPct(data.compression_threshold_pct);
    if (data.compression_threshold_tokens !== undefined)
      data.compression_threshold_tokens = clampThresholdTokens(data.compression_threshold_tokens);
    if ((data.compression_threshold_tokens ?? 0) !== 0) data.compression_threshold_pct = 0;
    else if ((data.compression_threshold_pct ?? 0) !== 0) data.compression_threshold_tokens = 0;
  }
  if (data.compression_max_rounds !== undefined)
    data.compression_max_rounds = clampMaxRounds(data.compression_max_rounds);
  if (data.sampling_override !== undefined)
    data.sampling_override = sanitizeStoredOverride(data.sampling_override);
  if (skinEnforced()) {
    // The account's own choice stays stored: it comes back when the skin is no longer enforced.
    delete data.skin;
    delete data.skin_palette;
  }
  const skinStocke = Object.hasOwn(current, "skin") ? current["skin"] : null;
  const skinAvant = resolveSkinCompte(uid, skinStocke, mode);
  if (data.skin !== undefined) {
    const alias = aliasDe(data.skin);
    data.skin = resolveSkinCompte(uid, data.skin, mode);
    if (alias !== null) data.skin_palette = alias.palette;
    else if (data.skin_palette === undefined && data.skin !== skinAvant) data.skin_palette = "";
  } else if (data.skin_palette !== undefined && aliasDe(skinStocke) !== null) {
    // Otherwise the stored former id, resolved on read, would bring its palette back and erase this choice.
    data.skin = skinAvant;
  }
  if (data.skin_palette !== undefined)
    data.skin_palette = paletteAdmise(data.skin ?? skinAvant, data.skin_palette);
  if (data.welcome_mascot !== undefined && !reglageMascottes()[1].includes(data.welcome_mascot))
    data.welcome_mascot = "";
  if (data.custom_agents !== undefined) {
    try {
      data.custom_agents = validateCustomAgents(data.custom_agents, current["custom_agents"]);
    } catch (e) {
      if (e instanceof CustomAgentsError) throw new HttpError(400, e.message);
      throw e;
    }
  }
  if (data.shared_mcp_visible !== undefined) {
    const vus: string[] = [];
    for (const v of data.shared_mcp_visible.slice(0, 200))
      if (typeof v === "string" && sharedId(v) !== null && !vus.includes(v)) vus.push(v);
    data.shared_mcp_visible = vus;
  }
  const recus = data.mcp_servers;
  if (recus !== undefined && Number((await ligneUtilisateur(base, uid))?.is_admin ?? 0) !== 1)
    await prechaufferGardeUrl(recus, readStoredServers(current["mcp_servers"]));
  const invalider = await base.ecriture(async () => {
    let apres: (() => Promise<void>) | null = null;
    if (recus !== undefined) {
      const actuels = await getUserSettings(base, uid, (m) => journal.error(m));
      apres = await appliquerMcp(
        base,
        uid,
        await serveursMcp(base, uid, recus, actuels, journal),
        data,
        acteur,
      );
    }
    await mergeUserSettings(base, uid, (s) => {
      Object.assign(s, data);
    });
    return apres;
  });
  await invalider?.();
}

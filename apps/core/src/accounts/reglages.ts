// SPDX-License-Identifier: MIT
/** apps/core/src/accounts/reglages.ts — document de réglages d'un compte : lecture augmentée (défauts, mascottes, skin, sandbox, images, MCP sans secret) et écriture filtrée (accounts/routes_settings.py). */
import {
  getUserSettings,
  getUsernameById,
  ligneUtilisateur,
  mergeUserSettings,
  parseStoredSettings,
  readUserSettingsDocument,
} from "@elpis/auth";
import {
  clesOrdonnees,
  comparePointsDeCode,
  ErreurPython,
  estDict,
  getOu,
  HttpError,
  iterExige,
  nomTypePy,
  ouPy,
  poserCle,
  pyJsonDumps,
  strPy,
  veritePy,
  warnThrottled,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { PREFIXE_PERSO, SETTING_CHOICES, USER_SETTING_KEYS } from "@elpis/contracts";
import type { BooleanSettingKey } from "@elpis/contracts";
import { config, configFile, pyJoin, realpathPy, safeSandboxName } from "@elpis/config";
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
import type { ActeurMcp, ConfigMcp, EtatSecrets, FusionPerso, StoredServer } from "@elpis/mcp";
import { isDeepStrictEqual } from "node:util";

import { resolveSkinCompte } from "../appearance/comptes-perso";
import {
  aliasDe,
  defaultSkin,
  mascotIds,
  mascotsCatalogue,
  paletteAdmise,
  paletteDuCompte,
} from "../appearance/skins";
import { clampMaxRounds, clampThresholdPct, clampThresholdTokens } from "../context/porte-compaction";
import { cleanPrefs, enabledIn, readyFor } from "../images/acces";
import { getImageConfig } from "../images/config";
import type { Journal } from "../journal";
import type { ModeApp } from "../mode";
import { sanitizeStoredOverride } from "../llm/parametres";
import { CustomAgentsError } from "../erreur-bilingue";
import { validateCustomAgents } from "../tools/builtin/task/roster";
import { refusMcpEnHttp } from "../secrets/mcp";

/** Keys a user may write: the contract allowlist. */
export const USER_SETTINGS_ALLOWED: ReadonlySet<string> = USER_SETTING_KEYS;

/** Seules clés que le processus admin accepte en écriture (menu « Compte et apparence » de la console). */
export const ADMIN_PORT_SETTINGS: ReadonlySet<string> = new Set(["skin", "dark_mode", "dark_mode_auto"]);

const SANDBOX_PROTECTED = ["sandbox_mode", "network_profile_id"] as const;
/** Préférences d'affichage (chat, éditeur, animations) à valeurs fermées : une valeur inconnue n'est pas enregistrée. */
export const CHOIX_AFFICHAGE: Readonly<Record<string, readonly string[]>> = SETTING_CHOICES;
/** Cases coercées en booléen strict au PUT. */
const BOOLEENS: readonly BooleanSettingKey[] = [
  "agents_enabled",
  "dark_mode_auto",
  "live_shell_enabled",
  "image_enabled",
  "image_tool_enabled",
  "routine_tool_enabled",
  "voice_input_enabled",
  "voice_reply_enabled",
  "voice_reply_tools_enabled",
  "compression_enabled",
  "welcome_mascot_on",
  "welcome_mascot_anime",
  "jobs_wake",
  "web_step_screenshots",
];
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
const REFUS_MODIFICATION = "Modification de serveur MCP réservée aux administrateurs.";
/** Anciennes clés de l'apparence de l'assistant (icône Phosphor, image chargée) : plus écrites ni relues. */
const AVATAR_ASSISTANT = ["assistant_icon", "assistant_avatar"] as const;

/** Défauts du document, dans l'ordre de `api_get_settings` ; le skin est le défaut d'instance du moment. */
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

/** Nom de l'assistant : celui de l'application, réglé dans la console (`app_info.name`) ; vide ou absent : Elpis. */
function nomAssistant(): string {
  return configFile().app_info.name.trim() || "Elpis";
}

/** `str(SANDBOX_DIR / nom).resolve()` du dossier réel du compte (`safe_sandbox_name`) ; « Error path » si la résolution échoue. */
function cheminSandbox(username: string): string {
  try {
    return realpathPy(pyJoin(config.SANDBOX_DIR, safeSandboxName(username)));
  } catch (e) {
    warnThrottled("[accounts] sandbox path not resolvable", e);
    return "Error path";
  }
}

function selecteurDeModele(): boolean {
  return configFile().app.enable_model_selector;
}

/** `GET /api/settings` : réglages enregistrés complétés des défauts et des valeurs calculées côté serveur. */
export async function lireReglages(base: Base, uid: number, journal: Journal, mode: ModeApp): Promise<Dict> {
  const { document: saved, settings } = await readUserSettingsDocument(base, uid, (m) => journal.error(m));
  // Écart voulu au Python : l'avatar de l'assistant est le logo de l'application ; les anciens choix sont ignorés.
  for (const k of AVATAR_ASSISTANT) delete saved[k];
  const liste = defauts("boite_or");
  const [allumees, actives, defautAdmin] = reglageMascottes();
  for (const [k, v] of liste)
    if (!Object.hasOwn(saved, k)) saved[k] = k === "welcome_mascot" ? defautAdmin : v;
  // Écart voulu au Python : le nom de l'assistant se règle dans la console ; un ancien choix du compte est ignoré.
  saved["assistant_name"] = nomAssistant();
  const mascotte = saved["welcome_mascot"];
  if (typeof mascotte !== "string" || (mascotte !== "" && !actives.includes(mascotte)))
    saved["welcome_mascot"] = defautAdmin;
  saved["mascottes_actives"] = actives;
  saved["mascottes_catalogue"] = mascotsCatalogue();
  const skinStocke = saved["skin"] ?? null;
  const skin = resolveSkinCompte(uid, skinStocke, mode);
  saved["skin"] = skin;
  saved["skin_palette"] = paletteDuCompte(skin, saved["skin_palette"] ?? null, skinStocke);
  saved["mascottes_on"] = allumees;
  saved["sandbox_path_display"] = cheminSandbox((await getUsernameById(base, uid)) || "guest");
  saved["enable_model_selector"] = selecteurDeModele();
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

/** `(v or [])[:200]` : liste ou texte ; autre chose n'est pas indexable (TypeError). */
function deuxCentsPremiers(v: unknown): unknown[] {
  if (Array.isArray(v)) return v.slice(0, 200);
  if (typeof v === "string") return Array.from(v).slice(0, 200);
  throw new ErreurPython("TypeError", `'${nomTypePy(v)}' object is not subscriptable`);
}

/** Secret enregistré inutilisable (illisible, retiré du coffre, resté hors du coffre) : son propriétaire peut le ressaisir, même sans droit de modifier le serveur. */
function aRessaisir(ancien: StoredServer, etat: EtatSecrets | undefined): boolean {
  return (etat?.erreur ?? null) !== null || drapeauSecret(ancien.raw) !== null;
}

/** Secret NEUF dans l'entrée : `auth_secret`, ou une valeur d'en-tête ou de variable. */
function porteUneValeur(s: Dict): boolean {
  if (strPy(ouPy(getOu(s, "auth_secret", null), ""))) return true;
  for (const k of ["headers", "env"])
    for (const p of iterExige(ouPy(getOu(s, k, null), [])))
      if (estDict(p) && strPy(ouPy(getOu(p, "value", null), ""))) return true;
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

/** Entrées enregistrées ramenées à la forme que la fusion donne à leur vue renvoyée telle quelle (type, mode et utilisateur d'authentification, mode implicite d'un ancien `authorization` ou `basic_auth` compris, clés anciennes retirées) : la comparaison d'un non-admin se fait entre formes normalisées, jamais contre une entrée d'avant ces champs (le Python répond 403 à chaque PUT). */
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
    warnThrottled("[accounts] saved MCP entries not normalised", e);
    return anciens.map((x) => ({ ...x.raw }));
  }
}

/** Secrets des entrées enregistrées, lus au coffre, par id. */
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
): Promise<ConfigMcp[]> {
  const out: ConfigMcp[] = [];
  for (const [i, e] of liste.entries())
    out.push(e === null ? {} : await personalToConfig(e, { confiance: true, secrets: valeur(e, i) }));
  return out;
}

/** Bloc `mcp_servers` prêt à écrire : fusion faite, droits vérifiés ; les secrets restent à écrire au coffre. */
interface PlanMcp {
  anciens: StoredServer[];
  /** Stored entries that do not read (as stored): kept by a received placeholder, otherwise removed like any server. */
  unreadable: Dict[];
  fusion: FusionPerso[];
  secrets: Map<string, EtatSecrets>;
}

/** Bloc `mcp_servers` du PUT, dans sa transaction : ids partagés renommés, ids en double refusés (400), droits d'un non-admin (ressaisie d'un secret inutilisable permise), fusion « vide = inchangé » sur les secrets lus au coffre ; écriture laissée à `appliquerMcp`. */
async function serveursMcp(
  base: Base,
  uid: number,
  data: Dict,
  current: Dict,
  journal: Journal,
): Promise<PlanMcp> {
  iterExige(ouPy(getOu(data, "mcp_servers", null), [])).forEach((s, i) => {
    if (
      estDict(s) &&
      s["unreadable"] !== true &&
      strPy(ouPy(getOu(s, "id", null), "")).startsWith(ID_PREFIX)
    ) {
      poserCle(s, "id", `server_local_${i}_${strPy(s["id"]).replaceAll(":", "_")}`);
      journal.warn(`[settings] id de serveur MCP perso dans l'espace partagé — renommé en ${strPy(s["id"])}`);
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
        "Deux serveurs MCP enregistrés portent le même identifiant, l'un d'eux est illisible : supprimez l'entrée illisible avant d'enregistrer.",
      );
    if (key !== null) unreadableKeys.add(key);
  }
  const recus = ouPy(getOu(data, "mcp_servers", []), []);
  for (const s of iterExige(recus)) {
    if (!estDict(s)) continue;
    const problem = receivedEntryProblem(s);
    if (problem !== null)
      throw new HttpError(400, `Serveur MCP refusé : le champ « ${problem} » n'a pas une forme acceptée.`);
  }
  const vus = new Set<string>();
  for (const s of iterExige(recus)) {
    if (!estDict(s) || !veritePy(getOu(s, "id", null))) continue;
    const id = strPy(s["id"]);
    if (vus.has(id))
      throw new HttpError(400, `Identifiant de serveur MCP en double : « ${id.slice(0, 80)} ».`);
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
    for (const s of iterExige(recus)) {
      const id = estDict(s) ? strPy(getOu(s, "id", null)) : "";
      const ancien = parId.get(id);
      if (ancien !== undefined && estDict(s) && porteUneValeur(s) && !aRessaisir(ancien, secrets.get(id)))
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
      if (!apres.has(sid))
        throw new HttpError(403, "Suppression de serveur MCP réservée aux administrateurs.");
    if (fusion.filter((f) => f.asStored === true).length < unreadable.length)
      throw new HttpError(403, "Suppression de serveur MCP réservée aux administrateurs.");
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

/** Secrets écrits au coffre (dans la transaction du PUT) et liste à enregistrer ; rend l'invalidation ciblée du pool, à lancer une fois l'écriture validée. */
async function appliquerMcp(
  base: Base,
  uid: number,
  plan: PlanMcp,
  data: Dict,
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
  poserCle(data, "mcp_servers", nouvelle);
  const written = plan.fusion.flatMap((f, i) =>
    f.asStored === true ? [] : [{ f, entry: readStoredServer(nouvelle[i] ?? {}) }],
  );
  const apres = await configsPerso(
    written.map((w) => w.entry),
    (e, i) => written[i]?.f.valeur ?? valeurAvant(e),
  );
  if (pyJsonDumps(avant, { sortKeys: true }) === pyJsonDumps(apres, { sortKeys: true }))
    return () => Promise.resolve();
  return () => invaliderMcp({ type: "reglages", avant, apres });
}

/** `PUT /api/settings` : clés autorisées seulement, valeurs coercées ou ramenées au jeu fermé, puis fusion atomique (secrets MCP au coffre dans la même transaction). */
export async function ecrireReglages(
  base: Base,
  uid: number,
  brut: unknown,
  mode: ModeApp,
  journal: Journal,
  acteur: ActeurMcp = { userId: uid, username: null },
): Promise<void> {
  if (!estDict(brut)) throw new HttpError(400, "Le payload doit être un objet JSON.");
  const data: Dict = {};
  for (const k of clesOrdonnees(brut)) if (USER_SETTINGS_ALLOWED.has(k)) poserCle(data, k, brut[k]);
  if (mode === "admin") {
    const extra = Object.keys(data)
      .filter((k) => !ADMIN_PORT_SETTINGS.has(k))
      .sort(comparePointsDeCode);
    if (extra.length > 0)
      throw new HttpError(403, "Préférence non modifiable depuis la console : " + extra.join(", "));
    if (typeof data["skin"] === "string" && data["skin"].startsWith(PREFIXE_PERSO))
      throw new HttpError(403, "Habillage personnel indisponible dans la console.");
  }
  const current = await getUserSettings(base, uid, (m) => journal.error(m));
  for (const k of SANDBOX_PROTECTED) delete data[k];
  const a = (k: string): boolean => Object.hasOwn(data, k);
  for (const k of BOOLEENS) if (a(k)) poserCle(data, k, veritePy(data[k]));
  for (const [k, valeurs] of Object.entries(CHOIX_AFFICHAGE))
    if (a(k) && !(typeof data[k] === "string" && valeurs.includes(data[k]))) delete data[k];
  if (a("image_prefs")) poserCle(data, "image_prefs", cleanPrefs(data["image_prefs"]));
  if (a("compression_threshold_pct") || a("compression_threshold_tokens")) {
    if (a("compression_threshold_pct"))
      poserCle(data, "compression_threshold_pct", clampThresholdPct(data["compression_threshold_pct"]));
    if (a("compression_threshold_tokens"))
      poserCle(
        data,
        "compression_threshold_tokens",
        clampThresholdTokens(data["compression_threshold_tokens"]),
      );
    if (veritePy(getOu(data, "compression_threshold_tokens", null)))
      poserCle(data, "compression_threshold_pct", 0);
    else if (veritePy(getOu(data, "compression_threshold_pct", null)))
      poserCle(data, "compression_threshold_tokens", 0);
  }
  if (a("compression_max_rounds"))
    poserCle(data, "compression_max_rounds", clampMaxRounds(data["compression_max_rounds"]));
  if (a("sampling_override"))
    poserCle(data, "sampling_override", sanitizeStoredOverride(data["sampling_override"]));
  const skinStocke = getOu(current, "skin", null);
  const skinAvant = resolveSkinCompte(uid, skinStocke, mode);
  if (a("skin")) {
    const alias = aliasDe(data["skin"]);
    poserCle(data, "skin", resolveSkinCompte(uid, data["skin"], mode));
    if (alias !== null) poserCle(data, "skin_palette", alias.palette);
    else if (!a("skin_palette") && data["skin"] !== skinAvant) poserCle(data, "skin_palette", "");
  } else if (a("skin_palette") && aliasDe(skinStocke) !== null) {
    // Sinon l'ancien id stocké, résolu à la lecture, ramènerait sa palette et effacerait ce choix.
    poserCle(data, "skin", skinAvant);
  }
  if (a("skin_palette")) {
    poserCle(
      data,
      "skin_palette",
      paletteAdmise(strPy(a("skin") ? data["skin"] : skinAvant), data["skin_palette"]),
    );
  }
  if (a("welcome_mascot")) {
    const [, actives] = reglageMascottes();
    const v = strPy(ouPy(data["welcome_mascot"], ""));
    poserCle(data, "welcome_mascot", actives.includes(v) ? v : "");
  }
  if (a("custom_agents")) {
    try {
      poserCle(data, "custom_agents", validateCustomAgents(data["custom_agents"], current["custom_agents"]));
    } catch (e) {
      if (e instanceof CustomAgentsError) throw new HttpError(400, e.message);
      throw e;
    }
  }
  if (a("shared_mcp_visible")) {
    const vus: string[] = [];
    for (const v of deuxCentsPremiers(ouPy(data["shared_mcp_visible"], []))) {
      const s = strPy(ouPy(v, ""));
      if (sharedId(s) !== null && !vus.includes(s)) vus.push(s);
    }
    poserCle(data, "shared_mcp_visible", vus);
  }
  const avecMcp = a("mcp_servers");
  if (avecMcp && Number((await ligneUtilisateur(base, uid))?.is_admin ?? 0) !== 1)
    await prechaufferGardeUrl(data["mcp_servers"], readStoredServers(current["mcp_servers"]));
  const invalider = await base.ecriture(async () => {
    let apres: (() => Promise<void>) | null = null;
    if (avecMcp) {
      const actuels = await getUserSettings(base, uid, (m) => journal.error(m));
      apres = await appliquerMcp(
        base,
        uid,
        await serveursMcp(base, uid, data, actuels, journal),
        data,
        acteur,
      );
    }
    await mergeUserSettings(base, uid, (s) => {
      for (const k of clesOrdonnees(data)) poserCle(s, k, data[k]);
    });
    return apres;
  });
  await invalider?.();
}

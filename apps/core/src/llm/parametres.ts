// SPDX-License-Identifier: MIT
/** apps/core/src/llm/parametres.ts — sampling effectif (props du modèle < profil de tâche < surcharge validée) et capacités lues sur `/props` (raisonnement, effort, raisonnement conservé). */
import { quotePy, estDict, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { z } from "zod";

import { journal } from "../journal";
import { parseByField, parseLlamaProps } from "./engine-replies-schema";
import { LLAMA_MAX_TOOL_ITERATIONS, LLAMA_THINKING_BUDGET_TOKENS } from "./constantes";
import { effortsClaude } from "./providers/anthropic";
import { llamaGet, monotonic } from "./llama-http";
import { autoloadSuffix } from "./modeles";
import { currentEngine } from "./moteurs";
import { profilDuType } from "./profils";
import type { ProfilMoteur } from "./profils";
import { surChangementDeModele, surInvalidationGlobale } from "./registre-caches";

const log = journal("llm_params");

const BASE_SAMPLING = ["temperature", "top_p", "top_k", "min_p", "typical_p"];
const PENALTY_PARAMS = ["repeat_penalty", "repeat_last_n", "frequency_penalty", "presence_penalty"];
const MODERN_SAMPLING = [
  "dry_multiplier",
  "dry_base",
  "dry_allowed_length",
  "dry_penalty_last_n",
  "xtc_probability",
  "xtc_threshold",
  "mirostat",
  "mirostat_tau",
  "mirostat_eta",
];
const GENERATION_LIMITS = ["n_predict", "max_tokens", "seed"];

/** Seules clés admises dans une surcharge (un appelant ne peut pas écraser `model` ni `messages`). */
export const ALLOWED_SAMPLING_KEYS: ReadonlySet<string> = new Set([
  ...BASE_SAMPLING,
  ...PENALTY_PARAMS,
  ...MODERN_SAMPLING,
  ...GENERATION_LIMITS,
]);

/** Longueur de génération : jamais reprise des défauts serveur de `/props` (souvent -1 = illimité). */
export const PROPS_EXCLUDE_KEYS: ReadonlySet<string> = new Set(["n_predict", "max_tokens"]);

/** Repli prudent quand `/props` ne répond pas. */
export const HARDCODED_FALLBACK: Readonly<Dict> = Object.freeze({
  temperature: 0.7,
  top_p: 0.9,
  top_k: 40,
  min_p: 0.05,
});

/** Surcharges minimales par tâche, au-dessus des props et sous l'utilisateur. */
export const TASK_PROFILES: Readonly<Record<string, Readonly<Dict>>> = Object.freeze({
  chat: Object.freeze({}),
  tools: Object.freeze({}),
  thinking: Object.freeze({}),
  infill: Object.freeze({ n_predict: 256 }),
  debug: Object.freeze({ max_tokens: 50 }),
});

export const PROPS_CACHE_TTL_S = 300.0;
export const RAW_PROPS_SHARE_S = 10.0;

export const propsCache = new Map<string, Dict>();
const propsCacheTs = new Map<string, number>();
const rawPropsShared = new Map<string, [number, Dict]>();
const rawPropsInflight = new Map<string, Promise<Dict>>();
export const thinkingCache = new Map<string, boolean>();
const thinkingCacheTs = new Map<string, number>();
export const reasoningEffortCache = new Map<string, string[]>();
const reasoningEffortCacheTs = new Map<string, number>();
export const preserveReasoningCache = new Map<string, boolean>();
const preserveReasoningCacheTs = new Map<string, number>();
export const continueFinalCache = new Map<string, boolean>();
const continueFinalCacheTs = new Map<string, number>();

/** Une entrée sans horodatage (posée à la main) est fraîche ; les autres expirent après `PROPS_CACHE_TTL_S`. */
function cacheFrais(ts: Map<string, number>, cle: string): boolean {
  const t = ts.get(cle);
  if (t === undefined) return true;
  return monotonic() - t < PROPS_CACHE_TTL_S;
}

/** Clé de cache (serveur, modèle) : le nom seul pour l'intégré. */
function engineKey(modelId: string | null | undefined): string {
  try {
    return currentEngine().cacheKey(modelId);
  } catch (e) {
    warnThrottled("[llm] engine cache key failed, using model id", e);
    return modelId || "";
  }
}

/** Support connu de `continue_final_message` : `true`/`false` mémorisé (TTL), `null` jamais tenté. */
export function continueFinalSupport(modelId: string | null | undefined): boolean | null {
  const cle = engineKey(modelId);
  if (continueFinalCache.has(cle) && !cacheFrais(continueFinalCacheTs, cle)) {
    continueFinalCache.delete(cle);
    continueFinalCacheTs.delete(cle);
    return null;
  }
  return continueFinalCache.get(cle) ?? null;
}

export function noteContinueFinalSupport(modelId: string | null | undefined, ok: boolean): void {
  continueFinalCache.set(engineKey(modelId), Boolean(ok));
  continueFinalCacheTs.set(engineKey(modelId), monotonic());
}

const PAIRES: readonly [Map<string, unknown>, Map<string, number>][] = [
  [propsCache, propsCacheTs],
  [thinkingCache, thinkingCacheTs],
  [reasoningEffortCache, reasoningEffortCacheTs],
  [preserveReasoningCache, preserveReasoningCacheTs],
  [continueFinalCache, continueFinalCacheTs],
];

/** Tout (`undefined`/`null`), ou un modèle : sa clé brute, la clé `""` et ses entrées `<serveur>|<modèle>`. */
export function invalidateParamsCache(modelId?: string | null): void {
  if (modelId === undefined || modelId === null) {
    for (const [c, ts] of PAIRES) {
      c.clear();
      ts.clear();
    }
    rawPropsShared.clear();
    log.info("Cache global invalidé.");
    return;
  }
  for (const [c, ts] of PAIRES) {
    for (const cle of [modelId, ""]) {
      c.delete(cle);
      ts.delete(cle);
    }
    for (const cle of [...c.keys()].filter((k) => k.endsWith("|" + modelId))) {
      c.delete(cle);
      ts.delete(cle);
    }
  }
  for (const cle of [...rawPropsShared.keys()]) {
    const [k] = JSON.parse(cle) as [string, boolean];
    if (k === "" || k === modelId || k.endsWith("|" + modelId)) rawPropsShared.delete(cle);
  }
  log.info(`Cache invalidé pour model_id=${modelId}`);
}

/** Sampling values an engine reports: numbers only; any other form of a key reads as absent. */
const engineSamplingSchema = z.object(
  Object.fromEntries(
    [...ALLOWED_SAMPLING_KEYS]
      .filter((k) => !PROPS_EXCLUDE_KEYS.has(k))
      .map((k) => [
        k,
        z.preprocess((v) => (v === null ? undefined : v), z.number().refine(Number.isFinite).optional()),
      ]),
  ),
);

function samplingOf(raw: unknown): Dict {
  const parsed = parseByField("sampling parameters of /props", engineSamplingSchema, raw).value ?? {};
  return Object.fromEntries(Object.entries(parsed).filter(([, v]) => v !== undefined));
}

/** A reply that is an object with at least one field. */
function hasFields(v: unknown): boolean {
  return estDict(v) && Object.keys(v).length > 0;
}

function ownObject(d: unknown, key: string): Dict | null {
  return estDict(d) && Object.hasOwn(d, key) && estDict(d[key]) ? d[key] : null;
}

/** Sampling d'une réponse `/props` : `default_generation_settings.params` (récent) sinon à plat, au-dessus de la racine. */
export function extractSamplingFromProps(props: unknown): Dict {
  if (!estDict(props)) return {};
  const gs = ownObject(props, "default_generation_settings") ?? {};
  const imbrique = ownObject(gs, "params");
  const source = imbrique !== null && Object.keys(imbrique).length > 0 ? imbrique : gs;
  return { ...samplingOf(props), ...samplingOf(source) };
}

const LAST_N_SENTINEL_KEYS = ["repeat_last_n", "dry_penalty_last_n"];
export const INT32_MAX = 2 ** 31 - 1;

/** `*_last_n` négatif (« tout le contexte ») → INT32_MAX, seule forme acceptée par la validation stricte récente. */
export function normalizeLastNSentinels(params: Dict): Dict {
  for (const cle of LAST_N_SENTINEL_KEYS) {
    const v = params[cle];
    if (typeof v === "number" && v < 0) params[cle] = INT32_MAX;
  }
  return params;
}

const DECIMAL_TEXT = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?\s*$/;
const INTEGER_TEXT = /^\s*[+-]?\d+\s*$/;

const decimalForms = z.union([
  z.number().refine(Number.isFinite),
  z
    .string()
    .regex(DECIMAL_TEXT)
    .transform((t) => Number(t)),
]);
const integerForms = z.union([
  z
    .number()
    .refine(Number.isFinite)
    .transform((n) => Math.trunc(n) + 0),
  z
    .string()
    .regex(INTEGER_TEXT)
    .transform((t) => Number(t)),
]);

const decimalIn = (min: number, max: number) => decimalForms.pipe(z.number().min(min).max(max));
const integerIn = (min: number, max: number) => integerForms.pipe(z.number().min(min).max(max));

/** What a sampling override may hold, per key: a number or its plain text, inside the bounds; anything else is ignored. */
const OVERRIDE_FORMS: Readonly<Record<string, z.ZodType<number>>> = {
  temperature: decimalIn(0, 2),
  top_p: decimalIn(0, 1),
  min_p: decimalIn(0, 1),
  typical_p: decimalIn(0, 1),
  xtc_probability: decimalIn(0, 1),
  xtc_threshold: decimalIn(0, 1),
  top_k: integerIn(0, 1000),
  repeat_penalty: decimalIn(0.5, 2),
  frequency_penalty: decimalIn(-2, 2),
  presence_penalty: decimalIn(-2, 2),
  repeat_last_n: integerIn(-1, 1_000_000),
  dry_penalty_last_n: integerIn(-1, 1_000_000),
  dry_allowed_length: integerIn(-1, 1_000_000),
  n_predict: integerIn(-1, 1_000_000),
  max_tokens: integerIn(-1, 1_000_000),
  dry_multiplier: decimalIn(0, 10),
  dry_base: decimalIn(0, 10),
  mirostat_tau: decimalIn(0, 10),
  mirostat_eta: decimalIn(0, 10),
  mirostat: integerIn(0, 2),
  seed: integerForms,
};

/** Surcharge utilisateur filtrée : clés admises, valeurs converties et bornées ; le reste est ignoré. */
export function sanitizeOverride(override: unknown): Dict {
  if (!estDict(override)) return {};
  const propre: Dict = {};
  for (const [cle, valeur] of Object.entries(override)) {
    const forms = ALLOWED_SAMPLING_KEYS.has(cle) ? OVERRIDE_FORMS[cle] : undefined;
    if (forms === undefined) {
      log.debug(`Clé ignorée dans override : ${cle}`);
      continue;
    }
    if (valeur === null || valeur === undefined) continue;
    const parsed = forms.safeParse(valeur);
    if (parsed.success) propre[cle] = parsed.data;
    else log.debug(`Valeur invalide pour ${cle}`);
  }
  return propre;
}

function profil(task: string): Readonly<Dict> {
  return Object.hasOwn(TASK_PROFILES, task) ? (TASK_PROFILES[task] ?? {}) : {};
}

/** Sampling effectif d'une requête : props du modèle (repli prudent), profil de tâche, surcharge utilisateur. */
export async function resolveSampling(
  modelId: string | null = null,
  task = "chat",
  requestOverride: unknown = null,
): Promise<Dict> {
  let props = await getCachedProps(modelId);
  if (Object.keys(props).length === 0) {
    log.warn(
      `/props indisponible pour ${modelId || "<default>"} — fallback hardcode. ` +
        "Vérifier que /props?model=<id> renvoie bien default_generation_settings.params",
    );
    props = { ...HARDCODED_FALLBACK };
  }
  const effectif: Dict = { ...props, ...profil(task), ...sanitizeOverride(requestOverride) };
  return normalizeLastNSentinels(effectif);
}

/** Suffixe d'une lecture `/props?model=X` : rien si le tour va charger X, `&autoload=false` pour une lecture d'information. */
async function probeSuffix(autoload: boolean): Promise<string> {
  return autoload ? "" : autoloadSuffix();
}

/** Sampling extrait de `/props` pour un modèle (cache à TTL, serveur de la cible) ; `{}` hors llama.cpp ou injoignable. */
export async function getCachedProps(
  modelId: string | null | undefined,
  options: { autoload?: boolean } = {},
): Promise<Dict> {
  const eng = currentEngine();
  if (!eng.profil.capacites.props) return {};
  const cle = eng.cacheKey(modelId);
  const enCache = propsCache.get(cle);
  if (enCache !== undefined && cacheFrais(propsCacheTs, cle)) return enCache;
  let props: unknown;
  if (modelId) {
    props = await llamaGet(
      `/props?model=${quotePy(modelId, "")}${await probeSuffix(options.autoload ?? true)}`,
      3.0,
    );
    if (!hasFields(props)) props = await llamaGet("/props", 3.0);
  } else props = await llamaGet("/props", 3.0);
  if (!hasFields(props)) {
    log.debug(`/props injoignable pour ${String(modelId)}`);
    return {};
  }
  const extrait = extractSamplingFromProps(props);
  if (Object.keys(extrait).length > 0) {
    propsCache.set(cle, extrait);
    propsCacheTs.set(cle, monotonic());
    log.info(
      `Props cachés pour ${modelId || "<default>"} : ${Object.keys(extrait).length} paramètres — ` +
        Object.keys(extrait).sort().join(", "),
    );
  }
  return extrait;
}

export const THINKING_TEMPLATE_MARKERS = [
  "enable_thinking",
  "enable_thought",
  "add_thinking",
  "<think>",
  "reasoning_content",
];
export const THINKING_NAME_HINTS = [
  "qwen3",
  "deepseek-r1",
  "deepseek_r1",
  "deepseekr1",
  "r1-distill",
  "qwq",
  "magistral",
  "thinking",
  "reasoning",
  "-think",
];

/** `chat_template` d'une réponse `/props` (racine, puis `default_generation_settings`). */
export function propsChatTemplate(props: unknown): string {
  const lu = parseLlamaProps(props);
  return lu?.chat_template ?? lu?.default_generation_settings?.chat_template ?? "";
}

/** `/props` BRUT (avec le gabarit), partagé `RAW_PROPS_SHARE_S` ; une lecture en vol est attendue, pas répétée. */
export async function fetchRawProps(
  modelId: string | null | undefined,
  options: { autoload?: boolean } = {},
): Promise<Dict> {
  const autoload = options.autoload ?? true;
  try {
    if (!currentEngine().profil.capacites.props) return {};
  } catch (e) {
    log.debug(`_fetch_raw_props: moteur inconnu (${String(e)})`);
    return {};
  }
  const cle = JSON.stringify([engineKey(modelId), autoload]);
  const hit = rawPropsShared.get(cle);
  if (hit && monotonic() - hit[0] < RAW_PROPS_SHARE_S) return hit[1];
  const enVol = rawPropsInflight.get(cle);
  if (enVol !== undefined) return enVol;
  const lecture = (async (): Promise<Dict> => {
    try {
      const brut = await readRawProps(modelId, autoload);
      if (Object.keys(brut).length > 0 || !autoload) rawPropsShared.set(cle, [monotonic(), brut]);
      return brut;
    } finally {
      rawPropsInflight.delete(cle);
    }
  })();
  rawPropsInflight.set(cle, lecture);
  return lecture;
}

async function readRawProps(modelId: string | null | undefined, autoload: boolean): Promise<Dict> {
  try {
    let brut: unknown = modelId
      ? await llamaGet(`/props?model=${quotePy(modelId, "")}${await probeSuffix(autoload)}`, 3.0)
      : null;
    if (!hasFields(brut)) brut = await llamaGet("/props", 3.0);
    if (!estDict(brut)) return {};
    if (modelId && brut["role"] === "router") return {};
    return brut;
  } catch (e) {
    log.debug(`_fetch_raw_props: /props KO (${String(e)})`);
    return {};
  }
}

/** Marqueurs de raisonnement dans le gabarit, sinon familles reconnues au nom. */
export function detectThinkingFromProps(props: unknown, modelId: string | null | undefined): boolean {
  const tl = propsChatTemplate(props).toLowerCase();
  if (THINKING_TEMPLATE_MARKERS.some((m) => tl.includes(m))) return true;
  const nom = (modelId || "").toLowerCase();
  return THINKING_NAME_HINTS.some((h) => nom.includes(h));
}

/** Le modèle raisonne-t-il ? (cache par modèle ; une lecture vide n'est pas retenue). */
export async function getThinkingSupport(
  modelId: string | null | undefined,
  options: { autoload?: boolean } = {},
): Promise<boolean> {
  const cle = engineKey(modelId);
  const enCache = thinkingCache.get(cle);
  if (enCache !== undefined && cacheFrais(thinkingCacheTs, cle)) return enCache;
  const brut = await fetchRawProps(modelId, options);
  const resultat = detectThinkingFromProps(brut, modelId);
  if (Object.keys(brut).length === 0) return resultat;
  thinkingCache.set(cle, resultat);
  thinkingCacheTs.set(cle, monotonic());
  log.info(`thinking support pour ${modelId || "<default>"} : ${resultat ? "True" : "False"}`);
  return resultat;
}

/** Le moteur courant honore-t-il l'interrupteur de réflexion pour ce modèle ? vLLM et SGLang l'acceptent toujours, llama.cpp suit le gabarit (sans charger le modèle), les autres n'en ont pas. */
export async function reflexionPossible(modelId: string | null | undefined): Promise<boolean> {
  const { dialecte } = currentEngine().profil;
  if (dialecte.etendu) return true;
  return dialecte.natif && (await getThinkingSupport(modelId, { autoload: false }));
}

export const REASONING_EFFORT_KNOWN_VALUES = ["none", "minimal", "low", "medium", "high", "xhigh"];

/** Valeurs `reasoning_effort` citées littéralement par le gabarit ; variable sans littéral → low, medium, high. */
export function detectReasoningEffortFromProps(props: unknown): string[] {
  const tl = propsChatTemplate(props).toLowerCase();
  if (!tl.includes("reasoning_effort")) return [];
  const valeurs = REASONING_EFFORT_KNOWN_VALUES.filter((v) => tl.includes(`"${v}"`) || tl.includes(`'${v}'`));
  return valeurs.length > 0 ? valeurs : ["low", "medium", "high"];
}

/** Valeurs `reasoning_effort` acceptées par le modèle (`[]` = non supporté), cache par modèle. */
export async function getReasoningEffortValues(
  modelId: string | null | undefined,
  options: { autoload?: boolean } = {},
): Promise<string[]> {
  const cle = engineKey(modelId);
  const enCache = reasoningEffortCache.get(cle);
  if (enCache !== undefined && cacheFrais(reasoningEffortCacheTs, cle)) return enCache;
  const brut = await fetchRawProps(modelId, options);
  const resultat = detectReasoningEffortFromProps(brut);
  if (Object.keys(brut).length === 0) return resultat;
  reasoningEffortCache.set(cle, resultat);
  reasoningEffortCacheTs.set(cle, monotonic());
  log.info(
    `reasoning_effort pour ${modelId || "<default>"} : ${resultat.length > 0 ? `[${resultat.map((v) => `'${v}'`).join(", ")}]` : "non supporté"}`,
  );
  return resultat;
}

/** Valeurs d'effort reçues de l'interface : celles des gabarits et des moteurs locaux, plus `max` (Claude). */
const EFFORTS_SURCHARGE: readonly string[] = [...REASONING_EFFORT_KNOWN_VALUES, "max"];

/** `reasoning_effort` d'une surcharge brute, s'il fait partie des valeurs connues. */
export function sanitizeReasoningEffort(samplingOverride: unknown): string | null {
  if (!estDict(samplingOverride)) return null;
  const v = Object.hasOwn(samplingOverride, "reasoning_effort")
    ? samplingOverride["reasoning_effort"]
    : undefined;
  if (typeof v === "string") {
    const n = v.trim().toLowerCase();
    if (EFFORTS_SURCHARGE.includes(n)) return n;
  }
  return null;
}

export const PRESERVE_REASONING_TEMPLATE_MARKERS = [
  "preserve_thinking",
  "clear_thinking",
  "truncate_history_thinking",
  "drop_thinking",
];

/** `chat_template_caps.supports_preserve_reasoning` (autoritaire), sinon les variables miroir du gabarit. */
export function detectPreserveReasoningFromProps(props: unknown): boolean {
  const declared = parseLlamaProps(props)?.chat_template_caps?.supports_preserve_reasoning;
  if (declared !== undefined) return declared;
  const tl = propsChatTemplate(props).toLowerCase();
  return PRESERVE_REASONING_TEMPLATE_MARKERS.some((m) => tl.includes(m));
}

/** Le gabarit honore-t-il `preserve_reasoning` ? (cache par modèle). */
export async function getPreserveReasoningSupport(
  modelId: string | null | undefined,
  options: { autoload?: boolean } = {},
): Promise<boolean> {
  const cle = engineKey(modelId);
  const enCache = preserveReasoningCache.get(cle);
  if (enCache !== undefined && cacheFrais(preserveReasoningCacheTs, cle)) return enCache;
  const brut = await fetchRawProps(modelId, options);
  const resultat = detectPreserveReasoningFromProps(brut);
  if (Object.keys(brut).length === 0) return resultat;
  preserveReasoningCache.set(cle, resultat);
  preserveReasoningCacheTs.set(cle, monotonic());
  log.info(`preserve_reasoning pour ${modelId || "<default>"} : ${resultat ? "True" : "False"}`);
  return resultat;
}

/** Tri-état : `null` = absent ou invalide (le gabarit garde son défaut), sinon le choix explicite. */
export function sanitizePreserveReasoning(samplingOverride: unknown): boolean | null {
  if (!estDict(samplingOverride)) return null;
  const v = Object.hasOwn(samplingOverride, "preserve_reasoning")
    ? samplingOverride["preserve_reasoning"]
    : undefined;
  return typeof v === "boolean" ? v : null;
}

const ECHANTILLONNAGE_COMPTE = ["temperature", "top_p", "top_k", "min_p", "repeat_penalty", "max_tokens"];
const BORNES_COMPTE: Readonly<Record<string, readonly [number, number]>> = {
  max_tool_iterations: [1, 500],
  thinking_budget_tokens: [0, 131072],
};

/** Surcharge du panneau Génération gardée sur le compte : clés du panneau seulement, valeurs validées et bornées. */
export function sanitizeStoredOverride(brut: unknown): Dict {
  if (!estDict(brut)) return {};
  const ech = sanitizeOverride(brut);
  const sortie: Dict = {};
  for (const k of ECHANTILLONNAGE_COMPTE) if (Object.hasOwn(ech, k)) sortie[k] = ech[k];
  if (typeof sortie["max_tokens"] === "number" && sortie["max_tokens"] <= 0) delete sortie["max_tokens"];
  for (const [k, [min, max]] of Object.entries(BORNES_COMPTE)) {
    const v = brut[k];
    if (typeof v === "number" && Number.isFinite(v)) sortie[k] = Math.min(max, Math.max(min, Math.trunc(v)));
  }
  const effort = sanitizeReasoningEffort(brut);
  if (effort) sortie["reasoning_effort"] = effort;
  const conserve = sanitizePreserveReasoning(brut);
  if (conserve !== null) sortie["preserve_reasoning"] = conserve;
  return sortie;
}

/** Réflexion des tours d'outils rendue au moteur : profil qui la transmet au gabarit (SGLang) et « Raisonnement conservé » activé explicitement (éteint par défaut). */
export function reflexionDuTourRendue(profil: ProfilMoteur, samplingOverride: unknown): boolean {
  return profil.capacites.reflexionRenvoyee && sanitizePreserveReasoning(samplingOverride) === true;
}

function agentDefaults(): Dict {
  return {
    max_tool_iterations: LLAMA_MAX_TOOL_ITERATIONS,
    thinking_budget_tokens: LLAMA_THINKING_BUDGET_TOKENS,
  };
}

/** Valeurs d'effort de vLLM et SGLang, qui acceptent toujours l'interrupteur de réflexion et l'effort (sans effet sur un modèle qui ne raisonne pas) ; `null` hors de ces moteurs. */
export function effortsDuDialecte(providerType: string | null | undefined): string[] | null {
  const efforts = profilDuType(providerType || "").dialecte.efforts;
  return efforts === null ? null : [...efforts];
}

const SPECIFIQUES_LLAMACPP = ["top_k", "min_p", "repeat_penalty", "thinking_budget_tokens"];

/** Réglages du panneau que ce moteur n'applique pas : le dialecte étendu (vLLM, SGLang) prend l'échantillonnage étendu mais pas le budget de réflexion, le standard OpenAI aucun des deux. */
export function reglagesIgnores(providerType: string | null | undefined): Dict {
  const p = profilDuType(providerType || "");
  const cles = p.dialecte.natif
    ? []
    : p.dialecte.etendu
      ? ["thinking_budget_tokens"]
      : [...SPECIFIQUES_LLAMACPP];
  return { ignored_keys: cles, engine_label: p.libelle };
}

/** Vue SANS réseau du panneau Sampling (modèle non chargé ou connecteur) : profil de tâche seul, capacités inconnues sauf celles du dialecte du moteur (réflexion adaptative et effort du modèle pour Anthropic). */
export function describeEffectiveParamsDegraded(
  modelId: string | null = null,
  task = "chat",
  providerType: string | null = null,
): Dict {
  const tache = profil(task);
  const efforts =
    effortsDuDialecte(providerType) ?? (providerType === "anthropic" ? effortsClaude(modelId) : null);
  return {
    model_id: modelId,
    task,
    degraded: true,
    supports_thinking: efforts || providerType === "anthropic" ? true : null,
    supports_reasoning_effort: efforts ? efforts.length > 0 : null,
    reasoning_effort_values: efforts ?? [],
    supports_preserve_reasoning: null,
    supports_continue_final_message: null,
    sources: { props: {}, task_profile: { ...tache }, user_override: {} },
    effective: { ...tache },
    param_sources: Object.fromEntries(Object.keys(tache).map((k) => [k, "task_profile"])),
    agent_defaults: agentDefaults(),
    ...reglagesIgnores(providerType),
  };
}

/** Décomposition source par source (panneau Sampling) ; lecture d'information, ne charge jamais le modèle. */
export async function describeEffectiveParams(
  modelId: string | null = null,
  task = "chat",
  requestOverride: unknown = null,
): Promise<Dict> {
  const reels = await getCachedProps(modelId, { autoload: false });
  const degrade = Object.keys(reels).length === 0;
  const props = degrade ? { ...HARDCODED_FALLBACK } : reels;
  const tache = profil(task);
  const surcharge = sanitizeOverride(requestOverride);
  const dialecte = effortsDuDialecte(currentEngine().providerType);
  const pense = dialecte ? true : await getThinkingSupport(modelId, { autoload: false });
  const efforts = dialecte ?? (await getReasoningEffortValues(modelId, { autoload: false }));
  const conserve = await getPreserveReasoningSupport(modelId, { autoload: false });
  const effectif: Dict = {};
  const sources: Dict = {};
  for (const [k, v] of Object.entries(props)) {
    effectif[k] = v;
    sources[k] = degrade ? "fallback" : "props";
  }
  for (const [k, v] of Object.entries(tache)) {
    effectif[k] = v;
    sources[k] = "task_profile";
  }
  for (const [k, v] of Object.entries(surcharge)) {
    effectif[k] = v;
    sources[k] = "user_override";
  }
  normalizeLastNSentinels(effectif);
  return {
    model_id: modelId,
    task,
    supports_thinking: pense,
    supports_reasoning_effort: efforts.length > 0,
    reasoning_effort_values: efforts,
    supports_preserve_reasoning: conserve,
    supports_continue_final_message: continueFinalSupport(modelId),
    props_unavailable: degrade,
    sources: { props, task_profile: { ...tache }, user_override: surcharge },
    effective: effectif,
    param_sources: sources,
    agent_defaults: agentDefaults(),
    ...reglagesIgnores(currentEngine().providerType),
  };
}

surInvalidationGlobale("llm_params_entries_cleared", () => {
  const n = propsCache.size;
  invalidateParamsCache();
  return n;
});
surChangementDeModele("llm_params", () => invalidateParamsCache());

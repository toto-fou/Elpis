// SPDX-License-Identifier: MIT
/** apps/core/src/llm/sonde-moteur.ts — sonde du moteur déclaré (démarrage, bouton « Tester ») : adresses du profil, version, modèle servi, contexte, métriques, options manquantes et drapeau exact à ajouter. */
import { estDict, warnThrottled } from "@elpis/common";
import { config } from "@elpis/config";
import { ADDRESS_ROLES } from "@elpis/contracts";
import type { RapportMoteur } from "@elpis/contracts";
import { REFERENCE_LANGUAGE } from "@elpis/i18n";

import { sonderTokenisation } from "../context/tokens";
import { journal } from "../journal";
import { englishText, inLanguage, t } from "../language";
import {
  parseEngineInfo,
  parseLlamaProps,
  parseModelList,
  positive,
  reportsCachedTokens,
  trimmedOrNull,
  usageHasTokenDetails,
} from "./engine-replies-schema";
import { parseBuild } from "./providers/llama-capacites";
import { getAdminClient, monotonic, perModelPath } from "./llama-http";
import { etatCharge, metriquesReconnues } from "./metriques-moteur";
import { extractNCtx, extractSlots } from "./modeles";
import { builtinEngine, currentEngine } from "./moteurs";
import type { EngineRef } from "./moteurs";
import type { TypeMoteur } from "./profils";

const log = journal("moteur");

/** Ce qu'un moteur dit de lui-même hors `/v1/models` (`/props`, `/version`, `/server_info`) ; champs choisis, jamais la réponse brute. */
interface InfosServeur {
  version: string | null;
  contexte: number | null;
  capaciteKv: number | null;
  maxRequetes: number | null;
  metriquesActives: boolean | null;
  jetonsEnCacheActifs: boolean | null;
  /** `undefined` = le moteur ne l'expose pas ; `null` = aucun parseur. */
  parseurReflexion: string | null | undefined;
  parseurOutils: string | null | undefined;
}

export type { RapportMoteur };
type AdresseSondee = RapportMoteur["adresses"][number];
type ConseilMoteur = RapportMoteur["conseils"][number];

const INFOS_TTL_S = 300.0;
const INFOS_ECHEC_TTL_S = 30.0;
const infos = new Map<string, { t: number; ttl: number; valeur: InfosServeur }>();
const observations = new Map<string, Set<string>>();
let dernierRapport: RapportMoteur | null = null;

const VIDE: InfosServeur = {
  version: null,
  contexte: null,
  capaciteKv: null,
  maxRequetes: null,
  metriquesActives: null,
  jetonsEnCacheActifs: null,
  parseurReflexion: undefined,
  parseurOutils: undefined,
};

function entetes(engine: EngineRef): Record<string, string> | null {
  const h = engine.headerDict();
  return Object.keys(h).length > 0 ? h : null;
}

/** Champs utiles d'une réponse d'information selon le type ; tout le reste (clé d'API de SGLang comprise) est ignoré. */
export function lireInfos(type: TypeMoteur, corps: unknown): InfosServeur {
  if (type === "llamacpp") {
    const props = parseLlamaProps(corps);
    if (props === null) return { ...VIDE };
    const build = parseBuild(props.build_info);
    const n = extractNCtx(props);
    const slots = extractSlots(props);
    return {
      ...VIDE,
      version: build > 0 ? `b${build}` : trimmedOrNull(props.build_info),
      contexte: n > 0 ? n : null,
      maxRequetes: slots > 0 ? slots : null,
    };
  }
  if (type !== "vllm" && type !== "sglang") return { ...VIDE };
  const info = parseEngineInfo(corps);
  if (info === null) return { ...VIDE };
  if (type === "vllm") return { ...VIDE, version: trimmedOrNull(info.version) };
  return {
    version: trimmedOrNull(info.version),
    contexte: positive(info.context_length) ?? null,
    capaciteKv: positive(info.max_total_num_tokens) ?? null,
    maxRequetes: positive(info.max_running_requests) ?? null,
    metriquesActives: info.enable_metrics ?? null,
    jetonsEnCacheActifs: info.enable_cache_report ?? null,
    parseurReflexion: trimmedOrNull(info.reasoning_parser),
    parseurOutils: trimmedOrNull(info.tool_call_parser),
  };
}

/** Informations du moteur (`/props`, `/version`, `/server_info`), mémorisées 5 min (30 s après un échec) par serveur. */
export async function infosServeur(
  engine: EngineRef,
  options: { force?: boolean } = {},
): Promise<InfosServeur> {
  const profil = engine.profil;
  const chemin = profil.chemins.infos ?? profil.chemins.version;
  if (chemin === null) return { ...VIDE };
  const cle = `${engine.key}|${engine.baseRoot}`;
  const hit = infos.get(cle);
  if (!options.force && hit !== undefined && monotonic() - hit.t < hit.ttl) return hit.valeur;
  let valeur: InfosServeur = { ...VIDE };
  let ttl = INFOS_ECHEC_TTL_S;
  try {
    const r = await getAdminClient().get(engine.url(chemin), { timeout: 4.0, headers: entetes(engine) });
    if (r.statusCode === 200) {
      valeur = lireInfos(profil.type, r.json());
      ttl = INFOS_TTL_S;
    }
  } catch (e) {
    log.debug(`${chemin} unreadable (${String(e).slice(0, 120)})`);
  }
  infos.set(cle, { t: monotonic(), ttl, valeur });
  return valeur;
}

/** Le moteur dit n'avoir aucun parseur d'appels d'outils (SGLang lancé sans `--tool-call-parser`) : ses appels n'arrivent qu'en texte. */
export async function outilsEnTexteDeclares(engine: EngineRef): Promise<boolean> {
  if (engine.profil.type !== "sglang") return false;
  return (await infosServeur(engine)).parseurOutils === null;
}

/** Capacité du cache KV en jetons quand le moteur la donne hors métriques (SGLang : `max_total_num_tokens`) ; 0 sinon. */
export async function capaciteKvConnue(engine: EngineRef): Promise<number> {
  if (engine.profil.type !== "sglang") return 0;
  try {
    return (await infosServeur(engine)).capaciteKv ?? 0;
  } catch (e) {
    warnThrottled("[llm] KV capacity probe failed", e);
    return 0;
  }
}

/** Ce que le flux révèle d'une option manquante (réflexion en balises, appels d'outils en texte), retenu par serveur. */
type ObservationMoteur =
  "reflexion_en_ligne" | "outils_en_texte" | "outils_avales" | "jetons_en_cache_absents";

export function noterObservation(engine: EngineRef, code: ObservationMoteur): void {
  if (engine.profil.type !== "vllm" && engine.profil.type !== "sglang") return;
  let s = observations.get(engine.key);
  if (s === undefined) {
    s = new Set();
    observations.set(engine.key, s);
  }
  if (s.has(code)) return;
  s.add(code);
  const d = engine.profil.drapeaux;
  log.warn(
    `[engine] ${engine.profil.libelle} (${engine.key}): ` +
      (code === "reflexion_en_ligne"
        ? `thinking received inside the answer, ${d.reflexion ? englishText(d.reflexion) : "a reasoning parser is needed"}`
        : code === "outils_en_texte"
          ? `tool calls received as text, ${d.outils ? englishText(d.outils) : "a tool parser is needed"}`
          : code === "outils_avales"
            ? "empty answer after the thinking although tools were offered: the tool call parser or the reasoning " +
              "parser may not match the model"
            : `tokens read from the cache not reported, ${d.jetonsEnCache ? englishText(d.jetonsEnCache) : "a server option is needed"}`),
  );
}

/** Parseurs d'appels d'outils SGLang attendus d'après le nom du modèle, pour les formats sans ambiguïté ; `null` = rien à conclure. */
export function parseursOutilsAttendus(modele: string | null | undefined): string[] | null {
  const m = (modele || "").toLowerCase();
  const coder = (segment: string): boolean => {
    const i = segment.indexOf("qwen3");
    return i >= 0 && segment.indexOf("coder", i) >= 0;
  };
  if (m.split("/").some(coder)) return ["qwen3_coder"];
  if (/glm-?4\.7/u.test(m)) return ["glm47"];
  if (/glm-?4\.[56]/u.test(m)) return ["glm45", "glm"];
  if (/kimi-?k2/u.test(m)) return ["kimi_k2"];
  if (/minimax-?m2/u.test(m)) return ["minimax-m2"];
  if (/gpt-oss/u.test(m)) return ["gpt-oss"];
  return null;
}

/** Usage d'une réponse de vLLM sans `prompt_tokens_details` : serveur lancé sans l'option des jetons en cache (observé une fois). */
export function observerUsage(usage: unknown): void {
  if (!estDict(usage) || Object.keys(usage).length === 0 || usageHasTokenDetails(usage)) return;
  let engine: EngineRef;
  try {
    engine = currentEngine();
  } catch (e) {
    warnThrottled("[llm] current engine unreadable, observation dropped", e);
    return;
  }
  if (engine.profil.type === "vllm") noterObservation(engine, "jetons_en_cache_absents");
}

/** Oublie les sondes et observations mémorisées (tests, connecteur modifié). */
export function oublierSondes(): void {
  infos.clear();
  observations.clear();
  dernierRapport = null;
}

/** Dernier rapport du serveur intégré (démarrage ou « Tester »), conseils mis à jour des observations depuis ; `null` avant la première sonde. */
export function dernierRapportIntegre(): RapportMoteur | null {
  if (dernierRapport === null) return null;
  const engine = builtinEngine();
  const observees = observations.get(engine.key) ?? new Set<string>();
  const r = { ...dernierRapport };
  if (r.jetons_en_cache === null && observees.has("jetons_en_cache_absents")) r.jetons_en_cache = false;
  r.conseils = conseils(engine, r, observees);
  return r;
}

function lireModeles(corps: unknown): { id: string; max_model_len: number | null }[] {
  return (parseModelList(corps) ?? []).map((m) => ({
    id: m.id,
    max_model_len: positive(m.max_model_len) ?? null,
  }));
}

/** `prompt_tokens_details` présent sur une complétion d'un jeton (vLLM ne le rend qu'avec l'option du serveur). */
async function testerJetonsEnCache(engine: EngineRef, modele: string): Promise<boolean | null> {
  try {
    const r = await getAdminClient().post(engine.url(engine.profil.chemins.chat), {
      json: { model: modele, messages: [{ role: "user", content: "OK" }], max_tokens: 1, stream: false },
      timeout: 60.0,
      headers: entetes(engine),
    });
    if (r.statusCode !== 200) return null;
    return reportsCachedTokens(r.json());
  } catch (e) {
    warnThrottled("[llm] cached-tokens probe failed", e);
    return null;
  }
}

/** What to change on the engine or in its settings, in the language of who reads it. */
function conseils(engine: EngineRef, r: RapportMoteur, observees: ReadonlySet<string>): ConseilMoteur[] {
  const profil = engine.profil;
  const d = profil.drapeaux;
  const out: ConseilMoteur[] = [];
  const ajouter = (code: string, niveau: ConseilMoteur["niveau"], message: string): void => {
    out.push({ code, niveau, message });
  };
  if (!r.joignable) {
    const chemin = profil.chemins.sante ?? profil.chemins.modeles;
    ajouter(
      "injoignable",
      "erreur",
      t(
        engine.isBuiltin
          ? "server:engine_advice.unreachable_builtin"
          : "server:engine_advice.unreachable_connector",
        {
          engine: profil.libelle,
          address: `${r.base_url}${chemin}`,
        },
      ),
    );
    return out;
  }
  const refus = r.adresses.find((a) => a.statut === 401 || a.statut === 403);
  if (refus !== undefined)
    ajouter(
      "cle",
      "erreur",
      t(
        engine.isBuiltin
          ? "server:engine_advice.key_refused_builtin"
          : "server:engine_advice.key_refused_connector",
        {
          status: refus.statut,
          path: refus.chemin,
          option: d.cle ?? t("server:engine_advice.the_key"),
        },
      ),
    );
  for (const a of r.adresses) {
    if (a.ok || a.statut === 401 || a.statut === 403 || a.role === "metrics") continue;
    ajouter(
      "adresse",
      "avertissement",
      t("server:engine_advice.address", {
        path: a.chemin,
        role: t(ADDRESS_ROLES[a.role]),
        result: a.statut
          ? t("admin:engines.capabilities.http_status", { status: a.statut })
          : t("admin:engines.capabilities.no_response"),
      }),
    );
  }
  if (r.metriques === false)
    ajouter(
      "metriques",
      "avertissement",
      t("server:engine_advice.metrics", {
        advice: t(d.metriques ?? "server:engine_advice.turn_metrics_on"),
      }),
    );
  if (r.tokenisation === false) ajouter("tokenisation", "info", t("server:engine_advice.tokenization"));
  if (r.jetons_en_cache === false && d.jetonsEnCache)
    ajouter(
      "jetons_en_cache",
      "info",
      t("server:engine_advice.cached_tokens", { advice: t(d.jetonsEnCache) }),
    );
  if (observees.has("reflexion_en_ligne") && d.reflexion)
    ajouter(
      "reflexion",
      "avertissement",
      t("server:engine_advice.reasoning_inline", { advice: t(d.reflexion) }),
    );
  else if (r.parseurs_connus && r.parseur_reflexion === null && d.reflexion)
    ajouter("reflexion", "info", t("server:engine_advice.no_reasoning_parser", { advice: t(d.reflexion) }));
  if (((r.parseurs_connus && r.parseur_outils === null) || observees.has("outils_en_texte")) && d.outils)
    ajouter("outils", "avertissement", t("server:engine_advice.tools_in_text", { advice: t(d.outils) }));
  else if (observees.has("outils_avales") && d.outils)
    ajouter(
      "outils",
      "avertissement",
      t("server:engine_advice.tools_swallowed", {
        tools: t(d.outils),
        reasoning: t(d.reflexion ?? "server:engine_advice.model_parser"),
      }),
    );
  const attendus = r.parseurs_connus && r.parseur_outils ? parseursOutilsAttendus(r.modele_servi) : null;
  if (attendus !== null && r.parseur_outils && !attendus.includes(r.parseur_outils))
    ajouter(
      "parseur_outils",
      "info",
      t("server:engine_advice.tool_parser", {
        parser: r.parseur_outils,
        model: r.modele_servi ?? t("server:engine_advice.this_model"),
        expected: attendus[0] ?? "",
      }),
    );
  if (
    profil.capacites.modelesServisCharges &&
    r.modele_declare &&
    r.modeles.length > 0 &&
    !r.modeles.some((m) => m.id === r.modele_declare)
  )
    ajouter(
      "modele",
      "avertissement",
      t(
        engine.isBuiltin
          ? "server:engine_advice.model_not_served_builtin"
          : "server:engine_advice.model_not_served_connector",
        {
          model: r.modele_declare,
          engine: profil.libelle,
          served: r.modeles.map((m) => m.id).join(", "),
        },
      ),
    );
  return out;
}

/** Sonde complète d'un moteur d'après son profil (métriques d'un routeur llama.cpp : celles du modèle chargé) ; `generation` autorise une complétion d'un jeton. */
export async function sonderMoteur(
  engine: EngineRef,
  options: { generation?: boolean; modele?: string } = {},
): Promise<RapportMoteur> {
  const profil = engine.profil;
  const client = getAdminClient();
  const h = entetes(engine);
  const adresses: AdresseSondee[] = [];
  const appeler = async (role: AdresseSondee["role"], chemin: string) => {
    try {
      const r = await client.get(engine.url(chemin), { timeout: 4.0, headers: h });
      adresses.push({ role, chemin, statut: r.statusCode, ok: r.statusCode === 200 });
      return r;
    } catch {
      adresses.push({ role, chemin, statut: 0, ok: false });
      return null;
    }
  };
  const modeleDeclare = (options.modele ?? (engine.isBuiltin ? config.LLAMA_MODEL || "" : "")).trim();
  const rapport: RapportMoteur = {
    cle: engine.key,
    type: profil.type,
    libelle: profil.libelle,
    base_url: engine.baseRoot,
    joignable: false,
    version: null,
    modeles: [],
    modele_declare: modeleDeclare,
    modele_servi: null,
    contexte: null,
    metriques: profil.chemins.metriques === null ? null : false,
    tokenisation: profil.chemins.tokenisation === null ? null : false,
    jetons_en_cache: profil.capacites.jetonsEnCache === "toujours" ? true : null,
    parseurs_connus: false,
    parseur_reflexion: null,
    parseur_outils: null,
    concurrence: { max: null },
    chargement: profil.capacites.chargement,
    cle_api: h !== null,
    adresses,
    charge: null,
    conseils: [],
    sonde_a: Date.now() / 1000,
  };
  const sante = await appeler(
    profil.chemins.sante ? "health" : "models",
    profil.chemins.sante ?? profil.chemins.modeles,
  );
  rapport.joignable = sante !== null && sante.statusCode < 500;
  if (rapport.joignable) {
    const cheminInfos = profil.chemins.infos ?? profil.chemins.version;
    const cheminMetriques = profil.chemins.metriques
      ? await perModelPath(profil.chemins.metriques, engine)
      : null;
    if (profil.chemins.metriques && cheminMetriques === null) rapport.metriques = null;
    const [modeles, reponseInfos, metriques, tok] = await Promise.all([
      profil.chemins.sante ? appeler("models", profil.chemins.modeles) : Promise.resolve(sante),
      cheminInfos ? appeler("version", cheminInfos) : Promise.resolve(null),
      cheminMetriques ? appeler("metrics", cheminMetriques) : Promise.resolve(null),
      sonderTokenisation(engine),
    ]);
    let inf: InfosServeur = { ...VIDE };
    if (reponseInfos !== null && reponseInfos.statusCode === 200) {
      try {
        inf = lireInfos(profil.type, reponseInfos.json());
        infos.set(`${engine.key}|${engine.baseRoot}`, { t: monotonic(), ttl: INFOS_TTL_S, valeur: inf });
      } catch {
        inf = { ...VIDE };
      }
    }
    let corpsModeles: unknown = null;
    if (modeles !== null && modeles.statusCode === 200) {
      try {
        corpsModeles = modeles.json();
      } catch {
        corpsModeles = null;
      }
    }
    rapport.modeles = lireModeles(corpsModeles);
    rapport.modele_servi =
      rapport.modeles.find((m) => m.id === modeleDeclare)?.id ?? rapport.modeles[0]?.id ?? null;
    rapport.version = inf.version;
    rapport.contexte =
      profil.capacites.contexte === "modeles"
        ? (rapport.modeles.find((m) => m.id === rapport.modele_servi)?.max_model_len ?? inf.contexte)
        : inf.contexte;
    rapport.concurrence.max = inf.maxRequetes;
    if (inf.parseurReflexion !== undefined && inf.parseurOutils !== undefined) {
      rapport.parseurs_connus = true;
      rapport.parseur_reflexion = inf.parseurReflexion;
      rapport.parseur_outils = inf.parseurOutils;
    }
    if (metriques !== null) {
      const texte = metriques.statusCode === 200 ? metriques.text : null;
      rapport.metriques = texte !== null && metriquesReconnues(profil, texte);
      if (rapport.metriques)
        rapport.charge = etatCharge(profil, texte, {
          cle: `sonde|${engine.key}`,
          capaciteKv: inf.capaciteKv ?? 0,
        });
    }
    if (tok === null) rapport.tokenisation = null;
    else {
      adresses.push({ role: "tokenization", chemin: profil.chemins.tokenisation ?? "", ...tok });
      rapport.tokenisation = tok.ok;
    }
    if (profil.type === "sglang") rapport.jetons_en_cache = inf.jetonsEnCacheActifs;
    else if (profil.capacites.jetonsEnCache === "option" && options.generation && rapport.modele_servi)
      rapport.jetons_en_cache = await testerJetonsEnCache(engine, rapport.modele_servi);
  }
  const observees = observations.get(engine.key) ?? new Set<string>();
  rapport.conseils = conseils(engine, rapport, observees);
  if (engine.isBuiltin) dernierRapport = rapport;
  return rapport;
}

/** One readable line of the report, for the start-up log. */
function resumeRapport(r: RapportMoteur): string {
  if (!r.joignable) return `${r.libelle} unreachable at ${r.base_url}`;
  const yesNo = (v: boolean): string => (v ? "yes" : "no");
  const morceaux = [
    `${r.libelle}${r.version ? ` ${r.version}` : ""} at ${r.base_url}`,
    r.modele_servi ? `model ${r.modele_servi}` : "no model announced",
    r.contexte ? `context ${r.contexte} tokens` : "unknown context",
  ];
  if (r.metriques !== null) morceaux.push(`metrics ${yesNo(r.metriques)}`);
  if (r.tokenisation !== null) morceaux.push(`exact tokenization ${yesNo(r.tokenisation)}`);
  morceaux.push(
    `concurrency managed by the engine${r.concurrence.max ? ` (${r.concurrence.max} requests)` : ""}`,
  );
  return morceaux.join(", ");
}

/** Probe of the built-in server at start-up: a summary line, then each piece of advice at its own level. */
export async function sonderAuDemarrage(): Promise<RapportMoteur> {
  const r = await inLanguage(REFERENCE_LANGUAGE, () => sonderMoteur(builtinEngine()));
  log.info(`[engine] ${resumeRapport(r)}`);
  for (const c of r.conseils) {
    if (c.niveau === "info") log.info(`[engine] ${c.message}`);
    else log.warn(`[engine] ${c.message}`);
  }
  return r;
}

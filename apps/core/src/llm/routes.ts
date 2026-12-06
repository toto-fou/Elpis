// SPDX-License-Identifier: MIT
/** apps/core/src/llm/routes.ts — `/api/llm` : connecteurs du compte, modèles et propriétés, santé, chargement, infill sous l'ordonnanceur, file (shared_infra/llm/routes*.py). */

import { ligneUtilisateur, metaSession, readUserSettings, revaliderFlux } from "@elpis/auth";
import type { DependancesAuth } from "@elpis/auth";
import {
  schemaCorpsChargementModele,
  schemaCorpsCreationConnecteurLlm,
  schemaCorpsDechargementModele,
  schemaCorpsInfill,
  schemaCorpsMajConnecteurLlm,
} from "@elpis/contracts";
import { estDict, HttpError, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { Base } from "@elpis/db";

import type { FastifyReply, FastifyRequest } from "fastify";

import { compactionActive, resolveThreshold, resumeFenetre } from "../context/porte-compaction";
import type { ResumeFenetre } from "../context/porte-compaction";
import { ABANDON, DELAI, FileAttente } from "../events/file";
import type { Journal } from "../journal";
import { guardRevalidation } from "../relay/revalidation-guard";
import {
  BUILTIN_KEY,
  canManageModels,
  connectorKey,
  exigerMoteurOuvert,
  filterSharedConnectors,
} from "./acces-moteurs";
import {
  arreterSondeModeles,
  CURRENT_LOADED_MODELS,
  ensureModelPoller,
  modelCache,
  peutVoirModeles,
  rafraichirModeles,
  refreshModelCache,
  refreshModelsEverywhere,
  surOuvertureFlux,
} from "./cache-modeles";
import {
  champsDeCreation,
  compteAdmin,
  createConnector,
  deleteUserConnector,
  getSecretForUser,
  getUserSecret,
  listSharedConnectors,
  listUserConnectors,
  MAX_CHAMP,
  nettoyer,
  presetsPublics,
  typesOuverts,
  updateUserConnector,
} from "./connecteurs";
import type { ChampsMiseAJour } from "./connecteurs";
import { waitForSlotsIdle, loadLlmModel, unloadLlmModel } from "./cycle-modeles";
import { invalidateCache as oublierFenetres } from "./fenetre-contexte";
import { parseModelList } from "./engine-replies-schema";
import { decorate, fetchModels, testConnector } from "./providers/decouverte";
import { engineCaps } from "./providers/llama-capacites";
import { invalidateStatuses, modelStatuses, watchLoad } from "./providers/llama-modeles";
import { llmInfill } from "./infill";
import { getAdminClient, llamaBaseUrl, llamaGet } from "./llama-http";
import { autoloadSuffix, getModelContextSize } from "./modeles";
import { builtinEngine, resolveEngineForUser, useEngine } from "./moteurs";
import type { EngineRef } from "./moteurs";
import { LLMCircuitOpen, LLMQueueAborted } from "./scheduler";
import type { StatsFile } from "./scheduler";
import { avecLLM, occupation, oublierServeur, ordonnanceur, tenirModele } from "./scheduler/process";
import { describeEffectiveParams, describeEffectiveParamsDegraded } from "./parametres";
import { diffusion, ErreurPortAbsent } from "./ports";
import { profilDe, vuePubliqueProfil } from "./profils";
import { contexteAnnonce, getLlmHealth, setLoadedModelCache } from "./sante";
import { infosServeur, reflexionConservable } from "./sonde-moteur";
import type { Famille } from "../routes";
import { auditer, refusStockage } from "../admin/routes-llm";
import { utilisateur } from "../accounts/routes";
import { acteurDe } from "../secrets/routes";
import { boolParam, intParam, ouvrirFlux, parseBody, parseParams, textParam } from "@elpis/http";
import type { CoreModule } from "../core-module";
import { brancherDiffusionLlm, brancherLlm } from "./branchement";

export interface DependancesLlm {
  readonly base: Base;
  readonly auth: DependancesAuth;
  readonly journal: Journal;
  readonly logMetric?: (nom: string, valeur: number, etiquettes: Record<string, unknown>) => void;
  /** Arrêt du process : les flux se ferment proprement. */
  readonly arret?: AbortSignal;
}

const SANS_CACHE = { "cache-control": "no-cache" } as const;
const TACHES = ["chat", "tools", "thinking", "infill", "debug"];
/** Délais de la famille, réglables par les tests : premier catalogue, attente bornée de l'infill, cadence, keep-alive et revalidation du flux de la file. */
export const reglagesLlm = {
  catalogueInitialMs: 3_000,
  infillAttenteMaxS: 20.0,
  intervalleMs: 4_000,
  keepaliveMs: 30_000,
  revalidationMs: 60_000,
};

/** The server a request names in its query (`?engine=`, empty: the built-in one). */
const ENGINE_QUERY = { engine: textParam().default("") };
/** `?fresh=`: re-read the engine instead of its cached answer. */
const FRESH_QUERY = { fresh: boolParam().default(false) };
const CONNECTOR_PATH = { cid: intParam() };

/** Types permis aux connecteurs personnels de ce compte, liste blanche relue sur la config (`_allowed_provider_types`) ; un administrateur n'y est pas soumis. */
async function autorises(base: Base, uid: number): Promise<string[]> {
  return typesOuverts(await compteAdmin(base, uid));
}

// ── File : instantané du serveur intégré et diffuseur partagé (routes_queue.py) ─

/** `held / capacity` in thousandths, a tie going to the even thousandth (both are whole numbers). */
function thousandths(held: number, capacity: number): number {
  const scaled = held * 1000;
  const whole = Math.floor(scaled / capacity);
  const rest = scaled - whole * capacity;
  const up = 2 * rest > capacity || (2 * rest === capacity && whole % 2 === 1);
  return (whole + (up ? 1 : 0)) / 1000;
}

/** `_build_snapshot` : détenteurs (vus ici ou partagés), capacité (`/props` l'emporte), attentes non annulées, saturation arrondie à 3. */
export function instantaneFile(stats: StatsFile, maintenant: number): Dict {
  const attentes = stats.slot_waiters.filter((w) => !w.cancelled);
  const parModele = new Map<string, number>();
  for (const w of attentes) parModele.set(w.model, (parModele.get(w.model) ?? 0) + 1);
  const modeles: Dict[] = [];
  let enCours = 0;
  let capacite = 0;
  for (const m of stats.active_models) {
    const holders = Math.max(m.holders, m.shared_busy);
    const max = m.effective_max_convs;
    modeles.push({ model: m.model, holders, max, waiters: parModele.get(m.model) ?? 0 });
    enCours += holders;
    capacite += max;
  }
  const totalProps = stats.total_slots_from_props;
  if (totalProps !== null && Number.isInteger(totalProps) && totalProps > capacite) capacite = totalProps;
  return {
    llm: {
      in_flight: enCours,
      waiting: attentes.length,
      capacity: capacite,
      saturation_ratio: capacite > 0 ? thousandths(enCours, capacite) : 0.0,
      models: modeles,
    },
    chat: { active_estimate: enCours },
    ts: maintenant,
  };
}

/** `_QueueStatusBroadcaster` : une boucle d'instantanés par process, lancée au premier abonné, arrêtée après le dernier. */
export class DiffuseurFile {
  private readonly abonnes = new Set<FileAttente<Dict>>();
  private boucle: Promise<void> | null = null;
  private dernier: Dict | null = null;
  private readonly instantane: () => Dict;
  private readonly journal: Journal | undefined;

  constructor(instantane: () => Dict, journal?: Journal) {
    this.instantane = instantane;
    this.journal = journal;
  }

  get actif(): boolean {
    return this.boucle !== null;
  }

  /** File bornée à 4 (les plus anciens tombent) ; le dernier instantané part tout de suite, avant celui d'une boucle relancée. */
  abonner(): FileAttente<Dict> {
    const file = new FileAttente<Dict>(4);
    this.abonnes.add(file);
    if (this.dernier !== null) file.deposer(this.dernier);
    if (this.boucle === null) this.boucle = this.tourner();
    return file;
  }

  desabonner(file: FileAttente<Dict>): void {
    this.abonnes.delete(file);
  }

  /** La référence est effacée dans le `finally`, sans attente : un abonné arrivé juste après relance une boucle vivante (B14). */
  private async tourner(): Promise<void> {
    try {
      for (;;) {
        let charge: Dict | null = null;
        try {
          charge = this.instantane();
        } catch (e) {
          this.journal?.warn(`[queue-status] snapshot error: ${e instanceof Error ? e.message : String(e)}`);
        }
        if (charge !== null) {
          this.dernier = charge;
          for (const f of [...this.abonnes]) {
            if (f.deposer(charge)) continue;
            f.retirer();
            f.deposer(charge);
          }
        }
        await new Promise((ok) => setTimeout(ok, reglagesLlm.intervalleMs).unref());
        if (this.abonnes.size === 0) return;
      }
    } finally {
      this.boucle = null;
    }
  }
}

// ── Serveur visé ────────────────────────────────────────────────────────────

/** The server of `key` (empty: the built-in one); 404 unknown, 403 refused by the policy. */
async function moteurPour(dep: DependancesLlm, uid: number, key: string): Promise<EngineRef> {
  const k = (key || BUILTIN_KEY).trim();
  const eng = await resolveEngineForUser(uid, k);
  if (eng === null) throw new HttpError(404, "Serveur introuvable");
  if (!(await exigerMoteurOuvert(dep.base, uid, eng.key))) throw new HttpError(403, "Serveur non autorisé");
  return eng;
}

async function exigerGestion(dep: DependancesLlm, uid: number): Promise<void> {
  if (!(await canManageModels(dep.base, uid))) throw new HttpError(403, "Gestion des modèles non autorisée");
}

async function nomDe(dep: DependancesLlm, uid: number): Promise<string> {
  const moi = await ligneUtilisateur(dep.base, uid);
  return moi?.username ?? "?";
}

/** `system_events.broadcast` : port absent (bus pas encore branché), rien n'est diffusé. */
function diffuserLog(message: string, level: string): void {
  try {
    diffusion().diffuser({ type: "log", message, level });
  } catch (e) {
    if (!(e instanceof ErreurPortAbsent)) throw e;
  }
}

/** `_is_local_model` : servi par le llama-server LOCAL ; ouvert tant que le cache n'est pas peuplé. */
function estModeleLocal(modelId: string): boolean {
  if (!modelId) return false;
  if (CURRENT_LOADED_MODELS.has(modelId)) return true;
  const locaux = modelCache["models"];
  if (!Array.isArray(locaux) || locaux.length === 0) return true;
  return locaux.includes(modelId);
}

// ── Connecteurs du compte (routes_connectors.py) ───────────────────────────

async function listerConnecteurs(dep: DependancesLlm, req: FastifyRequest): Promise<Dict> {
  const uid = utilisateur(req);
  const ouverts = await autorises(dep.base, uid);
  const permis = new Set(ouverts);
  const propres = await listUserConnectors(dep.base, uid);
  for (const c of propres) c["provider_allowed"] = permis.has(c["provider_type"] as string);
  return {
    connectors: propres,
    shared: await filterSharedConnectors(dep.base, uid, await listSharedConnectors(dep.base)),
    presets: presetsPublics(),
    allowed_provider_types: ouverts,
    builtin_allowed: await exigerMoteurOuvert(dep.base, uid, BUILTIN_KEY),
    can_manage_models: await canManageModels(dep.base, uid),
  };
}

async function creerConnecteur(dep: DependancesLlm, req: FastifyRequest): Promise<Dict> {
  const uid = utilisateur(req);
  const data = parseBody(req, schemaCorpsCreationConnecteurLlm);
  const ouverts = await autorises(dep.base, uid);
  const champs = champsDeCreation(data, false, () => ouverts);
  const apiKey = data.api_key.trim();
  if (!apiKey) throw new HttpError(400, "Clé API requise pour un connecteur cloud");
  let cid: number;
  try {
    cid = await createConnector(
      dep.base,
      {
        scope: "user",
        owner_user_id: uid,
        api_key: apiKey,
        provider_type: champs["provider_type"] as string,
        wire: champs["wire"] as string,
        base_url: champs["base_url"] as string,
        label: champs["label"] as string,
        default_model: champs["default_model"] as string,
        models_json: champs["models_json"] as string,
      },
      acteurDe(req),
    );
  } catch (e) {
    throw refusStockage("Stockage du connecteur impossible", e);
  }
  auditer(req, "llm.connector.create", {
    connector_id: cid,
    provider_type: champs["provider_type"],
    scope: "user",
  });
  oublierFenetres();
  return { ok: true, id: cid };
}

async function modifierConnecteur(dep: DependancesLlm, req: FastifyRequest): Promise<Dict> {
  const uid = utilisateur(req);
  const { cid } = parseParams(req, { path: CONNECTOR_PATH }).path;
  const data = parseBody(req, schemaCorpsMajConnecteurLlm);
  const champs: ChampsMiseAJour = {};
  for (const k of ["label", "default_model", "models_json"] as const) {
    const v = data[k];
    if (v !== undefined) champs[k] = nettoyer(v, k === "models_json" ? 4000 : MAX_CHAMP);
  }
  if (data.enabled !== undefined) champs.enabled = data.enabled;
  const cle = (data.api_key ?? "").trim();
  if (cle) champs.api_key = cle;
  let ok: boolean;
  try {
    ok = await updateUserConnector(dep.base, uid, cid, champs, acteurDe(req));
  } catch (e) {
    throw refusStockage("Mise à jour impossible", e);
  }
  if (!ok) throw new HttpError(404, "Connecteur introuvable ou rien à modifier");
  auditer(req, "llm.connector.update", { connector_id: cid });
  oublierFenetres();
  return { ok: true };
}

async function supprimerConnecteur(dep: DependancesLlm, req: FastifyRequest): Promise<Dict> {
  const uid = utilisateur(req);
  const { cid } = parseParams(req, { path: CONNECTOR_PATH }).path;
  if (!(await deleteUserConnector(dep.base, uid, cid, acteurDe(req))))
    throw new HttpError(404, "Connecteur introuvable");
  oublierServeur(connectorKey(cid));
  auditer(req, "llm.connector.delete", { connector_id: cid });
  oublierFenetres();
  return { ok: true };
}

async function testerConnecteur(dep: DependancesLlm, req: FastifyRequest): Promise<Dict> {
  const uid = utilisateur(req);
  const { path, query } = parseParams(req, {
    path: CONNECTOR_PATH,
    query: { sonde: boolParam().default(false) },
  });
  const cid = path.cid;
  const ligne = await getUserSecret(dep.base, uid, cid);
  if (!ligne) throw new HttpError(404, "Connecteur introuvable");
  const res = await testConnector(ligne, { sonde: query.sonde });
  auditer(
    req,
    "llm.connector.test",
    { connector_id: cid, ok: res["ok"] === true, status: res["status"] ?? null },
    res["ok"] === true,
  );
  return res;
}

async function modelesDuConnecteur(dep: DependancesLlm, req: FastifyRequest): Promise<Dict> {
  const uid = utilisateur(req);
  const { path, query } = parseParams(req, { path: CONNECTOR_PATH, query: FRESH_QUERY });
  const cid = path.cid;
  const ligne = await getSecretForUser(dep.base, uid, cid);
  if (!ligne || ligne["enabled"] !== true) throw new HttpError(404, "Connecteur introuvable");
  if (!(await exigerMoteurOuvert(dep.base, uid, connectorKey(cid))))
    throw new HttpError(403, "Serveur non autorisé");
  const type = viewText(ligne, "provider_type");
  const profil = profilDe(type || "generic");
  const out: Dict = {
    connector_id: cid,
    default_model: viewText(ligne, "default_model"),
    provider_type: type,
    router: false,
    statuses: {},
    can_manage: false,
  };
  if (profil.capacites.modelesServisCharges) {
    out["moteur"] = vuePubliqueProfil(profil);
    const servi = await catalogueServi(uid, cid);
    if (servi !== null) return { ...out, ...servi, ...decorate(ligne, servi["models"] as string[]) };
  }
  if (profil.capacites.chargement) {
    const eng = await resolveEngineForUser(uid, connectorKey(cid));
    if (eng !== null) {
      const force = query.fresh;
      const caps = await engineCaps("", { engine: eng, force });
      if (caps.known && caps.modelsApi) {
        const st = await modelStatuses("", force, { engine: eng });
        if (st.size > 0)
          return {
            ...out,
            ok: true,
            status: 200,
            router: true,
            statuses: Object.fromEntries(st),
            can_manage: await canManageModels(dep.base, uid),
            ...decorate(ligne, [...st.keys()]),
          };
      }
    }
  }
  return { ...out, ...(await fetchModels(ligne)) };
}

/** A text column of a connector view, "" when it holds no text. */
function viewText(view: Dict, column: string): string {
  const v = view[column];
  return typeof v === "string" ? v : "";
}

/** Identifiants des modèles annoncés par une santé agrégée (`models_loaded`). */
function idsAnnonces(sante: Dict): string[] {
  const liste = sante["models_loaded"];
  if (!Array.isArray(liste)) return [];
  return liste.flatMap((m: unknown) => {
    const id = estDict(m) ? m["id"] : undefined;
    return typeof id === "string" && id !== "" && id !== "?" ? [id] : [];
  });
}

/** Reachability and status of an aggregated health, as `getLlmHealth` writes them. */
function healthState(health: Dict): { server_reachable: boolean; status: string } {
  const status = health["status"];
  return {
    server_reachable: health["server_reachable"] === true,
    status: typeof status === "string" ? status : "unreachable",
  };
}

/** Modèles d'un connecteur vLLM ou SGLang lus sur le moteur lui-même : tous servis donc en mémoire, fenêtre, cache KV et charge. */
async function catalogueServi(uid: number, cid: number): Promise<Dict | null> {
  const eng = await resolveEngineForUser(uid, connectorKey(cid));
  if (eng === null) return null;
  const sante = await getLlmHealth(eng);
  const ids = idsAnnonces(sante);
  if (sante["server_reachable"] !== true || ids.length === 0) return null;
  const props = estDict(sante["props"]) ? sante["props"] : {};
  return {
    ok: true,
    status: 200,
    models: ids,
    statuses: Object.fromEntries(ids.map((id) => [id, "loaded"])),
    kv_cache: sante["kv_cache"],
    n_ctx: typeof props["n_ctx"] === "number" ? props["n_ctx"] : 0,
    charge: sante["charge"],
  };
}

// ── Modèles du serveur (routes.py) ───────────────────────────────────────────

const CATALOGUE_REFUSE = {
  models: [],
  models_with_status: [],
  models_loaded: [],
  kv_cache: {},
  server_reachable: false,
  status: "forbidden",
  props: {},
  allowed: false,
  can_manage: false,
};

const CATALOGUE_INJOIGNABLE = {
  models: [],
  models_with_status: [],
  models_loaded: [],
  kv_cache: {},
  server_reachable: false,
  status: "unreachable",
  props: {},
};

async function listerModeles(dep: DependancesLlm, req: FastifyRequest, rep: FastifyReply): Promise<unknown> {
  const uid = utilisateur(req);
  const { query } = parseParams(req, { query: { ...ENGINE_QUERY, ...FRESH_QUERY } });
  void rep.headers(SANS_CACHE);
  if ((query.engine || "builtin") !== "builtin") return modelesDuServeur(dep, uid, query.engine, query.fresh);
  if (!(await exigerMoteurOuvert(dep.base, uid, BUILTIN_KEY))) return CATALOGUE_REFUSE;
  ensureModelPoller();
  if (Object.keys(modelCache).length > 0) return modelCache;
  let delai: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      refreshModelCache(),
      new Promise((_ok, ko) => {
        delai = setTimeout(() => ko(new Error("délai dépassé")), reglagesLlm.catalogueInitialMs);
      }),
    ]);
  } catch (e) {
    dep.journal.debug(`[models] refresh timeout au premier appel : ${String(e)}`);
    if (Object.keys(modelCache).length === 0) return CATALOGUE_INJOIGNABLE;
  } finally {
    clearTimeout(delai);
  }
  return modelCache;
}

/** `_connector_models_payload` : même forme que `/api/llm/models` pour un serveur llama.cpp nommé. */
async function modelesDuServeur(
  dep: DependancesLlm,
  uid: number,
  engine: string,
  force: boolean,
): Promise<Dict> {
  const eng = await moteurPour(dep, uid, engine);
  const vide: Dict = {
    engine: eng.key,
    models: [],
    models_with_status: [],
    models_loaded: [],
    kv_cache: {},
    props: {},
    server_reachable: false,
    status: "unreachable",
    router: false,
    can_manage: false,
  };
  if (eng.profil.capacites.modelesServisCharges) return catalogueSansChargement(eng, vide);
  if (!eng.profil.capacites.chargement) return { ...vide, status: "unsupported" };
  const caps = await engineCaps("", { engine: eng, force });
  if (!caps.known) return vide;
  const st = caps.modelsApi ? await modelStatuses("", force, { engine: eng }) : new Map<string, string>();
  const out: Dict = {
    ...vide,
    server_reachable: true,
    status: "ok",
    router: caps.modelsApi,
    can_manage: caps.modelsApi && (await canManageModels(dep.base, uid)),
  };
  if (st.size > 0) {
    out["models"] = [...st.keys()];
    out["models_with_status"] = [...st].map(([id, status]) => ({ id, status }));
    out["models_loaded"] = [...st].filter(([, v]) => v === "loaded").map(([m]) => m);
  }
  return out;
}

/** Même forme que l'intégré pour un moteur qui sert ce qu'il annonce (vLLM, SGLang) : son `/v1/models`, sa santé, ses métriques. */
async function catalogueSansChargement(eng: EngineRef, vide: Dict): Promise<Dict> {
  const sante = await getLlmHealth(eng);
  const ids = idsAnnonces(sante);
  return {
    ...vide,
    ...healthState(sante),
    models: ids,
    models_with_status: ids.map((id) => ({ id, status: "loaded" })),
    models_loaded: ids,
    kv_cache: sante["kv_cache"],
    props: estDict(sante["props"]) ? sante["props"] : {},
    charge: sante["charge"],
    moteur: sante["moteur"],
  };
}

/** Propriétés d'un modèle d'après `/v1/models` (`max_model_len` de vLLM, SGLang) et les informations du moteur ; jamais la clé d'API. */
async function proprietesAnnoncees(eng: EngineRef, modelId: string): Promise<Dict> {
  const data = await llamaGet(eng.profil.chemins.modeles, 5.0, { engine: eng });
  const entrees = estDict(data) && Array.isArray(data["data"]) ? data["data"].filter(estDict) : [];
  const entree =
    entrees.find((m) => m["id"] === modelId || m["root"] === modelId) ?? (entrees.length ? entrees[0] : null);
  if (!estDict(entree)) throw new HttpError(404, "Could not retrieve model properties");
  const inf = await infosServeur(eng);
  const n = contexteAnnonce(data, modelId);
  return {
    ...entree,
    moteur: eng.profil.libelle,
    ...(inf.version ? { version: inf.version } : {}),
    ...(n > 0 ? { n_ctx: n } : {}),
    ...(inf.maxRequetes ? { max_running_requests: inf.maxRequetes } : {}),
  };
}

/** `GET /api/llm/models/{model_id:path}/…` : le joker de Starlette est gourmand, le suffixe se lit à la fin. */
async function routeModele(dep: DependancesLlm, req: FastifyRequest, rep: FastifyReply): Promise<unknown> {
  const { path, query } = parseParams(req, {
    path: { "*": textParam() },
    query: { ...ENGINE_QUERY, task: textParam().default("chat"), degraded: boolParam().default(false) },
  });
  const chemin = path["*"];
  if (chemin.endsWith("/props"))
    return proprietes(dep, req, rep, chemin.slice(0, -"/props".length), query.engine);
  if (chemin.endsWith("/effective-params"))
    return parametresEffectifs(dep, req, rep, chemin.slice(0, -"/effective-params".length), query);
  throw new HttpError(404, "Not Found");
}

/** An engine reply that holds properties: an object with at least one key. */
function holdsProperties(reply: unknown): reply is Dict {
  return estDict(reply) && Object.keys(reply).length > 0;
}

/** The properties an engine reply holds, `null` when it holds none. */
function propertiesOf(reply: unknown): Dict | null {
  return holdsProperties(reply) ? reply : null;
}

async function proprietes(
  dep: DependancesLlm,
  req: FastifyRequest,
  rep: FastifyReply,
  modelId: string,
  engine: string,
): Promise<unknown> {
  const uid = utilisateur(req);
  const eng = await moteurPour(dep, uid, engine);
  void rep.headers(SANS_CACHE);
  if (eng.profil.capacites.contexte === "modeles") return proprietesAnnoncees(eng, modelId);
  if (!eng.isBuiltin) {
    if (!eng.profil.capacites.props) throw new HttpError(404, "Propriétés indisponibles pour ce serveur");
    const props = await llamaGet(`/props?model=${encodeURIComponent(modelId)}&autoload=false`, 5.0, {
      engine: eng,
    });
    if (!holdsProperties(props)) throw new HttpError(404, "Could not retrieve model properties");
    return props;
  }
  if (!estModeleLocal(modelId))
    throw new HttpError(404, "Modèle non local (connecteur) — /props indisponible");
  const base = llamaBaseUrl();
  const client = getAdminClient();
  let resultat: Dict | null = null;
  const sansCharger = (await autoloadSuffix()) !== "";
  const params: Record<string, string> = { model: modelId };
  if (sansCharger) params["autoload"] = "false";
  try {
    const r = await client.get(`${base}/props`, { timeout: 5.0, params });
    if (r.statusCode === 200) resultat = propertiesOf(r.json());
    else if (sansCharger && r.statusCode === 400) throw new HttpError(409, "Modèle non chargé");
  } catch (e) {
    if (e instanceof HttpError) throw e;
  }
  if (resultat === null) {
    try {
      const r = await client.get(`${base}/props`, { timeout: 5.0 });
      if (r.statusCode === 200) resultat = propertiesOf(r.json());
    } catch {
      resultat = null;
    }
  }
  if (resultat === null) {
    try {
      const r = await client.get(`${base}/v1/models`, { timeout: 5.0 });
      if (r.statusCode === 200) {
        const modeles = parseModelList(r.json()) ?? [];
        const entree = modeles.find((m) => m.id === modelId) ?? modeles[0];
        if (entree !== undefined && estDict(entree.raw)) resultat = { openai_compat: true, ...entree.raw };
      }
    } catch {
      resultat = null;
    }
  }
  if (resultat === null) throw new HttpError(404, "Could not retrieve model properties");
  return resultat;
}

async function parametresEffectifs(
  dep: DependancesLlm,
  req: FastifyRequest,
  rep: FastifyReply,
  modelId: string,
  query: { readonly engine: string; readonly task: string; readonly degraded: boolean },
): Promise<unknown> {
  const uid = utilisateur(req);
  const task = query.task;
  if (!TACHES.includes(task)) throw new HttpError(400, `task invalide : ${task}`);
  const eng = await moteurPour(dep, uid, query.engine);
  void rep.headers(SANS_CACHE);
  const degrade = query.degraded;
  const resoudre = async (moteur: EngineRef | null): Promise<Dict> => {
    try {
      return await useEngine(moteur, () => describeEffectiveParams(modelId, task));
    } catch (e) {
      throw new HttpError(500, `Erreur résolution params : ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const moteur = eng.isBuiltin ? null : eng;
  const sansReseau = degrade || (eng.isBuiltin ? !estModeleLocal(modelId) : !eng.profil.capacites.props);
  const vue = sansReseau
    ? await avecReflexionRenvoyee(eng, describeEffectiveParamsDegraded(modelId, task, eng.providerType))
    : eng.isBuiltin
      ? await avecReflexionRenvoyee(eng, await resoudre(null))
      : await resoudre(eng);
  // Un modèle local non chargé n'est pas sondé (lire sa fenêtre le chargerait) ; `/v1/models` se lit sans risque.
  const sonder = !sansReseau || eng.profil.capacites.contexte === "modeles";
  return { ...vue, context_window: await fenetreDuCompte(dep, uid, moteur, sonder ? modelId : null) };
}

/** Réserve, marge et point de compaction de ce compte pour la fenêtre du modèle (0 si inconnue). */
async function fenetreDuCompte(
  dep: DependancesLlm,
  uid: number,
  moteur: EngineRef | null,
  modelId: string | null,
): Promise<ResumeFenetre> {
  let ctx = 0;
  if (modelId) {
    try {
      ctx = await useEngine(moteur, () => getModelContextSize(modelId));
    } catch {
      ctx = 0;
    }
  }
  const settings = await readUserSettings(dep.base, uid);
  return resumeFenetre(ctx, resolveThreshold(settings), compactionActive(settings));
}

/** Moteur qui rend la réflexion des tours d'outils (SGLang) : « Raisonnement conservé » offert si un parseur de réflexion la sépare, éteint par défaut. */
export async function avecReflexionRenvoyee(eng: EngineRef, d: Dict): Promise<Dict> {
  if (!eng.profil.capacites.reflexionRenvoyee) return d;
  return {
    ...d,
    supports_preserve_reasoning: await reflexionConservable(eng),
    preserve_reasoning_default: false,
  };
}

// ── Cycle de vie ─────────────────────────────────────────────────────────────

/** The error a load or unload result names: its text, or the engine's error object as JSON. */
function errorText(error: unknown): string {
  return typeof error === "string" ? error : (JSON.stringify(error) ?? "?");
}

async function chargerModele(dep: DependancesLlm, req: FastifyRequest): Promise<Dict> {
  const uid = utilisateur(req);
  const nom = await nomDe(dep, uid);
  const { query } = parseParams(req, { query: ENGINE_QUERY });
  const data = parseBody(req, schemaCorpsChargementModele);
  const modelPath = data.model_path.trim();
  if (!modelPath) throw new HttpError(400, "model_path requis");
  const eng = await moteurPour(dep, uid, data.engine || query.engine);
  await exigerGestion(dep, uid);
  if (!eng.profil.capacites.chargement) return sansChargement(eng);
  if (!eng.isBuiltin) return chargerSurConnecteur(dep, eng, modelPath, nom);
  diffuserLog(`[LLM] Chargement modèle: ${modelPath} (par ${nom})`, "INFO");
  const tenu = await tenirModele(eng, modelPath);
  let resultat: Dict;
  let message: string;
  let niveau: string;
  try {
    const libre = await waitForSlotsIdle(300.0, 2.0);
    if (!libre)
      diffuserLog(
        `[LLM] Timeout attente slots avant chargement de ${modelPath} — chargement forcé`,
        "WARNING",
      );
    resultat = await loadLlmModel(modelPath);
    if (resultat["ok"] === true) {
      CURRENT_LOADED_MODELS.add(modelPath);
      setLoadedModelCache(modelPath);
      await refreshModelsEverywhere();
      dep.logMetric?.("model_load", 1, { model: modelPath, user: nom });
      [message, niveau] = [`[LLM] Modèle chargé: ${modelPath}`, "INFO"];
    } else [message, niveau] = [`[LLM] Échec: ${errorText(resultat["error"])}`, "ERROR"];
  } finally {
    tenu.release();
  }
  diffuserLog(message, niveau);
  return resultat;
}

/** `_connector_load` : exclusivité de modèle DE CE SERVEUR tenue pendant le changement, sans toucher aux miroirs de l'intégré. */
async function chargerSurConnecteur(
  dep: DependancesLlm,
  eng: EngineRef,
  modelPath: string,
  nom: string,
): Promise<Dict> {
  const tenu = await tenirModele(eng, modelPath);
  let resultat: Dict;
  try {
    resultat = await useEngine(eng, async () => {
      await waitForSlotsIdle(300.0, 2.0);
      return loadLlmModel(modelPath);
    });
  } finally {
    tenu.release();
  }
  invalidateStatuses(eng);
  dep.journal.info(
    `[LLM] chargement ${modelPath} sur ${eng.key} (par ${nom}) → ${resultat["ok"] === true ? "ok" : errorText(resultat["error"])}`,
  );
  if (resultat["ok"] === true)
    dep.logMetric?.("model_load", 1, { model: modelPath, user: nom, engine: eng.key });
  return resultat;
}

async function dechargerModele(dep: DependancesLlm, req: FastifyRequest): Promise<Dict> {
  const uid = utilisateur(req);
  const nom = await nomDe(dep, uid);
  const { query } = parseParams(req, { query: ENGINE_QUERY });
  const data = parseBody(req, schemaCorpsDechargementModele);
  const modelId = data.model_id.trim();
  if (!modelId) throw new HttpError(400, "model_id requis");
  const eng = await moteurPour(dep, uid, data.engine || query.engine);
  await exigerGestion(dep, uid);
  const force = data.force ?? false;
  if (!eng.profil.capacites.chargement) return sansChargement(eng);
  if (!eng.isBuiltin) return dechargerSurConnecteur(dep, eng, modelId, nom, force);
  if (!force) {
    const etat = occupation(eng);
    if (etat.active_count > 0) {
      const occupe = etat.current_model || "?";
      dep.journal.warn(
        `[LLM] déchargement de ${modelId} refusé (par ${nom}) : ${etat.active_count} génération(s) en cours sur ${occupe}`,
      );
      return refusOccupe(occupe, etat.active_count);
    }
  }
  diffuserLog(`[LLM] Attente fin des requêtes avant déchargement de ${modelId} (par ${nom})…`, "INFO");
  if (!(await waitForSlotsIdle(300.0, 2.0)))
    diffuserLog(`[LLM] Timeout attente slots pour ${modelId} — déchargement forcé`, "WARNING");
  const resultat = await unloadLlmModel(modelId);
  if (resultat["ok"] === true) {
    CURRENT_LOADED_MODELS.delete(modelId);
    setLoadedModelCache(null);
    await refreshModelsEverywhere();
    dep.logMetric?.("model_unload", 1, { model: modelId, user: nom });
    diffuserLog(`[LLM] Modèle déchargé: ${modelId}`, "WARNING");
  }
  return resultat;
}

/** Chargement demandé à un moteur qui n'en a pas (vLLM, SGLang : modèle choisi au lancement du serveur). */
function sansChargement(eng: EngineRef): Dict {
  if (!eng.profil.capacites.modelesServisCharges)
    return { ok: false, error: "Serveur sans gestion de modèles." };
  return {
    ok: false,
    error: `${eng.profil.libelle} ne charge ni ne décharge de modèle : le modèle est choisi au lancement du serveur.`,
  };
}

function refusOccupe(occupe: string, actifs: number): Dict {
  return {
    ok: false,
    error: `Génération en cours sur « ${occupe} » — déchargement refusé`,
    busy_model: occupe,
    active_count: actifs,
  };
}

async function dechargerSurConnecteur(
  dep: DependancesLlm,
  eng: EngineRef,
  modelId: string,
  nom: string,
  force: boolean,
): Promise<Dict> {
  if (!force) {
    const etat = occupation(eng);
    if (etat.active_count > 0) return refusOccupe(etat.current_model || "?", etat.active_count);
  }
  const resultat = await useEngine(eng, async () => {
    await waitForSlotsIdle(300.0, 2.0);
    return unloadLlmModel(modelId);
  });
  invalidateStatuses(eng);
  dep.journal.info(
    `[LLM] déchargement ${modelId} sur ${eng.key} (par ${nom}) → ${resultat["ok"] === true ? "ok" : errorText(resultat["error"])}`,
  );
  if (resultat["ok"] === true)
    dep.logMetric?.("model_unload", 1, { model: modelId, user: nom, engine: eng.key });
  return resultat;
}

const ENTETES_PROGRESSION = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-cache",
  "x-accel-buffering": "no",
};

/** Progression réelle d'un chargement en SSE (décorative) : `{"supported": false}` pour un moteur ancien, sinon les étapes puis `done`. */
async function progressionChargement(
  dep: DependancesLlm,
  req: FastifyRequest,
  rep: FastifyReply,
): Promise<void> {
  const uid = utilisateur(req);
  const { query } = parseParams(req, { query: { ...ENGINE_QUERY, model_id: textParam().default("") } });
  const modelId = query.model_id.trim();
  if (!modelId) throw new HttpError(400, "model_id requis");
  const eng = await moteurPour(dep, uid, query.engine);
  const caps = eng.isBuiltin ? await engineCaps() : await engineCaps("", { engine: eng });
  const sortie = ouvrirFlux(rep, ENTETES_PROGRESSION, dep.arret);
  const fin = new AbortController();
  try {
    if (!caps.modelsSse) {
      await sortie.ecrire('data: {"supported": false}\n\n');
      return;
    }
    const file = new FileAttente<Dict | null>(64);
    let charge: boolean | null = null;
    let termine = false;
    const suivi = useEngine(eng.isBuiltin ? null : eng, () =>
      watchLoad(
        modelId,
        "",
        (stage, pct, stages) => {
          file.deposer({
            pct,
            stage: stage || "",
            stages: stages || [],
          });
        },
        { timeoutS: 600.0, signal: fin.signal },
      ),
    )
      .then((v) => {
        charge = v;
      })
      .catch((e: unknown) => warnThrottled("[llm] model load watch failed", e))
      .finally(() => {
        termine = true;
        file.deposer(null);
      });
    void suivi;
    const debut = performance.now();
    for (;;) {
      if (termine && file.taille === 0) break;
      const element = await file.prendre(15_000, sortie.signal);
      if (element === ABANDON) return;
      if (element === DELAI) {
        if (sortie.signal.aborted) return;
        if (performance.now() - debut > 620_000) break;
        await sortie.ecrire(": ping\n\n");
        continue;
      }
      if (element === null) break;
      await sortie.ecrire(`data: ${JSON.stringify(element)}\n\n`);
      if (sortie.signal.aborted) return;
    }
    await sortie.ecrire(`data: ${JSON.stringify({ done: true, loaded: charge })}\n\n`);
  } finally {
    fin.abort();
    sortie.fermer();
  }
}

// ── Infill (sous l'ordonnanceur) et file ────────────────────────────────────

async function infill(dep: DependancesLlm, req: FastifyRequest): Promise<unknown> {
  const uid = utilisateur(req);
  await nomDe(dep, uid);
  await moteurPour(dep, uid, BUILTIN_KEY);
  const data = parseBody(req, schemaCorpsInfill);
  const prefixe = data.input_prefix ?? "";
  const suffixe = data.input_suffix ?? "";
  const modele = (data.model ?? "").trim() || null;
  if (!prefixe && !suffixe) throw new HttpError(400, "input_prefix ou input_suffix requis");
  try {
    return await avecLLM(
      builtinEngine(),
      modele,
      "high",
      AbortSignal.timeout(reglagesLlm.infillAttenteMaxS * 1000),
      () => llmInfill(prefixe, suffixe, modele),
    );
  } catch (e) {
    if (e instanceof LLMCircuitOpen) return { ok: false, error: e.message };
    if (e instanceof LLMQueueAborted)
      return { ok: false, error: "Modèle occupé par une autre génération — réessayez plus tard." };
    throw e;
  }
}

const ENTETES_FILE = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-cache, no-transform",
  "x-accel-buffering": "no",
  connection: "keep-alive",
};

/** Instantané de la charge du serveur intégré (`LLM_SEMAPHORE.get_stats()`). */
export function instantaneDuProcess(): Dict {
  return instantaneFile(ordonnanceur().stats(BUILTIN_KEY), Date.now() / 1000);
}

async function fluxFile(
  dep: DependancesLlm,
  diffuseur: DiffuseurFile,
  req: FastifyRequest,
  rep: FastifyReply,
): Promise<void> {
  const uid = utilisateur(req);
  dep.journal.info(`[queue-status/stream] subscribe uid=${uid}`);
  const loginTs = req.session.get("_login_ts");
  const sid = req.session.get("_sid");
  const meta = metaSession(req.session);
  const sortie = ouvrirFlux(rep, ENTETES_FILE, dep.arret);
  const sessionStillValid = guardRevalidation(
    () => revaliderFlux(dep.auth, uid, loginTs, sid, meta),
    "[queue-status/stream]",
  );
  const file = diffuseur.abonner();
  let controle = performance.now();
  try {
    while (!sortie.signal.aborted) {
      if (performance.now() - controle >= reglagesLlm.revalidationMs) {
        controle = performance.now();
        if (!(await sessionStillValid())) {
          await sortie.ecrire('data: {"type": "session_expired"}\n\n');
          break;
        }
      }
      const element = await file.prendre(reglagesLlm.keepaliveMs, sortie.signal);
      if (element === ABANDON) break;
      if (element === DELAI) {
        await sortie.ecrire(": keep-alive\n\n");
        continue;
      }
      await sortie.ecrire(`data: ${JSON.stringify(element)}\n\n`);
    }
  } finally {
    diffuseur.desabonner(file);
    sortie.fermer();
    dep.journal.info(`[queue-status/stream] unsubscribed uid=${uid}`);
  }
}

export function creerFamilleLlm(dep: DependancesLlm): Famille {
  const diffuseur = new DiffuseurFile(instantaneDuProcess, dep.journal);
  const route = (
    methode: "GET" | "POST" | "PUT" | "DELETE",
    chemin: string,
    traiter: (req: FastifyRequest, rep: FastifyReply) => unknown,
  ) => ({
    methode,
    chemin,
    processus: ["main"] as const,
    acces: "session" as const,
    traiter,
  });
  return {
    nom: "llm",
    routes: [
      route("GET", "/api/llm/connectors", (req) => listerConnecteurs(dep, req)),
      route("POST", "/api/llm/connectors", (req) => creerConnecteur(dep, req)),
      route("PUT", "/api/llm/connectors/:cid", (req) => modifierConnecteur(dep, req)),
      route("DELETE", "/api/llm/connectors/:cid", (req) => supprimerConnecteur(dep, req)),
      route("POST", "/api/llm/connectors/:cid/test", (req) => testerConnecteur(dep, req)),
      route("GET", "/api/llm/connectors/:cid/models", (req) => modelesDuConnecteur(dep, req)),
      route("GET", "/api/llm/models", (req, rep) => listerModeles(dep, req, rep)),
      route("GET", "/api/llm/models/*", (req, rep) => routeModele(dep, req, rep)),
      route("GET", "/api/llm/health", async (req, rep) => {
        utilisateur(req);
        const sante = await getLlmHealth();
        void rep.headers(SANS_CACHE);
        return sante;
      }),
      route("POST", "/api/llm/models/load", (req) => chargerModele(dep, req)),
      route("GET", "/api/llm/models/load-progress", (req, rep) => progressionChargement(dep, req, rep)),
      route("POST", "/api/llm/models/unload", (req) => dechargerModele(dep, req)),
      route("POST", "/api/llm/infill", (req) => infill(dep, req)),
      route("GET", "/api/llm/queue-status", (req, rep) => {
        utilisateur(req);
        void rep.headers(SANS_CACHE);
        return instantaneDuProcess();
      }),
      route("GET", "/api/llm/queue-status/stream", (req, rep) => fluxFile(dep, diffuseur, req, rep)),
    ],
  };
}

export const module: CoreModule = {
  name: "llm",
  busHooks: () => ({
    canSeeModels: peutVoirModeles,
    onStreamOpen: surOuvertureFlux,
    onModelsRefresh: rafraichirModeles,
  }),
  wire: {
    jobs: (ctx) => {
      brancherLlm(ctx.base);
      brancherDiffusionLlm({ systemEvents: ctx.events.systemEvents, versMain: ctx.events.versMain });
    },
  },
  routes: (ctx) =>
    creerFamilleLlm({
      base: ctx.base,
      auth: ctx.auth,
      journal: ctx.journal.child({ domaine: "llm" }),
      arret: ctx.cycle.signalArret,
    }),
};

/** Stops the model probe with the process: after the desktop agents are registered to stop, before the bus. */
export const probe: CoreModule = {
  name: "llm-probe",
  wire: {
    relay: (ctx) =>
      ctx.cycle.signalArret.addEventListener("abort", () => arreterSondeModeles(), { once: true }),
  },
};

// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-llm.ts — `/api/admin` du moteur LLM : connecteurs partagés et liste blanche, capacités et mode d'ordonnancement, trafic capturé (shared_infra/routes/admin/llm_connectors.py, llm.py, llm_traffic.py). */
import { bestEffort, HttpError, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  schemaCorpsConnecteurPartage,
  schemaCorpsFournisseursAutorises,
  schemaCorpsMajConnecteurPartage,
  schemaCorpsModeOrdonnancement,
} from "@elpis/contracts";
import { config, liveConfigValue } from "@elpis/config";
import type { Base } from "@elpis/db";
import { intParam, parseBody, parseParams, textParam } from "@elpis/http";
import type { FastifyReply, FastifyRequest } from "fastify";

import { modifierConfigJson } from "./config-sous-verrou";
import { sectionDict } from "./securite";
import { clearLlmCalls, getLlmCall, listLlmCalls } from "./trafic-llm";
import type { Journal } from "../journal";
import { auditerRequete } from "../audit-log/auditer";
import { connectorKey, purgeEngineKey } from "../llm/acces-moteurs";
import { detectLlamaCapabilities, getLlamaCapabilities, resolveSchedulingMode } from "../llm/capacites";
import {
  allowedProviderTypes,
  champsDeCreation,
  champsDeLimites,
  cloudProviderTypes,
  createConnector,
  deleteSharedConnector,
  getSharedSecret,
  listSharedConnectors,
  nettoyer,
  presetsPublics,
  PROVIDER_PRESETS,
  updateSharedConnector,
} from "../llm/connecteurs";
import type { ChampsMiseAJour } from "../llm/connecteurs";
import { refusEcritureCle } from "../llm/cle-coffre";
import { invalidateCache as oublierFenetres } from "../llm/fenetre-contexte";
import { testConnector } from "../llm/providers/decouverte";
import { invalidate as oublierCapacites } from "../llm/providers/llama-capacites";
import { invalidateStatuses } from "../llm/providers/llama-modeles";
import { builtinEngine } from "../llm/moteurs";
import { oublierServeur } from "../llm/scheduler/process";
import { dernierRapportIntegre, sonderMoteur } from "../llm/sonde-moteur";
import type { DefinitionRoute, Famille, Traitement } from "../routes";
import { exigerLectureConsole } from "./garde-console";
import { acteurDe } from "../secrets/routes";
import type { CoreModule } from "../core-module";

export interface DependancesAdminLlm {
  readonly base: Base;
  readonly journal: Journal;
}

const SANS_CACHE = { "cache-control": "no-cache" } as const;

function route(
  methode: DefinitionRoute["methode"],
  chemin: string,
  acces: "admin" | "staff",
  traiter: Traitement,
): DefinitionRoute {
  return { methode, chemin, processus: ["admin"], acces, traiter };
}

export function auditer(req: FastifyRequest, action: string, details: Dict, reussi = true): void {
  auditerRequete(req, action, details, reussi ? {} : { issue: "failure" });
}

/** Échec d'écriture d'un connecteur : refus du coffre avec son statut, sinon 503 ; jamais la valeur de la clé. */
export function refusStockage(prefixe: string, e: unknown): HttpError {
  const refus = refusEcritureCle(e);
  if (refus !== null) return new HttpError(refus.statut, `${prefixe} : ${refus.message}`);
  return new HttpError(503, `${prefixe} : ${safeSlice(e instanceof Error ? e.message : String(e), 0, 160)}`);
}

/** Liste blanche relue sur la config (`_allowed_provider_types`). */
function autorises(): string[] {
  return allowedProviderTypes();
}

/** `_forget_engine` : ordonnanceur du serveur, capacités sondées et inventaire des modèles oubliés dans CE process. */
function oublierMoteur(cid: number): void {
  bestEffort("[admin] engine scheduler forget", () => oublierServeur(connectorKey(cid)));
  oublierCapacites();
  invalidateStatuses();
}

// ── Connecteurs partagés (llm_connectors.py) ────────────────────────────────

async function listerConnecteurs(dep: DependancesAdminLlm): Promise<Dict> {
  return {
    connectors: await listSharedConnectors(dep.base),
    presets: presetsPublics(),
    all_provider_types: Object.keys(PROVIDER_PRESETS),
  };
}

async function creerConnecteur(dep: DependancesAdminLlm, req: FastifyRequest): Promise<Dict> {
  const data = parseBody(req, schemaCorpsConnecteurPartage);
  const champs = champsDeCreation(data, true, autorises);
  const apiKey = (data.api_key ?? "").trim();
  let cid: number;
  try {
    cid = await createConnector(
      dep.base,
      {
        scope: "shared",
        owner_user_id: null,
        api_key: apiKey,
        provider_type: champs["provider_type"] as string,
        wire: champs["wire"] as string,
        base_url: champs["base_url"] as string,
        label: champs["label"] as string,
        default_model: champs["default_model"] as string,
        models_json: champs["models_json"] as string,
        context_window: champs["context_window"],
        max_models: champs["max_models"],
        max_concurrency: champs["max_concurrency"],
      },
      acteurDe(req),
    );
  } catch (e) {
    throw refusStockage("Stockage impossible", e);
  }
  auditer(req, "llm.connector.create", {
    connector_id: cid,
    provider_type: champs["provider_type"],
    scope: "shared",
  });
  oublierFenetres();
  return { ok: true, id: cid };
}

async function modifierConnecteur(dep: DependancesAdminLlm, req: FastifyRequest): Promise<Dict> {
  const { cid } = parseParams(req, { path: { cid: intParam() } }).path;
  const data = parseBody(req, schemaCorpsMajConnecteurPartage);
  const champs: ChampsMiseAJour = {};
  for (const k of ["label", "base_url", "default_model", "models_json"] as const)
    if (data[k] !== undefined) champs[k] = nettoyer(data[k], k === "models_json" ? 4000 : 500);
  if (data.enabled !== undefined) champs.enabled = data.enabled;
  const cle = (data.api_key ?? "").trim();
  if (cle) champs.api_key = cle;
  Object.assign(champs, champsDeLimites(data));
  let ok: boolean;
  try {
    ok = await updateSharedConnector(dep.base, cid, champs, acteurDe(req));
  } catch (e) {
    throw refusStockage("Mise à jour impossible", e);
  }
  if (!ok) throw new HttpError(404, "Connecteur introuvable ou rien à modifier");
  auditer(req, "llm.connector.update", { connector_id: cid, scope: "shared" });
  oublierFenetres();
  oublierMoteur(cid);
  return { ok: true };
}

async function supprimerConnecteur(dep: DependancesAdminLlm, req: FastifyRequest): Promise<Dict> {
  const { cid } = parseParams(req, { path: { cid: intParam() } }).path;
  if (!(await deleteSharedConnector(dep.base, cid, acteurDe(req))))
    throw new HttpError(404, "Connecteur introuvable");
  oublierServeur(connectorKey(cid));
  const purgees = await purgeEngineKey(dep.base, connectorKey(cid));
  auditer(req, "llm.connector.delete", {
    connector_id: cid,
    scope: "shared",
    access_lists_purged: purgees,
  });
  oublierFenetres();
  oublierMoteur(cid);
  return { ok: true };
}

async function testerConnecteur(dep: DependancesAdminLlm, req: FastifyRequest): Promise<Dict> {
  const { path, query } = parseParams(req, {
    path: { cid: intParam() },
    query: { sonde: textParam().optional() },
  });
  const ligne = await getSharedSecret(dep.base, path.cid);
  if (!ligne) throw new HttpError(404, "Connecteur introuvable");
  return testConnector(ligne, { sonde: query.sonde === "1" || query.sonde === "true" });
}

async function definirAutorises(req: FastifyRequest): Promise<Dict> {
  const { allowed } = parseBody(req, schemaCorpsFournisseursAutorises);
  const nuage = new Set(cloudProviderTypes());
  const permis = allowed.filter((p) => nuage.has(p));
  await modifierConfigJson((cfg) => {
    sectionDict(cfg, "llm")["allowed_provider_types"] = permis;
  });
  auditer(req, "llm.allowed_providers.set", { allowed: permis });
  return { ok: true, allowed: permis };
}

// ── Capacités et mode d'ordonnancement (llm.py) ─────────────────────────────

function capacites(rep: FastifyReply): Dict {
  void rep.headers(SANS_CACHE);
  return {
    capabilities: getLlamaCapabilities(),
    configured_mode: liveConfigValue("llm.scheduling_mode", config.LLM_SCHEDULING_MODE),
    effective_mode: resolveSchedulingMode(),
  };
}

async function sonderCapacites(rep: FastifyReply): Promise<Dict> {
  const caps = await detectLlamaCapabilities(3.0);
  void rep.headers(SANS_CACHE);
  return { capabilities: caps };
}

/** Moteur intégré : dernier rapport de ce process, sinon une sonde sans génération. */
async function rapportIntegre(rep: FastifyReply): Promise<Dict> {
  const rapport = dernierRapportIntegre() ?? (await sonderMoteur(builtinEngine()));
  void rep.headers(SANS_CACHE);
  return { rapport };
}

/** Bouton « Tester » : sonde complète du moteur intégré, complétion d'un jeton comprise (jetons en cache de vLLM). */
async function testerIntegre(req: FastifyRequest, rep: FastifyReply): Promise<Dict> {
  const rapport = await sonderMoteur(builtinEngine(), { generation: true });
  auditer(req, "llm.engine.test", { type: rapport.type, joignable: rapport.joignable }, !!rapport.joignable);
  void rep.headers(SANS_CACHE);
  return { rapport };
}

async function changerMode(dep: DependancesAdminLlm, req: FastifyRequest): Promise<Dict> {
  const { mode } = parseBody(req, schemaCorpsModeOrdonnancement);
  config.LLM_SCHEDULING_MODE = mode;
  try {
    await modifierConfigJson((cfg) => {
      sectionDict(cfg, "llm")["scheduling_mode"] = mode;
    });
  } catch (e) {
    dep.journal.warn(
      `[admin] persist scheduling_mode échoué : ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  return { configured_mode: mode, effective_mode: resolveSchedulingMode() };
}

// ── Trafic LLM (llm_traffic.py) ──────────────────────────────────────────────

async function trafic(dep: DependancesAdminLlm, req: FastifyRequest, rep: FastifyReply): Promise<Dict> {
  const { query } = parseParams(req, {
    query: {
      limit: intParam().default(100),
      user_id: intParam().optional(),
      model: textParam().optional(),
      status: textParam().optional(),
      chat_id: textParam().optional(),
    },
  });
  const appels = await listLlmCalls(dep.base, {
    limit: query.limit,
    user_id: query.user_id ?? null,
    model: query.model ?? null,
    status: query.status ?? null,
    chat_id: query.chat_id ?? null,
  });
  void rep.headers(SANS_CACHE);
  return {
    calls: appels,
    count: appels.length,
    enabled: config.LLM_DEBUG_ENABLED,
    max_entries: config.LLM_DEBUG_MAX_ENTRIES,
  };
}

async function detailTrafic(dep: DependancesAdminLlm, req: FastifyRequest, rep: FastifyReply): Promise<Dict> {
  exigerLectureConsole(req);
  const { call_id: id } = parseParams(req, { path: { call_id: intParam() } }).path;
  const ligne = await getLlmCall(dep.base, id);
  if (ligne === null) throw new HttpError(404, "échange introuvable");
  auditerRequete(req, "admin.llm_traffic.read", { call_id: id });
  void rep.headers(SANS_CACHE);
  return ligne;
}

export function creerFamilleAdminLlm(dep: DependancesAdminLlm): Famille {
  return {
    nom: "admin-llm",
    routes: [
      route("GET", "/api/admin/llm/connectors", "admin", () => listerConnecteurs(dep)),
      route("POST", "/api/admin/llm/connectors", "admin", (req) => creerConnecteur(dep, req)),
      route("PUT", "/api/admin/llm/connectors/:cid", "admin", (req) => modifierConnecteur(dep, req)),
      route("DELETE", "/api/admin/llm/connectors/:cid", "admin", (req) => supprimerConnecteur(dep, req)),
      route("POST", "/api/admin/llm/connectors/:cid/test", "admin", (req) => testerConnecteur(dep, req)),
      route("GET", "/api/admin/llm/allowed-providers", "admin", () => ({
        allowed: autorises(),
        cloud_provider_types: cloudProviderTypes(),
        presets: presetsPublics(),
      })),
      route("PUT", "/api/admin/llm/allowed-providers", "admin", (req) => definirAutorises(req)),
      route("GET", "/api/admin/llm/engine", "admin", (_req, rep) => rapportIntegre(rep)),
      route("POST", "/api/admin/llm/engine/test", "admin", (req, rep) => testerIntegre(req, rep)),
      route("GET", "/api/admin/llm-capabilities", "staff", (_req, rep) => capacites(rep)),
      route("POST", "/api/admin/llm-capabilities/probe", "admin", (_req, rep) => sonderCapacites(rep)),
      route("POST", "/api/admin/llm-scheduling-mode", "admin", (req) => changerMode(dep, req)),
      route("GET", "/api/admin/llm-traffic", "admin", (req, rep) => trafic(dep, req, rep)),
      route("GET", "/api/admin/llm-traffic/:call_id([0-9]+)", "admin", (req, rep) =>
        detailTrafic(dep, req, rep),
      ),
      route("DELETE", "/api/admin/llm-traffic", "admin", async (req) => {
        const deleted = await clearLlmCalls(dep.base);
        auditerRequete(req, "admin.llm_traffic.delete", { deleted });
        return { ok: true, deleted };
      }),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-llm",
  routes: (ctx) => creerFamilleAdminLlm({ base: ctx.base, journal: ctx.journal.child({ domaine: "admin" }) }),
};

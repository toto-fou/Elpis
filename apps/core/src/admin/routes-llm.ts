// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-llm.ts — `/api/admin` of the LLM engine: shared connectors, the engine tried where it is typed, captured traffic. */
import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  schemaCorpsConnecteurPartage,
  schemaCorpsMajConnecteurPartage,
  schemaCorpsSondeMoteur,
} from "@elpis/contracts";
import { config } from "@elpis/config";
import type { Base } from "@elpis/db";
import { intParam, parseBody, parseParams, textParam } from "@elpis/http";
import type { FastifyReply, FastifyRequest } from "fastify";

import { diffConfig } from "./config-diff";
import { clearLlmCalls, getLlmCall, listLlmCalls } from "./trafic-llm";
import { forgetEngineRules } from "../accounts/rights";
import { auditerRequete, requestActor } from "../audit-log/auditer";
import {
  champsDeCreation,
  champsDeLimites,
  deleteSharedConnector,
  getSharedSecret,
  listSharedConnectors,
  nettoyer,
  presetsPublics,
  providerFields,
  updateSharedConnector,
} from "../llm/connecteurs";
import type { ChampsMiseAJour } from "../llm/connecteurs";
import { addConnector } from "../llm/connector-creation";
import { probeEngine } from "../llm/engine-probe";
import type { TypedEngine } from "../llm/engine-probe";
import { refusStockage } from "../llm/cle-coffre";
import { invalidateCache as oublierFenetres } from "../llm/fenetre-contexte";
import { invalidate as oublierCapacites } from "../llm/providers/llama-capacites";
import { invalidateStatuses } from "../llm/providers/llama-modeles";
import { BUILTIN_KEY, connectorKey, parseEngineKey } from "../llm/moteurs";
import { t } from "../language";
import { relireMoteurIntegre } from "../llm/relecture-moteur";
import { routesOf } from "../routes";
import { exactHttpOrigin } from "../secrets";
import type { Famille } from "../routes";
import { exigerLectureConsole } from "./garde-console";
import type { CoreModule } from "../core-module";

interface AdminLlmDependencies {
  readonly base: Base;
}

const NO_CACHE = { "cache-control": "no-cache" } as const;

const ENGINE_SETTINGS = [
  "label",
  "provider_type",
  "base_url",
  "api_key",
  "default_model",
  "models_json",
  "context_window",
  "enabled",
] as const;

const route = routesOf(["admin"], "admin");

/** Probed capabilities and model inventory forgotten in this process. */
function forgetEngine(): void {
  oublierCapacites();
  invalidateStatuses();
}

// ── Shared connectors ───────────────────────────────────────────────────────

async function createConnector(dep: AdminLlmDependencies, req: FastifyRequest): Promise<Dict> {
  const data = parseBody(req, schemaCorpsConnecteurPartage);
  const fields = champsDeCreation(data);
  const apiKey = (data.api_key ?? "").trim();
  return addConnector(dep.base, req, { ...fields, scope: "shared", owner_user_id: null, api_key: apiKey });
}

/** What an administrator sets of a shared engine, for the security log. */
const engineSettings = (row: Dict | null): Dict =>
  Object.fromEntries(ENGINE_SETTINGS.map((name) => [name, row?.[name] ?? null]));

async function updateConnector(dep: AdminLlmDependencies, req: FastifyRequest): Promise<Dict> {
  const { cid } = parseParams(req, { path: { cid: intParam() } }).path;
  const data = parseBody(req, schemaCorpsMajConnecteurPartage);
  const fields: ChampsMiseAJour = {};
  for (const k of ["label", "base_url", "default_model", "models_json"] as const)
    if (data[k] !== undefined) fields[k] = nettoyer(data[k], k === "models_json" ? 4000 : 500);
  if (data.enabled !== undefined) fields.enabled = data.enabled;
  if (data.provider_type !== undefined) Object.assign(fields, providerFields(data.provider_type));
  const key = (data.api_key ?? "").trim();
  if (key) fields.api_key = key;
  Object.assign(fields, champsDeLimites(data));
  const before = await getSharedSecret(dep.base, cid);
  let updated: boolean;
  try {
    updated = await updateSharedConnector(dep.base, cid, fields, requestActor(req));
  } catch (e) {
    throw refusStockage("Update failed", e);
  }
  if (!updated) throw new HttpError(404, "Connector not found or nothing to change");
  const after = await getSharedSecret(dep.base, cid);
  auditerRequete(req, "llm.connector.update", {
    connector_id: cid,
    scope: "shared",
    ...diffConfig(
      { engines: { [cid]: engineSettings(before) } },
      { engines: { [cid]: engineSettings(after) } },
    ),
  });
  oublierFenetres();
  forgetEngine();
  return { ok: true };
}

async function deleteConnector(dep: AdminLlmDependencies, req: FastifyRequest): Promise<Dict> {
  const { cid } = parseParams(req, { path: { cid: intParam() } }).path;
  if (!(await deleteSharedConnector(dep.base, cid, requestActor(req))))
    throw new HttpError(404, "Connector not found");
  const purged = await forgetEngineRules(dep.base, connectorKey(cid));
  auditerRequete(req, "llm.connector.delete", {
    connector_id: cid,
    scope: "shared",
    access_lists_purged: purged,
  });
  oublierFenetres();
  forgetEngine();
  return { ok: true };
}

// ── Engine being typed ──────────────────────────────────────────────────────

/** The engine a body names, with the API key it keeps and the address it keeps it for. */
async function savedEngine(
  base: Base,
  name: string,
): Promise<{ saved: TypedEngine["saved"]; key: string; address: string }> {
  const [kind, id] = parseEngineKey(name) ?? [];
  if (kind === BUILTIN_KEY) {
    relireMoteurIntegre();
    return { saved: BUILTIN_KEY, key: config.LLAMA_API_KEY, address: config.LLAMA_URL };
  }
  const row = id ? await getSharedSecret(base, id) : null;
  if (!id || row === null) throw new HttpError(404, "Connector not found");
  return { saved: id, key: String(row["api_key"] ?? ""), address: String(row["base_url"] ?? "") };
}

/** Tries an engine at the address typed, with the key typed or else the one it keeps; that one never goes to another server. */
async function tryEngine(dep: AdminLlmDependencies, req: FastifyRequest, rep: FastifyReply): Promise<Dict> {
  const { engine, full = false, ...typed } = parseBody(req, schemaCorpsSondeMoteur);
  const address = typed.address.trim();
  const origin = exactHttpOrigin(address);
  if (origin === null) throw new HttpError(400, t("server:connector_test.address_expected"));
  const kept = engine ? await savedEngine(dep.base, engine) : null;
  const sameServer = exactHttpOrigin(kept?.address ?? "") === origin;
  const apiKey = typed.api_key?.trim() ?? (sameServer ? (kept?.key ?? "") : "");
  const found = await probeEngine(
    {
      saved: kept?.saved ?? null,
      address,
      apiKey,
      model: typed.model?.trim() ?? "",
      type: typed.type ?? "",
    },
    full,
  );
  if (typed.api_key === undefined && kept?.key && !apiKey && (found.status === 401 || found.status === 403))
    found.hint = t("server:connector_test.key_withheld");
  // Only what an administrator asks for is logged, not what the page reads as it opens.
  if (full)
    auditerRequete(
      req,
      "llm.engine.test",
      { type: found.type, joignable: found.ok },
      found.ok ? {} : { issue: "failure" },
    );
  void rep.headers(NO_CACHE);
  return found;
}

// ── LLM traffic ──────────────────────────────────────────────────────────────

async function traffic(dep: AdminLlmDependencies, req: FastifyRequest, rep: FastifyReply): Promise<Dict> {
  const { query } = parseParams(req, {
    query: {
      limit: intParam().default(100),
      user_id: intParam().optional(),
      model: textParam().optional(),
      status: textParam().optional(),
      chat_id: textParam().optional(),
    },
  });
  const calls = await listLlmCalls(dep.base, {
    limit: query.limit,
    user_id: query.user_id ?? null,
    model: query.model ?? null,
    status: query.status ?? null,
    chat_id: query.chat_id ?? null,
  });
  void rep.headers(NO_CACHE);
  return {
    calls,
    count: calls.length,
    enabled: config.LLM_DEBUG_ENABLED,
    max_entries: config.LLM_DEBUG_MAX_ENTRIES,
  };
}

async function trafficDetail(
  dep: AdminLlmDependencies,
  req: FastifyRequest,
  rep: FastifyReply,
): Promise<Dict> {
  exigerLectureConsole(req);
  const { call_id: id } = parseParams(req, { path: { call_id: intParam() } }).path;
  const row = await getLlmCall(dep.base, id);
  if (row === null) throw new HttpError(404, "exchange not found");
  auditerRequete(req, "admin.llm_traffic.read", { call_id: id });
  void rep.headers(NO_CACHE);
  return row;
}

export function creerFamilleAdminLlm(dep: AdminLlmDependencies): Famille {
  return {
    nom: "admin-llm",
    routes: [
      route("GET", "/api/admin/llm/connectors", async () => ({
        connectors: await listSharedConnectors(dep.base),
        presets: presetsPublics(),
      })),
      route("POST", "/api/admin/llm/connectors", (req) => createConnector(dep, req)),
      route("PUT", "/api/admin/llm/connectors/:cid", (req) => updateConnector(dep, req)),
      route("DELETE", "/api/admin/llm/connectors/:cid", (req) => deleteConnector(dep, req)),
      route("POST", "/api/admin/llm/probe", (req, rep) => tryEngine(dep, req, rep)),
      route("GET", "/api/admin/llm-traffic", (req, rep) => traffic(dep, req, rep)),
      route("GET", "/api/admin/llm-traffic/:call_id([0-9]+)", (req, rep) => trafficDetail(dep, req, rep)),
      route("DELETE", "/api/admin/llm-traffic", async (req) => {
        const deleted = await clearLlmCalls(dep.base);
        auditerRequete(req, "admin.llm_traffic.delete", { deleted });
        return { ok: true, deleted };
      }),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-llm",
  routes: (ctx) => creerFamilleAdminLlm({ base: ctx.base }),
};

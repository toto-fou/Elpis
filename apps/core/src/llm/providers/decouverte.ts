// SPDX-License-Identifier: MIT
/** apps/core/src/llm/providers/decouverte.ts — model discovery and connection test of a connector (OpenAI-compatible or Anthropic), without ever returning the key. */
import type { Dict } from "@elpis/common";
import type { ReponseTestConnecteurLlm } from "@elpis/contracts";

import { journal } from "../../journal";
import { LlmTarget } from "../cible";
import { parseModelList } from "../engine-replies-schema";
import { t } from "../../language";
import { motifCle } from "../cle-coffre";
import { parseId } from "../identifiers";
import { getLlmClient } from "../client-http";
import { apiRoot, buildHeaders } from "./anthropic";
import { headers as enTetesOpenai, modelsUrl } from "./openai-compat";

const log = journal("discovery");

/** Seeded Anthropic catalogue: fallback when `GET /v1/models` fails. */
export const ANTHROPIC_CATALOG: readonly string[] = [
  "claude-opus-4-8",
  "claude-opus-4-7",
  "claude-opus-4-6",
  "claude-sonnet-4-6",
  "claude-haiku-4-5",
  "claude-fable-5",
];

const FREE_MODEL_SUFFIX = "-free";
const FREE_MODEL_PROVIDERS: readonly string[] = ["opencode"];

/** FREE subset of a provider's models (OpenCode Zen's `-free` convention). */
export function freeModels(providerType: string | null | undefined, modelIds: readonly string[]): string[] {
  if (!FREE_MODEL_PROVIDERS.includes(providerType || "")) return [];
  return modelIds.filter((m) => m.endsWith(FREE_MODEL_SUFFIX));
}

function ordonner(providerType: string, ids: readonly string[]): string[] {
  const gratuits = new Set(freeModels(providerType, ids));
  if (gratuits.size === 0) return [...ids];
  return [...ids.filter((m) => gratuits.has(m)), ...ids.filter((m) => !gratuits.has(m))];
}

function texte(row: Dict, cle: string, defaut = ""): string {
  const v = Object.hasOwn(row, cle) ? row[cle] : undefined;
  return typeof v === "string" && v !== "" ? v : defaut;
}

/** Connector row → target (not the default). */
function rowToTarget(row: Dict): LlmTarget {
  const id = parseId(Object.hasOwn(row, "id") ? row["id"] : null);
  return new LlmTarget({
    wire: texte(row, "wire", "openai"),
    providerType: texte(row, "provider_type", "generic"),
    baseUrl: texte(row, "base_url").trim(),
    apiKey: texte(row, "api_key"),
    model: texte(row, "default_model"),
    connectorId: id,
    isDefault: false,
  });
}

/** `[models URL, headers]` according to the connector's dialect. */
function modelsUrlAndHeaders(row: Dict): [string, Record<string, string>] {
  const t = rowToTarget(row);
  if (t.wire === "anthropic") return [apiRoot(t) + "/v1/models", buildHeaders(t)];
  return [modelsUrl(t), enTetesOpenai(t)];
}

/** `{models, free}`: ordered list (free ones first) and free subset. */
export function decorate(row: Dict, ids: readonly string[]): Dict {
  const pt = texte(row, "provider_type");
  return { models: ordonner(pt, ids), free: freeModels(pt, ids) };
}

/** Models of a connector `{ok, models, status, error?}`; fallbacks: list typed by hand, then the Anthropic catalogue; unusable vault key: no call. */
export async function fetchModels(row: Dict, options: { timeout?: number } = {}): Promise<Dict> {
  const erreurCle = texte(row, "key_error");
  if (erreurCle) return { ok: false, status: 0, models: [], error: motifCle(erreurCle) };
  const manuel = texte(row, "models_json")
    .replaceAll(",", "\n")
    .split(/\r?\n/)
    .map((m) => m.trim())
    .filter((m) => m);
  const [url, entetes] = modelsUrlAndHeaders(row);
  let base = texte(row, "base_url");
  if (!base && rowToTarget(row).wire === "anthropic") base = "https://api.anthropic.com";
  const client = getLlmClient(base || null);
  const anthropic = row["wire"] === "anthropic";
  try {
    const r = await client.get(url, { headers: entetes, timeout: options.timeout ?? 8.0 });
    if (r.statusCode === 200) {
      let ids: string[] = (parseModelList(r.json()) ?? []).map((m) => m.id);
      if (ids.length === 0 && manuel.length > 0) ids = manuel;
      return { ok: true, status: 200, ...decorate(row, ids) };
    }
    if (manuel.length > 0)
      return { ok: true, status: r.statusCode, fallback: "manual", ...decorate(row, manuel) };
    if (anthropic)
      return {
        ok: false,
        status: r.statusCode,
        models: [...ANTHROPIC_CATALOG],
        fallback: "catalog",
        error: `HTTP ${r.statusCode}`,
      };
    return { ok: false, status: r.statusCode, models: [], error: `HTTP ${r.statusCode}` };
  } catch (e) {
    const message = [...(e instanceof Error ? e.message : String(e))].slice(0, 160).join("");
    log.debug(`fetch_models failed: ${message}`);
    if (manuel.length > 0) return { ok: true, status: 0, fallback: "manual", ...decorate(row, manuel) };
    if (anthropic)
      return { ok: false, status: 0, models: [...ANTHROPIC_CATALOG], fallback: "catalog", error: message };
    return { ok: false, status: 0, models: [], error: message };
  }
}

/** What the list of models says of the connection: whether it works, else why and what to check. */
export function connectionVerdict(listed: Dict): ReponseTestConnecteurLlm {
  const status = Number(listed["status"] ?? 0);
  const refused = status === 401 || status === 403;
  const verdict: ReponseTestConnecteurLlm = {
    ok: listed["ok"] === true && !refused,
    status,
    models_count: Array.isArray(listed["models"]) ? listed["models"].length : 0,
  };
  if (listed["fallback"]) verdict.fallback = String(listed["fallback"]);
  if (verdict.ok) return verdict;
  verdict.error = String(listed["error"] || t("server:connector_test.failed"));
  if (refused) verdict.hint = t("server:connector_test.key_refused", { status });
  else if (status === 0) verdict.hint = t("server:connector_test.no_answer");
  else if (status === 404) verdict.hint = t("server:connector_test.not_found");
  return verdict;
}

/** Connection test (lists the models), never the key; an unusable vault key fails without a call. */
export async function testConnector(
  row: Dict,
  options: { timeout?: number } = {},
): Promise<ReponseTestConnecteurLlm> {
  const erreurCle = texte(row, "key_error");
  if (erreurCle)
    return {
      ok: false,
      status: 0,
      models_count: 0,
      error: t("server:connector_test.key_unusable"),
      hint: motifCle(erreurCle),
    };
  return connectionVerdict(await fetchModels(row, options));
}

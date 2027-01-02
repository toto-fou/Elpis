// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-integrations.ts — `/api/admin` of the integrations (voice engine test), of the system prompts and of the MCP manifest. */
import { bestEffort, encodeUtf8Strict, HttpError, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { schemaCorpsEssaiVoix, schemaCorpsModelesVoix, schemaCorpsPromptSysteme } from "@elpis/contracts";
import { httpsEnabled } from "@elpis/config";
import { intParam, parseBody, parseParams, textParam } from "@elpis/http";
import { exportServers, load, manifestPath, reload, ROLE_TOOLHOST, schemaPath } from "@elpis/mcp";
import type { FastifyRequest } from "fastify";

import { diffConfig } from "./config-diff";
import {
  overridePath,
  ecrirePrompt,
  estFichier,
  lirePrompt,
  listerPromptsSysteme,
  MAX_FILE_BYTES,
  resoudreCategorie,
  restoreShippedPrompt,
  overrideOf,
} from "./prompts-systeme";
import { transportsParFamille } from "./hotes-outils";
import { testVoice, voiceModels } from "./voice-test";
import { auditerRequete } from "../audit-log/auditer";
import type { Journal } from "../journal";
import { getToolCategoriesDict } from "../tools/categories";
import { isServiceReachable } from "../tools/mcp/clients";
import { hostFromSpec } from "../relay/hotes";
import { routesOf } from "../routes";
import type { Famille } from "../routes";
import { CLIENT_VOIX } from "../voice/client";
import { installerClientVoix } from "../voice/ports";
import type { CoreModule } from "../core-module";

interface DependancesAdminIntegrations {
  readonly journal: Journal;
}

const route = routesOf(["admin"], "admin");

// ── System prompts ──────────────────────────────────────────────────────────

/** The text of a prompt the assistant receives: that of the console, else the shipped one. */
const inForce = (shipped: string, category: string): Dict =>
  lirePrompt(overrideOf(shipped) ?? shipped, category);

function lireCategorie(req: FastifyRequest): Dict {
  const { category } = parseParams(req, { path: { category: textParam() } }).path;
  const p = resoudreCategorie(category);
  if (!estFichier(p)) throw new HttpError(404, `${category}.md not found`);
  return inForce(p, category);
}

/** Changes a prompt, and tells the security log what became of its text; one that cannot be read can still be replaced. */
async function changePrompt(
  req: FastifyRequest,
  category: string,
  change: () => Promise<void>,
): Promise<void> {
  const p = resoudreCategorie(category);
  const text = (): Dict => ({
    prompts: { [category]: bestEffort("[admin] prompt text", () => inForce(p, category)["content"]) },
  });
  const before = text();
  await change();
  auditerRequete(req, "admin.prompt.update", { ...diffConfig(before, text()) });
}

/** `DELETE …/{category}`: back to the shipped text (the console version is removed); 404 when the prompt is not modified. */
async function restoreCategory(req: FastifyRequest): Promise<Dict> {
  const { category } = parseParams(req, { path: { category: textParam() } }).path;
  const p = resoudreCategorie(category);
  if (!estFichier(p)) throw new HttpError(404, `${category}.md not found`);
  await changePrompt(req, category, async () => {
    if (!(await restoreShippedPrompt(p))) throw new HttpError(404, `${category}.md is not modified`);
  });
  return { ok: true, category };
}

/** `PUT …/{category}`: existing category only (404 like the GET), non-empty text kept as typed with a final `\n`, 50,000 bytes at most, atomic write without a lock. */
async function ecrireCategorie(req: FastifyRequest): Promise<Dict> {
  const { category } = parseParams(req, { path: { category: textParam() } }).path;
  const p = resoudreCategorie(category);
  if (!estFichier(p)) throw new HttpError(404, `${category}.md not found`);
  const { content: brut } = parseBody(req, schemaCorpsPromptSysteme);
  if (!brut.trim())
    throw new HttpError(400, "content is empty — use DELETE if you really want to remove this category");
  if (encodeUtf8Strict(brut).length > MAX_FILE_BYTES)
    throw new HttpError(400, `content too large (${brut.length} chars > ${MAX_FILE_BYTES} bytes max)`);
  const contenu = brut.endsWith("\n") ? brut : `${brut}\n`;
  const target = overridePath(p);
  await changePrompt(req, category, () => ecrirePrompt(target, contenu));
  return { ok: true, category, size_chars: contenu.length, path: target };
}

// ── MCP manifest ────────────────────────────────────────────────────────────

/** `GET /api/admin/mcp/manifest`: public view (tokens masked), TCP reachability of the network URLs, live families. */
async function vueManifeste(): Promise<Dict> {
  const m = load();
  const vue = m.toPublicDict();
  vue["loaded_at"] = m.loaded_at;
  const probed = (vue["servers"] as Dict[]).map(async (ligne) => {
    const url = ligne["url"];
    ligne["reachable"] =
      typeof url === "string" && url !== "" && (ligne["type"] === "http" || ligne["type"] === "sse")
        ? await isServiceReachable(url, 400)
        : null;
  });
  await Promise.all(probed);
  try {
    const vivantes: Dict = {};
    for (const [k, v] of Object.entries(getToolCategoriesDict())) if (v.length > 0) vivantes[k] = v.length;
    vue["live_categories"] = vivantes;
  } catch (e) {
    warnThrottled("[admin] live tool categories unavailable", e);
    vue["live_categories"] = {};
  }
  vue["manifest_path"] = manifestPath();
  vue["schema_path"] = schemaPath();
  return { ok: true, manifest: vue };
}

/** `GET …/export`: ready-to-paste `mcpServers` block; the service token only with `with_token=1`; `omis` = entries without this transport, as SSE from the host `/manifest`. */
async function exporterManifeste(req: FastifyRequest): Promise<Dict> {
  const q = parseParams(req, {
    query: {
      transport: textParam().default("http"),
      base_url: textParam().default(""),
      scope: textParam().default("toolhost"),
      with_token: intParam().default(0),
      prefix: textParam().default(""),
    },
  }).query;
  const m = load();
  const entreesExport = q.scope !== "all" ? m.toolhosts() : m.builtins();
  const base = q.base_url.trim() || m.hostBaseUrl();
  const jeton = q.with_token !== 0 ? m.hostToken() : "";
  const doc = exportServers(entreesExport, {
    baseUrl: base,
    transport: q.transport,
    token: jeton,
    prefix: q.prefix,
  });
  const servis = doc["mcpServers"] as Dict;
  const hote = hostFromSpec("export", { url: m.hostBaseUrl(), token: m.hostToken() });
  const parFamille =
    q.transport.trim().toLowerCase() === "sse" && hote !== null && hote.token
      ? await transportsParFamille(hote, req.utilisateur?.id ?? 0)
      : null;
  for (const e of entreesExport)
    if (e.role === ROLE_TOOLHOST && e.families.some((f) => parFamille?.get(f)?.has("sse") === false))
      Reflect.deleteProperty(servis, `${q.prefix}${e.name}`);
  const omis = entreesExport.map((e) => `${q.prefix}${e.name}`).filter((n) => !Object.hasOwn(servis, n));
  return { ok: true, transport: q.transport, base_url: base, with_token: Boolean(jeton), ...doc, omis };
}

/** `POST …/reload`: `mcp.json` read again, then kept in the cache. */
async function rechargerManifeste(): Promise<Dict> {
  const m = reload();
  return {
    ok: true,
    source: m.source,
    errors: [...m.errors],
    warnings: [...m.warnings],
    servers: [...m.servers.keys()],
  };
}

export function creerFamilleAdminIntegrations(dep: DependancesAdminIntegrations): Famille {
  return {
    nom: "admin-integrations",
    routes: [
      route("POST", "/api/admin/voice/test", async (req) =>
        testVoice(parseBody(req, schemaCorpsEssaiVoix.optional()) ?? {}, httpsEnabled(), dep.journal),
      ),
      route("POST", "/api/admin/voice/models", async (req) =>
        voiceModels(parseBody(req, schemaCorpsModelesVoix.optional()) ?? {}, dep.journal),
      ),
      route("GET", "/api/admin/system-prompts", () => listerPromptsSysteme()),
      route("GET", "/api/admin/system-prompts/:category", (req) => lireCategorie(req)),
      route("PUT", "/api/admin/system-prompts/:category", (req) => ecrireCategorie(req)),
      route("DELETE", "/api/admin/system-prompts/:category", (req) => restoreCategory(req)),
      route("GET", "/api/admin/mcp/manifest", () => vueManifeste()),
      route("GET", "/api/admin/mcp/manifest/export", (req) => exporterManifeste(req)),
      route("POST", "/api/admin/mcp/manifest/reload", () => rechargerManifeste()),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-integrations",
  wire: { jobs: () => installerClientVoix(CLIENT_VOIX) },
  routes: (ctx) => creerFamilleAdminIntegrations({ journal: ctx.journal.child({ domaine: "admin" }) }),
};
